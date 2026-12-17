/**
 * Korrektur-Waechter im Hook (17.12.2026): der Mensch sagt "mach nie wieder X",
 * und genau dieser Zug bekommt den Pflicht-Hinweis, learn_from_attempts aufzurufen.
 *
 * Geprueft wird jeder Weg, auf dem ein Prompt in den Hook kommt:
 *   1. runEinblendung (der eine Kern fuer Claude Code, Cursor, Copilot, Codex, Gemini, Grok, OpenCode)
 *   2. die Adapter Antigravity (PreInvocation, lastUserInput), Codex und Gemini
 *   3. das echte Hook-Buendel (hooks/cachly-ambient-einblendung.mjs) als Prozess
 *   4. der Repo-Hook (tools/ambient-recall/user-prompt-submit.mjs) als Prozess
 *
 * Dazu die Gegenprobe: normale Fragen aendern die Ausgabe nicht, und haengt das Netz,
 * geht der Hinweis trotzdem raus (er braucht kein Netz).
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runEinblendung } from '../ambient-cli.js';
import { antigravityHookAntwort } from '../antigravity-hook.js';
import { codexHookAntwort } from '../codex-hook.js';
import { geminiHookAntwort } from '../gemini-hook.js';
import { bestandPfad, sicherungsPfad, vektorPfad, RAHMEN_ETIKETT, type EinblendLektion } from '../einblendung.js';
import { KORREKTUR_HINWEIS_KOPF } from '../korrektur-waechter.js';

const HIER = dirname(fileURLToPath(import.meta.url));
const SDK = resolve(HIER, '..', '..');
const BUENDEL = join(SDK, 'hooks', 'cachly-ambient-einblendung.mjs');
const REPO_HOOK = resolve(SDK, '..', '..', 'tools', 'ambient-recall', 'user-prompt-submit.mjs');

const FACHFRAGE = 'Warum meldet der Deploy auf node-1 connection refused, obwohl WireGuard aktiv ist?';
const KORREKTUR = 'Mach das nie wieder und nutze immer pnpm statt npm.';
const LEKTION: EinblendLektion = {
  topic: 'betrieb:fail2ban-bannt-deploy-kanal',
  what_worked: 'fail2ban auf node-1 bannte den WireGuard-Peer 10.8.0.6; der Deploy meldete connection refused, obwohl WireGuard aktiv war. Abhilfe: ignoreip 10.8.0.0/24 in jail.local.',
  outcome: 'success',
  severity: 'critical',
  recall_count: 2,
};

// ── Ein kleiner Server: /export mit einer Lektion, oder haengend ─────────────

let server: Server;
let apiUrl = '';
let haengt = false;
const offeneVerbindungen = new Set<import('node:net').Socket>();

beforeAll(async () => {
  server = createServer((req, res) => {
    if (haengt) return; // antwortet nie
    if (req.url?.endsWith('/export')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ lessons: [JSON.stringify(LEKTION)] }));
      return;
    }
    // 404 auch fuer /wissen und /rerank: Firmenwissen "aus" (nicht "Fehler", das eine Warnzeile einblendet), Leser aus.
    res.writeHead(404);
    res.end('{}');
  });
  server.on('connection', (s) => { offeneVerbindungen.add(s); s.on('close', () => offeneVerbindungen.delete(s)); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  apiUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  for (const s of offeneVerbindungen) s.destroy();
  await new Promise<void>((r) => server.close(() => r()));
});

let instanz: string;
beforeEach(() => {
  haengt = false;
  instanz = `inst-korrektur-${Math.random().toString(36).slice(2, 10)}`;
});
afterEach(() => {
  for (const p of [bestandPfad(instanz), sicherungsPfad(instanz), vektorPfad(instanz)]) rmSync(p, { force: true });
});

const cfg = () => ({ apiUrl, jwt: 'test-schluessel', instanceId: instanz });
const eingabe = (prompt: string, extra: object = {}) =>
  JSON.stringify({ session_id: 's', cwd: '/repo', hook_event_name: 'UserPromptSubmit', prompt, ...extra });
const kontextVon = (aus: string): string => JSON.parse(aus).hookSpecificOutput.additionalContext;

// ── 1. runEinblendung ────────────────────────────────────────────────────────

describe('runEinblendung: der Pflicht-Hinweis bei einer Korrektur', () => {
  it('eine Korrektur bekommt den Hinweis, auch wenn keine Lektion passt (vorher: Stille)', async () => {
    const aus = await runEinblendung(eingabe('Nutze immer pnpm statt npm.'), { cfg: cfg(), protokoll: false });
    expect(aus).not.toBe('');
    const j = JSON.parse(aus);
    expect(j.hookSpecificOutput.hookEventName).toBe('UserPromptSubmit');
    const zeilen = j.hookSpecificOutput.additionalContext.split('\n');
    expect(zeilen[0]).toBe(KORREKTUR_HINWEIS_KOPF);
    expect(zeilen).toHaveLength(2);
    expect(zeilen[1]).toContain('Nutze immer pnpm statt npm.');
  });

  it('der Hinweis steht VOR den Lektionen, die Lektionen kommen weiter', async () => {
    const aus = await runEinblendung(eingabe(`${KORREKTUR} ${FACHFRAGE}`), { cfg: cfg(), protokoll: false });
    const ctx = kontextVon(aus);
    expect(ctx.startsWith(KORREKTUR_HINWEIS_KOPF)).toBe(true);
    expect(ctx.indexOf(KORREKTUR_HINWEIS_KOPF)).toBeLessThan(ctx.indexOf(`<${RAHMEN_ETIKETT}>`));
    expect(ctx).toContain('betrieb:fail2ban-bannt-deploy-kanal');
  });

  it('eine normale Fachfrage bleibt unveraendert: Lektion ja, Hinweis nein', async () => {
    const aus = await runEinblendung(eingabe(FACHFRAGE), { cfg: cfg(), protokoll: false });
    const ctx = kontextVon(aus);
    expect(ctx).toContain('betrieb:fail2ban-bannt-deploy-kanal');
    expect(ctx).not.toContain('USER CORRECTION');
  });

  it('ein Dankeschoen und eine Hintergrundmeldung bleiben stumm', async () => {
    expect(await runEinblendung(eingabe('danke, passt'), { cfg: cfg(), protokoll: false })).toBe('');
    const meldung = '<task-notification><summary>Mach das nie wieder</summary></task-notification>';
    expect(await runEinblendung(eingabe(meldung), { cfg: cfg(), protokoll: false })).toBe('');
  });

  it('nur bei UserPromptSubmit: SessionStart und PreToolUse bekommen nie den Hinweis', async () => {
    const start = await runEinblendung(
      JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', cwd: '/repo', prompt: KORREKTUR }),
      { cfg: cfg(), protokoll: false },
    );
    expect(start).not.toContain('USER CORRECTION');
    const edit = await runEinblendung(
      JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: '/repo/a.ts' }, prompt: KORREKTUR, cwd: '/repo' }),
      { cfg: cfg(), protokoll: false },
    );
    expect(edit).not.toContain('USER CORRECTION');
  });

  it('ohne Schluessel oder Instanz bleibt es still (kein Brain, keine Pflicht)', async () => {
    expect(await runEinblendung(eingabe(KORREKTUR), { cfg: { apiUrl, jwt: '', instanceId: instanz }, protokoll: false })).toBe('');
    expect(await runEinblendung(eingabe(KORREKTUR), { cfg: { apiUrl, jwt: 'k', instanceId: '' }, protokoll: false })).toBe('');
  });

  it('die Messung (onInject) zaehlt den Hinweis nicht als eingeblendete Lektion', async () => {
    const zaehler: number[] = [];
    await runEinblendung(eingabe('Nutze immer pnpm statt npm.'), { cfg: cfg(), protokoll: false, onInject: (t) => zaehler.push(t) });
    expect(zaehler).toEqual([]); // nur Hinweis, keine Lektion
    await runEinblendung(eingabe(`${KORREKTUR} ${FACHFRAGE}`), { cfg: cfg(), protokoll: false, onInject: (t) => zaehler.push(t) });
    expect(zaehler).toHaveLength(1);
    expect(zaehler[0]).toBeGreaterThan(0);
  });

  it('haengt das Netz, geht der Hinweis nach der Frist allein raus (nicht erst nach 8 s ins Leere)', async () => {
    const haengendesNetz = (() => new Promise<Response>(() => { /* nie */ })) as unknown as typeof fetch;
    const t0 = Date.now();
    const aus = await runEinblendung(eingabe(KORREKTUR), { cfg: cfg(), protokoll: false, fetchFn: haengendesNetz, korrekturFristMs: 150 });
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(kontextVon(aus).startsWith(KORREKTUR_HINWEIS_KOPF)).toBe(true);
  });

  it('scheitert das Netz, geht der Hinweis trotzdem raus', async () => {
    const kaputt = (async () => { throw new Error('ECONNREFUSED'); }) as unknown as typeof fetch;
    const aus = await runEinblendung(eingabe(KORREKTUR), { cfg: cfg(), protokoll: false, fetchFn: kaputt });
    expect(kontextVon(aus).startsWith(KORREKTUR_HINWEIS_KOPF)).toBe(true);
  });

  it('ohne Korrektur gilt die Frist nicht: eine normale Frage wartet wie bisher auf das Netz', async () => {
    const aus = await runEinblendung(eingabe(FACHFRAGE), { cfg: cfg(), protokoll: false, korrekturFristMs: 1 });
    expect(kontextVon(aus)).toContain('betrieb:fail2ban-bannt-deploy-kanal');
  });
});

// ── 2. Editor-Adapter ────────────────────────────────────────────────────────

describe('Editor-Adapter: derselbe Hinweis auf jedem Weg', () => {
  const kern = (raw: string) => runEinblendung(raw, { cfg: cfg(), protokoll: false });

  it('Antigravity PreInvocation: lastUserInput kommt als injectSteps an, einmal je Prompt', async () => {
    const ordner = mkdtempSync(join(tmpdir(), 'cachly-agy-korrektur-'));
    try {
      const payload = {
        hookEventName: 'PreInvocation', conversationId: 'conv-korrektur', cwd: 'C:\\tmp\\agy-projekt', workspacePaths: ['C:\\tmp\\agy-projekt'],
        lastUserInput: 'Nutze immer pnpm statt npm.', initialNumSteps: 0, invocationNum: 1,
      };
      const eins = await antigravityHookAntwort({ payload, args: [], claudeLauf: kern, ablageOrdner: ordner });
      const text = JSON.parse(eins).injectSteps[0].systemMessage.systemMessage as string;
      expect(text.startsWith(KORREKTUR_HINWEIS_KOPF)).toBe(true);
      // PreInvocation feuert je Modellaufruf mehrfach: derselbe Prompt blendet nur einmal ein.
      const zwei = await antigravityHookAntwort({ payload: { ...payload, invocationNum: 2 }, args: [], claudeLauf: kern, ablageOrdner: ordner });
      expect(zwei).toBe('{}');
    } finally {
      rmSync(ordner, { recursive: true, force: true });
    }
  });

  it('Antigravity: eine normale Frage bekommt keinen Hinweis', async () => {
    const ordner = mkdtempSync(join(tmpdir(), 'cachly-agy-korrektur-'));
    try {
      const payload = { hookEventName: 'PreInvocation', conversationId: 'conv-normal', cwd: 'C:\\tmp\\agy-projekt', lastUserInput: 'Should I always use async/await?' };
      const aus = await antigravityHookAntwort({ payload, args: [], claudeLauf: kern, ablageOrdner: ordner });
      expect(aus).not.toContain('USER CORRECTION');
    } finally {
      rmSync(ordner, { recursive: true, force: true });
    }
  });

  it('Codex UserPromptSubmit', async () => {
    const aus = await codexHookAntwort({
      payload: { hook_event_name: 'UserPromptSubmit', prompt: 'Never do that again.', session_id: 'c1', cwd: '/repo' },
      args: [],
      claudeLauf: kern,
    });
    expect(kontextVon(aus).startsWith(KORREKTUR_HINWEIS_KOPF)).toBe(true);
  });

  it('Gemini BeforeAgent', async () => {
    const aus = await geminiHookAntwort({
      payload: { hook_event_name: 'BeforeAgent', prompt: 'You did it again.', session_id: 'g1', cwd: '/repo' },
      args: [],
      claudeLauf: kern,
    });
    expect(kontextVon(aus).startsWith(KORREKTUR_HINWEIS_KOPF)).toBe(true);
  });
});

// ── 3 + 4. Echte Prozesse ────────────────────────────────────────────────────

function lauf(skript: string, args: string[], payload: object, env: Record<string, string>): Promise<{ stdout: string; ms: number }> {
  return new Promise((fertig, fehler) => {
    const start = Date.now();
    const kind = spawn(process.execPath, [skript, ...args], { env });
    let stdout = '';
    kind.stdout.on('data', (d) => { stdout += d; });
    kind.on('error', fehler);
    kind.on('close', () => fertig({ stdout, ms: Date.now() - start }));
    kind.stdin.end(JSON.stringify(payload));
  });
}

function basisUmfeld(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  // Nur was das Betriebssystem zum Starten braucht, NICHT die echte Umgebung mit einem echten CACHLY_JWT.
  for (const k of ['PATH', 'PATHEXT', 'SystemRoot', 'ComSpec', 'WINDIR', 'TEMP', 'TMP']) {
    const v = process.env[k];
    if (v) env[k] = v;
  }
  return { ...env, CACHLY_API_URL: apiUrl, CACHLY_LERNEN: '0', CACHLY_POSTFACH: '0', CACHLY_NO_TELEMETRY: '1', ...extra };
}

describe('Das echte Hook-Buendel (Plugin und Projekt-Install)', () => {
  let tmp: string;
  let umfeld: Record<string, string>;
  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'cachly-korrektur-buendel-'));
    const heim = join(tmp, 'heim');
    const projekt = join(tmp, 'projekt');
    mkdirSync(join(heim, '.cachly'), { recursive: true });
    mkdirSync(projekt, { recursive: true });
    writeFileSync(join(heim, '.cachly', 'credentials.json'), JSON.stringify({ apiKey: 'cky_test', instanceId: instanz }));
    umfeld = basisUmfeld({ HOME: heim, USERPROFILE: heim, CLAUDE_PROJECT_DIR: projekt });
  });
  afterEach(() => { rmSync(tmp, { recursive: true, force: true }); });

  const prompt = (text: string) => ({ hook_event_name: 'UserPromptSubmit', prompt: text, session_id: 'b1', cwd: '/repo' });

  it('Korrektur: Hinweis in der Ausgabe des Prozesses; normale Frage: keiner', async () => {
    const k = await lauf(BUENDEL, ['UserPromptSubmit', '--plugin'], prompt(KORREKTUR), umfeld);
    expect(kontextVon(k.stdout).startsWith(KORREKTUR_HINWEIS_KOPF)).toBe(true);
    const n = await lauf(BUENDEL, ['UserPromptSubmit', '--plugin'], prompt(FACHFRAGE), umfeld);
    expect(kontextVon(n.stdout)).toContain('betrieb:fail2ban-bannt-deploy-kanal');
    expect(n.stdout).not.toContain('USER CORRECTION');
  }, 30_000);

  it('haengender Server: der Hinweis kommt nach der Frist, vor der Gesamtfrist des Hooks', async () => {
    haengt = true;
    const k = await lauf(BUENDEL, ['UserPromptSubmit', '--plugin'], prompt(KORREKTUR), { ...umfeld, CACHLY_KORREKTUR_FRIST_MS: '400' });
    expect(kontextVon(k.stdout).startsWith(KORREKTUR_HINWEIS_KOPF)).toBe(true);
    expect(k.ms).toBeLessThan(7000);
  }, 30_000);
});

describe('Der Repo-Hook (tools/ambient-recall/user-prompt-submit.mjs)', () => {
  const umfeld = (extra: Record<string, string> = {}) =>
    basisUmfeld({ CACHLY_JWT: 'cky_test', CACHLY_BRAIN_INSTANCE_ID: instanz, ...extra });
  const prompt = (text: string) => ({ hook_event_name: 'UserPromptSubmit', prompt: text, session_id: 'r1', cwd: HIER });

  it('Korrektur: Hinweis vorn, Lektion dahinter; normale Frage: keiner', async () => {
    const k = await lauf(REPO_HOOK, [], prompt(`${KORREKTUR} ${FACHFRAGE}`), umfeld());
    const ctx = kontextVon(k.stdout);
    expect(ctx.startsWith(KORREKTUR_HINWEIS_KOPF)).toBe(true);
    expect(ctx).toContain('betrieb:fail2ban-bannt-deploy-kanal');
    const n = await lauf(REPO_HOOK, [], prompt(FACHFRAGE), umfeld());
    expect(n.stdout).not.toContain('USER CORRECTION');
    expect(kontextVon(n.stdout)).toContain('betrieb:fail2ban-bannt-deploy-kanal');
  }, 30_000);

  it('haengender Server: der Hinweis kommt trotzdem', async () => {
    haengt = true;
    const k = await lauf(REPO_HOOK, [], prompt(KORREKTUR), umfeld({ CACHLY_KORREKTUR_FRIST_MS: '400' }));
    expect(kontextVon(k.stdout).startsWith(KORREKTUR_HINWEIS_KOPF)).toBe(true);
    expect(k.ms).toBeLessThan(7000);
  }, 30_000);
});
