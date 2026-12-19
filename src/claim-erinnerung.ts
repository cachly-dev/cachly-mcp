import { cachlyUrl } from './cachly-url.js';
import { istTrialSchluessel } from './stack-erkennung.js';
import { UEBERNAHME_BEFEHL } from './konto-bruecke.js';

/** Ab so vielen Abrufen im Monat gilt ein Test-Brain als wirklich benutzt. */
export const CLAIM_AB_ABRUFEN = 20;
/** Danach kommt der Hinweis nur noch alle so viele Abrufe (sanft, nicht jedes Mal). */
export const CLAIM_ALLE_ABRUFE = 25;

/**
 * Eine Zeile unter smart_recall fuer Test-Brains, die noch kein Konto haben.
 *
 * Morgenbericht 19.12.2026: 0 von 6 Sofort-Tests uebernommen, trotz 392 und 195
 * Aufrufen. Der alte Hinweis kam einmal je Prozess ab 15 Abrufen; Hook-Prozesse
 * starten je Prompt neu, ein Mensch sah ihn also selten und nie zu einem
 * passenden Zeitpunkt. Jetzt haengt er am Monatszaehler des Servers und nicht am
 * Prozess: bei Abruf 20, 45, 70 ... Das ist ohne Zustand deterministisch, ein
 * neuer Prozess zeigt ihn nicht noch einmal. Je Prozess hoechstens einmal je
 * Zaehlerstand. Nie fuer bestehende Konten.
 */
export function claimErinnerung(
  schluessel: string | undefined | null,
  abrufe: number,
  instanz: string,
  gezeigt: Set<string>,
): string {
  if (!istTrialSchluessel(schluessel)) return '';
  if (!(abrufe >= CLAIM_AB_ABRUFEN) || (abrufe - CLAIM_AB_ABRUFEN) % CLAIM_ALLE_ABRUFE !== 0) return '';
  const merke = `${instanz}:${abrufe}`;
  if (gezeigt.has(merke)) return '';
  gezeigt.add(merke);
  return [
    `🔒 ${abrufe} recalls this month on an unlinked trial Brain. Keep it for good in your own free account (1 command): \`${UEBERNAHME_BEFEHL}\``,
    `   Plans and the 7-day trial (card needed): ${cachlyUrl('/pricing', 'upgrade')}`,
  ].join('\n');
}
