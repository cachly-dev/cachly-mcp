/**
 * "Vermutlich widerlegt" sichtbar machen (Karte rm_mx5qp38e_g61x, Teil 2).
 *
 * Anlass 02.12.2026: Das npm-Token war erneuert, die Veroeffentlichung lief
 * wieder gruen. Die Fehler-Lektion "Token ungueltig" stand trotzdem sechs
 * Tage im Brain und wurde weitergegeben.
 *
 * Der Server setzt das Feld `vermutlich_widerlegt`, wenn ein gruener Lauf
 * desselben CI-Jobs NACH der Fehler-Lektion kommt (POST /ci-outcome). Ein
 * erneuter roter Lauf nimmt es wieder weg. Hier wird daraus eine Zeile ueber
 * dem Text. Die Lektion bleibt lesbar und im Ranking unveraendert.
 */

export interface WiderlegtMarke { am?: unknown; quelle?: unknown }

/** Eine Zeile, oder '' wenn keine (lesbare) Marke da ist. */
export function widerlegtZeile(roh: unknown): string {
  if (!roh || typeof roh !== 'object') return '';
  const m = roh as WiderlegtMarke;
  const t = Date.parse(String(m.am ?? ''));
  if (Number.isNaN(t)) return '';
  const tag = new Date(t).toISOString().slice(0, 10);
  const quelle = String(m.quelle ?? '').trim();
  const wo = quelle && quelle !== 'unknown' ? ` (${quelle})` : '';
  return `🟡 **PROBABLY REFUTED** — the same CI job ran green on ${tag}${wo}, after this failure was recorded. Check before acting on it; once fixed, store the fix with learn_from_attempts.`;
}
