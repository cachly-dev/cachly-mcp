import { cachlyUrl } from './cachly-url.js';
import { gitLesen } from './git-ohne-shell.js';

const BOT_MUSTER = /(\[bot\]|dependabot|renovate|github-actions|greenkeeper|snyk-bot|^noreply@|^no-reply@|bot@)/i;

/** True, wenn die E-Mail zu einem Bot oder einem Sammel-Absender gehoert. */
export function istBotAdresse(email: string): boolean {
  return BOT_MUSTER.test(email);
}

/**
 * Zaehlt die anderen Autoren aus einer Liste von Commit-E-Mails (je Commit eine).
 * Normalisiert (klein, ohne Leerraum), nimmt Bots aus und den eigenen Autor:
 * `eigene` wenn bekannt, sonst die haeufigste Adresse. Liefert nur die Zahl.
 */
export function zaehleAndereAutoren(emails: readonly string[], eigene = ''): number {
  const haeufigkeit = new Map<string, number>();
  for (const roh of emails) {
    const mail = roh.trim().toLowerCase();
    if (!mail || istBotAdresse(mail)) continue;
    haeufigkeit.set(mail, (haeufigkeit.get(mail) ?? 0) + 1);
  }
  if (haeufigkeit.size === 0) return 0;
  let ich = eigene.trim().toLowerCase();
  if (!ich || !haeufigkeit.has(ich)) {
    if (ich && !haeufigkeit.has(ich)) {
      return haeufigkeit.size;
    }
    ich = [...haeufigkeit.entries()].sort((a, b) => b[1] - a[1])[0]![0];
  }
  return haeufigkeit.size - (haeufigkeit.has(ich) ? 1 : 0);
}

/** Die Einladungszeile, oder eine leere Zeichenkette bei 0 anderen Autoren. */
export function teamEinladungsZeile(andere: number): string {
  if (andere < 1) return '';
  const wer = andere === 1 ? '1 other person committed' : `${andere} other people committed`;
  return `${wer} here in the last 90 days. Invite them so their AI knows this too: ${cachlyUrl('/team', 'brain_from_git')}`;
}

/**
 * Liest die Autoren-Adressen der letzten 90 Tage im Bereich `revRange` und
 * baut daraus die Einladungszeile. Best effort: bei jedem Fehler leer.
 */
export function teamEinladungFuerRepo(repoDir: string, revRange: string, maxCommits: number): string {
  try {
    const roh = gitLesen(repoDir, ['log', revRange, '--since=90.days.ago', '--no-merges', '--format=%ae', '-n', String(maxCommits)], { timeoutMs: 20_000 });
    let eigene = '';
    try { eigene = gitLesen(repoDir, ['config', 'user.email']).trim(); } catch { /* ohne eigene Adresse */ }
    return teamEinladungsZeile(zaehleAndereAutoren(roh.split('\n'), eigene));
  } catch {
    return '';
  }
}
