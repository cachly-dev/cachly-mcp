/**
 * Antigravity SessionStart unter Last (27.12.2026).
 *
 * Befund: Der Export brauchte 8 bis 9,5 s. Der Hook kappte sich nach 8 s selbst und gab ein stilles
 * `{}` aus; die Sitzung lief ohne Regeln und ohne Lektionen, und nichts sagte es. Der Nebenlauf, der
 * den Bestand auffrischen soll, hatte dieselben 8 s und scheiterte genauso, jedes Mal.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

vi.mock('../ambient-ledger.js', async (original) => {
  const echt = await original<typeof import('../ambient-ledger.js')>();
  return { ...echt, appendLedgerEntry: async () => {}, reportLedgerEntry: () => Promise.resolve() };
});
const { AUFFRISCHEN, gesamtFristMs, hookAntwort, NICHT_GELADEN_HINWEIS } = await import('../ambient-hook.js');
const { ANTIGRAVITY_FLAG } = await import('../antigravity-hook.js');
const { ABRUF_TIMEOUT_MS, bestandIstFrisch, bestandPfad, NEBENLAUF_ABRUF_MS, START_GEDULD_MS } = await import('../einblendung.js');
const { loeseInstanzAuf } = await import('../hook-instanz.js');
const { hookUmfeld } = await import('../hook-zugang.js');

const REGEL = { topic: 'rule:deploy-nur-skript', severity: 'critical', tags: ['rule'], what_worked: 'Deploy nur ueber scripts/deploy.sh.', recall_count: 0, ts: '2026-12-26T08:00:00Z' };
const ARGS = ['SessionStart', ANTIGRAVITY_FLAG];

// Alles liegt in einem eigenen Temp-Ordner, der danach verschwindet, auch beim echten Buendel unten.
const vorherTmp = process.env.TMPDIR;
let tmp = '';
let instanz = '';
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'cachly-agy-last-'));
  process.env.TMPDIR = tmp;
  instanz = `agy-last-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
});
afterEach(() => {
  if (vorherTmp === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = vorherTmp;
  rmSync(tmp, { recursive: true, force: true });
});

const legeBestand = (alterMs: number) => writeFileSync(bestandPfad(instanz), JSON.stringify({ at: Date.now() - alterMs, seit: Date.now() - 30 * 86_400_000, lessons: [REGEL] }));
/** Haengt, bis der Hook selbst abbricht. */
const haengt = ((_: unknown, init?: RequestInit) => new Promise<Response>((_ok, nein) => {
  init?.signal?.addEventListener('abort', () => nein(new Error('abgebrochen')));
})) as unknown as typeof fetch;
/** Ein Skript an der Stelle des Buendels: merkt sich, womit der Nebenlauf gestartet wurde. */
function merkSkript(): { selbst: string; gestartet: () => string[] } {
  const selbst = join(tmp, 'selbst.mjs');
  const spur = join(tmp, 'spur.txt');
  writeFileSync(selbst, `import { appendFileSync } from 'node:fs'; appendFileSync(${JSON.stringify(spur)}, process.argv[2] + '\\n');`);
  return { selbst, gestartet: () => (existsSync(spur) ? readFileSync(spur, 'utf8').trim().split('\n') : []) };
}
async function starte(bisMs: number, fetchFn: typeof fetch, selbst?: string): Promise<string> {
  const aus = await hookAntwort({
    args: ARGS, raw: JSON.stringify({ hookEventName: 'SessionStart', conversationId: `c-${instanz}`, cwd: tmp }),
    apiUrl: 'http://api.invalid', fetchFn, selbst, bis: Date.now() + bisMs,
    umfeld: hookUmfeld({ HOME: tmp, USERPROFILE: tmp, CACHLY_JWT: 'cky_last', CACHLY_BRAIN_INSTANCE_ID: instanz, CACHLY_POSTFACH: '0', CACHLY_STARTWISSEN: '0' }),
  });
  return (JSON.parse(aus) as { injectSteps?: Array<{ systemMessage: { systemMessage: string } }> }).injectSteps?.[0]?.systemMessage.systemMessage ?? '';
}

describe('der Server haengt', () => {
  it('Bestand auf der Platte: die Regeln kommen innerhalb der Frist, mit Alter, und der Nebenlauf startet', async () => {
    legeBestand(3 * 86_400_000);
    // Der letzte Lauf vor drei Tagen hat auch die Instanz geprueft.
    await loeseInstanzAuf({ apiUrl: 'http://api.invalid', jwt: 'cky_last', instanceId: instanz, jetzt: Date.now() - 3 * 86_400_000, fetchFn: (async () => new Response('{}')) as unknown as typeof fetch });
    const { selbst, gestartet } = merkSkript();
    const start = Date.now();
    const kontext = await starte(gesamtFristMs(ARGS, 'SessionStart', {}), haengt, selbst);
    // Alles haengt: Instanz-Pruefung (0,8 s), dann Export, Firmenregeln und Wissen (zusammen 2,5 s).
    // Vorher: nach 8 s ein leeres {}.
    expect(Date.now() - start).toBeLessThan(START_GEDULD_MS + 2_000);
    expect(kontext).toContain(REGEL.what_worked);
    expect(kontext).toContain('local copy from 3 days ago');
    await vi.waitFor(() => expect(gestartet()).toEqual([AUFFRISCHEN]), 5_000);
  }, 15_000);

  it('nichts auf der Platte: ein Hinweis statt stillem {}', async () => {
    const { selbst, gestartet } = merkSkript();
    expect(await starte(600, haengt, selbst)).toBe(NICHT_GELADEN_HINWEIS);
    await vi.waitFor(() => expect(gestartet()).toEqual([AUFFRISCHEN]), 5_000);
  });

  it('eine kurze eigene Frist gilt auch hier: der Bestand kommt trotzdem', async () => {
    legeBestand(60_000);
    const start = Date.now();
    const kontext = await starte(1_200, haengt);
    expect(Date.now() - start).toBeLessThan(START_GEDULD_MS); // nicht START_GEDULD_MS abgewartet
    expect(kontext).toContain(REGEL.what_worked);
    expect(kontext).not.toContain('local copy from'); // eine Minute alt: kein Wort darueber
  });
});

it('der Nebenlauf darf laenger brauchen als jeder gemessene Export (9,5 s), der Hook nicht', () => {
  expect(NEBENLAUF_ABRUF_MS).toBeGreaterThan(3 * 9_500);
  expect(ABRUF_TIMEOUT_MS).toBeLessThan(9_500);
});

it('das echte Buendel: der Sitzungsstart nimmt den alten Bestand, der Nebenlauf holt den neuen', async () => {
  const neu = { ...REGEL, topic: 'rule:neu', what_worked: 'Neue Regel vom Server.' };
  const server = createServer((req, res) => {
    req.resume();
    const antworte = (json: unknown) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(json)); };
    if (req.url?.endsWith('/export')) setTimeout(() => antworte({ lessons: [JSON.stringify(REGEL), JSON.stringify(neu)] }), START_GEDULD_MS + 1_000);
    else if (req.url?.endsWith(`/instances/${instanz}`)) antworte({ id: instanz, status: 'running' });
    else { res.statusCode = 503; res.end('{}'); }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  // Reste einer alten Unterhaltung und eines alten Schluessels: Aufraeumen ist Sache des Nebenlaufs.
  const reste = ['cachly-agy-', 'cachly-ambient-wissen-'].map((n) => join(tmpdir(), `${n}${instanz}.json`));
  const vorZweiTagen = new Date(Date.now() - 2 * 86_400_000);
  for (const r of reste) { writeFileSync(r, '{}'); utimesSync(r, vorZweiTagen, vorZweiTagen); }
  try {
    legeBestand(2 * 3600_000);
    mkdirSync(join(tmp, '.agents'));
    const env: Record<string, string> = { HOME: tmp, USERPROFILE: tmp, CACHLY_JWT: 'cky_last', CACHLY_BRAIN_INSTANCE_ID: instanz, CACHLY_POSTFACH: '0', CACHLY_LERNEN: '0' };
    for (const k of ['PATH', 'PATHEXT', 'SystemRoot', 'ComSpec', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR']) if (process.env[k]) env[k] = process.env[k]!;
    const kind = spawn(process.execPath, [resolve(__dirname, '../../hooks/cachly-ambient-einblendung.mjs'), ...ARGS], {
      cwd: join(tmp, '.agents'), env: { ...env, CACHLY_API_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}` },
    });
    let stdout = '';
    kind.stdout.on('data', (d) => { stdout += d; });
    kind.stdin.end(JSON.stringify({ hookEventName: 'SessionStart', conversationId: `c-${instanz}`, cwd: tmp }));
    expect(await new Promise((r) => kind.on('close', r))).toBe(0);
    expect(stdout).toContain(REGEL.what_worked);
    expect(stdout).toContain('local copy from 2 h ago');
    expect(stdout).not.toContain(neu.what_worked);
    await vi.waitFor(() => expect(readFileSync(bestandPfad(instanz), 'utf8')).toContain(neu.what_worked), { timeout: 12_000, interval: 200 });
    expect(bestandIstFrisch(instanz)).toBe(true);
    await vi.waitFor(() => expect(reste.filter((r) => existsSync(r))).toEqual([]), 5_000);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
}, 25_000);
