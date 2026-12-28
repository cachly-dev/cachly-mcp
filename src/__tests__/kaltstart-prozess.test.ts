/**
 * Kaltstart-Audit, 28.12.2026: was ein Fremder im Terminal liest, wenn unterwegs etwas fehlt. Echte Prozesse gegen eine
 * nachgebaute API; das Brain selbst ist nicht erreichbar, wie in vielen Firmennetzen.
 *
 * Vorher: 0 Lektionen, "MCP error -32603: This step needs a direct connection to you", und darunter "Brain is ready".
 * `learn-git` ausserhalb eines Repos meldete "✅ Brain learned from your commits." und Ausgang 0.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync, spawn } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const EINSTIEG = join(dirname(fileURLToPath(import.meta.url)), '..', 'index.ts');
const LADER = pathToFileURL(join(dirname(createRequire(import.meta.url).resolve('tsx/cli')), 'loader.mjs')).href;
const INSTANZ = '0b5c6d7e-aaaa-4bbb-8ccc-444455556666';

let ordner: string[] = [];
let server: Server | undefined;
afterEach(() => { for (const o of ordner) rmSync(o, { recursive: true, force: true, maxRetries: 5 }); ordner = []; server?.closeAllConnections(); server?.close(); });
const neu = (name: string) => { const o = mkdtempSync(join(tmpdir(), `kaltstart-${name}-`)); ordner.push(o); return o; };

const git = (o: string, ...a: string[]) => execFileSync('git', a, { cwd: o, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: { PATH: process.env.PATH, HOME: o, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'M', GIT_AUTHOR_EMAIL: 'm@x.de', GIT_COMMITTER_NAME: 'M', GIT_COMMITTER_EMAIL: 'm@x.de' } });
function repo(betreffe: string[]): string {
  const o = join(neu('repo'), 'shop-api');
  mkdirSync(o);
  git(o, 'init', '-q');
  git(o, 'remote', 'add', 'origin', 'https://github.com/acme/shop-api.git');
  for (const b of betreffe) { writeFileSync(join(o, 'cart.ts'), b); git(o, 'add', '-A'); git(o, 'commit', '-q', '-m', b); }
  return o;
}

/** Die API, wie autopilot sie braucht. Die Verbindung zum Brain zeigt auf einen Port, der alles abweist. `lernen`: Status fuer /learn. */
async function api(lernen = 200): Promise<{ url: string; gelernt: Array<{ topic: string; projekt?: { name: string } }> }> {
  const gelernt: Array<{ topic: string; projekt?: { name: string } }> = [];
  const brain = { id: INSTANZ, name: 'cachly', status: 'running', tier: 'free', region: 'eu', host: '127.0.0.1', port: 1, tls_enabled: false };
  server = createServer((req, res) => {
    let roh = '';
    req.on('data', (c) => { roh += String(c); });
    req.on('end', () => {
      const pfad = (req.url ?? '').split('?')[0]!;
      const antwort = pfad === '/auth/instant-trial' ? { api_key: 'cky_trial_probe0123456789abcdef', instance_id: INSTANZ, trial_ends_at: '2027-01-11T00:00:00Z' }
        : pfad === '/api/v1/instances' ? { data: [brain] }
          : pfad === `/api/v1/instances/${INSTANZ}` ? brain
            : pfad.endsWith('/connection') ? { host: '127.0.0.1', port: 1, password: 'x', tls_enabled: false, access: 'owner' }
              : pfad.endsWith('/role') ? { role: 'owner' }
                : pfad.endsWith('/export') ? { lessons: gelernt }
                  : pfad.endsWith('/memory') ? { lesson_count: gelernt.length } : {};
      const nein = pfad.endsWith('/learn') && lernen !== 200;
      if (pfad.endsWith('/learn') && !nein) gelernt.push(JSON.parse(roh) as { topic: string });
      res.writeHead(nein ? lernen : 200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(nein ? { error: 'This key can only read.' } : antwort));
    });
  });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, gelernt };
}

function lauf(args: string[], cwd: string, env: Record<string, string> = {}, vorher: string[] = []): Promise<{ code: number | null; text: string }> {
  const heim = neu('heim');
  return new Promise((ok) => {
    const kind = spawn(process.execPath, ['--import', LADER, ...vorher, EINSTIEG, ...args], {
      cwd, stdio: ['ignore', 'pipe', 'pipe'],
      env: { PATH: process.env.PATH, HOME: heim, USERPROFILE: heim, CACHLY_NO_TELEMETRY: '1', CACHLY_UPDATE_CHECK: 'false', CACHLY_AUTO_INDEX: 'false', ...env },
    });
    let text = '';
    kind.stdout.on('data', (d) => { text += String(d); });
    kind.stderr.on('data', (d) => { text += String(d); });
    kind.on('close', (code) => ok({ code, text }));
  });
}

describe('autopilot, wenn der Port des Brains gesperrt ist', () => {
  it('die Lektionen kommen ueber HTTPS, mit ihrem Projekt, und eine Zeile sagt es', async () => {
    const a = await api();
    const { code, text } = await lauf(['autopilot'], repo(['feat(cart): coupons', 'fix(cart): rounding of VAT']), { CACHLY_API_URL: a.url });
    expect(code, text).toBe(0);
    expect(a.gelernt.map((l) => l.projekt?.name)).toEqual(['shop-api', 'shop-api']);
    expect(text).toContain('Brain port is blocked on this network');
    expect(text).toMatch(/^ {3}cachly: saved 2 lessons \(fix:cart-\S+ \+1\) · project shop-api$/m);
    expect(text).toContain('Your Brain now holds 2 lessons');
    expect(text).not.toMatch(/MCP error|Brain is empty|could not be saved/);
  }, 90_000);

  it.each([[403, 'Next step: https://cachly.dev/instances'], [503, 'To try again: npx -y @cachly-dev/mcp-server@latest autopilot']])('nimmt die API auch ueber HTTPS nichts an (%i), steht der Grund da und wie es weitergeht', async (status, weiter) => {
    const a = await api(status);
    const { code, text } = await lauf(['autopilot'], repo(['fix(cart): rounding of VAT']), { CACHLY_API_URL: a.url });
    expect(code, text).toBe(0);
    expect(text).toContain(`not saved: HTTP ${status}: This key can only read.\n   ${weiter}\n`);
    expect(text).not.toMatch(/nothing new to save|cachly: saved/);
  }, 90_000);
});

describe('join, wie es die GitHub Action den Kollegen raet', () => {
  it('prueft den Zugriff auf das Brain des Teams und laesst die eingecheckten Dateien, wie sie sind', async () => {
    const a = await api();
    const o = repo(['feat: start']);
    // So schreibt die Action die Datei (sdk/github-action/action.yml, setup).
    writeFileSync(join(o, '.mcp.json'), `${JSON.stringify({ mcpServers: { cachly: { command: 'npx', args: ['-y', '@cachly-dev/mcp-server@latest'], env: { CACHLY_BRAIN_INSTANCE_ID: INSTANZ, CACHLY_API_URL: a.url } } } }, null, 2)}\n`);
    git(o, 'add', '-A');
    git(o, 'commit', '-q', '-m', 'chore: configure cachly');
    const { code, text } = await lauf(['join', '--brain', INSTANZ], o, { CACHLY_API_URL: a.url, CACHLY_JWT: 'cky_live_probe0123456789abcdef' });
    expect(code, text).toBe(0);
    expect(text).toContain(`Checking access to Brain ${INSTANZ}`);
    expect(git(o, 'diff', '--name-only')).toBe('');
  }, 60_000);
});

describe('Befehle, die nichts getan haben, melden keinen Erfolg', () => {
  it('learn-git ausserhalb eines Repos: der Grund, Ausgang 1, kein "Brain learned"', async () => {
    const a = await api();
    const { code, text } = await lauf(['learn-git', '.'], neu('leer'), { CACHLY_API_URL: a.url, CACHLY_JWT: 'cky_live_probe0123456789abcdef', CACHLY_BRAIN_INSTANCE_ID: INSTANZ });
    expect(code, text).toBe(1);
    expect(text).toContain('Not a git repository');
    expect(text).not.toContain('Brain learned');
  }, 60_000);

  it('learn-git ohne Git (schlankes Container-Abbild): nennt Git, nicht den Ordner', async () => {
    const a = await api();
    const { code, text } = await lauf(['learn-git', '.'], repo(['fix(cart): rounding of VAT']), { PATH: neu('pfad'), CACHLY_API_URL: a.url, CACHLY_JWT: 'cky_live_probe0123456789abcdef', CACHLY_BRAIN_INSTANCE_ID: INSTANZ });
    expect(code, text).toBe(1);
    expect(text).toContain('Git is not installed here');
    expect(text).not.toMatch(/Not a git repository|Brain learned/);
  }, 60_000);

  it('index in einem Ordner ohne Quelltext: der Grund, Ausgang 1, kein "Indexing complete"', async () => {
    const a = await api();
    const { code, text } = await lauf(['index', '.'], neu('leer'), { CACHLY_API_URL: a.url, CACHLY_JWT: 'cky_live_probe0123456789abcdef', CACHLY_BRAIN_INSTANCE_ID: INSTANZ });
    expect(code, text).toBe(1);
    expect(text).toContain('No matching files found');
    expect(text).not.toContain('Indexing complete');
  }, 60_000);

  it('upgrade ohne Netz: welche Adresse fehlt, welche Fassung da ist, was zu tun ist', async () => {
    const ohneNetz = `data:text/javascript,globalThis.fetch=async()=>{throw Object.assign(new TypeError("fetch failed"),{cause:{code:"ENOTFOUND"}})}`;
    const { code, text } = await lauf(['upgrade'], neu('leer'), {}, ['--import', ohneNetz]);
    expect(code).toBe(1);
    expect(text).toMatch(/Could not reach registry\.npmjs\.org[^\n]*\(ENOTFOUND\)\. You have v\d+\.\d+\.\d+/);
    expect(text).toContain('Check your network and run this again.');
    expect(text).not.toContain('fetch failed');
  }, 60_000);
});
