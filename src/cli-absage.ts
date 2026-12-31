/**
 * Was ein Befehl im Terminal sagt, wenn der Server absagt oder nicht antwortet:
 * was los ist, und was als Naechstes hilft. Bis 24.12.2026 stand dort nur
 * "stats HTTP 401", "fetch failed" oder "Unexpected token '<'".
 */
import { cachlyUrl, type UrlQuelle } from './cachly-url.js';
import { BINDUNG_FEHLERCODE } from './schluessel-bindung.js';

/** Der Server hat geantwortet, aber nicht mit Daten (WLAN-Anmeldeseite, Proxy, falsche Adresse). */
export class KeineDaten extends Error {
  constructor(adresse: string) {
    super(`${adresse} answered with a web page instead of data. A Wi-Fi login page or a proxy may be in between, or CACHLY_API_URL is wrong.`);
    this.name = 'KeineDaten';
  }
}

/** Wie `res.json()`, nur dass eine Webseite keinen Parserfehler ergibt. */
export async function leseDaten<T = unknown>(res: Response, adresse: string): Promise<T> {
  try {
    return await res.json() as T;
  } catch (e) {
    if (e instanceof SyntaxError) throw new KeineDaten(adresse);
    throw e;
  }
}

/** Satz und naechster Schritt zu einem HTTP-Status. */
export function absageZuStatus(status: number, befehl: UrlQuelle): string {
  const nochmal = `run \`npx -y @cachly-dev/mcp-server@latest ${befehl}\` again`;
  if (status === 401) return 'Your key was not accepted (HTTP 401).\n   → Sign in again (free): npx -y @cachly-dev/mcp-server@latest login';
  if (status === 402) return `Your plan does not cover this right now (HTTP 402).\n   → Continue here: ${cachlyUrl('/pricing', befehl)}`;
  if (status === 403 || status === 404) {
    return `This key has no access to this Brain, or the Brain no longer exists (HTTP ${status}).\n   → Your Brains and keys: ${cachlyUrl('/instances', befehl)}`;
  }
  if (status === 429) return `Too many requests (HTTP 429).\n   → Wait about a minute, then ${nochmal}. If it stays, sign in again: npx -y @cachly-dev/mcp-server@latest login`;
  return `The cachly server had a problem (HTTP ${status}). Your key is fine.\n   → Try again in a minute. Status: ${cachlyUrl('/status', befehl)}`;
}

/** Satz und naechster Schritt, wenn keine brauchbare Antwort kam. */
export function absageZuFehler(e: unknown, adresse: string): string {
  if (e instanceof KeineDaten) return `${e.message}\n   → Open a web page in your browser to sign in to the network, then try again.`;
  // Nicht "unerreichbar": der Aufruf wurde bewusst nicht gesendet.
  if ((e as { code?: unknown } | null)?.code === BINDUNG_FEHLERCODE) return (e as Error).message;
  const grund = (e as { cause?: { code?: unknown } } | null)?.cause?.code;
  const zeit = e instanceof Error && e.name === 'TimeoutError' ? 'timed out' : undefined;
  const zusatz = zeit ?? (typeof grund === 'string' ? grund : undefined);
  return `Could not reach ${adresse}${zusatz ? ` (${zusatz})` : ''}. Your key and your Brain are fine.\n   → Check your network, VPN or proxy, then try again.`;
}
