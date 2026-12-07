/**
 * Anzeige-Filter fuer `smart_recall` (07.12.2026): verhindert, dass
 * interaktive Ergebnisse ab Platz 4 mit `⚠️ no evidence`-Lueckenfuellern
 * aus fremden Projekten volllaufen, wenn bereits genug belegte Treffer da sind.
 *
 * ── Schutz aller Bench-Floors ───────────────────────────────────────────────
 * 1. Im Kompakt-Modus (`CACHLY_RECALL_COMPACT=1`) bleibt die Liste bitgenau
 *    unveraendert.
 * 2. Die obersten DREI Plaetze (`0..2`) bleiben IMMER in exakter Hausordnung
 *    (Platz 1, Treffer@3 und "Oberste drei identisch" in
 *    `ausgabe-reihenfolge-messen.ts` bleiben zu 100 % unberuehrt — dort tragen
 *    459 von 2.169 richtigen Lektionen "no evidence").
 * 3. Erst ab Platz 4 und nur, wenn mindestens 3 belegte Treffer im Ergebnis
 *    vorhanden sind, werden unbelegte Nachbarn im Schwanz zugunsten der
 *    weiteren belegten Treffer uebersprungen.
 */

export const SCHUTZ_KOPF = 3;
export const MIN_BELEGTE_FUER_SCHWANZFILTER = 3;

export interface AnzeigeAuswahl<T> {
  sichtbar: T[];
  uebersprungenOhneBeleg: number;
}

export function waehleAnzeigeTreffer<T>(
  ergebnisse: readonly T[],
  sichtbarAnzahl: number,
  optionen: {
    kompakt: boolean;
    belegteGesamt: number;
    istBelegt: (eintrag: T) => boolean;
  },
): AnzeigeAuswahl<T> {
  const { kompakt, belegteGesamt, istBelegt } = optionen;
  if (
    kompakt
    || sichtbarAnzahl <= SCHUTZ_KOPF
    || belegteGesamt < MIN_BELEGTE_FUER_SCHWANZFILTER
    || ergebnisse.length <= SCHUTZ_KOPF
  ) {
    return {
      sichtbar: ergebnisse.slice(0, sichtbarAnzahl),
      uebersprungenOhneBeleg: 0,
    };
  }

  const kopf = ergebnisse.slice(0, SCHUTZ_KOPF);
  const schwanz: T[] = [];
  let uebersprungen = 0;

  for (let i = SCHUTZ_KOPF; i < ergebnisse.length && kopf.length + schwanz.length < sichtbarAnzahl; i++) {
    const r = ergebnisse[i];
    if (istBelegt(r)) {
      schwanz.push(r);
    } else {
      uebersprungen++;
    }
  }

  return {
    sichtbar: [...kopf, ...schwanz],
    uebersprungenOhneBeleg: uebersprungen,
  };
}
