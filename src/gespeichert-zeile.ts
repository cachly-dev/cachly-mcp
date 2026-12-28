/**
 * Die eine Zeile nach dem Speichern, wortgleich mit cachly-CLI, GitHub Action, n8n und OpenClaw (gemeinsame Faelle in
 * projekt-faelle.json): "cachly: saved 12 lessons (fix:cart-rounding +11) · project shop-api". '' bei null.
 *
 * Nicht in quittung.ts: Das gehoert zum Hook-Buendel, und das liegt in Kopie in den IDE-Erweiterungen.
 */
import { quittungsThema } from './quittung.js';

export function gespeichertZeile(anzahl: number, thema?: unknown, projekt?: string): string {
  if (anzahl < 1) return '';
  const name = quittungsThema(thema);
  const mehr = anzahl > 1 ? ` +${anzahl - 1}` : '';
  return `cachly: saved ${anzahl} lesson${anzahl === 1 ? '' : 's'}${name ? ` (${name}${mehr})` : ''}${projekt ? ` · project ${projekt}` : ''}`;
}
