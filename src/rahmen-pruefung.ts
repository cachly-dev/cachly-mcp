/**
 * Der JSON-RPC-Rahmen einer eingehenden Nachricht: lesen, geradeziehen, sonst ablehnen.
 *
 * Anlass (24.12.2026, Protokoll-Fuzzing gegen den echten Prozess): Das SDK
 * verwirft auf stdio jede Zeile, die nicht genau auf sein Schema passt, und sagt
 * es niemandem. Kaputtes JSON, ein Stapel, `"params": null`, ein fremdes Feld
 * neben `method` oder eine ID wie 1.5: der Client wartete bis zu seiner Frist.
 * Auf HTTP hing der Weg 2026-07-28 aus demselben Grund. JSON-RPC 2.0 (Abschnitte
 * 4 bis 6) verlangt auf jede Anfrage eine Antwort.
 *
 * Harmlose Abweichungen werden angenommen, alles andere bekommt -32700 oder
 * -32600 mit der ID der Anfrage. Auf Benachrichtigungen folgt nie eine Antwort.
 */
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';
import { JSONRPCMessageSchema } from '@modelcontextprotocol/sdk/types.js';

const ANFRAGE_FELDER = ['jsonrpc', 'id', 'method', 'params'] as const;

function istObjekt(x: unknown): x is Record<string, unknown> {
  return x !== null && typeof x === 'object' && !Array.isArray(x);
}

/** JSON.parse, das eine Byte-Order-Marke am Anfang ueberliest (PowerShell 5 schreibt sie). */
export function leseJson(text: string): unknown {
  return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
}

/** `arguments` als JSON-Text eines Objekts: das Objekt. Alles andere bleibt. */
export function argumenteAusText(wert: unknown): unknown {
  if (typeof wert !== 'string') return wert;
  if (wert.trim() === '') return {};
  try {
    const gelesen = leseJson(wert);
    return istObjekt(gelesen) ? gelesen : wert;
  } catch {
    return wert;
  }
}

/**
 * Zieht harmlose Abweichungen gerade: `null` statt eines fehlenden Felds (viele
 * Go- und Java-Clients), fremde Felder neben `method`, `arguments` als JSON-Text.
 * Antworten und Unfug kommen unveraendert zurueck. Aendert die Eingabe nicht.
 */
export function zieheGerade(nachricht: unknown): unknown {
  if (!istObjekt(nachricht) || typeof nachricht.method !== 'string') return nachricht;
  const sauber: Record<string, unknown> = {};
  for (const feld of ANFRAGE_FELDER) if (feld in nachricht) sauber[feld] = nachricht[feld];
  if (sauber.params === null) delete sauber.params;
  if (istObjekt(sauber.params) && 'arguments' in sauber.params) {
    const { arguments: roh, ...rest } = sauber.params;
    const argumente = argumenteAusText(roh);
    sauber.params = argumente === null ? rest : { ...rest, arguments: argumente };
  }
  return sauber;
}

/** Die ID fuer eine Ablehnung: auch 1.5 wird gespiegelt, sonst ordnet der Client sie nicht zu. */
function idFuerAntwort(nachricht: unknown): string | number | null {
  const id = istObjekt(nachricht) ? nachricht.id : undefined;
  return typeof id === 'string' || typeof id === 'number' ? id : null;
}

function grund(n: unknown): string {
  if (!istObjekt(n)) return 'a message must be a JSON object';
  if (n.jsonrpc !== '2.0') return '"jsonrpc" must be "2.0"';
  if (typeof n.method !== 'string') return '"method" must be a string';
  if ('id' in n && typeof n.id !== 'string' && !Number.isSafeInteger(n.id)) return '"id" must be a string or an integer';
  return '"params" must be an object';
}

export type Rahmen =
  | { art: 'gut'; nachricht: JSONRPCMessage }
  | { art: 'ablehnen'; antwort: JSONRPCMessage; grund: string }
  /** Kaputte Benachrichtigung oder Antwort: darauf antwortet man nicht. */
  | { art: 'verwerfen'; grund: string };

export function ablehnung(id: string | number | null, code: number, text: string): JSONRPCMessage {
  return { jsonrpc: '2.0', id, error: { code, message: text } } as unknown as JSONRPCMessage;
}

/** Prueft EINE Nachricht (kein Stapel). Wirft nie. */
export function pruefeRahmen(roh: unknown): Rahmen {
  const nachricht = zieheGerade(roh);
  const gelesen = JSONRPCMessageSchema.safeParse(nachricht);
  if (gelesen.success) return { art: 'gut', nachricht: gelesen.data };
  const warum = grund(nachricht);
  if (istObjekt(nachricht)) {
    const benachrichtigung = typeof nachricht.method === 'string' && !('id' in nachricht);
    const antwort = !('method' in nachricht) && ('result' in nachricht || 'error' in nachricht);
    if (antwort || (benachrichtigung && nachricht.jsonrpc === '2.0')) return { art: 'verwerfen', grund: warum };
  }
  return { art: 'ablehnen', grund: warum, antwort: ablehnung(idFuerAntwort(nachricht), -32600, `Invalid Request: ${warum}`) };
}

/** Eine Zeile vom Draht zerlegen: ein Stapel liefert je Nachricht einen Rahmen. Wirft nie. */
export function pruefeZeile(zeile: string): Rahmen[] {
  let gelesen: unknown;
  try {
    gelesen = leseJson(zeile);
  } catch {
    const warum = 'the line is not valid JSON';
    return [{ art: 'ablehnen', grund: warum, antwort: ablehnung(null, -32700, `Parse error: ${warum}`) }];
  }
  if (!Array.isArray(gelesen)) return [pruefeRahmen(gelesen)];
  if (gelesen.length === 0) {
    const warum = 'a batch must not be empty';
    return [{ art: 'ablehnen', grund: warum, antwort: ablehnung(null, -32600, `Invalid Request: ${warum}`) }];
  }
  return gelesen.map(pruefeRahmen);
}

/** Die erste ID, die in einem Stapel zweimal vorkommt: nur eine der Antworten kaeme an. */
export function doppelteId(stapel: readonly unknown[]): string | number | undefined {
  const gesehen = new Set<string | number>();
  for (const n of stapel) {
    if (!istObjekt(n) || typeof n.method !== 'string') continue;
    const id = idFuerAntwort(n);
    if (id === null) continue;
    if (gesehen.has(id)) return id;
    gesehen.add(id);
  }
  return undefined;
}
