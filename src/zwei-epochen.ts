/**
 * Beide Protokoll-Epochen aus einem Server (MCP-Spezifikation 2026-07-28).
 *
 * WAS: Der Server spricht weiter den alten Weg (initialize-Handschlag, bis
 * 2025-11-25) UND den neuen, zustandslosen Weg (2026-07-28): jede Anfrage
 * traegt ihre Protokollversion und die Faehigkeiten des Clients in `_meta`.
 *
 * WARUM eine eigene Schicht statt SDK v2: Das SDK v1 (1.x) kennt 2026-07-28
 * nicht. SDK v2 kann es, aendert aber auch fuer ALTE Clients das Verhalten
 * (Fehlerform, unbeantwortete Rahmen, Origin-Pruefung) und verlangt einen
 * Umbau aller Handler. Diese Schicht laesst jede alte Nachricht unveraendert
 * durch und behandelt nur Nachrichten, die ausdruecklich die neue Epoche
 * nennen. Begruendung und Messung: CHANGELOG 0.11.0.
 *
 * Regeln (Quelle: modelcontextprotocol.io/specification/2026-07-28,
 * Seiten versioning, server/discover, transports/stdio, transports/streamable-http):
 *   - Neu ist eine Nachricht, deren `params._meta` den Schluessel
 *     `io.modelcontextprotocol/protocolVersion` traegt. Alles andere ist alt
 *     und geht unveraendert an das SDK.
 *   - `server/discover` nennt die unterstuetzten NEUEN Versionen. Alte
 *     Versionen handelt weiter initialize aus (wie im offiziellen SDK v2).
 *   - Jedes Ergebnis der neuen Epoche traegt `resultType: "complete"`, die
 *     Listen und discover zusaetzlich `ttlMs` und `cacheScope`, und `_meta`
 *     nennt den Server (`io.modelcontextprotocol/serverInfo`).
 *   - Unbekannte Version: Fehler -32022 mit der Liste `supported`.
 *   - HTTP: Kopf `MCP-Protocol-Version`, `Mcp-Method` und (bei tools/call,
 *     prompts/get, resources/read) `Mcp-Name` muessen zum Rumpf passen, sonst
 *     400 mit -32020.
 */
import type { Transport, TransportSendOptions } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { JSONRPCMessage, MessageExtraInfo } from '@modelcontextprotocol/sdk/types.js';
import { pruefeRahmen } from './rahmen-pruefung.js';

// ── Namen und Nummern aus der Spezifikation ──────────────────────────────────

/** Die neuen Versionen, die dieser Server zustandslos bedient. */
export const NEUE_VERSIONEN: readonly string[] = ['2026-07-28'];
/** Ab dieser Version gilt die neue Epoche (Datumstexte lassen sich als Text vergleichen). */
const ERSTE_NEUE_VERSION = '2026-07-28';

export const META_VERSION = 'io.modelcontextprotocol/protocolVersion';
export const META_CLIENT_FAEHIGKEITEN = 'io.modelcontextprotocol/clientCapabilities';
export const META_CLIENT_INFO = 'io.modelcontextprotocol/clientInfo';
export const META_SERVER_INFO = 'io.modelcontextprotocol/serverInfo';

/** HeaderMismatch: Kopf und Rumpf passen nicht, oder ein Pflichtkopf fehlt. */
export const FEHLER_KOPF_PASST_NICHT = -32020;
/** UnsupportedProtocolVersion: die genannte Version kann dieser Server nicht. */
export const FEHLER_VERSION_UNBEKANNT = -32022;
const METHODE_UNBEKANNT = -32601;
const UNGUELTIGE_PARAMETER = -32602;
const UNGUELTIGE_ANFRAGE = -32600;

/**
 * Ergebnisse dieser Methoden muessen `ttlMs` und `cacheScope` tragen
 * (CacheableResult). Die Werte sind die des offiziellen SDK v2: 0 ms und
 * "private", also kein Zwischenspeichern — so verhaelt sich der Server wie bisher.
 */
const ZWISCHENSPEICHERBAR = new Set([
  'server/discover', 'tools/list', 'prompts/list', 'resources/list', 'resources/templates/list', 'resources/read',
]);
export const CACHE_TTL_MS = 0;
export const CACHE_BEREICH = 'private';

/**
 * Anfragen, die es nur in der alten Epoche gibt. Kommen sie mit neuer
 * Versionsangabe, antwortet der Server -32601, wie es das SDK v2 tut — und
 * startet vor allem KEINEN alten Handschlag fuer einen neuen Client.
 */
const NUR_ALTE_ANFRAGEN = new Set([
  'initialize', 'ping', 'logging/setLevel', 'resources/subscribe', 'resources/unsubscribe',
  'tasks/get', 'tasks/result', 'tasks/list', 'tasks/cancel',
  'sampling/createMessage', 'elicitation/create', 'roots/list',
]);
/** Benachrichtigungen nur der alten Epoche: mit neuer Versionsangabe still verworfen. */
const NUR_ALTE_BENACHRICHTIGUNGEN = new Set(['notifications/initialized', 'notifications/roots/list_changed']);

/** Methoden, bei denen `Mcp-Name` einen Wert aus dem Rumpf spiegeln muss. */
const NAME_AUS_RUMPF: Record<string, string> = { 'tools/call': 'name', 'prompts/get': 'name', 'resources/read': 'uri' };

// ── Einordnen ────────────────────────────────────────────────────────────────

type Id = string | number;
export interface ClientKennung { name?: string; version?: string }

export type Einordnung =
  /** Alte Epoche (oder keine Anfrage): unveraendert an das SDK. */
  | { art: 'alt' }
  | { art: 'neu'; version: string; methode: string; id?: Id; client?: ClientKennung }
  /** Neue Epoche, aber falsch gestellt. `id` fehlt bei Benachrichtigungen: dann still verwerfen. */
  | { art: 'fehler'; id?: Id; code: number; meldung: string; daten?: unknown };

function istObjekt(x: unknown): x is Record<string, unknown> {
  return x !== null && typeof x === 'object' && !Array.isArray(x);
}

function metaVon(params: unknown): Record<string, unknown> | undefined {
  if (!istObjekt(params)) return undefined;
  const m = params._meta;
  return istObjekt(m) ? m : undefined;
}

export function istNeueVersion(version: string): boolean {
  return version >= ERSTE_NEUE_VERSION;
}

/** Nennt die Nachricht ausdruecklich eine Version in `_meta`? Nur dann ist sie neu. */
function hatVersionsAngabe(params: unknown): boolean {
  const m = metaVon(params);
  return m !== undefined && META_VERSION in m;
}

/** Erstes Problem der Pflichtangaben in `_meta`, oder undefined. */
function problemDerAngaben(meta: Record<string, unknown>): { key: string; problem: string } | undefined {
  if (typeof meta[META_VERSION] !== 'string') {
    return { key: META_VERSION, problem: META_VERSION in meta ? 'expected a protocol version string' : 'missing' };
  }
  if (!(META_CLIENT_FAEHIGKEITEN in meta)) return { key: META_CLIENT_FAEHIGKEITEN, problem: 'missing' };
  if (!istObjekt(meta[META_CLIENT_FAEHIGKEITEN])) return { key: META_CLIENT_FAEHIGKEITEN, problem: 'expected an object' };
  const info = meta[META_CLIENT_INFO];
  if (info !== undefined && !istObjekt(info)) return { key: META_CLIENT_INFO, problem: 'expected an object' };
  return undefined;
}

function kennungAus(meta: Record<string, unknown>): ClientKennung | undefined {
  const info = meta[META_CLIENT_INFO];
  if (!istObjekt(info)) return undefined;
  return {
    name: typeof info.name === 'string' ? info.name : undefined,
    version: typeof info.version === 'string' ? info.version : undefined,
  };
}

/**
 * Ordnet EINE eingehende JSON-RPC-Nachricht einer Epoche zu. Wirft nie.
 * Gleiche Regeln wie `classifyOpeningMessage` im offiziellen SDK v2, aber je
 * Nachricht statt je Verbindung: die Spezifikation erlaubt beides gleichzeitig.
 */
export function ordneEin(nachricht: unknown): Einordnung {
  if (!istObjekt(nachricht) || typeof nachricht.method !== 'string') return { art: 'alt' }; // Antworten, Unfug
  const methode = nachricht.method;
  const id = typeof nachricht.id === 'string' || typeof nachricht.id === 'number' ? nachricht.id : undefined;
  if (!hatVersionsAngabe(nachricht.params)) return { art: 'alt' };
  const meta = metaVon(nachricht.params)!;
  const problem = problemDerAngaben(meta);
  // initialize bleibt der alte Handschlag, solange es nicht GUELTIG eine neue
  // Version nennt (wie im SDK v2). Ein alter Client mit halbem `_meta` wird so
  // nie abgewiesen.
  if (methode === 'initialize' && (problem || !istNeueVersion(meta[META_VERSION] as string))) return { art: 'alt' };
  if (problem) {
    return {
      art: 'fehler', id, code: UNGUELTIGE_PARAMETER,
      meldung: `Invalid _meta envelope for protocol revision 2026-07-28: ${problem.key}: ${problem.problem}`,
      daten: { envelope: problem },
    };
  }
  const version = meta[META_VERSION] as string;
  if (!NEUE_VERSIONEN.includes(version)) {
    return {
      art: 'fehler', id, code: FEHLER_VERSION_UNBEKANNT, meldung: 'Unsupported protocol version',
      daten: { supported: [...NEUE_VERSIONEN], requested: version },
    };
  }
  return { art: 'neu', version, methode, id, client: kennungAus(meta) };
}

// ── Antworten bauen ──────────────────────────────────────────────────────────

export interface EpochenEinstellung {
  /** Name, Version usw. des Servers — dasselbe Objekt wie bei initialize. */
  serverInfo: () => Record<string, unknown>;
  faehigkeiten: () => Record<string, unknown>;
  anweisungen: () => string | undefined;
  /** Ein neuer Client hat sich per clientInfo vorgestellt (einmal je Name/Version). */
  beiClient?: (client: ClientKennung) => void;
}

export function fehlerAntwort(id: Id | null, code: number, meldung: string, daten?: unknown): JSONRPCMessage {
  return {
    jsonrpc: '2.0',
    id: id as Id,
    error: { code, message: meldung, ...(daten === undefined ? {} : { data: daten }) },
  } as JSONRPCMessage;
}

/** Das Ergebnis von `server/discover`. */
export function discoverErgebnis(e: EpochenEinstellung): Record<string, unknown> {
  const anweisungen = e.anweisungen();
  return {
    resultType: 'complete',
    supportedVersions: [...NEUE_VERSIONEN],
    capabilities: e.faehigkeiten(),
    ...(anweisungen ? { instructions: anweisungen } : {}),
    ttlMs: CACHE_TTL_MS,
    cacheScope: CACHE_BEREICH,
    _meta: { [META_SERVER_INFO]: e.serverInfo() },
  };
}

/**
 * Macht aus einem Ergebnis des SDK ein Ergebnis der neuen Epoche:
 * `resultType`, bei Listen `ttlMs`/`cacheScope`, und der Server in `_meta`.
 * Was der Handler selbst gesetzt hat, bleibt stehen.
 */
export function stempleErgebnis(methode: string, ergebnis: unknown, serverInfo: Record<string, unknown>): Record<string, unknown> {
  const r: Record<string, unknown> = istObjekt(ergebnis) ? { ...ergebnis } : {};
  if (r.resultType === undefined) r.resultType = 'complete';
  if (ZWISCHENSPEICHERBAR.has(methode) && r.resultType === 'complete') {
    if (!(typeof r.ttlMs === 'number' && Number.isSafeInteger(r.ttlMs) && r.ttlMs >= 0)) r.ttlMs = CACHE_TTL_MS;
    if (r.cacheScope !== 'public' && r.cacheScope !== 'private') r.cacheScope = CACHE_BEREICH;
  }
  const meta = r._meta;
  if (meta === undefined) r._meta = { [META_SERVER_INFO]: serverInfo };
  else if (istObjekt(meta) && meta[META_SERVER_INFO] === undefined) r._meta = { ...meta, [META_SERVER_INFO]: serverInfo };
  return r;
}

/** Einmal je Name/Version melden, nicht bei jeder Anfrage. */
function baueClientMelder(e: EpochenEinstellung): (c?: ClientKennung) => void {
  let zuletzt = '';
  return (c) => {
    if (!c || !e.beiClient) return;
    const schluessel = `${c.name ?? ''}\u0000${c.version ?? ''}`;
    if (schluessel === zuletzt) return;
    zuletzt = schluessel;
    try { e.beiClient(c); } catch { /* Kennung ist Beiwerk, nie ein Grund fuer einen Fehler */ }
  };
}

/**
 * Was mit einer eingehenden Nachricht geschieht:
 *  - `weiter`: an das SDK geben (alte Nachricht, oder neue mit Nachstempeln);
 *  - `antwort`: diese Antwort selbst schicken, das SDK sieht nichts;
 *  - `verwerfen`: nichts tun (falsch gestellte neue Benachrichtigung).
 */
type Entscheidung =
  | { tun: 'weiter'; neu?: { methode: string; id?: Id } }
  | { tun: 'antwort'; antwort: JSONRPCMessage }
  | { tun: 'verwerfen' };

function entscheide(nachricht: unknown, e: EpochenEinstellung, meldeClient: (c?: ClientKennung) => void): Entscheidung {
  const ein = ordneEin(nachricht);
  if (ein.art === 'alt') return { tun: 'weiter' };
  if (ein.art === 'fehler') {
    return ein.id === undefined ? { tun: 'verwerfen' } : { tun: 'antwort', antwort: fehlerAntwort(ein.id, ein.code, ein.meldung, ein.daten) };
  }
  meldeClient(ein.client);
  if (ein.id === undefined) {
    // Benachrichtigung der neuen Epoche (z. B. notifications/cancelled).
    return NUR_ALTE_BENACHRICHTIGUNGEN.has(ein.methode) ? { tun: 'verwerfen' } : { tun: 'weiter' };
  }
  if (ein.methode === 'server/discover') {
    return { tun: 'antwort', antwort: { jsonrpc: '2.0', id: ein.id, result: discoverErgebnis(e) } as JSONRPCMessage };
  }
  if (NUR_ALTE_ANFRAGEN.has(ein.methode)) {
    return { tun: 'antwort', antwort: fehlerAntwort(ein.id, METHODE_UNBEKANNT, 'Method not found') };
  }
  return { tun: 'weiter', neu: { methode: ein.methode, id: ein.id } };
}

/** Eine Antwort des SDK auf eine neue Anfrage nachstempeln. Fehler bleiben, wie sie sind. */
function stempleAntwort(antwort: JSONRPCMessage, methode: string, e: EpochenEinstellung): JSONRPCMessage {
  const a = antwort as unknown as Record<string, unknown>;
  if (!('result' in a)) return antwort;
  return { ...a, result: stempleErgebnis(methode, a.result, e.serverInfo()) } as unknown as JSONRPCMessage;
}

function antwortId(nachricht: JSONRPCMessage): Id | undefined {
  const n = nachricht as unknown as Record<string, unknown>;
  if (typeof n.method === 'string') return undefined; // Anfrage oder Benachrichtigung des Servers
  return typeof n.id === 'string' || typeof n.id === 'number' ? n.id : undefined;
}

// ── stdio: eine Huelle um den Transport des SDK ──────────────────────────────

/**
 * Legt sich um einen Transport (stdio) und bedient beide Epochen je Nachricht.
 * Alte Nachrichten gehen in beide Richtungen unveraendert durch.
 */
export class ZweiEpochenTransport implements Transport {
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: <T extends JSONRPCMessage>(message: T, extra?: MessageExtraInfo) => void;
  /** Offene neue Anfragen: id → Methode, damit die Antwort richtig gestempelt wird. */
  private readonly offen = new Map<Id, string>();
  private readonly meldeClient: (c?: ClientKennung) => void;

  constructor(private readonly innen: Transport, private readonly einstellung: EpochenEinstellung) {
    this.meldeClient = baueClientMelder(einstellung);
  }

  get sessionId(): string | undefined {
    return this.innen.sessionId;
  }

  setProtocolVersion(version: string): void {
    this.innen.setProtocolVersion?.(version);
  }

  async start(): Promise<void> {
    this.innen.onclose = () => this.onclose?.();
    this.innen.onerror = (err) => this.onerror?.(err);
    this.innen.onmessage = (nachricht, extra) => this.eingang(nachricht, extra);
    await this.innen.start();
  }

  private eingang(nachricht: JSONRPCMessage, extra?: MessageExtraInfo): void {
    // Ein abgebrochener Auftrag bekommt keine Antwort mehr: Merkzettel aufraeumen.
    const n = nachricht as unknown as { method?: unknown; params?: { requestId?: unknown } };
    if (n.method === 'notifications/cancelled' && (typeof n.params?.requestId === 'string' || typeof n.params?.requestId === 'number')) {
      this.offen.delete(n.params.requestId);
    }
    const d = entscheide(nachricht, this.einstellung, this.meldeClient);
    if (d.tun === 'verwerfen') return;
    if (d.tun === 'antwort') {
      this.innen.send(d.antwort).catch((err: unknown) => this.onerror?.(err instanceof Error ? err : new Error(String(err))));
      return;
    }
    if (d.neu?.id !== undefined) this.offen.set(d.neu.id, d.neu.methode);
    this.onmessage?.(nachricht, extra);
  }

  async send(nachricht: JSONRPCMessage, optionen?: TransportSendOptions): Promise<void> {
    const id = antwortId(nachricht);
    if (id !== undefined && this.offen.has(id)) {
      const methode = this.offen.get(id)!;
      this.offen.delete(id);
      return this.innen.send(stempleAntwort(nachricht, methode, this.einstellung), optionen);
    }
    return this.innen.send(nachricht, optionen);
  }

  async close(): Promise<void> {
    this.offen.clear();
    await this.innen.close();
  }
}

// ── HTTP: eine Anfrage der neuen Epoche ganz ohne Sitzung ────────────────────

/** Ein Transport fuer genau eine Nachricht: liefert sie ab und faengt die Antwort. */
class EinzelTransport implements Transport {
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: <T extends JSONRPCMessage>(message: T, extra?: MessageExtraInfo) => void;
  private warten?: { id: Id; fertig: (n: JSONRPCMessage) => void };

  async start(): Promise<void> { /* nichts zu oeffnen */ }

  async send(nachricht: JSONRPCMessage): Promise<void> {
    const id = antwortId(nachricht);
    if (this.warten && id === this.warten.id) this.warten.fertig(nachricht);
    // Alles andere (Fortschritt, Protokoll) gibt es in dieser Epoche ohne
    // Anforderung nicht; der Server schickt keins.
  }

  async close(): Promise<void> {
    this.onclose?.();
  }

  /** Liefert eine Anfrage ab und wartet auf ihre Antwort. */
  frage(anfrage: JSONRPCMessage, id: Id): Promise<JSONRPCMessage> {
    return new Promise((fertig) => {
      this.warten = { id, fertig };
      this.onmessage?.(anfrage);
    });
  }

  /** Liefert eine Benachrichtigung ab; es gibt keine Antwort. */
  melde(nachricht: JSONRPCMessage): void {
    this.onmessage?.(nachricht);
  }
}

/** Der kleinste Teil eines SDK-Servers, den diese Schicht braucht. */
export interface VerbindbarerServer {
  connect(transport: Transport): Promise<void>;
  close(): Promise<void>;
}

export interface HttpAntwort {
  status: number;
  koepfe: Record<string, string>;
  /** undefined = ohne Rumpf (202). */
  rumpf?: string;
}

/** Gilt diese HTTP-Anfrage der neuen Epoche? Entscheidet allein der Kopf, den neue Clients immer setzen. */
export function istNeueHttpAnfrage(methode: string | undefined, versionsKopf: string | string[] | undefined): boolean {
  if ((methode ?? '').toUpperCase() !== 'POST') return false;
  const v = einKopf(versionsKopf);
  return v !== undefined && istNeueVersion(v);
}

function einKopf(wert: string | string[] | undefined): string | undefined {
  const w = Array.isArray(wert) ? wert[0] : wert;
  const t = w?.trim();
  return t ? t : undefined;
}

/** `=?base64?...?=` entschluesseln (Spezifikation: Value Encoding). undefined = kaputt kodiert. */
export function kopfWert(roh: string): string | undefined {
  if (!(roh.startsWith('=?base64?') && roh.endsWith('?='))) return roh;
  const innen = roh.slice('=?base64?'.length, -2);
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(innen) || innen.length % 4 !== 0) return undefined;
  return Buffer.from(innen, 'base64').toString('utf8');
}

function json(status: number, nachricht: unknown): HttpAntwort {
  return { status, koepfe: { 'Content-Type': 'application/json' }, rumpf: JSON.stringify(nachricht) };
}

/**
 * Prueft die Pflichtkoepfe gegen den Rumpf. undefined = alles passt.
 * Quelle: streamable-http, Abschnitte „Standard Request Headers“ und „Server Validation“.
 */
export function pruefeKoepfe(
  koepfe: { version?: string | string[]; methode?: string | string[]; name?: string | string[] },
  nachricht: Record<string, unknown>,
): string | undefined {
  const version = einKopf(koepfe.version);
  const behauptet = metaVon(nachricht.params)?.[META_VERSION];
  if (version === undefined) return 'the required MCP-Protocol-Version header is absent';
  if (typeof behauptet === 'string' && behauptet !== version) {
    return `the body envelope names protocol version ${behauptet} but the MCP-Protocol-Version header names ${version}`;
  }
  const methodeKopf = einKopf(koepfe.methode);
  if (methodeKopf === undefined) return `the body names method ${String(nachricht.method)} but the required Mcp-Method header is absent`;
  if (methodeKopf !== nachricht.method) {
    return `the body names method ${String(nachricht.method)} but the Mcp-Method header names ${methodeKopf}`;
  }
  const feld = NAME_AUS_RUMPF[String(nachricht.method)];
  if (feld === undefined) return undefined;
  const params = istObjekt(nachricht.params) ? nachricht.params : {};
  const rumpfWert = typeof params[feld] === 'string' ? (params[feld] as string) : undefined;
  const nameKopf = einKopf(koepfe.name);
  if (nameKopf === undefined) {
    return rumpfWert === undefined ? undefined : `the body carries params.${feld}="${rumpfWert}" but the required Mcp-Name header is absent`;
  }
  const entschluesselt = kopfWert(nameKopf);
  if (entschluesselt === undefined) return 'the Mcp-Name header carries an invalid Base64 sentinel value';
  if (rumpfWert !== undefined && entschluesselt !== rumpfWert) {
    return `the body carries params.${feld}="${rumpfWert}" but the Mcp-Name header names "${entschluesselt}"`;
  }
  return undefined;
}

/**
 * Bedient EINE HTTP-Anfrage der neuen Epoche: pruefen, an einen frischen
 * Server geben, Antwort nachstempeln. Antwortet immer mit application/json
 * (die Spezifikation erlaubt JSON oder SSE; der Server streamt nichts).
 */
export async function bedieneNeueHttpAnfrage(eingabe: {
  rumpf: unknown;
  koepfe: { version?: string | string[]; methode?: string | string[]; name?: string | string[] };
  baueServer: () => VerbindbarerServer;
  einstellung: EpochenEinstellung;
  /** Feuert, wenn der Client die Verbindung schliesst (= Abbruch). */
  abbruch?: AbortSignal;
}): Promise<HttpAntwort> {
  const { rumpf, einstellung } = eingabe;
  const versionsKopf = einKopf(eingabe.koepfe.version);
  if (Array.isArray(rumpf)) {
    return json(400, fehlerAntwort(null, UNGUELTIGE_ANFRAGE, 'Bad Request: JSON-RPC batches are not supported for protocol revision 2026-07-28'));
  }
  if (!istObjekt(rumpf) || rumpf.jsonrpc !== '2.0' || typeof rumpf.method !== 'string') {
    return json(400, fehlerAntwort(null, UNGUELTIGE_ANFRAGE, 'Bad Request: the request body is not a JSON-RPC request or notification'));
  }
  const id = typeof rumpf.id === 'string' || typeof rumpf.id === 'number' ? rumpf.id : null;
  // Was das SDK nicht als Nachricht erkennt, verwirft es still: die Anfrage hinge offen.
  const rahmen = pruefeRahmen(rumpf);
  if (rahmen.art === 'ablehnen') return json(400, rahmen.antwort);
  if (!hatVersionsAngabe(rumpf.params)) {
    return json(400, fehlerAntwort(id, UNGUELTIGE_PARAMETER,
      `Invalid params: the MCP-Protocol-Version header names protocol revision ${versionsKopf}, but the request is missing the required per-request envelope key(s): ${META_VERSION}`,
      { envelope: { missing: [META_VERSION] } }));
  }
  const ein = ordneEin(rumpf);
  // Kaputte Angaben zuerst (-32602), dann die Koepfe (-32020), dann die Version (-32022).
  if (ein.art === 'fehler' && ein.code === UNGUELTIGE_PARAMETER) return json(400, fehlerAntwort(id, ein.code, ein.meldung, ein.daten));
  const kopfFehler = pruefeKoepfe(eingabe.koepfe, rumpf);
  if (kopfFehler) {
    return json(400, fehlerAntwort(id, FEHLER_KOPF_PASST_NICHT, `Bad Request: the request headers and body disagree: ${kopfFehler}`));
  }
  if (ein.art === 'fehler') return json(400, fehlerAntwort(id, ein.code, ein.meldung, ein.daten));

  const meldeClient = baueClientMelder(einstellung);
  const d = entscheide(rumpf, einstellung, meldeClient);
  if (d.tun === 'verwerfen') return { status: 202, koepfe: {} };
  if (d.tun === 'antwort') {
    const fehler = (d.antwort as { error?: { code?: number } }).error;
    return json(fehler?.code === METHODE_UNBEKANNT ? 404 : fehler ? 400 : 200, d.antwort);
  }

  const server = eingabe.baueServer();
  const transport = new EinzelTransport();
  try {
    await server.connect(transport);
    if (d.neu?.id === undefined) {
      transport.melde(rumpf as unknown as JSONRPCMessage);
      return { status: 202, koepfe: {} };
    }
    const abbruch = eingabe.abbruch;
    const antwort = await new Promise<JSONRPCMessage | undefined>((fertig) => {
      if (abbruch?.aborted) return fertig(undefined);
      // Die Spezifikation: der Client bricht ab, indem er die Verbindung schliesst.
      // Dann bekommt der Server ein notifications/cancelled wie auf stdio.
      abbruch?.addEventListener('abort', () => {
        transport.melde({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: d.neu!.id!, reason: 'client closed the response stream' } } as JSONRPCMessage);
        fertig(undefined);
      }, { once: true });
      transport.frage(rumpf as unknown as JSONRPCMessage, d.neu!.id!).then(fertig, () => fertig(undefined));
    });
    if (antwort === undefined) return { status: 499, koepfe: {} };
    const gestempelt = stempleAntwort(antwort, d.neu.methode, einstellung);
    const fehler = (gestempelt as { error?: { code?: number } }).error;
    return json(fehler?.code === METHODE_UNBEKANNT ? 404 : 200, gestempelt);
  } finally {
    await server.close().catch(() => undefined);
  }
}
