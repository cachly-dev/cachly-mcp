import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { schreibeGanz } from './platten-ablage.js';
import { claimMilestone, claimNudge } from './upgrade-nudge.js';

/** Hoechster gezeigter Meilenstein je Brain, damit ein neuer Prozess nichts wiederholt. */
export function claimStandPfad(): string {
  return join(homedir(), '.cachly', 'claim-hinweise.json');
}

function liesStand(pfad: string): Record<string, unknown> {
  try {
    const s = JSON.parse(readFileSync(pfad, 'utf-8')) as unknown;
    return s && typeof s === 'object' && !Array.isArray(s) ? s as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

/**
 * Eine Zeile unter smart_recall fuer Test-Brains ohne Konto, bei 15, 50, 150 und
 * 400 Abrufen im Monatszaehler des Servers (upgrade-nudge.ts).
 *
 * Bis 31.12.2026 kam sie nur, wenn der Zaehler GENAU auf 20, 45, 70 ... stand. Er
 * wird eine Minute gemerkt, und Hooks zaehlen mit: Wer viel abrief, sprang darueber.
 * Laesst sich der Stand nicht speichern, gilt `gezeigt` fuer diesen Prozess.
 */
export function claimErinnerung(
  schluessel: string | undefined | null,
  abrufe: number,
  instanz: string,
  gezeigt: Set<string>,
  pfad: string = claimStandPfad(),
): string {
  const erreicht = claimMilestone(abrufe);
  const merke = `${instanz}:${erreicht}`;
  if (erreicht === 0 || gezeigt.has(merke)) return '';
  const stand = liesStand(pfad);
  const zeile = claimNudge({ key: schluessel, calls: abrufe, shown: Number(stand[instanz]) || 0 });
  if (!zeile) return '';
  gezeigt.add(merke);
  try { schreibeGanz(pfad, JSON.stringify({ ...stand, [instanz]: erreicht }) + '\n'); } catch { /* gilt nur fuer diesen Prozess */ }
  return zeile;
}
