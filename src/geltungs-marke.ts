/**
 * smart_recall: welche der gezeigten Treffer nur Worte mit der Frage teilen, aber zu etwas anderem gehoeren.
 *
 * ── Warum (27.12.2026) ──────────────────────────────────────────────────────
 *
 * In einem Brain mit vielen aehnlichen Regeln zeigte smart_recall die richtige, und sieben andere standen
 * gleichberechtigt daneben (bench/agenten-checker/BEFUND-lauf-5.md). Weglassen waere falsch: welche gilt, weiss der
 * Leser oft besser. Also bleiben Auswahl, Reihenfolge und Text, wie sie sind; die anderen heissen "other scope".
 *
 * ── Regel ───────────────────────────────────────────────────────────────────
 *
 * Nur wenn ein gezeigter Treffer die Frage im Namen traegt (dann gibt es einen zustaendigen), und nie der erste. Ein
 * Treffer gehoert woanders hin, wenn alles gegen ihn spricht: kein Frage-Wort im Namen, Wortwert und Bedeutung klar
 * unter dem besten. Ohne Bedeutungssuche entscheiden die Worte allein, mit einer strengeren Schwelle.
 *
 * Eingestellt auf 19 gestanzten Aufgaben und den 50 ungeraden der 100 echten Fragen, richtige / andere beschriftet:
 *
 *   nur Wortwert < 0,6                                     0/19  120/129    7/43  147/368   nimmt der richtigen das Gewicht
 *   Wortwert < 0,6 und Naehe < 0,9                         0/19  120/129    1/43   95/368
 *   dazu kein Frage-Wort im Namen (diese Regel)            0/19   83/129    0/43   74/368
 *   dieselbe ohne Bedeutungssuche, Wortwert < 0,4                            1/32   94/304
 */
import { heuhaufenText } from './cjk-woerter.js';
import { torWoerter, zaehleBelege } from './einblendung-kern.js';
import { REGEL_ANFANG } from './stehende-regeln.js';

const WORT_MIT_SINN = 0.6;
const WORT_OHNE_SINN = 0.4;
const NAEHE = 0.9;

export interface MarkenTreffer { topic: string; wort?: number; naehe?: number }

/** Die Plaetze der Treffer, die "other scope" heissen. */
export function andererBereich(frage: string, treffer: readonly MarkenTreffer[]): Set<number> {
  const worte = torWoerter(frage);
  const imNamen = treffer.map((t) => zaehleBelege(worte, heuhaufenText(t.topic.replace(REGEL_ANFANG, ''))) > 0);
  if (!imNamen.includes(true)) return new Set();
  const besterWert = Math.max(0, ...treffer.map((t) => t.wort ?? 0));
  const naechste = Math.max(0, ...treffer.map((t) => t.naehe ?? 0));
  const schwach = (t: MarkenTreffer): boolean => (naechste > 0
    ? (t.wort ?? 0) < WORT_MIT_SINN * besterWert && (t.naehe ?? 0) < NAEHE * naechste
    : (t.wort ?? 0) < WORT_OHNE_SINN * besterWert);
  return new Set(treffer.flatMap((t, i) => (i > 0 && !imNamen[i] && schwach(t) ? [i] : [])));
}
