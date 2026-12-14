import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import { createServer as createTcp, type AddressInfo, type Server as TcpServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/*
 * Datenschutz-Fehler, gemessen am 14.12.2026 mit Hermes Agent 1.0.3: Der Client
 * startet MCP-Server im Heimverzeichnis. Nach dem ersten Werkzeugaufruf
 * indizierte cachly sein Arbeitsverzeichnis, ungeprueft: 149 private Dateien aus
 * HOME, je 1200 Zeichen, landeten im Brain.
 *
 * Hier laeuft der echte Server gegen eine Ersatz-API und einen Ersatz-Speicher.
 * Gemessen wird, welche Dateien er wirklich hineinschreibt.
 */

const hier = dirname(fileURLToPath(import.meta.url));
const einstieg = join(hier, '..', 'index.ts');
const tsxCli = createRequire(import.meta.url).resolve('tsx/cli');
const INSTANZ = '44444444-5555-6666-7777-888888888888';
const SCHLUESSEL = 'cky_live_autoindex00000000000000000000';

// ── Ersatz-Speicher: genug RESP, um Befehle anzunehmen und mitzuschreiben ───

let befehle: string[][] = [];

function antwort(b: string[]): string {
  const name = b[0]!.toUpperCase();
  const text = (s: string): string => `$${Buffer.byteLength(s)}\r\n${s}\r\n`;
  if (name === 'INFO') return text('# Server\r\nredis_version:7.2.0\r\nloading:0\r\n');
  if (name === 'PING') return '+PONG\r\n';
  if (['GET', 'HGET', 'LPOP', 'RPOP', 'LINDEX', 'EVAL', 'EVALSHA'].includes(name)) return '$-1\r\n';
  if (['SCAN', 'HSCAN', 'SSCAN', 'ZSCAN'].includes(name)) return '*2\r\n$1\r\n0\r\n*0\r\n';
  if (name === 'MGET') return `*${b.length - 1}\r\n${'$-1\r\n'.repeat(b.length - 1)}`;
  if (['KEYS', 'LRANGE', 'SMEMBERS', 'HGETALL', 'ZRANGE', 'ZREVRANGE', 'ZRANGEBYSCORE', 'ZREVRANGEBYSCORE', 'HMGET', 'XRANGE'].includes(name)) return '*0\r\n';
  if (name === 'TTL') return ':-2\r\n';
  if (name === 'TYPE') return '+none\r\n';
  if (['DEL', 'EXISTS', 'EXPIRE', 'INCR', 'INCRBY', 'LPUSH', 'RPUSH', 'SADD', 'SREM', 'ZADD', 'HSET', 'HINCRBY', 'PUBLISH', 'SCARD', 'ZCARD', 'LLEN'].includes(name)) return ':1\r\n';
  return '+OK\r\n';
}

function bediene(sock: Socket): void {
  let puffer = Buffer.alloc(0);
  let sammeln: string[] | null = null;
  sock.on('error', () => {});
  sock.on('data', (d) => {
    puffer = Buffer.concat([puffer, d]);
    for (;;) {
      let pos = 0;
      const zeile = (): string | null => {
        const ende = puffer.indexOf('\r\n', pos);
        if (ende === -1) return null;
        const z = puffer.subarray(pos, ende).toString();
        pos = ende + 2;
        return z;
      };
      const kopf = zeile();
      if (kopf === null || !kopf.startsWith('*')) return;
      const befehl: string[] = [];
      for (let i = 0; i < Number(kopf.slice(1)); i++) {
        const laenge = zeile();
        if (laenge === null) return;
        const n = Number(laenge.slice(1));
        if (puffer.length < pos + n + 2) return;
        befehl.push(puffer.subarray(pos, pos + n).toString());
        pos += n + 2;
      }
      puffer = puffer.subarray(pos);
      befehle.push(befehl);
      const name = befehl[0]!.toUpperCase();
      if (name === 'MULTI') { sammeln = []; sock.write('+OK\r\n'); continue; }
      if (name === 'EXEC') { const alle = sammeln ?? []; sammeln = null; sock.write(`*${alle.length}\r\n${alle.join('')}`); continue; }
      if (sammeln) { sammeln.push(antwort(befehl)); sock.write('+QUEUED\r\n'); continue; }
      sock.write(antwort(befehl));
    }
  });
}

/** Die Dateien, die in den Wortindex geschrieben wurden. */
const imIndex = (): string[] => befehle
  .filter((b) => b[0]!.toUpperCase() === 'SET' && b[1]!.startsWith('cachly:idx:') && !b[1]!.startsWith('cachly:idx:hash:'))
  .map((b) => b[1]!.slice('cachly:idx:'.length).replace(/\\/g, '/'))
  .sort();

let api: Server;
let speicher: TcpServer;
let url = '';
let speicherPort = 0;
const sockets = new Set<Socket>();

beforeAll(async () => {
  speicher = createTcp((s) => { sockets.add(s); bediene(s); });
  await new Promise<void>((r) => speicher.listen(0, '127.0.0.1', () => r()));
  speicherPort = (speicher.address() as AddressInfo).port;
  api = createServer((req, res) => {
    req.on('data', () => {});
    req.on('end', () => {
      const pfad = (req.url ?? '').split('?')[0];
      const inst = { id: INSTANZ, name: 'test', status: 'running', tier: 'free', region: 'eu', host: '127.0.0.1', port: speicherPort, tls_enabled: false };
      const daten = pfad === `/api/v1/instances/${INSTANZ}` ? inst
        : pfad === `/api/v1/instances/${INSTANZ}/connection` ? { password: 'x', tls_enabled: false }
          : pfad === `/api/v1/instances/${INSTANZ}/role` ? { role: 'owner' }
            : pfad === '/api/v1/instances' ? { data: [inst] }
              : {};
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(daten));
    });
  });
  await new Promise<void>((r) => api.listen(0, '127.0.0.1', () => r()));
  url = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
});

afterAll(async () => {
  for (const s of sockets) s.destroy();
  await new Promise<void>((r) => speicher.close(() => r()));
  await new Promise<void>((r) => api.close(() => r()));
});

let wurzel = '';
let heim = '';
let projekt = '';
let kinder: ChildProcessWithoutNullStreams[] = [];

const lege = (basis: string, datei: string, inhalt = 'const geheim = 1;\n'): void => {
  mkdirSync(dirname(join(basis, datei)), { recursive: true });
  writeFileSync(join(basis, datei), inhalt);
};

beforeEach(() => {
  befehle = [];
  wurzel = mkdtempSync(join(tmpdir(), 'cachly-autoindex-'));
  heim = join(wurzel, 'benutzer', 'ich');
  projekt = join(heim, 'code', 'app');
  lege(heim, 'tagebuch.md');
  lege(heim, 'Dokumente/steuer.py');
  lege(heim, '.geheim/notiz.md');
  lege(projekt, 'package.json', '{}\n');
  lege(projekt, 'src/start.ts');
  lege(projekt, '.venv/lib/fremd.py');
  lege(projekt, '.claude/worktrees/x/kopie.ts');
});

afterEach(async () => {
  for (const k of kinder.splice(0)) {
    const zu = new Promise<void>((r) => (k.exitCode !== null ? r() : k.on('close', () => r())));
    k.kill();
    await zu;
  }
  rmSync(wurzel, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function umgebung(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined || /^path$/i.test(k) || /^CACHLY_|^CLAUDE_/.test(k)) continue;
    env[k] = v;
  }
  return {
    ...env, PATH: '', HOME: heim, USERPROFILE: heim, APPDATA: heim, LOCALAPPDATA: heim, HERMES_HOME: '',
    CACHLY_API_URL: url, CACHLY_JWT: SCHLUESSEL, CACHLY_BRAIN_INSTANCE_ID: INSTANZ,
    CACHLY_NO_TELEMETRY: '1', CACHLY_UPDATE_CHECK: 'false', CACHLY_STARTWISSEN: 'false', ...extra,
  };
}

/** Der Server, wie ein Client ihn startet: `cwd` ist sein Arbeitsverzeichnis. */
function starteServer(cwd: string, extra: Record<string, string> = {}) {
  const kind = spawn(process.execPath, [tsxCli, einstieg], { cwd, env: umgebung(extra), stdio: ['pipe', 'pipe', 'pipe'] });
  kinder.push(kind);
  let ausgabe = '';
  let fehler = '';
  kind.stdout.on('data', (d) => { ausgabe += d; });
  kind.stderr.on('data', (d) => { fehler += d; });
  const sende = (m: unknown): void => { kind.stdin.write(`${JSON.stringify(m)}\n`); };
  let naechste = 1;
  async function frage(method: string, params: unknown): Promise<string> {
    const id = naechste++;
    sende({ jsonrpc: '2.0', id, method, params });
    for (let i = 0; i < 600; i++) {
      const treffer = ausgabe.split('\n').find((z) => z.includes(`"id":${id}`) && z.startsWith('{'));
      if (treffer) return treffer;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`keine Antwort auf ${method}\n${fehler}`);
  }
  return {
    async werkzeug(name: string, args: Record<string, unknown>): Promise<string> {
      if (naechste === 1) {
        await frage('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'probe', version: '1' } });
        sende({ jsonrpc: '2.0', method: 'notifications/initialized' });
      }
      return frage('tools/call', { name, arguments: args });
    },
  };
}

/** Wartet, bis `da` gilt, hoechstens `ms`. */
async function warte(da: () => boolean, ms: number): Promise<void> {
  const bis = Date.now() + ms;
  while (!da() && Date.now() < bis) await new Promise((r) => setTimeout(r, 100));
}

/** Der Auto-Index laeuft nach der Antwort im Hintergrund: ihm Zeit geben. */
async function ersterAufruf(cwd: string, erwartetDateien: boolean): Promise<string[]> {
  await starteServer(cwd).werkzeug('list_remembered', {});
  await warte(() => imIndex().length > 0, erwartetDateien ? 20_000 : 4_000);
  // Ein laufender Index schreibt Datei fuer Datei: warten, bis nichts mehr kommt.
  let zuletzt = -1;
  while (zuletzt !== befehle.length) { zuletzt = befehle.length; await new Promise((r) => setTimeout(r, 500)); }
  return imIndex();
}

describe('Auto-Index beim ersten Werkzeugaufruf', () => {
  it('im Heimverzeichnis: keine einzige Datei', async () => {
    expect(await ersterAufruf(heim, false)).toEqual([]);
  }, 60_000);

  it('im Ordner ueber dem Heimverzeichnis: keine einzige Datei', async () => {
    expect(await ersterAufruf(dirname(heim), false)).toEqual([]);
  }, 60_000);

  it('Heimverzeichnis mit package.json und .git: trotzdem keine Datei', async () => {
    lege(heim, 'package.json', '{}\n');
    mkdirSync(join(heim, '.git'));
    expect(await ersterAufruf(heim, false)).toEqual([]);
  }, 60_000);

  it('Ordner ohne Projektmerkmal (Downloads): keine Datei', async () => {
    const lose = join(heim, 'Downloads');
    lege(lose, 'vertrag.md');
    expect(await ersterAufruf(lose, false)).toEqual([]);
  }, 60_000);

  it('echtes Projekt: wird weiter indiziert, Punkt-Ordner nicht', async () => {
    expect(await ersterAufruf(projekt, true)).toEqual(['src/start.ts']);
  }, 60_000);
});

describe('index_project auf Zuruf', () => {
  it.each([
    ['das Heimverzeichnis', () => heim],
    ['den Ordner darueber', () => dirname(heim)],
    ['die Wurzel', () => (process.platform === 'win32' ? `${wurzel.slice(0, 2)}\\` : '/')],
  ])('%s: abgelehnt mit klarem Satz, nichts gelesen', async (_n, ziel) => {
    const server = starteServer(projekt);
    const text = await server.werkzeug('index_project', { instance_id: INSTANZ, dir: ziel(), max_files: 3 });
    expect(text).toContain('index_project does not read');
    expect(imIndex().filter((d) => d !== 'src/start.ts')).toEqual([]);
  }, 60_000);

  it('CLI `index <Heimverzeichnis>`: Exit 1, nichts gelesen', async () => {
    const kind = spawn(process.execPath, [tsxCli, einstieg, 'index', heim], { cwd: projekt, env: umgebung(), stdio: ['ignore', 'pipe', 'pipe'] });
    kinder.push(kind as unknown as ChildProcessWithoutNullStreams);
    let ausgabe = '';
    kind.stdout.on('data', (d) => { ausgabe += d; });
    kind.stderr.on('data', (d) => { ausgabe += d; });
    const code = await new Promise<number | null>((r) => kind.on('close', r));
    expect(code, ausgabe).toBe(1);
    expect(ausgabe).toContain('cachly does not index your home folder');
    expect(ausgabe).not.toContain('Indexing complete');
    expect(imIndex()).toEqual([]);
  }, 60_000);
});

/*
 * Derselbe Fehler auf dem zweiten Weg: Wer seine Einstellungsdateien mit Git
 * verwaltet (Dotfiles), hat im Heimverzeichnis ein Repo. Der erste Sitzungsstart
 * und session_end lernten daraus Commit-Betreffe und schickten sie ins Brain.
 */
describe('Git-Geschichte, die von selbst gelernt wird', () => {
  const BETREFF = 'fix: zugang zur privaten steuerablage repariert';
  const mitGit = { PATH: process.env.PATH ?? process.env.Path ?? '' };

  function macheRepo(ordner: string): void {
    const env = { ...process.env, GIT_CONFIG_GLOBAL: join(wurzel, 'keine-gitconfig'), GIT_CONFIG_NOSYSTEM: '1' };
    const git = (...args: string[]): void => {
      execFileSync('git', ['-c', 'user.name=probe', '-c', 'user.email=probe@example.invalid', ...args], { cwd: ordner, env, stdio: 'ignore' });
    };
    git('init', '-q');
    lege(ordner, 'einstellung.txt', 'a\n');
    git('add', 'einstellung.txt');
    // session_end lernt nur aus Commits mit Text (mindestens 120 Zeichen).
    git('commit', '-q', '-m', BETREFF, '-m', 'Die Ablage der Unterlagen war nach dem Umzug nicht mehr erreichbar. Ursache war ein alter Pfad in der Einstellung; er ist jetzt ersetzt.');
  }

  const hochgeladen = (): boolean => befehle.some((b) => b.some((teil) => teil.includes('steuerablage')));

  it.each([
    ['im Heimverzeichnis', () => heim],
    ['in einem Unterordner des Heim-Repos', () => join(heim, 'Dokumente')],
  ])('erster Sitzungsstart %s: kein Commit-Betreff geht hoch', async (_n, cwd) => {
    macheRepo(heim);
    await starteServer(cwd(), mitGit).werkzeug('list_remembered', {});
    expect(hochgeladen()).toBe(false);
  }, 60_000);

  it('erster Sitzungsstart im Projekt: lernt weiter aus Git', async () => {
    macheRepo(projekt);
    await starteServer(projekt, mitGit).werkzeug('list_remembered', {});
    expect(hochgeladen()).toBe(true);
  }, 60_000);

  it('session_end mit dem Heimverzeichnis: kein Commit-Betreff geht hoch', async () => {
    macheRepo(heim);
    await starteServer(projekt, mitGit).werkzeug('session_end', { instance_id: INSTANZ, summary: 'fertig', workspace_path: heim });
    expect(hochgeladen()).toBe(false);
  }, 60_000);

  it('session_end im Projekt: lernt weiter aus den Commits', async () => {
    macheRepo(projekt);
    await starteServer(projekt, mitGit).werkzeug('session_end', { instance_id: INSTANZ, summary: 'fertig', workspace_path: projekt });
    expect(hochgeladen()).toBe(true);
  }, 60_000);
});
