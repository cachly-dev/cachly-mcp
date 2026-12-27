import { afterEach, describe, expect, it, vi } from 'vitest';
import { spawn } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { anmeldungEndeText, leseTokenAntwort, pruefeGespeichertenSchluessel } from '../setup-zugang.js';

/*
 * Einrichtung ohne zweite Anmeldung und ohne Sackgasse (22.12.2026), siehe
 * setup-zugang.ts. Echter Prozess gegen eine nachgebaute API auf 127.0.0.1.
 */

const hier = dirname(fileURLToPath(import.meta.url));
const einstieg = join(hier, '..', 'index.ts');
const tsxCli = createRequire(import.meta.url).resolve('tsx/cli');

const GESPEICHERT = 'cky_live_gespeichert000000000000000000';
const NEU = 'cky_live_neuangemeldet00000000000000000';
const TEST = 'cky_trial_abcdefgh12345678';
const INSTANZ = '11111111-2222-3333-4444-555555555555';
const FREMD = '99999999-2222-3333-4444-555555555555';
const PAIR = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';

interface Anfrage { pfad: string; auth: string }

/**
 * @param tokenAntworten Antworten auf /auth/device/token der Reihe nach; ein
 *   Einmal-Code (--pair) bekommt immer expired_token.
 */
async function gegenstelle(
  tokenAntworten: Array<[number, unknown]> = [[200, { access_token: NEU }]],
  gueltig: string[] = [GESPEICHERT],
): Promise<{ url: string; anfragen: Anfrage[]; server: Server }> {
  const anfragen: Anfrage[] = [];
  let n = 0;
  const server = createServer((req, res) => {
    let roh = '';
    req.on('data', (c) => { roh += String(c); });
    req.on('end', () => {
      const pfad = (req.url ?? '').split('?')[0] ?? '';
      const auth = String(req.headers.authorization ?? '');
      anfragen.push({ pfad, auth });
      const json = (status: number, body: unknown) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      if (pfad === '/auth/device') {
        return json(200, { device_code: 'dc-1', user_code: 'ABCD-2345', verification_uri: 'http://127.0.0.1:9/device', interval: 0 });
      }
      if (pfad === '/auth/device/token') {
        if (roh.includes(PAIR)) return json(400, { error: 'expired_token' });
        const [status, body] = tokenAntworten[Math.min(n++, tokenAntworten.length - 1)]!;
        if (status === 0) { res.destroy(); return; } // Leitung reisst ab
        return json(status, body);
      }
      if (pfad === '/api/v1/instances') {
        if (!gueltig.some((k) => auth === `Bearer ${k}`)) return json(401, { error: 'unauthorized' });
        // "stopped": waehleInstanz findet nichts Laufendes, der Lauf endet hier.
        return json(200, { data: [{ id: INSTANZ, name: 'b', status: 'stopped', tier: 'free', region: 'eu' }] });
      }
      if (pfad === `/api/v1/instances/${INSTANZ}/memory`) return json(200, {});
      return json(404, { error: 'not found' });
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, anfragen, server };
}

async function starte(args: string[], apiUrl: string, heim: string): Promise<{ code: number | null; ausgabe: string }> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined || /^path$/i.test(k) || /^CACHLY_/.test(k)) continue;
    env[k] = v;
  }
  Object.assign(env, { PATH: '', HOME: heim, USERPROFILE: heim, APPDATA: heim, CACHLY_API_URL: apiUrl, CACHLY_NO_TELEMETRY: '1' });
  const kind = spawn(process.execPath, [tsxCli, einstieg, ...args], { env, cwd: heim, stdio: ['pipe', 'pipe', 'pipe'] });
  let ausgabe = '';
  kind.stdout.on('data', (c) => { ausgabe += String(c); });
  kind.stderr.on('data', (c) => { ausgabe += String(c); });
  kind.stdin.end();
  const code = await new Promise<number | null>((r) => {
    const t = setTimeout(() => { kind.kill(); r(null); }, 50_000);
    kind.once('close', (c) => { clearTimeout(t); r(c); });
  });
  return { code, ausgabe };
}

describe('Einrichtung als echter Prozess', () => {
  let aufraeumen: Array<() => void> = [];
  afterEach(() => { for (const f of aufraeumen) f(); aufraeumen = []; });

  function heimMit(schluessel?: string): string {
    const heim = mkdtempSync(join(tmpdir(), 'cachly-setup-'));
    aufraeumen.push(() => rmSync(heim, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
    if (schluessel) {
      mkdirSync(join(heim, '.cachly'));
      writeFileSync(join(heim, '.cachly', 'credentials.json'), JSON.stringify({ apiKey: schluessel }));
    }
    return heim;
  }
  const ablage = (heim: string): string | undefined => {
    const pfad = join(heim, '.cachly', 'credentials.json');
    return existsSync(pfad) ? (JSON.parse(readFileSync(pfad, 'utf8')) as { apiKey?: string }).apiKey : undefined;
  };
  const anmeldungen = (a: Anfrage[]) => a.filter((x) => x.pfad === '/auth/device').length;

  it('zweiter Lauf: der gespeicherte Schluessel erspart die Anmeldung', async () => {
    const g = await gegenstelle();
    aufraeumen.push(() => g.server.close());
    const { ausgabe } = await starte(['autopilot', '--instance-id', INSTANZ], g.url, heimMit(GESPEICHERT));
    expect(anmeldungen(g.anfragen)).toBe(0);
    expect(ausgabe).toContain('Already signed in on this machine');
  }, 60_000);

  it('Netz faellt waehrend des Wartens aus: einmal sagen, weiter warten, Anmeldung gelingt', async () => {
    const weg: [number, unknown] = [0, null];
    const g = await gegenstelle([weg, weg, weg, weg, [200, { access_token: NEU }]], [NEU]);
    aufraeumen.push(() => g.server.close());
    const heim = heimMit();
    const { ausgabe } = await starte(['autopilot'], g.url, heim);
    expect(ausgabe.split('cachly cannot be reached right now').length - 1).toBe(1);
    expect(ausgabe).toContain('your code stays valid');
    expect(ablage(heim)).toBe(NEU);
  }, 60_000);

  it.each([
    ['login meldet immer neu an', ['login'], GESPEICHERT, [GESPEICHERT]],
    ['abgelehnter Schluessel: Anmeldung', ['autopilot'], GESPEICHERT, []],
    ['Schluessel ohne das gewuenschte Brain: Anmeldung', ['autopilot', '--instance-id', FREMD], GESPEICHERT, [GESPEICHERT]],
    ['abgelehnter Test-Schluessel: Anmeldung, nie still ein zweites Test-Brain', ['autopilot'], TEST, []],
  ])('%s', async (_name, args, schluessel, gueltig) => {
    const g = await gegenstelle(undefined, gueltig);
    aufraeumen.push(() => g.server.close());
    await starte(args, g.url, heimMit(schluessel));
    expect(anmeldungen(g.anfragen)).toBe(1);
  }, 60_000);

  // Bis 0.14.82 verlangte der zweite Lauf eines Test-Nutzers eine Anmeldung: der
  // gespeicherte Test-Schluessel zaehlte nicht.
  it('gueltiger Test-Schluessel: weiter ohne Anmeldung, der Weg ins eigene Konto steht da', async () => {
    const g = await gegenstelle(undefined, [TEST]);
    aufraeumen.push(() => g.server.close());
    const heim = heimMit(TEST);
    const { ausgabe } = await starte(['autopilot'], g.url, heim);
    expect(anmeldungen(g.anfragen)).toBe(0);
    expect(g.anfragen.filter((a) => a.pfad === '/auth/instant-trial')).toHaveLength(0);
    expect(ausgabe).toContain('Using the free test Brain on this machine');
    expect(ausgabe).toContain('npx -y @cachly-dev/mcp-server@latest login');
    expect(ablage(heim)).toBe(TEST);
  }, 60_000);

  it('verbrauchter --pair-Code: weiter mit der Anmeldung statt Abbruch', async () => {
    const g = await gegenstelle();
    aufraeumen.push(() => g.server.close());
    const { ausgabe } = await starte(['autopilot', '--pair', PAIR, '--instance-id', INSTANZ], g.url, heimMit());
    expect(ausgabe).toContain('already been used or expired');
    expect(anmeldungen(g.anfragen)).toBe(1);
  }, 60_000);

  it('verbrauchter --pair-Code beim zweiten Lauf: der gespeicherte Schluessel reicht', async () => {
    const g = await gegenstelle();
    aufraeumen.push(() => g.server.close());
    await starte(['autopilot', '--pair', PAIR, '--instance-id', INSTANZ], g.url, heimMit(GESPEICHERT));
    expect(anmeldungen(g.anfragen)).toBe(0);
  }, 60_000);

  it('--pair ohne Brain-Angabe wechselt nie still in ein gespeichertes Konto', async () => {
    const g = await gegenstelle();
    aufraeumen.push(() => g.server.close());
    await starte(['autopilot', '--pair', PAIR], g.url, heimMit(GESPEICHERT));
    expect(anmeldungen(g.anfragen)).toBe(1);
  }, 60_000);

  it('init --pair, zweiter Lauf: richtet mit dem gespeicherten Schluessel ein', async () => {
    const g = await gegenstelle();
    aufraeumen.push(() => g.server.close());
    const heim = heimMit(GESPEICHERT);
    const { ausgabe } = await starte(['init', '--pair', PAIR, '--instance-id', INSTANZ], g.url, heim);
    expect(ausgabe).toContain('continuing with the key saved on this machine');
    expect(existsSync(join(heim, '.mcp.json'))).toBe(true);
  }, 60_000);

  it('429 waehrend des Wartens beendet die Anmeldung nicht, der Schluessel liegt danach sofort in der Ablage', async () => {
    const g = await gegenstelle([[429, { error: 'too many requests' }], [200, { access_token: NEU }]], [NEU]);
    aufraeumen.push(() => g.server.close());
    const heim = heimMit();
    // Das gewuenschte Brain laeuft nicht: der Lauf scheitert NACH der Anmeldung.
    const { code, ausgabe } = await starte(['autopilot', '--instance-id', INSTANZ], g.url, heim);
    expect(ausgabe).toContain('Authorized!');
    expect(code).toBe(1);
    expect(ablage(heim)).toBe(NEU);
  }, 60_000);

  it('ein Test-Schluessel bleibt liegen, solange die Einrichtung nicht fertig ist', async () => {
    const g = await gegenstelle(undefined, [NEU]);
    aufraeumen.push(() => g.server.close());
    const heim = heimMit(TEST);
    await starte(['autopilot', '--instance-id', INSTANZ], g.url, heim);
    expect(ablage(heim)).toBe(TEST);
  }, 60_000);

  it('abgelaufener Code: klarer Satz mit dem Befehl fuer einen neuen', async () => {
    const g = await gegenstelle([[400, { error: 'expired_token' }]]);
    aufraeumen.push(() => g.server.close());
    const { code, ausgabe } = await starte(['autopilot'], g.url, heimMit());
    expect(code).toBe(1);
    expect(ausgabe).toContain('expired before it was confirmed');
    expect(ausgabe).toContain('npx -y @cachly-dev/mcp-server@latest autopilot');
    expect(ausgabe).not.toContain('Aborting');
  }, 60_000);

  it('join: 429 waehrend des Wartens ist kein Ende', async () => {
    const g = await gegenstelle([[429, { error: 'too many requests' }], [200, { access_token: NEU }]]);
    aufraeumen.push(() => g.server.close());
    const { ausgabe } = await starte(['join', '--brain', INSTANZ], g.url, heimMit());
    expect(ausgabe).toContain('Signed in!');
  }, 60_000);
});

describe('Bausteine', () => {
  it('leseTokenAntwort: 429 bremst, 408/5xx und Nicht-JSON sind Aussetzer', async () => {
    expect(await leseTokenAntwort(new Response('{"error":"x"}', { status: 429 }))).toEqual({ error: 'slow_down' });
    for (const status of [408, 500, 503]) {
      expect(await leseTokenAntwort(new Response('{"error":"x"}', { status }))).toBeNull();
    }
    expect(await leseTokenAntwort(new Response('<html>', { status: 200 }))).toBeNull();
    expect(await leseTokenAntwort(new Response('{"error":"expired_token"}', { status: 400 }))).toEqual({ error: 'expired_token' });
  });

  it('anmeldungEndeText nennt immer den Befehl', () => {
    for (const grund of ['timeout', 'expired_token', 'access_denied', 'sonst']) {
      expect(anmeldungEndeText(grund, 'npx X')).toContain('npx X');
    }
  });

  it('pruefeGespeichertenSchluessel: ohne brauchbare Antwort "unklar"', async () => {
    const f = (r: Response | Error) => vi.fn(async () => { if (r instanceof Error) throw r; return r; }) as unknown as typeof fetch;
    expect(await pruefeGespeichertenSchluessel('http://x', 'k', undefined, f(new Error('netz')))).toBe('unklar');
    expect(await pruefeGespeichertenSchluessel('http://x', 'k', undefined, f(new Response('', { status: 503 })))).toBe('unklar');
    expect(await pruefeGespeichertenSchluessel('http://x', 'k', undefined, f(new Response('', { status: 403 })))).toBe('abgelehnt');
  });
});
