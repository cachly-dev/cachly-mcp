/**
 * Pruefstand fuer den Remote-Server: der ECHTE Prozess (src/index.ts mit PORT)
 * gegen eine Attrappen-API auf dieser Maschine. Kein Import aus dem Produktcode,
 * damit dieselben Proben auch gegen einen alten Stand laufen.
 */
import { createServer, request, type Agent, type IncomingMessage, type ServerResponse } from 'node:http';
import { spawn, type ChildProcess } from 'node:child_process';
import { connect, createServer as tcpServer, type AddressInfo, type Server as TcpServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const tsx = fileURLToPath(new URL('../../../node_modules/tsx/dist/cli.mjs', import.meta.url));
const einstieg = fileURLToPath(new URL('../../index.ts', import.meta.url));

export const SCHLUESSEL = 'cky_live_AAAAAAAAAAAAAAAAAAAAAAAA';
export const INSTANZ = '11111111-1111-4111-8111-111111111111';
export const BEIDE = 'application/json, text/event-stream';

/** Eigene Behandlung einer API-Anfrage; true = beantwortet (oder absichtlich haengen gelassen). */
export type ApiHaken = (req: IncomingMessage, res: ServerResponse, rumpf: string) => boolean;

export interface Pruefstand {
  port: number;
  kind: ChildProcess;
  /** Alle Aufrufe an die Attrappen-API, als "METHODE /pfad". */
  apiAufrufe: string[];
  setzeHaken(h: ApiHaken | undefined): void;
  stderr(): string;
  /** Exit-Code, sobald der Prozess endet. */
  ende: Promise<number | null>;
  stopp(): Promise<void>;
}

const lausche = async (s: { listen: (p: number, h: string, f: () => void) => unknown; address: () => unknown }, port = 0): Promise<number> => {
  await new Promise<void>((r) => { s.listen(port, '127.0.0.1', r); });
  return (s.address() as AddressInfo).port;
};

/**
 * Leitung zum echten Valkey, fest auf Datenbank `db`. Andere Testdateien pruefen und
 * leeren Datenbank 0 desselben Speichers; hier stoert keiner den anderen.
 */
export async function valkeyLeitung(adresse: string, db: number, festerPort = 0): Promise<{ port: number; zu: () => void }> {
  const ziel = new URL(adresse);
  const offen = new Set<Socket>();
  const s: TcpServer = tcpServer((ein) => {
    const aus = connect(Number(ziel.port || 6379), ziel.hostname);
    offen.add(ein); offen.add(aus);
    aus.write(`SELECT ${db}\r\n`);
    aus.once('data', (d: Buffer) => {
      const rest = d.subarray('+OK\r\n'.length);
      if (rest.length) ein.write(rest);
      aus.pipe(ein); ein.pipe(aus);
    });
    for (const [a, b] of [[ein, aus], [aus, ein]] as const) {
      a.on('error', () => b.destroy());
      a.on('close', () => { offen.delete(a); b.destroy(); });
    }
  });
  const port = await lausche(s, festerPort);
  return { port, zu: () => { s.close(); for (const o of offen) o.destroy(); } };
}

export async function startePruefstand(opt: { env?: Record<string, string>; valkeyPort?: number } = {}): Promise<Pruefstand> {
  let haken: ApiHaken | undefined;
  const apiAufrufe: string[] = [];
  const post: Record<string, unknown>[] = [];
  const api = createServer((req, res) => {
    const teile: Buffer[] = [];
    req.on('data', (d: Buffer) => teile.push(d));
    req.on('end', () => {
      const rumpf = Buffer.concat(teile).toString('utf8');
      apiAufrufe.push(`${req.method} ${req.url}`);
      if (haken?.(req, res, rumpf)) return;
      const antworte = (status: number, daten: unknown): void => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(daten));
      };
      if (req.headers.authorization !== `Bearer ${SCHLUESSEL}`) return antworte(401, { error: 'unauthorized' });
      const pfad = (req.url ?? '').split('?')[0];
      const inst = { id: INSTANZ, name: 'probe', status: 'running', tier: 'pro', host: '127.0.0.1', port: opt.valkeyPort ?? 9 };
      const basis = `/api/v1/instances/${INSTANZ}`;
      if (pfad === '/api/v1/instances') return antworte(200, { data: [inst] });
      if (pfad === basis) return antworte(200, inst);
      if (pfad === `${basis}/connection`) return antworte(200, { host: '127.0.0.1', port: opt.valkeyPort ?? 9, password: '', tls_enabled: false });
      if (pfad === `${basis}/role`) return antworte(200, { role: 'owner' });
      if (pfad === `${basis}/postfach` && req.method === 'POST') {
        const b = JSON.parse(rumpf) as { an: string; von: string; text: string };
        const topic = `inbox:${b.an}:2026-12-23-probe-${post.length + 1}`;
        post.push({ id: `n${post.length + 1}`, topic, author: b.von, what_worked: b.text, erstellt: new Date().toISOString(), tags: [`for-${b.an}`, `from-${b.von}`] });
        return antworte(200, { ok: true, topic });
      }
      if (pfad === `${basis}/postfach`) {
        const an = new URL(req.url ?? '', 'http://x').searchParams.get('an');
        return antworte(200, { nachrichten: post.filter((n) => String(n.topic).startsWith(`inbox:${an}:`)) });
      }
      if (pfad === `${basis}/postfach/quittung`) return antworte(200, { ok: true });
      return antworte(404, { error: 'not found' });
    });
  });
  const apiPort = await lausche(api);
  const frei = createServer();
  const port = await lausche(frei);
  await new Promise<void>((r) => { frei.close(() => r()); });

  const kind = spawn(process.execPath, [tsx, einstieg], {
    env: {
      ...process.env,
      HOME: tmpdir(), USERPROFILE: tmpdir(),
      CACHLY_UPDATE_CHECK: 'false', CACHLY_NO_TELEMETRY: '1',
      PORT: String(port), CACHLY_API_URL: `http://127.0.0.1:${apiPort}`,
      CACHLY_JWT: '', CACHLY_BRAIN_INSTANCE_ID: '', CACHLY_PROFILE: '', CACHLY_ALLE_WERKZEUGE: '',
      MCP_OAUTH_RESOURCE: 'https://mcp.example.test/mcp', MCP_OAUTH_ISSUER: 'http://127.0.0.1:9/realms/test',
      ...opt.env,
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let stderr = '';
  kind.stderr!.on('data', (d: Buffer) => { stderr += d.toString(); });
  const ende = new Promise<number | null>((r) => { kind.on('exit', (c) => r(c)); });
  const bis = Date.now() + 45_000;
  for (;;) {
    try { if ((await frage(port, 'GET', '/health', {})).status === 200) break; } catch { /* noch nicht da */ }
    if (Date.now() > bis) { kind.kill('SIGKILL'); throw new Error(`Server startete nicht: ${stderr.slice(0, 500)}`); }
    await new Promise((r) => setTimeout(r, 100));
  }
  return {
    port, kind, apiAufrufe, ende,
    setzeHaken: (h) => { haken = h; },
    stderr: () => stderr,
    async stopp() {
      kind.kill('SIGKILL');
      await ende;
      api.closeAllConnections();
      await new Promise<void>((r) => { api.close(() => r()); });
    },
  };
}

export interface Antwort {
  status: number;
  koepfe: IncomingMessage['headers'];
  text: string;
  /** Jedes Stueck mit seiner Ankunftszeit (ms seit Absenden). */
  stuecke: { nach: number; text: string }[];
  ms: number;
  /** Verbindung brach ab, bevor die Antwort vollstaendig war. */
  abgerissen: boolean;
}

export function frage(
  port: number, methode: string, pfad: string, koepfe: Record<string, string>, rumpf?: unknown, agent?: Agent, abbruchMs?: number,
): Promise<Antwort> {
  return new Promise((ok, fehler) => {
    const t0 = Date.now();
    const body = rumpf === undefined ? undefined : typeof rumpf === 'string' ? rumpf : JSON.stringify(rumpf);
    const r = request({
      host: '127.0.0.1', port, method: methode, path: pfad, agent,
      headers: { ...koepfe, ...(body !== undefined ? { 'Content-Length': Buffer.byteLength(body) } : {}) },
    }, (res) => {
      const a: Antwort = { status: res.statusCode ?? 0, koepfe: res.headers, text: '', stuecke: [], ms: 0, abgerissen: false };
      res.on('data', (c: Buffer) => { a.text += c.toString(); a.stuecke.push({ nach: Date.now() - t0, text: c.toString() }); });
      res.on('error', () => { a.abgerissen = true; });
      res.on('close', () => { a.ms = Date.now() - t0; if (!res.complete) a.abgerissen = true; ok(a); });
    });
    if (abbruchMs) setTimeout(() => r.destroy(new Error('Probe: Frist')), abbruchMs).unref();
    r.on('error', fehler);
    r.end(body);
  });
}

/** Die JSON-RPC-Antwort mit dieser ID, aus einfachem JSON oder aus dem Ereignisstrom. */
export function rpc(a: Antwort, id: unknown): { result?: { content?: { text: string }[]; isError?: boolean; [k: string]: unknown }; error?: { code: number; message: string }; id: unknown } | undefined {
  const texte = String(a.koepfe['content-type'] ?? '').includes('event-stream')
    ? a.text.split('\n').filter((z) => z.startsWith('data:')).map((z) => z.slice(5))
    : [a.text];
  return texte.map((t) => { try { return JSON.parse(t); } catch { return undefined; } }).flat().find((m) => m && m.id === id);
}

export const KOPF = { 'Content-Type': 'application/json', Accept: BEIDE, Authorization: `Bearer ${SCHLUESSEL}`, 'MCP-Protocol-Version': '2025-06-18' };

export function werkzeug(p: Pruefstand, name: string, args: Record<string, unknown>, id: number | string = 1, koepfe: Record<string, string> = KOPF): Promise<Antwort> {
  return frage(p.port, 'POST', '/mcp', koepfe, { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
}
