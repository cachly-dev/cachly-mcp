// Beschreibungen fuer den Remote-Server (mcp.cachly.dev, HTTP-Modus).
//
// Warum es das gibt (30.11.2026): das Claude-Verzeichnis verlangt Beschreibungen,
// die sagen, WAS ein Werkzeug tut und WANN man es braucht, ohne dem Modell
// Verhalten vorzuschreiben ("Call it FIRST", "MUST", "REQUIRED"). Abgelehnt wird,
// was den Aufruf anderer Werkzeuge stoert. Der lokale Server (stdio) behaelt seine
// Texte aus tools.ts zeichengleich: dort sind die Befehle gemessen und gewollt.
//
// Diese Datei ersetzt NUR die Beschreibung. Parameter und Schema bleiben.

export const REMOTE_BESCHREIBUNGEN: Readonly<Record<string, string>> = {
  smart_recall:
    'Returns the fixes, decisions and pitfalls this team already learned that match a one-line task description, e.g. smart_recall("fix login redirect loop"). ' +
    'Useful at the start of a coding task, ahead of file reads and edits. Finds lessons by meaning, not exact words. ' +
    'instance_id is optional: the server uses the Brain of the signed-in account. Falls back to remember_context keys if no semantic match is found.',

  recall_best_solution:
    'Returns the best known solution for a topic from past lessons: the most recent successful lesson, with a confidence indicator. ' +
    'Useful before a task that may have been done before. ' +
    '⚠️ badge = lesson is >5d old (verify before applying). 🔴 = >10d old (likely stale). ' +
    'Recall does not refresh it: only lesson_verified after a re-check resets the clock. ' +
    'A superseded lesson shows a banner naming its successor; if the successor was deleted, the banner says so and the lesson counts as the best remaining answer. ' +
    'Example: recall_best_solution(topic="deploy:web") returns the working deploy command.',

  session_handoff:
    'Saves a detailed handoff for the next chat window or session. Stores: current progress, TODO list (done + remaining), changed files with descriptions, notes for the next assistant, and any incomplete work. ' +
    'The next session_start includes this handoff, so a new window knows what happened and what remains. ' +
    'Useful when a chat window is about to close with work unfinished, so the next window does not lose context.',

  session_end:
    'Saves a session summary when work finishes. Records what was accomplished, files changed, and lesson count. ' +
    'The next session_start shows this summary as "Last session". Useful when a work session ends. ' +
    'Ambient Learning is a feature of the local package only: it reads the git log of a local workspace, which the remote server cannot access, so workspace_path is ignored here.',

  recall_context:
    'Retrieves previously saved context from the cache. Returns the saved content or null if not found. ' +
    'Useful at the start of a task to check whether relevant context is already cached, before expensive operations like reading many files. ' +
    'Supports glob patterns: "file:*" matches all file summaries, "arch*" matches architecture-related keys.',

  learn_from_attempts:
    'Stores a lesson after a non-trivial task (deploy, debug, fix, decision); future sessions recall it. ' +
    'instance_id is optional: the server uses the Brain of the signed-in account. If the topic already exists, the write is an UPDATE and needs `grund` (one line: why the previous version was wrong); without it the update is rejected. ' +
    'A conflicting outcome triggers a contradiction warning. ' +
    'Example: learn_from_attempts(topic="deploy:api", outcome="success", what_worked="RUN MIGRATIONS BEFORE ROLLING PODS", severity="critical")',

  roadmap_add:
    'Adds a new item to the persistent project roadmap stored in the Brain. Items survive across sessions and editors, so the roadmap stays up to date. ' +
    'Fits features, bugs, refactors, or any planned work. roadmap_list shows all open items; roadmap_next returns the next actionable item.',

  roadmap_next:
    'Returns the single most important next actionable roadmap item: the highest-priority in-progress item first, then planned items, sorted by priority. ' +
    'Useful at session start to see what to work on next.',

  brain_predict:
    'READ-ONLY: no side effects, no writes, no external network calls. Predictive Pre-fetch Engine (PPE): given the current context, reads the causal knowledge graph (CKG) in your Brain to predict likely failures and return the highest-confidence fixes. ' +
    '"Pre-load" means results are returned inline; nothing is cached or persisted. Needs a valid instance_id (your Brain). No rate limits. ' +
    'Useful at session start when working on a specific feature or debugging area. ' +
    'With scope="org" it widens the prediction across the whole organisation and surfaces cross-team risks ("failed 3× across 2 other teams") from the Org Knowledge Graph, so an incident in one team becomes a vaccine for yours.',
};

/** Ersetzt die Beschreibung, wo es eine Remote-Fassung gibt; alles andere bleibt. */
export function mitRemoteBeschreibungen<T extends { name: string; description?: string }>(katalog: readonly T[]): T[] {
  return katalog.map((w) => {
    const text = REMOTE_BESCHREIBUNGEN[w.name];
    return text ? { ...w, description: text } : w;
  });
}

/** Server-`instructions` im HTTP-Modus: beschreibt, was cachly ist und welches Werkzeug welchen Bedarf deckt. */
export const REMOTE_ANWEISUNGEN = `cachly is a persistent, cross-session memory (a "Brain") for a codebase or team: it stores fixes, decisions and pitfalls from earlier sessions and finds them again by meaning.

Which tool answers which need:
- smart_recall: lessons that match a one-line task description. Useful at the start of a task.
- causal_trace: the known cause chain and fix for an exact error or symptom.
- brain_predict: likely failures and fixes before a risky operation (deploy, migration, dependency bump).
- learn_from_attempts: stores a lesson after a fix, decision or discovery; the decisive fact (number, command, cause) goes first.
- session_start and session_end: a briefing at the start of a session and a summary at the end.

instance_id can be omitted: the server uses the Brain that belongs to the signed-in account.`;
