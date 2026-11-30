/**
 * Werkzeug-Hinweise (MCP tool annotations) fuer den sichtbaren Katalog.
 *
 * Wozu (Quellen, gelesen 30.11.2026):
 *   - Anthropic, Konnektor-Verzeichnis (claude.com/docs/connectors/building/
 *     submission): "Every tool has a `title` and a `readOnlyHint` or
 *     `destructiveHint` annotation: the portal flags tools that are missing them".
 *   - OpenAI, Developer Mode: "Tools without this hint are treated as write
 *     actions" — und Schreibaktionen brauchen dort jedes Mal eine Bestaetigung.
 *     Ohne Hinweis musste ein ChatGPT-Nutzer also auch jedes smart_recall bestaetigen.
 *
 * Die Regel fuer die Einteilung (Vorgaben der Spezifikation: readOnlyHint
 * false, destructiveHint true, openWorldHint true):
 *   - readOnlyHint true: aendert keine gespeicherten Daten. Zaehler fuer die
 *     Nutzung (Abrufe) zaehlen nicht als Aenderung.
 *   - destructiveHint false: fuegt nur hinzu, oder aendert und behaelt die alte
 *     Fassung. Lektionen: jede Fassung landet per merkeVorfassung im Verlauf
 *     (vorfassungen.ts, 90 Tage, 100 je Thema); brain_from_git schreibt nur
 *     Themen, die es noch nicht gibt. Uebergabe: Verlauf in
 *     cachly:session:handoff:history.
 *   - destructiveHint true: ueberschreibt oder loescht ohne alte Fassung.
 *   - openWorldHint false: das Werkzeug arbeitet nur im eigenen Brain, Cache
 *     oder Projekt. Nur der Verteiler bleibt offen: hinter ihm stehen auch
 *     Werkzeuge mit fremden Diensten.
 *
 * Wer ein Werkzeug in KERNWERKZEUGE aufnimmt, muss es hier eintragen; der
 * Test werkzeug-hinweise.test.ts schlaegt sonst an. Jedes Byte steht in JEDER
 * Anfrage: darum keine idempotentHint-Angaben und kein doppelter Titel.
 */
import { VERTEILER } from './werkzeug-auswahl.js';

export interface WerkzeugHinweise {
  title: string;
  readOnlyHint: boolean;
  destructiveHint?: boolean;
  openWorldHint: boolean;
}

const lesen = (title: string): WerkzeugHinweise => ({ title, readOnlyHint: true, openWorldHint: false });
const hinzufuegen = (title: string): WerkzeugHinweise => ({ title, readOnlyHint: false, destructiveHint: false, openWorldHint: false });
const ueberschreiben = (title: string): WerkzeugHinweise => ({ title, readOnlyHint: false, destructiveHint: true, openWorldHint: false });

export const HINWEISE: Readonly<Record<string, WerkzeugHinweise>> = {
  // ── nur lesen ──
  smart_recall: lesen('Recall lessons'),
  recall_best_solution: lesen('Best known solution'),
  recall_context: lesen('Read saved context'),
  list_remembered: lesen('List saved context'),
  causal_trace: lesen('Trace root cause'),
  brain_predict: lesen('Predict failures'),
  semantic_search: lesen('Search by meaning'),
  brain_search: lesen('Search the brain'),
  brain_doctor: lesen('Brain health check'),
  team_recall: lesen('Recall team lessons'),
  cache_get: lesen('Read cache key'),
  roadmap_list: lesen('List roadmap'),
  roadmap_next: lesen('Next roadmap item'),

  // ── fuegt hinzu, alte Fassungen bleiben ──
  session_start: hinzufuegen('Start session'),
  session_end: hinzufuegen('End session'),
  session_handoff: hinzufuegen('Hand off session'),
  learn_from_attempts: hinzufuegen('Save a lesson'),
  team_learn: hinzufuegen('Save team lesson'),
  brain_from_git: hinzufuegen('Import from git'),
  index_project: hinzufuegen('Index project files'),
  roadmap_add: hinzufuegen('Add roadmap item'),

  // ── ueberschreibt oder loescht ──
  remember_context: ueberschreiben('Save context'),
  forget_context: ueberschreiben('Delete context'),
  cache_set: ueberschreiben('Write cache key'),
  roadmap_update: ueberschreiben('Update roadmap item'),
  autopilot: ueberschreiben('Write AI instructions file'),

  // ── der Verteiler: erreicht auch loeschende Werkzeuge und fremde Dienste ──
  [VERTEILER]: { title: 'Run a cachly tool', readOnlyHint: false, destructiveHint: true, openWorldHint: true },
};

/**
 * Haengt die Hinweise an die Werkzeuge des Katalogs. Ein Werkzeug ohne Eintrag
 * bleibt, wie es ist (dann gelten die vorsichtigen Vorgaben der Spezifikation).
 * Die Eingabe wird nicht veraendert.
 */
export function mitHinweisen<T extends { name: string }>(katalog: readonly T[]): (T & { annotations?: WerkzeugHinweise })[] {
  return katalog.map((w) => (HINWEISE[w.name] ? { ...w, annotations: HINWEISE[w.name] } : w));
}
