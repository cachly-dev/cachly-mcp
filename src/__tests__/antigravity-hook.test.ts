// Google Antigravity (agy, IDE): Abbildung, Einmal-je-Prompt, Projektwurzel,
// Installation in .agents/hooks.json, Rueckbau und die Reihenfolge der Zugangsdaten.
// Die Eingaben folgen der Probe vom 06.12.2026 (siehe antigravity-hook.ts).

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  ANTIGRAVITY_HOOK_EVENTS,
  antigravityAusgabe,
  antigravityEreignis,
  antigravityHookAntwort,
  antigravityWurzel,
  claudeNutzlast,
  raeumeAblagen,
} from '../antigravity-hook.js';
import {
  ANTIGRAVITY_HOOKS_DATEI,
  ANTIGRAVITY_SKRIPT,
  ANTIGRAVITY_TIMEOUTS_S,
  antigravityBefehl,
  installAntigravityHooks,
  mergeAntigravityHooks,
} from '../ambient-hooks.js';
import { entferneAntigravityHooks } from '../uninstall.js';
import { editorVon, hookAntwort } from '../ambient-hook.js';
import { findeInstanz, findeSchluessel, type HookUmfeld } from '../hook-zugang.js';

const INSTANZ = '8e03addd-a2d9-406e-bcbb-d6d8c938a3d0';
const ANDERE = '11111111-2222-4333-8444-555555555555';
const WURZEL = 'C:\\tmp\\agy-hook-probe';

/** Eingabe wie in der Probe: camelCase, Wurzel in cwd. */
function agy(ereignis: string, extra: Record<string, unknown> = {}) {
  return {
    artifactDirectoryPath: 'C:\\x\\artifacts',
    conversationId: 'conv-1',
    cwd: WURZEL,
    hookEventName: ereignis,
    lastUserInput: 'Fix the login bug',
    modelName: 'gemini-3',
    rootConversationId: 'conv-1',
    transcriptPath: 'C:\\x\\t.json',
    workspacePaths: [WURZEL],
    ...extra,
  };
}
const start = (extra?: Record<string, unknown>) => agy('SessionStart', extra);
const prompt = (extra?: Record<string, unknown>) => agy('PreInvocation', { initialNumSteps: 0, invocationNum: 1, ...extra });

const claudeAntwort = (e: string, text: string) =>
  JSON.stringify({ hookSpecificOutput: { hookEventName: e, additionalContext: text } });

let ordner: string;
beforeEach(() => { ordner = mkdtempSync(join(tmpdir(), 'cachly-agy-test-')); });
afterEach(() => { rmSync(ordner, { recursive: true, force: true }); });

function lauf() {
  const aufrufe: Array<{ e: string; claude: Record<string, unknown> }> = [];
  const claudeLauf = async (raw: string, e: string) => {
    aufrufe.push({ e, claude: JSON.parse(raw) });
    return claudeAntwort(e, 'LEKTION');
  };
  return { aufrufe, claudeLauf };
}

describe('Antigravity — Abbildung und Ausgabe', () => {
  it('kennt genau SessionStart und PreInvocation; das Ereignis kommt aus der Eingabe, sonst aus den Argumenten', () => {
    expect([...ANTIGRAVITY_HOOK_EVENTS]).toEqual(['SessionStart', 'PreInvocation']);
    expect(antigravityEreignis(prompt(), [])).toBe('PreInvocation');
    expect(antigravityEreignis(null, ['x', 'SessionStart'])).toBe('SessionStart');
    expect(antigravityEreignis(agy('PreToolUse'), ['SessionStart'])).toBeNull();
    expect(antigravityEreignis(agy('Stop'), [])).toBeNull();
  });

  it('SessionStart wird Claude-SessionStart (startup, conversationId, Wurzel)', () => {
    expect(claudeNutzlast('SessionStart', start(), WURZEL)).toEqual({
      hook_event_name: 'SessionStart', source: 'startup', session_id: 'conv-1', cwd: WURZEL,
    });
  });

  it('PreInvocation wird Claude-UserPromptSubmit mit lastUserInput als Prompt', () => {
    expect(claudeNutzlast('PreInvocation', prompt(), WURZEL)).toEqual({
      hook_event_name: 'UserPromptSubmit', prompt: 'Fix the login bug', session_id: 'conv-1', cwd: WURZEL,
    });
  });

  it('Ausgabe: injectSteps mit systemMessage, sonst {}', () => {
    expect(JSON.parse(antigravityAusgabe('Hallo'))).toEqual({ injectSteps: [{ systemMessage: { systemMessage: 'Hallo' } }] });
    expect(antigravityAusgabe('')).toBe('{}');
  });

  it('beide Ereignisse liefern genau eine JSON-Zeile mit dem Text', async () => {
    const { aufrufe, claudeLauf } = lauf();
    const a = await antigravityHookAntwort({ payload: start(), args: [], claudeLauf, ablageOrdner: ordner });
    const b = await antigravityHookAntwort({ payload: prompt(), args: [], claudeLauf, ablageOrdner: ordner });
    for (const aus of [a, b]) {
      expect(aus.includes('\n')).toBe(false);
      expect(JSON.parse(aus)).toEqual({ injectSteps: [{ systemMessage: { systemMessage: 'LEKTION' } }] });
    }
    expect(aufrufe.map((x) => x.e)).toEqual(['SessionStart', 'UserPromptSubmit']);
  });

  it('nie werfen: ein Fehler im Lauf ergibt {}; ein fremdes Ereignis ergibt nichts', async () => {
    const kaputt = async () => { throw new Error('Netz'); };
    expect(await antigravityHookAntwort({ payload: start(), args: [], claudeLauf: kaputt, ablageOrdner: ordner })).toBe('{}');
    const { claudeLauf } = lauf();
    expect(await antigravityHookAntwort({ payload: agy('PreToolUse'), args: [], claudeLauf, ablageOrdner: ordner })).toBe('');
    expect(await antigravityHookAntwort({ payload: null, args: [], claudeLauf, ablageOrdner: ordner })).toBe('');
  });
});

describe('Antigravity — einmal je Prompt', () => {
  it('derselbe Prompt zweimal: erst Text, dann {}; ein neuer Prompt wird wieder eingeblendet', async () => {
    const { aufrufe, claudeLauf } = lauf();
    const lass = (p: unknown) => antigravityHookAntwort({ payload: p as never, args: [], claudeLauf, ablageOrdner: ordner });
    expect(JSON.parse(await lass(prompt())).injectSteps).toBeDefined();
    expect(await lass(prompt({ invocationNum: 2, initialNumSteps: 4 }))).toBe('{}');
    expect(await lass(prompt({ invocationNum: 3 }))).toBe('{}');
    expect(JSON.parse(await lass(prompt({ lastUserInput: 'Now add tests' }))).injectSteps).toBeDefined();
    expect(aufrufe.length).toBe(2);
  });

  it('jede Unterhaltung fuer sich', async () => {
    const { aufrufe, claudeLauf } = lauf();
    const lass = (p: unknown) => antigravityHookAntwort({ payload: p as never, args: [], claudeLauf, ablageOrdner: ordner });
    await lass(prompt());
    expect(JSON.parse(await lass(prompt({ conversationId: 'conv-2' }))).injectSteps).toBeDefined();
    expect(aufrufe.length).toBe(2);
  });

  it('leerer lastUserInput bei PreInvocation: {} ohne Lauf; SessionStart beruehrt die Sperre nicht', async () => {
    const { aufrufe, claudeLauf } = lauf();
    expect(await antigravityHookAntwort({ payload: prompt({ lastUserInput: '  ' }), args: [], claudeLauf, ablageOrdner: ordner })).toBe('{}');
    expect(aufrufe).toEqual([]);
    // SessionStart kennt den Prompt schon (Falle 2), merkt ihn sich aber nicht.
    await antigravityHookAntwort({ payload: start(), args: [], claudeLauf, ablageOrdner: ordner });
    expect(JSON.parse(await antigravityHookAntwort({ payload: prompt(), args: [], claudeLauf, ablageOrdner: ordner })).injectSteps).toBeDefined();
  });

  // Bis 27.12.2026 raeumte SessionStart selbst auf und las dafuer den ganzen Temp-Ordner, waehrend der Mensch wartete.
  it('die Ablage liegt im Ordner, ist gueltiges JSON, und raeumeAblagen (Nebenlauf) raeumt Dateien ueber 6 Stunden weg', async () => {
    const { claudeLauf } = lauf();
    await antigravityHookAntwort({ payload: prompt(), args: [], claudeLauf, ablageOrdner: ordner });
    const dateien = readdirSync(ordner);
    expect(dateien).toHaveLength(1);
    expect(dateien[0]).toMatch(/^cachly-agy-[0-9a-f]{16}\.json$/);
    expect(typeof JSON.parse(readFileSync(join(ordner, dateien[0]), 'utf8')).fp).toBe('string');
    const alt = join(ordner, 'cachly-agy-0000000000000000.json');
    writeFileSync(alt, '{}');
    const vorSiebenStunden = new Date(Date.now() - 7 * 3600_000);
    utimesSync(alt, vorSiebenStunden, vorSiebenStunden);
    await antigravityHookAntwort({ payload: start(), args: [], claudeLauf, ablageOrdner: ordner });
    expect(existsSync(alt)).toBe(true);
    raeumeAblagen(ordner);
    expect(existsSync(alt)).toBe(false);
    expect(readdirSync(ordner)).toContain(dateien[0]);
  });
});

describe('Antigravity — Projektwurzel', () => {
  it('cwd gilt vor workspacePaths, dann der Elternordner von .agents, sonst der Prozessordner', () => {
    expect(antigravityWurzel(agy('SessionStart', { cwd: 'C:\\a', workspacePaths: ['C:\\b'] }), 'C:\\x\\.agents')).toBe('C:\\a');
    expect(antigravityWurzel({ workspacePaths: ['C:\\b'] }, resolve('/p/.agents'))).toBe('C:\\b');
    expect(antigravityWurzel(null, resolve('/p/.agents'))).toBe(resolve('/p'));
    expect(antigravityWurzel(null, resolve('/p/q'))).toBe(resolve('/p/q'));
  });

  it('der Lauf rechnet mit der Wurzel aus cwd, auch wenn der Prozess in .agents steht (Zugang und Empfaenger)', async () => {
    const projekt = join(ordner, 'projekt');
    const heim = join(ordner, 'heim');
    mkdirSync(join(projekt, '.agents'), { recursive: true });
    mkdirSync(heim, { recursive: true });
    writeFileSync(join(projekt, '.agents', 'mcp_config.json'), JSON.stringify({
      mcpServers: { cachly: { env: { CACHLY_JWT: 'cky_projekt', CACHLY_BRAIN_INSTANCE_ID: INSTANZ } } },
    }));
    const gesehen: Array<{ jwt: string; instanceId: string; editor?: string }> = [];
    // umfeld.projekt zeigt auf .agents wie process.cwd() im echten Hook.
    const umfeld: HookUmfeld = { env: {}, heim, projekt: join(projekt, '.agents') };
    const raw = JSON.stringify(start({ cwd: projekt, workspacePaths: [projekt] }));
    const aus = await hookAntwort({
      args: ['--antigravity', 'SessionStart'],
      raw,
      umfeld,
      apiUrl: 'http://127.0.0.1:1',
      einblenden: async (_r, d) => { gesehen.push({ jwt: d.cfg.jwt, instanceId: d.cfg.instanceId, editor: d.editor }); return 'BRIEFING'; },
    });
    // Ohne die Wurzel aus cwd faende der Hook den Schluessel nicht.
    expect(gesehen).toEqual([{ jwt: 'cky_projekt', instanceId: INSTANZ, editor: 'antigravity' }]);
    expect(aus).toBeDefined();
  });

  it('der Empfaenger des Postfachs heisst antigravity', () => {
    expect(editorVon(['--antigravity'], null)).toBe('antigravity');
  });
});

describe('Antigravity — .agents/hooks.json', () => {
  let projekt: string;
  beforeEach(() => { projekt = join(ordner, 'mein projekt'); mkdirSync(projekt, { recursive: true }); });
  const datei = () => join(projekt, ANTIGRAVITY_HOOKS_DATEI);

  it('schreibt den Schluessel cachly mit beiden Ereignissen, absolutem Pfad und Frist 10', async () => {
    const r = await installAntigravityHooks(projekt, INSTANZ);
    expect(r.hooks).toBe('written');
    const j = JSON.parse(readFileSync(datei(), 'utf8'));
    expect(Object.keys(j)).toEqual(['cachly']);
    expect(Object.keys(j.cachly)).toEqual(['SessionStart', 'PreInvocation']);
    const skript = resolve(projekt, '.agents/hooks', ANTIGRAVITY_SKRIPT).replace(/\\/g, '/');
    for (const e of ['SessionStart', 'PreInvocation'] as const) {
      expect(j.cachly[e]).toEqual([{ type: 'command', command: `node "${skript}" ${e}`, timeout: ANTIGRAVITY_TIMEOUTS_S[e] }]);
    }
    expect(ANTIGRAVITY_TIMEOUTS_S.SessionStart).toBe(10);
    expect(existsSync(r.bundlePath)).toBe(true);
    expect(readFileSync(r.scriptPath, 'utf8')).toContain("process.argv.push('--antigravity')");
    expect(readFileSync(r.scriptPath, 'utf8')).toContain(INSTANZ);
    // Zweiter Lauf aendert nichts.
    const zweit = await installAntigravityHooks(projekt, INSTANZ);
    expect([zweit.hooks, zweit.scripts]).toEqual(['unchanged', 'unchanged']);
  });

  it('Befehl: ohne Leerzeichen keine Anfuehrungszeichen, Rueckstriche werden Schraegstriche', () => {
    expect(antigravityBefehl('C:\\p\\.agents\\hooks\\x.mjs', 'PreInvocation')).toBe('node C:/p/.agents/hooks/x.mjs PreInvocation');
    expect(antigravityBefehl('C:\\mit leer\\x.mjs', 'SessionStart')).toBe('node "C:/mit leer/x.mjs" SessionStart');
  });

  it('fuehrt zusammen: fremde Hook-Namen bleiben unveraendert, nur cachly wird gesetzt oder ersetzt', async () => {
    const fremd = { 'anderes-werkzeug': { SessionStart: [{ type: 'command', command: 'node /x.mjs', timeout: 5 }] } };
    mkdirSync(join(projekt, '.agents'), { recursive: true });
    writeFileSync(datei(), JSON.stringify({ ...fremd, cachly: { SessionStart: [{ type: 'command', command: 'node alt.mjs' }] } }, null, 4));
    const r = await installAntigravityHooks(projekt, INSTANZ);
    expect(r.hooks).toBe('merged');
    const j = JSON.parse(readFileSync(datei(), 'utf8'));
    expect(j['anderes-werkzeug']).toEqual(fremd['anderes-werkzeug']);
    expect(Object.keys(j.cachly)).toEqual(['SessionStart', 'PreInvocation']);
    expect(readFileSync(datei(), 'utf8')).toMatch(/^ {4}"/m); // Einzug des Nutzers bleibt
    expect(mergeAntigravityHooks(fremd, '/x/cachly-ambient-antigravity.mjs').datei['anderes-werkzeug']).toBe(fremd['anderes-werkzeug']);
  });

  it('eine kaputte Datei bleibt byte-gleich; es landen keine Skripte', async () => {
    mkdirSync(join(projekt, '.agents'), { recursive: true });
    const kaputt = '{ "cachly": { ';
    writeFileSync(datei(), kaputt);
    const r = await installAntigravityHooks(projekt, INSTANZ);
    expect(r.hooks).toBe('skipped');
    expect(r.grund).toBe('is not valid JSON');
    expect(readFileSync(datei(), 'utf8')).toBe(kaputt);
    expect(existsSync(r.scriptPath)).toBe(false);
  });

  it('ein cachly, das kein Objekt ist, und eine Datei, die kein Objekt ist, bleiben byte-gleich', async () => {
    mkdirSync(join(projekt, '.agents'), { recursive: true });
    for (const inhalt of ['{"cachly":"hallo"}\n', '[1,2]\n']) {
      writeFileSync(datei(), inhalt);
      const r = await installAntigravityHooks(projekt, INSTANZ);
      expect(r.hooks).toBe('skipped');
      expect(r.grund).toMatch(/not an? (JSON )?object/);
      expect(readFileSync(datei(), 'utf8')).toBe(inhalt);
    }
  });
});

describe('Antigravity — Deinstallation', () => {
  it('entfernt nur den Schluessel cachly; fremde Hook-Namen bleiben', async () => {
    const projekt = join(ordner, 'p');
    mkdirSync(join(projekt, '.agents'), { recursive: true });
    const fremd = { 'anderes-werkzeug': { SessionStart: [{ type: 'command', command: 'node /x.mjs' }] } };
    writeFileSync(join(projekt, ANTIGRAVITY_HOOKS_DATEI), JSON.stringify(fremd));
    await installAntigravityHooks(projekt, INSTANZ);
    const r = entferneAntigravityHooks(readFileSync(join(projekt, ANTIGRAVITY_HOOKS_DATEI), 'utf8'));
    if (r.art !== 'geaendert') throw new Error('erwartet: geaendert');
    expect(JSON.parse(r.nachher as string)).toEqual(fremd);
    expect(r.entfernt).toHaveLength(2);
  });

  it('bleibt nur {} uebrig, darf die Datei weg (nachher null); ein fremdes cachly ohne unseren Hook bleibt', () => {
    const nur = JSON.stringify({ cachly: { SessionStart: [{ type: 'command', command: 'node /a/cachly-ambient-antigravity.mjs SessionStart' }] } });
    const r = entferneAntigravityHooks(nur);
    expect(r).toMatchObject({ art: 'geaendert', nachher: null });
    expect(entferneAntigravityHooks('{"cachly":{"SessionStart":[{"command":"node fremd.mjs"}]}}')).toEqual({ art: 'nichts' });
    expect(entferneAntigravityHooks('kaputt')).toEqual({ art: 'unlesbar' });
  });
});

describe('Zugangsdaten: Antigravity zuerst aus der eigenen MCP-Konfiguration', () => {
  let heim: string;
  let projekt: string;
  const schreibe = (pfad: string, inhalt: unknown) => {
    mkdirSync(resolve(pfad, '..'), { recursive: true });
    writeFileSync(pfad, JSON.stringify(inhalt));
  };
  const mcp = (jwt: string, instanz: string) => ({ mcpServers: { cachly: { env: { CACHLY_JWT: jwt, CACHLY_BRAIN_INSTANCE_ID: instanz } } } });
  const umfeld = (antigravity: boolean, env: Record<string, string> = {}): HookUmfeld => ({ env, heim, projekt, ...(antigravity ? { antigravity: true } : {}) });

  beforeEach(() => {
    heim = join(ordner, 'heim');
    projekt = join(ordner, 'projekt');
    mkdirSync(heim, { recursive: true });
    mkdirSync(projekt, { recursive: true });
    schreibe(join(heim, '.cachly', 'credentials.json'), { apiKey: 'cky_konto', instanceId: ANDERE });
    schreibe(join(heim, '.gemini', 'config', 'mcp_config.json'), mcp('cky_global', INSTANZ));
    schreibe(join(projekt, '.agents', 'mcp_config.json'), mcp('cky_projekt', INSTANZ));
  });

  it('Antigravity: Projekt-.agents vor ~/.gemini/config vor credentials.json', () => {
    expect([findeSchluessel(umfeld(true)), findeInstanz(umfeld(true))]).toEqual(['cky_projekt', INSTANZ]);
    rmSync(join(projekt, '.agents', 'mcp_config.json'));
    expect(findeSchluessel(umfeld(true))).toBe('cky_global');
    rmSync(join(heim, '.gemini', 'config', 'mcp_config.json'));
    expect([findeSchluessel(umfeld(true)), findeInstanz(umfeld(true))]).toEqual(['cky_konto', ANDERE]);
  });

  it('Antigravity: die ausdrueckliche Umgebung gilt weiter zuerst', () => {
    const u = umfeld(true, { CACHLY_JWT: 'cky_env', CACHLY_BRAIN_INSTANCE_ID: ANDERE });
    expect([findeSchluessel(u), findeInstanz(u)]).toEqual(['cky_env', ANDERE]);
  });

  it('alle anderen Editoren: Reihenfolge unveraendert, credentials.json vor den globalen Dateien', () => {
    expect([findeSchluessel(umfeld(false)), findeInstanz(umfeld(false))]).toEqual(['cky_konto', ANDERE]);
    // ~/.gemini/config/mcp_config.json zaehlt als globale Datei, aber erst nach credentials.json.
    rmSync(join(heim, '.cachly', 'credentials.json'));
    expect([findeSchluessel(umfeld(false)), findeInstanz(umfeld(false))]).toEqual(['cky_global', INSTANZ]);
  });
});

describe('Doku /docs/claude-code-hooks: Antigravity', () => {
  it('das Beispiel ist byte-gleich mit der Datei, die setup schreibt (Platzhalter statt Projektpfad)', () => {
    const seite = readFileSync(resolve(__dirname, '..', '..', '..', '..', 'web', 'app', 'docs', 'claude-code-hooks', 'page.tsx'), 'utf8');
    const beispiel = /const ANTIGRAVITY_HOOKS_EXAMPLE = String\.raw`([\s\S]*?)`;/.exec(seite);
    expect(beispiel, 'ANTIGRAVITY_HOOKS_EXAMPLE fehlt auf der Doku-Seite').not.toBeNull();
    const pfad = '/path/to/project/.agents/hooks/cachly-ambient-antigravity.mjs';
    expect(beispiel![1]).toBe(JSON.stringify(mergeAntigravityHooks({}, pfad).datei, null, 2));
  });
});
