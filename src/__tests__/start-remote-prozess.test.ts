import { createServer, request } from 'node:http';
import { spawn, type ChildProcess } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * ABNAHME Product-Hunt-Start (01.12.2026): der erste Kontakt mit dem
 * Remote-Server (mcp.cachly.dev) klappt fuer jeden Client und spricht Englisch.
 *
 * Gemessen am 30.11.2026 gegen Produktion:
 *   - "Accept: application/json" (ohne text/event-stream) oder gar kein Accept -> 406;
 *   - tools/list zeigte autopilot, brain_from_git, index_project und cachly_tool,
 *     die remote bei jedem Aufruf scheitern;
 *   - 401-Texte begannen deutsch ("Dieser Remote-MCP-Server ...", "Das ist kein
 *     cachly-API-Schluessel").
 *
 * Echter Serverprozess, rohes HTTP, KEIN Import aus dem Produktcode: gegen den
 * alten Stand gelegt wird diese Datei rot.
 *
 * Seit 21.12.2026 bekommt jede Anfrage ohne Kopf 401 (auch initialize und
 * tools/list, Fund mit OpenClaw 2026.12.17). Die Proben fuer Accept und
 * Werkzeugliste laufen darum mit einem Schluessel gegen eine Attrappen-API.
 */

const tsx = fileURLToPath(new URL('../../node_modules/tsx/dist/cli.mjs', import.meta.url));
const einstieg = fileURLToPath(new URL('../index.ts', import.meta.url));
const INIT = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'abnahme-start', version: '1' } } };
const DEUTSCH = /\b(Dieser|Schluessel|Bitte|nicht|gerade|Anmeldung|Konto|deine?n?|Kopf|zum Beispiel|Lieber)\b/;

type Antwort = { status: number; typ: string; text: string };
const KEY_A = 'cky_live_AAAAAAAAAAAAAAAAAAAAAAAA';
const INST_1 = '11111111-1111-4111-8111-111111111111';
const MIT_KEY = { Authorization: `Bearer ${KEY_A}` };

describe('Remote-Server: erster Kontakt (Produkt-Start)', () => {
  let kind: ChildProcess;
  let port = 0;
  let stderr = '';
  let api: ReturnType<typeof createServer>;

  beforeAll(async () => {
    // Attrappe der cachly-API: KEY_A darf INST_1 oeffnen, sonst 401/403.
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
    port = (frei.address() as AddressInfo).port;
    await new Promise<void>((r) => frei.close(() => r()));
    kind = spawn(process.execPath, [tsx, einstieg], {
      env: {
        ...process.env,
        CACHLY_UPDATE_CHECK: 'false',
        CACHLY_NO_TELEMETRY: '1',
        HOME: process.env.TEMP ?? process.env.TMPDIR ?? '/tmp',
        USERPROFILE: process.env.TEMP ?? process.env.TMPDIR ?? '/tmp',
        PORT: String(port),
        CACHLY_API_URL: `http://127.0.0.1:${apiPort}`,
        CACHLY_JWT: '',
        CACHLY_BRAIN_INSTANCE_ID: '',
        CACHLY_PROFILE: '',
        CACHLY_ALLE_WERKZEUGE: '',
        MCP_OAUTH_RESOURCE: 'https://mcp.example.test/mcp',
        MCP_OAUTH_ISSUER: 'http://127.0.0.1:9/realms/test',
      },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    kind.stderr!.on('data', (d: Buffer) => { stderr += d.toString(); });
    const bis = Date.now() + 45_000;
    for (;;) {
      try { if ((await roh('GET', '/health', {})).status === 200) break; } catch { /* noch nicht da */ }
      if (Date.now() > bis) throw new Error(`Server startete nicht. stderr: ${stderr.slice(0, 500)}`);
      await new Promise((r) => setTimeout(r, 200));
    }
  }, 60_000);

  afterAll(async () => {
    kind?.kill();
    await new Promise<void>((r) => api.close(() => r()));
  });

  function roh(methode: string, pfad: string, koepfe: Record<string, string>, rumpf?: unknown): Promise<Antwort> {
    return new Promise((ok, fehler) => {
      const body = rumpf === undefined ? undefined : JSON.stringify(rumpf);
      const r = request({ host: '127.0.0.1', port, method: methode, path: pfad, headers: { ...koepfe, ...(body ? { 'Content-Length': Buffer.byteLength(body) } : {}) } }, (res) => {
        let text = '';
        res.on('data', (c: Buffer) => { text += c.toString(); });
        res.on('end', () => ok({ status: res.statusCode ?? 0, typ: String(res.headers['content-type'] ?? ''), text }));
      });
      r.on('error', fehler);
      r.end(body);
    });
  }

  /** JSON aus einer Antwort, die JSON oder ein Ereignisstrom sein kann. */
  function json(a: Antwort): { result?: Record<string, unknown>; error?: { message: string } } {
    const zeile = a.text.split('\n').find((l) => l.startsWith('data:'));
    return JSON.parse(zeile ? zeile.slice(5) : a.text);
  }

  it('Accept nur application/json: 200 mit JSON statt 406', async () => {
    const a = await roh('POST', '/mcp', { 'Content-Type': 'application/json', Accept: 'application/json', ...MIT_KEY }, INIT);
    expect(a.status, a.text.slice(0, 200)).toBe(200);
    expect(a.typ).toContain('application/json');
    expect(json(a).result?.protocolVersion).toBe('2025-06-18');
  });

  it('ganz ohne Accept-Kopf: 200 statt 406', async () => {
    const a = await roh('POST', '/mcp', { 'Content-Type': 'application/json', ...MIT_KEY }, INIT);
    expect(a.status, a.text.slice(0, 200)).toBe(200);
    expect(json(a).result?.protocolVersion).toBe('2025-06-18');
  });

  it('beide Typen im Accept: unveraendert ein Ereignisstrom', async () => {
    const a = await roh('POST', '/mcp', { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...MIT_KEY }, INIT);
    expect(a.status).toBe(200);
    expect(a.typ).toContain('text/event-stream');
  });

  it('tools/list remote zeigt nur, was remote laeuft', async () => {
    const a = await roh('POST', '/mcp', { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-06-18', ...MIT_KEY },
      { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    const namen = ((json(a).result?.tools ?? []) as { name: string }[]).map((t) => t.name);
    expect(namen).toContain('smart_recall');
    expect(namen).toContain('learn_from_attempts');
    for (const n of ['cachly_tool', 'autopilot', 'brain_from_git', 'index_project']) expect(namen, n).not.toContain(n);
  });

  it('initialize ohne Anmeldung: 401 mit WWW-Authenticate, Text englisch (OpenClaw-Probe)', async () => {
    const a = await new Promise<Antwort & { auth: string }>((ok, fehler) => {
      const body = JSON.stringify(INIT);
      const r = request({ host: '127.0.0.1', port, method: 'POST', path: '/mcp', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'Content-Length': Buffer.byteLength(body) } }, (res) => {
        let text = '';
        res.on('data', (c: Buffer) => { text += c.toString(); });
        res.on('end', () => ok({ status: res.statusCode ?? 0, typ: String(res.headers['content-type'] ?? ''), text, auth: String(res.headers['www-authenticate'] ?? '') }));
      });
      r.on('error', fehler);
      r.end(body);
    });
    expect(a.status).toBe(401);
    expect(a.auth).toMatch(/^Bearer .*resource_metadata="https:\/\/mcp\.example\.test\/\.well-known\/oauth-protected-resource\/mcp"/);
    const text = json(a).error?.message ?? '';
    expect(text).toMatch(/^This remote MCP server needs your sign-in/);
    expect(text).not.toMatch(DEUTSCH);
  });

  it('Werkzeugaufruf ohne Anmeldung: 401, Text englisch', async () => {
    const a = await roh('POST', '/mcp', { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'smart_recall', arguments: { query: 'x' } } });
    expect(a.status).toBe(401);
    const text = json(a).error?.message ?? '';
    expect(text).toMatch(/^This remote MCP server needs your sign-in/);
    expect(text).not.toMatch(DEUTSCH);
  });

  it('Werkzeugaufruf ohne Anmeldung: das Fehlerobjekt traegt die ID der Anfrage, nicht null', async () => {
    // Mystery-Shopper 12/2026: "id":null statt der echten ID. Zahl UND Text pruefen.
    for (const id of [3, 'anfrage-7']) {
      const a = await roh('POST', '/mcp', { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
        { jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'smart_recall', arguments: { query: 'x' } } });
      expect(a.status).toBe(401);
      const k = JSON.parse(a.text) as { jsonrpc: string; id: unknown; error?: { code: number } };
      expect(k.jsonrpc).toBe('2.0');
      expect(k.id).toBe(id);
      expect(k.error?.code).toBe(-32001);
    }
  });

  it('Werkzeugaufruf ohne Anmeldung, neue Epoche (MCP-Protocol-Version 2026-07-28): ID ebenfalls durchgereicht', async () => {
    const a = await roh('POST', '/mcp', { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2026-07-28' },
      { jsonrpc: '2.0', id: 42, method: 'tools/call', params: { name: 'smart_recall', arguments: { query: 'x' } } });
    expect(a.status).toBe(401);
    expect((JSON.parse(a.text) as { id: unknown }).id).toBe(42);
  });

  it('falscher Schluessel: 401, Text englisch', async () => {
    const a = await roh('POST', '/mcp', { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: 'Bearer cky_!!kaputt!!kaputt!!' }, INIT);
    expect(a.status).toBe(401);
    const text = json(a).error?.message ?? '';
    expect(text).toMatch(/not a cachly API key/);
    expect(text).not.toMatch(DEUTSCH);
  });
});
