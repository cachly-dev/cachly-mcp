/**
 * smart_recall: Widerlegtes heraus, passende Regeln nach vorn (27.12.2026).
 *
 * Anlass: In langen Sitzungen mit mehreren Verdichtungen ruft die KI smart_recall immer wieder und
 * liest vor allem die ersten Treffer. Dort standen 60 bis 130 Tage alte Lektionen, die ein gruener
 * Lauf laengst widerlegt hatte. Die Warnzeile stand darueber, der falsche Text aber vollstaendig
 * darunter. Die Korrektur des Menschen von heute kam erst danach oder gar nicht.
 *
 * Die Rangfolge selbst bleibt, wie sie ist: was sie zeigen wuerde, steht weiter da, in derselben
 * Reihenfolge. Regeln kommen DAZU und davor. Warum nur ausdrueckliche Regeln und nicht jede
 * Lektion mit severity "critical": Messung an angepinnteRegeln (kritische-regeln.ts).
 */
import { istBelegt, type TrefferBeleg } from './abstention.js';
import { istArchiviert, istErsetzt, istUeberholt, istWiderlegt } from './einblendung-zulassung.js';
import { torWoerter } from './einblendung-kern.js';
import { angepinnteRegeln, handeltVon, type KritischeLektion } from './kritische-regeln.js';
import { widerlegtZeile } from './widerlegt.js';

/** Hoechstens so viele Regeln stehen vor den Treffern. */
export const REGELN_VORN = 3;
/** So viele widerlegte Lektionen nennt die Antwort beim Namen. */
const WIDERLEGT_GENANNT = 3;

const LEKTION = 'cachly:lesson:best:';

export interface VorrangTreffer extends TrefferBeleg { key: string; content: string }

const thema = (t: VorrangTreffer): string => t.key.slice(LEKTION.length);

function lektion(t: VorrangTreffer): KritischeLektion | null {
  if (!t.key.startsWith(LEKTION)) return null;
  try { return { ...(JSON.parse(t.content) as object), topic: thema(t) }; } catch { return null; }
}

/** Zum Nachsehen (Audit): CACHLY_RECALL_AUDIT=1 laesst widerlegte Lektionen mit Warnzeile in der Liste. */
const audit = (): boolean => process.env.CACHLY_RECALL_AUDIT === '1';

/**
 * Nimmt widerlegte Lektionen aus den Treffern. Wer zur Frage belegt war, wird mit einer Zeile
 * genannt, ohne seinen Text: still verschwinden darf er nicht, als Anweisung dastehen auch nicht.
 */
export function ohneWiderlegte<T extends VorrangTreffer>(treffer: readonly T[]): { liste: T[]; notizen: string[] } {
  if (audit()) return { liste: [...treffer], notizen: [] };
  const raus = new Set(treffer.filter((t) => istWiderlegt(lektion(t))));
  const genannt = [...raus].filter((t) => istBelegt(t));
  const notizen = genannt.slice(0, WIDERLEGT_GENANNT).map((t) => widerlegtZeile(
    lektion(t)!.vermutlich_widerlegt,
    `Not shown as a result; \`recall_best_solution(topic="${thema(t)}")\` has the old text.`,
  ).replace('🟡 ', `🟡 \`${thema(t)}\`: `));
  if (genannt.length > notizen.length) notizen.push(`🟡 ${genannt.length - notizen.length} more refuted lessons, not shown.`);
  return { liste: treffer.filter((t) => !raus.has(t)), notizen };
}

/**
 * Gilt die Regel heute? Eine abgelaufene, durchgefallene, ersetzte oder archivierte bleibt an ihrem
 * Platz in der Rangfolge und bekommt dort ihre Notiz (handlers/brain.ts). Nach vorn kommt sie nie.
 */
const gilt = (l: KritischeLektion | null): boolean => !istUeberholt(l) && !istErsetzt(l) && !istArchiviert(l);

/**
 * Die ausdruecklichen Regeln, die gelten und zu dieser Frage gehoeren: nach Bedeutung nah, oder belegt
 * und dem Namen nach zum Thema (handeltVon). Aus dem GANZEN Kandidatenkreis, nicht nur aus den
 * gezeigten Treffern: dort hinten standen die frischen Korrekturen.
 *
 * Strenger als im Hook (REGEL_MIN_ANTEIL), denn hier liest die KI den ersten Treffer als die Antwort.
 * Gemessen am 27.12.2026 ueber den echten Handler, 499 Lektionen mit Vektoren, 100 Fragen, 5 % der
 * Lektionen zur Regel erklaert (npm run bench:regeln). Ohne Vorrang: Platz 1 39 %.
 *
 *   Bedingung                  fremde Regeln     Platz 1   ist die richtige Lektion
 *                              je Antwort                  selbst Regel: Platz 1
 *   diese                      0,03              38 %      43 %
 *   dazu halbe Wortbelege      0,56              28 %      44 %
 */
export function regelnZurFrage<T extends VorrangTreffer>(frage: string, treffer: readonly T[]): T[] {
  const worte = torWoerter(frage);
  return angepinnteRegeln(
    treffer,
    lektion,
    (t) => gilt(lektion(t))
      && (istBelegt({ semScore: t.semScore, lokalNaehe: t.lokalNaehe, ckgScore: t.ckgScore })
        || (istBelegt(t) && handeltVon(lektion(t)!, worte))),
    REGELN_VORN,
  );
}

/** Die gezeigten Treffer mit den Regeln davor. Nichts faellt dafuer heraus, ausser der Aufrufer hat eine feste Zahl verlangt (`hoechstens`). */
export function mitRegelnVorn<T>(gezeigt: readonly T[], regeln: readonly T[], hoechstens = Infinity): T[] {
  return [...regeln, ...gezeigt.filter((t) => !regeln.includes(t))].slice(0, hoechstens);
}
