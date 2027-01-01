/**
 * HTTPS-Ausweichweg ueber Port 443, wenn der Brain-Port (z. B. 30166) gesperrt ist.
 *
 * ── Der Anlass (Dezember 2026) ──────────────────────────────────────────────
 *
 * Der lokale Server (stdio, `npx -y @cachly-dev/mcp-server`) spricht mit dem
 * Brain direkt ueber TCP mit TLS, auf dem Port der Instanz (brains.cachly.dev:30166).
 * Viele Router, Provider und Firmen-Firewalls lassen nach aussen nur 80 und 443
 * durch. Dann scheitert JEDES Werkzeug (session_start, smart_recall,
 * learn_from_attempts, team_recall ...) nach 8 bis 16 s im Verbindungsaufbau,
 * obwohl https://api.cachly.dev und https://mcp.cachly.dev/mcp tadellos
 * erreichbar sind. Gemeldet von einem externen Nutzer; agent_inbox und
 * /postfach liefen dort, weil sie nur HTTPS brauchen.
 *
 * ── Was dieses Modul tut ────────────────────────────────────────────────────
 *
 * 1. Es erkennt, ob ein Fehler ein gesperrter Netzweg ist
 *    (istNetzwerkBlockiertFehler) und nicht etwa eine Anmeldung oder ein
 *    fehlendes Recht. Nur dann gibt es einen Ausweichweg.
 * 2. Es merkt sich je Instanz, dass der direkte Weg gesperrt ist (Riegel).
 *    Ab dann geht jeder Aufruf sofort ueber 443, ohne erneut 16 s zu warten.
 * 3. Kanal A: Es reicht den Werkzeugaufruf an den Remote-MCP-Server weiter
 *    (https://mcp.cachly.dev/mcp, Streamable HTTP, JSON-RPC per fetch).
 *    Der Server dort steht im Rechenzentrum und erreicht das Brain intern.
 *    Er liefert dieselben Antworten wie der lokale Server.
 * 4. Kanal B: Klappt Kanal A nicht (z. B. Schluessel dort nicht angenommen
 *    oder CACHLY_REMOTE_MCP_URL=off), nutzt es die REST-Endpunkte der API
 *    (/recall, /learn, /memory, /context, /predictions). Das deckt die
 *    taeglichen Werkzeuge ab, nicht jedes Feld.
 *
 * ── Grenzen, bewusst ───────────────────────────────────────────────────────
 *
 * - Nur im lokalen Betrieb (stdio). Im Remote-Server selbst (istMehrmandant)
 *   ist der Weg AUS: sonst ruft mcp.cachly.dev sich selbst auf (Schleife).
 * - Werkzeuge, die Dateien des eigenen Rechners lesen (brain_from_git,
 *   index_project, autopilot) oder nicht zu den Kernwerkzeugen gehoeren,
 *   laufen nicht ueber 443. Sie bekommen einen klaren Satz statt 16 s Warten.
 * - Dieses Modul importiert NICHT index.ts (das startet den Server). Alles,
 *   was es von dort braucht, kommt als Parameter.
 */

import { createHash } from 'node:crypto';
import { ursachenCodes } from './netz-fehler.js';
import { istRemoteErlaubt } from './remote-zugang.js';
import { HINWEISE } from './werkzeug-hinweise.js';
import { fremdHinweis, trenne } from './projekt-bereich.js';
import { anderswoZeile, serverBereich, stempelFuer, suchBereich } from './server-bereich.js';
import { hinweise, markiert, type EigenerWeg } from './schreibtor.js';
import { fuerEigenenSpeicher } from './schreibweg.js';
import { STRENG, schwaerzePersonendatenFelder } from './personendaten-filter.js';
import { artenFuerStufe, holePersonendatenStufe } from './personendaten-stufe.js';
import { BINDUNG_FEHLERCODE } from './schluessel-bindung.js';
import { istMarkiert } from './verdacht-marke.js';

// ── 1. Fehler einordnen ──────────────────────────────────────────────────────

/**
 * Netzfehler, bei denen der direkte Weg gesperrt oder abgebrochen ist.
 * Codes von Node (err.code) und Texte von ioredis.
 */
const NETZ_CODES = [
  'ETIMEDOUT',
  'ECONNREFUSED',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EPIPE',
  'ECONNRESET',
  'ECONNABORTED',
  'EAI_AGAIN',
  'ESOCKETTIMEDOUT',
] as const;

const NETZ_TEXTE: readonly RegExp[] = [
  /\bETIMEDOUT\b/i,
  /\bECONNREFUSED\b/i,
  /\bEHOSTUNREACH\b/i,
  /\bENETUNREACH\b/i,
  /\bEPIPE\b/i,
  /\bECONNRESET\b/i,
  /\bECONNABORTED\b/i,
  /\bEAI_AGAIN\b/i,
  /\bESOCKETTIMEDOUT\b/i,
  /Connection is closed/i,
  /connect\s*timeout/i,
  /connectTimeout/i,
  /Command timed out/i,
  /socket hang up/i,
  /\btimed?\s*out\b/i,
  /\btimeout\b/i,
  /Brain port blocked/i,
];

/**
 * Anmelde- und Rechtefehler. Sie sehen manchmal aus wie Netzfehler (sie stehen
 * im selben McpError-Rahmen), haben aber nichts mit dem Port zu tun. Ein
 * Ausweichweg wuerde sie nur verschleiern.
 */
const ZUGANG_TEXTE: readonly RegExp[] = [
  /\b401\b/,
  /\b403\b/,
  /\b404\b/,
  /\b409\b/,
  /member_access_unavailable/i,
  /\bNOAUTH\b/,
  /\bWRONGPASS\b/,
  /\bNOPERM\b/,
  /Unauthori[sz]ed/i,
  /Forbidden/i,
  /invalid (api )?key/i,
  /still (being set up|starting up)/i,
  /is suspended/i,
  /failed to start/i,
  /waiting for payment/i,
];

function textAus(err: unknown): string {
  if (err === null || err === undefined) return '';
  if (typeof err === 'string') return err;
  const teile: string[] = [];
  const e = err as { message?: unknown; code?: unknown; cause?: unknown; grund?: unknown };
  if (typeof e.message === 'string') teile.push(e.message);
  if (typeof e.code === 'string') teile.push(e.code);
  if (e.cause && e.cause !== err) teile.push(textAus(e.cause));
  if (e.grund && e.grund !== err) teile.push(textAus(e.grund));
  if (teile.length === 0) teile.push(String(err));
  return teile.join(' | ');
}

/**
 * true, wenn der Fehler ein gesperrter oder abgebrochener Netzweg ist.
 * false fuer Anmeldung, Rechte, fehlende Instanz, Bereitstellung.
 *
 * Ein McpError aus getConnection traegt die Ursache nach "Technical detail:".
 * Der Satz davor ("Check your network connection") zaehlt nicht als Beleg.
 */
export function istNetzwerkBlockiertFehler(err: unknown): boolean {
  if (err === null || err === undefined) return false;
  const code = (err as { code?: unknown }).code;
  const ganz = textAus(err);
  if (ZUGANG_TEXTE.some((r) => r.test(ganz))) return false;
  if (typeof code === 'string' && (NETZ_CODES as readonly string[]).includes(code)) return true;
  // Ursache aus dem Satz von getConnection herausloesen.
  const detail = /Technical detail:\s*([\s\S]*)$/i.exec(ganz);
  const pruefText = detail ? detail[1] : ganz;
  return NETZ_TEXTE.some((r) => r.test(pruefText));
}

/** Woran man einen Fehler des direkten Brain-Wegs erkennt (getConnection, ioredis). */
const BRAIN_WEG_TEXTE: readonly RegExp[] = [
  /Could not reach Brain instance/i,
  /Brain port blocked/i,
  /Connection is closed/i,
  /Command timed out/i,
  /Stream isn't writeable/i,
];

/**
 * Netzfehler UND auf dem direkten Weg zum Brain entstanden. Ein Zeitlimit der
 * API (https://api.cachly.dev) ist auch ein Netzfehler, sagt aber nichts ueber
 * den Brain-Port: er darf den Riegel nicht setzen, sonst liefe die Sitzung
 * grundlos ueber 443.
 */
export function istBrainWegFehler(err: unknown): boolean {
  if (!istNetzwerkBlockiertFehler(err)) return false;
  const ganz = textAus(err);
  return BRAIN_WEG_TEXTE.some((r) => r.test(ganz));
}

// ── 2. Einstellungen ─────────────────────────────────────────────────────────

export type TransportModus = 'auto' | 'https' | 'tcp';

export interface TransportEinstellung {
  modus: TransportModus;
  /** Adresse des Remote-MCP-Servers, oder null (Kanal A aus). */
  remoteMcpUrl: string | null;
}

export const STANDARD_REMOTE_MCP_URL = 'https://mcp.cachly.dev/mcp';
const STANDARD_API_HOST = 'api.cachly.dev';

/**
 * Liest CACHLY_TRANSPORT und CACHLY_REMOTE_MCP_URL.
 *
 * - CACHLY_TRANSPORT: 'auto' (Standard, erst direkt, bei Sperre 443),
 *   'https' (sofort 443, ohne die 8 bis 16 s Wartezeit), 'tcp' (nie 443).
 *   Unbekannte Werte gelten als 'auto'.
 * - CACHLY_REMOTE_MCP_URL: Adresse fuer Kanal A. Ohne Angabe gilt
 *   https://mcp.cachly.dev/mcp, aber nur, wenn die API die verwaltete Cloud
 *   ist (api.cachly.dev). Eine eigene API (Self-Hosting, Staging) bekommt
 *   keinen fremden Remote-Server untergeschoben. 'off' schaltet Kanal A ab.
 */
export function leseTransportModus(
  env: Record<string, string | undefined> = process.env,
  apiUrl: string = env.CACHLY_API_URL ?? 'https://api.cachly.dev',
): TransportEinstellung {
  const roh = (env.CACHLY_TRANSPORT ?? '').trim().toLowerCase();
  const modus: TransportModus = roh === 'https' || roh === 'tcp' ? roh : 'auto';

  const urlRoh = (env.CACHLY_REMOTE_MCP_URL ?? '').trim();
  let remoteMcpUrl: string | null;
  if (urlRoh.toLowerCase() === 'off' || urlRoh === '0' || urlRoh.toLowerCase() === 'false') {
    remoteMcpUrl = null;
  } else if (urlRoh) {
    remoteMcpUrl = urlRoh;
  } else {
    let host = '';
    try { host = new URL(apiUrl).hostname; } catch { host = ''; }
    remoteMcpUrl = host === STANDARD_API_HOST || host === '' ? STANDARD_REMOTE_MCP_URL : null;
  }
  return { modus, remoteMcpUrl };
}

// ── 3. Riegel je Instanz ─────────────────────────────────────────────────────

/**
 * Soll ein Werkzeug nach seinem Lauf (Antwort oder Fehler) noch einmal ueber
 * 443 laufen? Nur, wenn der Riegel WAEHREND dieses Laufs gesetzt wurde. Das
 * tut allein der Verbindungsaufbau (baueVerbindung), und nur bei einem
 * Netzfehler.
 *
 * Ein Fehler auf einer schon stehenden Verbindung ("Connection is closed"
 * nach Leerlauf, "Command timed out" bei einem langsamen Abruf) zaehlt
 * ausdruecklich NICHT: der Port ist dann offen. Wuerde er den Riegel setzen,
 * liefe der ganze Prozess grundlos ueber 443, und ein Schreibbefehl, der
 * schon angekommen war, liefe ein zweites Mal (doppelte Roadmap-Eintraege,
 * "grund required" bei learn_from_attempts).
 */
export function sollNachLaufUmleiten(z: { httpsMoeglich: boolean; riegelVorher: boolean; riegelNachher: boolean }): boolean {
  return z.httpsMoeglich && !z.riegelVorher && z.riegelNachher;
}

interface RiegelEintrag { seit: number; grund: string }
const riegel = new Map<string, RiegelEintrag>();

/** Merkt sich: der direkte Weg zu dieser Instanz ist gesperrt. */
export function merkeHttpsFallback(instanzId: string, grund = ''): void {
  if (!instanzId) return;
  if (!riegel.has(instanzId)) riegel.set(instanzId, { seit: Date.now(), grund: grund.slice(0, 300) });
}

export function istHttpsFallbackAktiv(instanzId: string): boolean {
  return !!instanzId && riegel.has(instanzId);
}

/** Fuer Tests und fuer einen ausdruecklichen Neuversuch. */
export function vergissHttpsFallback(instanzId?: string): void {
  if (instanzId) riegel.delete(instanzId); else riegel.clear();
}

export function riegelGrund(instanzId: string): string {
  return riegel.get(instanzId)?.grund ?? '';
}

export interface Lage {
  mehrmandant: boolean;
  einstellung: TransportEinstellung;
}

/** Der Ausweichweg ist ueberhaupt erlaubt: nur lokal, nicht bei 'tcp'. */
export function darfHttpsFallback(lage: Lage): boolean {
  return !lage.mehrmandant && lage.einstellung.modus !== 'tcp';
}

/** Soll diese Instanz JETZT direkt ueber 443 laufen, ohne TCP zu versuchen? */
export function sollHttpsDirekt(instanzId: string, lage: Lage): boolean {
  if (!darfHttpsFallback(lage) || !instanzId) return false;
  return lage.einstellung.modus === 'https' || istHttpsFallbackAktiv(instanzId);
}

export type TransportArt = 'tcp-tls' | 'https-443';

export function transportArt(instanzId: string, lage: Lage): TransportArt {
  return sollHttpsDirekt(instanzId, lage) ? 'https-443' : 'tcp-tls';
}

/** Eine Zeile fuer get_api_status / brain_doctor. */
export function transportZeile(instanzId: string, lage: Lage): string {
  if (lage.mehrmandant) return 'internal (remote server)';
  const art = transportArt(instanzId, lage);
  if (art === 'tcp-tls') {
    return lage.einstellung.modus === 'tcp'
      ? 'direct TLS (CACHLY_TRANSPORT=tcp, no HTTPS fallback)'
      : 'direct TLS (HTTPS :443 fallback ready)';
  }
  const warum = lage.einstellung.modus === 'https' ? 'CACHLY_TRANSPORT=https' : 'Brain port blocked, switched automatically';
  return `https-443 fallback (${warum})`;
}

// ── 4. Welche Werkzeuge gehen ueber 443? ────────────────────────────────────

/** Kanal B: Werkzeuge mit REST-Gegenstueck. */
export const REST_WERKZEUGE: ReadonlySet<string> = new Set([
  'smart_recall',
  'recall_best_solution',
  'brain_search',
  'learn_from_attempts',
  'team_learn',
  'team_recall',
  'recall_context',
  'list_remembered',
  'session_start',
  'brain_predict',
  'remember_context',
]);

export function istUeberHttpsMoeglich(name: string, einstellung: TransportEinstellung): boolean {
  if (einstellung.remoteMcpUrl && istRemoteErlaubt(name)) return true;
  return REST_WERKZEUGE.has(name);
}

/** Satz fuer ein Werkzeug, das nur den direkten Weg kennt, waehrend er gesperrt ist. */
export function nurDirektText(name: string, port?: number | string): string {
  const p = port ? `port ${port}` : 'the Brain port';
  return (
    `The tool "${name}" needs a direct connection to your Brain, but outbound TCP ${p} is blocked ` +
    `on this network (router, ISP or company firewall). Your core memory tools keep working over HTTPS :443. ` +
    `For this tool, allow outbound TCP ${p} to brains.cachly.dev, or run it from another network.`
  );
}

/** Hinweis, einmal je Prozess an der ersten Antwort ueber 443. */
let hinweisGezeigt = false;
export function httpsHinweisEinmal(kanal: Kanal): string {
  if (hinweisGezeigt) return '';
  hinweisGezeigt = true;
  const wo = kanal === 'remote-mcp' ? 'mcp.cachly.dev' : 'api.cachly.dev';
  return (
    `\n\n_Note: the direct Brain port is blocked on this network, so cachly now runs over HTTPS :443 (${wo}). ` +
    `Set CACHLY_TRANSPORT=https to skip the first connection attempt._`
  );
}
export function setzeHinweisZurueck(): void { hinweisGezeigt = false; }

// ── 5. Kanal A: Remote-MCP ueber HTTPS ───────────────────────────────────────

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface HttpsZiel {
  apiUrl: string;
  token: string;
  instanzId: string;
  fetchFn?: FetchLike;
  timeoutMs?: number;
  /** X-Cachly-Project-Id/-Name fuer den entfernten Server (server-bereich.ts projektKopf). Nur Kanal A. */
  projektKopf?: Record<string, string>;
  /** Pause zwischen zwei Versuchen (Tests setzen sie auf sofort). */
  warte?: (ms: number) => Promise<void>;
}

export type Kanal = 'remote-mcp' | 'rest';

export interface HttpsErgebnis {
  text: string;
  isError: boolean;
  kanal: Kanal;
}

/** Kanal A ist fuer diesen Schluessel nicht nutzbar (z. B. 401). Kein Werkzeugfehler. */
export class RemoteNichtNutzbar extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'RemoteNichtNutzbar';
  }
}

/**
 * Der Aufruf ging hinaus, die Antwort kam nicht an, und das Werkzeug schreibt:
 * es kann gespeichert haben oder nicht. Nie von selbst wiederholen.
 */
export class RemoteUngewiss extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RemoteUngewiss';
  }
}

function ungewissText(name: string, grund: string): string {
  return `cachly sent "${name}" over HTTPS :443, but no complete answer came back (${grund}). `
    + 'It may or may not have been stored, so it was not sent again. '
    + 'Check first (for a lesson: recall_best_solution with the same topic), then retry if it is missing.';
}

/** Darf dieses Werkzeug ein zweites Mal laufen, ohne dass etwas doppelt entsteht? */
export function istWiederholbar(name: string): boolean {
  const h = HINWEISE[name];
  return h?.readOnlyHint === true || h?.idempotentHint === true || name === 'session_start';
}

/** Codes, bei denen keine Verbindung zustande kam: die Anfrage hat den Server nie erreicht. */
const NIE_ANGEKOMMEN = new Set([
  'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'ENETDOWN', 'UND_ERR_CONNECT_TIMEOUT',
  BINDUNG_FEHLERCODE, // gar nicht erst gesendet (schluessel-bindung.ts)
]);
const ZERTIFIKAT_CODE = /CERT|SELF_SIGNED|UNABLE_TO_(GET_ISSUER|VERIFY)/;
const nieAngekommen = (codes: readonly string[]): boolean =>
  codes.some((c) => NIE_ANGEKOMMEN.has(c) || ZERTIFIKAT_CODE.test(c));

/** Pausen vor dem zweiten und dritten Versuch, wenn der Server keine nennt. */
const PAUSEN_MS = [500, 1_500] as const;
/** Laenger warten wir nicht im Aufruf: der Client gibt nach 60 s auf. */
const PAUSE_HOECHSTENS_MS = 10_000;

/** Pause vor Versuch `versuch + 1`, oder undefined = nicht noch einmal. Retry-After: Sekunden oder Datum. */
export function pauseVorVersuch(versuch: number, retryAfter: string | null, jetzt = Date.now()): number | undefined {
  if (versuch >= PAUSEN_MS.length) return undefined;
  const roh = retryAfter?.trim();
  if (!roh) return PAUSEN_MS[versuch];
  const ms = /^\d+$/.test(roh) ? Number(roh) * 1000 : Date.parse(roh) - jetzt;
  if (!Number.isFinite(ms)) return PAUSEN_MS[versuch];
  // Der Server will laenger Ruhe, als wir warten koennen: dann gar nicht mehr fragen.
  return ms > PAUSE_HOECHSTENS_MS ? undefined : Math.max(ms, PAUSEN_MS[versuch]);
}

/**
 * Hat der Server diese Anfrage sicher NICHT ausgefuehrt? 429 und 503 weist er
 * vor der Arbeit ab. Ein 502 mit Retry-After kommt vom Server selbst (die API war
 * bei der Anmeldung weg); ohne den Kopf kommt es vom Proxy, und die Anfrage kann
 * schon gelaufen sein. Ebenso 504.
 */
function sicherNichtAusgefuehrt(res: Response): boolean {
  return res.status === 429 || res.status === 503 || (res.status === 502 && res.headers.has('retry-after'));
}
const VORUEBERGEHEND: ReadonlySet<number> = new Set([429, 502, 503, 504]);

const warteStandard = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });

/**
 * Holt eine Antwort und wartet bei 429, 502, 503 und 504 kurz, wie der Server es
 * sagt. Ein Aufruf, der schon gelaufen sein kann, geht nur ein zweites Mal
 * hinaus, wenn er wiederholbar ist.
 */
async function holeMitGeduld(abruf: () => Promise<Response>, wiederholbar: boolean, warte: (ms: number) => Promise<void>): Promise<Response> {
  for (let versuch = 0; ; versuch++) {
    const res = await abruf();
    if (!VORUEBERGEHEND.has(res.status) || !(wiederholbar || sicherNichtAusgefuehrt(res))) return res;
    const pause = pauseVorVersuch(versuch, res.headers.get('retry-after'));
    if (pause === undefined) return res;
    await res.body?.cancel().catch(() => undefined);
    await warte(pause);
  }
}

/**
 * Schluessel, bei denen Kanal A abgelehnt hat, je sha256(token):instanz.
 * Zehn Minuten gemerkt: so wird ein neuer Schluessel bald wieder probiert,
 * aber nicht jeder Aufruf doppelt bezahlt.
 */
const REMOTE_SPERRE_MS = 10 * 60_000;
const remoteAbgelehnt = new Map<string, number>();

export function remoteSchluessel(token: string, instanzId: string): string {
  return `${createHash('sha256').update(token).digest('hex').slice(0, 32)}:${instanzId}`;
}

function remoteGesperrt(token: string, instanzId: string): boolean {
  const k = remoteSchluessel(token, instanzId);
  const bis = remoteAbgelehnt.get(k);
  if (bis === undefined) return false;
  if (Date.now() > bis) { remoteAbgelehnt.delete(k); return false; }
  return true;
}

export function vergissRemoteSperren(): void { remoteAbgelehnt.clear(); }

let anfrageNummer = 0;

interface JsonRpcAntwort {
  jsonrpc?: string;
  id?: number | string | null;
  result?: { content?: { type: string; text?: string }[]; isError?: boolean };
  error?: { code?: number; message?: string };
}

/** Liest eine JSON-RPC-Antwort aus JSON oder aus einem Text-Strom (SSE). */
export function leseJsonRpcAntwort(rumpf: string, contentType: string, id: number): JsonRpcAntwort | null {
  const kandidaten: unknown[] = [];
  if (contentType.includes('text/event-stream')) {
    for (const block of rumpf.split(/\r?\n\r?\n/)) {
      const daten = block.split(/\r?\n/).filter((z) => z.startsWith('data:')).map((z) => z.slice(5).trimStart()).join('\n');
      if (!daten) continue;
      try { kandidaten.push(JSON.parse(daten)); } catch { /* kein JSON, weiter */ }
    }
  } else {
    try { kandidaten.push(JSON.parse(rumpf)); } catch { return null; }
  }
  const flach = kandidaten.flatMap((k) => (Array.isArray(k) ? k : [k])) as JsonRpcAntwort[];
  // Ohne passende ID zaehlt nur ein Fehler, den der Server keiner Anfrage zuordnen konnte (id null).
  return flach.find((k) => k && k.id === id) ?? flach.find((k) => k && k.error && (k.id === null || k.id === undefined)) ?? null;
}

/**
 * Ruft ein Werkzeug auf dem Remote-MCP-Server auf.
 *
 * Der Server dort ist zustandslos (sessionIdGenerator: undefined, ein frischer
 * Server je Anfrage): ein einzelnes POST mit tools/call genuegt, ohne
 * initialize und ohne Sitzungskennung. Es gibt also keinen Client, der
 * gehalten oder neu verbunden werden muesste. Gehalten wird nur, ob der
 * Schluessel dort abgelehnt wurde.
 *
 * Accept nur application/json: der Server antwortet dann mit einfachem JSON
 * (http-accept.ts). Kein MCP-Protocol-Version-Kopf: ab 2026-07-28 nimmt der
 * Server einen anderen Zweig.
 */
export async function rufeRemoteMcp(
  url: string,
  name: string,
  args: Record<string, unknown>,
  ziel: HttpsZiel,
): Promise<HttpsErgebnis> {
  const fetchFn = ziel.fetchFn ?? fetch;
  if (remoteGesperrt(ziel.token, ziel.instanzId)) {
    throw new RemoteNichtNutzbar('remote MCP rejected this key recently');
  }
  const id = ++anfrageNummer;
  // instance_id muss zum Kopf passen (bereinigeArgumente lehnt sonst ab).
  const argumente: Record<string, unknown> = { ...args, instance_id: ziel.instanzId };
  const wiederholbar = istWiederholbar(name);
  const warte = ziel.warte ?? warteStandard;
  // Ein Schreibaufruf wartet laenger als die Werkzeugfrist des Servers (55 s,
  // remote-strom.ts): dessen klare Antwort ist besser als "ungewiss".
  const frist = ziel.timeoutMs ?? (wiederholbar ? 30_000 : 57_000);
  const anfrage = (): Promise<Response> => fetchFn(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${ziel.token}`,
      'X-Cachly-Instance': ziel.instanzId,
      ...ziel.projektKopf,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: argumente } }),
    signal: AbortSignal.timeout(frist),
  });
  /** Die Antwort ging unterwegs verloren: beim Lesen egal, beim Schreiben ungewiss. */
  const verloren = (grund: string): Error => (wiederholbar ? new RemoteNichtNutzbar(grund) : new RemoteUngewiss(grund));

  const einmal = async (): Promise<JsonRpcAntwort> => {
    let res: Response;
    try {
      res = await holeMitGeduld(anfrage, wiederholbar, warte);
    } catch (err) {
      const grund = `remote MCP unreachable: ${(err as Error).message ?? String(err)}`;
      const codes = ursachenCodes(err);
      if (nieAngekommen(codes)) throw new RemoteNichtNutzbar(grund);
      throw Object.assign(verloren(grund), { frist: codes.includes('TimeoutError') });
    }
    if (res.status === 401 || res.status === 403) {
      remoteAbgelehnt.set(remoteSchluessel(ziel.token, ziel.instanzId), Date.now() + REMOTE_SPERRE_MS);
      throw new RemoteNichtNutzbar(`remote MCP answered ${res.status}`, res.status);
    }
    if (!res.ok) {
      const grund = `remote MCP answered ${res.status}`;
      // Unter 500 und bei einer Abweisung vor der Arbeit ist nichts gelaufen.
      if (res.status < 500 || sicherNichtAusgefuehrt(res)) throw new RemoteNichtNutzbar(grund, res.status);
      throw verloren(grund);
    }
    const rumpf = await res.text().catch(() => null);
    if (rumpf === null) throw verloren('the connection broke before the remote MCP answer was complete');
    const antwort = leseJsonRpcAntwort(rumpf, res.headers.get('content-type') ?? '', id);
    if (!antwort) throw verloren('remote MCP sent no readable answer');
    // Der Server geht neu und beendete den laufenden Aufruf (remote-strom.ts, NEUSTART_TEXT).
    if (antwort.error?.code === -32000) throw verloren(`remote MCP error -32000: ${antwort.error.message ?? ''}`.trim());
    return antwort;
  };

  let antwort: JsonRpcAntwort;
  try {
    antwort = await einmal();
  } catch (err) {
    // Riss die Verbindung mitten in einem lesenden Aufruf (Ausrollen, Proxy), genuegt
    // ein neuer Anlauf. Nach einer Zeitgrenze nicht: das verdoppelte nur das Warten.
    const e = err as RemoteNichtNutzbar & { frist?: boolean };
    if (!wiederholbar || !(e instanceof RemoteNichtNutzbar) || e.status !== undefined || e.frist) throw err;
    await warte(PAUSEN_MS[0]);
    antwort = await einmal();
  }
  if (antwort.error) {
    throw new RemoteNichtNutzbar(`remote MCP error ${antwort.error.code ?? ''}: ${antwort.error.message ?? ''}`.trim());
  }
  const text = (antwort.result?.content ?? []).map((c) => c.text ?? '').join('\n');
  return { text, isError: antwort.result?.isError === true, kanal: 'remote-mcp' };
}

// ── 6. Kanal B: REST-Endpunkte der API ───────────────────────────────────────

/** TopLesson aus instance_handler.go. */
export interface RestLektion {
  topic: string;
  outcome: string;
  recall_count?: number;
  severity?: string;
  tags?: string[];
  what_worked: string;
  ts?: string;
  author?: string;
  file_paths?: string[];
  projekt?: unknown;
}

interface RecallAntwort { recalled_lessons?: number; total_recalls?: number; top_lessons?: RestLektion[] }
interface MemoryAntwort {
  lesson_count?: number;
  context_count?: number;
  topics?: string[];
  context_categories?: { category: string; count: number }[];
  top_lessons?: RestLektion[];
  last_session?: { summary?: string; ts?: string; files_changed?: string[]; lessons_learned?: number; projekt?: unknown } | null;
  notice?: string;
}
interface PredictionsAntwort {
  predictions?: { topic: string; category?: string; confidence?: number; label?: string; evidence?: string[] }[];
}

/** Fehler der REST-API. status steht dabei, damit der Aufrufer 4xx von Netz unterscheidet. */
export class RestFehler extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'RestFehler';
  }
}

async function rest<T>(ziel: HttpsZiel, methode: 'GET' | 'POST', pfad: string, body?: unknown): Promise<T> {
  const fetchFn = ziel.fetchFn ?? fetch;
  // POST /recall liest nur, auch wenn es ein POST ist.
  const wiederholbar = methode === 'GET' || pfad === '/recall';
  const res = await holeMitGeduld(() => fetchFn(`${ziel.apiUrl}/api/v1/instances/${encodeURIComponent(ziel.instanzId)}${pfad}`, {
    method: methode,
    headers: {
      Authorization: `Bearer ${ziel.token}`,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(ziel.timeoutMs ?? 15_000),
  }), wiederholbar, ziel.warte ?? warteStandard);
  const rumpf = await res.text().catch(() => '');
  if (!res.ok) {
    let meldung = rumpf.slice(0, 300);
    try { meldung = (JSON.parse(rumpf) as { error?: string }).error ?? meldung; } catch { /* Text lassen */ }
    throw new RestFehler(`HTTP ${res.status}: ${meldung}`, res.status);
  }
  return (rumpf ? JSON.parse(rumpf) : {}) as T;
}

/** GET /memory ist fuers Dashboard und nennt auch markierte Lektionen. Die Antworten hier gehen an ein Modell: ohne sie. */
async function holeMemory(ziel: HttpsZiel): Promise<MemoryAntwort & { top_lessons: RestLektion[] }> {
  const m = await rest<MemoryAntwort>(ziel, 'GET', '/memory');
  return { ...m, top_lessons: (m.top_lessons ?? []).filter((l) => !istMarkiert(l)) };
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}
function zahl(v: unknown, standard: number, max: number): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n) || n <= 0) return standard;
  return Math.min(Math.floor(n), max);
}
function liste(v: unknown): string[] | undefined {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined;
}

export function formatiereLektionen(lektionen: RestLektion[]): string {
  if (lektionen.length === 0) return '_No matching lessons._';
  return lektionen.map((l, i) => {
    const kopf = [l.outcome, l.severity].filter(Boolean).join(', ');
    const autor = l.author ? ` · 👤 ${l.author}` : '';
    const was = (l.what_worked ?? '').trim();
    return `${i + 1}. **${l.topic}**${kopf ? ` (${kopf})` : ''}${autor}\n   ${was ? was.replace(/\n/g, '\n   ') : '_no fix recorded_'}`;
  }).join('\n');
}

const REST_FUSS = '\n\n_Served over HTTPS :443 (api.cachly.dev REST) because the direct Brain port is blocked._';

/** Baut den LearnRequest (instance_handler.go) aus den Werkzeug-Argumenten. */
export function lernKoerper(name: string, args: Record<string, unknown>): Record<string, unknown> {
  const k: Record<string, unknown> = {
    topic: str(args.topic),
    outcome: str(args.outcome),
    what_worked: str(args.what_worked),
    source: 'mcp-https',
  };
  const wf = str(args.what_failed); if (wf) k.what_failed = wf;
  const ctx = str(args.context); if (ctx) k.context = ctx;
  const sev = str(args.severity); if (sev) k.severity = sev;
  const autor = str(args.author); if (autor) k.author = autor;
  const grund = str(args.grund); if (grund) k.grund = grund;
  const sicht = str(args.visibility); if (sicht) k.visibility = sicht;
  const gruppe = str(args.group); if (gruppe) k.group = gruppe;
  for (const feld of ['tags', 'commands', 'file_paths', 'search_questions'] as const) {
    const l = liste(args[feld]); if (l && l.length) k[feld] = l;
  }
  if (name === 'team_learn' && !k.visibility) k.visibility = 'team';
  return k;
}

/**
 * Schreibtor fuer Kanal B (schreibtor.ts): dieselben Regeln wie auf dem direkten
 * Weg. Geheimnisse und Personendaten werden geschwaerzt, ein Verdacht markiert.
 * Die Stufe der Organisation wird nur gefragt, wenn ueberhaupt Personendaten im
 * Text stehen (strengste Stufe als Probe).
 */
async function durchsSchreibtor<T extends Record<string, unknown>>(ziel: HttpsZiel, felder: T): Promise<EigenerWeg<T>> {
  const vielleicht = schwaerzePersonendatenFelder(felder, STRENG).arten.length > 0;
  const arten = vielleicht
    ? artenFuerStufe(await holePersonendatenStufe(ziel.instanzId, <R>() => rest<R>(ziel, 'GET', '/personendaten-schutz')))
    : [];
  return fuerEigenenSpeicher(felder, arten);
}

/** Felder, die REST nicht kennt: sie gehen ueber Kanal B verloren. */
const LERN_FELDER_OHNE_REST = ['depends_on', 'gilt_fuer', 'ersetzt', 'gilt_ab', 'laeuft_ab', 'frist_vorlauf', 'service', 'service_kind'];

/**
 * Fuehrt ein Werkzeug ueber die REST-API aus. null = dafuer gibt es kein
 * REST-Gegenstueck.
 */
export async function rufeRestFallback(
  name: string,
  args: Record<string, unknown>,
  ziel: HttpsZiel,
): Promise<HttpsErgebnis | null> {
  const ok = (text: string): HttpsErgebnis => ({ text: text + REST_FUSS, isError: false, kanal: 'rest' });

  switch (name) {
    case 'smart_recall':
    case 'brain_search': {
      const query = str(args.query);
      if (!query) return { text: `${name} needs "query".`, isError: true, kanal: 'rest' };
      const a = await rest<RecallAntwort>(ziel, 'POST', '/recall', {
        query, limit: zahl(args.limit, 8, 25), source: 'mcp-https',
      });
      const titel = name === 'smart_recall' ? '🧠 **Smart Recall**' : '🔎 **Brain Search**';
      // brain_search nennt sich "ueber alles" und bleibt es; getrennt wird smart_recall, wie auf dem direkten Weg.
      const bereich = name === 'smart_recall' ? suchBereich(args.scope, { lektionen: a.top_lessons }) : { kontext: null, hinweis: '' };
      const { hier, woanders } = trenne(a.top_lessons ?? [], bereich.kontext, query);
      const anderswo = anderswoZeile([...woanders].flatMap(([projekt, l]) => l.map(({ topic }) => ({ projekt, topic }))));
      const notizen = [bereich.hinweis, anderswo].filter(Boolean).map((n) => `> ${n}`).join('\n');
      return ok(`${titel} for: _"${query}"_\n\n${notizen ? `${notizen}\n\n` : ''}${formatiereLektionen(hier)}`);
    }

    case 'recall_best_solution': {
      const topic = str(args.topic);
      if (!topic) return { text: 'recall_best_solution needs "topic".', isError: true, kanal: 'rest' };
      const a = await rest<RecallAntwort>(ziel, 'POST', '/recall', { query: topic, limit: 5, source: 'mcp-https' });
      const alle = a.top_lessons ?? [];
      const genau = alle.find((l) => l.topic === topic);
      const reihe = genau ? [genau] : alle.slice(0, 3);
      const kopf = genau ? `✅ **Best solution** for \`${topic}\`` : `No lesson stored under exactly \`${topic}\`. Closest matches:`;
      return ok(`${kopf}\n\n${formatiereLektionen(reihe)}`);
    }

    case 'learn_from_attempts':
    case 'team_learn': {
      const tor = await durchsSchreibtor(ziel, lernKoerper(name, args));
      const koerper: Record<string, unknown> = {
        ...tor.felder,
        ...(tor.verdacht.length ? { tags: markiert(tor.felder.tags, tor.verdacht) } : {}),
        projekt: stempelFuer(null, args).projekt ?? null,
      };
      const a = await rest<{ ok?: boolean; topic?: string; room?: string; proposed?: boolean }>(ziel, 'POST', '/learn', koerper);
      const verloren = LERN_FELDER_OHNE_REST.filter((f) => args[f] !== undefined && args[f] !== '');
      const satz = a.proposed
        ? `📝 Lesson \`${a.topic ?? koerper.topic}\` proposed for review (your role needs approval).`
        : `✅ Lesson \`${a.topic ?? koerper.topic}\` saved${a.room ? ` (space: ${a.room})` : ''}.`;
      const hinweis = verloren.length
        ? `\n_Not stored over this channel: ${verloren.join(', ')}. Save again once the direct connection works._`
        : '';
      return ok([satz + hinweis, ...hinweise(tor)].join('\n'));
    }

    case 'team_recall': {
      const topic = str(args.topic);
      const autor = str(args.author).toLowerCase();
      const limit = zahl(args.limit, 10, 25);
      let lektionen: RestLektion[];
      if (topic) {
        lektionen = (await rest<RecallAntwort>(ziel, 'POST', '/recall', { query: topic, limit: 25, source: 'mcp-https' })).top_lessons ?? [];
      } else {
        lektionen = (await holeMemory(ziel)).top_lessons;
      }
      if (autor) lektionen = lektionen.filter((l) => (l.author ?? '').toLowerCase() === autor);
      return ok(`👥 **Team Recall**${topic ? ` for _"${topic}"_` : ''}${autor ? ` by ${args.author}` : ''}\n\n${formatiereLektionen(lektionen.slice(0, limit))}`);
    }

    case 'list_remembered': {
      const m = await rest<MemoryAntwort>(ziel, 'GET', '/memory');
      const kat = str(args.category);
      const kategorien = (m.context_categories ?? []).filter((c) => !kat || c.category === kat);
      const zeilen = kategorien.length
        ? kategorien.map((c) => `• ${c.category}: ${c.count}`).join('\n')
        : '_No stored context entries._';
      return ok(
        `🗂 **Remembered context** (${m.context_count ?? 0} entries, ${m.lesson_count ?? 0} lessons)\n\n${zeilen}\n\n` +
        `_Over REST only the counts per category are available; the entries themselves need the remote MCP channel or the direct connection._`,
      );
    }

    case 'recall_context':
      // Es gibt keinen REST-Endpunkt, der den Inhalt eines Kontext-Eintrags liest.
      return {
        text:
          `recall_context cannot run over the REST channel: the API has no endpoint that reads a stored context entry back. ` +
          `It works over the remote MCP channel (https://mcp.cachly.dev/mcp) or the direct connection.`,
        isError: true,
        kanal: 'rest',
      };

    case 'remember_context': {
      // /context speichert immer in der Kategorie "wip" und ersetzt ":" durch "_".
      // Ein vorangestelltes "wip:" wuerde sonst zu "wip_..." doppelt.
      const key = str(args.key).replace(/^wip:/i, '');
      const content = str(args.content);
      if (!key || !content) return { text: 'remember_context needs "key" and "content".', isError: true, kanal: 'rest' };
      const ttl = zahl(args.ttl, 86_400, 7 * 86_400);
      const tor = await durchsSchreibtor(ziel, { key, content });
      const a = await rest<{ stored?: boolean }>(ziel, 'POST', '/context', { ...tor.felder, ttl });
      if (!a.stored) return { text: 'The Brain did not store the entry (instance not running).', isError: true, kanal: 'rest' };
      return ok([
        `✅ Remembered \`${tor.felder.key}\` as a work-in-progress note (category "wip", ${Math.round(ttl / 3600)} h).`,
        ...hinweise(tor, 'notiz'),
      ].join('\n'));
    }

    case 'brain_predict': {
      const a = await rest<PredictionsAntwort>(ziel, 'GET', '/predictions');
      const vorher = (a.predictions ?? []).slice(0, zahl(args.top_k, 5, 20));
      const zeilen = vorher.length
        ? vorher.map((p, i) => `${i + 1}. **${p.label || p.topic}**${typeof p.confidence === 'number' ? ` (${Math.round(p.confidence * 100)} %)` : ''}`).join('\n')
        : '_No predictions yet: the Brain needs more lessons._';
      return ok(`🔮 **Brain Predict**\n\n${zeilen}\n\n_Over REST the prediction is based on the whole Brain, not on the given context._`);
    }

    case 'session_start': {
      const focus = str(args.focus);
      const m = await holeMemory(ziel);
      let passend: RestLektion[] = [];
      if (focus && !/^auto\b/i.test(focus)) {
        passend = (await rest<RecallAntwort>(ziel, 'POST', '/recall', { query: focus, limit: 5, source: 'mcp-https' })).top_lessons ?? [];
      }
      const teile = [
        `🧠 **Session started** (${m.lesson_count ?? 0} lessons, ${m.context_count ?? 0} context entries)`,
      ];
      if (m.notice) teile.push(`📣 ${m.notice}`);
      const bereich = serverBereich({ workspacePath: args.workspace_path, lektionen: [...passend, ...m.top_lessons] });
      const meistgenutzt = trenne(m.top_lessons, bereich, focus);
      const hier = trenne(passend, bereich, focus).hier;
      if (m.last_session?.summary && trenne([{ projekt: m.last_session.projekt }], bereich, focus).hier.length) {
        teile.push(`**Last session:** ${m.last_session.summary}`);
      }
      if (hier.length) teile.push(`**Relevant for "${focus}":**\n${formatiereLektionen(hier)}`);
      else if (meistgenutzt.hier.length) teile.push(`**Most used lessons:**\n${formatiereLektionen(meistgenutzt.hier.slice(0, 5))}`);
      if (meistgenutzt.woanders.size) teile.push(fremdHinweis(meistgenutzt.woanders));
      return ok(teile.join('\n\n'));
    }

    default:
      return null;
  }
}

// ── 7. Beide Kanaele zusammen ────────────────────────────────────────────────

/**
 * Fuehrt ein Werkzeug ueber 443 aus: erst Kanal A (Remote-MCP), dann Kanal B
 * (REST). null = kein Kanal kann dieses Werkzeug.
 *
 * Ein Werkzeugfehler von Kanal A (isError in der Antwort) ist eine echte
 * Antwort und wird nicht ueber Kanal B wiederholt. Nur wenn Kanal A gar nicht
 * nutzbar ist (Netz, 401, 5xx, Protokollfehler), kommt Kanal B dran.
 *
 * Ausnahme: ein Schreibaufruf, dessen Antwort verloren ging (RemoteUngewiss).
 * Bis 0.14.78 lief er still noch einmal ueber REST und speicherte doppelt.
 */
export async function fuehreUeberHttpsAus(
  name: string,
  args: Record<string, unknown>,
  ziel: HttpsZiel,
  einstellung: TransportEinstellung,
): Promise<HttpsErgebnis | null> {
  let remoteGrund = '';
  if (einstellung.remoteMcpUrl && istRemoteErlaubt(name)) {
    try {
      return await rufeRemoteMcp(einstellung.remoteMcpUrl, name, args, ziel);
    } catch (err) {
      if (err instanceof RemoteUngewiss) {
        return { text: ungewissText(name, err.message), isError: true, kanal: 'remote-mcp' };
      }
      if (!(err instanceof RemoteNichtNutzbar)) throw err;
      remoteGrund = err.message;
    }
  }
  if (!REST_WERKZEUGE.has(name)) {
    if (remoteGrund) {
      return {
        text: `cachly could not run "${name}" over HTTPS :443 (${remoteGrund}). The direct Brain port is blocked on this network.`,
        isError: true,
        kanal: 'remote-mcp',
      };
    }
    return null;
  }
  try {
    return await rufeRestFallback(name, args, ziel);
  } catch (err) {
    const status = err instanceof RestFehler ? err.status : 0;
    const warum = (err as Error).message ?? String(err);
    if (!istWiederholbar(name) && (status === 0 || status >= 500) && status !== 503 && !nieAngekommen(ursachenCodes(err))) {
      return { text: ungewissText(name, `REST API: ${warum}`), isError: true, kanal: 'rest' };
    }
    return {
      text:
        `cachly could not run "${name}" over HTTPS :443. ` +
        (remoteGrund ? `Remote MCP: ${remoteGrund}. ` : '') +
        `REST API: ${warum}.` +
        (status === 401 || status === 403 ? ' Your API key was not accepted: run `npx -y @cachly-dev/mcp-server@latest setup` to sign in again.' : ''),
      isError: true,
      kanal: 'rest',
    };
  }
}
