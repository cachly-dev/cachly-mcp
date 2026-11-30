/**
 * Origin-Pruefung fuer den HTTP-Modus (Streamable HTTP, mcp.cachly.dev).
 *
 * Die Spezifikation verlangt: "Servers MUST validate the Origin header on all
 * incoming connections to prevent DNS rebinding attacks. If the Origin header
 * is present and invalid, servers MUST respond with HTTP 403 Forbidden."
 * (transports, Abschnitt Security Warning; seit 2025-11-25 mit der 403.)
 *
 * Die Regel hier:
 *   - KEIN Origin-Kopf: erlaubt. So rufen Claude Code, Cursor, VS Code und die
 *     Konnektoren von claude.ai und ChatGPT an — sie laufen nicht im Browser.
 *     Ein Browser schickt bei jedem POST einen Origin-Kopf, auch bei einer
 *     Anfrage an die eigene Seite. Genau das ist der Weg eines DNS-Rebinding-
 *     Angriffs: Die Seite boese.example zeigt per DNS auf den Server und spricht
 *     ihn als "eigene" Seite an. Ihr Origin ist dann http://boese.example:3000.
 *   - Origin von localhost (jeder Port): erlaubt. Das ist der eigene Rechner,
 *     etwa der MCP Inspector im Browser gegen einen lokal gestarteten Server.
 *     Ein Rebinding-Angriff kann diesen Origin nicht vortaeuschen.
 *   - Origin der grossen KI-Oberflaechen (STANDARD_HERKUENFTE): erlaubt. Gemessen
 *     ist nicht, ob deren Server einen Origin mitschicken; ohne Zugriffsprotokoll
 *     auf node-1 laesst sich das nicht pruefen. Die Liste schuetzt den Konnektor
 *     vor einer 403 aus Vorsicht.
 *   - MCP_ALLOWED_ORIGINS (Komma-Liste): erlaubt. Damit laesst sich ein Client
 *     ohne neue Fassung freischalten, falls er doch eine 403 bekommt.
 *   - alles andere, auch "null" und mehrere Origin-Koepfe: 403.
 */

/** Herkuenfte, die ohne Einstellung erlaubt sind (genau so, ohne Pfad, ohne Schraegstrich). */
export const STANDARD_HERKUENFTE: readonly string[] = [
  'https://claude.ai',
  'https://claude.com',
  'https://chatgpt.com',
  'https://chat.openai.com',
];

/** Laengster Origin, der noch geprueft wird; laengere gelten als ungueltig. */
export const MAX_HERKUNFT = 512;

export type HerkunftUrteil =
  | { art: 'ohne' }
  | { art: 'erlaubt'; herkunft: string }
  | { art: 'abgelehnt'; grund: 'mehrfach' | 'form' | 'fremd'; herkunft: string };

/** Schreibt einen Origin in die Form scheme://host[:port], ohne Standard-Port. undefined = keine gueltige Form. */
export function normiereHerkunft(wert: string): string | undefined {
  const w = wert.trim();
  if (!w || w.length > MAX_HERKUNFT || w === 'null') return undefined;
  let u: URL;
  try {
    u = new URL(w);
  } catch {
    return undefined;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return undefined;
  // Ein Origin hat weder Pfad noch Abfrage noch Anmeldedaten.
  if ((u.pathname !== '/' && u.pathname !== '') || u.search || u.hash || u.username || u.password) return undefined;
  return u.origin;
}

/** localhost, 127.0.0.1, [::1] und *.localhost — gleich welcher Port und welches Schema. */
export function istLokaleHerkunft(herkunft: string): boolean {
  const host = new URL(herkunft).hostname.toLowerCase();
  return host === 'localhost' || host.endsWith('.localhost') || host === '127.0.0.1' || host === '[::1]';
}

/**
 * Liest MCP_ALLOWED_ORIGINS. Ein kaputter Eintrag bricht den Start ab, statt
 * still ignoriert zu werden (wie bei MCP_OAUTH_*).
 */
export function leseErlaubteHerkuenfte(umgebung: string | undefined): Set<string> {
  const erlaubt = new Set(STANDARD_HERKUENFTE);
  for (const roh of (umgebung ?? '').split(',')) {
    if (!roh.trim()) continue;
    const n = normiereHerkunft(roh);
    if (!n) throw new Error(`MCP_ALLOWED_ORIGINS: "${roh.trim().slice(0, 80)}" ist kein Origin (Form: https://host[:port]).`);
    erlaubt.add(n);
  }
  return erlaubt;
}

/**
 * Urteil ueber den Origin-Kopf einer Anfrage. `werte` ist req.headersDistinct.origin
 * (Liste) oder req.headers.origin (Text).
 */
export function pruefeHerkunft(werte: string | string[] | undefined, erlaubt: ReadonlySet<string>): HerkunftUrteil {
  if (werte === undefined) return { art: 'ohne' };
  const liste = Array.isArray(werte) ? werte : [werte];
  if (liste.length === 0) return { art: 'ohne' };
  const anzeige = zeigbar(liste.join(', '));
  if (liste.length > 1) return { art: 'abgelehnt', grund: 'mehrfach', herkunft: anzeige };
  const n = normiereHerkunft(liste[0]);
  if (!n) return { art: 'abgelehnt', grund: 'form', herkunft: anzeige };
  if (istLokaleHerkunft(n) || erlaubt.has(n)) return { art: 'erlaubt', herkunft: n };
  return { art: 'abgelehnt', grund: 'fremd', herkunft: n };
}

/** Fuer das Protokoll: hoechstens 100 Zeichen, nur druckbares ASCII. */
function zeigbar(s: string): string {
  return s.replace(/[^\x20-\x7e]/g, '?').slice(0, 100);
}
