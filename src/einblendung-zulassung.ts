/**
 * Wer von selbst in den Kontext eines Modells darf: die EINE Regel fuer alle automatischen Wege.
 *
 * Automatisch heisst: Hook je Prompt (Wort-, Pfad- und Sinnweg), Sitzungsbriefing, Messstand.
 * Ausdrueckliche Abrufe (recall_best_solution, smart_recall als Werkzeug) laufen NICHT hierueber:
 * Archivieren ist ein Etikett, kein Loeschen (handlers/team.ts, brain-hygiene), und wer ein Thema
 * beim Namen abruft, bekommt auch eine archivierte Lektion.
 *
 * Archiviert wird eine Lektion, wenn die Pflege sie als ueberholt einstuft (state = 'archived'):
 * Konflikt-Verlierer (conflict_loser_archived), verwaiste Fehlschlaege (orphan_failure_archived)
 * und veraltete, kaum abgerufene Lektionen (archived, vorher provisional). Solche Lektionen
 * haben im Team-Brain gerade 698 von 2.163 Stueck ausgemacht und kamen bis 0.14.3 ungefragt in
 * fremde Prompts.
 *
 * Eigene, kleine Datei, damit Hook-Buendel und die drei Wege dieselbe Funktion nutzen.
 */

import { istMarkiert } from './verdacht-marke.js';
import { istPostfachThema } from './postfach-thema.js';
import { istTeamweit } from './utils.js';

/** Hat die Pflege die Lektion archiviert? Fehlendes Feld heisst aktiv. */
export function istArchiviert(lektion: object | null | undefined): boolean {
  return (lektion as { state?: unknown } | null | undefined)?.state === 'archived';
}

/** Hat eine neuere Lektion diese ersetzt? Dann gilt sie nicht mehr als Wissen. */
export function istErsetzt(lektion: object | null | undefined): boolean {
  const d = (lektion as { ersetzt_durch?: unknown } | null | undefined)?.ersetzt_durch;
  return typeof d === 'string' && d.trim() !== '';
}

/**
 * Darf die Lektion von selbst eingeblendet werden?
 * Nein bei: markiert/ungeprueft, archiviert, ersetzt, Postfach-Thema, nicht teamweit.
 */
export function darfEingeblendetWerden(lektion: { topic?: unknown; tags?: unknown; state?: unknown } & Record<string, unknown>): boolean {
  return !istMarkiert(lektion) && !istArchiviert(lektion) && !istErsetzt(lektion) && !istPostfachThema(lektion.topic)
    && istTeamweit(lektion as { visibility?: string; group?: unknown });
}
