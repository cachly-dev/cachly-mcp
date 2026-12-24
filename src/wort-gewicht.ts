/**
 * Wie viel Beleg ein getipptes Wort wirklich liefert (Luecke aus
 * `zurueckhaltung-messen.ts`, Stand 16.12.2026).
 *
 * ── Die Luecke ───────────────────────────────────────────────────────────────
 *
 * Die Zurueckhaltung (abstention.ts) schwieg bei 0 von 10 Fragen, die nicht im
 * Bestand stehen. Der Grund war nicht die Schwelle, sondern das Zaehlen:
 *
 *   - `wortBelege` zaehlt jedes getroffene Wort mit 1. "im", "zu", "welche",
 *     "braucht" stehen in 4 bis 50 Prozent aller Lektionen und gelten damit
 *     genauso viel wie "xyzzy".
 *   - Ein Wort und sein Stamm zaehlen doppelt ("echten" plus "echt" = 2).
 *   - Jeder unscharfe Treffer bringt 0,5, auch wenn er auf ein zufaellig aehnliches
 *     Einzelwort fiel ("tulpen" auf "typen", "saiten" auf "seien").
 *
 * Eine Frage ueber Wellensittich-Futter erreichte so 5 Belege, ohne dass ein
 * einziges Wort aus ihrem Thema im Bestand steht.
 *
 * ── Die Regel ────────────────────────────────────────────────────────────────
 *
 * Gezaehlt wird je GETIPPTEM Wort (nicht je Token), und zwar nach Haeufigkeit
 * des genau getroffenen Worts im Bestand:
 *
 *   selten      (in hoechstens MITTEL_ANTEIL der Lektionen)    -> 1
 *   mittel      (darueber, bis ALLTAG_ANTEIL)                  -> 0,5
 *   alltaeglich (in mehr als ALLTAG_ANTEIL der Lektionen)      -> 0
 *
 * Ein unscharfer Treffer (Tippfehler, Wortteil) bringt nichts. Die Schwelle
 * (WORT_BELEG_SCHWELLE = 1) bleibt, wie sie ist: ein seltenes Wort genuegt, zwei
 * mittelhaeufige ebenfalls, ein einzelnes mittelhaeufiges nicht.
 *
 * Wer ein Wort mit Tippfehler schreibt, verliert dadurch den Wortbeleg, nicht
 * den Treffer: Bedeutungsnaehe (semScore, lokalNaehe) und Kante (ckgScore)
 * belegen weiter, und die uebrigen Woerter der Frage zaehlen wie vorher.
 * Gemessen: 100 echte Fragen mit je einem Tippfehler im laengsten Wort, 1 davon
 * stumm (vorher 0). Der Preis steht in rangfolge-stellschrauben.ts.
 *
 * ── Das Tor fuer kleine Bestaende ────────────────────────────────────────────
 *
 * Die Anteile sind an 499 Lektionen gemessen. In einem Brain mit 5 Lektionen
 * ist jedes Wort in 20 Prozent oder mehr: dort hiesse "selten" nie, und jede
 * Frage schwiege. Darum gelten beide Anteile nur zusammen mit einer
 * Mindestzahl an Lektionen (`*_MIN_LEKTIONEN`), und unter
 * GEWICHT_MIN_BESTAND Eintraegen gilt keine Haeufigkeit.
 *
 * Seit 23.12.2026 zaehlt auch dort nicht mehr der rohe Zaehler, sondern
 * `wortGewichtKlein`: je getipptem Wort einmal, ohne Woerter, die nichts ueber
 * das Thema sagen (beleglose-woerter.ts). Vorher schwieg ein kleines Brain bei 25
 * von 480 Fremdfragen; ein Wort und sein Stamm, beide nur unscharf getroffen,
 * reichten als Beleg. Zahlen: `npm run bench:qualitaet`.
 *
 * Reines Modul: Haeufigkeiten hinein, Gewicht heraus.
 */
import {
  ALLTAG_ANTEIL,
  ALLTAG_MIN_LEKTIONEN,
  GEWICHT_MIN_BESTAND,
  MITTEL_ANTEIL,
  MITTEL_MIN_LEKTIONEN,
} from './rangfolge-stellschrauben.js';

/** Das Gewicht, das ein mittelhaeufiges Wort traegt. */
export const HALBES_GEWICHT = 0.5;

export type WortGewichtSchwellen = {
  alltagAnteil: number;
  alltagMin: number;
  mittelAnteil: number;
  mittelMin: number;
  /** Unterhalb dieser Bestandsgroesse wird nicht gewichtet. */
  mindestBestand: number;
};

export const STANDARD_SCHWELLEN: WortGewichtSchwellen = {
  alltagAnteil: ALLTAG_ANTEIL,
  alltagMin: ALLTAG_MIN_LEKTIONEN,
  mittelAnteil: MITTEL_ANTEIL,
  mittelMin: MITTEL_MIN_LEKTIONEN,
  mindestBestand: GEWICHT_MIN_BESTAND,
};

/** Wie haeufig ein Wort ist: in wie vielen von `bestand` Lektionen es steht. */
export function wortArt(
  df: number,
  bestand: number,
  s: WortGewichtSchwellen = STANDARD_SCHWELLEN,
): 'selten' | 'mittel' | 'alltag' {
  if (df >= s.alltagMin && df / bestand > s.alltagAnteil) return 'alltag';
  if (df >= s.mittelMin && df / bestand > s.mittelAnteil) return 'mittel';
  return 'selten';
}

/**
 * Das Gewicht eines Treffers: Summe ueber die getippten Woerter.
 *
 * `exaktDf` hat je getipptem Wort einen Eintrag: in wie vielen Lektionen das
 * genau getroffene Wort steht (bei mehreren Token desselben Worts: das
 * seltenste), oder null, wenn das Wort nicht genau im Treffer steht.
 *
 * `undefined`, wenn der Bestand zu klein ist: der Aufrufer faellt dann auf
 * `wortBelege` zurueck (siehe Tor oben).
 */
export function wortGewichtBerechnen(
  exaktDf: readonly (number | null)[],
  bestand: number,
  s: WortGewichtSchwellen = STANDARD_SCHWELLEN,
): number | undefined {
  if (bestand < s.mindestBestand) return undefined;
  let summe = 0;
  for (const df of exaktDf) {
    if (df === null) continue;
    const art = wortArt(df, bestand, s);
    summe += art === 'selten' ? 1 : art === 'mittel' ? HALBES_GEWICHT : 0;
  }
  return summe;
}

function einBuchstabeDaneben(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1 || a === b) return a === b;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  let ea = a.length, eb = b.length;
  while (ea > i && eb > i && a[ea - 1] === b[eb - 1]) { ea--; eb--; }
  if (ea - i <= 1 && eb - i <= 1) return true;
  // Zwei vertauschte Nachbarn ("tiemout") sind der haeufigste Tippfehler ueberhaupt.
  return ea - i === 2 && eb - i === 2 && a[i] === b[i + 1] && a[i + 1] === b[i];
}

/**
 * Wie viel ein unscharfer Treffer in einem kleinen Bestand belegt:
 *
 *   1    das getippte Wort steht GANZ im Text, nur mit Anhang ("tunnel" in
 *        "tunnelkonfiguration"), oder ein langes Wort mit einem Tippfehler
 *   0,5  nur ein Stueck des getippten Worts steht da ("zertifikatsfehler" auf
 *        "zertifikat")
 *   0    der Rest. Zwei Aenderungen an einem Wort mit fuenf Buchstaben machen aus
 *        "kater" jedes zweite Wort; gemessen belegte das in zwoelf von zwoelf
 *        kleinen Brains eine Frage nach Hundefutter.
 */
export function unscharfWert(getippt: string, imText: string): number {
  const n = getippt.length;
  if (n >= 5 && imText.startsWith(getippt)) return 1;
  if (n >= 7 && imText.includes(getippt)) return 1;
  if (n >= 6 && einBuchstabeDaneben(getippt, imText)) return 1;
  if (imText.length >= 6 && getippt.includes(imText)) return HALBES_GEWICHT;
  return 0;
}

/**
 * Das Gewicht unter GEWICHT_MIN_BESTAND: je getipptem Wort (Gruppe seiner Token)
 * 1 bei genauem Treffer, sonst was `unscharfWert` sagt.
 */
export function wortGewichtKlein(
  gruppen: readonly (readonly string[])[],
  exakt: ReadonlySet<string>,
  unscharfAuf: ReadonlyMap<string, string>,
): number {
  let summe = 0;
  for (const gr of gruppen) {
    let wert = 0;
    for (const t of gr) {
      const auf = unscharfAuf.get(t);
      wert = Math.max(wert, exakt.has(t) ? 1 : auf !== undefined ? unscharfWert(t, auf) : 0);
    }
    summe += wert;
  }
  return summe;
}
