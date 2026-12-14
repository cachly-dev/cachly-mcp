/**
 * Automatische Team-Postfach-Konfiguration fuer `autopilot` und `init`.
 *
 * Warum es diese Datei gibt (09.12.2026):
 * Wenn ein Team-Mitglied (z. B. Marc oder Vitali) `autopilot` oder `--pair` in einem
 * Projekt mit Team-Brain ausfuehrt, soll das Postfach ohne Handarbeit ("keine Stille Post")
 * sofort auf die persoenliche Adresse (`inbox:marc` + `inbox:team`) hoeren und den
 * Leerlauf-Wecker (`CACHLY_POSTFACH_WECKEN=1`) einschalten.
 *
 * Bei reinen Einzel-Brains (1 Mitglied, keine Team-Stufe) bleibt alles unveraendert aus,
 * damit Solo-/Free-Nutzer keinen unnoetigen Hintergrund-Prozess vorgeschlagen bekommen.
 */

import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { findeGitGemeinsam } from './projekt-id.js';

const HANDLE_RE = /^[a-z0-9][a-z0-9-]{1,31}$/;

/** Werkzeug- und Rollen-Namen, die niemals als Personen-Handle gewaehlt werden duerfen. */
const RESERVIERTE_NAMEN = new Set([
  'claude',
  'claude-code',
  'cursor',
  'windsurf',
  'copilot',
  'github-copilot',
  'antigravity',
  'gemini',
  'codex',
  'grok',
  'opencode',
  'hermes',
  'zed',
  'cline',
  'continue',
  'vscode',
  'jetbrains',
  'intellij',
  'team',
  'all',
  'admin',
  'owner',
  'member',
  'viewer',
  'user',
  'root',
  'git',
  'github',
  'gitlab',
  'noreply',
  'info',
  'support',
  'cachly',
]);

export interface TeamMitgliedAntwort {
  display_name?: string;
  email?: string;
  role?: string;
}

export interface TeamPostfachOptionen {
  apiUrl: string;
  apiKey: string;
  instanceId: string;
  projektOrdner?: string;
  heimOrdner?: string;
  tier?: string;
  orgId?: string | null;
  env?: Record<string, string | undefined>;
  fetchFn?: typeof fetch;
}

/**
 * Macht aus einem Anzeigenamen oder E-Mail-Lokalteil ein sauberes Postfach-Handle
 * (z. B. `Marc Weber` -> `marc`, `vitali.k@kanzlei.de` -> `vitali-k` bzw. Vorname `vitali`).
 */
export function bereinigePersonenHandle(roh: string | undefined | null): string {
  const text = String(roh ?? '').trim();
  if (!text) return '';

  // E-Mail-Adresse: Lokalteil vor `@`, bei `vorname.nachname` den Vornamen bevorzugen, wenn >= 2 Zeichen.
  const vorAt = text.includes('@') ? text.split('@')[0]! : text;
  // Ersten Wort-/Namensbestandteil nehmen ("Marc Weber" -> "Marc", "heinrich.neb" -> "heinrich")
  const erstesWort = vorAt.split(/[\s._+]+/).filter(Boolean)[0] ?? vorAt;
  const ascii = erstesWort
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
    .replace(/-+$/, '');

  if (!HANDLE_RE.test(ascii) || RESERVIERTE_NAMEN.has(ascii)) return '';
  return ascii;
}

/** Liest `[user] name` und `[user] email` synchron (ohne Subprozess) aus einer Git-Config-Datei. */
export function leseGitUserAusConfig(text: string): { name?: string; email?: string } {
  let imUser = false;
  let name: string | undefined;
  let email: string | undefined;
  for (const rohZeile of String(text ?? '').split(/\r?\n/)) {
    const zeile = rohZeile.trim();
    if (!zeile || zeile.startsWith('#') || zeile.startsWith(';')) continue;
    const k = /^\[(.+)\]$/.exec(zeile);
    if (k) {
      imUser = k[1]!.trim().toLowerCase() === 'user';
      continue;
    }
    if (!imUser) continue;
    const m = /^([a-zA-Z0-9_-]+)\s*=\s*(.+)$/.exec(zeile);
    if (!m) continue;
    const schluessel = m[1]!.toLowerCase();
    const wert = m[2]!.trim().replace(/^"(.*)"$/, '$1');
    if (schluessel === 'name' && wert) name = wert;
    if (schluessel === 'email' && wert) email = wert;
  }
  return { name, email };
}

function lokaleGitIdentitaet(projektOrdner?: string, heimOrdner?: string): { name?: string; email?: string } {
  const pfade: string[] = [];
  if (projektOrdner) {
    const git = findeGitGemeinsam(projektOrdner);
    if (git) pfade.push(resolve(git.commonGitDir, 'config'));
  }
  const heim = heimOrdner || homedir();
  if (heim) {
    pfade.push(join(heim, '.gitconfig'));
    pfade.push(join(heim, '.config', 'git', 'config'));
  }

  let name: string | undefined;
  let email: string | undefined;
  for (const pfad of pfade) {
    if (!existsSync(pfad)) continue;
    try {
      const gefunden = leseGitUserAusConfig(readFileSync(pfad, 'utf8'));
      name ??= gefunden.name;
      email ??= gefunden.email;
      if (name && email) break;
    } catch {
      // Unlesbare Datei ueberspringen
    }
  }
  return { name, email };
}

/**
 * Ermittelt fuer `autopilot` / `init`, ob das gewaehlte Brain ein Team-Brain ist, und liefert
 * die empfohlenen Postfach-Umgebungsvariablen (`CACHLY_POSTFACH_WECKEN`, `CACHLY_POSTFACH_NAME`).
 * Wirft niemals; bei Netzwerkfehlern oder Solo-Brains `{}`.
 */
export async function ermittleTeamPostfachEnv(opt: TeamPostfachOptionen): Promise<Record<string, string>> {
  try {
    const env = opt.env ?? process.env;
    const fetchFn = opt.fetchFn ?? fetch;

    let mitglieder: TeamMitgliedAntwort[] = [];
    try {
      const res = await fetchFn(
        `${opt.apiUrl.replace(/\/+$/, '')}/api/v1/instances/${encodeURIComponent(opt.instanceId)}/members`,
        {
          headers: { Authorization: `Bearer ${opt.apiKey}` },
          signal: AbortSignal.timeout(3500),
        },
      );
      if (res.ok) {
        const body = (await res.json().catch(() => ({}))) as { members?: unknown };
        if (Array.isArray(body.members)) mitglieder = body.members as TeamMitgliedAntwort[];
      }
    } catch {
      // Offline oder alter Server -> keine Mitgliederliste -> kein Team-Brain
    }

    // Nur die Mitgliederzahl zaehlt: ein Einzelner im Pro-Tarif ist KEIN Team-Brain.
    const istTeamBrain = mitglieder.length >= 2;
    if (!istTeamBrain) return {};

    const ergebnis: Record<string, string> = {
      CACHLY_POSTFACH_WECKEN: '1',
    };

    // 1. Expliziter Umgebungswert gewinnt immer
    const explizit = bereinigePersonenHandle(env.CACHLY_POSTFACH_NAME);
    if (explizit) {
      ergebnis.CACHLY_POSTFACH_NAME = explizit;
      return ergebnis;
    }

    // 2. Lokale Git-Identitaet gegen Mitgliederliste abgleichen 
    const gitUser = lokaleGitIdentitaet(opt.projektOrdner, opt.heimOrdner);
    const gitEmail = String(gitUser.email ?? '').trim().toLowerCase();
    const gitHandleAusName = bereinigePersonenHandle(gitUser.name);
    const gitHandleAusMail = bereinigePersonenHandle(gitEmail);

    if (mitglieder.length > 0 && (gitEmail || gitHandleAusName || gitHandleAusMail)) {
      const treffer = mitglieder.find((m) => {
        const mMail = String(m.email ?? '').trim().toLowerCase();
        if (gitEmail && mMail && mMail === gitEmail) return true;
        const mHandle = bereinigePersonenHandle(m.display_name) || bereinigePersonenHandle(m.email);
        return Boolean(mHandle && (mHandle === gitHandleAusName || mHandle === gitHandleAusMail));
      });
      if (treffer) {
        const handle =
          bereinigePersonenHandle(treffer.display_name)
          || bereinigePersonenHandle(treffer.email);
        if (handle) {
          ergebnis.CACHLY_POSTFACH_NAME = handle;
          return ergebnis;
        }
      }
    }

    // Kein Treffer in der Mitgliederliste: nichts schreiben, keinen Namen aus git user.name raten.
    return {};
  } catch {
    return {};
  }
}
