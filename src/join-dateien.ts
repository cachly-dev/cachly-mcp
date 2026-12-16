// Was `join` im Projekt schreibt, und wie es aus git bleibt.
//
// Warum (02.12.2026): Die Anleitung fuer ein neues Teammitglied (Kanzlei-Kompass,
// Cursor) hatte fuenf Schritte statt einem. Drei davon glichen Luecken in `join` aus:
//   1. `mkdir .cursor` — ohne den Ordner schrieb join nichts fuer Cursor.
//   2. `git checkout -- .claude/settings.json` — join schrieb die cachly-Hooks in
//      die EINGECHECKTE Datei des Teams; jeder Beitritt war ein Diff.
//   3. ".mcp.json und .cursor/ bitte nicht committen" — nichts hielt sie aus git.
// Dieses Modul schliesst die drei Luecken. Es wirft nie: ohne git oder ohne
// Schreibrecht bleibt join so gueltig wie vorher.

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { dirname, isAbsolute, resolve } from 'node:path';

export const CLAUDE_SETTINGS_EINGECHECKT = '.claude/settings.json';
export const CLAUDE_SETTINGS_LOKAL = '.claude/settings.local.json';
const AMBIENT_MARKER = '.claude/hooks/cachly-ambient-';
export const EXCLUDE_KOPF = '# cachly join: lokale Dateien dieses Rechners, nicht fuer git';

function git(cwd: string, args: string[]): string | null {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim();
  } catch {
    return null;
  }
}

/** true, wenn `relPfad` (relativ zu cwd) in git eingecheckt ist. Ohne git: false. */
export function istEingecheckt(cwd: string, relPfad: string): boolean {
  return git(cwd, ['ls-files', '--error-unmatch', '--', relPfad]) !== null;
}

/**
 * Wohin `join` die Claude-Code-Hooks schreibt.
 * Ist .claude/settings.json eingecheckt und traegt noch keine cachly-Hooks, gehoert
 * sie dem Team: dann .claude/settings.local.json (Claude Code liest beide und fuehrt
 * die Hooks zusammen). Traegt die eingecheckte Datei schon cachly-Hooks, hat das Team
 * sie bewusst eingecheckt — dann bleibt es bei ihr, sonst liefen die Hooks doppelt.
 */
export function hookZiel(cwd: string): string {
  if (!istEingecheckt(cwd, CLAUDE_SETTINGS_EINGECHECKT)) return CLAUDE_SETTINGS_EINGECHECKT;
  let inhalt = '';
  try { inhalt = readFileSync(resolve(cwd, CLAUDE_SETTINGS_EINGECHECKT), 'utf-8'); } catch { /* fehlt: lokal */ }
  return inhalt.replace(/\\/g, '/').includes(AMBIENT_MARKER) ? CLAUDE_SETTINGS_EINGECHECKT : CLAUDE_SETTINGS_LOKAL;
}

/**
 * Soll join .cursor/mcp.json anlegen? Ja, wenn das Projekt den Ordner schon hat oder
 * Cursor auf diesem Rechner installiert ist (Cursor legt ~/.cursor beim ersten Start an).
 */
export function cursorGewuenscht(cwd: string, heim: string): boolean {
  return existsSync(resolve(cwd, '.cursor')) || existsSync(resolve(heim, '.cursor'));
}

/**
 * Traegt die Dateien, die join geschrieben hat, in .git/info/exclude ein: nur fuer
 * diesen Rechner, ohne die eingecheckte .gitignore zu aendern. Eingecheckte Dateien
 * und Dateien, die es nicht gibt, bleiben aussen vor (exclude wirkt auf sie ohnehin
 * nicht). Muster duerfen `*` enthalten. Gibt die neu eingetragenen Zeilen zurueck.
 */
export async function ausGitHalten(cwd: string, kandidaten: string[]): Promise<string[]> {
  const excludeRel = git(cwd, ['rev-parse', '--git-path', 'info/exclude']);
  if (excludeRel === null) return [];
  const prefix = git(cwd, ['rev-parse', '--show-prefix']) ?? '';
  const excludePfad = isAbsolute(excludeRel) ? excludeRel : resolve(cwd, excludeRel);

  const zeilen: string[] = [];
  for (const k of kandidaten) {
    if (!k.includes('*')) {
      if (existsSync(resolve(cwd, k)) && !istEingecheckt(cwd, k)) zeilen.push(`/${prefix}${k}`);
      continue;
    }
    // Muster `ordner/anfang*`: nur eintragen, wenn es dort eine passende, nicht
    // eingecheckte Datei gibt — sonst stuende jede denkbare Zeile in exclude.
    const ordner = dirname(k);
    const anfang = k.slice(ordner.length + 1).split('*')[0]!;
    let namen: string[] = [];
    try { namen = readdirSync(resolve(cwd, ordner)); } catch { /* Ordner fehlt */ }
    if (namen.some((n) => n.startsWith(anfang) && !istEingecheckt(cwd, `${ordner}/${n}`))) zeilen.push(`/${prefix}${k}`);
  }
  if (zeilen.length === 0) return [];

  let bisher = '';
  try { bisher = await readFile(excludePfad, 'utf-8'); } catch { /* neu */ }
  const vorhanden = new Set(bisher.split(/\r?\n/).map((z) => z.trim()));
  const neu = zeilen.filter((z) => !vorhanden.has(z));
  if (neu.length === 0) return [];

  try {
    await mkdir(dirname(excludePfad), { recursive: true });
    const kopf = vorhanden.has(EXCLUDE_KOPF) ? '' : `${EXCLUDE_KOPF}\n`;
    const trenner = bisher === '' || bisher.endsWith('\n') ? '' : '\n';
    await appendFile(excludePfad, `${trenner}${kopf}${neu.join('\n')}\n`, 'utf-8');
  } catch {
    return [];
  }
  return neu;
}

/** Die Dateien, die join (samt Hooks) im Projekt anlegen kann. */
export const JOIN_DATEIEN = [
  '.mcp.json',
  '.cursor/mcp.json',
  '.cursor/hooks.json',
  '.cursor/hooks/cachly-ambient-*',
  '.vscode/mcp.json',
  '.github/hooks/cachly-ambient*',
  '.claude/hooks/cachly-ambient-*',
  CLAUDE_SETTINGS_LOKAL,
  // Codex, Gemini CLI, Antigravity und Grok (join verdrahtet sie seit 15.12.2026).
  '.codex/config.toml',
  '.codex/hooks.json',
  '.codex/hooks/cachly-ambient-*',
  '.gemini/settings.json',
  '.gemini/hooks/cachly-ambient-*',
  '.agents/mcp_config.json',
  '.agents/hooks.json',
  '.agents/hooks/cachly-ambient-*',
  '.grok/config.toml',
  '.grok/hooks/cachly.json',
  '.grok/hooks/cachly-ambient-*',
] as const;
