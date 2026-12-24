/**
 * Eine Lektion zurueckschreiben, ohne eine fremde Aenderung zu verlieren (QA-4, 24.12.2026).
 *
 * Gelesen, in JavaScript geaendert, mit SET zurueckgeschrieben: loeschte oder speicherte dazwischen jemand,
 * war die geloeschte Lektion wieder da oder die neue Fassung durch die alte ersetzt. Ein Abruf genuegte dafuer,
 * denn er schreibt den Zaehler zurueck. Darum schreibt hier nur, wer den gelesenen Stand noch vorfindet.
 * Gegenstueck in der API: api/internal/handler/lektion_tauschen.go.
 */

/** Was es an Redis braucht. Ohne `eval` (Attrappen in Tests) wird verglichen und dann geschrieben. */
export interface TauschRedis {
  get(k: string): Promise<string | null>;
  set(k: string, v: string): Promise<unknown>;
  eval?(skript: string, anzahl: number, ...werte: string[]): Promise<unknown>;
}

const SKRIPT = `
local da = redis.call('GET', KEYS[1])
if ARGV[1] == '1' then
  if da ~= ARGV[2] then return 0 end
elseif da then
  return 0
end
redis.call('SET', KEYS[1], ARGV[3])
return 1`;

/** Schreibt `neu` nur, wenn unter `key` noch `alt` steht (`null`: es gab nichts). true = geschrieben. */
export async function tausche(redis: unknown, key: string, alt: string | null, neu: string): Promise<boolean> {
  const r = redis as TauschRedis;
  if (typeof r.eval === 'function') {
    return Number(await r.eval(SKRIPT, 1, key, alt === null ? '0' : '1', alt ?? '', neu)) === 1;
  }
  if ((await r.get(key)) !== alt) return false;
  await r.set(key, neu);
  return true;
}

/**
 * Aendert einen vorhandenen JSON-Eintrag. `roh` ist der schon gelesene Stand. Aenderte ihn jemand, wird neu
 * gelesen; ist er weg oder unlesbar, bleibt es dabei. `aendere` gibt null zurueck, wenn nichts zu schreiben ist.
 * Liefert, was jetzt dort steht, oder null.
 */
export async function aendereEintrag<T extends object>(
  redis: unknown,
  key: string,
  roh: string,
  aendere: (eintrag: T) => T | null,
  versuche = 20,
): Promise<T | null> {
  let stand: string | null = roh;
  for (let i = 0; i < versuche && stand; i++) {
    let eintrag: T;
    try { eintrag = JSON.parse(stand) as T; } catch { return null; }
    if (!eintrag || typeof eintrag !== 'object') return null;
    const neu = aendere(eintrag);
    if (!neu) return null;
    if (await tausche(redis, key, stand, JSON.stringify(neu))) return neu;
    stand = await (redis as TauschRedis).get(key);
  }
  return null;
}

/** Zaehlt einen Abruf auf dem Stand, der wirklich noch da ist. */
export function zaehleAbruf(redis: unknown, key: string, roh: string, am = new Date().toISOString()): Promise<unknown> {
  return aendereEintrag<{ recall_count?: number; last_recalled_at?: string }>(redis, key, roh, (l) => ({
    ...l, recall_count: (l.recall_count ?? 0) + 1, last_recalled_at: am,
  }));
}

/** Zwischen Lesen und Speichern hat jemand dieselbe Lektion geaendert: der ganze Vorgang beginnt neu. */
export class InzwischenGeaendert extends Error {
  constructor() { super('the lesson changed while it was being saved'); this.name = 'InzwischenGeaendert'; }
}

/** Wie {@link tausche}, wirft aber InzwischenGeaendert statt false. */
export async function tauscheOderNeu(redis: unknown, key: string, alt: string | null, neu: string): Promise<void> {
  if (!(await tausche(redis, key, alt, neu))) throw new InzwischenGeaendert();
}

export const LERN_VERSUCHE = 8;

/** Wiederholt `f`, solange InzwischenGeaendert kommt. */
export async function mitNeuemStand<T>(f: () => Promise<T>, aufgabe: () => T): Promise<T> {
  for (let i = 0; i < LERN_VERSUCHE; i++) {
    try {
      return await f();
    } catch (e) {
      if (!(e instanceof InzwischenGeaendert)) throw e;
      await new Promise((r) => setTimeout(r, Math.random() * 10 * (i + 1)));
    }
  }
  return aufgabe();
}
