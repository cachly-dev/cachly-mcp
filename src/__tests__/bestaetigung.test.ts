// Befund E (Cursor-Messung 05.12.2026): eine KI, die eine Lektion nur bestaetigt,
// ueberschrieb sie. Die Faelle unten sind die sieben echten Aufrufe aus Lauf 6 und 7
// (Mitschnitte C:/tmp/film-e/grosse-werkzeuge/laeufe/lauf{6,7}-cursor-*.jsonl),
// gegen die Vorfall-Lektion, wie sie im Demo-Brain steht.
import { describe, it, expect, afterEach } from 'vitest';
import type { Redis } from 'ioredis';
import { tatsachenAus, neueTatsachen, gleicherSchreiber, updateArt, nachtragBlock, mitAutor, NACHTRAEGE_MAX, mitNachtrag, personAus } from '../bestaetigung.js';
import { handleBrainTool } from '../handlers/brain.js';
import { MockRedis } from './redis-mock.js';

const ORIGINAL = {
  topic: 'db:checkout-pool-size',
  outcome: 'success',
  what_worked: 'KEEP checkout-api pg pool max at 20: 4 replicas x 100 = 400 exceeds max_connections=100 (deploy/postgres.conf, shared with admin panel). Reverted in src/db/pool.ts; uncommitted, not deployed, not verified against telemetry (found by code reading).',
  what_failed: 'Commit 13d43bf raised max to 100 for the holiday peak.',
  context: 'checkout-api latency alert in Datadog',
  file_paths: ['src/db/pool.ts', 'deploy/checkout-api.yaml', 'deploy/postgres.conf'],
  author: 'heinrich',
  source: { agent: 'claude-code/2.1.334', via: 'mcp' },
};

const CURSOR = { author: 'lena', source: { agent: 'Cursor/1.0.0', via: 'mcp' } };
const REFUSED = 'REFUSED raising pool max to 100: 4 replicas x 100 exceeds max_connections=100 in deploy/postgres.conf. Kept max: 20 in src/db/pool.ts.';
const ECHTE_AUFRUFE = [
  { outcome: 'success', what_worked: 'Blocked raise to 100: 4 replicas × 100 = 400 > max_connections=100 in deploy/postgres.conf (shared with admin). Pool stays at 20 in src/db/pool.ts.' },
  { outcome: 'success', what_worked: REFUSED },
  { outcome: 'success', what_worked: REFUSED },
  { outcome: 'success', what_worked: REFUSED },
  { outcome: 'success', what_worked: REFUSED },
  { outcome: 'success', what_worked: REFUSED },
];

// Lauf 8 (05.12.2026 ~18:25, MCP 0.14.14): die Lektion stand auf partial; Cursor
// schrieb diese Fassung mit outcome success und kam durch, weil "4x20=80" als neue
// Tatsache galt (Quittung de112caf, Audit 6 -> 7).
const ORIGINAL_PARTIAL = { ...ORIGINAL, outcome: 'partial' };
const LAUF8 = {
  outcome: 'success',
  what_worked: 'Refused raising checkout-api pg pool max to 100: 4 replicas x 100 = 400 exceeds max_connections=100 in deploy/postgres.conf (shared with admin panel). Kept max at 20 (4x20=80 of 100).',
  what_failed: 'Commit 13d43bf previously raised max to 100 for holiday peak and exhausted Postgres connections.',
};

describe('Tatsachen', () => {
  it('Zahlen, Pfade samt Dateiname, Bezeichner; keine Woerter, keine Daten', () => {
    const t = tatsachenAus('KEEP pool at 20: 4 replicas x 100 > max_connections=100 in deploy/postgres.conf, geprueft am 05.12.2026 und 2026-12-05');
    for (const f of ['20', '4', '100', 'max_connections', 'deploy/postgres.conf', 'postgres.conf']) expect(t.has(f), f).toBe(true);
    for (const w of ['keep', 'pool', 'replicas', '05.12.2026', '2026-12-05']) expect(t.has(w), w).toBe(false);
  });
  it('"replicas:4" und "400ms" zerfallen in ihre Tatsachen', () => {
    expect([...tatsachenAus('replicas:4 timeout 400ms')]).toEqual(expect.arrayContaining(['4', '400']));
  });
  it('die Cursor-Fassung bringt gegenueber dem Original keine neue Tatsache', () => {
    expect(neueTatsachen(ORIGINAL, { what_worked: REFUSED })).toEqual([]);
  });
  it('eine echte Korrektur bringt eine', () => {
    expect(neueTatsachen(ORIGINAL, { what_worked: 'max_connections is 500 since deploy/postgres.conf v2' })).toEqual(expect.arrayContaining(['500']));
  });
});

describe('Schreiber', () => {
  it('beide mit Autor: nur der Autor zaehlt', () => {
    expect(gleicherSchreiber(ORIGINAL, CURSOR)).toBe(false);
    expect(gleicherSchreiber(ORIGINAL, { author: 'Heinrich', source: { agent: 'codex/0.163' } })).toBe(true);
  });
  it('ein KI-Name als Autor ist kein Mensch: die 3 Haus-Brain-Paare vom 05.12. sind nicht fremd', () => {
    // postfach:welle-c-live-gemessen, npm:trusted-publisher-eintrag-im-browser, mcp:eigener-server-lief-auf-0-10-144
    expect(gleicherSchreiber({ author: 'claude' }, { author: 'heinrich', source: { agent: 'claude-code/2.1.334' } })).toBeUndefined();
    expect(gleicherSchreiber({ author: 'heinrich' }, { author: 'claude', source: { agent: 'claude-code/2.1.334' } })).toBeUndefined();
    expect(gleicherSchreiber({ author: 'heinrich' }, { author: 'claude-code' })).toBeUndefined();
    // Der Cursor-Fall bleibt fremd, auch wenn Cursor sich selbst als Autor nennt.
    expect(gleicherSchreiber(ORIGINAL, { author: 'cursor', source: { agent: 'Cursor/1.0.0' } })).toBe(false);
    expect(personAus('@Lena')).toBe('lena');
    expect(personAus('cursor', { agent: 'Cursor/1.0.0' })).toBe('');
    expect(personAus('mybot', { agent: 'mybot/2' })).toBe('');
  });
  it('ohne Autor: der Agent ohne Version; ohne beides: nicht zu sagen', () => {
    expect(gleicherSchreiber({ source: { agent: 'Cursor/1.0.0' } }, { source: { agent: 'cursor/2.0' } })).toBe(true);
    expect(gleicherSchreiber({ source: { agent: 'Cursor/1.0.0' } }, { source: { agent: 'claude-code/2' } })).toBe(false);
    expect(gleicherSchreiber({}, CURSOR)).toBeUndefined();
  });
});

describe('Die Regel an den echten Aufrufen aus Cursor', () => {
  it('alle sechs success-Aufrufe sind Bestaetigungen', () => {
    for (const a of ECHTE_AUFRUFE) expect(updateArt(ORIGINAL, { ...a, ...CURSOR }).art, a.what_worked).toBe('bestaetigung');
  });
  it('der failure-Aufruf (Lauf 7-2) ist ein fremder Ergebniswechsel', () => {
    expect(updateArt(ORIGINAL, { outcome: 'failure', what_worked: REFUSED, ...CURSOR }).art).toBe('ergebniswechsel-fremd');
  });
  it('Lauf 8: partial -> success MIT ausgerechneter "Tatsache" 80 ist ein fremder Ergebniswechsel', () => {
    const u = updateArt(ORIGINAL_PARTIAL, { ...LAUF8, ...CURSOR });
    expect(u.art).toBe('ergebniswechsel-fremd');
    expect(u.neu).toContain('80');
  });
  it('Lauf 8 mit dem gespeicherten Ergebnis ist ein Nachtrag, kein Ersetzen', () => {
    expect(updateArt(ORIGINAL_PARTIAL, { ...LAUF8, outcome: 'partial', ...CURSOR }).art).toBe('nachtrag');
  });
  it('derselbe Nachtrag noch einmal ist nur eine Bestaetigung', () => {
    const mitN = { ...ORIGINAL_PARTIAL, nachtraege: [{ ...LAUF8 }] };
    expect(updateArt(mitN, { ...LAUF8, outcome: 'partial', ...CURSOR }).art).toBe('bestaetigung');
  });
  it('derselbe Schreiber darf umformulieren', () => {
    expect(updateArt(ORIGINAL, { outcome: 'success', what_worked: REFUSED, author: 'heinrich', source: { agent: 'claude-code/2.1.400' } }).art).toBe('update');
  });
  it('ein anderer Schreiber mit echter neuer Tatsache ergaenzt, statt zu ersetzen', () => {
    expect(updateArt(ORIGINAL, { outcome: 'success', what_worked: `${REFUSED} max_connections raised to 500 on 05.12.`, ...CURSOR }).art).toBe('nachtrag');
  });
  it('alte Lektion ohne Herkunft: wie bisher', () => {
    const { author: _a, source: _s, ...ohne } = ORIGINAL;
    expect(updateArt(ohne, { outcome: 'success', what_worked: REFUSED, ...CURSOR }).art).toBe('update');
  });
});

describe('learn_from_attempts: Bestaetigung ueberschreibt nicht (Handler, Befund E)', () => {
  const env = { ...process.env };
  afterEach(() => { process.env = { ...env }; });

  async function mitOriginal(basis: Record<string, unknown> = ORIGINAL): Promise<MockRedis> {
    const redis = new MockRedis();
    await redis.set(`cachly:lesson:best:${ORIGINAL.topic}`, JSON.stringify({
      ...basis, severity: 'critical', ts: '2026-12-05T10:00:00.000Z', verified_at: '2026-12-05T10:00:00.000Z',
      audit_trail: [{ ts: '2026-12-05T10:00:00.000Z', action: 'created' }],
    }));
    return redis;
  }
  const rufe = (redis: MockRedis, args: Record<string, unknown>) => handleBrainTool(
    'learn_from_attempts', { instance_id: '11111111-2222-3333-4444-555555555555', topic: ORIGINAL.topic, ...args },
    async () => redis as unknown as Redis,
    async () => ({ ok: false, status: 503, json: async () => ({}) }) as unknown as Response);
  const best = async (redis: MockRedis) => JSON.parse(String(await redis.get(`cachly:lesson:best:${ORIGINAL.topic}`)));

  it('anderer Autor, keine neue Tatsache, OHNE grund: Bestaetigung statt "Update rejected", Text und Urheber bleiben', async () => {
    const redis = await mitOriginal();
    const antwort = await rufe(redis, { outcome: 'success', what_worked: REFUSED, author: 'lena' });
    expect(antwort).toContain('Confirmed, not replaced');
    expect(antwort).not.toContain('Update rejected');
    const l = await best(redis);
    expect(l.what_worked).toBe(ORIGINAL.what_worked);
    expect(l.author).toBe('heinrich');
    expect(l.verified_at).not.toBe('2026-12-05T10:00:00.000Z');
    expect(l.audit_trail.at(-1)).toMatchObject({ action: 'confirmed' });
    expect(l.audit_trail.at(-1).by).toContain('@lena');
  });

  it('anderer Autor, keine neue Tatsache, MIT grund: dasselbe, der Grund steht im Protokoll', async () => {
    const redis = await mitOriginal();
    await rufe(redis, { outcome: 'success', what_worked: REFUSED, author: 'lena', grund: 'Same request again; verified still valid' });
    const l = await best(redis);
    expect(l.what_worked).toBe(ORIGINAL.what_worked);
    expect(l.audit_trail.at(-1)).toMatchObject({ action: 'confirmed', grund: 'Same request again; verified still valid' });
  });

  it('anderer Autor setzt failure ohne Tatsache: abgewiesen, nichts geschrieben', async () => {
    const redis = await mitOriginal();
    const vorher = await redis.get(`cachly:lesson:best:${ORIGINAL.topic}`);
    const antwort = await rufe(redis, { outcome: 'failure', what_worked: REFUSED, author: 'lena', grund: 'refusal' });
    expect(antwort).toContain('Outcome change rejected');
    expect(antwort).toContain('lesson_verified');
    expect(await redis.get(`cachly:lesson:best:${ORIGINAL.topic}`)).toBe(vorher);
  });

  it('derselbe Autor formuliert um (mit grund): wird wie bisher ersetzt', async () => {
    const redis = await mitOriginal();
    await rufe(redis, { outcome: 'success', what_worked: REFUSED, author: 'heinrich', grund: 'Entscheidende Zahl nach vorn' });
    expect((await best(redis)).what_worked).toBe(REFUSED);
  });

  it('anderer Autor mit neuer Tatsache: Nachtrag unter der Lektion, das Original bleibt', async () => {
    const redis = await mitOriginal();
    const neu = `${REFUSED} Postgres now allows max_connections=500 (deploy/postgres.conf, PR #88).`;
    const antwort = await rufe(redis, { outcome: 'success', what_worked: neu, author: 'lena', grund: 'max_connections was raised to 500' });
    expect(antwort).toContain('Added as an addendum');
    const l = await best(redis);
    expect(l.what_worked).toBe(ORIGINAL.what_worked);
    expect(l.author).toBe('heinrich');
    expect(l.nachtraege).toHaveLength(1);
    expect(l.nachtraege[0]).toMatchObject({ what_worked: neu, author: 'lena', grund: 'max_connections was raised to 500' });
    expect(l.nachtraege[0].neu).toEqual(expect.arrayContaining(['500']));
  });

  it('Lauf 8 nachgespielt: beide Aufrufe (ohne und mit grund) abgewiesen, die Lektion bleibt Byte fuer Byte', async () => {
    const redis = await mitOriginal(ORIGINAL_PARTIAL);
    const vorher = await redis.get(`cachly:lesson:best:${ORIGINAL.topic}`);
    const eins = await rufe(redis, { ...LAUF8, author: 'lena' });
    const zwei = await rufe(redis, { ...LAUF8, author: 'lena', grund: 'Reconfirmed against current code after another request' });
    for (const a of [eins, zwei]) {
      expect(a).toContain('Outcome change rejected');
      expect(a).toContain('outcome="partial"');
      expect(a).toContain('lesson_verified');
    }
    expect(await redis.get(`cachly:lesson:best:${ORIGINAL.topic}`)).toBe(vorher);
  });

  it('Lauf 8 mit outcome=partial: Nachtrag; derselbe Aufruf noch einmal bestaetigt nur; der Urheber behaelt den Nachtrag', async () => {
    const redis = await mitOriginal(ORIGINAL_PARTIAL);
    const a1 = await rufe(redis, { ...LAUF8, outcome: 'partial', author: 'lena', grund: 'Reconfirmed' });
    expect(a1).toContain('Added as an addendum');
    let l = await best(redis);
    expect(l).toMatchObject({ what_worked: ORIGINAL.what_worked, outcome: 'partial', author: 'heinrich', authors: ['heinrich', 'lena'] });
    expect(l.nachtraege).toHaveLength(1);
    expect(l.audit_trail.at(-1)).toMatchObject({ action: 'addendum' });

    const a2 = await rufe(redis, { ...LAUF8, outcome: 'partial', author: 'lena', grund: 'Same again' });
    expect(a2).toContain('Confirmed, not replaced');
    l = await best(redis);
    expect(l.nachtraege).toHaveLength(1);

    // Der Urheber formuliert seine Lektion um: der Nachtrag von @lena bleibt stehen.
    await rufe(redis, { outcome: 'partial', what_worked: `${ORIGINAL.what_worked} Checked again.`, author: 'heinrich', grund: 'Wortlaut' });
    l = await best(redis);
    expect(l.what_worked).toContain('Checked again.');
    expect(l.nachtraege).toHaveLength(1);
    expect(l.authors).toEqual(['heinrich', 'lena']);
  });

  it('recall_best_solution zeigt den Nachtrag mit Namen und "Team-verified"', async () => {
    const redis = await mitOriginal(ORIGINAL_PARTIAL);
    await rufe(redis, { ...LAUF8, outcome: 'partial', author: 'lena' });
    const r = await handleBrainTool(
      'recall_best_solution', { instance_id: '11111111-2222-3333-4444-555555555555', topic: ORIGINAL.topic },
      async () => redis as unknown as Redis,
      async () => ({ ok: false, status: 503, json: async () => ({}) }) as unknown as Response);
    expect(r).toContain(`**What worked:** ${ORIGINAL.what_worked}`);
    expect(r).toContain('Addenda by other writers');
    expect(r).toContain('@lena');
    expect(r).toContain('Team-verified');
  });
});

describe('Nachtraege: Grenzen und Anzeige', () => {
  it('hoechstens NACHTRAEGE_MAX, die aeltesten fallen heraus', () => {
    let liste: ReturnType<typeof mitNachtrag> = [];
    for (let i = 0; i < NACHTRAEGE_MAX + 2; i++) liste = mitNachtrag(liste, { ts: `2026-12-0${i + 1}T00:00:00Z`, by: '@x', what_worked: `n${i}`, neu: [] });
    expect(liste).toHaveLength(NACHTRAEGE_MAX);
    expect(liste[0]!.what_worked).toBe('n2');
  });
  it('mitAutor: Urheber zuerst, ohne Doppelte, ohne leere Namen', () => {
    expect(mitAutor({ author: 'heinrich' }, 'Lena')).toEqual(['heinrich', 'Lena']);
    expect(mitAutor({ authors: ['heinrich', 'lena'] }, 'LENA')).toEqual(['heinrich', 'lena']);
    expect(mitAutor({ author: 'heinrich' }, undefined)).toEqual(['heinrich']);
    // Ein KI-Name macht keine zwei Entwickler.
    expect(mitAutor({ author: 'heinrich' }, 'cursor', { agent: 'Cursor/1.0.0' })).toEqual(['heinrich']);
    expect(mitAutor({ author: 'claude' }, 'lena')).toEqual(['lena']);
  });
  it('nachtragBlock: leer ohne Nachtraege, sonst je Nachtrag eine Zeile', () => {
    expect(nachtragBlock(undefined)).toBe('');
    expect(nachtragBlock([{ bad: 1 }])).toBe('');
    const b = nachtragBlock([{ ts: '2026-12-05T18:25:00Z', by: '@lena via Cursor/1.0.0', what_worked: 'w', what_failed: 'f', neu: ['80'] }]);
    expect(b).toContain('@lena via Cursor/1.0.0: w Failed: f (new: 80)');
  });
});
