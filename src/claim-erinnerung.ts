import { cachlyUrl } from './cachly-url.js';
import { istTrialSchluessel } from './stack-erkennung.js';
import { UEBERNAHME_BEFEHL } from './konto-bruecke.js';

/** Ab so vielen Abrufen im Monat gilt ein Test-Brain als wirklich benutzt. */
export const CLAIM_AB_ABRUFEN = 15;

/**
 * Eine Zeile unter smart_recall fuer Test-Brains, die noch kein Konto haben.
 * Bis 13.12.2026 kam der Hinweis nur in session_start; wer nur abruft, sah
 * ihn nie. Einmal je Prozess und Brain, nie fuer bestehende Konten.
 */
export function claimErinnerung(
  schluessel: string | undefined | null,
  abrufe: number,
  instanz: string,
  gezeigt: Set<string>,
): string {
  if (!istTrialSchluessel(schluessel)) return '';
  if (!(abrufe >= CLAIM_AB_ABRUFEN) || gezeigt.has(instanz)) return '';
  gezeigt.add(instanz);
  return [
    `🔒 ${abrufe} recalls this month on an unlinked trial Brain. Keep its lessons in your own free account: \`${UEBERNAHME_BEFEHL}\``,
    `   Plans and the 7-day trial (card needed): ${cachlyUrl('/pricing', 'upgrade')}`,
  ].join('\n');
}
