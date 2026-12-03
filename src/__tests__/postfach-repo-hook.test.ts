/**
 * KI-Postfach im REPO-Hook (tools/ambient-recall/user-prompt-submit.mjs), als echter Prozess.
 *
 * Diesen Weg nutzen unsere eigenen Claude-Code-Sitzungen (settings.local.json im
 * Agent-Repo), nicht das Plugin-Buendel. Er ruft promptEinblendung direkt und
 * nicht runEinblendung — ohne eigenen Test haette er das Postfach still nicht.
 *
 * Gegenstelle auf 127.0.0.1: /postfach liefert eine Nachricht, /export einen leeren
 * Bestand, alles andere 404.
 *   - Server wie Stufe 2 (ohne id): erster Lauf Block genau einmal, zweiter Lauf
 *     nach geloeschter Pause kein Block mehr (A2), aber der Server wurde gefragt.
 *   - Server ab Stufe 3 (mit id, Gelesen-Stand je Leser): zwei Sitzungen sehen den
 *     Block je einmal (Abnahme A1 Welle A), die Quittung erreicht den Server,
 *     BEVOR der Hook-Prozess endet.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { postfachLeser, postfachPfad } from '../postfach.js';
import { bestandPfad, sicherungsPfad, vektorPfad } from '../einblendung.js';

const HIER = dirname(fileURLToPath(import.meta.url));
const REPO_HOOK = resolve(HIER, '..', '..', '..', '..', 'tools', 'ambient-recall', 'user-prompt-submit.mjs');
const INSTANZ = `test-postfach-repo-${process.pid}`;
const SITZUNGEN = ['s', 't'];

let server: Server;
let url = '';
let postfachAbrufe = 0;
let mitLeserStand = false;
/** Leser -> quittierte IDs (wie der Server ab Stufe 3). */
const quittiert = new Map<string, Set<string>>();

const NACHRICHT_ID = '0123456789abcdef';

beforeAll(async () => {
  server = createServer((req, res) => {
    const u = req.url ?? '';
    if (req.method === 'POST' && u.endsWith('/postfach/quittung')) {
      let roh = '';
      req.on('data', (d) => { roh += String(d); });
      req.on('end', () => {
        const k = JSON.parse(roh) as { leser: string; ids: string[] };
        const menge = quittiert.get(k.leser) ?? new Set<string>();
        for (const id of k.ids) menge.add(id);
        quittiert.set(k.leser, menge);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ quittiert: k.ids.length }));
      });
      return;
    }
    if (u.includes('/postfach?')) {
      postfachAbrufe++;
      const leser = new URL(u, 'http://x').searchParams.get('leser') ?? '';
      const nachricht: Record<string, unknown> = {
        topic: 'inbox:claude:2026-12-03-repo-probe',
        author: 'antigravity',
        tags: ['for-claude', 'from-antigravity'],
        what_worked: 'BITTE Repo-Hook pruefen',
        erstellt: new Date(Date.now() - 30_000).toISOString(),
      };
      let nachrichten = [nachricht];
      if (mitLeserStand) {
        const andere = [...quittiert.entries()].filter(([l, m]) => l !== leser && m.has(NACHRICHT_ID)).length;
        nachrichten = quittiert.get(leser)?.has(NACHRICHT_ID) ? [] : [{ ...nachricht, id: NACHRICHT_ID, gezeigt_in: andere }];
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ an: 'claude', nachrichten }));
      return;
    }
    if (u.endsWith('/export')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ lessons: [] }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const adr = server.address();
  url = `http://127.0.0.1:${typeof adr === 'object' && adr ? adr.port : 0}`;
});

function dateien(): string[] {
  return SITZUNGEN.map((s) => postfachPfad(INSTANZ, 'claude', postfachLeser('claude', s)));
}

beforeEach(() => {
  for (const p of dateien()) rmSync(p, { force: true });
  postfachAbrufe = 0;
  quittiert.clear();
});

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  for (const p of [...dateien(), bestandPfad(INSTANZ), sicherungsPfad(INSTANZ), vektorPfad(INSTANZ)]) rmSync(p, { force: true });
});

function lauf(session = 's'): Promise<string> {
  return new Promise((ok, fehler) => {
    const kind = spawn(process.execPath, [REPO_HOOK], {
      env: {
        ...process.env,
        CACHLY_API_URL: url, CACHLY_JWT: 'test-schluessel', CACHLY_BRAIN_INSTANCE_ID: INSTANZ,
        CACHLY_LERNEN: '0', CACHLY_NO_TELEMETRY: '1', CACHLY_POSTFACH: '1',
      },
    });
    let aus = '';
    kind.stdout.on('data', (d) => { aus += String(d); });
    kind.on('error', fehler);
    kind.on('close', () => ok(aus));
    kind.stdin.end(JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt: 'wie deploye ich die api', session_id: session, cwd: HIER }));
  });
}

function pauseLoeschen(session: string): void {
  const pfad = postfachPfad(INSTANZ, 'claude', postfachLeser('claude', session));
  expect(existsSync(pfad)).toBe(true);
  const z = JSON.parse(readFileSync(pfad, 'utf8'));
  writeFileSync(pfad, JSON.stringify({ ...z, naechsterAbruf: 0 }));
}

describe('KI-Postfach im Repo-Hook', () => {
  it('Server wie Stufe 2: Block beim ersten Prompt genau einmal, beim naechsten Abruf nicht noch einmal', async () => {
    mitLeserStand = false;
    const eins = await lauf();
    expect(eins).not.toBe('');
    const ctx: string = JSON.parse(eins).hookSpecificOutput.additionalContext;
    expect(ctx.split('📬')).toHaveLength(2);
    expect(ctx).toContain('from antigravity');
    expect(ctx).toContain('BITTE Repo-Hook pruefen');
    expect(postfachAbrufe).toBe(1);

    pauseLoeschen('s');
    const zwei = await lauf();
    expect(postfachAbrufe).toBe(2);
    expect(zwei).not.toContain('📬');
  });

  it('Server ab Stufe 3: zwei parallele Sitzungen sehen den Block je einmal, Quittung vor Prozessende', async () => {
    mitLeserStand = true;
    const a = await lauf('s');
    expect(a).toContain('📬');
    // Die Quittung ist angekommen, bevor der Prozess endete.
    expect(quittiert.get(postfachLeser('claude', 's'))?.has(NACHRICHT_ID)).toBe(true);

    const b = await lauf('t');
    const ctxB: string = JSON.parse(b).hookSpecificOutput.additionalContext;
    expect(ctxB.split('📬')).toHaveLength(2);
    expect(ctxB).toContain('also shown in 1 other session');

    pauseLoeschen('s');
    pauseLoeschen('t');
    expect(await lauf('s')).not.toContain('📬');
    expect(await lauf('t')).not.toContain('📬');
  });
});
