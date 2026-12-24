/**
 * Ersetzt halbe Zeichen durch U+FFFD. `slice` zaehlt UTF-16-Einheiten und trennt
 * Emojis mitten durch. JSON.stringify schreibt die Haelfte als `\ud83e`, und die
 * Claude-API lehnt eine Anfrage damit ab (400, "no low surrogate in string"): die
 * Antwort steht im Verlauf, also scheitert ab da JEDE weitere Anfrage der Sitzung.
 * (String.prototype.toWellFormed fehlt in der Bibliothek unseres TypeScript-Ziels.)
 */
export function wohlgeformt(text: string): string {
  return text.replace(HALBES_ZEICHEN, '\uFFFD');
}

/** Wie wohlgeformt, aber ohne Ersatzzeichen: fuer das Ende eines gekuerzten Texts. */
function ohneHalbeZeichen(text: string): string {
  return text.replace(HALBES_ZEICHEN, '');
}

const HALBES_ZEICHEN = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/**
 * Text auf eine Hoechstlaenge kuerzen, ohne mitten im Wort abzuschneiden.
 * Passt der Text, bleibt er unveraendert. Sonst wird an der letzten
 * Wortgrenze innerhalb der Grenze geschnitten und "…" angehaengt (Gesamtlaenge
 * <= max). Ist das erste Wort laenger als die Grenze, wird hart geschnitten.
 */
export function kuerzeAnWortgrenze(text: string, max: number): string {
  if (text.length <= max) return text;
  let kopf = text.slice(0, Math.max(1, max - 1));
  // Endet das Fenster mitten im Wort, das letzte angebrochene Wort weglassen.
  if (!/\s/.test(text.charAt(kopf.length))) {
    const grenze = kopf.search(/\s\S*$/);
    if (grenze > 0) kopf = kopf.slice(0, grenze);
  }
  return `${ohneHalbeZeichen(kopf).replace(/[\s,;:.\-–—]+$/, '')}…`;
}
