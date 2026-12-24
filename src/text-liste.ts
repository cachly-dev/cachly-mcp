/**
 * Eine gespeicherte Liste (tags, file_paths, commands ...) lesen, wie sie auch im Brain steht.
 *
 * Bis 0.14.78 nahm learn_from_attempts `tags: "ops"` oder `[null, 1]` an und
 * speicherte es so. Seitdem warf jeder Leser mit `.some` oder `.map`:
 * session_start scheiterte wegen EINER Lektion bei jedem im Team. Der Schreibweg
 * ist zu (bringeInForm), die alten Eintraege bleiben aber liegen.
 */
export function textListe(wert: unknown): string[] {
  if (typeof wert === 'string') return wert.trim() ? [wert] : [];
  return Array.isArray(wert) ? wert.filter((x): x is string => typeof x === 'string') : [];
}
