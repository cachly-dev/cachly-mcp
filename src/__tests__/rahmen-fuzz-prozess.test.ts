/**
 * Jede Zeile auf stdio und jede HTTP-Anfrage bekommt eine Antwort.
 *
 * Fund (Protokoll-Fuzzing, 24.12.2026): der echte Prozess 0.14.78 schwieg zu
 * kaputtem JSON, Stapeln, `params: null`, fremden Feldern, fehlendem jsonrpc und
 * IDs wie 1.5; der Client wartete bis zu seiner Frist. Auf HTTP hing der Weg
 * 2026-07-28 aus demselben Grund. Echter Prozess, rohe Bytes, kein Import aus
 * dem Produktcode (Gegenprobe gegen den alten Stand).
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { frage, KOPF, rpc, startePruefstand, type Pruefstand } from './helfer/remote-prozess.js';

const tsx = fileURLToPath(new URL('../../node_modules/tsx/dist/cli.mjs', import.meta.url));
const einstieg = fileURLToPath(new URL('../index.ts', import.meta.url));
// Ein Heimordner, wie ihn Windows-Nutzer haben: Umlaut, Leerzeichen, Klammern, Emoji.
const heim = join(mkdtempSync(join(tmpdir(), 'cachly-fuzz-')), 'Müller', 'Projekt (1) 🧠');
afterAll(() => { rmSync(join(heim, '..', '..'), { recursive: true, force: true }); });

interface Antwort { id?: unknown; result?: Record<string, unknown>; error?: { code: number; message: string } }

async function stdio(rohe: string[]): Promise<Antwort[]> {
  const kind = spawn(process.execPath, [tsx, einstieg], {
    env: { ...process.env, CACHLY_UPDATE_CHECK: 'false', CACHLY_NO_TELEMETRY: '1', HOME: heim, USERPROFILE: heim, CACHLY_JWT: '', CACHLY_BRAIN_INSTANCE_ID: '', CACHLY_API_URL: 'http://127.0.0.1:9' },
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  let aus = Buffer.alloc(0);
  kind.stdout.on('data', (c: Buffer) => { aus = Buffer.concat([aus, c]); });
  const bytes = Buffer.from([...rohe, JSON.stringify({ jsonrpc: '2.0', id: 'ende', method: 'ping' })].join('\n') + '\n');
  // Ungerade Stuecke: jeder Umlaut und jedes Emoji wird irgendwo zerschnitten.
  for (let i = 0; i < bytes.length; i += 65_537) kind.stdin.write(bytes.subarray(i, i + 65_537));
  const bis = Date.now() + 40_000;
  while (!aus.includes('"id":"ende"') && !aus.includes('"ende"') && Date.now() < bis) await new Promise((r) => setTimeout(r, 50));
  await new Promise((r) => setTimeout(r, 300));
  kind.kill();
  return aus.toString('utf8').split('\n').filter(Boolean).map((z) => JSON.parse(z) as Antwort);
}

const ping = (id: unknown, mehr: object = {}): object => ({ jsonrpc: '2.0', id, method: 'ping', ...mehr });
const BESCHREIBE = { name: 'cachly_tool', arguments: { tool: 'smart_recall', describe: true } };

describe('stdio', () => {
  let a: Antwort[];
  const mit = (id: unknown): Antwort | undefined => a.find((x) => x.id === id);
  beforeAll(async () => {
    a = await stdio([
      JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'fuzz', version: '1' } } }),
      '{"jsonrpc":"2.0","id":"abgeschnitten","meth',
      '[]',
      JSON.stringify([ping('s1'), { jsonrpc: '2.0', method: 'notifications/initialized' }, ping('s2')]),
      JSON.stringify({ jsonrpc: '2.0', id: 'liste', method: 'tools/call', params: [1] }),
      JSON.stringify({ jsonrpc: '2.0', id: 'null', method: 'tools/list', params: null }),
      JSON.stringify(ping('fremd', { trace: 1 })),
      JSON.stringify({ id: 'ohne', method: 'ping' }),
      JSON.stringify(ping(1.5)),
      JSON.stringify({ jsonrpc: '2.0', id: 'argtext', method: 'tools/call', params: { name: 'cachly_tool', arguments: JSON.stringify(BESCHREIBE.arguments) } }),
      JSON.stringify({ jsonrpc: '2.0', id: 'gross', method: 'tools/call', params: { ...BESCHREIBE, arguments: { ...BESCHREIBE.arguments, x: 'ü🧠'.repeat(900_000) } } }),
      JSON.stringify({ jsonrpc: '2.0', id: 'umlaut-🧠', method: 'gibt/es/nicht' }),
      `\ufeff${JSON.stringify(ping('marke'))}\r`,
      JSON.stringify({ jsonrpc: '2.0', method: 'notifications/kaputt', params: 7 }),
    ]);
  }, 60_000);

  it('kaputtes JSON: -32700, leerer Stapel: -32600, beide mit id null', () => {
    expect(a.filter((x) => x.id === null).map((x) => x.error?.code).sort()).toEqual([-32600, -32700].sort());
  });
  it('ein Stapel: jede Anfrage bekommt ihre Antwort', () => {
    expect(mit('s1')?.result).toEqual({});
    expect(mit('s2')?.result).toEqual({});
  });
  it('harmlose Abweichungen laufen: params null, fremdes Feld, Byte-Order-Marke mit CRLF, arguments als Text', () => {
    expect((mit('null')?.result?.tools as unknown[]).length).toBeGreaterThan(5);
    expect(mit('fremd')?.result).toEqual({});
    expect(mit('marke')?.result).toEqual({});
    expect(JSON.stringify(mit('argtext')?.result)).toContain('inputSchema');
  });
  it.each(['liste', 'ohne', 1.5])('falsche Anfrage %s: -32600 mit ihrer eigenen ID', (id) => {
    expect(mit(id)?.error?.code).toBe(-32600);
  });
  it('ein Argument mit ueber 5 MB, mitten im Zeichen zerschnitten, kommt heil an', () => {
    expect(JSON.stringify(mit('gross')?.result)).toContain('inputSchema');
    expect(mit('umlaut-🧠')?.error?.code).toBe(-32601);
  });
  it('genau 15 Antworten: auf Benachrichtigungen kommt keine', () => {
    expect(a).toHaveLength(15);
  });
});

describe('HTTP', () => {
  let p: Pruefstand;
  beforeAll(async () => { p = await startePruefstand(); }, 60_000);
  afterAll(async () => { await p?.stopp(); });
  const neu = { ...KOPF, 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'tools/call', 'Mcp-Name': 'cachly_tool' };
  const params = { ...BESCHREIBE, _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} } };

  it('2026-07-28, ID 1.5: 400 statt einer Anfrage, die nie endet', async () => {
    const a = await frage(p.port, 'POST', '/mcp', neu, { jsonrpc: '2.0', id: 1.5, method: 'tools/call', params }, undefined, 5_000);
    expect(a.status).toBe(400);
    expect(rpc(a, 1.5)?.error?.code).toBe(-32600);
  });
  it('2026-07-28, fremdes Feld neben method: wird bedient', async () => {
    const a = await frage(p.port, 'POST', '/mcp', neu, { jsonrpc: '2.0', id: 1, trace: 'x', method: 'tools/call', params }, undefined, 5_000);
    expect(a.status).toBe(200);
    expect(rpc(a, 1)?.result).toBeDefined();
  });
  it('zwei gleiche IDs in einem Stapel: abgelehnt statt eine Antwort zu verlieren', async () => {
    const a = await frage(p.port, 'POST', '/mcp', KOPF, [ping(7), { jsonrpc: '2.0', id: 7, method: 'tools/call', params: BESCHREIBE }]);
    expect(a.status).toBe(400);
    expect(a.text).toContain('appears twice');
  });
  it('falsche Anfrage: die Ablehnung traegt die ID', async () => {
    const a = await frage(p.port, 'POST', '/mcp', KOPF, { id: 8, method: 'ping' });
    expect([a.status, rpc(a, 8)?.error?.code]).toEqual([400, -32600]);
  });
  it('Byte-Order-Marke und params null werden angenommen', async () => {
    const a = await frage(p.port, 'POST', '/mcp', KOPF, `\ufeff${JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'ping', params: null })}`);
    expect(rpc(a, 9)?.result).toEqual({});
  });
});
