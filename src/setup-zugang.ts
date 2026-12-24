/**
 * Zugang fuer `setup`, `autopilot`, `init` und `join`: keine zweite Anmeldung,
 * keine Sackgasse (22.12.2026).
 *
 * Gemessen: Geraete-Anmeldung 33 begonnen, 2 fertig; Einrichtung 2 begonnen,
 * 0 fertig. Im Code standen drei Stellen, an denen ein Mensch, der alles
 * richtig machte, trotzdem verlor:
 *
 * 1. `autopilot` las nur CACHLY_JWT. Wer angemeldet war und den Befehl noch
 *    einmal startete, musste ein zweites Mal durch den Browser, obwohl der
 *    Schluessel in ~/.cachly/credentials.json lag.
 * 2. Ein verbrauchter oder abgelaufener Einmal-Code (--pair) beendete den
 *    Lauf. Derselbe Befehl ein zweites Mal ausgefuehrt war immer eine
 *    Fehlermeldung, nie eine Einrichtung.
 * 3. Eine 429 der API (Bremse je IP) galt in setup und join als endgueltiger
 *    Fehler. Im Werkzeugpfad war das seit 18.12.2026 behoben.
 */
import { findeInstanz } from './cli-argumente.js';

export interface TokenAntwort {
  access_token?: string;
  error?: string;
}

/**
 * Liest eine Antwort der Token-Abfrage. `null` heisst Aussetzer: weiter
 * abfragen. 429 ist die Bitte nach Abstand (slow_down, RFC 8628 Abschnitt 3.5).
 */
export async function leseTokenAntwort(res: Response): Promise<TokenAntwort | null> {
  if (res.status === 429) return { error: 'slow_down' };
  if (res.status === 408 || res.status >= 500) return null;
  try {
    return await res.json() as TokenAntwort;
  } catch {
    return null;
  }
}

/** Satz zum Ende einer Anmeldung: was war, und der eine Befehl, der weiterhilft. */
export function anmeldungEndeText(grund: string, befehl: string): string {
  const neu = `Run this to get a fresh one:\n\n   ${befehl}\n`;
  if (grund === 'expired_token' || grund === 'timeout') {
    return `The sign-in code expired before it was confirmed in the browser. ${neu}`;
  }
  if (grund === 'access_denied') return `The sign-in was declined in the browser. ${neu}`;
  return `Sign-in failed (${grund}). ${neu}`;
}

/**
 * Taugt der gespeicherte Schluessel fuer diesen Lauf?
 *
 * - `gueltig`: benutzen, keine Anmeldung.
 * - `abgelehnt`: 401/403, der Mensch muss sich anmelden.
 * - `anderes-konto`: gueltig, aber das gewuenschte Brain gehoert nicht dazu.
 *   Dann ist die Anmeldung richtig, nicht das stille Weiterarbeiten im
 *   falschen Konto.
 * - `unklar`: keine brauchbare Antwort (Netz, 5xx).
 */
export type SchluesselUrteil = 'gueltig' | 'abgelehnt' | 'anderes-konto' | 'unklar';

export async function pruefeGespeichertenSchluessel(
  apiUrl: string,
  schluessel: string,
  wunschInstanz: string | undefined,
  fetchFn: typeof fetch = fetch,
): Promise<SchluesselUrteil> {
  try {
    const res = await fetchFn(`${apiUrl.replace(/\/+$/, '')}/api/v1/instances`, {
      headers: { Authorization: `Bearer ${schluessel}` },
      signal: AbortSignal.timeout(8000),
    });
    if (res.status === 401 || res.status === 403) return 'abgelehnt';
    if (!res.ok) return 'unklar';
    if (!wunschInstanz) return 'gueltig';
    const body = await res.json() as { data?: Array<{ id: string }> };
    return findeInstanz(body.data ?? [], wunschInstanz) ? 'gueltig' : 'anderes-konto';
  } catch {
    return 'unklar';
  }
}
