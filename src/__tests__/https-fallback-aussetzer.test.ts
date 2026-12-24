/**
 * Remote-MCP ueber 443: Aussetzer kosten keinen Aufruf und verdoppeln keinen.
 *
 * Fund (Transport-Fuzzing, 24.12.2026), beides gegen 0.14.78 rot:
 *   1. 429, 502 und 503 mit Retry-After (jedes Ausrollen) beendeten den Aufruf
 *      sofort, obwohl der Server ihn gar nicht begonnen hatte.
 *   2. Riss die Verbindung NACH dem Absenden, schrieb learn_from_attempts die
 *      Lektion ueber REST still ein zweites Mal.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fuehreUeberHttpsAus, leseJsonRpcAntwort, vergissRemoteSperren, type HttpsErgebnis } from '../https-fallback.js';

const INST = '11111111-2222-4333-8444-555555555555';
const LERNEN = { topic: 'fix:auth', outcome: 'success', what_worked: 'NTP an' };

type Antwort = 'gut' | 'abriss' | 'halb' | 'neustart' | 'haengt' | { status: number; retry?: string };
let server: Server;
let basis = '';
let plan: Antwort[] = [];
let mcp = 0;
let rest: string[] = [];
let pausen: number[] = [];

beforeEach(async () => {
  vergissRemoteSperren();
  plan = []; mcp = 0; rest = []; pausen = [];
  server = createServer((req, res) => {
    let rumpf = '';
    req.on('data', (d: Buffer) => { rumpf += d.toString(); });
    req.on('end', () => {
      const json = (o: unknown): void => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (req.url !== '/mcp') { rest.push(`${req.method} ${req.url?.split('/').pop()}`); return json({ ok: true, top_lessons: [] }); }
      mcp++;
      const a = plan.shift() ?? 'gut';
      const id = (JSON.parse(rumpf) as { id: number }).id;
      if (a === 'haengt') return;
      if (a === 'abriss') return void req.socket.destroy();
      if (a === 'halb') {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': '500' });
        res.write(`{"jsonrpc":"2.0","id":${id},"res`);
        setTimeout(() => req.socket.destroy(), 20);
        return;
      }
      if (a === 'neustart') return json({ jsonrpc: '2.0', id, error: { code: -32000, message: 'restarting' } });
      if (typeof a === 'object') { res.writeHead(a.status, a.retry ? { 'Retry-After': a.retry } : {}); return void res.end('{}'); }
      json({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: 'gespeichert' }] } });
    });
  });
  await new Promise<void>((r) => { server.listen(0, '127.0.0.1', r); });
  basis = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => { server.close(() => r()); });
});

async function rufe(name: string, args: Record<string, unknown>, timeoutMs = 5000): Promise<HttpsErgebnis> {
  const ziel = { apiUrl: basis, token: 'cky_live_probe', instanzId: INST, timeoutMs, warte: async (ms: number) => { pausen.push(ms); } };
  return (await fuehreUeberHttpsAus(name, args, ziel, { modus: 'https', remoteMcpUrl: `${basis}/mcp` }))!;
}

describe('429, 502, 503: der Server hat nicht begonnen, also warten und nochmal', () => {
  it.each([[429, '2'], [503, '1'], [502, '5']])('HTTP %i mit Retry-After %s: auch ein Schreibaufruf kommt an, genau einmal', async (status, retry) => {
    plan = [{ status, retry }];
    const e = await rufe('learn_from_attempts', LERNEN);
    expect(e).toMatchObject({ isError: false, kanal: 'remote-mcp', text: 'gespeichert' });
    expect(mcp).toBe(2);
    expect(rest).toEqual([]);
    expect(pausen).toEqual([Number(retry) * 1000]);
  });

  it('hoechstens drei Versuche, dann REST', async () => {
    plan = [{ status: 503 }, { status: 503 }, { status: 503 }, { status: 503 }];
    const e = await rufe('learn_from_attempts', LERNEN);
    expect(mcp).toBe(3);
    expect(e).toMatchObject({ isError: false, kanal: 'rest' });
    expect(rest).toEqual(['POST learn']);
  });

  it('Retry-After von einer Stunde: nicht im Aufruf warten', async () => {
    plan = [{ status: 429, retry: '3600' }];
    await rufe('smart_recall', { query: 'x' });
    expect(mcp).toBe(1);
    expect(pausen).toEqual([]);
  });
});

describe('Antwort unterwegs verloren', () => {
  const FAELLE: Antwort[] = ['abriss', 'halb', 'neustart', { status: 502 }, { status: 504 }];

  it.each(FAELLE)('Schreiben, %j: nie still ein zweites Mal, klare Auskunft', async (a) => {
    plan = [a];
    const e = await rufe('learn_from_attempts', LERNEN);
    expect(mcp).toBe(1);
    expect(rest).toEqual([]);
    expect(e.isError).toBe(true);
    expect(e.text).toContain('may or may not have been stored');
  });

  it('Schreiben, Zeitgrenze: ebenso', async () => {
    plan = ['haengt'];
    const e = await rufe('learn_from_attempts', LERNEN, 150);
    expect([mcp, rest.length]).toEqual([1, 0]);
    expect(e.text).toContain('may or may not have been stored');
  });

  it.each(FAELLE)('Lesen, %j: ein neuer Anlauf holt die Antwort', async (a) => {
    plan = [a];
    const e = await rufe('smart_recall', { query: 'deploy' });
    expect(e).toMatchObject({ isError: false, kanal: 'remote-mcp', text: 'gespeichert' });
    expect(mcp).toBe(2);
  });

  it('Server gar nicht erreichbar: nichts ging hinaus, REST darf speichern', async () => {
    // Ein Port, der eben noch frei war: Verbindung abgelehnt.
    const leer = createServer();
    await new Promise<void>((r) => { leer.listen(0, '127.0.0.1', r); });
    const zu = (leer.address() as AddressInfo).port;
    await new Promise<void>((r) => { leer.close(() => r()); });
    const ziel = { apiUrl: basis, token: 'cky_live_probe', instanzId: INST, warte: async () => undefined };
    const e = await fuehreUeberHttpsAus('learn_from_attempts', LERNEN, ziel, { modus: 'https', remoteMcpUrl: `http://127.0.0.1:${zu}/mcp` });
    expect(e).toMatchObject({ isError: false, kanal: 'rest' });
    expect(rest).toEqual(['POST learn']);
  });
});

it('eine Antwort mit fremder ID ist nicht unsere Antwort', () => {
  const fremd = JSON.stringify({ jsonrpc: '2.0', id: 99, result: { content: [{ type: 'text', text: 'fremd' }] } });
  expect(leseJsonRpcAntwort(fremd, 'application/json', 1)).toBeNull();
  const ohneId = JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'x' } });
  expect(leseJsonRpcAntwort(ohneId, 'application/json', 1)?.error?.code).toBe(-32600);
});
