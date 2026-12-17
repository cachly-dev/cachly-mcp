/**
 * Welche Editoren bekommen einen Hook? Eine Quelle fuer `setup` und `join`
 * (zero-config, 15.12.2026). Vorher hatte `join` nur Cursor und Copilot, und
 * die Bedingungen standen nur im Block von `setup`.
 *
 * Ein Editor zaehlt, wenn sein Ordner im Projekt liegt ODER das Programm auf
 * diesem Rechner ist. Der Helfer bekommt alle Umgebungsangaben von aussen, damit
 * ein Test ihn ohne echten Heimordner pruefen kann.
 */
import { join } from 'node:path';
import { antigravityDa, grokDa, type Heim } from './projektdateien.js';

export const HOOK_EDITOREN = ['cursor', 'copilot', 'codex', 'gemini', 'antigravity', 'grok'] as const;
export type HookEditor = (typeof HOOK_EDITOREN)[number];

/**
 * Die Dateien, die `join` pro Editor anfasst (Hook- und MCP-Datei). Ist eine davon
 * im Team eingecheckt, laesst `join` diesen Editor unberuehrt: sonst waere jeder
 * Beitritt ein Diff in der Team-Datei (wie bei .claude/settings.json, join-dateien.ts).
 * Cursor und Copilot stehen nicht hier; ihr Verhalten bleibt wie bisher.
 */
export const EDITOR_EIGENE_DATEIEN: Partial<Record<HookEditor, readonly string[]>> = {
  codex: ['.codex/config.toml', '.codex/hooks.json'],
  gemini: ['.gemini/settings.json'],
  antigravity: ['.agents/mcp_config.json', '.agents/hooks.json'],
  grok: ['.grok/config.toml', '.grok/hooks/cachly.json'],
};

export interface HookErkennungOpts {
  /** Projektordner (process.cwd() beim Aufruf). */
  cwd: string;
  /** Heimordner dieses Rechners. */
  heim: Heim;
  umgebung: {
    /** %LOCALAPPDATA% (Windows, fuer agy.exe). */
    localAppData?: string;
    /** PATH, damit `agy` in einem PATH-Ordner gefunden wird. */
    path?: string;
    /** $GROK_HOME. */
    grokHome?: string;
    /** $TERM_PROGRAM: "vscode" heisst, das Terminal laeuft in VS Code. */
    termProgram?: string;
  };
  existiert: (p: string) => boolean;
  /** Namen in einem Ordner (nur fuer die Antigravity-Spur ~/.gemini/antigravity*). */
  liste?: (p: string) => string[];
}

/**
 * Liefert die erkannten Editoren in fester Reihenfolge (HOOK_EDITOREN).
 * Leer, wenn nichts erkannt ist; dann schreibt niemand eine Hook-Datei.
 */
export function erkenneHookEditoren(o: HookErkennungOpts): HookEditor[] {
  const { cwd, heim, umgebung, existiert } = o;
  const imProjekt = (name: string) => existiert(join(cwd, name));
  const aufRechner = (name: string) => existiert(join(heim.heim, name));
  const erkannt = new Set<HookEditor>();

  // Cursor: Projektordner ODER das Programm auf diesem Rechner (Cursor legt ~/.cursor
  // beim ersten Start an). Wie `join` (cursorGewuenscht): sonst schrieben setup und
  // autopilot im frischen Projekt nur die Regeldatei, und MCP-Eintrag und Hook kamen
  // erst beim zweiten Lauf.
  if (imProjekt('.cursor') || aufRechner('.cursor')) erkannt.add('cursor');
  // GitHub Copilot (VS Code & Copilot CLI): Projektordner .vscode ODER VS Code im
  // Terminal ODER VS Code (~/.vscode) / Copilot CLI (~/.copilot) auf diesem Rechner.
  if (imProjekt('.vscode') || umgebung.termProgram === 'vscode' || aufRechner('.vscode') || aufRechner('.copilot')) {
    erkannt.add('copilot');
  }
  if (aufRechner('.codex') || imProjekt('.codex')) erkannt.add('codex');
  if (aufRechner('.gemini') || imProjekt('.gemini')) erkannt.add('gemini');
  if (imProjekt('.agents') || antigravityDa(heim, { localAppData: umgebung.localAppData, path: umgebung.path }, existiert, o.liste)) {
    erkannt.add('antigravity');
  }
  if (imProjekt('.grok') || grokDa(heim, umgebung.grokHome, existiert)) erkannt.add('grok');

  return HOOK_EDITOREN.filter((e) => erkannt.has(e));
}
