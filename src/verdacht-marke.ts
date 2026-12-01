/**
 * Die Marke, die der Tuersteher beim Speichern an eine verdaechtige Lektion haengt.
 *
 * Eigene, winzige Datei, damit der abhaengigkeitsfreie Hook (tools/ambient-recall,
 * hooks/cachly-ambient-einblendung.mjs) die Marke lesen kann, ohne die Regeln des
 * Tuerstehers (tuersteher.ts) mitzubuendeln. Die Regeln brauchen nur Schreiber
 * und ausdrueckliche Abrufe; der Hook braucht nur die Frage "markiert oder nicht".
 *
 * Gegenstueck in Go: tuersteher.VerdachtTag (api/internal/tuersteher).
 */

export const VERDACHT_TAG = 'tuersteher:verdacht';

/**
 * Traegt die Lektion die Marke aus einem frueheren Speichern?
 *
 * Eine markierte Lektion erreicht NIE ein Modell (Beschluss 01.12.2026): nicht von selbst
 * eingeblendet (Hook, Briefing), nicht weitergegeben und auch nicht auf ausdruecklichen Abruf.
 * Dort steht an ihrer Stelle eine Zeile (schreibtor.ts: zurueckgehaltenZeile). Geloescht wird
 * sie nicht; das Dashboard zeigt sie weiter.
 */
export function istMarkiert(lektion: { tags?: unknown } | null | undefined): boolean {
  return Array.isArray(lektion?.tags) && (lektion.tags as unknown[]).includes(VERDACHT_TAG);
}
