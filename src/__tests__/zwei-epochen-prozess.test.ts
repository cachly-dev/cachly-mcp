import { createServer, type Server as HttpServer } from 'node:http';
import { spawn, type ChildProcess } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * ABNAHME: Der Server spricht BEIDE Protokoll-Epochen (MCP 2026-07-28).
 *
 *   - alt: initialize-Handschlag (bis 2025-11-25) — muss unveraendert bleiben;
 *   - neu: zustandslos, Version und Client-Faehigkeiten in `_meta` jeder Anfrage,
 *     `server/discover` Pflicht, `resultType` in jedem Ergebnis.
 *
 * Der Server laeuft als echter Prozess (stdio und HTTP), der Test spricht rohes
 * JSON-RPC. Bewusst KEIN Import aus dem Produktcode: so laesst sich dieselbe
 * Datei gegen den alten Stand legen (Gegenprobe), und sie wird dort rot.
 *
 * Quelle der Regeln: modelcontextprotocol.io/specification/2026-07-28
 * (versioning, server/discover, transports/stdio, transports/streamable-http).
 */

const NEU = '2026-07-28';
const META = {
  'io.modelcontextprotocol/protocolVersion': NEU,
  'io.modelcontextprotocol/clientCapabilities': {},
  'io.modelcontextprotocol/clientInfo': { name: 'abnahme-neu', version: '1' },
};
const SERVER_INFO = 'io.modelcontextprotocol/serverInfo';
/** Ein Werkzeugaufruf, der ohne Anmeldung und ohne Netz antwortet: der Verteiler beschreibt ein Werkzeug. */
const WERKZEUG_OHNE_NETZ = { name: 'cachly_tool', arguments: { tool: 'smart_recall', describe: true } };

const tsx = fileURLToPath(new URL('../../node_modules/tsx/dist/cli.mjs', import.meta.url));
const einstieg = fileURLToPath(new URL('../index.ts', import.meta.url));
const ruhig = {
  CACHLY_UPDATE_CHECK: 'false',
  CACHLY_NO_TELEMETRY: '1',
  HOME: process.env.TEMP ?? process.env.TMPDIR ?? '/tmp',
  USERPROFILE: process.env.TEMP ?? process.env.TMPDIR ?? '/tmp',
};

// Rohes JSON vom Draht: die Tests greifen tief hinein und pruefen jeden Wert selbst.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Lose = any;
type Antwort = { id?: unknown; result?: Record<string, Lose>; error?: { code: number; message: string; data?: Lose } };

/** Startet den Server auf stdio, schickt alle Zeilen, sammelt die Antworten nach id. */
async function stdio(zeilen: unknown[], erwartet: number): Promise<Map<unknown, Antwort>> {
  const kind = spawn(process.execPath, [tsx, einstieg], {
    // Kein Netz: die API-Adresse zeigt ins Leere auf diesem Rechner.
    env: { ...process.env, ...ruhig, CACHLY_JWT: '', CACHLY_BRAIN_INSTANCE_ID: '', CACHLY_API_URL: 'http://127.0.0.1:9' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const antworten = new Map<unknown, Antwort>();
  let puffer = '';
  kind.stdout.on('data', (c: Buffer) => {
    puffer += c.toString();
    let nl;
    while ((nl = puffer.indexOf('\n')) >= 0) {
      const z = puffer.slice(0, nl).trim();
      puffer = puffer.slice(nl + 1);
      if (!z.startsWith('{')) continue;
      try {
        const j = JSON.parse(z) as Antwort;
        if (j.id !== undefined) antworten.set(j.id, j);
      } catch { /* Teilzeile */ }
    }
  });
  kind.stdin.write(zeilen.map((z) => JSON.stringify(z)).join('\n') + '\n');
  const bis = Date.now() + 45_000;
  while (antworten.size < erwartet && Date.now() < bis) await new Promise((r) => setTimeout(r, 100));
  kind.kill();
  return antworten;
}

describe('stdio: alter Weg (initialize) bleibt unveraendert', () => {
  let a: Map<unknown, Antwort>;
  beforeAll(async () => {
    a = await stdio([
      { jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'abnahme-alt', version: '1' } } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
      { jsonrpc: '2.0', id: 2, method: 'resources/list', params: {} },
      { jsonrpc: '2.0', id: 3, method: 'ping', params: {} },
      { jsonrpc: '2.0', id: 4, method: 'tools/call', params: WERKZEUG_OHNE_NETZ },
    ], 5);
  }, 60_000);

  it('initialize handelt 2025-06-18 aus und nennt den Server', () => {
    expect(a.get(0)?.result?.protocolVersion).toBe('2025-06-18');
    expect(a.get(0)?.result?.serverInfo?.name).toBe('cachly-mcp');
  });

  it('Ergebnisse tragen KEINE Felder der neuen Epoche', () => {
    for (const id of [1, 2, 4]) {
      const r = a.get(id)?.result;
      expect(r, `Antwort ${id} fehlt`).toBeDefined();
      expect(r).not.toHaveProperty('resultType');
      expect(r).not.toHaveProperty('ttlMs');
      expect(r).not.toHaveProperty('cacheScope');
      expect(r).not.toHaveProperty('_meta');
    }
    expect(a.get(1)?.result?.tools?.length).toBeGreaterThan(5);
  });

  it('ping lebt im alten Weg weiter', () => {
    expect(a.get(3)?.result).toEqual({});
  });
});

describe('stdio: neuer Weg (2026-07-28), ohne initialize', () => {
  let a: Map<unknown, Antwort>;
  beforeAll(async () => {
    a = await stdio([
      { jsonrpc: '2.0', id: 'd', method: 'server/discover', params: { _meta: META } },
      { jsonrpc: '2.0', id: 'l', method: 'tools/list', params: { _meta: META } },
      { jsonrpc: '2.0', id: 'c', method: 'tools/call', params: { ...WERKZEUG_OHNE_NETZ, _meta: META } },
      { jsonrpc: '2.0', id: 'p', method: 'prompts/list', params: { _meta: META } },
      { jsonrpc: '2.0', id: 'v', method: 'tools/list', params: { _meta: { ...META, 'io.modelcontextprotocol/protocolVersion': '2099-01-01' } } },
      { jsonrpc: '2.0', id: 'm', method: 'tools/list', params: { _meta: { 'io.modelcontextprotocol/protocolVersion': NEU } } },
      { jsonrpc: '2.0', id: 'ping', method: 'ping', params: { _meta: META } },
      { jsonrpc: '2.0', id: 'init', method: 'initialize', params: { protocolVersion: NEU, capabilities: {}, clientInfo: { name: 'x', version: '1' }, _meta: META } },
    ], 8);
  }, 60_000);

  it('server/discover nennt 2026-07-28, die Faehigkeiten und den Server', () => {
    const r = a.get('d');
    expect(r?.error, JSON.stringify(r?.error)).toBeUndefined();
    expect(r?.result?.resultType).toBe('complete');
    expect(r?.result?.supportedVersions).toEqual([NEU]);
    expect(r?.result?.capabilities?.tools).toBeDefined();
    expect(r?.result?._meta?.[SERVER_INFO]?.name).toBe('cachly-mcp');
    expect(typeof r?.result?.ttlMs).toBe('number');
    expect(['public', 'private']).toContain(r?.result?.cacheScope);
  });

  it('tools/list ohne initialize: Werkzeuge mit resultType, ttlMs, cacheScope', () => {
    const r = a.get('l')?.result;
    expect(r?.tools?.length).toBeGreaterThan(5);
    expect(r?.resultType).toBe('complete');
    expect(typeof r?.ttlMs).toBe('number');
    expect(['public', 'private']).toContain(r?.cacheScope);
    expect(r?._meta?.[SERVER_INFO]?.name).toBe('cachly-mcp');
  });

  it('tools/call ohne initialize: Ergebnis mit resultType', () => {
    expect(a.get('c')?.result?.resultType).toBe('complete');
    expect(a.get('c')?.result?.isError).toBeUndefined();
    expect(a.get('c')?.result?.content?.[0]?.text).toContain('smart_recall');
    expect(a.get('p')?.result?.resultType).toBe('complete');
  });

  it('unbekannte Version: -32022 mit der Liste der unterstuetzten Versionen', () => {
    expect(a.get('v')?.error?.code).toBe(-32022);
    expect(a.get('v')?.error?.data?.supported).toEqual([NEU]);
    expect(a.get('v')?.error?.data?.requested).toBe('2099-01-01');
  });

  it('fehlende Client-Faehigkeiten: -32602 statt stiller Annahme', () => {
    expect(a.get('m')?.error?.code).toBe(-32602);
  });

  it('ping und initialize gibt es in der neuen Epoche nicht (-32601)', () => {
    expect(a.get('ping')?.error?.code).toBe(-32601);
    expect(a.get('init')?.error?.code).toBe(-32601);
  });
});

// ── HTTP-Modus (Remote-MCP) ──────────────────────────────────────────────────

const KEY_A = 'cky_live_AAAAAAAAAAAAAAAAAAAAAAAA';
const INST_1 = '11111111-1111-4111-8111-111111111111';

describe('HTTP: beide Epochen auf einem Endpunkt', () => {
  let api: HttpServer;
  let kind: ChildProcess;
  let base = '';
  let stderr = '';

  beforeAll(async () => {
    // Attrappe der cachly-API: KEY_A darf INST_1 oeffnen.
    api = createServer((req, res) => {
      res.setHeader('Content-Type', 'application/json');
      if (req.headers.authorization !== `Bearer ${KEY_A}`) { res.writeHead(401); res.end('{"error":"unauthorized"}'); return; }
      if (req.url === '/api/v1/instances') { res.end(JSON.stringify({ data: [{ id: INST_1, status: 'running' }] })); return; }
      if (req.url === `/api/v1/instances/${INST_1}`) { res.end(JSON.stringify({ id: INST_1, status: 'running' })); return; }
      res.writeHead(403); res.end('{"error":"forbidden"}');
    });
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    const apiPort = (api.address() as AddressInfo).port;

    const frei = createServer();
    await new Promise<void>((r) => frei.listen(0, '127.0.0.1', r));
    const port = (frei.address() as AddressInfo).port;
    await new Promise<void>((r) => frei.close(() => r()));

    kind = spawn(process.execPath, [tsx, einstieg], {
      env: {
        ...process.env,
        ...ruhig,
        PORT: String(port),
        CACHLY_API_URL: `http://127.0.0.1:${apiPort}`,
        CACHLY_JWT: '',
        CACHLY_BRAIN_INSTANCE_ID: '',
        MCP_OAUTH_RESOURCE: 'https://mcp.example.test/mcp',
        MCP_OAUTH_ISSUER: `http://127.0.0.1:${apiPort}/realms/test`,
      },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    kind.stderr!.on('data', (d: Buffer) => { stderr += d.toString(); });
    base = `http://127.0.0.1:${port}`;
    const bis = Date.now() + 45_000;
    for (;;) {
      try { if ((await fetch(`${base}/health`)).ok) break; } catch { /* noch nicht da */ }
      if (Date.now() > bis) throw new Error(`Server startete nicht. stderr: ${stderr.slice(0, 500)}`);
      await new Promise((r) => setTimeout(r, 200));
    }
  }, 60_000);

  afterAll(async () => {
    kind?.kill();
    await new Promise<void>((r) => api.close(() => r()));
  });

  const ANNAHME = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };

  /**
   * Ein POST der neuen Epoche mit allen Pflichtkoepfen (die sich einzeln ueberschreiben lassen).
   * Seit 21.12.2026 mit Schluessel: ohne Kopf bekommt jede Anfrage 401.
   */
  async function neu(methode: string, params: Record<string, unknown>, koepfe: Record<string, string | undefined> = {}, id: number | 'ohne' = 1) {
    const name = typeof params.name === 'string' ? params.name : undefined;
    const alle: Record<string, string | undefined> = {
      ...ANNAHME, Authorization: `Bearer ${KEY_A}`, 'MCP-Protocol-Version': NEU, 'Mcp-Method': methode, ...(name ? { 'Mcp-Name': name } : {}), ...koepfe,
    };
    const r = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: Object.fromEntries(Object.entries(alle).filter(([, w]) => w !== undefined)) as Record<string, string>,
      body: JSON.stringify(id === 'ohne' ? { jsonrpc: '2.0', method: methode, params: { ...params, _meta: META } } : { jsonrpc: '2.0', id, method: methode, params: { ...params, _meta: META } }),
    });
    const text = await r.text();
    return { status: r.status, typ: r.headers.get('content-type') ?? '', text, json: text ? (JSON.parse(text) as Antwort) : undefined };
  }

  /** Ein POST der alten Epoche, wie ihn das SDK v1 kennt. */
  async function alt(methode: string, params: unknown, koepfe: Record<string, string> = {}) {
    const r = await fetch(`${base}/mcp`, {
      method: 'POST', headers: { ...ANNAHME, Authorization: `Bearer ${KEY_A}`, ...koepfe }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: methode, params }),
    });
    const text = await r.text();
    const zeile = text.split('\n').find((l) => l.startsWith('data:'));
    return { status: r.status, json: JSON.parse(zeile ? zeile.slice(5) : text) as Antwort };
  }

  it('alt: initialize und tools/list laufen wie bisher, ohne Felder der neuen Epoche', async () => {
    const init = await alt('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'abnahme-alt', version: '1' } });
    expect(init.status).toBe(200);
    expect(init.json.result?.protocolVersion).toBe('2025-06-18');
    const liste = await alt('tools/list', {}, { 'MCP-Protocol-Version': '2025-06-18' });
    expect(liste.status).toBe(200);
    expect(liste.json.result?.tools?.length).toBeGreaterThan(5);
    expect(liste.json.result).not.toHaveProperty('resultType');
  });

  it('neu: server/discover, 200, JSON, 2026-07-28', async () => {
    const r = await neu('server/discover', {});
    expect(r.status).toBe(200);
    expect(r.typ).toContain('application/json');
    expect(r.json?.result?.resultType).toBe('complete');
    expect(r.json?.result?.supportedVersions).toEqual([NEU]);
    expect(r.json?.result?._meta?.[SERVER_INFO]?.name).toBe('cachly-mcp');
  });

  it('neu: tools/list mit resultType, ttlMs, cacheScope', async () => {
    const r = await neu('tools/list', {});
    expect(r.status).toBe(200);
    expect(r.json?.result?.tools?.length).toBeGreaterThan(5);
    expect(r.json?.result?.resultType).toBe('complete');
    expect(typeof r.json?.result?.ttlMs).toBe('number');
    expect(['public', 'private']).toContain(r.json?.result?.cacheScope);
  });

  it('neu: ohne Anmeldung bekommt jede Anfrage 401, auch server/discover und tools/list', async () => {
    for (const [m, p] of [['tools/call', { name: 'smart_recall', arguments: { query: 'x' } }], ['tools/list', {}], ['server/discover', {}]] as Array<[string, Record<string, unknown>]>) {
      const r = await neu(m, p, { Authorization: undefined });
      expect(r.status).toBe(401);
    }
  });

  it('neu: tools/call mit Schluessel: 200 und resultType', async () => {
    const r = await neu('tools/call', { name: 'gibt_es_nicht', arguments: {} }, { Authorization: `Bearer ${KEY_A}` });
    expect(r.status).toBe(200);
    expect(r.json?.result?.resultType).toBe('complete');
    expect(r.json?.result?.isError).toBe(true);
  });

  it('neu: Mcp-Method fehlt oder passt nicht → 400 mit -32020', async () => {
    const ohne = await neu('tools/list', {}, { 'Mcp-Method': undefined });
    expect(ohne.status).toBe(400);
    expect(ohne.json?.error?.code).toBe(-32020);
    const falsch = await neu('tools/list', {}, { 'Mcp-Method': 'prompts/list' });
    expect(falsch.status).toBe(400);
    expect(falsch.json?.error?.code).toBe(-32020);
  });

  it('neu: Mcp-Name passt nicht → 400 mit -32020; Base64-Form wird verstanden', async () => {
    const falsch = await neu('tools/call', { name: 'gibt_es_nicht', arguments: {} }, { Authorization: `Bearer ${KEY_A}`, 'Mcp-Name': 'anders' });
    expect(falsch.status).toBe(400);
    expect(falsch.json?.error?.code).toBe(-32020);
    const b64 = await neu('tools/call', { name: 'gibt_es_nicht', arguments: {} }, {
      Authorization: `Bearer ${KEY_A}`, 'Mcp-Name': `=?base64?${Buffer.from('gibt_es_nicht').toString('base64')}?=`,
    });
    expect(b64.status).toBe(200);
  });

  it('neu: unbekannte Version → 400 mit -32022 und der Liste', async () => {
    const r = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { ...ANNAHME, Authorization: `Bearer ${KEY_A}`, 'MCP-Protocol-Version': '2099-01-01', 'Mcp-Method': 'tools/list' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: { ...META, 'io.modelcontextprotocol/protocolVersion': '2099-01-01' } } }),
    });
    expect(r.status).toBe(400);
    const j = (await r.json()) as Antwort;
    expect(j.error?.code).toBe(-32022);
    expect(j.error?.data?.supported).toEqual([NEU]);
  });

  it('neu: unbekannte Methode → 404 mit -32601', async () => {
    const r = await neu('gibt/es/nicht', {});
    expect(r.status).toBe(404);
    expect(r.json?.error?.code).toBe(-32601);
  });

  it('neu: Benachrichtigung → 202 ohne Rumpf', async () => {
    const r = await neu('notifications/cancelled', { requestId: 5 }, {}, 'ohne');
    expect(r.status).toBe(202);
    expect(r.text).toBe('');
  });
});
