import { afterEach, describe, expect, it, vi } from 'vitest';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

/*
 * Der ganze Weg am Stueck, mit echten Prozessen gegen eine nachgebaute API:
 *
 *   `autopilot` -> Code -> Freigabe im Browser -> Schluessel -> Brain ->
 *   .mcp.json -> der Editor startet den MCP-Server mit genau dieser Datei ->
 *   erster smart_recall.
 *
 * Der letzte Schritt laeuft ueber HTTPS (CACHLY_TRANSPORT=https), wie hinter einer
 * Firewall mit gesperrtem Brain-Port. Dort fehlte first_call_success bis 23.12.2026.
 */

const hier = dirname(fileURLToPath(import.meta.url));
const einstieg = join(hier, '..', 'index.ts');
const lader = pathToFileURL(join(dirname(createRequire(import.meta.url).resolve('tsx/cli')), 'loader.mjs')).href;

const SCHLUESSEL = 'cky_live_ganzerweg00000000000000000000';
const INSTANZ = '11111111-2222-3333-4444-555555555555';

interface Meldung { event: string; auth: string; instance_id?: string; tool?: string; reason?: string }

describe('CLI: von autopilot bis zum ersten Aufruf (echte Prozesse)', () => {
  let aufraeumen: Array<() => void> = [];
  afterEach(() => { for (const f of aufraeumen.reverse()) f(); aufraeumen = []; });

  async function api() {
    const lage = { freigegeben: false, abgeholt: false, recallStatus: 200, meldungen: [] as Meldung[] };
    const server = createServer((req, res) => {
      let roh = '';
      req.on('data', (c) => { roh += String(c); });
      req.on('end', () => {
        const pfad = (req.url ?? '').split('?')[0] ?? '';
        const auth = String(req.headers.authorization ?? '');
        const json = (status: number, body: unknown) => {
          res.writeHead(status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(body));
        };
        if (pfad === '/api/v1/telemetry/mcp') {
          lage.meldungen.push({ ...(JSON.parse(roh) as Meldung), auth });
          return json(200, { ok: true });
        }
        if (pfad === '/auth/device') {
          return json(200, { device_code: 'dc-1', user_code: 'ABCD-EFGH', verification_uri: 'http://127.0.0.1:9/device', interval: 0.05, expires_in: 1800 });
        }
        if (pfad === '/auth/device/token') {
          if (!lage.freigegeben) return json(200, { error: 'authorization_pending' });
          if (lage.abgeholt) return json(400, { error: 'expired_token' });
          lage.abgeholt = true;
          return json(200, { access_token: SCHLUESSEL, token_type: 'api_key' });
        }
        if (auth !== `Bearer ${SCHLUESSEL}`) return json(401, { error: 'unauthorized' });
        const brain = { id: INSTANZ, name: 'mein-brain', status: 'running', tier: 'free', region: 'eu' };
        if (pfad === '/api/v1/instances') return json(200, { data: [brain] });
        if (pfad === `/api/v1/instances/${INSTANZ}`) return json(200, brain);
        if (pfad === `/api/v1/instances/${INSTANZ}/recall`) return json(lage.recallStatus, { top_lessons: [] });
        return json(404, { error: 'not found' });
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    aufraeumen.push(() => { server.closeAllConnections(); server.close(); });
    return Object.assign(lage, { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` });
  }

  function ordner(): string {
    const h = mkdtempSync(join(tmpdir(), 'cachly-ganzer-weg-'));
    aufraeumen.push(() => rmSync(h, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
    return h;
  }

  function starte(args: string[], h: string, mehr: Record<string, string>) {
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (v === undefined || /^path$/i.test(k) || /^CACHLY_/.test(k)) continue;
      env[k] = v;
    }
    Object.assign(env, { PATH: '', HOME: h, USERPROFILE: h, APPDATA: h, CACHLY_AUTO_INDEX: 'false', CACHLY_STARTWISSEN: 'false', CACHLY_UPDATE_CHECK: 'false' }, mehr);
    const kind = spawn(process.execPath, ['--import', lader, einstieg, ...args], { env, cwd: h, stdio: ['pipe', 'pipe', 'pipe'] });
    aufraeumen.push(() => { kind.kill('SIGKILL'); });
    let text = '';
    kind.stdout.on('data', (c) => { text += String(c); });
    kind.stderr.on('data', (c) => { text += String(c); });
    const ende = new Promise<number | null>((r) => { kind.once('close', (c) => r(c)); });
    return { kind, ende, text: () => text };
  }

  /** Startet den Server so, wie es der Editor aus .mcp.json tut, und ruft einmal smart_recall. */
  async function editorFragt(h: string, mehr: Record<string, string> = {}): Promise<void> {
    const mcp = JSON.parse(readFileSync(join(h, '.mcp.json'), 'utf8')) as { mcpServers: { cachly: { env: Record<string, string> } } };
    const server = starte([], h, { ...mcp.mcpServers.cachly.env, CACHLY_TRANSPORT: 'https', CACHLY_REMOTE_MCP_URL: 'off', ...mehr });
    const sende = (o: object) => server.kind.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...o })}\n`);
    sende({ id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } });
    sende({ method: 'notifications/initialized' });
    sende({ id: 1, method: 'tools/call', params: { name: 'smart_recall', arguments: { query: 'what does my Brain know' } } });
    await vi.waitFor(() => { expect(server.text()).toMatch(/"id":1\b/); }, { timeout: 40_000, interval: 50 });
    server.kind.stdin.end();
    await Promise.race([server.ende, new Promise((r) => setTimeout(r, 5000))]);
  }

  it('jede Stufe kommt genau einmal an, ab der Freigabe mit Konto', async () => {
    const l = await api();
    const h = ordner();
    const setup = starte(['autopilot'], h, { CACHLY_API_URL: l.url });
    setup.kind.stdin.end();
    await vi.waitFor(() => { expect(setup.text()).toContain('code=ABCD-EFGH'); }, { timeout: 40_000, interval: 25 });
    l.freigegeben = true;
    expect(await setup.ende, setup.text()).toBe(0);
    expect(setup.text()).toContain('Brain is ready');

    expect(existsSync(join(h, '.mcp.json'))).toBe(true);
    expect(readFileSync(join(h, '.mcp.json'), 'utf8')).not.toContain(SCHLUESSEL);

    await editorFragt(h);
    await editorFragt(h); // ein zweiter Start ist kein zweiter "erster Aufruf"

    const kette = ['setup_started', 'device_flow_started', 'device_flow_completed', 'setup_completed', 'first_call_success'];
    const namen = l.meldungen.map((m) => m.event);
    for (const e of kette) expect(namen.filter((n) => n === e), `${e} in ${namen.join(', ')}`).toHaveLength(1);
    expect(kette.map((e) => namen.indexOf(e))).toEqual([...kette.map((e) => namen.indexOf(e))].sort((a, b) => a - b));
    expect(namen).not.toContain('device_flow_failed');

    const je = (e: string) => l.meldungen.find((m) => m.event === e)!;
    expect(je('setup_started').auth).toBe('');
    for (const e of kette.slice(2)) expect(je(e).auth, e).toBe(`Bearer ${SCHLUESSEL}`);
    expect(je('first_call_success')).toMatchObject({ tool: 'smart_recall', instance_id: INSTANZ });
  }, 120_000);

  it('ein gescheiterter Aufruf zaehlt nicht als erster Erfolg', async () => {
    const l = await api();
    const h = ordner();
    l.freigegeben = true;
    const setup = starte(['autopilot'], h, { CACHLY_API_URL: l.url });
    setup.kind.stdin.end();
    expect(await setup.ende, setup.text()).toBe(0);

    l.recallStatus = 403;
    await editorFragt(h);
    expect(l.meldungen.map((m) => m.event)).not.toContain('first_call_success');
    l.recallStatus = 200;
    await editorFragt(h);
    expect(l.meldungen.filter((m) => m.event === 'first_call_success')).toHaveLength(1);
  }, 120_000);

  // 24.12.2026: Der Editor schliesst gleich nach der ersten Antwort. Der Server ging, bevor die
  // Meldung hinaus war; der Merker auf der Platte stand schon, also kam sie nie mehr.
  it('erster Aufruf wird gemeldet, auch wenn der Editor sofort schliesst und das Netz langsam ist', async () => {
    const l = await api();
    const h = ordner();
    l.freigegeben = true;
    const setup = starte(['autopilot'], h, { CACHLY_API_URL: l.url });
    setup.kind.stdin.end();
    expect(await setup.ende, setup.text()).toBe(0);

    const langsam = join(h, 'langsam.mjs');
    writeFileSync(langsam, `const echt = globalThis.fetch;
globalThis.fetch = async (u, o) => {
  if (String(u).endsWith('/telemetry/mcp')) await new Promise((r) => setTimeout(r, 300));
  return echt(u, o);
};`);
    await editorFragt(h, { NODE_OPTIONS: `--import=${pathToFileURL(langsam).href}` });
    expect(l.meldungen.filter((m) => m.event === 'first_call_success')).toHaveLength(1);
  }, 120_000);
});
