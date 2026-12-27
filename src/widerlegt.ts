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
 * dem Text. Wer das Thema beim Namen oeffnet, liest die Lektion weiter.
 *
 * Seit 27.12.2026 steht sie aber in keiner Trefferliste mehr: nicht in smart_recall
 * (recall-vorrang.ts), nicht in der Einblendung und nicht im Briefing
 * (einblendung-zulassung.ts). Ob die Marke noch gilt, sagt istWiderlegt dort.
 */

export interface WiderlegtMarke { am?: unknown; quelle?: unknown }

const RAT = 'Check before acting on it; once fixed, store the fix with learn_from_attempts.';

/** Eine Zeile, oder '' wenn keine (lesbare) Marke da ist. `rat`: was der Leser jetzt tun soll. */
export function widerlegtZeile(roh: unknown, rat = RAT): string {
  if (!roh || typeof roh !== 'object') return '';
  const m = roh as WiderlegtMarke;
  const t = Date.parse(String(m.am ?? ''));
  if (Number.isNaN(t)) return '';
  const tag = new Date(t).toISOString().slice(0, 10);
  const quelle = String(m.quelle ?? '').trim();
  const wo = quelle && quelle !== 'unknown' ? ` (${quelle})` : '';
  return `🟡 **PROBABLY REFUTED** — the same CI job ran green on ${tag}${wo}, after this failure was recorded. ${rat}`;
}
