import { describe, expect, it, afterEach } from 'vitest';
import { spawn } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

/*
 * Mehrere tools/call im selben Augenblick ueber stdio (02.12.2026).
 *
 * Gemeldet von Antigravity (agy CLI, lokale 0.11.19): zwei Aufrufe im selben
 * Zug (session_start + team_recall), session_start endete mit
 * `connection closed: calling "tools/call": EOF`.
 *
 * Nachgestellt am 02.12.2026 gegen das echte Brain: 0.11.19, 0.11.24 (die
 * Installation, die Antigravity startet) und 0.11.25, bis zu vier Anfragen in
 * EINEM write, auch vor der Antwort auf initialize. Jedes Mal kamen alle
 * Antworten, der Prozess lief weiter. Der Server verliert also keine
 * gleichzeitigen Aufrufe. Dieser Test haelt das fest, damit es so bleibt:
 * alle Anfragen in einem write, eine davon scheitert, keine darf fehlen, und
 * der Prozess darf dabei nicht enden.
 */

const hier = dirname(fileURLToPath(import.meta.url));
const einstieg = join(hier, '..', 'index.ts');
const tsxCli = createRequire(import.meta.url).resolve('tsx/cli');

async function starteApi(): Promise<{ url: string; server: Server }> {
  const server = createServer((req, res) => {
    req.on('data', () => { /* Rumpf egal */ });
    req.on('end', () => {
      const pfad = (req.url ?? '').split('?')[0] ?? '';
      res.writeHead(pfad === '/health' || pfad === '/api/v1/telemetry/mcp' ? 200 : 404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(pfad === '/health' ? { status: 'ok', db: 'ok' } : { ok: pfad === '/api/v1/telemetry/mcp' }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server };
}

type Antwort = { id: number; result?: { content?: Array<{ text?: string }>; isError?: boolean }; error?: { message?: string } };

describe('gleichzeitige tools/call ueber stdio: echter Prozess', () => {
  const aufraeumen: Array<() => void> = [];
  // Umgekehrte Reihenfolge: erst den Prozess, dann den Ordner, zuletzt die nachgebaute API.
  afterEach(() => { for (const f of aufraeumen.splice(0).reverse()) f(); });

  it('beantwortet alle Anfragen aus einem einzigen write, auch wenn eine scheitert, und laeuft weiter', async () => {
    const api = await starteApi();
    aufraeumen.push(() => api.server.close());
    const heim = mkdtempSync(join(tmpdir(), 'cachly-parallel-'));
    aufraeumen.push(() => rmSync(heim, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (v === undefined || /^path$/i.test(k) || /^CACHLY_/.test(k)) continue;
      env[k] = v;
    }
    Object.assign(env, {
      PATH: '', HOME: heim, USERPROFILE: heim, APPDATA: heim,
      CACHLY_API_URL: api.url, CACHLY_JWT: 'cky_live_parallel0000000000000000000000',
      CACHLY_AUTO_INDEX: 'false', CACHLY_STARTWISSEN: 'false', CACHLY_NO_TELEMETRY: '1',
    });

    const kind = spawn(process.execPath, [tsxCli, einstieg], { env, cwd: heim, stdio: ['pipe', 'pipe', 'pipe'] });
    aufraeumen.push(() => kind.kill());
    let beendet = false;
    kind.once('exit', () => { beendet = true; });
    const antworten = new Map<number, Antwort>();
    let puffer = '';
    kind.stdout.on('data', (c) => {
      puffer += String(c);
      let nl;
      while ((nl = puffer.indexOf('\n')) >= 0) {
        const z = puffer.slice(0, nl).trim();
        puffer = puffer.slice(nl + 1);
        if (!z.startsWith('{')) continue;
        try { const j = JSON.parse(z) as Antwort; if (typeof j.id === 'number') antworten.set(j.id, j); } catch { /* Teilzeile */ }
      }
    });
    kind.stderr.on('data', () => { /* Protokoll des Servers */ });

    const aufruf = (id: number, name: string, args: Record<string, unknown> = {}) =>
      ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
    // Alles in EINEM write, ohne auf initialize zu warten: so sieht der Server
    // die Aufrufe wirklich gleichzeitig.
    const anfragen = [
      { jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'parallel', version: '1' } } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      aufruf(1, 'get_api_status'),
      aufruf(2, 'get_api_status'),
      aufruf(3, 'gibt_es_nicht'),
      { jsonrpc: '2.0', id: 4, method: 'tools/list', params: {} },
      aufruf(5, 'get_api_status'),
    ];
    kind.stdin.write(anfragen.map((a) => JSON.stringify(a)).join('\n') + '\n');

    const ids = [0, 1, 2, 3, 4, 5];
    const bis = Date.now() + 60_000;
    while (ids.some((id) => !antworten.has(id)) && !beendet && Date.now() < bis) await new Promise((r) => setTimeout(r, 50));

    expect(beendet).toBe(false);
    expect(ids.filter((id) => !antworten.has(id))).toEqual([]);
    for (const id of [1, 2, 5]) {
      const a = antworten.get(id)!;
      expect(a.error).toBeUndefined();
      expect((a.result?.content ?? []).map((c) => c.text ?? '').join('')).not.toBe('');
    }
    // Der kaputte Aufruf scheitert fuer sich, als Antwort, nicht als Abbruch.
    const kaputt = antworten.get(3)!;
    expect(Boolean(kaputt.error) || kaputt.result?.isError === true).toBe(true);

    // Danach antwortet derselbe Prozess weiter.
    kind.stdin.write(JSON.stringify(aufruf(6, 'get_api_status')) + '\n');
    const bis2 = Date.now() + 30_000;
    while (!antworten.has(6) && !beendet && Date.now() < bis2) await new Promise((r) => setTimeout(r, 50));
    expect(antworten.get(6)?.error).toBeUndefined();
    expect(beendet).toBe(false);

    // Sauber beenden, bevor der Heimordner geloescht wird (Windows: EBUSY, solange der Prozess darin steht).
    const ende = new Promise<void>((r) => kind.once('exit', () => r()));
    kind.stdin.end();
    await Promise.race([ende, new Promise((r) => setTimeout(r, 10_000))]);
    kind.kill();
    await Promise.race([ende, new Promise((r) => setTimeout(r, 5_000))]);
  }, 120_000);
});
