/**
 * Projekt-Fingerabdruck (1 Projekt = 1 echtes Projekt / Git-Repository).
 *
 * Warum es diese Datei gibt:
 * Auf der Preisseite verspricht cachly:
 *   Free = 1 Projekt · Solo = 3 Projekte · Team = 10 Projekte · Business = 25 Projekte.
 * Bis 09.12.2026 zaehlte die API nur Brain-Instanzen je Konto (maxFreeInstancesPerTenant = 1),
 * waehrend ein einziges globales Free-Brain aus beliebig vielen verschiedenen Git-Repos
 * gleichzeitig gefuettert werden konnte (sowohl Umsatz-Leck als auch Kontext-Verschmutzung).
 *
 * Diese Funktion berechnet lokal und datenschutzfreundlich (DSGVO: nur SHA-256-Kurzhash +
 * Repo-/Ordner-Kurzname, niemals volle lokale Dateipfade mit Benutzernamen!) eine stabile
 * Projekt-Kennung `p_<16-hex>`:
 *   1. Git Remote (`origin`, sonst erster Remote): normalisierte Host+Pfad-Kennung ohne
 *      Zugangsdaten, ohne Protokoll und ohne `.git`. Dadurch zaehlen 10 Git-Worktrees
 *      desselben Repos (z. B. `C:\tmp\wt-*`) sowie Klone auf Laptop + Desktop vollkommen
 *      zurecht als EIN einziges Projekt!
 *   2. Lokales Git-Repo ohne Remote: Pfad des gemeinsamen `.git`-Ordners (Hash); Name = Repo-Kurzname.
 *   3. Ordner ohne Git: Hash des kanonischen Ordnerpfads; KEIN Name (Ordnernamen koennen
 *      Personen- oder Kundennamen enthalten und verlassen den Rechner nicht).
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';

export interface ProjektIdentitaet {
  /** Stabile, gehashte Kennung `p_<16-hex>` (geht im Header X-Cachly-Project-Id an die API). */
  id: string;
  /** Nur bei Git: kurzer, menschenlesbarer Anzeigename (z. B. `cachly`, `kanzlei-kompass`) ohne lokalen Pfad. */
  name?: string;
  /** Woher die Kennung stammt (`git-remote` | `git-local` | `folder`). */
  quelle: 'git-remote' | 'git-local' | 'folder';
}

function sha256Kurz(wert: string): string {
  return `p_${createHash('sha256').update(wert).digest('hex').slice(0, 16)}`;
}

/**
 * Normalisiert eine Git-Remote-URL auf `host/owner/repo` (kleingeschrieben, ohne Credentials,
 * ohne Port/Protokoll und ohne `.git`). Gibt `null` bei lokalen Dateipfaden oder Unsinn zurueck.
 */
export function normalisiereGitRemoteUrl(rohUrl: string): { kanonisch: string; name: string } | null {
  const u = String(rohUrl ?? '').trim();
  if (!u) return null;

  let host = '';
  let pfad = '';

  // Form 1: https://token@github.com/org/repo.git oder ssh://git@gitlab.com:2222/org/sub/repo.git
  const proto = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/\s]+@)?([^:/\s]+)(?::\d+)?\/(.+)$/i.exec(u);
  if (proto) {
    host = proto[1]!.toLowerCase();
    pfad = proto[2]!;
  } else {
    // Form 2: SCP-Stil git@github.com:org/repo.git
    const scp = /^(?:[^@/\s]+@)?([^:/\s]+):([^/\\].*)$/.exec(u);
    if (scp && !/^[a-zA-Z]:$/.test(scp[1]!)) {
      host = scp[1]!.toLowerCase();
      pfad = scp[2]!;
    }
  }

  if (!host || !pfad) return null;
  const sauberPfad = pfad
    .replace(/\\/g, '/')
    .replace(/\/+$/g, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+/g, '');
  if (!sauberPfad) return null;

  const teile = sauberPfad.split('/').filter(Boolean);
  const rohName = teile[teile.length - 1] ?? 'project';
  const name = bereinigeAnzeigename(rohName);
  return {
    kanonisch: `git:${host}/${teile.join('/').toLowerCase()}`,
    name,
  };
}

/** Liest `remote "origin"` (sonst den ersten Remote mit URL) aus dem Text einer `.git/config`. */
export function leseRemoteUrlAusGitConfig(configText: string): string | null {
  const eintraege: Array<{ abschnitt: string; url: string }> = [];
  let abschnitt = '';
  for (const zeile of String(configText ?? '').split(/\r?\n/)) {
    const k = /^\s*\[(.+)\]\s*$/.exec(zeile);
    if (k) {
      abschnitt = k[1]!.trim();
      continue;
    }
    const m = /^\s*url\s*=\s*(.+?)\s*$/.exec(zeile);
    if (m && /^remote\s+"/i.test(abschnitt)) {
      eintraege.push({ abschnitt, url: m[1]!.trim() });
    }
  }
  if (eintraege.length === 0) return null;
  const origin = eintraege.find((e) => /^remote\s+"origin"$/i.test(e.abschnitt));
  return (origin ?? eintraege[0])!.url;
}

function bereinigeAnzeigename(roh: string): string {
  const sauber = String(roh ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return sauber || 'project';
}

/**
 * Sucht von `startOrdner` nach oben nach `.git` (Ordner oder Worktree-Datei) und liefert
 * den gemeinsamen Git-Verzeichnispfad (`commondir`) sowie die Wurzel des Arbeitsbaums.
 */
export function findeGitGemeinsam(startOrdner: string): { wurzel: string; commonGitDir: string } | null {
  let aktuell = resolve(startOrdner);
  for (let tiefe = 0; tiefe < 25; tiefe++) {
    const punktGit = resolve(aktuell, '.git');
    if (existsSync(punktGit)) {
      try {
        const st = statSync(punktGit);
        if (st.isDirectory()) {
          return { wurzel: aktuell, commonGitDir: punktGit };
        }
        const inhalt = readFileSync(punktGit, 'utf8');
        const m = /^gitdir:\s*(.+?)\s*$/m.exec(inhalt);
        if (m) {
          const gitDir = resolve(aktuell, m[1]!.trim());
          const commonDatei = resolve(gitDir, 'commondir');
          if (existsSync(commonDatei)) {
            const relCommon = readFileSync(commonDatei, 'utf8').trim();
            return { wurzel: aktuell, commonGitDir: resolve(gitDir, relCommon) };
          }
          return { wurzel: aktuell, commonGitDir: gitDir };
        }
      } catch {
        return null;
      }
    }
    const eltern = dirname(aktuell);
    if (eltern === aktuell) break;
    aktuell = eltern;
  }
  return null;
}

/**
 * Bestimmt synchron (ohne Shell/Subprozess, < 1 ms) die Projekt-Identitaet fuer einen Arbeitsordner.
 */
export function ermittleProjektIdentitaet(
  arbeitsOrdner: string | undefined | null,
  plattform: NodeJS.Platform = process.platform,
): ProjektIdentitaet | null {
  const roh = String(arbeitsOrdner ?? '').trim();
  if (!roh) return null;
  const aufgeloest = resolve(roh);

  const git = findeGitGemeinsam(aufgeloest);
  if (git) {
    try {
      const cfgPfad = resolve(git.commonGitDir, 'config');
      if (existsSync(cfgPfad)) {
        const remoteUrl = leseRemoteUrlAusGitConfig(readFileSync(cfgPfad, 'utf8'));
        const norm = remoteUrl ? normalisiereGitRemoteUrl(remoteUrl) : null;
        if (norm) {
          return {
            id: sha256Kurz(norm.kanonisch),
            name: norm.name,
            quelle: 'git-remote',
          };
        }
      }
    } catch {
      // Faellt auf lokales Git-Verzeichnis zurueck.
    }
    const kanonischGit =
      plattform === 'win32' || plattform === 'darwin'
        ? git.commonGitDir.replace(/\\/g, '/').toLowerCase()
        : git.commonGitDir;
    // Bei einem Worktree zeigt commonGitDir auf `<hauptrepo>/.git` — der Name des Hauptrepos gewinnt!
    const hauptOrdner = basename(git.commonGitDir) === '.git' ? dirname(git.commonGitDir) : git.wurzel;
    return {
      id: sha256Kurz(`git-local:${kanonischGit}`),
      name: bereinigeAnzeigename(basename(hauptOrdner)),
      quelle: 'git-local',
    };
  }

  const kanonischOrdner =
    plattform === 'win32' || plattform === 'darwin'
      ? aufgeloest.replace(/\\/g, '/').toLowerCase()
      : aufgeloest;
  return {
    id: sha256Kurz(`folder:${kanonischOrdner}`),
    quelle: 'folder',
  };
}

/** HTTP-Header fuer die Projekt-Bindung (1 Projekt Free / Projekt-Trennung). */
export function projektHeader(projekt: ProjektIdentitaet | null | undefined): Record<string, string> {
  if (!projekt) return {};
  const kopf: Record<string, string> = { 'X-Cachly-Project-Id': projekt.id };
  if (projekt.name) kopf['X-Cachly-Project-Name'] = projekt.name;
  return kopf;
}
