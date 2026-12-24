import { afterEach, describe, expect, it, vi } from 'vitest';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/*
 * Ein Token kurz vor dem Ablauf wird gegen einen dauerhaften Schluessel getauscht.
 * Bis 24.12.2026 lebte der nur im Prozess: nach dem Neustart war er weg, das alte
 * Token abgelaufen, und der Nutzer musste sich neu anmelden.
 */
const hier = dirname(fileURLToPath(import.meta.url));
const lader = pathToFileURL(join(dirname(createRequire(import.meta.url).resolve('tsx/cli')), 'loader.mjs')).href;
const INSTANZ = '11111111-2222-3333-4444-555555555555';
const NEU = 'cky_live_erneuert0000000000000000';
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const altesToken = () => `${b64({ alg: 'none' })}.${b64({ exp: Math.floor(Date.now() / 1000) + 300 })}.x`;

describe('Token-Erneuerung (echter Serverprozess)', () => {
  const aufraeumen: Array<() => void> = [];
  afterEach(() => { for (const f of aufraeumen.splice(0).reverse()) f(); });

  async function lauf(vorher?: string): Promise<{ datei: string; getauscht: () => boolean }> {
    let getauscht = false;
    const api = createServer((req, res) => {
      req.resume();
      const neu = req.method === 'POST' && req.url === '/api/v1/api-keys';
      if (neu) getauscht = true;
      res.writeHead(neu ? 201 : 404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(neu ? { key: NEU } : { error: 'not found' }));
    });
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', () => r()));
    aufraeumen.push(() => { api.closeAllConnections(); api.close(); });
    const heim = mkdtempSync(join(tmpdir(), 'cachly-erneuerung-'));
    aufraeumen.push(() => rmSync(heim, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
    const datei = join(heim, '.cachly', 'credentials.json');
    if (vorher) { mkdirSync(dirname(datei)); writeFileSync(datei, JSON.stringify({ apiKey: vorher })); }
    const env = {
      ...process.env, HOME: heim, USERPROFILE: heim, APPDATA: heim, CACHLY_JWT: altesToken(), CACHLY_BRAIN_INSTANCE_ID: INSTANZ,
      CACHLY_API_URL: `http://127.0.0.1:${(api.address() as AddressInfo).port}`, CACHLY_STARTWISSEN: 'false', CACHLY_AUTO_INDEX: 'false',
    };
    const kind = spawn(process.execPath, ['--import', lader, join(hier, '..', 'index.ts')], { env, cwd: heim, stdio: ['pipe', 'ignore', 'ignore'] });
    aufraeumen.push(() => { kind.kill('SIGKILL'); });
    const sende = (o: unknown) => kind.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...(o as object) }) + '\n');
    sende({ id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
    sende({ method: 'notifications/initialized' });
    sende({ id: 2, method: 'tools/call', params: { name: 'get_api_status', arguments: {} } });
    return { datei, getauscht: () => getauscht };
  }

  it('der neue Schluessel liegt danach in ~/.cachly/credentials.json', async () => {
    const { datei, getauscht } = await lauf();
    await vi.waitFor(() => expect(getauscht()).toBe(true), { timeout: 15_000 });
    await vi.waitFor(() => expect(existsSync(datei) && JSON.parse(readFileSync(datei, 'utf8')).apiKey).toBe(NEU), { timeout: 5000 });
  }, 30_000);

  it('ein anderer gespeicherter Schluessel bleibt liegen', async () => {
    const { datei, getauscht } = await lauf('cky_live_anderes_konto');
    await vi.waitFor(() => expect(getauscht()).toBe(true), { timeout: 15_000 });
    await new Promise((r) => setTimeout(r, 500));
    expect(JSON.parse(readFileSync(datei, 'utf8')).apiKey).toBe('cky_live_anderes_konto');
  }, 30_000);
});
