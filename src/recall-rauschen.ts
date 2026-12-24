/**
 * smart_recall: Rauschen aus der Trefferliste nehmen (nur Anzeige, nie die Rangfolge).
 *
 * Rauschen = Treffer OHNE Beleg ("BM25: 0.00 ... no evidence"): kein getipptes Wort, keine
 * Bedeutungsnaehe, keine Graphkante. Das ist Nachbarschaft, kein Befund. Entfernt wird nur, wenn
 * die Liste MINDESTENS einen belegten Treffer hat.
 *
 * Bewusst KEIN Filter nach Alter: ein Filter, der von der Uhr abhaengt, gaebe fuer dieselbe Frage
 * an einem anderen Tag eine andere Liste (smart-recall-wiederholbar.test.ts). Veraltetes bleibt
 * ueber Alterssatz und Zuversichtsplakette sichtbar; ersetzte/gefallene Treffer tragen ihre Notiz.
 * Kritische Treffer und `rule:*`-Lektionen werden nie entfernt. Ist KEIN Treffer belegt,
 * greift das hier nicht; dann entscheidet die Zurueckhaltung (abstention.ts).
 * Was entfernt wird, wird gezaehlt und im Fuss genannt: kein stilles Verschlucken.
 */

import { istBelegt, type TrefferBeleg } from './abstention.js';

export interface RauschTreffer extends TrefferBeleg {
  key: string;
  content?: string;
}

export interface RauschErgebnis<T> {
  behalten: T[];
  ohneBeleg: number;
}

const LEKTION = 'cachly:lesson:best:';

function lektion(t: RauschTreffer): { topic?: string; severity?: string; ts?: string; verified_at?: string } | null {
  if (!t.key.startsWith(LEKTION)) return null;
  try {
    const o = JSON.parse(t.content ?? '');
    return o && typeof o === 'object' ? o : null;
  } catch {
    return null;
  }
}

function geschuetzt(t: RauschTreffer): boolean {
  const thema = t.key.startsWith(LEKTION) ? t.key.slice(LEKTION.length) : '';
  if (thema.toLowerCase().startsWith('rule:')) return true;
  return String(lektion(t)?.severity ?? '').toLowerCase() === 'critical';
}

/**
 * `kopf`: so viele Treffer vorn bleiben auch ohne Beleg stehen. Gesetzt, wenn die
 * Bedeutungssuche die Reihenfolge gebaut hat: dann IST der Platz vorn ein Hinweis,
 * den Wortbelege nicht sehen. Gemessen am 23.12.2026 an 100 Fragen: mit dem
 * strengeren Wortbeleg fielen ohne diesen Schutz zwei richtige Lektionen heraus.
 */
export function filtereRecallRauschen<T extends RauschTreffer>(treffer: readonly T[], kopf = 0): RauschErgebnis<T> {
  const belegt = treffer.filter((t) => istBelegt(t));
  if (belegt.length === 0) return { behalten: [...treffer], ohneBeleg: 0 };
  let ohneBeleg = 0;
  const behalten = treffer.filter((t, i) => {
    if (i < kopf || geschuetzt(t)) return true;
    if (!istBelegt(t)) { ohneBeleg++; return false; }
    return true;
  });
  return { behalten, ohneBeleg };
}

/** Der eine Fusszeile-Satz, oder '' wenn nichts entfernt wurde. */
export function rauschFuss(e: Pick<RauschErgebnis<unknown>, 'ohneBeleg'>): string {
  return e.ohneBeleg > 0
    ? `> 🧹 Hidden as noise: ${e.ohneBeleg} without evidence (no matching word, meaning or graph link). The ranking of the rest is unchanged.`
    : '';
}
