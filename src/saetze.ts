// Saetze aus Fliesstext, ohne Adressen, Dateinamen und Zahlen zu zerteilen.
//
// ── Der Anlass (05.12.2026, Uebergabe-Experiment "Freitag gelernt, Montag gewusst") ──
//
// session_end lernte aus der Zusammenfassung Satz fuer Satz und teilte sie mit
// split(/[.!\n]+/) an JEDEM Punkt. Aus
//
//   "Added embedder (node-4, 10.66.0.7:9100) and embed(texts); smoke 5/5"
//
// wurde die Lektion "Added embedder (node-4, 10" — genau die Adresse, um die
// es ging, fehlte. Gezaehlt in den Pilot-Daten
// (bench/engineering-memory-bench/handoff/results/pilot/runs): 9 von 39
// automatisch gelernten Lektionen endeten mitten in einer IP-Adresse oder
// einem Dateinamen (transcribe.js, purge-old-invoices.js, dev-db.json).
//
// ── Die Regel ───────────────────────────────────────────────────────────────
//
// Ein Satz endet an einem Zeilenumbruch oder an . ! ? GEFOLGT VON LEERRAUM
// bzw. dem Textende. Ein Punkt mitten in einem Wort (10.66.0.7, brain.ts,
// 0.14.9, 4.8) trennt nichts. Gaengige Abkuerzungen (e.g., z.B., vs., Nr.)
// trennen auch dann nicht, wenn Leerraum folgt.

/**
 * Abkuerzungen, nach denen ". " keinen Satz beendet. Vergleich ohne Gross/Klein.
 * Bewusst NICHT dabei: "ms" (Millisekunden: "in 299 ms. Danach"), "no", "mr", "dr":
 * in technischen Zusammenfassungen enden damit eher Saetze, als dass sie weitergehen.
 * Zwei Saetze faelschlich zusammen sind harmlos; ein Satz mitten im Wort getrennt nicht.
 */
const ABKUERZUNGEN = new Set([
  'e.g', 'i.e', 'etc', 'vs', 'cf', 'approx', 'incl', 'nr',
  'z.b', 'd.h', 'u.a', 'bzw', 'ca', 'ggf', 'inkl', 'usw', 'vgl', 'evtl', 'sog',
]);

/** Das letzte "Wort" vor dem Satzzeichen, mit inneren Punkten (z.B. "z.B" aus "das z.B."). */
const LETZTES_WORT = /(?:^|[\s(["'„“])([\p{L}][\p{L}.]*)$/u;

/**
 * Teilt Text in Saetze. Satzzeichen am Satzende bleiben weg, innere Punkte
 * bleiben stehen. Leere Stuecke fallen heraus.
 */
export function inSaetze(text: string): string[] {
  const saetze: string[] = [];
  for (const zeile of text.split(/\r?\n+/)) {
    let anfang = 0;
    // Nur am Anfang einer Zeichenkette: "!!!!...x" wurde sonst von jedem Zeichen aus neu geprueft.
    const grenze = /(?<![.!?])[.!?]+(?=\s|$)/g;
    let m: RegExpExecArray | null;
    while ((m = grenze.exec(zeile)) !== null) {
      const ende = m.index + m[0].length;
      const davor = zeile.slice(anfang, m.index);
      // Der Schluss genuegt: eine Abkuerzung hat hoechstens sechs Zeichen (Audit 12/2026).
      const wort = LETZTES_WORT.exec(davor.slice(-20))?.[1]?.toLowerCase();
      // "z.B." / "e.g." / "Nr." mitten im Satz: kein Satzende.
      if (m[0] === '.' && wort && ABKUERZUNGEN.has(wort) && ende < zeile.length) continue;
      saetze.push(davor);
      anfang = ende;
    }
    saetze.push(zeile.slice(anfang));
  }
  return saetze.map((s) => s.trim()).filter((s) => s.length > 0);
}
