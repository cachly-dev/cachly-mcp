/**
 * Die Quittung im Chat (quittung.ts): "✓ Cachly Memory (2026-12-03 · Thema +N)".
 *
 * Geprueft wird der ganze Weg, den der Mensch sieht:
 *   1. die Zeile selbst (Datum, Thema, Zaehler, Entschaerfung),
 *   2. der Hook: `systemMessage` steht in der Antwort, wenn Lektionen eingeblendet wurden,
 *      und fehlt sonst (SessionStart, kein Treffer, Kontrollgruppe),
 *   3. smart_recall: die Zeile steht unter der Kopfzeile, im Kompakt-Modus (Bench) nicht.
 *
 * GEGENPROBE: ohne die Aenderung in einblendung.ts fehlt `systemMessage` in der Hook-Antwort,
 * ohne die in handlers/brain.ts fehlt die Zeile in smart_recall. Beide Tests werden rot.
 */

import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { rmSync } from 'node:fs';

let mitDienst = true;
const DIM = 16;
function einheit(i: number): number[] {
  const v = new Array<number>(DIM).fill(0);
  v[i] = 1;
  return v;
}

vi.mock('../embeddings.js', async (original) => {
  const echt = await original<typeof import('../embeddings.js')>();
  return {
    ...echt,
    hasEmbedProvider: () => mitDienst,
    EMBED_PROVIDER: 'cachly',
    computeEmbedding: vi.fn(async (_t: string, opts?: { modell?: string }) => {
      if (opts?.modell) throw new Error('kein Zweitmodell in dieser Probe');
      return einheit(0);
    }),
  };
});

import { QUITTUNG_MARKE, QUITTUNG_THEMA_MAX, quittungsDatum, quittungsThema, quittungsZeile } from '../quittung.js';
import { hookAusgabe, bestandPfad, sicherungsPfad } from '../einblendung.js';
import { runEinblendung } from '../ambient-cli.js';
import { handleBrainTool } from '../handlers/brain.js';
import { packe, VEKTOR_PRAEFIX, NAME_VEKTOR_PRAEFIX } from '../bedeutung.js';
import type { Redis } from 'ioredis';
import { MockRedis } from './redis-mock.js';

describe('quittungsDatum', () => {
  it('liefert JJJJ-MM-TT aus einem ISO-Zeitstempel', () => {
    expect(quittungsDatum('2026-12-03T10:20:30Z')).toBe('2026-12-03');
    expect(quittungsDatum('2026-12-03')).toBe('2026-12-03');
  });
  it('erfindet kein Datum: leer, kaputt oder unsinnig ergibt ""', () => {
    expect(quittungsDatum(undefined)).toBe('');
    expect(quittungsDatum(null)).toBe('');
    expect(quittungsDatum('')).toBe('');
    expect(quittungsDatum('gestern')).toBe('');
    expect(quittungsDatum(1764758430000)).toBe('');
    expect(quittungsDatum('0001-01-01T00:00:00Z')).toBe('');
    expect(quittungsDatum('9999-01-01T00:00:00Z')).toBe('');
  });
});

describe('quittungsThema', () => {
  it('kuerzt auf eine Zeile mit hoechstens QUITTUNG_THEMA_MAX Zeichen', () => {
    const lang = quittungsThema(`docker:${'sehr-lang-'.repeat(20)}`);
    expect(lang.length).toBeLessThanOrEqual(QUITTUNG_THEMA_MAX);
    expect(lang.endsWith('…')).toBe(true);
  });
  it('entfernt Zeilenumbrueche, Klammern und Steuerzeichen', () => {
    const t = quittungsThema('deploy:\n(runner)\u0000\u200B ablauf');
    expect(t).not.toMatch(/[\n()\u0000\u200B]/);
    expect(t).toContain('deploy:');
    expect(t).toContain('runner');
  });
  it('kein Text, kein Thema', () => {
    expect(quittungsThema(undefined)).toBe('');
    expect(quittungsThema(42)).toBe('');
    expect(quittungsThema('   ')).toBe('');
  });
});

describe('quittungsZeile', () => {
  it('eine Lektion: Datum und Thema, kein Zaehler', () => {
    expect(quittungsZeile([{ topic: 'docker:layer-cache', ts: '2026-12-03T00:00:00Z' }]))
      .toBe(`${QUITTUNG_MARKE} (2026-12-03 · docker:layer-cache)`);
  });
  it('mehrere Lektionen: das Thema der besten, dazu "+N"', () => {
    const z = quittungsZeile([
      { topic: 'a:erste', ts: '2026-12-03T00:00:00Z' },
      { topic: 'b:zweite', ts: '2026-01-01T00:00:00Z' },
      { topic: 'c:dritte', ts: '2026-01-02T00:00:00Z' },
    ]);
    expect(z).toBe(`${QUITTUNG_MARKE} (2026-12-03 · a:erste +2)`);
  });
  it('verified_at geht vor ts', () => {
    expect(quittungsZeile([{ topic: 't:x', ts: '2026-01-01T00:00:00Z', verified_at: '2026-11-30T00:00:00Z' }]))
      .toBe(`${QUITTUNG_MARKE} (2026-11-30 · t:x)`);
  });
  it('ohne lesbares Datum steht nur das Thema', () => {
    expect(quittungsZeile([{ topic: 't:x', ts: 'kaputt' }])).toBe(`${QUITTUNG_MARKE} (t:x)`);
  });
  it('keine Lektion oder keine Themenzeile: keine Quittung', () => {
    expect(quittungsZeile([])).toBe('');
    expect(quittungsZeile([{ ts: '2026-12-03T00:00:00Z' }])).toBe('');
    expect(quittungsZeile([{ topic: '   ' }])).toBe('');
  });
  it('die Zeile ist genau eine Zeile', () => {
    const z = quittungsZeile([{ topic: 'a\nb\r\nc', ts: '2026-12-03T00:00:00Z' }]);
    expect(z).not.toMatch(/[\r\n]/);
  });
});

describe('hookAusgabe', () => {
  it('ohne Quittung bleibt die Antwort wie bisher (kein systemMessage-Feld)', () => {
    const j = JSON.parse(hookAusgabe('UserPromptSubmit', 'Kontext'));
    expect(j).toEqual({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: 'Kontext' } });
    expect('systemMessage' in j).toBe(false);
  });
  it('mit Quittung steht sie oben als systemMessage, der Kontext bleibt unveraendert', () => {
    const j = JSON.parse(hookAusgabe('UserPromptSubmit', 'Kontext', `${QUITTUNG_MARKE} (t:x)`));
    expect(j.systemMessage).toBe(`${QUITTUNG_MARKE} (t:x)`);
    expect(j.hookSpecificOutput.additionalContext).toBe('Kontext');
    // Die Quittung gehoert dem Menschen: das Modell bekommt sie nicht noch einmal.
    expect(j.hookSpecificOutput.additionalContext).not.toContain(QUITTUNG_MARKE);
  });
  it('ohne Kontext gibt es nichts aus, auch mit Quittung', () => {
    expect(hookAusgabe('UserPromptSubmit', '', `${QUITTUNG_MARKE} (t:x)`)).toBe('');
  });
});

// ── Der Hook-Weg: runEinblendung mit einem Bestand aus dem Fixture ───────────

const FRAGE = 'Warum meldet der Deploy auf node-1 connection refused, obwohl WireGuard aktiv ist?';
const RICHTIG = 'betrieb:fail2ban-bannt-deploy-kanal';
const BESTAND = [
  {
    topic: RICHTIG,
    what_worked: 'fail2ban auf node-1 bannte den WireGuard-Peer 10.8.0.6; der Deploy meldete connection refused, obwohl WireGuard aktiv war. '
      + 'Abhilfe: ignoreip 10.8.0.0/24 in jail.local und fail2ban neu starten.',
    outcome: 'success', severity: 'critical', recall_count: 2, ts: '2026-12-03T08:00:00Z',
  },
];

const benutzt = new Set<string>();
function cfg(name: string) {
  const instanceId = `test-quittung-${name}-${process.pid}`;
  benutzt.add(instanceId);
  return { apiUrl: 'http://fixture.invalid', jwt: 'test-schluessel', instanceId };
}
afterAll(() => {
  for (const id of benutzt) {
    rmSync(bestandPfad(id), { force: true });
    rmSync(sicherungsPfad(id), { force: true });
  }
});

function netz(lektionen: unknown[]): typeof fetch {
  return (async (url: string | URL) => {
    const u = String(url);
    if (u.endsWith('/export')) return new Response(JSON.stringify({ lessons: lektionen.map((l) => JSON.stringify(l)) }), { status: 200 });
    if (u.endsWith('/api/v1/rerank')) return new Response('{}', { status: 503 });
    return new Response('', { status: 404 });
  }) as typeof fetch;
}

function eingabe(prompt: string, event = 'UserPromptSubmit'): string {
  return JSON.stringify({ session_id: 's', cwd: '/repo', hook_event_name: event, prompt, source: 'startup' });
}

describe('Hook-Weg: runEinblendung', () => {
  it('bei einem echten Treffer steht die Quittung als systemMessage, mit dem Datum der Lektion', async () => {
    const aus = JSON.parse(await runEinblendung(eingabe(FRAGE), { cfg: cfg('treffer'), fetchFn: netz(BESTAND), protokoll: false }));
    expect(aus.systemMessage).toBe(`${QUITTUNG_MARKE} (2026-12-03 · ${RICHTIG})`);
    expect(aus.hookSpecificOutput.additionalContext).toContain(RICHTIG);
    expect(aus.hookSpecificOutput.additionalContext).not.toContain(QUITTUNG_MARKE);
  });

  it('ohne Treffer gibt es weder Kontext noch Quittung', async () => {
    const aus = await runEinblendung(eingabe('danke, passt'), { cfg: cfg('danke'), fetchFn: netz(BESTAND), protokoll: false });
    expect(aus).toBe('');
  });

  it('das SessionStart-Briefing bekommt keine Quittung, sondern die Startzeile: gezaehlt, nur fuer den Menschen', async () => {
    const aus = await runEinblendung(
      JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', cwd: '/repo' }),
      { cfg: cfg('sitzung'), fetchFn: netz(BESTAND), protokoll: false },
    );
    const j = JSON.parse(aus);
    expect(j.hookSpecificOutput.additionalContext).toContain(RICHTIG);
    expect(j.systemMessage).toBe(`cachly: 1 lesson`);
    expect(j.hookSpecificOutput.additionalContext).not.toContain(j.systemMessage);
  });
});

// ── smart_recall: die Zeile unter der Kopfzeile ──────────────────────────────

describe('smart_recall', () => {
  const redis = new MockRedis();
  const getConn = async () => redis as unknown as Redis;
  const noopApiFetch = async <T>(): Promise<T> => ({ ok: false, status: 503, json: async () => ({}) }) as unknown as T;
  const THEMA = 'einlesen:schalter-quittung';
  const FRAGE_RECALL = 'Wie heisst der Schalter fuer den Einleseweg';
  const abruf = async () => String(await handleBrainTool('smart_recall', { instance_id: 'q1', query: FRAGE_RECALL }, getConn, noopApiFetch));

  beforeAll(async () => {
    await redis.set(`cachly:lesson:best:${THEMA}`, JSON.stringify({
      topic: THEMA, outcome: 'success', what_worked: 'Der Schalter fuer den Einleseweg heisst EINLESEWEG_ZWEI und steht in der Umgebung.',
      ts: '2026-10-01T00:00:00Z', verified_at: '2026-12-02T00:00:00Z',
    }));
    await redis.set(`${VEKTOR_PRAEFIX}${THEMA}`, packe(einheit(0)));
    await redis.set(`${NAME_VEKTOR_PRAEFIX}${THEMA}`, packe(einheit(0)));
  });

  afterEach(() => {
    mitDienst = true;
    delete process.env.CACHLY_RECALL_COMPACT;
  });

  it('die Quittung steht gleich unter der Titelzeile, vor den Treffern, mit Datum und Thema des besten', async () => {
    const zeilen = (await abruf()).split('\n');
    expect(zeilen[0]).toContain('Smart Recall');
    expect(zeilen.slice(1).find((z) => z.trim() !== '')).toBe(`${QUITTUNG_MARKE} (2026-12-02 · ${THEMA})`);
    expect(zeilen.findIndex((z) => z.startsWith(QUITTUNG_MARKE))).toBeLessThan(zeilen.findIndex((z) => z.startsWith('### 🔍 Results')));
  });

  it('im Kompakt-Modus (Bench) bleibt die Antwort ohne Quittung', async () => {
    process.env.CACHLY_RECALL_COMPACT = '1';
    expect(await abruf()).not.toContain(QUITTUNG_MARKE);
  });

  it('ohne Treffer steht keine Quittung da', async () => {
    mitDienst = false; // ohne Bedeutungssuche trifft nur, was Woerter gemeinsam hat
    const aus = String(await handleBrainTool('smart_recall', { instance_id: 'q1', query: 'Zebrastreifen Mondfinsternis Kartoffelsalat' }, getConn, noopApiFetch));
    expect(aus).not.toContain(QUITTUNG_MARKE);
  });
});
