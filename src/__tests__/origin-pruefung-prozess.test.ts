import { createServer, request } from 'node:http';
import { spawn, type ChildProcess } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * ABNAHME: Origin-Pruefung im HTTP-Modus (mcp.cachly.dev).
 *
 * Spezifikation, transports/Streamable HTTP, Security Warning: "Servers MUST
 * validate the Origin header on all incoming connections to prevent DNS
 * rebinding attacks. If the Origin header is present and invalid, servers MUST
 * respond with HTTP 403 Forbidden."
 *
 * Der Server laeuft als echter Prozess, der Test spricht rohes HTTP ueber
 * node:http (fetch darf Origin und Host nicht frei setzen). Bewusst KEIN Import
 * aus dem Produktcode: dieselbe Datei gegen den alten Stand gelegt wird rot.
 */

const tsx = fileURLToPath(new URL('../../node_modules/tsx/dist/cli.mjs', import.meta.url));
const einstieg = fileURLToPath(new URL('../index.ts', import.meta.url));
const EINGESTELLT = 'https://werkzeug.example.test';
const ALT_INIT = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'abnahme-herkunft', version: '1' } } };
const NEU_META = {
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientCapabilities': {},
  'io.modelcontextprotocol/clientInfo': { name: 'abnahme-herkunft', version: '1' },
};

type Antwort = { status: number; text: string };

describe('HTTP: Origin-Pruefung', () => {
  let kind: ChildProcess;
  let port = 0;
  let stderr = '';

  beforeAll(async () => {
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
        // Kein Netz: die API-Adresse zeigt ins Leere.
        CACHLY_API_URL: 'http://127.0.0.1:9',
        CACHLY_JWT: '',
        CACHLY_BRAIN_INSTANCE_ID: '',
        MCP_OAUTH_RESOURCE: 'https://mcp.example.test/mcp',
        MCP_OAUTH_ISSUER: 'http://127.0.0.1:9/realms/test',
        MCP_ALLOWED_ORIGINS: EINGESTELLT,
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

  afterAll(() => { kind?.kill(); });

  /** Rohe Anfrage mit genau diesen Koepfen (auch Origin, Host und Mehrfachkoepfe). */
  function roh(methode: string, pfad: string, koepfe: Record<string, string | string[]>, rumpf?: unknown): Promise<Antwort> {
    return new Promise((ok, fehler) => {
      const body = rumpf === undefined ? undefined : JSON.stringify(rumpf);
      const r = request({ host: '127.0.0.1', port, method: methode, path: pfad, headers: { ...koepfe, ...(body ? { 'Content-Length': Buffer.byteLength(body) } : {}) } }, (res) => {
        let text = '';
        res.on('data', (c: Buffer) => { text += c.toString(); });
        res.on('end', () => ok({ status: res.statusCode ?? 0, text }));
        // Ein SSE-Strom (GET) endet nicht von selbst: Kopf genuegt.
        if (methode === 'GET' && res.statusCode === 200 && pfad === '/mcp') { res.destroy(); ok({ status: 200, text: '' }); }
      });
      r.on('error', fehler);
      r.end(body);
    });
  }

  const ANNAHME = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
  const altInit = (origin?: string | string[], extra: Record<string, string> = {}) =>
    roh('POST', '/mcp', { ...ANNAHME, ...(origin === undefined ? {} : { Origin: origin }), ...extra }, ALT_INIT);

  // Seit 21.12.2026 bekommt jede Anfrage ohne Kopf 401 (auch initialize). Eine
  // erlaubte Herkunft erkennt man darum an 401 (Pruefung bestanden, Anmeldung
  // fehlt), eine abgelehnte an 403 (Pruefung kommt vor der Anmeldung).
  it('ohne Origin: an der Herkunft vorbei bis zur Anmeldung (401, nicht 403)', async () => {
    const r = await altInit();
    expect(r.status).toBe(401);
  });

  it('fremder Origin wie bei DNS-Rebinding: 403 mit JSON-RPC-Fehler ohne id', async () => {
    const r = await altInit(`http://boese.example:${port}`, { Host: `boese.example:${port}` });
    expect(r.status).toBe(403);
    const j = JSON.parse(r.text) as { jsonrpc: string; id: unknown; error: { code: number; message: string } };
    expect(j.jsonrpc).toBe('2.0');
    expect(j.id).toBeNull();
    expect(j.error.message).toMatch(/Origin/);
    // Der Wert des Angreifers steht nicht in der Antwort.
    expect(r.text).not.toContain('boese.example');
  });

  it('fremder Origin auch auf dem Weg der neuen Epoche (2026-07-28): 403', async () => {
    const r = await roh('POST', '/mcp', { ...ANNAHME, Origin: 'https://boese.example', 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'server/discover' },
      { jsonrpc: '2.0', id: 1, method: 'server/discover', params: { _meta: NEU_META } });
    expect(r.status).toBe(403);
  });

  it('die Pruefung kommt vor der Anmeldung: Werkzeugaufruf mit fremdem Origin ist 403, nicht 401', async () => {
    const r = await roh('POST', '/mcp', { ...ANNAHME, Origin: 'https://boese.example' },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'smart_recall', arguments: { query: 'x' } } });
    expect(r.status).toBe(403);
  });

  it('GET und DELETE mit fremdem Origin: 403', async () => {
    expect((await roh('GET', '/mcp', { Accept: 'text/event-stream', Origin: 'https://boese.example' })).status).toBe(403);
    expect((await roh('DELETE', '/mcp', { Origin: 'https://boese.example' })).status).toBe(403);
  });

  it('"null", Pfad im Origin und zwei Origin-Koepfe: 403', async () => {
    expect((await altInit('null')).status).toBe(403);
    expect((await altInit('https://claude.ai/pfad')).status).toBe(403);
    expect((await altInit(['https://claude.ai', 'https://boese.example'])).status).toBe(403);
  });

  it('localhost auf jedem Port: erlaubt (eigener Rechner, z. B. MCP Inspector)', async () => {
    for (const o of ['http://localhost:6274', 'http://127.0.0.1:3000', 'http://[::1]:8080']) {
      expect((await altInit(o)).status, o).toBe(401);
    }
  });

  it('claude.ai und eine per MCP_ALLOWED_ORIGINS eingestellte Herkunft: erlaubt', async () => {
    expect((await altInit('https://claude.ai')).status).toBe(401);
    expect((await altInit(EINGESTELLT)).status).toBe(401);
  });

  it('oeffentliche Metadaten und /health bleiben ohne Origin-Pruefung', async () => {
    expect((await roh('GET', '/.well-known/oauth-protected-resource', { Origin: 'https://boese.example' })).status).toBe(200);
    expect((await roh('GET', '/health', { Origin: 'https://boese.example' })).status).toBe(200);
  });

  it('jede abgelehnte Herkunft steht genau einmal im Log', async () => {
    await altInit('https://einmal.example');
    await altInit('https://einmal.example');
    await new Promise((r) => setTimeout(r, 300));
    const zeilen = stderr.split('\n').filter((z) => z.includes('Origin abgelehnt') && z.includes('https://einmal.example'));
    expect(zeilen).toHaveLength(1);
  });
});
