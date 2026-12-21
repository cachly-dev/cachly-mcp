import { createServer, request } from 'node:http';
import { spawn, type ChildProcess } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * ABNAHME Claude-Verzeichnis (30.11.2026): Werkzeugbeschreibungen und
 * `instructions` des Remote-Servers (mcp.cachly.dev) sagen, WAS ein Werkzeug tut
 * und WANN es passt, und schreiben dem Modell kein Verhalten vor. Der lokale
 * Server (stdio) behaelt seine gemessenen Befehle.
 *
 * Echter Serverprozess, rohes HTTP/JSON-RPC, KEIN Import aus dem Produktcode:
 * gegen den alten Stand gelegt wird der Remote-Teil rot.
 */

const tsx = fileURLToPath(new URL('../../node_modules/tsx/dist/cli.mjs', import.meta.url));
const einstieg = fileURLToPath(new URL('../index.ts', import.meta.url));
const BEFEHL = /\b(MUST|ALWAYS|REQUIRED|NEVER|DO NOT|FIRST STEP|LAST STEP)\b|\b(Call|Run|Invoke) (it|this|me)\b|before (you )?(read|edit)|never guess/;
const INIT = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'abnahme-befehle', version: '1' } } };
const ruhig = {
  CACHLY_UPDATE_CHECK: 'false',
  CACHLY_NO_TELEMETRY: '1',
  HOME: process.env.TEMP ?? process.env.TMPDIR ?? '/tmp',
  USERPROFILE: process.env.TEMP ?? process.env.TMPDIR ?? '/tmp',
};

// Seit 21.12.2026 braucht jede Anfrage einen Kopf (sonst 401), auch tools/list.
const KEY_A = 'cky_live_AAAAAAAAAAAAAAAAAAAAAAAA';
const INST_1 = '11111111-1111-4111-8111-111111111111';

type Roh = { result?: { tools?: { name: string; description: string }[]; instructions?: string } };

describe('Remote-Server: Beschreibungen ohne Befehle', () => {
  let kind: ChildProcess;
  let port = 0;
  let stderr = '';
  let api: ReturnType<typeof createServer>;

  function post(rumpf: unknown): Promise<Roh> {
    return new Promise((ok, fehler) => {
      const body = JSON.stringify(rumpf);
      const r = request({
        host: '127.0.0.1', port, method: 'POST', path: '/mcp',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-06-18', Authorization: `Bearer ${KEY_A}`, 'Content-Length': Buffer.byteLength(body) },
      }, (res) => {
        let text = '';
        res.on('data', (c: Buffer) => { text += c.toString(); });
        res.on('end', () => {
          const zeile = text.split('\n').find((l) => l.startsWith('data:'));
          try { ok(JSON.parse(zeile ? zeile.slice(5) : text)); } catch (e) { fehler(e); }
        });
      });
      r.on('error', fehler);
      r.end(body);
    });
  }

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
    port = (frei.address() as AddressInfo).port;
    await new Promise<void>((r) => frei.close(() => r()));
    kind = spawn(process.execPath, [tsx, einstieg], {
      env: {
        ...process.env, ...ruhig,
        PORT: String(port),
        CACHLY_API_URL: `http://127.0.0.1:${apiPort}`,
        CACHLY_JWT: '', CACHLY_BRAIN_INSTANCE_ID: '', CACHLY_PROFILE: '', CACHLY_ALLE_WERKZEUGE: '',
        MCP_OAUTH_RESOURCE: 'https://mcp.example.test/mcp',
        MCP_OAUTH_ISSUER: 'http://127.0.0.1:9/realms/test',
      },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    kind.stderr!.on('data', (d: Buffer) => { stderr += d.toString(); });
    const bis = Date.now() + 45_000;
    for (;;) {
      try {
        const ok = await new Promise<boolean>((r, f) => {
          const q = request({ host: '127.0.0.1', port, path: '/health' }, (res) => { res.resume(); r(res.statusCode === 200); });
          q.on('error', f); q.end();
        });
        if (ok) break;
      } catch { /* noch nicht da */ }
      if (Date.now() > bis) throw new Error(`Server startete nicht. stderr: ${stderr.slice(0, 500)}`);
      await new Promise((r) => setTimeout(r, 200));
    }
  }, 60_000);

  afterAll(async () => {
    kind?.kill();
    await new Promise<void>((r) => api.close(() => r()));
  });

  it('kein Werkzeug der Liste enthaelt einen Befehl an das Modell', async () => {
    const tools = (await post({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })).result?.tools ?? [];
    expect(tools.length).toBeGreaterThan(10);
    const treffer = tools.filter((t) => BEFEHL.test(t.description)).map((t) => `${t.name}: ${BEFEHL.exec(t.description)?.[0]}`);
    expect(treffer).toEqual([]);
  });

  it('die Kernwerkzeuge sind da und beschreiben, wann sie passen', async () => {
    const tools = (await post({ jsonrpc: '2.0', id: 3, method: 'tools/list', params: {} })).result?.tools ?? [];
    const von = (n: string) => tools.find((t) => t.name === n)?.description ?? '';
    expect(von('smart_recall')).toMatch(/^Returns the fixes, decisions and pitfalls/);
    expect(von('smart_recall')).toMatch(/Useful at the start of a coding task/);
    for (const n of ['recall_best_solution', 'session_handoff', 'session_end']) expect(von(n).length, n).toBeGreaterThan(50);
  });

  it('instructions des Remote-Servers beschreiben, statt zu befehlen', async () => {
    const text = (await post(INIT)).result?.instructions ?? '';
    expect(text).toMatch(/smart_recall/);
    expect(text.length).toBeGreaterThan(200);
    expect(text).not.toMatch(BEFEHL);
    expect(text).not.toMatch(/\b(before you read or edit|Do this even)\b/);
  });
});

describe('stdio: der lokale Server behaelt seine Befehle', () => {
  it('smart_recall lokal unveraendert: "Call it FIRST"', async () => {
    const kind = spawn(process.execPath, [tsx, einstieg], {
      env: { ...process.env, ...ruhig, CACHLY_JWT: '', CACHLY_BRAIN_INSTANCE_ID: '', CACHLY_API_URL: 'http://127.0.0.1:9' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let puffer = '';
    const antworten = new Map<unknown, { result?: { tools?: { name: string; description: string }[]; instructions?: string } }>();
    kind.stdout.on('data', (c: Buffer) => {
      puffer += c.toString();
      let nl;
      while ((nl = puffer.indexOf('\n')) >= 0) {
        const z = puffer.slice(0, nl).trim();
        puffer = puffer.slice(nl + 1);
        if (!z.startsWith('{')) continue;
        try { const j = JSON.parse(z) as { id?: unknown }; if (j.id !== undefined) antworten.set(j.id, j); } catch { /* Teilzeile */ }
      }
    });
    kind.stdin.write([
      JSON.stringify({ ...INIT, id: 0 }),
      JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    ].join('\n') + '\n');
    const bis = Date.now() + 45_000;
    while (antworten.size < 2 && Date.now() < bis) await new Promise((r) => setTimeout(r, 100));
    kind.kill();
    const beschr = antworten.get(1)?.result?.tools?.find((t) => t.name === 'smart_recall')?.description ?? '';
    expect(beschr).toContain('Call it FIRST at the start of every coding task');
    expect(antworten.get(0)?.result?.instructions ?? '').toMatch(/^REQUIRED FIRST STEP/);
  }, 60_000);
});
