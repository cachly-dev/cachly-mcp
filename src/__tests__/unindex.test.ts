import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import { createServer as createTcp, type AddressInfo, type Server as TcpServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/*
 * index_project legt jeden Auszug zweimal ab: im Wortindex und im semantischen
 * Speicher. Die Anleitung in 0.14.54 (`cache_delete`) erreichte nur die erste
 * Kopie. `unindex` muss beide loeschen, und nur, was der Index geschrieben hat.
 *
 * Hier laeuft die echte Befehlszeile gegen Ersatz-API, Ersatz-Speicher und
 * Ersatz-Vektorspeicher.
 */

const hier = dirname(fileURLToPath(import.meta.url));
const einstieg = join(hier, '..', 'index.ts');
const tsxCli = createRequire(import.meta.url).resolve('tsx/cli');
const INSTANZ = '44444444-5555-6666-7777-888888888888';
const CODE = 'cachly:sem:code';

// ── Ersatz-Speicher mit Inhalt ──────────────────────────────────────────────

const speicherInhalt = new Map<string, string>();

function antwort(b: string[]): string {
  const name = b[0]!.toUpperCase();
  const text = (s: string): string => `$${Buffer.byteLength(s)}\r\n${s}\r\n`;
  const liste = (l: string[]): string => `*${l.length}\r\n${l.map(text).join('')}`;
  if (name === 'INFO') return text('# Server\r\nredis_version:7.2.0\r\nloading:0\r\n');
  if (name === 'PING') return '+PONG\r\n';
  if (name === 'GET') { const w = speicherInhalt.get(b[1]!); return w === undefined ? '$-1\r\n' : text(w); }
  if (name === 'SCAN') {
    const muster = b[b.findIndex((t) => t.toUpperCase() === 'MATCH') + 1]!.replace(/\*$/, '');
    return `*2\r\n${text('0')}${liste([...speicherInhalt.keys()].filter((k) => k.startsWith(muster)))}`;
  }
  if (name === 'DEL') { let n = 0; for (const k of b.slice(1)) if (speicherInhalt.delete(k)) n++; return `:${n}\r\n`; }
  return '+OK\r\n';
}

function bediene(sock: Socket): void {
  let puffer = Buffer.alloc(0);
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
      sock.write(antwort(befehl));
    }
  });
}

// ── Ersatz-API samt Vektorspeicher ──────────────────────────────────────────

interface Eintrag { id: string; namespace: string; prompt: string }
let eintraege: Eintrag[] = [];
let geloeschtPerHttp: string[] = [];
let listeKaputt = false;
let bremseEinmal = false;

let api: Server;
let speicher: TcpServer;
let url = '';
let speicherPort = 0;
let heim = '';
const sockets = new Set<Socket>();

beforeAll(async () => {
  heim = mkdtempSync(join(tmpdir(), 'cachly-unindex-'));
  speicher = createTcp((s) => { sockets.add(s); bediene(s); });
  await new Promise<void>((r) => speicher.listen(0, '127.0.0.1', () => r()));
  speicherPort = (speicher.address() as AddressInfo).port;
  api = createServer((req, res) => {
    req.on('data', () => {});
    req.on('end', () => {
      const ziel = new URL(req.url ?? '/', 'http://x');
      const send = (status: number, daten: unknown, kopf: Record<string, string> = {}): void => {
        res.writeHead(status, { 'Content-Type': 'application/json', ...kopf });
        res.end(JSON.stringify(daten));
      };
      if (ziel.pathname === '/v1/sem/tok/entries' && req.method === 'GET') {
        if (listeKaputt) return send(500, { error: 'kaputt' });
        const ns = ziel.searchParams.get('namespace');
        const ab = Number(ziel.searchParams.get('offset') ?? 0);
        // Der Ersatz liefert je Seite hoechstens zwei: das Blaettern muss stimmen.
        const seite = eintraege.filter((e) => e.namespace === ns).slice(ab, ab + 2);
        return send(200, { data: seite.length ? seite : null, count: seite.length });
      }
      const weg = /^\/v1\/sem\/tok\/entries\/([^/]+)$/.exec(ziel.pathname);
      if (weg && req.method === 'DELETE') {
        if (bremseEinmal) { bremseEinmal = false; return send(429, { error: 'rate limit exceeded' }, { 'Retry-After': '1' }); }
        geloeschtPerHttp.push(weg[1]!);
        const vorher = eintraege.length;
        eintraege = eintraege.filter((e) => e.id !== weg[1]);
        return vorher === eintraege.length ? send(404, { error: 'entry not found' }) : send(200, { ok: true });
      }
      const inst = { id: INSTANZ, name: 'test', status: 'running', tier: 'free', region: 'eu', host: '127.0.0.1', port: speicherPort, tls_enabled: false, vector_token: 'tok' };
      send(200, ziel.pathname === `/api/v1/instances/${INSTANZ}` ? inst
        : ziel.pathname === `/api/v1/instances/${INSTANZ}/connection` ? { password: 'x', tls_enabled: false }
          : ziel.pathname === `/api/v1/instances/${INSTANZ}/role` ? { role: 'owner' }
            : ziel.pathname === '/api/v1/instances' ? { data: [inst] }
              : {});
    });
  });
  await new Promise<void>((r) => api.listen(0, '127.0.0.1', () => r()));
  url = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
});

afterAll(async () => {
  for (const s of sockets) s.destroy();
  await new Promise<void>((r) => speicher.close(() => r()));
  await new Promise<void>((r) => api.close(() => r()));
  rmSync(heim, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const lege = (id: string, prompt: string, wert?: string, namespace = CODE): void => {
  eintraege.push({ id, namespace, prompt });
  if (wert !== undefined) speicherInhalt.set(`${namespace}:val:${id}`, wert);
};

beforeEach(() => {
  speicherInhalt.clear();
  eintraege = [];
  geloeschtPerHttp = [];
  listeKaputt = false;
  bremseEinmal = false;
  // Vom Index: beide Kopien vorhanden.
  speicherInhalt.set('cachly:idx:tagebuch.md', 'File: tagebuch.md\nmein tagebuch');
  speicherInhalt.set('cachly:idx:hash:tagebuch.md', '1:1:a');
  lege('a', 'File: tagebuch.md\nmein tagebuch', 'tagebuch.md');
  // Stichwort-Kopie schon mit cache_delete entfernt, Vektor-Kopie noch da.
  lege('b', 'File: Dokumente/steuer.py\nbetrag = 1', 'Dokumente/steuer.py');
  // Auch der Wert-Schluessel fehlt schon.
  lege('c', 'File: alt.md\nalter auszug');
  // Fremdes: bleibt.
  lege('d', 'How do I reset a password?', 'Use the reset link');
  lege('e', 'File: notes\nwas soll darin stehen?', 'eine eigene Antwort');
  lege('f', 'File: x.md\nanderer Namensraum', 'x.md', 'cachly:sem');
  speicherInhalt.set('cachly:lesson:best:fix:login', '{"topic":"fix:login"}');
});

function cli(args: string[]): Promise<{ code: number | null; aus: string }> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined || /^CACHLY_|^CLAUDE_/.test(k)) continue;
    env[k] = v;
  }
  // Ausgefuehrt im Heimverzeichnis: Aufraeumen muss von ueberall gehen.
  const kind = spawn(process.execPath, [tsxCli, einstieg, ...args], {
    cwd: heim,
    env: {
      ...env, HOME: heim, USERPROFILE: heim, APPDATA: heim, LOCALAPPDATA: heim,
      CACHLY_API_URL: url, CACHLY_VECTOR_URL: `${url}/v1/sem/tok`, CACHLY_JWT: 'cky_live_unindex0000000000000000000000',
      CACHLY_BRAIN_INSTANCE_ID: INSTANZ, CACHLY_NO_TELEMETRY: '1', CACHLY_UPDATE_CHECK: 'false',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let aus = '';
  kind.stdout.on('data', (d) => { aus += d; });
  kind.stderr.on('data', (d) => { aus += d; });
  return new Promise((r) => kind.on('close', (code) => r({ code, aus })));
}

const schluessel = (): string[] => [...speicherInhalt.keys()].sort();

describe('unindex: beide Kopien des Code-Index', () => {
  it('ohne --yes: nur die Liste, nichts geloescht', async () => {
    const vorher = schluessel();
    const { code, aus } = await cli(['unindex']);
    expect(code, aus).toBe(0);
    for (const datei of ['tagebuch.md', 'Dokumente/steuer.py', 'alt.md']) expect(aus).toContain(datei);
    expect(aus).not.toContain('x.md');
    expect(aus).toContain('Nothing was removed');
    expect(aus).toContain('unindex --yes');
    expect(geloeschtPerHttp).toEqual([]);
    expect(schluessel()).toEqual(vorher);
  }, 60_000);

  it('--yes: beide Kopien weg, Fremdes bleibt', async () => {
    const { code, aus } = await cli(['unindex', '--yes']);
    expect(code, aus).toBe(0);
    expect(eintraege.map((e) => e.id).sort()).toEqual(['d', 'e', 'f']);
    expect(schluessel()).toEqual([
      'cachly:lesson:best:fix:login', 'cachly:sem:code:val:d', 'cachly:sem:code:val:e', 'cachly:sem:val:f',
    ]);
    expect(aus).toContain('3 semantic');
  }, 60_000);

  it('Bremse des Tarifs (429): wartet und loescht trotzdem alles', async () => {
    bremseEinmal = true;
    const { code, aus } = await cli(['unindex', '--yes']);
    expect(code, aus).toBe(0);
    expect(eintraege.map((e) => e.id).sort()).toEqual(['d', 'e', 'f']);
  }, 60_000);

  it('semantischer Speicher antwortet nicht: Exit 1, nichts geloescht, ehrlicher Satz', async () => {
    listeKaputt = true;
    const vorher = schluessel();
    const { code, aus } = await cli(['unindex', '--yes']);
    expect(code, aus).toBe(1);
    expect(aus).toContain('Nothing was removed');
    expect(schluessel()).toEqual(vorher);
  }, 60_000);
});
