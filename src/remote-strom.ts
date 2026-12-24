/**
 * Haltbarkeit des Remote-Transports (Streamable HTTP, mcp.cachly.dev).
 *
 * ── Der Anlass (23.12.2026) ─────────────────────────────────────────────────
 *
 * Clients meldeten "SSE stream ended without a response", HTTP/2 INTERNAL_ERROR
 * und Haenger. Gemessen am echten Prozess gegen eine Attrappen-API:
 *
 *   1. Ein langsames Werkzeug schickte zwischen Kopf und Antwort KEIN Byte
 *      (24 s Stille). Jeder Proxy mit Leerlaufgrenze kappt so einen Strom.
 *   2. SIGTERM (jedes Ausrollen) beendete den Prozess sofort: die Verbindung
 *      riss 39 ms spaeter ab, der Client bekam nie eine Antwort.
 *   3. GET /mcp oeffnete einen Strom, der nie etwas liefert (der Server ist
 *      zustandslos) und den der naechste Proxy irgendwann hart beendet.
 *   4. Node schloss ruhende Verbindungen nach 6 s, Caddy verwendet sie bis zu
 *      2 min wieder. Trifft beides zusammen, stirbt ein POST mit EOF; Go
 *      wiederholt ein POST dann nicht.
 *
 * Diese Datei haelt die Teile, die sich ohne index.ts pruefen lassen.
 */
import type { Server as HttpServer, ServerResponse } from 'node:http';

function zahlAus(name: string, vorgabe: number, min: number, max: number, env: Record<string, string | undefined>): number {
  const roh = env[name];
  if (roh === undefined || roh.trim() === '') return vorgabe;
  const n = Number(roh);
  return Number.isInteger(n) && n >= min && n <= max ? n : vorgabe;
}

type Umgebung = Record<string, string | undefined>;

/** Abstand der Lebenszeichen auf einem Antwortstrom. Weit unter ueblichen Grenzen (60 bis 100 s). */
export const stromHerzMs = (env: Umgebung = process.env): number => zahlAus('CACHLY_STROM_HERZ_MS', 15_000, 100, 60_000, env);

/**
 * Harte Frist je Werkzeugaufruf im HTTP-Modus. 55 s: das MCP-SDK der Clients gibt
 * nach 60 s auf. Unsere klare Meldung soll vorher da sein.
 */
export const werkzeugFristMs = (env: Umgebung = process.env): number => zahlAus('CACHLY_WERKZEUG_FRIST_MS', 55_000, 1_000, 600_000, env);

/**
 * So lange duerfen offene Anfragen nach SIGTERM fertig werden. Muss unter
 * stop_grace_period in docker-compose.yml bleiben (40 s, danach laufen noch bis 6 s
 * Schlussarbeiten), sonst kommt SIGKILL zuerst (scripts/__tests__/herunterfahren-fristen.test.mjs).
 */
export const abgangFristMs = (env: Umgebung = process.env): number => zahlAus('CACHLY_ABGANG_FRIST_MS', 20_000, 0, 120_000, env);

/** Laenger als Caddys Leerlaufgrenze zum Upstream (Vorgabe 2 min): dann schliesst Caddy, nie wir. */
export const KEEP_ALIVE_MS = 125_000;

export function werkzeugFristText(name: string, ms: number): string {
  return `⚠️ ${name} did not finish within ${Math.round(ms / 1000)} s, so the server answered instead of keeping the connection open. `
    + 'It may still complete in the background. Reading tools: just call it again. Writing tools: check first whether the entry is already there.';
}

export const NEUSTART_TEXT = 'The cachly MCP server is restarting and could not finish this request. '
  + 'Your Brain is fine. Send the request again; for a write, check first whether it already arrived.';

/**
 * Schickt alle `ms` eine SSE-Kommentarzeile, solange `res` ein offener
 * Ereignisstrom ist. Kommentare gehoeren zum SSE-Standard, Clients ueberlesen sie.
 *
 * Sicher zwischen den Schreibvorgaengen des SDK: es schreibt jedes Ereignis in
 * einem Stueck samt Leerzeile, wir landen also immer an einer Ereignisgrenze.
 * Einfache JSON-Antworten bleiben unberuehrt (der Typ steht erst bei writeHead fest).
 */
export function halteStromWach(res: ServerResponse, ms: number = stromHerzMs()): void {
  let uhr: ReturnType<typeof setInterval> | undefined;
  const aus = (): void => { if (uhr) clearInterval(uhr); uhr = undefined; };
  const roh = res.writeHead.bind(res) as (...a: unknown[]) => ServerResponse;
  res.writeHead = ((...a: unknown[]) => {
    const koepfe = a.find((x): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)) ?? {};
    const typ = Object.entries(koepfe).find(([k]) => k.toLowerCase() === 'content-type')?.[1] ?? res.getHeader('content-type');
    if (!uhr && String(typ ?? '').includes('text/event-stream')) {
      // nginx vor einem selbst betriebenen Server puffert sonst den ganzen Strom.
      res.setHeader('X-Accel-Buffering', 'no');
      uhr = setInterval(() => {
        if (res.writableEnded || res.destroyed) return aus();
        // Liest der Client nicht, nichts nachschieben: sonst waechst nur der Puffer.
        if (!res.writableNeedDrain) res.write(': ping\n\n');
      }, ms);
      uhr.unref();
    }
    return roh(...a);
  }) as ServerResponse['writeHead'];
  res.once('close', aus);
  res.once('finish', aus);
}

/** Eine laufende Anfrage. `beende` antwortet dem Client, wenn der Server nicht mehr warten kann. */
export interface Lauf { beende: () => unknown }

/**
 * Geordneter Abgang: keine neuen Verbindungen, offene Anfragen fertig machen,
 * den Rest mit einer klaren Antwort beenden. Kein Client sieht einen Strom ohne Antwort.
 */
export class Abgang {
  private readonly laeufe = new Map<Lauf, ServerResponse>();
  private gang: Promise<number> | undefined;
  private leer: (() => void) | undefined;

  get laeuft(): boolean { return this.gang !== undefined; }
  get offen(): number { return this.laeufe.size; }

  beginne(res: ServerResponse, beende: () => unknown): Lauf {
    const lauf: Lauf = { beende };
    this.laeufe.set(lauf, res);
    // Beim Abgang soll der Proxy diese Verbindung nicht wiederverwenden.
    if (this.laeuft && !res.headersSent) res.setHeader('Connection', 'close');
    res.once('close', () => {
      this.laeufe.delete(lauf);
      if (this.laeufe.size === 0) this.leer?.();
    });
    return lauf;
  }

  private warteLeer(ms: number): Promise<void> {
    if (this.laeufe.size === 0) return Promise.resolve();
    return new Promise((fertig) => {
      const uhr = setTimeout(fertig, ms);
      this.leer = () => { clearTimeout(uhr); fertig(); };
    });
  }

  /**
   * Mehrfacher Aufruf (zweites Signal) wartet auf denselben Abgang. Wirft nie.
   * Liefert, wie viele Anfragen in der Frist nicht fertig wurden.
   */
  gehe(server: Pick<HttpServer, 'close'> & Partial<Pick<HttpServer, 'closeIdleConnections'>>, fristMs: number = abgangFristMs()): Promise<number> {
    this.gang ??= (async () => {
      server.close();
      // Ueber eine offene Verbindung koennte der Proxy weiter Anfragen schicken, bis der
      // Prozess mitten darin endet: nach der laufenden Antwort ist auf jeder Schluss.
      for (const res of this.laeufe.values()) if (!res.headersSent) res.setHeader('Connection', 'close');
      const leerlauf = setInterval(() => server.closeIdleConnections?.(), 50);
      await this.warteLeer(fristMs);
      const offen = [...this.laeufe.keys()];
      for (const l of offen) {
        try { await l.beende(); } catch { /* dieser Client ist schon weg */ }
      }
      await this.warteLeer(1_000);
      clearInterval(leerlauf);
      return offen.length;
    })();
    return this.gang;
  }
}

/** Ab diesem Anteil der Heap-Grenze steht der Absturz bevor. smart_recall drosselt schon ab 70 % (speicher-wache.ts). */
export const HEILUNG_SCHWELLE = 0.92;

/**
 * Selbstheilung: Bleibt der Heap `mal` Pruefungen in Folge ueber der Schwelle,
 * geht der Prozess geordnet, bevor V8 ihn mitten in fremden Anfragen beendet
 * (Vorfall 21.12.2026). Docker startet ihn neu, der zweite Container traegt solange.
 */
export function starteSelbstheilung(opt: {
  knapp: () => boolean; heile: () => void; taktMs?: number; mal?: number;
}): () => void {
  const mal = opt.mal ?? 3;
  let folge = 0;
  const uhr = setInterval(() => {
    folge = opt.knapp() ? folge + 1 : 0;
    if (folge >= mal) { clearInterval(uhr); opt.heile(); }
  }, opt.taktMs ?? 10_000);
  uhr.unref();
  return () => clearInterval(uhr);
}
