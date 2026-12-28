import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * ABNAHME Ende zu Ende: callToolHandler nimmt bei gesperrtem Brain-Port den
 * Weg ueber HTTPS :443 (https-fallback.ts), fuer Einzelaufrufe und fuer
 * cachly_tool-Stapel (steps).
 *
 * Kein Netz nach aussen: fetch ist eine Attrappe, und der "gesperrte" Port ist
 * ein frisch geschlossener Port auf 127.0.0.1 (echtes ECONNREFUSED von ioredis).
 *
 * API und Remote-MCP zeigen ebenfalls auf diesen geschlossenen Port. Grund
 * (CI, 17.12.2026): ein Hintergrundaufruf ausserhalb der fetch-Attrappe ging
 * an "api.verdrahtung.test:443", und die Netzsperre faerbte den Lauf rot,
 * obwohl alle Tests gruen waren. Auf 127.0.0.1 scheitert so ein Aufruf
 * sofort und lokal.
 */

const INST = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
/** Instanz hinter einem Schein-Valkey, der annimmt und mitten im Befehl abbricht. */
const INST_OFFEN = 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff';
let API = '';
let REMOTE = '';

interface Aufruf { url: string; method: string; body: unknown; headers: Record<string, string> }
const aufrufe: Aufruf[] = [];
let geschlossenerPort = 0;
let scheinPort = 0;
let schein: Server | undefined;
const scheinSockets = new Set<Socket>();

/**
 * Schein-Valkey: beantwortet Anmeldung, PING, INFO und SELECT, bricht bei
 * jedem anderen Befehl die Verbindung ab. So entsteht "Connection is closed"
 * auf einer Verbindung, die schon stand (Port offen).
 */
async function starteScheinValkey(): Promise<number> {
  schein = createServer((sock) => {
    scheinSockets.add(sock);
    sock.on('close', () => scheinSockets.delete(sock));
    sock.on('error', () => undefined);
    sock.on('data', (buf) => {
      // Mehrere Befehle koennen in einem Paket kommen (AUTH + INFO): jeden
      // einzeln beantworten, in Reihenfolge. Name = erstes Element des Arrays.
      const namen = [...buf.toString('utf8').matchAll(/\*\d+\r\n\$\d+\r\n([A-Za-z]+)\r\n/g)].map((m) => m[1].toUpperCase());
      for (const n of namen) {
        if (n === 'INFO') {
          const info = '# Server\r\nredis_version:7.2.0\r\nloading:0\r\n';
          sock.write(`$${Buffer.byteLength(info)}\r\n${info}\r\n`);
        } else if (n === 'PING') {
          sock.write('+PONG\r\n');
        } else if (['AUTH', 'SELECT', 'CLIENT', 'HELLO'].includes(n)) {
          sock.write('+OK\r\n');
        } else {
          sock.destroy();
          return;
        }
      }
    });
  });
  await new Promise<void>((r) => schein!.listen(0, '127.0.0.1', () => r()));
  return (schein.address() as AddressInfo).port;
}

/** Ein Port, auf dem garantiert niemand lauscht. */
async function freierGeschlossenerPort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()));
  const port = (s.address() as AddressInfo).port;
  await new Promise<void>((r) => s.close(() => r()));
  return port;
}

function antworte(url: string, init?: RequestInit): Response {
  const json = (daten: unknown, status = 200) =>
    new Response(JSON.stringify(daten), { status, headers: { 'content-type': 'application/json' } });
  if (url.startsWith(REMOTE)) {
    const body = JSON.parse(String(init?.body)) as { id: number; params: { name: string } };
    return json({ jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: `REMOTE:${body.params.name}` }] } });
  }
  if (url === `${API}/api/v1/instances/${INST}`) {
    return json({ id: INST, name: 'test', status: 'running', host: '127.0.0.1', port: geschlossenerPort, tls_enabled: false });
  }
  if (url === `${API}/api/v1/instances/${INST}/connection`) return json({ password: 'pw' });
  if (url === `${API}/api/v1/instances/${INST_OFFEN}`) {
    return json({ id: INST_OFFEN, name: 'offen', status: 'running', host: '127.0.0.1', port: scheinPort, tls_enabled: false });
  }
  // tls_enabled false: der Schein-Valkey spricht Klartext (brains-tls.ts, verbindungsWeg).
  if (url === `${API}/api/v1/instances/${INST_OFFEN}/connection`) return json({ password: 'pw', tls_enabled: false });
  return json({});
}

let callToolHandler: typeof import('../index.js').callToolHandler;
let fb: typeof import('../https-fallback.js');

beforeAll(async () => {
  geschlossenerPort = await freierGeschlossenerPort();
  scheinPort = await starteScheinValkey();
  API = `http://127.0.0.1:${geschlossenerPort}`;
  // Andere Herkunft als die API (localhost statt 127.0.0.1): sonst setzt die
  // API-Huelle um fetch ihre eigenen Koepfe auch auf den Remote-Aufruf.
  REMOTE = `http://localhost:${geschlossenerPort}/remote-mcp-attrappe`;
  process.env.CACHLY_API_URL = API;
  process.env.CACHLY_JWT = 'cky_live_verdrahtungstest1234';
  process.env.CACHLY_BRAIN_INSTANCE_ID = INST;
  // Eine eigene API-Adresse schaltet Kanal A ab (Self-Hosting); hier ausdruecklich an.
  process.env.CACHLY_REMOTE_MCP_URL = REMOTE;
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    aufrufe.push({
      url,
      method: init?.method ?? 'GET',
      body: init?.body ? (() => { try { return JSON.parse(String(init.body)); } catch { return init.body; } })() : undefined,
      headers: Object.fromEntries(new Headers(init?.headers ?? {}).entries()),
    });
    return antworte(url, init);
  }));
  ({ callToolHandler } = await import('../index.js'));
  fb = await import('../https-fallback.js');
}, 60_000);

afterAll(async () => {
  for (const sock of scheinSockets) sock.destroy();
  await new Promise<void>((r) => (schein ? schein.close(() => r()) : r()));
  vi.unstubAllGlobals();
  delete process.env.CACHLY_TRANSPORT;
  delete process.env.CACHLY_REMOTE_MCP_URL;
});

beforeEach(() => {
  aufrufe.length = 0;
  fb.vergissHttpsFallback();
  fb.vergissRemoteSperren();
});

const remoteAufrufe = () => aufrufe.filter((a) => a.url.startsWith(REMOTE));

describe('CACHLY_TRANSPORT=https', () => {
  beforeEach(() => { process.env.CACHLY_TRANSPORT = 'https'; });
  afterAll(() => { delete process.env.CACHLY_TRANSPORT; });

  it('ein Kernwerkzeug geht sofort an den Remote-MCP, ohne Instanz- oder Verbindungsabfrage', async () => {
    const res = await callToolHandler({ params: { name: 'smart_recall', arguments: { query: 'deploy', instance_id: INST } } });
    expect(res.isError).toBeUndefined();
    expect(res.content[0].text).toContain('REMOTE:smart_recall');
    expect(remoteAufrufe()).toHaveLength(1);
    expect(remoteAufrufe()[0].headers['x-cachly-instance']).toBe(INST);
    expect(aufrufe.some((a) => a.url.endsWith(`/instances/${INST}/connection`))).toBe(false);
  });

  it('cachly_tool steps: jeder Schritt laeuft ueber 443', async () => {
    const res = await callToolHandler({
      params: {
        name: 'cachly_tool',
        arguments: {
          steps: [
            { tool: 'smart_recall', arguments: { query: 'a', instance_id: INST } },
            { tool: 'learn_from_attempts', arguments: { topic: 't', outcome: 'success', what_worked: 'w', instance_id: INST } },
          ],
        },
      },
    });
    const parsed = JSON.parse(res.content[0].text) as { succeeded: number; results: { output: string }[] };
    expect(parsed.succeeded).toBe(2);
    expect(parsed.results[0].output).toContain('REMOTE:smart_recall');
    expect(parsed.results[1].output).toContain('REMOTE:learn_from_attempts');
  });

  // Ein eigener Ordner, nicht '.': In der CI liegt der Code als ausgepacktes Archiv da, ohne .git. brain_from_git
  // prueft zuerst den Ordner, und mit '.' war der Test hier gruen und dort rot (28.12.2026).
  const imOrdner = async (tun: (ordner: string) => Promise<void>) => {
    const ordner = mkdtempSync(join(tmpdir(), 'cachly-verdrahtung-'));
    try { await tun(ordner); } finally { rmSync(ordner, { recursive: true, force: true }); }
  };

  it('ein lokales Werkzeug wartet nicht auf den Port, sondern bekommt einen klaren Satz', () => imOrdner(async (repo) => {
    execFileSync('git', ['init', '-q', repo]);
    const start = Date.now();
    await expect(callToolHandler({ params: { name: 'brain_from_git', arguments: { instance_id: INST, repo_path: repo } } }))
      .rejects.toThrow(/direct connection|Brain port blocked/);
    expect(Date.now() - start).toBeLessThan(5_000);
  }));

  it('liegt es am Ordner, steht das da und nicht der gesperrte Port', () => imOrdner(async (keinRepo) => {
    const res = await callToolHandler({ params: { name: 'brain_from_git', arguments: { instance_id: INST, repo_path: keinRepo } } });
    expect(res.content[0].text).toContain(`Not a git repository: \`${keinRepo}\``);
    expect(aufrufe.some((a) => a.url.endsWith(`/instances/${INST}/connection`))).toBe(false);
  }));
});

describe('CACHLY_TRANSPORT=auto: erster Port-Fehler setzt den Riegel', () => {
  beforeEach(() => { delete process.env.CACHLY_TRANSPORT; });

  it('ECONNREFUSED auf dem Brain-Port -> Antwort kommt trotzdem, ueber 443', async () => {
    const res = await callToolHandler({ params: { name: 'smart_recall', arguments: { query: 'deploy', instance_id: INST } } });
    expect(res.isError).toBeUndefined();
    expect(res.content[0].text).toContain('REMOTE:smart_recall');
    expect(fb.istHttpsFallbackAktiv(INST)).toBe(true);
    // Der direkte Weg wurde wirklich versucht (Instanz und Zugangsdaten abgefragt).
    expect(aufrufe.some((a) => a.url.endsWith(`/instances/${INST}/connection`))).toBe(true);

    // Zweiter Aufruf: sofort ueber 443, kein neuer Verbindungsversuch.
    aufrufe.length = 0;
    const zwei = await callToolHandler({ params: { name: 'team_recall', arguments: { instance_id: INST } } });
    expect(zwei.content[0].text).toContain('REMOTE:team_recall');
    expect(aufrufe.some((a) => a.url.endsWith(`/instances/${INST}/connection`))).toBe(false);
  }, 60_000);

  it('CACHLY_TRANSPORT=tcp: kein Ausweichweg, der Fehler nennt CACHLY_TRANSPORT', async () => {
    process.env.CACHLY_TRANSPORT = 'tcp';
    let meldung = '';
    try {
      const res = await callToolHandler({ params: { name: 'smart_recall', arguments: { query: 'x', instance_id: INST } } });
      meldung = res.content[0].text;
    } catch (err) {
      meldung = (err as Error).message;
    } finally {
      delete process.env.CACHLY_TRANSPORT;
    }
    expect(meldung).not.toContain('REMOTE:');
    expect(meldung).toMatch(/Could not reach Brain instance/);
    expect(meldung).toMatch(/CACHLY_TRANSPORT/);
    expect(remoteAufrufe()).toHaveLength(0);
    expect(fb.istHttpsFallbackAktiv(INST)).toBe(false);
  }, 60_000);
});

describe('Fehler auf einer schon stehenden Verbindung schalten NICHT um', () => {
  beforeEach(() => { delete process.env.CACHLY_TRANSPORT; });

  it('"Connection is closed" bei offenem Port: kein Riegel, kein Aufruf an den Remote-MCP', async () => {
    try {
      await callToolHandler({ params: { name: 'smart_recall', arguments: { query: 'deploy', instance_id: INST_OFFEN } } });
    } catch { /* Fehler ist hier erlaubt, nur kein Umschalten */ }
    // Die Verbindung stand wirklich (Zugangsdaten geholt, Schein-Valkey erreicht).
    expect(aufrufe.some((a) => a.url.endsWith(`/instances/${INST_OFFEN}/connection`))).toBe(true);
    expect(fb.istHttpsFallbackAktiv(INST_OFFEN)).toBe(false);
    expect(remoteAufrufe()).toHaveLength(0);
  }, 60_000);
});
