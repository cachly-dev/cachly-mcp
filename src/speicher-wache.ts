/**
 * Speicherwache und harte Frist fuer smart_recall (Vorfall 21.12.2026).
 *
 * ── Was passiert war ───────────────────────────────────────────────────────
 *
 * `cachly-mcp-http-1` (Remote-MCP, ein Prozess fuer alle Nutzer) fiel am
 * 21.12.2026 mehrfach mit "FATAL ERROR: ... JavaScript heap out of memory"
 * um. Ausloeser war smart_recall gegen das Haupt-Brain (69.466 Schluessel):
 * der Aufruf hing rund 42 s (die Speicherbereinigung lief im Kreis), dann kam
 * 200 mit 0 Byte, dann der Absturz — und mit ihm 503 auf /health fuer ALLE.
 *
 * Die Ursache (Vektoren als `number[]` im Heap) ist in bedeutung.ts behoben.
 * Diese Datei ist die zweite Linie: was immer ein kuenftiges Brain an Speicher
 * verlangt, ein einzelner Abruf darf den Prozess nicht mitreissen.
 *
 *   1. `speicherKnapp()` — ist der Heap ueber SPEICHER_SCHWELLE seiner Grenze,
 *      laedt smart_recall KEINE Bedeutungsbestaende nach und sucht nur mit
 *      Woertern. Ein schlechter sortierter Abruf ist besser als ein toter
 *      Server fuer alle.
 *   2. `mitFrist()` — im HTTP-Modus antwortet smart_recall spaetestens nach
 *      RECALL_FRIST_MS mit einer klaren Meldung, statt eine Verbindung
 *      minutenlang offen zu halten.
 */
import { getHeapStatistics } from 'node:v8';

/** Ab diesem Anteil an der Heap-Grenze gilt der Speicher als knapp. */
export const SPEICHER_SCHWELLE = 0.7;

/**
 * Anteil aus CACHLY_SPEICHER_SCHWELLE (0.1 bis 0.95), sonst SPEICHER_SCHWELLE.
 * Ein unlesbarer Wert faellt auf die Vorgabe zurueck.
 */
export function speicherSchwelle(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env.CACHLY_SPEICHER_SCHWELLE);
  return Number.isFinite(n) && n >= 0.1 && n <= 0.95 ? n : SPEICHER_SCHWELLE;
}

export interface HeapLage { benutzt: number; grenze: number }

/** Die aktuelle Lage des Heaps — als Funktion, damit Tests sie ersetzen koennen. */
export function heapLage(): HeapLage {
  const s = getHeapStatistics();
  return { benutzt: s.used_heap_size, grenze: s.heap_size_limit };
}

/** Ist der Heap ueber der Schwelle? */
export function speicherKnapp(lage: HeapLage = heapLage(), schwelle = speicherSchwelle()): boolean {
  return lage.grenze > 0 && lage.benutzt / lage.grenze >= schwelle;
}

/** Harte Frist fuer smart_recall im HTTP-Modus. */
export const RECALL_FRIST_MS = 30_000;

/** Frist aus CACHLY_RECALL_FRIST_MS (1000 bis 300000), sonst RECALL_FRIST_MS. */
export function recallFrist(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env.CACHLY_RECALL_FRIST_MS);
  return Number.isInteger(n) && n >= 1000 && n <= 300_000 ? n : RECALL_FRIST_MS;
}

/** Die Antwort, wenn smart_recall die Frist reisst. Klar, ohne Stacktrace. */
export function fristText(ms: number): string {
  return `⚠️ smart_recall did not finish within ${Math.round(ms / 1000)} s, so it was stopped to keep the server `
    + 'responsive for everyone. Your Brain is fine: a large Brain is still being indexed on this server. '
    + 'Retry in a minute, or narrow the query.';
}

/**
 * Wartet hoechstens `ms` auf `arbeit`. Laeuft die Frist ab, kommt `ersatz()`
 * zurueck; die Arbeit laeuft im Hintergrund zu Ende (sie teilt ihre Bestaende
 * mit dem naechsten Aufruf), ihr spaeterer Fehler wird geschluckt.
 */
export async function mitFrist<T>(arbeit: Promise<T>, ms: number, ersatz: () => T): Promise<T> {
  let uhr: ReturnType<typeof setTimeout> | undefined;
  const frist = new Promise<T>((r) => { uhr = setTimeout(() => r(ersatz()), ms); });
  arbeit.catch(() => { /* nach Fristablauf hoert niemand mehr zu */ });
  try {
    return await Promise.race([arbeit, frist]);
  } finally {
    if (uhr) clearTimeout(uhr);
  }
}

/**
 * Hoechstzahl Eintraege im Wortbestand und Lektionen im Seltenheitsbestand
 * (search.ts, seltenheitsbestand.ts). Weit ueber dem Gemessenen (Haupt-Brain:
 * 3.344 Eintraege); CACHLY_WORTBESTAND_MAX setzt sie anders (>= 100).
 */
export function wortbestandDecke(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env.CACHLY_WORTBESTAND_MAX);
  return Number.isInteger(n) && n >= 100 ? n : 25_000;
}
