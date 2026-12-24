// Welche Felder ein Update des GLEICHEN Schreibers ueberleben.
//
// Bis 0.14.16 baute learn_from_attempts die Lektion bei jedem Update neu und verlor dabei
// pruefspur, ersetzt, ersetzt_durch, ersetzt_am, ersetzt_grund. Der API-Weg (Go,
// api/internal/handler/lesson_ueberlagern.go) verlor sie ebenso und ist seither auf
// "Anfrage auf die Vorfassung legen" umgestellt. Damit beide Wege nicht wieder auseinanderlaufen,
// gibt es EINE Liste: src/__tests__/fixtures/felder-bleiben.json. Der vitest-Test
// (felder-bleiben.test.ts) und der Go-Test (lesson_felder_bleiben_test.go) bauen daraus je eine
// Vorfassung, machen ein Update und pruefen jedes Feld. Aenderst du die Liste, aendere sie dort.
//
// Hier stehen nur die Felder, die dieser Weg nicht schon selbst weiterreicht (recall_count,
// last_recalled_at, laeuft_ab, gilt_fuer, search_questions, nachtraege, authors).

/** Von der Vorfassung uebernommen, wenn das Update sie nicht selbst setzt. */
export const BLEIBT_BEIM_UPDATE = ['pruefspur', 'ersetzt', 'ersetzt_durch', 'ersetzt_am', 'ersetzt_grund', 'gilt_bis', 'gilt_ab', 'auch_unter'] as const;

export function bleibtBeimUpdate(vorher: Record<string, unknown>): Record<string, unknown> {
  const aus: Record<string, unknown> = {};
  for (const k of BLEIBT_BEIM_UPDATE) if (vorher[k] !== undefined) aus[k] = vorher[k];
  return aus;
}
