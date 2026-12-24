/**
 * "Nicht im Bestand" ist eine Antwort (Karte bninni0fimfy).
 *
 * ── Warum ein Gedaechtnis Nein sagen koennen muss ───────────────────────────
 *
 * Ein Abruf liefert IMMER etwas: die Rangfolge sortiert, und was oben liegt,
 * wird gezeigt — auch wenn der beste Treffer mit der Frage nichts zu tun hat.
 * Fuer den Leser sieht ein schwacher Treffer genauso aus wie ein starker; die
 * Zahl daneben liest niemand.
 *
 * Gemessen am 13.08.2026 im eigenen Bestand: 21 Prozent der automatisch
 * eingeblendeten Lektionen passten nicht zur Aufgabe. Das ist kein Rangfolge-
 * Problem — auf leere Fragen gibt es keine richtige Reihenfolge.
 *
 * Ein System, das nicht "weiss ich nicht" sagen kann, faellt mit voller
 * Zuversicht um. Es gibt dann keinen Unterschied mehr zwischen "ich habe etwas
 * gefunden" und "ich habe etwas ausgegeben".
 *
 * ── Die Zahl, die es NICHT sein durfte (27.08.2026, teuer gelernt) ──────────
 *
 * Der erste Entwurf urteilte ueber `hybridScore` — die Zahl, die im Abruf
 * neben jedem Treffer steht. Zwei bestehende Proben fielen sofort rot aus, und
 * sie hatten recht:
 *
 *     const bm25Range = (Math.max(...) - bm25Min) || 1;
 *     const bm25Norm  = (s) => (s - bm25Min) / bm25Range;
 *
 * Das ist eine min-max-Normierung. Sie sagt, WO ein Treffer in seiner eigenen
 * Liste steht — nicht, ob er taugt. Zwei Folgen, beide toedlich fuer eine
 * Zurueckhaltung:
 *
 *   - Bei GENAU EINEM Treffer ist max === min, also `bm25Norm(s) = 0`.
 *     Jeder Ein-Treffer-Abruf haette geschwiegen. Auch der perfekte:
 *     "plugh timeout" auf "Der plugh-Timeout liegt am Netz" ergibt 0.
 *   - Der beste Treffer bekommt IMMER 1.0. Zehn voellig unpassende Lektionen
 *     haetten die Zurueckhaltung nie ausgeloest — also genau dort versagt, wo
 *     sie gebraucht wird.
 *
 * Die Lehre steht hier, damit sie niemand zurueckdreht: eine relative Zahl
 * kann keine absolute Frage beantworten. "Ist das gut genug?" braucht einen
 * Massstab ausserhalb der Liste.
 *
 * ── Der zweite Fehlversuch: der Anteil (derselbe Tag) ───────────────────────
 *
 * Danach urteilte der Entwurf ueber den ANTEIL der getroffenen Fragewoerter.
 * Wieder fiel eine bestehende Probe rot aus, wieder zu Recht: "xyzzy api key"
 * traf eine Lektion, die das seltene "xyzzy" exakt enthielt — ein Drittel, und
 * damit unter jeder brauchbaren Schwelle. Der Treffer war genau richtig.
 *
 * Ein Anteil bestraft die lange Frage. Wer mehr tippt, bekommt strengere
 * Massstaebe, obwohl er dem System MEHR gegeben hat.
 *
 * ── Der Massstab, der es geworden ist ───────────────────────────────────────
 *
 * Drei absolute Belege, alle unabhaengig von Listenlaenge UND Fragelaenge:
 *
 *   wortBelege — wie viele der GETIPPTEN Woerter wirklich im Treffer stehen
 *                (aus search.ts, dort wo die Wortzerlegung lebt). Eine ANZAHL,
 *                kein Anteil: exakt zaehlt 1, unscharf zaehlt 0,5.
 *   semScore   — die Bedeutungsnaehe als Kosinus, 0 bis 1, von Haus aus absolut.
 *   ckgScore   — die Zuversicht einer Ursache-Wirkung-Kante, ebenfalls 0 bis 1.
 *
 * Ein Treffer gilt als belegt, wenn EINER davon reicht. Geschwiegen wird nur,
 * wenn KEIN einziger Treffer belegt ist.
 *
 * ── Die Regel, bewusst vorsichtig ───────────────────────────────────────────
 *
 * Zurueckhaltung darf niemals einen Treffer fressen, der geholfen haette.
 * Deshalb greift sie nur, wenn ALLE Treffer unbelegt sind — nicht "die
 * schwachen wegfiltern". Entweder die Liste taugt, oder sie taugt nicht.
 *
 * ── Stand 16.12.2026: das Wort zaehlt nach seiner Haeufigkeit ───────────────
 *
 * `wortBelege` ist der rohe Zaehler (jedes getroffene Wort 1, unscharf 0,5).
 * Ab 200 Lektionen gilt im Urteil stattdessen `wortGewicht` (wort-gewicht.ts):
 * Woerter, die in mehr als 20 % der Lektionen stehen, tragen 0, mittelhaeufige
 * 0,5, und ein unscharfer Treffer allein belegt nichts. Damit schweigt der
 * Abruf bei Fremdfragen, die nur ueber "im", "welche", "braucht" trafen.
 * Darunter gilt seit 23.12.2026 `wortGewichtKlein`: jedes Fachwort einmal, Woerter ohne
 * Thema (beleglose-woerter.ts) nie. Der rohe Zaehler gilt nur noch, wenn das Gewicht fehlt.
 *
 * Reines Modul: Belege hinein, Urteil heraus. Die Schwellen sind
 * Stellschrauben und stehen bei den anderen in rangfolge-stellschrauben.ts.
 */
import {
  CKG_BELEG_SCHWELLE,
  SINN_BELEG_SCHWELLE,
  SINN_LOKAL_BELEG_SCHWELLE,
  WORT_BELEG_SCHWELLE,
} from './rangfolge-stellschrauben.js';

/** Was von EINEM Treffer zaehlt, wenn gefragt wird: taugt der ueberhaupt? */
export type TrefferBeleg = {
  /** Wie viele getippte Woerter wirklich im Treffer stehen (exakt 1, unscharf 0,5). */
  wortBelege?: number;
  /**
   * Wie viel davon traegt (wort-gewicht.ts): Alltagswoerter 0, mittelhaeufige
   * 0,5, seltene 1, je getipptem Wort. Fehlt das Feld (kleiner Bestand, alter
   * Aufrufer), gilt `wortBelege`. Ist es da, ersetzt es `wortBelege` im Urteil.
   */
  wortGewicht?: number;
  /** Bedeutungsnaehe als Kosinus (0..1), falls der Abgleich gelaufen ist. */
  semScore?: number;
  /**
   * Lokale Bedeutungsnaehe (Kosinus Frage gegen besten Eingang der Lektion
   * aus dem Vektorbestand). Eigene Groesse, eigene Schwelle: sie gilt auch
   * im Tarif Free, wo die Server-Suche (semScore) nicht laeuft.
   */
  lokalNaehe?: number;
  /**
   * Zuversicht der Ursache-Wirkung-Kante (0..1), falls der Treffer ueber den
   * Wissensgraphen kam. Auch das ist ein Beleg: der Durchlauf startet nur an
   * Knoten, deren Name ein getipptes Fragewort enthaelt.
   */
  ckgScore?: number;
};

export type AbstentionUrteil = {
  /** Wahr = die Antwort lautet "nichts Passendes im Bestand". */
  schweigen: boolean;
  /** Der beste erreichte Wortbeleg — gehoert IMMER in die Ausgabe. */
  besteWortBelege: number;
  /** Die beste erreichte Bedeutungsnaehe — ebenfalls immer. */
  besteNaehe: number;
  /** Die beste lokale Naehe (Vektorbestand) — eigene Schwelle, eigene Zahl. */
  besteLokaleNaehe: number;
  /** Wie viele Treffer es ueberhaupt gab, bevor entschieden wurde. */
  geprueft: number;
  /**
   * Wie viele Treffer die Beleg-Schwelle EINZELN passiert haben (eligible_seen,
   * Karte kdnqoilo1fs7). "3 von 12 belegt" sagt dem Leser, wie duenn die
   * Population ist — der Unterschied zwischen "gezeigt" und "belegt".
   */
  belegte: number;
};

export type AbstentionSchwellen = {
  woerter?: number;
  naehe?: number;
  lokal?: number;
  kante?: number;
};

const zahl = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Die Wortzahl, die im Urteil gilt: das Gewicht, sonst der rohe Beleg. */
const wortZahl = (t: TrefferBeleg): number =>
  t.wortGewicht !== undefined ? zahl(t.wortGewicht) : zahl(t.wortBelege);

/**
 * Taugt diese Trefferliste, oder ist "nichts Passendes" die ehrlichere
 * Antwort?
 *
 * Die Schwellen sind Argumente und keine fest eingebauten Werte, damit der
 * Messstand dieselbe Funktion mit anderen Werten abtasten kann, ohne sie
 * nachzubauen (die Fehlerklasse "Messstand und Auslieferstand sind zwei
 * Systeme", 20.08.2026).
 */
/**
 * Hat DIESER Treffer die Beleg-Schwelle passiert?
 *
 * EINE Schwellen-Wahrheit fuer Urteil UND Anzeige: der Ausgabepfad
 * (brain.ts) fragt je Treffer hier nach, statt die Regel zu kopieren —
 * zwei Kopien derselben Schwelle laufen auseinander, und dann zaehlt die
 * Population-Zeile andere Treffer als das Urteil.
 */
export function istBelegt(t: TrefferBeleg, schwellen: AbstentionSchwellen = {}): boolean {
  return (
    wortZahl(t) >= (schwellen.woerter ?? WORT_BELEG_SCHWELLE) ||
    zahl(t.semScore) >= (schwellen.naehe ?? SINN_BELEG_SCHWELLE) ||
    zahl(t.lokalNaehe) >= (schwellen.lokal ?? SINN_LOKAL_BELEG_SCHWELLE) ||
    zahl(t.ckgScore) >= (schwellen.kante ?? CKG_BELEG_SCHWELLE)
  );
}

export function beurteileTreffer(
  treffer: readonly TrefferBeleg[],
  schwellen: AbstentionSchwellen = {},
): AbstentionUrteil {
  let besteWortBelege = 0;
  let besteNaehe = 0;
  let besteLokaleNaehe = 0;
  let belegt = false;
  let belegte = 0;

  for (const t of treffer) {
    const w = wortZahl(t);
    const s = zahl(t.semScore);
    const l = zahl(t.lokalNaehe);
    if (w > besteWortBelege) besteWortBelege = w;
    if (s > besteNaehe) besteNaehe = s;
    if (l > besteLokaleNaehe) besteLokaleNaehe = l;
    // EIN Beleg genuegt — und er genuegt fuer die GANZE Liste.
    if (istBelegt(t, schwellen)) {
      belegt = true;
      belegte++;
    }
  }

  return {
    // Eine leere Liste war schon immer ein Schweigen — sie faellt hier
    // ausdruecklich mit hinein, damit der Aufrufer EINEN Zweig hat.
    schweigen: treffer.length === 0 || !belegt,
    besteWortBelege,
    besteNaehe,
    besteLokaleNaehe,
    geprueft: treffer.length,
    belegte,
  };
}

/**
 * Der Satz, den der Nutzer sieht — mit den ZAHLEN darin.
 *
 * Ein "nichts gefunden" ohne Werte ist ein Urteil ohne Beleg: niemand kann
 * pruefen, ob die Schwelle zu hoch steht oder der Bestand wirklich leer ist.
 * (Dieselbe Regel wie bei den Waechtern: erst den gelesenen Wert melden, dann
 * das Urteil.)
 */
/**
 * Woran Messlaeufe und Tests ein Schweigen erkennen. Steht in beiden Fassungen
 * des Satzes — und ist zugleich die Wendung, an der index.ts (srHit) einen
 * leeren Abruf erkennt.
 *
 * Bis 03.11.2026 war der Satz deutsch ("Nichts Passendes im Bestand"): Jeder
 * Nutzer las als erste cachly-Zeile Deutsch, und srHit (prueft auf "No matches
 * found") hielt ein Schweigen auf einem gefuellten Brain fuer einen Treffer.
 */
export const SCHWEIGEN_MARKE = 'No matches found';

export function abstentionSatz(
  urteil: AbstentionUrteil,
  schwellen: AbstentionSchwellen = {},
): string {
  if (urteil.geprueft === 0) {
    return `🔍 **${SCHWEIGEN_MARKE}** — there is no lesson for this question yet.`;
  }
  const woerterSchwelle = schwellen.woerter ?? WORT_BELEG_SCHWELLE;
  const naeheSchwelle = schwellen.naehe ?? SINN_BELEG_SCHWELLE;
  const lokalSchwelle = schwellen.lokal ?? SINN_LOKAL_BELEG_SCHWELLE;

  return [
    `🔍 **${SCHWEIGEN_MARKE}.**`,
    '',
    // Der benannte Zaehl-Grund zuerst (Karte 4ssv2t1qqlu6): "N betrachtet,
    // keiner belegt" ist ein strukturiertes Signal, kein weiches Nein. Danach
    // die gelesenen Werte, damit das Urteil nachpruefbar bleibt.
    `${urteil.geprueft} candidates checked, none confirmed; the best had word evidence ${urteil.besteWortBelege} (needed: ${woerterSchwelle}; everyday words and words in more than 20% of lessons count 0), ` +
      `highest semantic similarity ${urteil.besteNaehe.toFixed(2)} (needed: ${naeheSchwelle.toFixed(2)}), ` +
      `highest local vector similarity ${urteil.besteLokaleNaehe.toFixed(2)} (needed: ${lokalSchwelle.toFixed(2)}).`,
    'They are deliberately NOT shown: a weak match looks like a strong one, and the difference matters.',
    '',
    '_If the answer should be in the Brain anyway, ask with other words — or use `recall_best_solution(topic="…")` if you know the topic._',
  ].join('\n');
}

/**
 * Ab wann das Alter der belegten Treffer genannt wird.
 *
 * Folgt der Zuversichts-Uhr der Lektionen: nach 5 Tagen ohne Bestaetigung
 * faellt die Zuversicht (0.7), nach 10 weiter (0.5). Juenger als 5 Tage ist
 * "bestaetigt genug" — dann schweigt der Zusatz, statt Rauschen zu erzeugen.
 */
export const ALTER_NENNEN_AB_TAGEN = 5;

/**
 * Karte 4z5vk0zdnm00: das Alter gehoert in die ANZEIGE, nie ins Ranking.
 *
 * "is this still true?" ist neben "belegt" ein eigener Grund — die
 * Population-Zeile kann sagen, wie lange die belegten Treffer unbestaetigt
 * sind. NUR Anzeige: ein Verfall im Ranking hat schon einmal alle
 * Bench-Floors gerissen (cachly-recall-decay-regresses-bench).
 *
 * Gibt einen fertigen Satz zurueck — oder null, wenn es nichts zu sagen
 * gibt (keine Alter bekannt, oder der juengste belegte ist frisch genug).
 */
export function alterssatzFuerBelegte(tage: readonly number[]): string | null {
  const gueltig = tage.filter((t) => Number.isFinite(t) && t >= 0);
  if (gueltig.length === 0) return null;
  const juengster = Math.min(...gueltig);
  const aeltester = Math.max(...gueltig);
  // Der JUENGSTE entscheidet: ein einziger frisch bestaetigter Treffer
  // beantwortet "is this still true?" — dann braucht es keinen Zusatz.
  if (juengster < ALTER_NENNEN_AB_TAGEN) return null;
  if (gueltig.length === 1) return `The backed match has not been confirmed for ${aeltester} days.`;
  if (juengster === aeltester) return `The backed matches have not been confirmed for ${aeltester} days.`;
  return `The backed matches have not been confirmed for ${juengster}–${aeltester} days.`;
}
