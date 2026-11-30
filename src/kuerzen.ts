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
  return `${kopf.replace(/[\s,;:.\-–—]+$/, '')}…`;
}
