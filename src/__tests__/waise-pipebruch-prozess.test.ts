/**
 * Der Server endet, wenn sein Auftraggeber stirbt, auch wenn dabei stdout
 * und stderr brechen (05.12.2026).
 *
 * Befund: Bei der Startzeit-Messung starb der Auftraggeber (Editor, Skript)
 * samt Pipes. Jeder zurueckgebliebene Server lief weiter und brannte einen
 * Kern (90 bis 110 CPU-s in rund 2 Minuten, 0.14.8 von npm ebenso).
 *
 * Ablauf, mit einem Vorlauf-Protokoll nachgemessen: stdin endet, der Abgang
 * schreibt "session over" nach stderr. stderr ist gebrochen, und process.stderr
 * hatte keinen 'error'-Zuhoerer. Der Fehler wird zur uncaughtException, deren
 * Zuhoerer wieder nach stderr schreibt: rund 1 EPIPE je Millisekunde, ohne Ende.
 * Die Fehler laufen ueber process.nextTick; Promises und Timer kommen nie dran.
 * Darum erreichte der Abgang sein process.exit nie, und auch der
 * Brand-Wachhund (ein Timer) feuerte nie. Das ist sehr wahrscheinlich auch die
 * "nicht reproduzierte Restursache" von Karte xm54lkjujmyi (31.08.2026).
 *
 * Ein Prozess, nicht tsx/cli: dessen Kindprozess ueberlebte einen kill() und
 * braennte bei rotem Test weiter. `node --import tsx` ist EIN Prozess.
 */
import { describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const hier = dirname(fileURLToPath(import.meta.url));
const einstieg = join(hier, '..', 'index.ts');
// Der ESM-Lader von tsx (package.json exports "." -> ./dist/loader.mjs).
const tsxLader = pathToFileURL(join(dirname(createRequire(import.meta.url).resolve('tsx/package.json')), 'dist', 'loader.mjs')).href;

const ZEITFENSTER_MS = 20_000;

async function starteUndBrich(mitStdinEnde: boolean): Promise<{ lebt: boolean; ms: number }> {
  const heim = mkdtempSync(join(tmpdir(), 'cachly-waise-'));
  const env: Record<string, string> = {
    PATH: '',
    HOME: heim,
    USERPROFILE: heim,
    APPDATA: heim,
    LOCALAPPDATA: heim,
    TEMP: tmpdir(),
    TMP: tmpdir(),
    CACHLY_API_URL: 'http://127.0.0.1:9',
    CACHLY_NO_TELEMETRY: '1',
    CACHLY_AUTO_INDEX: 'false',
  };
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
  const kind = spawn(process.execPath, ['--import', tsxLader, einstieg], { env, cwd: heim, stdio: ['pipe', 'pipe', 'pipe'] });
  try {
    let puffer = '';
    let bereit = false;
    kind.stdout.on('data', (c) => {
      puffer += String(c);
      if (puffer.includes('"id":0')) bereit = true;
    });
    kind.stderr.on('data', () => { /* Startmeldungen, hier ohne Belang */ });
    kind.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } })}\n`);
    const bereitBis = Date.now() + 60_000;
    while (!bereit && Date.now() < bereitBis) await new Promise((r) => setTimeout(r, 50));
    if (!bereit) throw new Error('Server hat auf initialize nicht geantwortet');

    // Der Auftraggeber stirbt: niemand liest mehr stdout und stderr.
    const t0 = Date.now();
    const ende = new Promise<void>((r) => kind.once('exit', () => r()));
    kind.stdout.destroy();
    kind.stderr.destroy();
    if (mitStdinEnde) {
      kind.stdin.end();
    } else {
      // stdin bleibt offen; eine Anfrage, deren Antwort ins Leere geht.
      kind.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })}\n`);
    }
    // 20 s statt 8 s: allein endet der Server nach rund 1,4 s (Start eingerechnet),
    // unter Volllast (315 Testdateien parallel, Windows, 05.12.2026) lief er 8,0 s.
    // Der Befund war "endet nie" (2 Minuten, ein voller Kern): dagegen bleibt die Probe rot.
    await Promise.race([ende, new Promise((r) => setTimeout(r, ZEITFENSTER_MS))]);
    return { lebt: kind.exitCode === null && kind.signalCode === null, ms: Date.now() - t0 };
  } finally {
    if (kind.exitCode === null && kind.signalCode === null) {
      const weg = new Promise<void>((r) => kind.once('exit', () => r()));
      kind.kill('SIGKILL');
      await Promise.race([weg, new Promise((r) => setTimeout(r, 3_000))]);
    }
    // Windows gibt das Arbeitsverzeichnis eines eben beendeten Prozesses erst kurz danach frei.
    rmSync(heim, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

describe('Server als Waise (Pipes gebrochen)', () => {
  it('FINDE: stdin endet, stdout und stderr gebrochen -> Server endet in unter 20 s', async () => {
    const r = await starteUndBrich(true);
    expect(r.lebt, `Server lief ${r.ms} ms nach dem Bruch noch`).toBe(false);
  }, 90_000);

  it('FINDE: stdout gebrochen, stdin noch offen -> Server endet trotzdem (niemand liest seine Antworten)', async () => {
    const r = await starteUndBrich(false);
    expect(r.lebt, `Server lief ${r.ms} ms nach dem Bruch noch`).toBe(false);
  }, 90_000);
});
