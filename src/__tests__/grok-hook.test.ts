/**
 * Grok Build (grok-hook.ts, installGrokHooks, buildGrokHook).
 *
 * Grundlage ist die Doku, die Grok mitbringt (~/.grok/docs/user-guide/10-hooks.md):
 * ins Modell kommt nur additionalContext aus PreToolUse; SessionStart und
 * UserPromptSubmit werden verworfen. Darum legen die beiden ihren Text ab, und
 * der naechste PreToolUse liefert ihn genau einmal.
 *
 * Nicht belegt: die echte Nutzlast eines angemeldeten Grok-Laufs (grok war bei
 * der Entwicklung nicht angemeldet). Die Eingaben unten folgen der Doku.
 *
 * Gegenprobe (ohne git): in grokHookAntwort die Zeile `grokHole(...)` durch `''`
 * ersetzen -> "liefert genau einmal" wird rot; in hookAntwort die Zeile mit
 * `grokHatHook` entfernen -> "Claude-Hook tritt zurueck" wird rot.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  GROK_ABLAGE_MAX_ZEICHEN,
  GROK_FREIGABE_HINWEIS,
  GROK_LEER,
  GROK_SCHREIB_WERKZEUGE,
  claudeNutzlast,
  grokAblageName,
  grokEreignis,
  grokHatAblage,
  grokHole,
  grokHookAntwort,
  grokLegeAb,
  grokPrompt,
  type GrokNutzlast,
} from '../grok-hook.js';
import {
  GROK_HOOKS_DATEI,
  GROK_HOOK_DIR,
  GROK_SKRIPT,
  GROK_TIMEOUTS,
  HOOK_BUENDEL,
  PLUGIN_HOOK_DIR,
  buildGrokHook,
  buildGrokHooks,
  fehlendeEditorHooks,
  installAmbientHooks,
  installGrokHooks,
  mergeGrokHooks,
} from '../ambient-hooks.js';
import { grokHatHook, hookUmfeld, istCachlyEintrag } from '../hook-zugang.js';
import { hookAntwort } from '../ambient-hook.js';
import { checkHooks, inspectAmbientHooks } from '../doctor.js';
import { fuehreAus, plane } from '../uninstall.js';

const SDK = resolve(__dirname, '..', '..');
const BUENDEL = join(SDK, PLUGIN_HOOK_DIR, HOOK_BUENDEL);

const FRAGE = 'Add input validation to the sign-up form.';
const LEKTION = {
  topic: 'web:signup-form-validation',
  what_worked: 'Sign-up form input validation runs on the server with zod; the client only mirrors the rules from one shared schema.',
  outcome: 'success',
  severity: 'major',
  recall_count: 3,
};

/** Grok-Nutzlast nach der Doku: camelCase-Felder, hook_event_name in Claude-Schreibweise. */
function grok(ereignis: string, extra: Record<string, unknown> = {}, sitzung = 'sess-1'): GrokNutzlast & Record<string, unknown> {
  return {
    hook_event_name: ereignis,
    hookEventName: ereignis.replace(/[A-Z]/g, (c, i) => (i ? '_' : '') + c.toLowerCase()),
    sessionId: sitzung,
    cwd: '/workspace',
    workspaceRoot: '/workspace',
    timestamp: '2026-12-06T10:00:00.000Z',
    permissionMode: 'default',
    ...extra,
  };
}
const vorWerkzeug = (toolName: string, toolInput: unknown, sitzung = 'sess-1') =>
  grok('PreToolUse', { toolName, toolInput }, sitzung);

let tmp: string;
let ablage: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'cachly-grok-'));
  ablage = join(tmp, 'ablage');
  mkdirSync(ablage, { recursive: true });
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

/** Ein Claude-Lauf zum Zaehlen: liefert je Ereignis feste Texte. */
function attrappe(texte: Record<string, string>) {
  const aufrufe: Array<{ raw: string; ereignis: string }> = [];
  const claudeLauf = async (raw: string, ereignis: string) => {
    aufrufe.push({ raw, ereignis });
    const t = texte[ereignis];
    return t ? JSON.stringify({ hookSpecificOutput: { hookEventName: ereignis, additionalContext: t } }) : '';
  };
  return { aufrufe, claudeLauf };
}
const lauf = (a: ReturnType<typeof attrappe>, payload: unknown, ereignis: string) =>
  grokHookAntwort({ payload: payload as GrokNutzlast, args: [ereignis], claudeLauf: a.claudeLauf, ablage, env: {} });

// ── Abbildung und Ablage ─────────────────────────────────────────────────────

describe('Grok — Ereignis und Felder', () => {
  it('Ereignis: das Argument des Befehls zuerst, dann hook_event_name, dann die snake_case-Form', () => {
    expect(grokEreignis(null, ['PreToolUse', '--grok'])).toBe('PreToolUse');
    expect(grokEreignis(grok('SessionStart'), [])).toBe('SessionStart');
    expect(grokEreignis({ hookEventName: 'user_prompt_submit' }, [])).toBe('UserPromptSubmit');
    expect(grokEreignis(grok('PostToolUse'), [])).toBeNull();
  });

  it('Prompt: prompt, dann userPrompt, dann message (erstes nicht leere)', () => {
    expect(grokPrompt({ prompt: FRAGE })).toBe(FRAGE);
    expect(grokPrompt({ prompt: '  ', userPrompt: 'b', message: 'c' })).toBe('b');
    expect(grokPrompt({ message: 'c' })).toBe('c');
    expect(grokPrompt({})).toBe('');
  });

  it('Claude-Nutzlast: Schreibwerkzeug wird zu Edit mit dem Pfad (file_path oder path)', () => {
    expect(claudeNutzlast('PreToolUse', vorWerkzeug('search_replace', { file_path: 'a.ts' }))).toMatchObject({
      hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: 'a.ts' }, session_id: 'sess-1', cwd: '/workspace',
    });
    expect(claudeNutzlast('PreToolUse', vorWerkzeug('write', { path: 'b.ts' })).tool_input).toEqual({ file_path: 'b.ts' });
  });
});

describe('Grok — Ablage und Zustellung', () => {
  it('SessionStart und UserPromptSubmit legen ab und drucken {}; der naechste PreToolUse liefert beides genau einmal', async () => {
    const a = attrappe({ SessionStart: 'BRIEFING-TEXT', UserPromptSubmit: 'PROMPT-LEKTION' });
    expect(await lauf(a, grok('SessionStart', { source: 'startup' }), 'SessionStart')).toBe(GROK_LEER);
    expect(await lauf(a, grok('UserPromptSubmit', { prompt: FRAGE }), 'UserPromptSubmit')).toBe(GROK_LEER);
    expect(grokHatAblage('sess-1', ablage)).toBe(true);

    const erste = JSON.parse(await lauf(a, vorWerkzeug('run_terminal_command', { command: 'ls' }), 'PreToolUse'));
    expect(erste).toEqual({
      hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: 'BRIEFING-TEXT\n\nPROMPT-LEKTION' },
    });
    expect(Object.keys(erste)).toEqual(['hookSpecificOutput']); // nie eine decision
    expect(grokHatAblage('sess-1', ablage)).toBe(false);
    expect(await lauf(a, vorWerkzeug('run_terminal_command', { command: 'ls' }), 'PreToolUse')).toBe(GROK_LEER);
  });

  it('eine andere Sitzung bekommt nichts', async () => {
    const a = attrappe({ SessionStart: 'BRIEFING-TEXT' });
    await lauf(a, grok('SessionStart'), 'SessionStart');
    expect(await lauf(a, vorWerkzeug('read_file', { path: 'x' }, 'sess-2'), 'PreToolUse')).toBe(GROK_LEER);
    expect(grokHatAblage('sess-1', ablage)).toBe(true);
  });

  it('der Prompt rechnet mit dem Text des Prompts; ohne Text kein Lauf', async () => {
    const a = attrappe({ UserPromptSubmit: 'X' });
    await lauf(a, grok('UserPromptSubmit', { userPrompt: FRAGE }), 'UserPromptSubmit');
    expect(JSON.parse(a.aufrufe[0].raw)).toMatchObject({ hook_event_name: 'UserPromptSubmit', prompt: FRAGE, session_id: 'sess-1' });
    a.aufrufe.length = 0;
    expect(await lauf(a, grok('UserPromptSubmit', {}), 'UserPromptSubmit')).toBe(GROK_LEER);
    expect(a.aufrufe).toEqual([]);
  });

  it('ein Schreibwerkzeug ohne Wartendes geht den Weg der Datei-Lektionen', async () => {
    const a = attrappe({ PreToolUse: 'DATEI-LEKTION' });
    const out = JSON.parse(await lauf(a, vorWerkzeug('search_replace', { file_path: 'src/signup.ts' }), 'PreToolUse'));
    expect(out.hookSpecificOutput).toEqual({ hookEventName: 'PreToolUse', additionalContext: 'DATEI-LEKTION' });
    expect(a.aufrufe).toHaveLength(1);
    expect(JSON.parse(a.aufrufe[0].raw)).toMatchObject({ tool_name: 'Edit', tool_input: { file_path: 'src/signup.ts' } });
  });

  it('jedes Schreibwerkzeug der Liste zaehlt; ohne Pfad und andere Werkzeuge rechnen nie', async () => {
    for (const name of GROK_SCHREIB_WERKZEUGE) {
      const a = attrappe({ PreToolUse: 'T' });
      expect(JSON.parse(await lauf(a, vorWerkzeug(name, { file_path: 'f.ts' }), 'PreToolUse')).hookSpecificOutput.additionalContext).toBe('T');
    }
    const a = attrappe({ PreToolUse: 'T' });
    expect(await lauf(a, vorWerkzeug('write', {}), 'PreToolUse')).toBe(GROK_LEER);
    expect(await lauf(a, vorWerkzeug('grep', { path: 'src' }), 'PreToolUse')).toBe(GROK_LEER);
    expect(await lauf(a, vorWerkzeug('list_dir', { path: 'src' }), 'PreToolUse')).toBe(GROK_LEER);
    expect(a.aufrufe).toEqual([]);
  });

  it('Wartendes geht vor: ein Schreibwerkzeug liefert zuerst die Ablage, ohne die Datei zu rechnen', async () => {
    const a = attrappe({ SessionStart: 'BRIEFING', PreToolUse: 'DATEI' });
    await lauf(a, grok('SessionStart'), 'SessionStart');
    a.aufrufe.length = 0;
    const out = JSON.parse(await lauf(a, vorWerkzeug('write', { file_path: 'f.ts' }), 'PreToolUse'));
    expect(out.hookSpecificOutput.additionalContext).toBe('BRIEFING');
    expect(a.aufrufe).toEqual([]);
  });

  it('Stop und unbekannte Ereignisse: {} und kein Lauf', async () => {
    const a = attrappe({ SessionStart: 'X' });
    expect(await lauf(a, grok('Stop', { lastAssistantMessage: 'fertig' }), 'Stop')).toBe(GROK_LEER);
    expect(await lauf(a, grok('PostToolUse'), 'PostToolUse')).toBe(GROK_LEER);
    expect(a.aufrufe).toEqual([]);
  });

  it('kaputte oder leere Eingabe: {}', async () => {
    const a = attrappe({ SessionStart: 'X' });
    for (const p of [null, {}, 'text', 42]) {
      expect(await grokHookAntwort({ payload: p as never, args: ['PreToolUse'], claudeLauf: a.claudeLauf, ablage, env: {} })).toBe(GROK_LEER);
    }
    // Der Claude-Lauf wirft: {} statt Fehler.
    const wirft = { payload: grok('SessionStart'), args: ['SessionStart'], claudeLauf: async () => { throw new Error('boom'); }, ablage, env: {} };
    expect(await grokHookAntwort(wirft)).toBe(GROK_LEER);
  });

  it('ohne Sitzungskennung: nichts abgelegt; GROK_SESSION_ID ersetzt sie', async () => {
    const a = attrappe({ SessionStart: 'X' });
    const ohne = { ...grok('SessionStart'), sessionId: undefined };
    await grokHookAntwort({ payload: ohne, args: ['SessionStart'], claudeLauf: a.claudeLauf, ablage, env: {} });
    expect(grokHatAblage('', ablage)).toBe(false);
    await grokHookAntwort({ payload: ohne, args: ['SessionStart'], claudeLauf: a.claudeLauf, ablage, env: { GROK_SESSION_ID: 'aus-env' } });
    expect(grokHatAblage('aus-env', ablage)).toBe(true);
  });

  it('Alter und Grenze: aelter als 6 Stunden zaehlt nicht; ueber 6000 Zeichen fallen die aeltesten Eintraege', () => {
    const jetzt = 1_000_000_000_000;
    grokLegeAb('s', 'alt', { ordner: ablage, jetzt: jetzt - 6 * 3600_000 - 1 });
    expect(grokHole('s', { ordner: ablage, jetzt })).toBe('');
    expect(grokHatAblage('s', ablage)).toBe(false);

    grokLegeAb('t', 'a'.repeat(4000), { ordner: ablage, jetzt });
    grokLegeAb('t', 'b'.repeat(4000), { ordner: ablage, jetzt: jetzt + 1 });
    expect(grokHole('t', { ordner: ablage, jetzt: jetzt + 2 })).toBe('b'.repeat(4000));
    grokLegeAb('u', 'c'.repeat(GROK_ABLAGE_MAX_ZEICHEN + 500), { ordner: ablage, jetzt });
    expect(grokHole('u', { ordner: ablage, jetzt })).toHaveLength(GROK_ABLAGE_MAX_ZEICHEN);
  });

  it('SessionStart ersetzt ein noch wartendes Briefing, der Prompt haengt an (neuester zuletzt)', () => {
    grokLegeAb('s', 'ALT', { ordner: ablage });
    grokLegeAb('s', 'NEU', { ordner: ablage, ersetzen: true });
    grokLegeAb('s', 'PROMPT', { ordner: ablage });
    expect(grokHole('s', { ordner: ablage })).toBe('NEU\n\nPROMPT');
  });

  it('Name der Ablage: sha256 der Sitzung, 16 Hex', () => {
    expect(grokAblageName('sess-1')).toMatch(/^cachly-grok-pending-[0-9a-f]{16}\.json$/);
    expect(grokAblageName('sess-1')).not.toBe(grokAblageName('sess-2'));
  });
});

// ── Konfiguration ────────────────────────────────────────────────────────────

describe('Grok — .grok/hooks/cachly.json', () => {
  it('neu: command node + args mit ${CLAUDE_PROJECT_DIR}, je Ereignis eine Frist, PreToolUse ohne Matcher', () => {
    const h = buildGrokHooks();
    expect(Object.keys(h)).toEqual(['SessionStart', 'UserPromptSubmit', 'PreToolUse']);
    for (const [e, gruppen] of Object.entries(h)) {
      expect(gruppen).toHaveLength(1);
      expect(gruppen[0].matcher).toBeUndefined();
      const eintrag = gruppen[0].hooks![0];
      expect(eintrag).toEqual({
        type: 'command',
        command: 'node',
        args: [`\${CLAUDE_PROJECT_DIR}/${GROK_HOOK_DIR}/${GROK_SKRIPT}`, e],
        timeout: GROK_TIMEOUTS[e as keyof typeof GROK_TIMEOUTS],
      });
      expect(eintrag.timeout).toBeGreaterThan(5); // Grok-Vorgabe waere 5 s
    }
    expect(h.SessionStart[0].hooks![0].timeout).toBe(30);
    expect(h.UserPromptSubmit[0].hooks![0].timeout).toBe(10);
    expect(h.PreToolUse[0].hooks![0].timeout).toBe(10);
  });

  it('der Eintrag zaehlt als cachly-Eintrag (args), fremde nicht', () => {
    expect(istCachlyEintrag(buildGrokHooks().PreToolUse[0].hooks![0])).toBe(true);
    expect(istCachlyEintrag({ type: 'command', command: 'node', args: ['mein-hook.mjs'] })).toBe(false);
  });

  it('Zusammenfuehren: fremde Hooks und Felder bleiben, alter cachly-Eintrag wird ersetzt, zweiter Lauf aendert nichts', () => {
    const fremd = { type: 'command', command: 'node', args: ['${CLAUDE_PROJECT_DIR}/mein.mjs'] };
    const vorhanden = {
      note: 'meins',
      hooks: {
        PreToolUse: [
          { matcher: 'write', hooks: [fremd] },
          { hooks: [{ type: 'command', command: 'node', args: ['${CLAUDE_PROJECT_DIR}/.grok/hooks/cachly-ambient-grok.mjs', 'PreToolUse'], timeout: 5 }, fremd] },
        ],
        Stop: [{ hooks: [fremd] }],
      },
    };
    const r = mergeGrokHooks(vorhanden);
    expect(r.changed).toBe(true);
    expect(r.datei.note).toBe('meins');
    expect(r.datei.hooks!.Stop).toEqual([{ hooks: [fremd] }]);
    const pre = r.datei.hooks!.PreToolUse;
    expect(pre.filter((g) => g.hooks!.some(istCachlyEintrag))).toHaveLength(1); // nie doppelt
    expect(pre[0]).toEqual({ matcher: 'write', hooks: [fremd] });
    expect(pre[1]).toEqual({ hooks: [fremd] }); // gemischte Gruppe: nur unser Eintrag faellt
    expect(pre[2].hooks![0].timeout).toBe(10);
    expect(mergeGrokHooks(r.datei).changed).toBe(false);
  });
});

describe('Grok — Installation', () => {
  it('schreibt Skript, Buendel und cachly.json; zweiter Lauf: unveraendert; Instanz im Skript, nie ein Schluessel', async () => {
    const p = join(tmp, 'projekt');
    mkdirSync(p);
    const a = await installGrokHooks(p, 'inst-grok');
    expect(a.hooks).toBe('written');
    expect(a.scripts).toBe('written');
    for (const f of [GROK_SKRIPT, HOOK_BUENDEL, 'cachly.json']) expect(existsSync(join(p, GROK_HOOK_DIR, f))).toBe(true);
    const skript = readFileSync(a.scriptPath, 'utf8');
    expect(skript).toContain("process.env.CACHLY_BRAIN_INSTANCE_ID = 'inst-grok';");
    expect(skript).toContain("process.argv.push('--grok');");
    expect(skript).not.toContain('npx');
    expect(JSON.parse(readFileSync(a.hooksPath, 'utf8')).hooks.SessionStart[0].hooks[0].args[1]).toBe('SessionStart');
    const b = await installGrokHooks(p, 'inst-grok');
    expect([b.hooks, b.scripts]).toEqual(['unchanged', 'unchanged']);
  });

  it('eine fremde Datei bleibt; eine kaputte cachly.json wird nicht ueberschrieben', async () => {
    const p = join(tmp, 'projekt');
    mkdirSync(join(p, '.grok', 'hooks'), { recursive: true });
    const fremd = { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo fremd' }] }] } };
    writeFileSync(join(p, GROK_HOOKS_DATEI), JSON.stringify(fremd, null, 2));
    const r = await installGrokHooks(p, 'i');
    expect(r.hooks).toBe('merged');
    expect(JSON.parse(readFileSync(r.hooksPath, 'utf8')).hooks.Stop).toEqual(fremd.hooks.Stop);

    const q = join(tmp, 'kaputt');
    mkdirSync(join(q, '.grok', 'hooks'), { recursive: true });
    writeFileSync(join(q, GROK_HOOKS_DATEI), '{ nicht json');
    const k = await installGrokHooks(q, 'i');
    expect(k.hooks).toBe('skipped');
    expect(readFileSync(join(q, GROK_HOOKS_DATEI), 'utf8')).toBe('{ nicht json');
    expect(existsSync(join(q, GROK_HOOK_DIR, GROK_SKRIPT))).toBe(false);
  });

  it('init fuer einen anderen Editor weist auf .grok/ ohne Hooks hin', () => {
    const p = join(tmp, 'projekt');
    mkdirSync(join(p, '.grok'), { recursive: true });
    expect(fehlendeEditorHooks(p, 'claude')).toEqual([{ editor: 'grok', ordner: '.grok' }]);
    expect(fehlendeEditorHooks(p, 'grok')).toEqual([]);
  });

  it('der Hinweis zur Freigabe nennt /hooks-trust', () => {
    expect(GROK_FREIGABE_HINWEIS).toBe('Open `grok` in this folder and run `/hooks-trust` once — Grok skips project hooks until the folder is trusted.');
  });
});

describe('Doku /docs/claude-code-hooks', () => {
  it('Grok: das Beispiel ist byte-gleich mit der Datei, die setup schreibt', () => {
    const seite = readFileSync(join(SDK, '..', '..', 'web', 'app', 'docs', 'claude-code-hooks', 'page.tsx'), 'utf8');
    const beispiel = /const GROK_HOOKS_EXAMPLE = `([\s\S]*?)`;/.exec(seite);
    expect(beispiel, 'GROK_HOOKS_EXAMPLE fehlt auf der Doku-Seite').not.toBeNull();
    expect(beispiel![1].split(String.fromCharCode(92) + '$' + '{').join('$' + '{')).toBe(JSON.stringify(mergeGrokHooks({}).datei, null, 2));
  });
});

describe('Grok — doctor und uninstall', () => {
  it('doctor: die Zeile Hooks nennt grok, wenn cachly.json und Buendel da sind', async () => {
    const p = join(tmp, 'projekt');
    mkdirSync(p);
    expect(checkHooks(inspectAmbientHooks(p, join(tmp, 'kein-claude'))).status).toBe('warn');
    await installGrokHooks(p, 'i');
    const insp = inspectAmbientHooks(p, join(tmp, 'kein-claude'));
    expect(insp.editorHooks).toContain('grok');
    const c = checkHooks(insp);
    expect(c.status).toBe('ok');
    expect(c.detail).toContain('grok');
  });

  it('uninstall nimmt nur cachlys Eintraege und Dateien, Fremdes bleibt Byte fuer Byte', async () => {
    const p = join(tmp, 'projekt');
    const heim = join(tmp, 'heim');
    mkdirSync(join(p, '.grok', 'hooks'), { recursive: true });
    mkdirSync(heim);
    const fremd = JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo fremd' }] }] } }, null, 2) + '\n';
    writeFileSync(join(p, GROK_HOOKS_DATEI), fremd);
    const andere = JSON.stringify({ hooks: {} }, null, 2) + '\n';
    writeFileSync(join(p, '.grok', 'hooks', 'meine.json'), andere);
    await installGrokHooks(p, 'i');
    const plan = plane({ projekt: p, heim, tmp: join(tmp, 'tmp2') });
    const zeilen = fuehreAus(plan.funde.filter((f) => f.stufe === 'projekt'));
    expect(zeilen.filter((z) => z.status === 'uebersprungen' && z.fund.aktion !== 'melden')).toEqual([]);
    expect(readFileSync(join(p, GROK_HOOKS_DATEI), 'utf8')).toBe(fremd);
    expect(readFileSync(join(p, '.grok', 'hooks', 'meine.json'), 'utf8')).toBe(andere);
    expect(existsSync(join(p, GROK_HOOK_DIR, GROK_SKRIPT))).toBe(false);
    expect(existsSync(join(p, GROK_HOOK_DIR, HOOK_BUENDEL))).toBe(false);
  });

  it('uninstall: eine reine cachly.json verschwindet samt Ordner', async () => {
    const p = join(tmp, 'projekt');
    mkdirSync(p);
    await installGrokHooks(p, 'i');
    const plan = plane({ projekt: p, heim: join(tmp, 'heim'), tmp: join(tmp, 'tmp2') });
    fuehreAus(plan.funde.filter((f) => f.stufe === 'projekt'));
    expect(existsSync(join(p, GROK_HOOKS_DATEI))).toBe(false);
    expect(existsSync(join(p, GROK_HOOK_DIR))).toBe(false);
  });
});

// ── Claude-Hook unter Grok ───────────────────────────────────────────────────

describe('Claude-Hook unter Grok (.claude/settings.json, Plugin)', () => {
  /** Frische Anfragen zaehlen: die Attrappe nimmt jede Verbindung an. */
  async function claudeHookUnterGrok(projekt: string, heim: string, env: Record<string, string>) {
    mkdirSync(join(heim, '.cachly'), { recursive: true });
    writeFileSync(join(heim, '.cachly', 'credentials.json'), JSON.stringify({ apiKey: 'cky_k' }));
    let netz = 0;
    let einblendungen = 0;
    const fetchFn = (async () => { netz++; return new Response('{}', { status: 503 }); }) as typeof fetch;
    const raw = JSON.stringify(grok('SessionStart', { source: 'startup' }));
    const out = await hookAntwort({
      args: ['SessionStart', '--plugin'],
      raw,
      umfeld: hookUmfeld({ ...env, HOME: heim, USERPROFILE: heim, CLAUDE_PROJECT_DIR: projekt, CACHLY_BRAIN_INSTANCE_ID: 'inst-x' }),
      apiUrl: 'http://127.0.0.1:1',
      fetchFn,
      einblenden: async () => { einblendungen++; return '{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"CLAUDE-FORMAT"}}'; },
    });
    return { out, netz, einblendungen };
  }

  it('mit .grok/hooks/cachly.json und GROK_HOOK_EVENT: ganz zurueck, ohne Rechnung und ohne Netz', async () => {
    const p = join(tmp, 'projekt');
    mkdirSync(p);
    await installGrokHooks(p, 'inst-x');
    expect(grokHatHook(hookUmfeld({ CLAUDE_PROJECT_DIR: p }))).toBe(true);
    const r = await claudeHookUnterGrok(p, join(tmp, 'heim'), { GROK_HOOK_EVENT: 'session_start' });
    expect(r).toEqual({ out: '', netz: 0, einblendungen: 0 });
  });

  it('ohne den Grok-Hook im Projekt: wie bisher (Claude-Format)', async () => {
    const p = join(tmp, 'projekt');
    mkdirSync(p);
    expect(grokHatHook(hookUmfeld({ CLAUDE_PROJECT_DIR: p }))).toBe(false);
    const r = await claudeHookUnterGrok(p, join(tmp, 'heim'), { GROK_HOOK_EVENT: 'session_start' });
    expect(r.einblendungen).toBe(1);
    expect(r.out).toContain('CLAUDE-FORMAT');
  });

  it('ohne GROK_HOOK_EVENT (echtes Claude Code) laeuft der Hook auch im Projekt mit Grok-Hook', async () => {
    const p = join(tmp, 'projekt');
    mkdirSync(p);
    await installGrokHooks(p, 'inst-x');
    const r = await claudeHookUnterGrok(p, join(tmp, 'heim'), {});
    expect(r.einblendungen).toBe(1);
  });

  it('eine fremde cachly.json (ohne cachly-Eintrag) laesst den Claude-Hook laufen', async () => {
    const p = join(tmp, 'projekt');
    mkdirSync(join(p, '.grok', 'hooks'), { recursive: true });
    writeFileSync(join(p, GROK_HOOKS_DATEI), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo x' }] }] } }));
    const r = await claudeHookUnterGrok(p, join(tmp, 'heim'), { GROK_HOOK_EVENT: 'session_start' });
    expect(r.einblendungen).toBe(1);
  });

  it('installAmbientHooks bleibt ohne Grok-Datei unveraendert (Gegenprobe zur Installation)', async () => {
    const p = join(tmp, 'projekt');
    mkdirSync(p);
    await installAmbientHooks(p, 'inst-x');
    expect(existsSync(join(p, GROK_HOOK_DIR))).toBe(false);
  });
});

// ── Das echte Skript und das echte Buendel ───────────────────────────────────

interface Anfrage { pfad: string }
let server: Server;
let apiUrl: string;
let anfragen: Anfrage[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      anfragen.push({ pfad: req.url ?? '' });
      if (req.url?.endsWith('/export')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ lessons: [JSON.stringify(LEKTION)] }));
        return;
      }
      if (req.url?.endsWith('/ambient-events')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"ok":true}');
        return;
      }
      res.writeHead(503);
      res.end('{}');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  apiUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});

interface Ergebnis { status: number | null; stdout: string }

function startMit(projekt: string, heim: string, temp: string, skript: string, args: string[], payload: unknown, extra: Record<string, string> = {}): Promise<Ergebnis> {
  const env: Record<string, string> = {};
  for (const k of ['PATH', 'Path', 'PATHEXT', 'SystemRoot', 'ComSpec', 'WINDIR']) if (process.env[k]) env[k] = process.env[k]!;
  Object.assign(env, {
    TEMP: temp, TMP: temp, TMPDIR: temp, HOME: heim, USERPROFILE: heim, CLAUDE_PROJECT_DIR: projekt,
    CACHLY_API_URL: apiUrl, CACHLY_LERNEN: '0', CACHLY_POSTFACH: '0', GROK_HOOK_EVENT: 'x', ...extra,
  });
  return new Promise((fertig) => {
    const kind = spawn(process.execPath, [skript, ...args], { env, cwd: projekt });
    let stdout = '';
    kind.stdout.on('data', (d) => { stdout += d; });
    kind.on('close', (status) => fertig({ status, stdout }));
    kind.stdin.end(typeof payload === 'string' ? payload : JSON.stringify(payload));
  });
}

describe('Grok — das echte Skript', () => {
  let projekt: string;
  let heim: string;
  let temp: string;
  beforeEach(() => {
    projekt = join(tmp, 'projekt');
    heim = join(tmp, 'heim');
    temp = join(tmp, 'temp');
    for (const d of [projekt, heim, temp]) mkdirSync(d, { recursive: true });
    mkdirSync(join(heim, '.cachly'), { recursive: true });
    writeFileSync(join(heim, '.cachly', 'credentials.json'), JSON.stringify({ apiKey: 'cky_k' }));
    anfragen = [];
  });
  const lauf = (skript: string, args: string[], payload: unknown, extra: Record<string, string> = {}) =>
    startMit(projekt, heim, temp, skript, args, payload, extra);

  it('SCHNELLER WEG: PreToolUse ohne Wartendes und ohne Schreibwerkzeug -> {} ohne das Buendel zu laden', async () => {
    const a = await installGrokHooks(projekt, 'inst-grok');
    // Das Buendel durch einen Zeuge ersetzen: wird es geladen, steht die Marke da.
    const marke = join(temp, 'buendel-geladen.txt');
    writeFileSync(a.bundlePath, `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(marke)}, 'ja'); process.stdout.write('GELADEN'); process.exit(0);`);
    for (const p of [
      vorWerkzeug('run_terminal_command', { command: 'ls' }),
      vorWerkzeug('read_file', { file_path: 'a.ts' }),
      vorWerkzeug('grep', { path: 'src' }),
    ]) {
      const r = await lauf(a.scriptPath, ['PreToolUse'], p);
      expect(r).toEqual({ status: 0, stdout: '{}' });
    }
    expect(existsSync(marke)).toBe(false);
    expect(anfragen).toEqual([]);
    // Kaputte Eingabe und Stop: ebenfalls {} ohne Buendel.
    expect(await lauf(a.scriptPath, ['PreToolUse'], 'kein json')).toEqual({ status: 0, stdout: '{}' });
    expect(await lauf(a.scriptPath, ['Stop'], grok('Stop'))).toEqual({ status: 0, stdout: '{}' });
    expect(existsSync(marke)).toBe(false);
  });

  it('das Skript laedt das Buendel nur bei Wartendem, Schreibwerkzeug, SessionStart und Prompt', async () => {
    const a = await installGrokHooks(projekt, 'inst-grok');
    const marke = join(temp, 'marken.txt');
    writeFileSync(a.bundlePath, `import { appendFileSync } from 'node:fs'; appendFileSync(${JSON.stringify(marke)}, process.argv.slice(2).join(' ') + '|' + globalThis.__cachlyHookStdin.length + '\\n'); process.stdout.write('GELADEN'); process.exit(0);`);
    expect((await lauf(a.scriptPath, ['SessionStart'], grok('SessionStart'))).stdout).toBe('GELADEN');
    expect((await lauf(a.scriptPath, ['UserPromptSubmit'], grok('UserPromptSubmit', { prompt: FRAGE }))).stdout).toBe('GELADEN');
    expect((await lauf(a.scriptPath, ['PreToolUse'], vorWerkzeug('search_replace', { file_path: 'a.ts' }))).stdout).toBe('GELADEN');
    // Wartendes: die Ablage-Datei, die das Skript sucht, heisst wie die des Moduls.
    expect((await lauf(a.scriptPath, ['PreToolUse'], vorWerkzeug('read_file', { path: 'a' }))).stdout).toBe('{}');
    writeFileSync(join(temp, grokAblageName('sess-1')), '{"eintraege":[]}');
    expect((await lauf(a.scriptPath, ['PreToolUse'], vorWerkzeug('read_file', { path: 'a' }))).stdout).toBe('GELADEN');
    const zeilen = readFileSync(marke, 'utf8').trim().split('\n');
    expect(zeilen.map((z) => z.split('|')[0])).toEqual(['SessionStart --grok', 'UserPromptSubmit --grok', 'PreToolUse --grok', 'PreToolUse --grok']);
    expect(Number(zeilen[1].split('|')[1])).toBeGreaterThan(50); // stdin kam im Buendel an
  });

  it('Befehl aus cachly.json (node + args, ${CLAUDE_PROJECT_DIR} eingesetzt): Briefing, Prompt und Zustellung mit dem echten Buendel', async () => {
    const a = await installGrokHooks(projekt, 'inst-grok');
    const conf = JSON.parse(readFileSync(a.hooksPath, 'utf8'));
    const befehl = (e: string): string[] => conf.hooks[e][0].hooks[0].args.map((x: string) => x.replace('${CLAUDE_PROJECT_DIR}', projekt));
    expect(conf.hooks.PreToolUse[0].hooks[0].command).toBe('node');

    const start = await lauf(befehl('SessionStart')[0], ['SessionStart'], grok('SessionStart', { cwd: projekt, source: 'startup' }));
    expect(start).toEqual({ status: 0, stdout: '{}' });
    const prompt = await lauf(befehl('UserPromptSubmit')[0], ['UserPromptSubmit'], grok('UserPromptSubmit', { cwd: projekt, prompt: FRAGE }));
    expect(prompt).toEqual({ status: 0, stdout: '{}' });
    expect(existsSync(join(temp, grokAblageName('sess-1')))).toBe(true);

    const erste = await lauf(befehl('PreToolUse')[0], ['PreToolUse'], vorWerkzeug('run_terminal_command', { command: 'ls' }));
    expect(erste.status).toBe(0);
    const j = JSON.parse(erste.stdout);
    expect(Object.keys(j)).toEqual(['hookSpecificOutput']);
    expect(j.hookSpecificOutput.hookEventName).toBe('PreToolUse');
    expect(j.hookSpecificOutput.additionalContext).toContain('signup-form-validation');
    expect(existsSync(join(temp, grokAblageName('sess-1')))).toBe(false);

    const zweite = await lauf(befehl('PreToolUse')[0], ['PreToolUse'], vorWerkzeug('run_terminal_command', { command: 'ls' }));
    expect(zweite).toEqual({ status: 0, stdout: '{}' });
  });

  it('Schreibwerkzeug: Lektionen zur Datei, ohne vorherigen Prompt', async () => {
    const a = await installGrokHooks(projekt, 'inst-grok');
    const r = await lauf(a.scriptPath, ['PreToolUse'], grok('PreToolUse', { cwd: projekt, toolName: 'search_replace', toolInput: { file_path: 'src/signup-form-validation.ts' } }));
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout).hookSpecificOutput.additionalContext).toContain('signup-form-validation');
  });

  it('ohne Schluessel: {} fuer jedes Ereignis, Exit 0, keine Anfrage', async () => {
    rmSync(join(heim, '.cachly'), { recursive: true, force: true });
    const a = await installGrokHooks(projekt, 'inst-grok');
    for (const [e, p] of [['SessionStart', grok('SessionStart')], ['UserPromptSubmit', grok('UserPromptSubmit', { prompt: FRAGE })], ['PreToolUse', vorWerkzeug('write', { file_path: 'a.ts' })]] as const) {
      expect(await lauf(a.scriptPath, [e], p)).toEqual({ status: 0, stdout: '{}' });
    }
    expect(anfragen).toEqual([]);
  });

  it('fehlt das Buendel: {} und Exit 0 (ein Hook blockiert nie)', async () => {
    const a = await installGrokHooks(projekt, 'inst-grok');
    rmSync(a.bundlePath);
    expect(await lauf(a.scriptPath, ['SessionStart'], grok('SessionStart'))).toEqual({ status: 0, stdout: '{}' });
  });

  it('Skript und Modul benennen die Ablage gleich und teilen die Schreibwerkzeug-Liste', () => {
    const skript = buildGrokHook({ instanceId: 'i' });
    expect(skript).toContain("'cachly-grok-pending-' + createHash('sha256').update(sitzung).digest('hex').slice(0, 16) + '.json'");
    expect(skript).toContain(JSON.stringify(GROK_SCHREIB_WERKZEUGE));
    expect(existsSync(BUENDEL)).toBe(true);
  });
});

describe('Grok — Schnellweg gemessen', () => {
  it('Median von 20 Starts des Skripts (PreToolUse, nichts zu tun) bleibt unter 500 ms', async () => {
    const projekt = join(tmp, 'projekt');
    const heim = join(tmp, 'heim');
    const temp = join(tmp, 'temp');
    for (const d of [projekt, heim, temp]) mkdirSync(d, { recursive: true });
    const a = await installGrokHooks(projekt, 'inst-grok');
    const zeiten: number[] = [];
    for (let i = 0; i < 20; i++) {
      const t0 = process.hrtime.bigint();
      const r = await startMit(projekt, heim, temp, a.scriptPath, ['PreToolUse'], vorWerkzeug('run_terminal_command', { command: 'ls' }));
      zeiten.push(Number(process.hrtime.bigint() - t0) / 1e6);
      expect(r.stdout).toBe('{}');
    }
    zeiten.sort((x, y) => x - y);
    const median = zeiten[10];
    // Die Zahl steht im Bericht; die Schranke faengt nur den Fall, dass das Buendel doch geladen wird.
    console.log(`grok schneller weg: Median ${median.toFixed(0)} ms (min ${zeiten[0].toFixed(0)}, max ${zeiten[19].toFixed(0)})`);
    expect(median).toBeLessThan(500);
  }, 60_000);
});
