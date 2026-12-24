// Die Antworttexte der Regel "ein anderer Schreiber ersetzt nie" (bestaetigung.ts).
//
// EINE Stelle fuer beide Wege: learn_from_attempts (handlers/brain.ts, schreibt
// selbst in den Speicher) und lerneUeberApi (rolle.ts, der Weg der Team-Mitglieder
// ueber POST /instances/:id/learn). Ein Modell soll auf beiden Wegen denselben
// Satz lesen und dieselben Auswege kennen.

/** Ein anderer Schreiber meldet ein anderes Ergebnis: abgewiesen, nichts geschrieben. */
export function ergebniswechselText(topic: string, gespeichert: string, outcome: string, wer: string): string {
  return [
    `✋ **Outcome change rejected:** \`${topic}\` is stored as \`${gespeichert}\` by ${wer}. You report \`${outcome}\`. Another writer does not change a lesson's outcome. Nothing was written.`,
    ``,
    `- You checked it and it holds: lesson_verified(topic="${topic}", haelt=true, geprueft_mit="<the command you ran>").`,
    `- It no longer holds: lesson_verified(topic="${topic}", haelt=false, befund="<what you saw instead>").`,
    `- To add what you found: store again with outcome="${gespeichert}". It is kept as an addendum under the lesson, with your name.`,
    `- To replace it: store a NEW topic with ersetzt="${topic}".`,
  ].join('\n');
}

/** Gleiches Ergebnis, neue Tatsache: als Nachtrag unter die Lektion gelegt. `tag` ist JJJJ-MM-TT. */
export function nachtragText(topic: string, wer: string, neu: readonly string[], tag: string): string {
  return [
    `➕ **Added as an addendum, not replaced:** \`${topic}\` is kept as ${wer} wrote it. Your version is stored under it, with your name. New in it: ${neu.slice(0, 8).join(', ')}.`,
    `Counted as a confirmation too: text, outcome and author stay; verified_at is now ${tag}.`,
    ``,
    `To replace the lesson instead, store a NEW topic with ersetzt="${topic}".`,
  ].join('\n');
}

/** Gleiches Ergebnis, keine neue Tatsache: nur bestaetigt. `tag` ist JJJJ-MM-TT. */
export function bestaetigungText(topic: string, wer: string, tag: string): string {
  return [
    `✅ **Confirmed, not replaced:** \`${topic}\` already holds this lesson (${wer}), and your version adds no new fact (number, file, command or error message).`,
    `Counted as a confirmation: text, outcome and author stay; verified_at is now ${tag}.`,
    ``,
    `To add something, store it again with what is new: the number, file, command or error message the stored version lacks. It is kept as an addendum under the lesson.`,
  ].join('\n');
}

/** Dieselbe Aussage gab es schon unter anderem Namen (zusammenfuehren.ts). `tag` ist JJJJ-MM-TT. */
export function zusammengefuehrtText(topic: string, vorhanden: string, tag: string): string {
  return [
    `🔗 **Merged, not stored twice:** \`${vorhanden}\` already says exactly this. Files and tags were added there; verified_at is now ${tag}.`,
    `\`recall_best_solution(topic="${topic}")\` finds it under your name too.`,
    ``,
    `If yours is a separate matter, store it again and say in the text what is different (environment, service, version).`,
  ].join('\n');
}
