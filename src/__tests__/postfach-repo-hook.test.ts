/**
 * KI-Postfach im REPO-Hook (tools/ambient-recall/user-prompt-submit.mjs), als echter Prozess.
 *
 * Diesen Weg nutzen unsere eigenen Claude-Code-Sitzungen (settings.local.json im
 * Agent-Repo), nicht das Plugin-Buendel. Er ruft promptEinblendung direkt und
 * nicht runEinblendung — ohne eigenen Test haette er das Postfach still nicht.
 *
 * Gegenstelle auf 127.0.0.1: /postfach liefert eine Nachricht, /export einen leeren
 * Bestand, alles andere 404. Erster Lauf: Block genau einmal. Zweiter Lauf nach
 * geloeschter Pause: kein Block mehr (A2), aber der Server wurde gefragt.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { postfachPfad } from '../postfach.js';
import { bestandPfad, sicherungsPfad, vektorPfad } from '../einblendung.js';

const HIER = dirname(fileURLToPath(import.meta.url));
const REPO_HOOK = resolve(HIER, '..', '..', '..', '..', 'tools', 'ambient-recall', 'user-prompt-submit.mjs');
const INSTANZ = `test-postfach-repo-${process.pid}`;

let server: Server;
let url = '';
let postfachAbrufe = 0;

beforeAll(async () => {
  server = createServer((req, res) => {
    const u = req.url ?? '';
    if (u.includes('/postfach?')) {
      postfachAbrufe++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        an: 'claude',
        nachrichten: [{
          topic: 'inbox:claude:2026-12-03-repo-probe',
          author: 'antigravity',
          tags: ['for-claude', 'from-antigravity'],
          what_worked: 'BITTE Repo-Hook pruefen',
          erstellt: new Date(Date.now() - 30_000).toISOString(),
        }],
      }));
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

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  for (const p of [postfachPfad(INSTANZ, 'claude'), bestandPfad(INSTANZ), sicherungsPfad(INSTANZ), vektorPfad(INSTANZ)]) rmSync(p, { force: true });
});

function lauf(): Promise<string> {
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
    kind.stdin.end(JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt: 'wie deploye ich die api', session_id: 's', cwd: HIER }));
  });
}

describe('KI-Postfach im Repo-Hook', () => {
  it('Block beim ersten Prompt genau einmal, beim naechsten Abruf nicht noch einmal', async () => {
    const eins = await lauf();
    expect(eins).not.toBe('');
    const ctx: string = JSON.parse(eins).hookSpecificOutput.additionalContext;
    expect(ctx.split('📬')).toHaveLength(2);
    expect(ctx).toContain('from antigravity');
    expect(ctx).toContain('BITTE Repo-Hook pruefen');
    expect(postfachAbrufe).toBe(1);

    // Pause loeschen, damit der zweite Lauf den Server wirklich fragt.
    const pfad = postfachPfad(INSTANZ, 'claude');
    expect(existsSync(pfad)).toBe(true);
    const z = JSON.parse(readFileSync(pfad, 'utf8'));
    writeFileSync(pfad, JSON.stringify({ ...z, naechsterAbruf: 0 }));

    const zwei = await lauf();
    expect(postfachAbrufe).toBe(2);
    expect(zwei).not.toContain('📬');
  });
});
