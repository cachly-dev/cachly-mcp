import { describe, expect, it } from 'vitest';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema, ListToolsRequestSchema, type JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import {
  FEHLER_KOPF_PASST_NICHT,
  FEHLER_VERSION_UNBEKANNT,
  META_SERVER_INFO,
  ZweiEpochenTransport,
  bedieneNeueHttpAnfrage,
  discoverErgebnis,
  istNeueHttpAnfrage,
  kopfWert,
  ordneEin,
  pruefeKoepfe,
  stempleErgebnis,
  type EpochenEinstellung,
} from '../zwei-epochen.js';

/**
 * Bausteine der zweiten Protokoll-Epoche (MCP 2026-07-28) einzeln.
 * Der ganze Server als Prozess, in beiden Epochen und beiden Betriebsarten,
 * steht in zwei-epochen-prozess.test.ts.
 */

const META = {
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientCapabilities': {},
  'io.modelcontextprotocol/clientInfo': { name: 'test-client', version: '9.9' },
};
const INFO = { name: 'cachly-mcp', version: '0.0.0-test' };

function einstellung(beiClient?: EpochenEinstellung['beiClient']): EpochenEinstellung {
  return {
    serverInfo: () => INFO,
    faehigkeiten: () => ({ tools: {}, resources: {}, prompts: {} }),
    anweisungen: () => 'Anweisung',
    beiClient,
  };
}

describe('ordneEin: welche Epoche hat eine Nachricht?', () => {
  it('ohne _meta-Version ist sie alt — auch mit anderem _meta (progressToken)', () => {
    expect(ordneEin({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })).toEqual({ art: 'alt' });
    expect(ordneEin({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'x', _meta: { progressToken: 7 } } })).toEqual({ art: 'alt' });
    expect(ordneEin({ jsonrpc: '2.0', id: 1, result: {} })).toEqual({ art: 'alt' });
  });

  it('initialize bleibt alt, solange es nicht gueltig eine neue Version nennt', () => {
    const init = (meta?: unknown) => ({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, ...(meta ? { _meta: meta } : {}) } });
    expect(ordneEin(init())).toEqual({ art: 'alt' });
    expect(ordneEin(init({ 'io.modelcontextprotocol/protocolVersion': '2025-06-18', 'io.modelcontextprotocol/clientCapabilities': {} }))).toEqual({ art: 'alt' });
    expect(ordneEin(init({ 'io.modelcontextprotocol/protocolVersion': '2026-07-28' }))).toEqual({ art: 'alt' });
    expect(ordneEin(init(META))).toMatchObject({ art: 'neu', methode: 'initialize' });
  });

  it('mit gueltiger Version ist sie neu und traegt den Client', () => {
    expect(ordneEin({ jsonrpc: '2.0', id: 'a', method: 'tools/list', params: { _meta: META } }))
      .toEqual({ art: 'neu', version: '2026-07-28', methode: 'tools/list', id: 'a', client: { name: 'test-client', version: '9.9' } });
  });

  it('unbekannte Version: -32022 mit der Liste der unterstuetzten', () => {
    const r = ordneEin({ jsonrpc: '2.0', id: 3, method: 'tools/list', params: { _meta: { ...META, 'io.modelcontextprotocol/protocolVersion': '2099-01-01' } } });
    expect(r).toEqual({
      art: 'fehler', id: 3, code: FEHLER_VERSION_UNBEKANNT, meldung: 'Unsupported protocol version',
      daten: { supported: ['2026-07-28'], requested: '2099-01-01' },
    });
  });

  it('fehlende Client-Faehigkeiten: -32602 und der Name des Schluessels', () => {
    const r = ordneEin({ jsonrpc: '2.0', id: 4, method: 'tools/list', params: { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } } });
    expect(r).toMatchObject({ art: 'fehler', id: 4, code: -32602 });
    expect(JSON.stringify(r)).toContain('io.modelcontextprotocol/clientCapabilities');
  });
});

describe('stempleErgebnis', () => {
  it('Listen bekommen resultType, ttlMs, cacheScope und den Server in _meta', () => {
    expect(stempleErgebnis('tools/list', { tools: [] }, INFO)).toEqual({
      tools: [], resultType: 'complete', ttlMs: 0, cacheScope: 'private', _meta: { [META_SERVER_INFO]: INFO },
    });
  });

  it('tools/call bekommt resultType, aber keine Cache-Felder', () => {
    const r = stempleErgebnis('tools/call', { content: [], isError: true }, INFO);
    expect(r).toMatchObject({ resultType: 'complete', isError: true });
    expect(r).not.toHaveProperty('ttlMs');
    expect(r).not.toHaveProperty('cacheScope');
  });

  it('was der Handler selbst setzt, bleibt stehen', () => {
    const r = stempleErgebnis('tools/list', { tools: [], ttlMs: 5000, cacheScope: 'public', _meta: { eigen: 1 } }, INFO);
    expect(r).toMatchObject({ ttlMs: 5000, cacheScope: 'public', _meta: { eigen: 1, [META_SERVER_INFO]: INFO } });
  });
});

describe('discoverErgebnis', () => {
  it('nennt nur die neue Version, Faehigkeiten, Anweisungen und den Server', () => {
    expect(discoverErgebnis(einstellung())).toEqual({
      resultType: 'complete',
      supportedVersions: ['2026-07-28'],
      capabilities: { tools: {}, resources: {}, prompts: {} },
      instructions: 'Anweisung',
      ttlMs: 0,
      cacheScope: 'private',
      _meta: { [META_SERVER_INFO]: INFO },
    });
  });
});

describe('HTTP: Koepfe gegen Rumpf', () => {
  const rumpf = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'smart_recall', _meta: META } };

  it('neu ist nur ein POST mit neuer Version im Kopf', () => {
    expect(istNeueHttpAnfrage('POST', '2026-07-28')).toBe(true);
    expect(istNeueHttpAnfrage('post', ' 2027-01-01 ')).toBe(true);
    expect(istNeueHttpAnfrage('POST', '2025-06-18')).toBe(false);
    expect(istNeueHttpAnfrage('POST', undefined)).toBe(false);
    expect(istNeueHttpAnfrage('GET', '2026-07-28')).toBe(false);
  });

  it('passende Koepfe: kein Fehler; auch mit Base64-Namen', () => {
    expect(pruefeKoepfe({ version: '2026-07-28', methode: 'tools/call', name: 'smart_recall' }, rumpf)).toBeUndefined();
    const b64 = `=?base64?${Buffer.from('smart_recall').toString('base64')}?=`;
    expect(pruefeKoepfe({ version: '2026-07-28', methode: 'tools/call', name: b64 }, rumpf)).toBeUndefined();
  });

  it('fehlender oder falscher Kopf wird benannt', () => {
    expect(pruefeKoepfe({ version: '2026-07-28', name: 'smart_recall' }, rumpf)).toContain('Mcp-Method header is absent');
    expect(pruefeKoepfe({ version: '2026-07-28', methode: 'tools/list', name: 'smart_recall' }, rumpf)).toContain('Mcp-Method header names tools/list');
    expect(pruefeKoepfe({ version: '2026-07-28', methode: 'tools/call' }, rumpf)).toContain('Mcp-Name header is absent');
    expect(pruefeKoepfe({ version: '2026-07-28', methode: 'tools/call', name: 'anders' }, rumpf)).toContain('Mcp-Name header names "anders"');
    expect(pruefeKoepfe({ version: '2025-11-25', methode: 'tools/call', name: 'smart_recall' }, rumpf)).toContain('header names 2025-11-25');
    expect(pruefeKoepfe({ version: '2026-07-28', methode: 'tools/call', name: '=?base64?%%%?=' }, rumpf)).toContain('invalid Base64');
  });

  it('kopfWert laesst Klartext stehen und entschluesselt die Base64-Form', () => {
    expect(kopfWert('us-west1')).toBe('us-west1');
    expect(kopfWert('=?base64?SGVsbG8sIOS4lueVjA==?=')).toBe('Hello, 世界');
    expect(kopfWert('=?base64?kaputt?=')).toBeUndefined();
  });
});

/** Ein Server wie in index.ts, im Kleinen: zwei Handler, sonst nichts. */
function kleinerServer(): Server {
  const s = new Server(INFO, { capabilities: { tools: {} } });
  s.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [{ name: 'echo', inputSchema: { type: 'object' } }] }));
  s.setRequestHandler(CallToolRequestSchema, async (r) => ({ content: [{ type: 'text', text: `echo:${r.params.name}` }] }));
  return s;
}

/** Ein innerer Transport, der nur mitschreibt, was hinausgeht. */
function attrappe(): Transport & { raus: JSONRPCMessage[]; rein: (n: unknown) => void } {
  const t = {
    raus: [] as JSONRPCMessage[],
    onmessage: undefined as Transport['onmessage'],
    async start() {},
    async send(n: JSONRPCMessage) { t.raus.push(n); },
    async close() {},
    rein(n: unknown) { t.onmessage?.(n as JSONRPCMessage); },
  };
  return t as unknown as Transport & { raus: JSONRPCMessage[]; rein: (n: unknown) => void };
}

const warte = () => new Promise((r) => setTimeout(r, 20));

describe('ZweiEpochenTransport (stdio) mit echtem SDK-Server', () => {
  it('alte Nachrichten gehen unveraendert durch, neue werden gestempelt, discover kommt von der Huelle', async () => {
    const innen = attrappe();
    const clients: unknown[] = [];
    const s = kleinerServer();
    await s.connect(new ZweiEpochenTransport(innen, einstellung((c) => clients.push(c))));

    innen.rein({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    innen.rein({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: { _meta: META } });
    innen.rein({ jsonrpc: '2.0', id: 3, method: 'server/discover', params: { _meta: META } });
    innen.rein({ jsonrpc: '2.0', id: 4, method: 'ping', params: { _meta: META } });
    innen.rein({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'echo', _meta: META } });
    await warte();

    const je = new Map(innen.raus.map((n) => [(n as { id: number }).id, n as { result?: Record<string, unknown>; error?: { code: number } }]));
    expect(je.get(1)!.result).toEqual({ tools: [{ name: 'echo', inputSchema: { type: 'object' } }] });
    expect(je.get(2)!.result).toMatchObject({ resultType: 'complete', ttlMs: 0, cacheScope: 'private', _meta: { [META_SERVER_INFO]: INFO } });
    expect(je.get(3)!.result).toMatchObject({ resultType: 'complete', supportedVersions: ['2026-07-28'] });
    expect(je.get(4)!.error?.code).toBe(-32601); // ping gibt es in der neuen Epoche nicht mehr
    expect(je.get(5)!.result).toMatchObject({ resultType: 'complete', content: [{ type: 'text', text: 'echo:echo' }] });
    // Gleicher Client dreimal: einmal gemeldet.
    expect(clients).toEqual([{ name: 'test-client', version: '9.9' }]);
    await s.close();
  });
});

describe('bedieneNeueHttpAnfrage mit echtem SDK-Server', () => {
  const koepfe = { version: '2026-07-28', methode: 'tools/call', name: 'echo' };
  const frage = (rumpf: unknown, k: Record<string, string | undefined> = koepfe) =>
    bedieneNeueHttpAnfrage({ rumpf, koepfe: k, baueServer: kleinerServer, einstellung: einstellung() });

  it('tools/call: 200, JSON, resultType', async () => {
    const a = await frage({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'echo', _meta: META } });
    expect(a.status).toBe(200);
    expect(a.koepfe['Content-Type']).toBe('application/json');
    expect(JSON.parse(a.rumpf!).result).toMatchObject({ resultType: 'complete', content: [{ text: 'echo:echo' }] });
  });

  it('Kopf passt nicht: 400 und -32020', async () => {
    const a = await frage({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'anders', _meta: META } });
    expect(a.status).toBe(400);
    expect(JSON.parse(a.rumpf!).error.code).toBe(FEHLER_KOPF_PASST_NICHT);
  });

  it('unbekannte Methode: 404 und -32601', async () => {
    const a = await frage({ jsonrpc: '2.0', id: 9, method: 'gibt/es/nicht', params: { _meta: META } }, { version: '2026-07-28', methode: 'gibt/es/nicht' });
    expect(a.status).toBe(404);
    expect(JSON.parse(a.rumpf!).error.code).toBe(-32601);
  });

  it('Stapel und Antworten sind in der neuen Epoche keine Anfragen: 400 und -32600', async () => {
    expect((await frage([{ jsonrpc: '2.0', id: 1, method: 'tools/list' }])).status).toBe(400);
    expect(JSON.parse((await frage({ jsonrpc: '2.0', id: 1, result: {} })).rumpf!).error.code).toBe(-32600);
  });

  it('Benachrichtigung: 202 ohne Rumpf', async () => {
    const a = await frage({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 1, _meta: META } }, { version: '2026-07-28', methode: 'notifications/cancelled' });
    expect(a).toEqual({ status: 202, koepfe: {} });
  });

  it('ein Abbruch durch den Client liefert keine Antwort', async () => {
    const ab = new AbortController();
    ab.abort();
    const a = await bedieneNeueHttpAnfrage({
      rumpf: { jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'echo', _meta: META } },
      koepfe, baueServer: kleinerServer, einstellung: einstellung(), abbruch: ab.signal,
    });
    expect(a.rumpf).toBeUndefined();
  });
});
