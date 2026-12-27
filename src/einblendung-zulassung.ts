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

/** Zeitpunkt (ms), NaN ohne lesbares Datum. */
const zeit = (wert: unknown): number => Date.parse(String(wert ?? ''));

/** Hat die Marke ein lesbares Datum, und ist sie juenger als `wert`? Ohne lesbares `wert` zaehlt sie. */
const nach = (marke: unknown, wert: unknown): boolean => !Number.isNaN(zeit(marke)) && !(zeit(marke) <= zeit(wert));

/**
 * Traegt die Lektion die Marke "vermutlich widerlegt" (widerlegt.ts), und gilt sie noch? Nur, wenn
 * sie juenger ist als der Text und die letzte Bestaetigung: der REST-Weg (lesson_ueberlagern.go)
 * laesst die alte Marke an einer neu geschriebenen Lektion stehen, und die Korrektur waere weg.
 */
export function istWiderlegt(lektion: object | null | undefined): boolean {
  const l = (lektion ?? {}) as Record<string, unknown>;
  const am = (l.vermutlich_widerlegt as { am?: unknown } | null | undefined)?.am;
  return nach(am, l.ts) && nach(am, l.verified_at);
}

/**
 * Gilt die Lektion ausdruecklich nicht mehr? Nie wegen ihres Alters (nachfolge.ts istVeraltet).
 *   widerlegt             derselbe CI-Job lief danach gruen (istWiderlegt)
 *   pruefung_gefallen_am  jemand hat nachgeprueft und etwas anderes gefunden
 *   gilt_bis              abgelaufen; mit `ersetzt_durch` ist es nur die Spur der Ersetzung
 * Auch hier zaehlt eine Marke nur, wenn sie juenger ist als der Text. Dieselbe Regel in Go:
 * brainsearch.Ueberholt, gemeinsame Faelle in api/internal/brainsearch/testdata/ueberholt-faelle.json.
 *
 * Seit 27.12.2026 in der Einblendung: sie hat keinen Platz fuer eine Warnzeile. Eine widerlegte
 * Lektion las sich dort wie jede andere, und die KI handelte in langen Sitzungen danach.
 */
export function istUeberholt(lektion: object | null | undefined, jetzt = Date.now()): boolean {
  const l = (lektion ?? {}) as Record<string, unknown>;
  return istWiderlegt(l) || nach(l.pruefung_gefallen_am, l.ts)
    || (!istErsetzt(l) && zeit(l.gilt_bis) < jetzt && nach(l.gilt_bis, l.ts));
}

/**
 * Darf die Lektion von selbst eingeblendet werden?
 * Nein bei: markiert/ungeprueft, archiviert, ersetzt, ueberholt, Postfach-Thema, nicht teamweit.
 */
export function darfEingeblendetWerden(lektion: { topic?: unknown; tags?: unknown; state?: unknown } & Record<string, unknown>): boolean {
  return !istMarkiert(lektion) && !istArchiviert(lektion) && !istErsetzt(lektion) && !istUeberholt(lektion) && !istPostfachThema(lektion.topic)
    && istTeamweit(lektion as { visibility?: string; group?: unknown });
}
