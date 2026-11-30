import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * ABNAHME: tools/list traegt Werkzeug-Hinweise (MCP tool annotations).
 *
 * Anthropic, Konnektor-Verzeichnis: "Every tool has a `title` and a
 * `readOnlyHint` or `destructiveHint` annotation". OpenAI Developer Mode:
 * "Tools without this hint are treated as write actions."
 *
 * Echter Serverprozess ueber stdio, rohes JSON-RPC, alte und neue Epoche.
 * Bewusst KEIN Import aus dem Produktcode: gegen den alten Stand gelegt wird
 * diese Datei rot.
 */

const tsx = fileURLToPath(new URL('../../node_modules/tsx/dist/cli.mjs', import.meta.url));
const einstieg = fileURLToPath(new URL('../index.ts', import.meta.url));
const NEU_META = {
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientCapabilities': {},
  'io.modelcontextprotocol/clientInfo': { name: 'abnahme-hinweise', version: '1' },
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Lose = any;
type Werkzeug = { name: string; annotations?: Record<string, Lose> };

async function stdio(zeilen: unknown[], erwartet: number): Promise<Map<unknown, Lose>> {
  const kind = spawn(process.execPath, [tsx, einstieg], {
    env: {
      ...process.env,
      CACHLY_UPDATE_CHECK: 'false',
      CACHLY_NO_TELEMETRY: '1',
      HOME: process.env.TEMP ?? process.env.TMPDIR ?? '/tmp',
      USERPROFILE: process.env.TEMP ?? process.env.TMPDIR ?? '/tmp',
      CACHLY_JWT: '',
      CACHLY_BRAIN_INSTANCE_ID: '',
      CACHLY_API_URL: 'http://127.0.0.1:9',
      CACHLY_PROFILE: '',
      CACHLY_ALLE_WERKZEUGE: '',
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const antworten = new Map<unknown, Lose>();
  let puffer = '';
  kind.stdout.on('data', (c: Buffer) => {
    puffer += c.toString();
    let nl;
    while ((nl = puffer.indexOf('\n')) >= 0) {
      const z = puffer.slice(0, nl).trim();
      puffer = puffer.slice(nl + 1);
      if (!z.startsWith('{')) continue;
      try {
        const j = JSON.parse(z);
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

function pruefe(tools: Werkzeug[]): void {
  expect(tools.length).toBeGreaterThan(5);
  const ohne = tools.filter((t) => typeof t.annotations?.title !== 'string' || typeof t.annotations?.readOnlyHint !== 'boolean');
  expect(ohne.map((t) => t.name)).toEqual([]);
  const a = (n: string) => tools.find((t) => t.name === n)?.annotations;
  expect(a('smart_recall')).toMatchObject({ readOnlyHint: true });
  expect(a('learn_from_attempts')).toMatchObject({ readOnlyHint: false, destructiveHint: false });
  expect(a('forget_context')).toMatchObject({ readOnlyHint: false, destructiveHint: true });
  expect(a('cachly_tool')).toMatchObject({ readOnlyHint: false, destructiveHint: true });
}

describe('tools/list traegt Werkzeug-Hinweise', () => {
  it('alte Epoche (initialize) und neue Epoche (2026-07-28): jedes Werkzeug hat title und readOnlyHint', async () => {
    const a = await stdio([
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'abnahme-hinweise', version: '1' } } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
      { jsonrpc: '2.0', id: 3, method: 'tools/list', params: { _meta: NEU_META } },
    ], 3);
    expect(a.get(2)?.result?.tools, JSON.stringify(a.get(2))?.slice(0, 300)).toBeDefined();
    pruefe(a.get(2).result.tools);
    expect(a.get(3)?.result?.tools, JSON.stringify(a.get(3))?.slice(0, 300)).toBeDefined();
    pruefe(a.get(3).result.tools);
  }, 60_000);
});
