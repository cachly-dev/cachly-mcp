import { afterEach, describe, expect, it, vi } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { brainKommtNoch, brainNichtBereitText, mitAusdauer, OffeneMeldungen } from '../setup-ausdauer.js';

/*
 * Anmeldung und Einrichtung ueberleben Abbruch und Aussetzer (22.12.2026).
 *
 * Echte Prozesse gegen eine nachgebaute API auf 127.0.0.1. Die API verhaelt
 * sich wie die echte: ein Schluessel laesst sich je Code genau einmal abholen.
 */

const hier = dirname(fileURLToPath(import.meta.url));
const einstieg = join(hier, '..', 'index.ts');
const tsxCli = createRequire(import.meta.url).resolve('tsx/cli');

const NEU = 'cky_live_neuangemeldet00000000000000000';
const EDITOR = 'cky_live_vomeditor000000000000000000000';
const INSTANZ = '11111111-2222-3333-4444-555555555555';

interface Lage {
  /** Zustand je Geraete-Code. */
  codes: Map<string, 'pending' | 'authorized' | 'weg'>;
  anfragen: string[];
  meldungen: Array<{ event: string; reason?: string }>;
  /** Status der Instanz je Abruf von GET /instances/:id; der letzte bleibt. */
  staende: string[];
  listenStatus: string;
  /** So oft antworten Liste und Anlegen zuerst mit 502. */
  aussetzer: number;
  leer: boolean;
}

describe('setup und join als echte Prozesse', () => {
  let aufraeumen: Array<() => void> = [];
  afterEach(() => { for (const f of aufraeumen.reverse()) f(); aufraeumen = []; });

  async function api(teil: Partial<Lage> = {}): Promise<Lage & { url: string }> {
    const l: Lage = {
      codes: new Map(), anfragen: [], meldungen: [], staende: ['running'], listenStatus: 'running', aussetzer: 0, leer: false, ...teil,
    };
    const brain = (status: string) => ({ id: INSTANZ, name: 'mein-brain', status, tier: 'free', region: 'eu' });
    const server = createServer((req, res) => {
      let roh = '';
      req.on('data', (c) => { roh += String(c); });
      req.on('end', () => {
        const pfad = (req.url ?? '').split('?')[0] ?? '';
        const json = (status: number, body: unknown) => {
          res.writeHead(status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(body));
        };
        if (pfad === '/api/v1/telemetry/mcp') {
          l.meldungen.push(JSON.parse(roh));
          return json(200, {});
        }
        l.anfragen.push(`${req.method} ${pfad}`);
        if (pfad === '/auth/device') {
          const nr = l.anfragen.filter((a) => a === 'POST /auth/device').length;
          l.codes.set(`dc-${nr}`, 'pending');
          return json(200, { device_code: `dc-${nr}`, user_code: `CODE-000${nr}`, verification_uri: 'http://127.0.0.1:9/device', interval: 0.05, expires_in: 1800 });
        }
        if (pfad === '/auth/device/token') {
          const dc = (JSON.parse(roh) as { device_code: string }).device_code;
          const stand = l.codes.get(dc);
          if (stand === 'pending') return json(200, { error: 'authorization_pending' });
          if (stand !== 'authorized') return json(400, { error: 'expired_token' });
          l.codes.set(dc, 'weg');
          return json(200, { access_token: NEU, token_type: 'api_key' });
        }
        if (pfad === '/api/v1/instances' || pfad === '/api/v1/instances/auto') {
          if (l.aussetzer > 0) { l.aussetzer--; return json(502, { error: 'bad gateway' }); }
          if (pfad.endsWith('/auto')) return json(201, { instance_id: INSTANZ, status: 'provisioning', created: true });
          return json(200, { data: l.leer ? [] : [brain(l.listenStatus)] });
        }
        if (pfad === `/api/v1/instances/${INSTANZ}`) {
          return json(200, brain(l.staende.length > 1 ? l.staende.shift()! : l.staende[0]!));
        }
        return json(404, { error: 'not found' });
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    aufraeumen.push(() => { server.closeAllConnections(); server.close(); });
    return Object.assign(l, { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` });
  }

  function heim(): string {
    const h = mkdtempSync(join(tmpdir(), 'cachly-ausdauer-'));
    aufraeumen.push(() => rmSync(h, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
    return h;
  }

  function starte(args: string[], url: string, h: string, meldungen = false) {
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (v === undefined || /^path$/i.test(k) || /^CACHLY_/.test(k)) continue;
      env[k] = v;
    }
    Object.assign(env, { PATH: '', HOME: h, USERPROFILE: h, APPDATA: h, CACHLY_API_URL: url, CACHLY_AUTO_INDEX: 'false' });
    if (!meldungen) env.CACHLY_NO_TELEMETRY = '1';
    // --import statt der tsx-Befehlszeile: so trifft ein Abbruch den Prozess selbst.
    const kind: ChildProcess = spawn(process.execPath, ['--import', pathToFileURL(join(dirname(tsxCli), 'loader.mjs')).href, einstieg, ...args], { env, cwd: h, stdio: ['pipe', 'pipe', 'pipe'] });
    let text = '';
    kind.stdout!.on('data', (c) => { text += String(c); });
    kind.stderr!.on('data', (c) => { text += String(c); });
    kind.stdin!.end();
    aufraeumen.push(() => { kind.kill('SIGKILL'); });
    const ende = new Promise<number | null>((r) => { kind.once('close', (c) => r(c)); });
    return {
      kind,
      ende,
      text: () => text,
      /** Wartet, bis die Ausgabe `teil` enthaelt. */
      bis: (teil: string) => vi.waitFor(() => { expect(text).toContain(teil); }, { timeout: 40_000, interval: 25 }),
    };
  }

  const ablage = (h: string): string | undefined => {
    const p = join(h, '.cachly', 'credentials.json');
    return existsSync(p) ? (JSON.parse(readFileSync(p, 'utf8')) as { apiKey?: string }).apiKey : undefined;
  };
  const gemerkt = (h: string) => existsSync(join(h, '.cachly', 'anmeldung-laeuft.json'));
  const anzahl = (l: Lage, a: string) => l.anfragen.filter((x) => x === a).length;

  it.each([
    ['autopilot', ['autopilot', '--instance-id', INSTANZ]],
    ['join', ['join', '--brain', INSTANZ]],
  ])('%s abgebrochen, im Browser freigegeben, neu gestartet: derselbe Code, kein zweiter Browsergang', async (_n, args) => {
    const l = await api();
    const h = heim();
    const erster = starte(args, l.url, h);
    await erster.bis('code=CODE-0001');
    await vi.waitFor(() => { expect(anzahl(l, 'POST /auth/device/token')).toBeGreaterThan(0); }, { timeout: 20_000 });
    erster.kind.kill('SIGKILL');
    await erster.ende;
    expect(gemerkt(h)).toBe(true);

    l.codes.set('dc-1', 'authorized'); // der Mensch bestaetigt, waehrend niemand fragt

    const zweiter = starte(args, l.url, h);
    await vi.waitFor(() => { expect(ablage(h)).toBe(NEU); }, { timeout: 40_000 });
    expect(await zweiter.ende).toBe(0);
    expect(anzahl(l, 'POST /auth/device')).toBe(1);
    expect(zweiter.text()).not.toContain('Open this URL');
    expect(gemerkt(h)).toBe(false);
  }, 90_000);

  it('neu gestartet, noch nicht freigegeben: zeigt denselben Code weiter', async () => {
    const l = await api();
    const h = heim();
    const args = ['autopilot', '--instance-id', INSTANZ];
    const erster = starte(args, l.url, h);
    await erster.bis('code=CODE-0001');
    erster.kind.kill('SIGKILL');
    await erster.ende;

    const zweiter = starte(args, l.url, h);
    await zweiter.bis('code=CODE-0001');
    expect(zweiter.text()).toContain('Continuing the sign-in from your last run');
    l.codes.set('dc-1', 'authorized');
    expect(await zweiter.ende).toBe(0);
    expect(anzahl(l, 'POST /auth/device')).toBe(1);
  }, 90_000);

  it('der gemerkte Code gilt nicht mehr: sofort ein frischer statt eines Fehlers', async () => {
    const l = await api();
    const h = heim();
    mkdirSync(join(h, '.cachly'));
    writeFileSync(join(h, '.cachly', 'anmeldung-laeuft.json'), JSON.stringify({
      deviceCode: 'dc-alt', userCode: 'ALTE-CODE', verifyUrl: 'http://127.0.0.1:9/device?code=ALTE-CODE',
      pollInterval: 50, deadline: Date.now() + 20 * 60_000, apiUrl: l.url,
    }));
    const lauf = starte(['autopilot', '--instance-id', INSTANZ], l.url, h);
    await lauf.bis('code=CODE-0001');
    l.codes.set('dc-1', 'authorized');
    expect(await lauf.ende).toBe(0);
    expect(lauf.text()).not.toContain('ALTE-CODE');
  }, 90_000);

  it.each([
    ['autopilot', ['autopilot', '--instance-id', INSTANZ], 'Signed in through your editor'],
    ['join', ['join', '--brain', INSTANZ], 'Signed in!'],
  ])('%s: der Editor war beim Abholen schneller, sein Schluessel gilt', async (_n, args, satz) => {
    const l = await api();
    const h = heim();
    const lauf = starte(args, l.url, h);
    await lauf.bis('code=CODE-0001');
    writeFileSync(join(h, '.cachly', 'credentials.json'), JSON.stringify({ apiKey: EDITOR }));
    l.codes.set('dc-1', 'weg');
    expect(await lauf.ende).toBe(0);
    expect(lauf.text()).toContain(satz);
    expect(ablage(h)).toBe(EDITOR);
  }, 90_000);

  it('login uebernimmt nie den alten Schluessel, wenn der Code ablaeuft', async () => {
    const l = await api();
    const h = heim();
    mkdirSync(join(h, '.cachly'));
    writeFileSync(join(h, '.cachly', 'credentials.json'), JSON.stringify({ apiKey: EDITOR }));
    const lauf = starte(['login'], l.url, h);
    await lauf.bis('code=CODE-0001');
    l.codes.set('dc-1', 'weg');
    expect(await lauf.ende).toBe(1);
    expect(lauf.text()).toContain('expired before it was confirmed');
  }, 90_000);

  it('502 bei der Instanzliste und ein noch schlafendes Brain beenden die Einrichtung nicht', async () => {
    const l = await api({ aussetzer: 2, listenStatus: 'sleeping', staende: ['waking', 'running'] });
    const h = heim();
    const lauf = starte(['autopilot', '--instance-id', INSTANZ], l.url, h);
    await lauf.bis('code=CODE-0001');
    l.codes.set('dc-1', 'authorized');
    expect(await lauf.ende).toBe(0);
    expect(anzahl(l, `GET /api/v1/instances/${INSTANZ}/connection`)).toBeGreaterThan(0);
    expect(anzahl(l, 'POST /api/v1/instances/auto')).toBe(0);
    expect(readFileSync(join(h, '.mcp.json'), 'utf8')).toContain(INSTANZ);
  }, 90_000);

  it('neues Konto: das Brain wird angelegt, sobald es laeuft, ist die Einrichtung fertig', async () => {
    const l = await api({ leer: true, staende: ['provisioning', 'running'] });
    const h = heim();
    const lauf = starte(['autopilot'], l.url, h);
    await lauf.bis('code=CODE-0001');
    l.codes.set('dc-1', 'authorized');
    expect(await lauf.ende).toBe(0);
    expect(anzahl(l, 'POST /api/v1/instances/auto')).toBe(1);
    expect(readFileSync(join(h, '.mcp.json'), 'utf8')).toContain(INSTANZ);
  }, 90_000);

  it('gesperrtes Brain: der Grund sofort, kein Warten', async () => {
    const l = await api({ listenStatus: 'suspended' });
    const h = heim();
    const lauf = starte(['autopilot', '--instance-id', INSTANZ], l.url, h);
    await lauf.bis('code=CODE-0001');
    l.codes.set('dc-1', 'authorized');
    expect(await lauf.ende).toBe(1);
    expect(lauf.text()).toContain('suspended because of billing');
    expect(lauf.text()).not.toContain('Waiting for your Brain');
  }, 90_000);

  it('der Grund eines Abbruchs kommt an, bevor der Prozess endet', async () => {
    const l = await api();
    const lauf = starte(['autopilot'], l.url, heim(), true);
    await lauf.bis('code=CODE-0001');
    l.codes.set('dc-1', 'weg');
    expect(await lauf.ende).toBe(1);
    const events = l.meldungen.map((m) => m.event);
    expect(events).toContain('device_flow_started');
    expect(l.meldungen.find((m) => m.event === 'device_flow_failed')?.reason).toBe('expired_token');
  }, 90_000);
});

describe('Bausteine', () => {
  const folge = (...a: Array<number | Error>) => vi.fn(async () => {
    const x = a.length > 1 ? a.shift()! : a[0]!;
    if (x instanceof Error) throw x;
    return new Response('{}', { status: x });
  });
  const schlafen = async () => { /* ohne Wartezeit */ };

  it('mitAusdauer wiederholt Aussetzer, nie eine klare Absage', async () => {
    const gut = folge(new Error('netz'), 503, 200);
    expect((await mitAusdauer(gut, { schlafen })).status).toBe(200);
    expect(gut).toHaveBeenCalledTimes(3);
    const absage = folge(401);
    expect((await mitAusdauer(absage, { schlafen })).status).toBe(401);
    expect(absage).toHaveBeenCalledTimes(1);
    const tot = folge(new Error('netz'));
    await expect(mitAusdauer(tot, { schlafen })).rejects.toThrow('netz');
    expect(tot).toHaveBeenCalledTimes(3);
  });

  it('jeder Brain-Status bekommt einen Satz mit dem Befehl', () => {
    for (const s of ['suspended', 'pending_payment', 'provisioning', 'failed', 'deleting']) {
      expect(brainNichtBereitText('b', s, 'npx X')).toContain('npx X');
    }
    expect(brainKommtNoch('sleeping')).toBe(true);
    expect(brainKommtNoch('suspended')).toBe(false);
  });

  it('OffeneMeldungen wartet auf Offenes, aber nie laenger als die Frist', async () => {
    const o = new OffeneMeldungen();
    let da = false;
    o.merke(new Promise<void>((r) => { setTimeout(() => { da = true; r(); }, 20); }));
    o.merke(Promise.reject(new Error('egal')));
    await o.abwarten();
    expect(da).toBe(true);
    o.merke(new Promise(() => { /* haengt */ }));
    const ab = Date.now();
    await o.abwarten(50);
    expect(Date.now() - ab).toBeLessThan(1000);
  });
});
