/**
 * Accept-Kopf der Streamable-HTTP-Anfrage tolerant lesen.
 *
 * Die Spezifikation verlangt, dass ein POST-Client BEIDES annimmt:
 * application/json und text/event-stream. Das MCP-SDK lehnt sonst mit 406 ab.
 * Gemessen am 30.11.2026: Clients, die nur "application/json" oder gar keinen
 * Accept-Kopf senden (OpenClaw vermutet), scheitern mit "Error POSTing to endpoint".
 *
 * Lösung mit dem kleinsten Eingriff: Nimmt der Client Text-Stroeme NICHT an,
 * aber JSON (oder sagt nichts, oder "Stern/Stern"), ergaenzen wir den Kopf fuer das SDK
 * und lassen den Transport mit einfachem JSON antworten (enableJsonResponse).
 * Solche Clients bekommen so genau das, was sie angenommen haben. Sendet der
 * Client beides, aendert sich nichts (weiter Stream wie bisher). Nimmt er nur
 * etwas Fremdes an (z. B. text/html), bleibt es beim 406.
 */
export function normalisiereAccept(
  methode: string | undefined,
  accept: string | undefined,
): { aendern: boolean; nurJson: boolean; accept: string } {
  const unveraendert = { aendern: false, nurJson: false, accept: accept ?? '' };
  if (methode !== 'POST') return unveraendert;
  const a = (accept ?? '').toLowerCase();
  if (a.includes('text/event-stream')) return unveraendert;
  const nimmtJson = a.trim() === '' || a.includes('application/json') || a.includes('application/*') || a.includes('*/*');
  if (!nimmtJson) return unveraendert;
  return { aendern: true, nurJson: true, accept: 'application/json, text/event-stream' };
}

/**
 * Setzt den Accept-Kopf einer Node-Anfrage. Das SDK baut seine Web-Anfrage aus
 * `rawHeaders` (nicht aus `headers`), darum muessen beide stimmen.
 */
export function setzeAccept(req: { headers: Record<string, unknown>; rawHeaders: string[] }, wert: string): void {
  req.headers.accept = wert;
  const neu: string[] = [];
  for (let i = 0; i + 1 < req.rawHeaders.length; i += 2) {
    if (req.rawHeaders[i].toLowerCase() !== 'accept') neu.push(req.rawHeaders[i], req.rawHeaders[i + 1]);
  }
  neu.push('Accept', wert);
  req.rawHeaders.splice(0, req.rawHeaders.length, ...neu);
}
