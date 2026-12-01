/**
 * Erweiterter Schutz — Schreiberseite im MCP-Server.
 *
 * Der Schalter ist pro Brain (Standard AUS) und steht beim Besitzer im Dashboard. Die API setzt ihn
 * als Schluessel `cachly:schutz:erweitert` im Valkey des Brains. Der MCP-Server schreibt Lektionen
 * direkt in dieses Valkey und fragt den Schluessel bei jedem Schreiben ab:
 *
 *   - Schluessel da: die Lektion bekommt das Etikett `tuersteher:ungeprueft` und das Thema kommt in
 *     die Warteschlange `cachly:schutz:warteschlange`. Das Etikett gilt wie `tuersteher:verdacht`
 *     (verdacht-marke.ts: istMarkiert): kein Weg zu einer KI, bis der Server-Job der API
 *     (api/internal/erweitertschutz) die Lektion mit einem Sprachmodell geprueft hat. Kein Zeitfenster.
 *   - Schluessel fehlt (Standard) oder nicht lesbar: nichts aendert sich. Der MCP-Server ruft nie selbst
 *     ein Modell, auch nicht bei eingeschaltetem Schutz — die Pruefung laeuft nur auf dem Server.
 *
 * Die API entfernt den Schluessel, wenn sie keinen Modell-Zugang hat (LLM_API_KEY fehlt); so bleibt nichts
 * haengen. Gegenstueck in Go: api/internal/erweitertschutz/schreiber.go.
 */

import type { Redis } from 'ioredis';
import { UNGEPRUEFT_TAG } from './verdacht-marke.js';

export { UNGEPRUEFT_TAG };

export const SCHUTZ_FLAG_KEY = 'cachly:schutz:erweitert';
export const SCHUTZ_WARTESCHLANGE_KEY = 'cachly:schutz:warteschlange';

/** Steht der Schalter dieses Brains auf AN? Ein Lesefehler heisst AUS: Schreiben wird nie gesperrt. */
export async function schutzAn(redis: Pick<Redis, 'exists'>): Promise<boolean> {
  try {
    return (await redis.exists(SCHUTZ_FLAG_KEY)) > 0;
  } catch {
    return false;
  }
}

/** Haengt das Etikett an, ohne ein vorhandenes doppelt zu setzen. */
export function mitUngeprueft(tags: unknown): string[] {
  const liste = Array.isArray(tags) ? tags.filter((t): t is string => typeof t === 'string') : [];
  return liste.includes(UNGEPRUEFT_TAG) ? liste : [...liste, UNGEPRUEFT_TAG];
}

/**
 * Traegt das Thema in die Warteschlange ein (NX: die Wartezeit zaehlt ab dem ersten Vormerken).
 * Ein Fehler ist unkritisch: der Job findet Lektionen mit dem Etikett auch ohne Eintrag.
 */
export async function vormerken(redis: Pick<Redis, 'zadd'>, topic: string): Promise<void> {
  try {
    await redis.zadd(SCHUTZ_WARTESCHLANGE_KEY, 'NX', Math.floor(Date.now() / 1000), topic);
  } catch { /* der Abgleich des Jobs faengt es auf */ }
}
