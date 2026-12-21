/**
 * Die Quittung im Chat: eine Zeile, die der Mensch sieht, wenn Cachly gerade
 * Wissen aus dem Brain geholt hat.
 *
 *   ✓ Cachly Memory (2026-12-03 · docker:layer-cache +2)
 *
 * ── Warum es sie gibt (21.12.2026) ──────────────────────────────────────────
 *
 * Der Hook legt die Lektionen als `additionalContext` in den Kontext des
 * Modells. Der Mensch sieht davon nichts: Hat Cachly einen Fehler verhindert,
 * merkt es niemand. Die Quittung macht den Treffer sichtbar. Sie steht im
 * Feld `systemMessage` der Hook-Antwort (das zeigt Claude Code dem Menschen)
 * und als erste Zeile der Antwort von `smart_recall`.
 *
 * Regeln:
 *   - Nur bei einem echten Treffer. Keine Lektion, keine Quittung.
 *   - Das Datum ist das echte Datum der Lektion (`verified_at`, sonst `ts`),
 *     als JJJJ-MM-TT: in jeder Sprache gleich lesbar. Ohne lesbares Datum
 *     entfaellt es, es wird keines erfunden.
 *   - Das Thema ist das der besten Lektion. Weitere zaehlt `+N`.
 *   - Das Thema kommt aus dem Brain, und dort schreiben auch andere. Darum
 *     wird es entschaerft (keine Steuer- und Unsichtbar-Zeichen, keine
 *     Etiketten) und auf eine Zeile gekuerzt.
 */

import { entschaerfe } from './einblendung-rahmen.js';

export const QUITTUNG_MARKE = '✓ Cachly Memory';

/** So lang darf das Thema in der Quittung werden. */
export const QUITTUNG_THEMA_MAX = 60;

export interface QuittungsLektion {
  topic?: unknown;
  ts?: unknown;
  verified_at?: unknown;
}

/** JJJJ-MM-TT aus einem ISO-Zeitstempel, oder '' (kein Datum erfinden). */
export function quittungsDatum(wert: unknown): string {
  if (typeof wert !== 'string' || !wert.trim()) return '';
  const ms = Date.parse(wert);
  if (!Number.isFinite(ms)) return '';
  const tag = new Date(ms);
  // Jahre ausserhalb 1970..2999 sind kein Lektionsdatum, sondern ein kaputter Wert.
  const jahr = tag.getUTCFullYear();
  if (jahr < 1970 || jahr > 2999) return '';
  return tag.toISOString().slice(0, 10);
}

/** Das Thema fuer die Anzeige: eine Zeile, entschaerft, hoechstens QUITTUNG_THEMA_MAX Zeichen. */
export function quittungsThema(wert: unknown): string {
  if (typeof wert !== 'string') return '';
  const rein = entschaerfe(wert).replace(/\s+/g, ' ').replace(/[()]/g, '').trim();
  if (!rein) return '';
  return rein.length > QUITTUNG_THEMA_MAX ? `${rein.slice(0, QUITTUNG_THEMA_MAX - 1)}…` : rein;
}

/**
 * Die Quittung fuer die gezeigten Lektionen (beste zuerst) oder '' bei keiner.
 * Eine Lektion ohne brauchbares Thema bekommt keine Quittung: "(2026-12-03 · )" sagte nichts.
 */
export function quittungsZeile(lektionen: ReadonlyArray<QuittungsLektion>): string {
  if (!lektionen.length) return '';
  const beste = lektionen[0];
  const thema = quittungsThema(beste.topic);
  if (!thema) return '';
  const datum = quittungsDatum(beste.verified_at) || quittungsDatum(beste.ts);
  const mehr = lektionen.length > 1 ? ` +${lektionen.length - 1}` : '';
  return `${QUITTUNG_MARKE} (${datum ? `${datum} · ` : ''}${thema}${mehr})`;
}
