/**
 * join verdrahtet alle Hook-Editoren (zero-config, 15.12.2026).
 *
 * Vorher schrieb `join` nur .cursor/hooks.json und .github/hooks/cachly-ambient.json.
 * Im leeren Projekt fehlten darum .agents/hooks.json, .codex/hooks.json,
 * .gemini/settings.json und .grok/hooks/cachly.json.
 *
 * Geprueft wird die Erkennung (erkenneHookEditoren) und danach die echten
 * Installer aus ambient-hooks.ts, so wie join sie aufruft. index.ts selbst
 * startet beim Import den Server, darum laeuft join hier nicht direkt.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { erkenneHookEditoren, EDITOR_EIGENE_DATEIEN, type HookEditor } from '../editor-erkennung.js';
import { JOIN_DATEIEN, ausGitHalten, istEingecheckt } from '../join-dateien.js';
import {
  installAntigravityMcp,
  installCodexMcp,
  installGeminiMcp,
  installGrokMcp,
} from '../editor-mcp-eintrag.js';
import {
  installAntigravityHooks,
  installCodexHooks,
  installCopilotHooks,
  installCursorHooks,
  installGeminiHooks,
  installGrokHooks,
  ANTIGRAVITY_HOOKS_DATEI,
  CODEX_HOOKS_DATEI,
  COPILOT_HOOKS_DATEI,
  GEMINI_SETTINGS_DATEI,
  GROK_HOOKS_DATEI,
} from '../ambient-hooks.js';
import { TOOLS } from '../tools.js';

const INSTALLER: Record<HookEditor, (dir: string, id: string) => Promise<unknown>> = {
  cursor: installCursorHooks,
  copilot: installCopilotHooks,
  codex: installCodexHooks,
  gemini: installGeminiHooks,
  antigravity: installAntigravityHooks,
  grok: installGrokHooks,
};

// Ein leerer Heimordner, damit der Test nie die echten Programme dieses Rechners sieht.
let projekt: string;
let heim: string;
beforeEach(() => {
  projekt = mkdtempSync(join(tmpdir(), 'join-hooks-proj-'));
  heim = mkdtempSync(join(tmpdir(), 'join-hooks-heim-'));
});

const erkenne = (umgebung: { termProgram?: string } = {}) =>
  erkenneHookEditoren({
    cwd: projekt,
    heim: { heim, plattform: 'linux' },
    umgebung,
    existiert: existsSync,
  });

describe('join: Erkennung der Hook-Editoren', () => {
  it('leeres Projekt auf leerem Rechner: nichts erkannt, nichts wird geschrieben', () => {
    expect(erkenne()).toEqual([]);
  });

  it('Projektordner .agents, .codex, .gemini und .grok werden erkannt', () => {
    for (const d of ['.agents', '.codex', '.gemini', '.grok']) mkdirSync(join(projekt, d));
    expect(erkenne()).toEqual(['codex', 'gemini', 'antigravity', 'grok']);
  });

  it('Programm auf dem Rechner (~/.codex) zaehlt auch ohne Projektordner, wie bei setup', () => {
    mkdirSync(join(heim, '.codex'));
    expect(erkenne()).toEqual(['codex']);
  });

  it('Cursor auf dem Rechner (~/.cursor) zaehlt auch ohne Projektordner, wie beim MCP-Eintrag von join', () => {
    // Tag 1 (17.12.2026): Im frischen Projekt schrieben setup und autopilot nur die
    // Regeldatei .cursor/rules/cachly.mdc. Ohne .cursor/ im Projekt fehlten der
    // MCP-Eintrag und der Hook, bis ein zweiter Lauf den Ordner fand. `join` zaehlte
    // ~/.cursor schon (cursorGewuenscht); die Erkennung fuer setup nicht.
    mkdirSync(join(heim, '.cursor'));
    expect(erkenne()).toEqual(['cursor']);
  });

  it('VS Code im Terminal oder ~/.vscode macht Copilot erkennbar', () => {
    expect(erkenne({ termProgram: 'vscode' })).toEqual(['copilot']);
    mkdirSync(join(heim, '.vscode'));
    expect(erkenne()).toEqual(['copilot']);
  });
});

describe('join: schreibt die Hook-Dateien der erkannten Editoren', () => {
  it('im leeren Projekt mit allen Ordnern: .agents, .codex, .gemini und .grok sind verdrahtet', async () => {
    for (const d of ['.cursor', '.vscode', '.agents', '.codex', '.gemini', '.grok']) mkdirSync(join(projekt, d));
    const editoren = erkenne();
    expect(editoren).toEqual(['cursor', 'copilot', 'codex', 'gemini', 'antigravity', 'grok']);

    for (const e of editoren) await INSTALLER[e](projekt, '11111111-2222-3333-4444-555555555555');

    expect(existsSync(join(projekt, ANTIGRAVITY_HOOKS_DATEI))).toBe(true);
    expect(existsSync(join(projekt, CODEX_HOOKS_DATEI))).toBe(true);
    expect(existsSync(join(projekt, GEMINI_SETTINGS_DATEI))).toBe(true);
    expect(existsSync(join(projekt, GROK_HOOKS_DATEI))).toBe(true);
    expect(existsSync(join(projekt, COPILOT_HOOKS_DATEI))).toBe(true);
    expect(existsSync(join(projekt, '.cursor', 'hooks.json'))).toBe(true);
    // Die Instanz steht in der Hook-Datei, sonst zeigt der Hook auf niemanden.
    expect(readFileSync(join(projekt, ANTIGRAVITY_HOOKS_DATEI), 'utf-8')).toContain('cachly');
  });

  it('ohne Editor-Ordner bleibt das Projekt unberuehrt', () => {
    expect(erkenne()).toEqual([]);
    expect(existsSync(join(projekt, ANTIGRAVITY_HOOKS_DATEI))).toBe(false);
    expect(existsSync(join(projekt, CODEX_HOOKS_DATEI))).toBe(false);
  });
});

describe('join: Dateien bleiben aus git status', () => {
  it('alle Hook- und MCP-Dateien der Editoren sind nach join nicht mehr unversioniert sichtbar', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'join-hooks-git-'));
    execFileSync('git', ['init', '-q'], { cwd: repo });
    for (const d of ['.cursor', '.vscode', '.agents', '.codex', '.gemini', '.grok']) mkdirSync(join(repo, d));
    const id = '11111111-2222-3333-4444-555555555555';
    const env = { CACHLY_BRAIN_INSTANCE_ID: id };

    for (const e of erkenneHookEditoren({ cwd: repo, heim: { heim: heim, plattform: 'linux' }, umgebung: {}, existiert: existsSync })) {
      await INSTALLER[e](repo, id);
    }
    await installCodexMcp(repo, env);
    await installGeminiMcp(repo, env);
    await installAntigravityMcp(repo, env);
    await installGrokMcp(repo, env);

    // Vorher-Pruefung: ohne .git/info/exclude muessen die Dateien sichtbar sein, sonst waere der Test leer.
    const vorher = execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: repo, encoding: 'utf-8' }).trim();
    expect(vorher).toContain('.agents/hooks.json');
    expect(vorher).toContain('.codex/config.toml');
    expect(vorher).toContain('.grok/hooks/cachly.json');

    await ausGitHalten(repo, [...JOIN_DATEIEN]);
    const status = execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: repo, encoding: 'utf-8' }).trim();
    expect(status).toBe('');
  });

  it('eine im Team eingecheckte Editor-Datei erkennt join als Team-Datei', () => {
    const repo = mkdtempSync(join(tmpdir(), 'join-hooks-team-'));
    execFileSync('git', ['init', '-q'], { cwd: repo });
    mkdirSync(join(repo, '.gemini'));
    writeFileSync(join(repo, '.gemini', 'settings.json'), '{}');
    execFileSync('git', ['add', '--', '.gemini/settings.json'], { cwd: repo });
    expect(istEingecheckt(repo, '.gemini/settings.json')).toBe(true);
    expect(EDITOR_EIGENE_DATEIEN.gemini).toContain('.gemini/settings.json');
  });

  it('jede Team-Datei eines Editors steht in JOIN_DATEIEN', () => {
    for (const dateien of Object.values(EDITOR_EIGENE_DATEIEN)) {
      for (const d of dateien ?? []) expect(JOIN_DATEIEN as readonly string[]).toContain(d);
    }
  });
});

describe('smart_recall: Pflichtaufruf steht ganz vorn', () => {
  it('die ersten 100 Zeichen der Beschreibung nennen den Pflichtaufruf', () => {
    const tool = (TOOLS as Array<{ name: string; description: string }>).find((t) => t.name === 'smart_recall');
    expect(tool).toBeDefined();
    const vorn = tool!.description.slice(0, 100);
    expect(vorn).toContain('Call smart_recall FIRST before reading or editing any file');
  });
});
