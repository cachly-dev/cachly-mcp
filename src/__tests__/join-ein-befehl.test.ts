/**
 * join = ein Befehl (02.12.2026).
 *
 * Die Anleitung fuer ein neues Kanzlei-Kompass-Mitglied hatte fuenf Schritte. Drei
 * davon glichen Luecken in `join` aus: `mkdir .cursor`, `git checkout --
 * .claude/settings.json`, "nicht committen". Diese Datei prueft, dass join sie selbst
 * schliesst — in einem echten git-Repo mit eingecheckter settings.json wie bei KK.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ausGitHalten,
  cursorGewuenscht,
  hookZiel,
  istEingecheckt,
  JOIN_DATEIEN,
  CLAUDE_SETTINGS_LOKAL,
  CLAUDE_SETTINGS_EINGECHECKT,
  EXCLUDE_KOPF,
} from '../join-dateien.js';
import { installAmbientHooks } from '../ambient-hooks.js';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

// Wie das Kanzlei-Kompass-Repo am 02.12.2026: settings.json eingecheckt, mit einem
// eigenen SessionStart-Hook des Teams, ohne cachly.
const TEAM_SETTINGS = {
  hooks: {
    SessionStart: [{ hooks: [{ type: 'command', command: 'bash "$CLAUDE_PROJECT_DIR/.claude/hooks/cloud-npm-ci.sh"', timeout: 600 }] }],
  },
};

let repo: string;
beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), 'join-ein-befehl-'));
  git(repo, 'init', '-q');
  git(repo, 'config', 'user.email', 'test@example.invalid');
  git(repo, 'config', 'user.name', 'Test');
  mkdirSync(join(repo, '.claude'), { recursive: true });
  writeFileSync(join(repo, CLAUDE_SETTINGS_EINGECHECKT), JSON.stringify(TEAM_SETTINGS, null, 2) + '\n');
  writeFileSync(join(repo, 'README.md'), 'kk\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'start');
});

describe('join schreibt nicht in die eingecheckte settings.json', () => {
  it('hookZiel waehlt settings.local.json, wenn settings.json eingecheckt ist', () => {
    expect(istEingecheckt(repo, CLAUDE_SETTINGS_EINGECHECKT)).toBe(true);
    expect(hookZiel(repo)).toBe(CLAUDE_SETTINGS_LOKAL);
  });

  it('nach den Hooks ist git status leer bis auf nichts: die Team-Datei bleibt byte-gleich', async () => {
    const vorher = readFileSync(join(repo, CLAUDE_SETTINGS_EINGECHECKT), 'utf-8');
    await installAmbientHooks(repo, 'inst-1', undefined, { settingsDatei: hookZiel(repo) });
    expect(readFileSync(join(repo, CLAUDE_SETTINGS_EINGECHECKT), 'utf-8')).toBe(vorher);
    const lokal = JSON.parse(readFileSync(join(repo, CLAUDE_SETTINGS_LOKAL), 'utf-8'));
    expect(JSON.stringify(lokal.hooks.SessionStart)).toContain('.claude/hooks/cachly-ambient-');

    writeFileSync(join(repo, '.mcp.json'), '{}\n');
    await ausGitHalten(repo, [...JOIN_DATEIEN]);
    expect(git(repo, 'status', '--porcelain')).toBe('');
  });

  it('ohne eingecheckte settings.json bleibt es bei settings.json (wie bisher)', () => {
    const leer = mkdtempSync(join(tmpdir(), 'join-ohne-git-'));
    expect(hookZiel(leer)).toBe(CLAUDE_SETTINGS_EINGECHECKT);
  });

  it('traegt die eingecheckte settings.json schon cachly-Hooks, bleibt es bei ihr (keine doppelten Hooks)', () => {
    const mitCachly = { hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'node "${CLAUDE_PROJECT_DIR}/.claude/hooks/cachly-ambient-session-start.mjs"' }] }] } };
    writeFileSync(join(repo, CLAUDE_SETTINGS_EINGECHECKT), JSON.stringify(mitCachly));
    git(repo, 'commit', '-q', '-am', 'team nutzt cachly');
    expect(hookZiel(repo)).toBe(CLAUDE_SETTINGS_EINGECHECKT);
  });
});

describe('Cursor ohne mkdir .cursor', () => {
  it('Cursor installiert (~/.cursor), Projekt ohne .cursor/: anlegen', () => {
    const heim = mkdtempSync(join(tmpdir(), 'heim-'));
    mkdirSync(join(heim, '.cursor'));
    expect(existsSync(join(repo, '.cursor'))).toBe(false);
    expect(cursorGewuenscht(repo, heim)).toBe(true);
  });

  it('kein Cursor auf dem Rechner und kein .cursor/ im Projekt: nichts anlegen', () => {
    const heim = mkdtempSync(join(tmpdir(), 'heim-'));
    expect(cursorGewuenscht(repo, heim)).toBe(false);
  });
});

describe('ausGitHalten', () => {
  it('traegt nur vorhandene, nicht eingecheckte Dateien ein, einmal', async () => {
    writeFileSync(join(repo, '.mcp.json'), '{}\n');
    mkdirSync(join(repo, '.cursor', 'hooks'), { recursive: true });
    writeFileSync(join(repo, '.cursor', 'mcp.json'), '{}\n');
    writeFileSync(join(repo, '.cursor', 'hooks', 'cachly-ambient-cursor.mjs'), '//\n');

    const neu = await ausGitHalten(repo, [...JOIN_DATEIEN]);
    expect(neu).toEqual(['/.mcp.json', '/.cursor/mcp.json', '/.cursor/hooks/cachly-ambient-*']);
    const exclude = readFileSync(join(repo, '.git', 'info', 'exclude'), 'utf-8');
    expect(exclude).toContain(EXCLUDE_KOPF);
    expect(git(repo, 'status', '--porcelain')).toBe('');

    // Zweiter Lauf: nichts Neues, kein zweiter Kopf.
    expect(await ausGitHalten(repo, [...JOIN_DATEIEN])).toEqual([]);
    const wieder = readFileSync(join(repo, '.git', 'info', 'exclude'), 'utf-8');
    expect(wieder.split(EXCLUDE_KOPF).length).toBe(2);
  });

  it('eingecheckte Dateien bleiben aussen vor', async () => {
    expect(await ausGitHalten(repo, [CLAUDE_SETTINGS_EINGECHECKT])).toEqual([]);
  });

  it('Projekt in einem Unterordner: Muster mit Praefix', async () => {
    const unter = join(repo, 'apps', 'web');
    mkdirSync(unter, { recursive: true });
    writeFileSync(join(unter, '.mcp.json'), '{}\n');
    expect(await ausGitHalten(unter, ['.mcp.json'])).toEqual(['/apps/web/.mcp.json']);
    expect(git(repo, 'status', '--porcelain')).toBe('');
  });

  it('ohne git: nichts, kein Fehler', async () => {
    const leer = mkdtempSync(join(tmpdir(), 'join-ohne-git-'));
    writeFileSync(join(leer, '.mcp.json'), '{}\n');
    expect(await ausGitHalten(leer, ['.mcp.json'])).toEqual([]);
  });
});
