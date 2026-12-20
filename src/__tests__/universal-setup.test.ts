/**
 * Universal Setup (universal-setup.ts): Erkennung je Client, ~/.cursor/hooks.json,
 * Antigravity Stop + PostInvocation, der Lauf mit Git-Startwissen.
 *
 * Dateisystem: je Test ein eigener Heim- und Projektordner unter tmpdir() —
 * die Schreiber laufen echt, nichts beruehrt das echte ~.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  buildCursorNutzerHooks,
  erkenneAlleClients,
  formatiereUniversal,
  installAntigravityErweitert,
  installCursorNutzerHooks,
  mergeAntigravityErweitert,
  universalSetup,
  type UniversalSchreiber,
} from '../universal-setup.js';
import { installAntigravityHooks, installCursorHooks } from '../ambient-hooks.js';
import { cursorHookAntwort, CURSOR_GLOBAL_FLAG } from '../cursor-hook.js';
import { antigravityHookAntwort, antigravityZusatzEreignis } from '../antigravity-hook.js';

const INSTANZ = '8e03addd-a2d9-406e-bcbb-d6d8c938a3d0';
let wurzel: string;
let heim: string;
let projekt: string;

beforeEach(() => {
  wurzel = mkdtempSync(join(tmpdir(), 'cachly-universal-'));
  heim = join(wurzel, 'heim');
  projekt = join(wurzel, 'projekt');
  mkdirSync(heim, { recursive: true });
  mkdirSync(projekt, { recursive: true });
});
afterEach(() => rmSync(wurzel, { recursive: true, force: true }));

const lies = (p: string) => JSON.parse(readFileSync(p, 'utf8'));

/** Erkennung gegen eine Menge vorhandener Pfade (Mock-Dateisystem). */
function erkennung(vorhanden: string[], extra: { cwd?: string } = {}) {
  const menge = new Set(vorhanden.map((p) => resolve(p)));
  return {
    cwd: extra.cwd ?? '/p',
    heim: { heim: '/h', plattform: 'linux' as const },
    umgebung: {},
    existiert: (p: string) => menge.has(resolve(p)),
    liste: () => [] as string[],
  };
}
const clientsVon = (v: string[]) => erkenneAlleClients(erkennung(v)).map((c) => c.client);

describe('erkenneAlleClients — ein Befund ueber alle Clients', () => {
  it('nichts da → leer', () => {
    expect(clientsVon([])).toEqual([]);
  });
  it.each([
    ['claude (~/.claude)', ['/h/.claude'], 'claude'],
    ['claude (.claude im Projekt)', ['/p/.claude'], 'claude'],
    ['cursor (~/.cursor)', ['/h/.cursor'], 'cursor'],
    ['cursor (.cursor im Projekt)', ['/p/.cursor'], 'cursor'],
    ['VS Code (~/.vscode)', ['/h/.vscode'], 'copilot'],
    ['antigravity (.agents im Projekt)', ['/p/.agents'], 'antigravity'],
    ['windsurf (~/.codeium/windsurf)', ['/h/.codeium/windsurf'], 'windsurf'],
    ['codex', ['/h/.codex'], 'codex'],
    ['gemini', ['/h/.gemini'], 'gemini'],
    ['grok', ['/p/.grok'], 'grok'],
  ])('%s', (_n, pfade, erwartet) => {
    expect(clientsVon(pfade)).toContain(erwartet);
  });
  it('Windsurf ist nur erkannt, nicht beschreibbar', () => {
    const w = erkenneAlleClients(erkennung(['/h/.codeium/windsurf'])).find((c) => c.client === 'windsurf');
    expect(w?.hooks).toBe('nur-erkannt');
  });
  it('mehrere Clients: feste Reihenfolge, Claude zuerst', () => {
    expect(clientsVon(['/h/.cursor', '/h/.claude', '/p/.agents'])).toEqual(['claude', 'cursor', 'antigravity']);
  });
});

describe('~/.cursor/hooks.json (Nutzer-Hook)', () => {
  const datei = () => join(heim, '.cursor', 'hooks.json');

  it('schreibt Datei, Skript und Buendel; Befehle mit absolutem Pfad', async () => {
    const r = await installCursorNutzerHooks(heim, INSTANZ);
    expect(r.hooks).toBe('written');
    const h = lies(datei());
    expect(h.version).toBe(1);
    expect(Object.keys(h.hooks).sort()).toEqual(['beforeSubmitPrompt', 'postToolUse', 'sessionStart']);
    const skript = join(heim, '.cursor', 'hooks', 'cachly-ambient-cursor.mjs');
    expect(h.hooks.sessionStart[0].command).toBe(`node "${skript.replace(/\\/g, '/')}" sessionStart`);
    expect(existsSync(join(heim, '.cursor', 'hooks', 'cachly-ambient-einblendung.mjs'))).toBe(true);
    const s = readFileSync(skript, 'utf8');
    expect(s).toContain(`'${CURSOR_GLOBAL_FLAG}'`);
    expect(s).toContain(INSTANZ);
  });

  it('idempotent: der zweite Lauf aendert nichts (Bytes gleich)', async () => {
    await installCursorNutzerHooks(heim, INSTANZ);
    const vorher = readFileSync(datei(), 'utf8');
    const r = await installCursorNutzerHooks(heim, INSTANZ);
    expect(r.hooks).toBe('unchanged');
    expect(r.scripts).toBe('unchanged');
    expect(readFileSync(datei(), 'utf8')).toBe(vorher);
  });

  it('ueberschreibt keine fremden Hooks (gleiches und anderes Ereignis)', async () => {
    mkdirSync(join(heim, '.cursor'), { recursive: true });
    writeFileSync(datei(), JSON.stringify({
      version: 1,
      hooks: { sessionStart: [{ command: './mein-hook.sh' }], stop: [{ command: './stop.sh' }] },
    }));
    const r = await installCursorNutzerHooks(heim, INSTANZ);
    expect(r.hooks).toBe('merged');
    const h = lies(datei());
    expect(h.hooks.sessionStart[0]).toEqual({ command: './mein-hook.sh' });
    expect(h.hooks.sessionStart).toHaveLength(2);
    expect(h.hooks.stop).toEqual([{ command: './stop.sh' }]);
    // nie doppelt: ein dritter Lauf bleibt bei zwei Eintraegen
    await installCursorNutzerHooks(heim, INSTANZ);
    expect(lies(datei()).hooks.sessionStart).toHaveLength(2);
  });

  it('kaputtes JSON bleibt byte-gleich, Skripte werden nicht geschrieben', async () => {
    mkdirSync(join(heim, '.cursor'), { recursive: true });
    writeFileSync(datei(), '{ kaputt');
    const r = await installCursorNutzerHooks(heim, INSTANZ);
    expect(r.hooks).toBe('skipped');
    expect(readFileSync(datei(), 'utf8')).toBe('{ kaputt');
    expect(existsSync(join(heim, '.cursor', 'hooks'))).toBe(false);
  });

  it('Datei mit Kommentaren bleibt unangetastet', async () => {
    mkdirSync(join(heim, '.cursor'), { recursive: true });
    const roh = '// meine Hooks\n{"version":1,"hooks":{}}';
    writeFileSync(datei(), roh);
    expect((await installCursorNutzerHooks(heim, INSTANZ)).hooks).toBe('skipped');
    expect(readFileSync(datei(), 'utf8')).toBe(roh);
  });

  it('ein Ereignis, das keine Liste ist, wird nicht still ersetzt', async () => {
    mkdirSync(join(heim, '.cursor'), { recursive: true });
    const roh = JSON.stringify({ version: 1, hooks: { sessionStart: 'nein' } });
    writeFileSync(datei(), roh);
    expect((await installCursorNutzerHooks(heim, INSTANZ)).hooks).toBe('skipped');
    expect(readFileSync(datei(), 'utf8')).toBe(roh);
  });

  it('buildCursorNutzerHooks: Pfade mit Leerzeichen und Rueckwaertsstrichen', () => {
    const h = buildCursorNutzerHooks('C:\\Users\\A B\\.cursor\\hooks\\cachly-ambient-cursor.mjs');
    expect(h.postToolUse[0]!.command).toBe('node "C:/Users/A B/.cursor/hooks/cachly-ambient-cursor.mjs" postToolUse');
  });
});

describe('Nutzer-Hook tritt zurueck, wenn das Projekt eigene cachly-Hooks hat (nie doppelt)', () => {
  const nutzlast = (roots: string[]) => ({ hook_event_name: 'beforeSubmitPrompt', conversation_id: 'c1', generation_id: 'g1', prompt: 'p', workspace_roots: roots });

  it('Projekt hat .cursor/hooks.json mit cachly → leere Antwort, kein Briefing-Lauf', async () => {
    await installCursorHooks(projekt, INSTANZ);
    const claudeLauf = vi.fn(async () => '');
    const out = await cursorHookAntwort({ payload: nutzlast([projekt]), args: ['--cursor', CURSOR_GLOBAL_FLAG], claudeLauf, ablageOrdner: wurzel });
    expect(JSON.parse(out)).toEqual({ continue: true });
    expect(claudeLauf).not.toHaveBeenCalled();
  });

  it('Projekt ohne cachly-Hook → der globale Hook arbeitet', async () => {
    const claudeLauf = vi.fn(async () => '');
    await cursorHookAntwort({ payload: nutzlast([projekt]), args: ['--cursor', CURSOR_GLOBAL_FLAG], claudeLauf, ablageOrdner: wurzel });
    expect(claudeLauf).toHaveBeenCalledTimes(1);
  });

  it('ohne --cursor-global (Projekt-Hook selbst) arbeitet er auch dann', async () => {
    await installCursorHooks(projekt, INSTANZ);
    const claudeLauf = vi.fn(async () => '');
    await cursorHookAntwort({ payload: nutzlast([projekt]), args: ['--cursor'], claudeLauf, ablageOrdner: wurzel });
    expect(claudeLauf).toHaveBeenCalledTimes(1);
  });
});

describe('Antigravity: Stop + PostInvocation', () => {
  const datei = () => join(projekt, '.agents', 'hooks.json');

  it('merge: vier Ereignisse unter `cachly`, fremde Hook-Namen bleiben', () => {
    const m = mergeAntigravityErweitert({ meinHook: { Stop: [{ type: 'command', command: 'x' }] } }, '/p/.agents/hooks/cachly-ambient-antigravity.mjs');
    expect(m.changed).toBe(true);
    const d = m.datei as Record<string, Record<string, Array<{ command: string; timeout: number }>>>;
    expect(Object.keys(d.cachly!).sort()).toEqual(['PostInvocation', 'PreInvocation', 'SessionStart', 'Stop']);
    expect(d.cachly!.Stop![0]!.command).toBe('node /p/.agents/hooks/cachly-ambient-antigravity.mjs Stop');
    expect(d.cachly!.PostInvocation![0]!.timeout).toBe(10);
    expect(d.meinHook).toEqual({ Stop: [{ type: 'command', command: 'x' }] });
  });

  it('merge ist idempotent', () => {
    const a = mergeAntigravityErweitert({}, '/s.mjs').datei;
    expect(mergeAntigravityErweitert(a, '/s.mjs').changed).toBe(false);
  });

  it('merge: `cachly` ist kein Objekt → wirft statt zu ueberschreiben', () => {
    expect(() => mergeAntigravityErweitert({ cachly: 'x' }, '/s.mjs')).toThrow(/not an object/);
  });

  it('install: schreibt, ist idempotent, fremde Hooks bleiben', async () => {
    mkdirSync(join(projekt, '.agents'), { recursive: true });
    writeFileSync(datei(), JSON.stringify({ fremd: { SessionStart: [{ type: 'command', command: 'a', timeout: 1 }] } }));
    const r1 = await installAntigravityErweitert(projekt, INSTANZ);
    expect(r1.hooks).toBe('merged');
    const nach1 = readFileSync(datei(), 'utf8');
    const r2 = await installAntigravityErweitert(projekt, INSTANZ);
    expect(r2.hooks).toBe('unchanged');
    expect(readFileSync(datei(), 'utf8')).toBe(nach1);
    const h = lies(datei());
    expect(h.fremd.SessionStart[0].command).toBe('a');
    expect(Object.keys(h.cachly)).toContain('PostInvocation');
  });

  it('der Kern-Installer ersetzt `cachly` ganz; ein erneuter Universal-Lauf stellt Stop/PostInvocation wieder her', async () => {
    await installAntigravityErweitert(projekt, INSTANZ);
    await installAntigravityHooks(projekt, INSTANZ);
    expect(Object.keys(lies(datei()).cachly).sort()).toEqual(['PreInvocation', 'SessionStart']);
    await installAntigravityErweitert(projekt, INSTANZ);
    expect(Object.keys(lies(datei()).cachly)).toContain('Stop');
  });

  it('der Hook antwortet auf Stop/PostInvocation gueltig mit {} (kein Fehler, keine Einblendung)', async () => {
    const claudeLauf = vi.fn(async () => '');
    for (const name of ['Stop', 'PostInvocation']) {
      expect(antigravityZusatzEreignis({ hookEventName: name }, [])).toBe(true);
      expect(await antigravityHookAntwort({ payload: { hookEventName: name, cwd: projekt }, args: ['--antigravity'], claudeLauf })).toBe('{}');
    }
    expect(claudeLauf).not.toHaveBeenCalled();
    // ein unbekanntes Ereignis bleibt stumm wie bisher
    expect(await antigravityHookAntwort({ payload: { hookEventName: 'PreToolUse' }, args: ['--antigravity'], claudeLauf })).toBe('');
  });
});

describe('universalSetup — der Lauf', () => {
  const ok = { scriptPath: 's', bundlePath: 'b', hooksPath: 'h.json', scripts: 'written', hooks: 'written' } as const;

  function schreiber() {
    const ruf: string[] = [];
    const s: UniversalSchreiber = {
      claude: async () => { ruf.push('claude'); return { scripts: 'written', settings: 'written' }; },
      editor: {
        copilot: async () => { ruf.push('copilot'); return { ...ok }; },
        codex: async () => { ruf.push('codex'); return { ...ok }; },
        gemini: async () => { ruf.push('gemini'); return { ...ok }; },
        grok: async () => { ruf.push('grok'); return { ...ok }; },
      },
      cursorProjekt: async () => { ruf.push('cursor-projekt'); return { ...ok }; },
      cursorNutzer: async () => { ruf.push('cursor-nutzer'); return { ...ok }; },
      antigravity: async () => { ruf.push('antigravity'); return { ...ok }; },
    };
    return { s, ruf };
  }
  const basis = (v: string[]) => ({ projektDir: '/p', heim: '/h', instanceId: INSTANZ, erkennung: erkennung(v) });

  it('bedient genau die erkannten Clients, Cursor doppelt (Projekt + Nutzer)', async () => {
    const { s, ruf } = schreiber();
    const r = await universalSetup({ ...basis(['/h/.claude', '/h/.cursor', '/p/.agents', '/h/.vscode', '/h/.codeium/windsurf']), schreiber: s });
    expect(ruf).toEqual(['claude', 'cursor-projekt', 'cursor-nutzer', 'copilot', 'antigravity']);
    expect(r.schritte.find((x) => x.client === 'windsurf')?.status).toBe('not-supported');
  });

  it('nichts erkannt → kein Schreiber laeuft, freundliche Zeile', async () => {
    const { s, ruf } = schreiber();
    const r = await universalSetup({ ...basis([]), schreiber: s });
    expect(ruf).toEqual([]);
    expect(formatiereUniversal(r)[0]).toMatch(/no supported client/);
  });

  it('dryRun: nichts wird geschrieben, alles "would-write", Git nicht gerufen', async () => {
    const { s, ruf } = schreiber();
    const seed = vi.fn(async () => 5);
    const r = await universalSetup({ ...basis(['/h/.claude', '/h/.cursor']), schreiber: s, dryRun: true, seedGit: seed });
    expect(ruf).toEqual([]);
    expect(seed).not.toHaveBeenCalled();
    expect(r.schritte.every((x) => x.status === 'would-write')).toBe(true);
  });

  it('ein fehlgeschlagener Client haelt die anderen nicht auf', async () => {
    const { s, ruf } = schreiber();
    s.claude = async () => { throw new Error('Platte voll'); };
    const r = await universalSetup({ ...basis(['/h/.claude', '/h/.cursor']), schreiber: s });
    expect(ruf).toContain('cursor-nutzer');
    const f = r.schritte.find((x) => x.client === 'claude');
    expect(f?.status).toBe('failed');
    expect(f?.detail).toBe('Platte voll');
  });

  it('eine uebersprungene Datei wird als skipped gemeldet', async () => {
    const { s } = schreiber();
    s.cursorNutzer = async () => ({ ...ok, hooks: 'skipped', grund: 'is not valid JSON' });
    const r = await universalSetup({ ...basis(['/h/.cursor']), schreiber: s });
    const x = r.schritte.find((y) => y.schritt === '~/.cursor/hooks.json');
    expect(x?.status).toBe('skipped');
    expect(x?.detail).toMatch(/left untouched/);
  });

  describe('--seed-git', () => {
    it('meldet die Zahl der Lektionen', async () => {
      const { s } = schreiber();
      const r = await universalSetup({ ...basis(['/h/.claude']), schreiber: s, seedGit: async () => 12 });
      const g = r.schritte.find((x) => x.client === 'git');
      expect(g).toMatchObject({ status: 'written', detail: '12 lesson(s) from git log' });
    });
    it('0 Lektionen → unchanged; null → failed; Wurf → failed', async () => {
      const { s } = schreiber();
      const lauf = (seedGit: () => Promise<number | null>) => universalSetup({ ...basis([]), schreiber: s, seedGit }).then((r) => r.schritte[0]!.status);
      expect(await lauf(async () => 0)).toBe('unchanged');
      expect(await lauf(async () => null)).toBe('failed');
      expect(await lauf(async () => { throw new Error('x'); })).toBe('failed');
    });
    it('ohne Flag (kein seedGit) gibt es keinen Git-Schritt', async () => {
      const { s } = schreiber();
      const r = await universalSetup({ ...basis(['/h/.claude']), schreiber: s });
      expect(r.schritte.some((x) => x.client === 'git')).toBe(false);
    });
    it('nurGit: keine Client-Hooks, nur der Git-Schritt', async () => {
      const { s, ruf } = schreiber();
      const r = await universalSetup({ ...basis(['/h/.claude', '/h/.cursor']), schreiber: s, nurGit: true, seedGit: async () => 3 });
      expect(ruf).toEqual([]);
      expect(r.schritte.map((x) => x.client)).toEqual(['git']);
    });
  });
});

describe('universalSetup — echte Schreiber auf einem Wegwerf-Heim (Ende zu Ende)', () => {
  it('erster Lauf schreibt alles, der zweite meldet nur "unchanged" und aendert keine Bytes', async () => {
    mkdirSync(join(heim, '.claude'), { recursive: true });
    mkdirSync(join(heim, '.cursor'), { recursive: true });
    mkdirSync(join(projekt, '.agents'), { recursive: true });
    mkdirSync(join(projekt, '.vscode'), { recursive: true });
    const opts = {
      projektDir: projekt,
      heim,
      instanceId: INSTANZ,
      erkennung: {
        cwd: projekt,
        heim: { heim, plattform: process.platform },
        umgebung: {},
        existiert: existsSync,
        liste: () => [] as string[],
      },
    };
    const r1 = await universalSetup(opts);
    expect(r1.clients.map((c) => c.client)).toEqual(expect.arrayContaining(['claude', 'cursor', 'copilot', 'antigravity']));
    expect(r1.schritte.filter((x) => x.status === 'failed' || x.status === 'skipped')).toEqual([]);
    for (const f of [
      join(projekt, '.claude', 'settings.json'),
      join(projekt, '.cursor', 'hooks.json'),
      join(heim, '.cursor', 'hooks.json'),
      join(projekt, '.agents', 'hooks.json'),
      join(projekt, '.github', 'hooks', 'cachly-ambient.json'),
    ]) expect(existsSync(f), f).toBe(true);
    expect(Object.keys(lies(join(projekt, '.agents', 'hooks.json')).cachly)).toEqual(expect.arrayContaining(['Stop', 'PostInvocation']));

    const vorher = [
      join(projekt, '.claude', 'settings.json'),
      join(heim, '.cursor', 'hooks.json'),
      join(projekt, '.agents', 'hooks.json'),
    ].map((f) => readFileSync(f, 'utf8'));

    const r2 = await universalSetup(opts);
    expect(r2.schritte.map((x) => x.status)).toEqual(r2.schritte.map(() => 'unchanged'));
    const nachher = [
      join(projekt, '.claude', 'settings.json'),
      join(heim, '.cursor', 'hooks.json'),
      join(projekt, '.agents', 'hooks.json'),
    ].map((f) => readFileSync(f, 'utf8'));
    expect(nachher).toEqual(vorher);
  });

  it('fremde Hooks in .claude/settings.json und ~/.cursor/hooks.json bleiben', async () => {
    mkdirSync(join(projekt, '.claude'), { recursive: true });
    mkdirSync(join(heim, '.cursor'), { recursive: true });
    writeFileSync(join(projekt, '.claude', 'settings.json'), JSON.stringify({
      permissions: { allow: ['Bash(ls)'] },
      hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'echo fremd' }] }] },
    }));
    writeFileSync(join(heim, '.cursor', 'hooks.json'), JSON.stringify({ version: 1, hooks: { sessionStart: [{ command: 'echo fremd' }] } }));
    await universalSetup({
      projektDir: projekt, heim, instanceId: INSTANZ,
      erkennung: { cwd: projekt, heim: { heim, plattform: process.platform }, umgebung: {}, existiert: existsSync, liste: () => [] },
    });
    const c = lies(join(projekt, '.claude', 'settings.json'));
    expect(c.permissions).toEqual({ allow: ['Bash(ls)'] });
    expect(JSON.stringify(c.hooks.SessionStart)).toContain('echo fremd');
    expect(JSON.stringify(lies(join(heim, '.cursor', 'hooks.json')).hooks.sessionStart)).toContain('echo fremd');
  });
});
