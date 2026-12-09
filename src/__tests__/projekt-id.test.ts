/**
 * Tests fuer Projekt-Fingerabdruck (sdk/mcp/src/projekt-id.ts).
 *
 * Prueft:
 * 1. Normalisierung von HTTPS-, SSH- und SCP-Git-URLs (gleiches Repo -> gleicher Hash,
 *    Zugangsdaten/Token, Port und `.git` fallen weg).
 * 2. Git-Worktrees (`.git` ist eine Datei mit `gitdir:` + `commondir`) liefern exakt
 *    dieselbe `p_<16-hex>` Kennung und denselben Anzeigenamen wie das Haupt-Repo!
 * 3. Lokale Git-Repos ohne Remote bleiben ueber Worktrees hinweg identisch.
 * 4. Reine Ordner ohne Git bekommen einen stabilen Ordner-Hash.
 * 5. GEGENPROBE: Zwei unterschiedliche Repos (`firma/projekt-a` vs. `firma/projekt-b`)
 *    bekommen garantiert unterschiedliche `X-Cachly-Project-Id`-Header, und lokale
 *    Benutzerpfade (`C:\Users\geheim\...`) tauchen NIEMALS im Header auf.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ermittleProjektIdentitaet,
  leseRemoteUrlAusGitConfig,
  normalisiereGitRemoteUrl,
  projektHeader,
} from '../projekt-id.js';

const tempOrdner: string[] = [];

function neuerTempOrdner(praefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), `cachly-projekt-id-${praefix}-`));
  tempOrdner.push(dir);
  return dir;
}

afterEach(() => {
  while (tempOrdner.length > 0) {
    const dir = tempOrdner.pop()!;
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Windows Datei-Lock ignorieren
    }
  }
});

describe('normalisiereGitRemoteUrl', () => {
  it('fuehrt HTTPS (mit Token), SSH mit Port und git@ SCP-Form auf exakt dieselbe Kennung zusammen', () => {
    const httpsMitToken = normalisiereGitRemoteUrl('https://ghp_geheim123@GitHub.com/Cachly-Dev/cachly.git/');
    const sshMitPort = normalisiereGitRemoteUrl('ssh://git@github.com:22/cachly-dev/cachly');
    const scp = normalisiereGitRemoteUrl('git@github.com:cachly-dev/cachly.git');

    expect(httpsMitToken).toEqual({
      kanonisch: 'git:github.com/cachly-dev/cachly',
      name: 'cachly',
    });
    expect(sshMitPort).toEqual(httpsMitToken);
    expect(scp).toEqual(httpsMitToken);
  });

  it('lehnt Windows-Laufwerkspfade wie C:\\repo als SCP-URL ab', () => {
    expect(normalisiereGitRemoteUrl('C:\\Users\\heinr\\repo')).toBeNull();
    expect(normalisiereGitRemoteUrl('')).toBeNull();
  });
});

describe('leseRemoteUrlAusGitConfig', () => {
  it('bevorzugt origin gegenueber upstream, faellt ohne origin auf den ersten Remote zurueck', () => {
    const cfgMitOrigin = `
[core]
\trepositoryformatversion = 0
[remote "upstream"]
\turl = git@github.com:andere/fork.git
[remote "origin"]
\turl = https://github.com/firma/hauptprojekt.git
`;
    expect(leseRemoteUrlAusGitConfig(cfgMitOrigin)).toBe('https://github.com/firma/hauptprojekt.git');

    const cfgOhneOrigin = `
[remote "gitlab"]
\turl = git@gitlab.com:kanzlei/kompass.git
`;
    expect(leseRemoteUrlAusGitConfig(cfgOhneOrigin)).toBe('git@gitlab.com:kanzlei/kompass.git');
  });
});

describe('ermittleProjektIdentitaet & Git-Worktrees', () => {
  it('liefert fuer Haupt-Repo, Unterordner und Git-Worktree exakt dieselbe p_<16-hex> Projekt-ID', () => {
    const basis = neuerTempOrdner('geheim-benutzer');
    const hauptRepo = join(basis, 'mein-shop');
    const unterOrdner = join(hauptRepo, 'packages', 'api');
    const gitDir = join(hauptRepo, '.git');
    const worktreeGitVerwaltung = join(gitDir, 'worktrees', 'wt-feature-1');
    const worktreeOrdner = join(basis, 'wt-ganz-anderer-ordnername');

    mkdirSync(unterOrdner, { recursive: true });
    mkdirSync(worktreeGitVerwaltung, { recursive: true });
    mkdirSync(worktreeOrdner, { recursive: true });

    writeFileSync(
      join(gitDir, 'config'),
      '[remote "origin"]\n\turl = git@github.com:Kunde/Mein-Shop.git\n',
      'utf8',
    );
    // So legt `git worktree add` die Verknuepfung an:
    writeFileSync(join(worktreeOrdner, '.git'), `gitdir: ${worktreeGitVerwaltung}\n`, 'utf8');
    writeFileSync(join(worktreeGitVerwaltung, 'commondir'), '../..\n', 'utf8');

    const idHaupt = ermittleProjektIdentitaet(hauptRepo);
    const idUnter = ermittleProjektIdentitaet(unterOrdner);
    const idWorktree = ermittleProjektIdentitaet(worktreeOrdner);

    expect(idHaupt).not.toBeNull();
    expect(idHaupt!.id).toMatch(/^p_[0-9a-f]{16}$/);
    expect(idHaupt!.name).toBe('Mein-Shop');
    expect(idHaupt!.quelle).toBe('git-remote');

    // Worktree und Unterordner zaehlen als DASSELBE 1 Projekt!
    expect(idUnter).toEqual(idHaupt);
    expect(idWorktree).toEqual(idHaupt);

    // DSGVO-Pruefung: Header enthaelt niemals lokale Pfade oder Tokens
    const hdr = projektHeader(idWorktree);
    expect(hdr['X-Cachly-Project-Id']).toBe(idHaupt!.id);
    expect(hdr['X-Cachly-Project-Name']).toBe('Mein-Shop');
    expect(JSON.stringify(hdr)).not.toContain('geheim-benutzer');
    expect(JSON.stringify(hdr)).not.toContain('wt-ganz-anderer-ordnername');
  });

  it('erkennt auch lokale Git-Repos ohne Remote ueber Worktrees hinweg als dasselbe Projekt', () => {
    const basis = neuerTempOrdner('lokal');
    const haupt = join(basis, 'prototyp');
    const gitDir = join(haupt, '.git');
    const wtAdmin = join(gitDir, 'worktrees', 'wt2');
    const wt = join(basis, 'wt2');

    mkdirSync(wtAdmin, { recursive: true });
    mkdirSync(wt, { recursive: true });
    writeFileSync(join(gitDir, 'config'), '[core]\n\tbare = false\n', 'utf8');
    writeFileSync(join(wt, '.git'), `gitdir: ${wtAdmin}\n`, 'utf8');
    writeFileSync(join(wtAdmin, 'commondir'), '../..\n', 'utf8');

    const a = ermittleProjektIdentitaet(haupt);
    const b = ermittleProjektIdentitaet(wt);
    expect(a?.quelle).toBe('git-local');
    expect(a?.name).toBe('prototyp');
    expect(b).toEqual(a);
  });

  it('GEGENPROBE: zwei verschiedene Projekte erzeugen verschiedene Projekt-IDs', () => {
    const basis = neuerTempOrdner('zwei');
    const repoA = join(basis, 'projekt-a');
    const repoB = join(basis, 'projekt-b');
    mkdirSync(join(repoA, '.git'), { recursive: true });
    mkdirSync(join(repoB, '.git'), { recursive: true });
    writeFileSync(join(repoA, '.git', 'config'), '[remote "origin"]\n\turl = https://github.com/firma/projekt-a.git\n');
    writeFileSync(join(repoB, '.git', 'config'), '[remote "origin"]\n\turl = https://github.com/firma/projekt-b.git\n');

    const idA = ermittleProjektIdentitaet(repoA);
    const idB = ermittleProjektIdentitaet(repoB);
    expect(idA!.id).not.toBe(idB!.id);
    expect(idA!.name).toBe('projekt-a');
    expect(idB!.name).toBe('projekt-b');
  });

  it('Ordner ohne Git: Header enthaelt Project-Id, aber keinen Project-Name', () => {
    const basis = neuerTempOrdner('ohne-git');
    const ordner = join(basis, 'kunde-mueller-privat');
    mkdirSync(ordner, { recursive: true });
    const id = ermittleProjektIdentitaet(ordner);
    expect(id?.quelle).toBe('folder');
    expect(id?.name).toBeUndefined();
    const hdr = projektHeader(id);
    expect(hdr['X-Cachly-Project-Id']).toMatch(/^p_[0-9a-f]{16}$/);
    expect(hdr).not.toHaveProperty('X-Cachly-Project-Name');
    expect(JSON.stringify(hdr)).not.toContain('kunde-mueller-privat');
  });
});
