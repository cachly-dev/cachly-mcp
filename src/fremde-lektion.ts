/**
 * Was eine Lektion von Fremden (Share, Paket aus den Commons) mitbringen darf.
 *
 * Bis 24.12.2026 uebernahm brain_import jedes Feld. Eine Share konnte so ein Pruefsiegel
 * ("reviewed by anna"), Zaehler fuer die Sortierung oder mit dem Thema `inbox:claude:...`
 * eine Nachricht mit frei gewaehltem Absender mitbringen (Audit 12/2026, Teil 4).
 */

/** Inhalt. Alles andere (Siegel, Zaehler, Urheber, Zustand) vergibt nur das eigene Brain. */
const INHALT = [
  'topic', 'outcome', 'what_worked', 'what_failed', 'ctx', 'context', 'description', 'severity', 'tags', 'service',
  'commands', 'file_paths', 'depends_on', 'search_questions', 'confidence', 'ts', 'version',
] as const;

export function nurInhalt<L extends object>(lektion: L): L {
  return Object.fromEntries(INHALT.filter((f) => Object.hasOwn(lektion, f)).map((f) => [f, (lektion as Record<string, unknown>)[f]])) as L;
}

/** Themen, die im Brain keine Lektion sind: unter `inbox:` liegt das Postfach. */
export function reserviertesThema(topic: unknown): boolean {
  return /^\s*inbox\s*:/i.test(String(topic ?? ''));
}
