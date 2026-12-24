/**
 * 24.12.2026: Was der Mensch im Terminal liest, wenn der Server absagt. Echter Prozess
 * gegen eine echte HTTP-Gegenstelle; vorher stand dort "stats HTTP 401" oder
 * "Unexpected token '<'", und `init` meldete bei 429 Erfolg ohne ein Wort zur Probe.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';

const WURZEL = fileURLToPath(new URL('../../', import.meta.url));
const TSX = join(WURZEL, 'node_modules', 'tsx', 'dist', 'cli.mjs');
let server: http.Server;
let basis: string;

// Die Lage steht im Pfad der Adresse: http://127.0.0.1:PORT/429
beforeAll(async () => {
  server = http.createServer((req, res) => {
    const lage = (req.url ?? '').split('/')[1];
    if (lage === 'gesperrt') {
      res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '3600' });
      res.end(JSON.stringify({ error: 'Too many failed sign-ins', reason: 'too_many_failures' })); return;
    }
    if (lage === 'web') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<html>Login</html>'); return; }
    res.writeHead(Number(lage), { 'content-type': 'application/json' });
    res.end(JSON.stringify(lage === '402'
      ? { error: 'The trial ended.', renew_url: 'https://cachly.dev/setup-ai' } : { error: 'x' }));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  basis = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { await new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections(); }); });

function lauf(argv: string[], apiUrl: string, eingabe?: (zeile: string, sende: (o: object) => void) => boolean): Promise<string> {
  const heim = mkdtempSync(join(tmpdir(), 'cachly-absage-'));
  return new Promise((fertig) => {
    const kind = spawn(process.execPath, [TSX, join(WURZEL, 'src', 'index.ts'), ...argv], {
      cwd: heim,
      env: {
        PATH: process.env.PATH, HOME: heim, USERPROFILE: heim, CACHLY_NO_TELEMETRY: '1', CACHLY_API_URL: apiUrl,
        CACHLY_JWT: `cky_live_${'a'.repeat(32)}`, CACHLY_BRAIN_INSTANCE_ID: '11111111-2222-3333-4444-555555555555',
      },
    });
    let aus = '';
    let rest = '';
    const sende = (o: object): void => { kind.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...o })}\n`); };
    kind.stdout.on('data', (d: Buffer) => {
      aus += d; rest += d;
      const zeilen = rest.split('\n'); rest = zeilen.pop()!;
      for (const z of zeilen) if (eingabe?.(z, sende)) kind.kill();
    });
    kind.stderr.on('data', (d: Buffer) => { aus += d; });
    if (eingabe) sende({ id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
    else kind.stdin.end();
    kind.on('close', (code) => { rmSync(heim, { recursive: true, force: true }); fertig(`${aus}\n[exit ${code}]`); });
  });
}

const KRYPTISCH = /Unexpected token|stats HTTP|fetch failed|^\s+at .+:\d+:\d+/m;

describe('status: jede Absage nennt den naechsten Schritt', () => {
  it.each([
    ['401', /key was not accepted[\s\S]*mcp-server@latest login/],
    ['404', /no longer exists[\s\S]*cachly\.dev\/instances/],
    ['429', /Too many requests[\s\S]*Wait about a minute[\s\S]*mcp-server@latest login/],
    ['500', /Your key is fine[\s\S]*cachly\.dev\/status/],
    ['web', /web page instead of data[\s\S]*Wi-Fi/],
  ])('%s', async (lage, muster) => {
    const aus = await lauf(['status'], `${basis}/${lage}`);
    expect(aus).toMatch(muster);
    expect(aus).not.toMatch(KRYPTISCH);
    expect(aus).toContain('[exit 1]');
  }, 30_000);

  it('kein Netz: Adresse und Ursache', async () => {
    const aus = await lauf(['status'], 'http://127.0.0.1:1');
    expect(aus).toMatch(/Could not reach http:\/\/127\.0\.0\.1:1/);
    expect(aus).not.toMatch(KRYPTISCH);
  }, 30_000);
});

describe('init sagt, wenn niemand den Schluessel pruefen konnte', () => {
  it.each(['429', '500', 'web'])('%s', async (lage) => {
    const aus = await lauf(['init', '--yes', '--editor', 'cursor'], `${basis}/${lage}`);
    expect(aus).toMatch(/key could not be checked right now[\s\S]*mcp-server@latest doctor/);
    expect(aus).toContain('[exit 0]');
  }, 30_000);
});

describe('Werkzeugaufruf im Chat', () => {
  it.each([
    ['402', /The trial ended\.[\s\S]*Continue here: https:\/\/cachly\.dev\/setup-ai/],
    ['web', /web page instead of data/],
    ['gesperrt', /Too many failed sign-ins(?![\s\S]*key is fine)[\s\S]*mcp-server@latest login/],
  ])('%s', async (lage, muster) => {
    const aus = await lauf([], `${basis}/${lage}`, (zeile, sende) => {
      const j = JSON.parse(zeile) as { id?: number };
      if (j.id === 1) {
        sende({ method: 'notifications/initialized' });
        sende({ id: 2, method: 'tools/call', params: { name: 'smart_recall', arguments: { query: 'deploy timeout' } } });
      }
      return j.id === 2;
    });
    expect(aus.replace(/\\n/g, '\n')).toMatch(muster);
    expect(aus).not.toMatch(/Unexpected token/);
  }, 30_000);
});
