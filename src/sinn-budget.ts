/**
 * Wie lange smart_recall auf die Bedeutungssuche wartet (23.12.2026).
 *
 * Die Wortsuche liegt im eigenen Speicher und antwortet in Millisekunden. Die
 * Bedeutungssuche braucht zusaetzlich fremde Dienste (Einbettung der Frage auf
 * CPU, Leser) und beim ersten Mal das Laden aller Vektoren. Bis heute wartete
 * jede Frage darauf bis zum Zeitlimit des Dienstes. Gemessen am HTTP-Server mit
 * haengender Einbettung: 8,1 s je Frage, obwohl die Wort-Treffer laengst da
 * waren (bench/kaltstart-messen.ts).
 *
 * Jetzt laufen beide nebeneinander. Ist die Bedeutung nach dem Budget nicht da,
 * antwortet die Wortsuche allein, und die Antwort SAGT das (sinnBudgetZeile).
 * Die angefangene Arbeit laeuft weiter: Vektoren und Einbettung stehen der
 * naechsten Frage bereit.
 *
 * Nur im Remote-MCP. Lokal wartet ein Mensch an einem eigenen Prozess, und der
 * erste Aufruf laedt ueber das Internet: dort bleibt die bessere Antwort wichtiger.
 * CACHLY_SINN_BUDGET_MS setzt den Wert ueberall (0 = ohne Budget, wie frueher).
 */
import { istMehrmandant } from './remote-zugang.js';

export const SINN_BUDGET_MS = 1_500;
/** So lange bekommt die Bedeutung nach der Wortsuche mindestens noch. */
export const SINN_GNADE_MS = 300;

/** Budget in ms, 0 = keins. Im Messmodus nie: dort zaehlt nur die Rangfolge. */
export function sinnBudget(env: Record<string, string | undefined> = process.env): number {
  if (env.CACHLY_RECALL_NUR_LESEN === '1') return 0;
  const n = Number(env.CACHLY_SINN_BUDGET_MS);
  if (env.CACHLY_SINN_BUDGET_MS?.trim() && Number.isInteger(n) && n >= 0 && n <= 60_000) return n;
  return istMehrmandant() ? SINN_BUDGET_MS : 0;
}

/**
 * Bis zu welchem Zeitpunkt gewartet wird. Gerechnet ab dem Beginn des Aufrufs,
 * damit sich langsame Schritte nicht aufaddieren. `undefined` = unbegrenzt.
 */
export function sinnFrist(anfang: number, wortFertig: number, budget = sinnBudget()): number | undefined {
  return budget > 0 ? Math.max(anfang + budget, wortFertig + SINN_GNADE_MS) : undefined;
}

/** Wartet hoechstens bis `frist`; `undefined` = nicht rechtzeitig. Fehler gehen durch. */
export async function bisFrist<T>(arbeit: Promise<T>, frist: number | undefined): Promise<T | undefined> {
  if (frist === undefined) return arbeit;
  arbeit.catch(() => { /* nach der Frist hoert niemand mehr zu */ });
  let uhr: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      arbeit,
      new Promise<undefined>((r) => { uhr = setTimeout(() => r(undefined), Math.max(0, frist - Date.now())); }),
    ]);
  } finally {
    clearTimeout(uhr);
  }
}

/** Steht in der Antwort, wenn die Bedeutungssuche nicht rechtzeitig fertig war. */
export function sinnBudgetZeile(): string {
  return '> ⏱ Searched by words only: the search by meaning was not ready in time and keeps loading in the background. '
    + 'If the right lesson is missing, ask again in a few seconds.';
}
