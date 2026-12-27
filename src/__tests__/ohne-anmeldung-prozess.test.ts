import { afterEach, describe, expect, it, vi } from 'vitest';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { merkeAnmeldung } from '../laufende-anmeldung.js';

/*
 * Zuerst das Test-Brain, dann erst eine Anmeldung (27.12.2026). Abendbericht vom
 * Vortag, 7 Tage: Device Flow 7 gestartet, 0 fertig; Setup-Wizard 1 zu 0.
 *
 *  1. `autopilot` und `setup` verlangten ohne Schluessel immer die Anmeldung im
 *     Browser, auch wenn die API ein Test-Brain hergab.
 *  2. Ein einziger Aussetzer beim Sofort-Test stellte den Editor fuer den Rest
 *     seines Lebens vor die Anmeldung.
 *
 * Echte Prozesse gegen eine nachgebaute API auf 127.0.0.1. PATH ist leer: kein
 * Browser, kein git.
 */

const hier = dirname(fileURLToPath(import.meta.url));
const einstieg = join(hier, '..', 'index.ts');
const lader = pathToFileURL(join(dirname(createRequire(import.meta.url).resolve('tsx/cli')), 'loader.mjs')).href;

const TEST = 'cky_trial_ohneanmeldung00000000000000';
const KONTO = 'cky_live_eigeneskonto000000000000000';
const INSTANZ = '11111111-2222-3333-4444-555555555555';
const FREMD = '99999999-2222-3333-4444-555555555555';

interface Meldung { event: string; tool?: string; reason?: string; instance_id?: string }

describe('Ohne Schluessel: zuerst das Test-Brain (echte Prozesse)', () => {
  let aufraeumen: Array<() => void> = [];
  afterEach(() => { for (const f of aufraeumen.reverse()) f(); aufraeumen = []; });

  /** `testAntworten`: Status von /auth/instant-trial der Reihe nach, der letzte gilt weiter. */
  async function api(testAntworten: number[] = [201]) {
    const lage = {
      pfade: [] as string[], meldungen: [] as Meldung[], tests: 0, freigegeben: false, abgelaufen: false,
      wieOft: (p: string) => lage.pfade.filter((x) => x === p).length,
      namen: () => lage.meldungen.map((m) => m.event),
    };
    const server = createServer((req, res) => {
      let roh = '';
      req.on('data', (c) => { roh += String(c); });
      req.on('end', () => {
        const pfad = (req.url ?? '').split('?')[0] ?? '';
        const auth = String(req.headers.authorization ?? '');
        lage.pfade.push(pfad);
        const json = (status: number, body: unknown) => {
          res.writeHead(status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(body));
        };
        if (pfad === '/api/v1/telemetry/mcp') { lage.meldungen.push(JSON.parse(roh) as Meldung); return json(200, { ok: true }); }
        if (pfad === '/auth/instant-trial') {
          const status = testAntworten[Math.min(lage.tests++, testAntworten.length - 1)]!;
          if (status !== 201) return json(status, { error: status === 403 ? 'sign_in_required' : 'x' });
          return json(201, { api_key: TEST, instance_id: INSTANZ, trial: true });
        }
        if (pfad === '/auth/device') {
          return json(200, { device_code: 'dc-1', user_code: 'ABCD-EFGH', verification_uri: 'http://127.0.0.1:9/device', interval: 0.05, expires_in: 1800 });
        }
        if (pfad === '/auth/device/token') {
          if (lage.abgelaufen) return json(400, { error: 'expired_token' });
          return lage.freigegeben ? json(200, { access_token: KONTO }) : json(200, { error: 'authorization_pending' });
        }
        if (auth !== `Bearer ${TEST}` && auth !== `Bearer ${KONTO}`) return json(401, { error: 'unauthorized' });
        const brain = { id: INSTANZ, name: 'test-brain', status: 'running', tier: 'free', region: 'eu' };
        if (pfad === '/api/v1/instances') return json(200, { data: [brain] });
        if (pfad === `/api/v1/instances/${INSTANZ}`) return json(200, brain);
        return json(404, { error: 'not found' });
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    aufraeumen.push(() => { server.closeAllConnections(); server.close(); });
    return Object.assign(lage, { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` });
  }

  function ordner(name = 'heim'): string {
    const h = mkdtempSync(join(tmpdir(), `cachly-ohne-anmeldung-${name}-`));
    aufraeumen.push(() => rmSync(h, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
    return h;
  }

  function starte(args: string[], heim: string, mehr: Record<string, string>, projekt = heim) {
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      // CI weg: sonst liefe auf dem Bau-Rechner ein anderer Weg als beim Menschen.
      if (v === undefined || /^(path|ci)$/i.test(k) || /^CACHLY_/.test(k)) continue;
      env[k] = v;
    }
    Object.assign(env, { PATH: '', HOME: heim, USERPROFILE: heim, APPDATA: heim, CACHLY_AUTO_INDEX: 'false', CACHLY_STARTWISSEN: 'false', CACHLY_UPDATE_CHECK: 'false' }, mehr);
    const kind = spawn(process.execPath, ['--import', lader, einstieg, ...args], { env, cwd: projekt, stdio: ['pipe', 'pipe', 'pipe'] });
    aufraeumen.push(() => { kind.kill('SIGKILL'); });
    let text = '';
    kind.stdout.on('data', (c) => { text += String(c); });
    kind.stderr.on('data', (c) => { text += String(c); });
    const ende = new Promise<number | null>((r) => { kind.once('close', (c) => r(c)); });
    return { kind, ende, text: () => text };
  }
  const ablage = (heim: string) => JSON.parse(readFileSync(join(heim, '.cachly', 'credentials.json'), 'utf8')) as { apiKey?: string; instanceId?: string };

  it.each([['autopilot'], ['setup']])('`%s` ist fertig, ohne dass sich jemand anmeldet', async (befehl) => {
    const l = await api();
    const heim = ordner();
    const lauf = starte([befehl], heim, { CACHLY_API_URL: l.url });
    lauf.kind.stdin.end();
    expect(await lauf.ende, lauf.text()).toBe(0);

    expect(l.wieOft('/auth/device')).toBe(0);
    expect(l.tests).toBe(1);
    expect(ablage(heim)).toMatchObject({ apiKey: TEST, instanceId: INSTANZ });
    expect(existsSync(join(heim, '.mcp.json'))).toBe(true);
    expect(readFileSync(join(heim, '.mcp.json'), 'utf8')).not.toContain(TEST);

    // Der Mensch erfaehrt, was das ist, wie er es behaelt, und was gilt, wenn er schon ein Konto hat.
    const text = lauf.text();
    expect(text).toContain('Free test Brain created: no account, no sign-in');
    expect(text).toContain('Brain is ready');
    expect(text).toContain('npx -y @cachly-dev/mcp-server@latest claim');
    expect(text.match(/@latest login/g)!.length).toBeGreaterThanOrEqual(2);
    // Das Dashboard verlangt ein Konto: kein Link dorthin.
    expect(text).not.toContain('Dashboard:');

    const namen = l.namen();
    expect(namen).toContain('setup_completed');
    expect(namen).not.toContain('device_flow_started');
    expect(namen).not.toContain('setup_auth_started');
    expect(l.meldungen.filter((m) => m.event === 'instant_trial_started')).toEqual([
      expect.objectContaining({ tool: 'setup', instance_id: INSTANZ }),
    ]);
  }, 60_000);

  it('zweites Projekt auf demselben Rechner: dasselbe Test-Brain, keine Anmeldung', async () => {
    const l = await api();
    const heim = ordner();
    for (const projekt of [ordner('a'), ordner('b')]) {
      const lauf = starte(['autopilot'], heim, { CACHLY_API_URL: l.url }, projekt);
      lauf.kind.stdin.end();
      expect(await lauf.ende, lauf.text()).toBe(0);
      expect(existsSync(join(projekt, '.mcp.json'))).toBe(true);
    }
    expect(l.tests).toBe(1);
    expect(l.wieOft('/auth/device')).toBe(0);
  }, 60_000);

  it('ein 502 waehrend eines Deploys fuehrt niemanden zur Anmeldung', async () => {
    const l = await api([502, 502, 201]);
    const lauf = starte(['autopilot'], ordner(), { CACHLY_API_URL: l.url });
    lauf.kind.stdin.end();
    expect(await lauf.ende, lauf.text()).toBe(0);
    expect(l.tests).toBe(3);
    expect(l.wieOft('/auth/device')).toBe(0);
  }, 60_000);

  it('gibt es keinen Test (Schalter aus, Grenze erreicht), geht es mit der Anmeldung weiter', async () => {
    const l = await api([403]);
    l.freigegeben = true;
    const heim = ordner();
    const lauf = starte(['autopilot'], heim, { CACHLY_API_URL: l.url });
    lauf.kind.stdin.end();
    expect(await lauf.ende, lauf.text()).toBe(0);
    expect(l.tests).toBe(1);
    expect(lauf.text()).toContain('not available right now');
    expect(lauf.text()).toContain('Dashboard:');
    expect(ablage(heim).apiKey).toBe(KONTO);
  }, 60_000);

  // Wer schon ein Konto hat, bekommt nie still ein zweites Brain daneben.
  it.each<[string, string[], Record<string, string>]>([
    ['login', ['login'], {}],
    ['--instance-id', ['autopilot', '--instance-id', FREMD], {}],
    ['CACHLY_BRAIN_INSTANCE_ID', ['autopilot'], { CACHLY_BRAIN_INSTANCE_ID: FREMD }],
    ['CACHLY_API_KEY', ['autopilot'], { CACHLY_API_KEY: KONTO }],
    ['Bau-Rechner (CI)', ['autopilot'], { CI: 'true' }],
  ])('%s: Anmeldung, kein Test-Brain', async (_, args, mehr) => {
    const l = await api();
    const lauf = starte(args, ordner(), { CACHLY_API_URL: l.url, ...mehr });
    lauf.kind.stdin.end();
    await vi.waitFor(() => { expect(lauf.text()).toContain('code=ABCD-EFGH'); }, { timeout: 30_000, interval: 25 });
    expect(l.tests).toBe(0);
  }, 60_000);

  it('ein Schluessel, der nur in der Projektdatei steht: kein zweites Konto, und er bleibt dort', async () => {
    const l = await api();
    const heim = ordner();
    const projekt = ordner('projekt');
    const eintrag = JSON.stringify({ mcpServers: { cachly: { command: 'npx', args: ['-y', '@cachly-dev/mcp-server@latest'], env: { CACHLY_JWT: KONTO } } } });
    writeFileSync(join(projekt, '.mcp.json'), eintrag);
    const lauf = starte(['autopilot'], heim, { CACHLY_API_URL: l.url }, projekt);
    lauf.kind.stdin.end();
    await vi.waitFor(() => { expect(lauf.text()).toContain('code=ABCD-EFGH'); }, { timeout: 30_000, interval: 25 });
    expect(l.tests).toBe(0);
    expect(readFileSync(join(projekt, '.mcp.json'), 'utf8')).toBe(eintrag);
  }, 60_000);

  it('eine angefangene Anmeldung geht vor: ihr Code ist vielleicht schon bestaetigt', async () => {
    const l = await api();
    l.freigegeben = true;
    const heim = ordner();
    merkeAnmeldung({
      deviceCode: 'dc-1', userCode: 'ABCD-EFGH', verifyUrl: 'http://127.0.0.1:9/device?code=ABCD-EFGH',
      pollInterval: 50, deadline: Date.now() + 20 * 60_000, apiUrl: l.url,
    }, { home: heim });
    const lauf = starte(['autopilot'], heim, { CACHLY_API_URL: l.url });
    lauf.kind.stdin.end();
    expect(await lauf.ende, lauf.text()).toBe(0);
    expect(l.tests).toBe(0);
    expect(ablage(heim).apiKey).toBe(KONTO);
  }, 60_000);

  // ── Der Editor ────────────────────────────────────────────────────────────

  /** Startet den Server wie ein Editor. `rufe` schickt einen Werkzeugaufruf und gibt den Text zurueck. */
  async function editor(l: { url: string }, heim: string, mehr: Record<string, string> = {}) {
    const s = starte([], heim, { CACHLY_API_URL: l.url, ...mehr });
    const sende = (o: object) => s.kind.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...o })}\n`);
    let puffer = '';
    const antworten = new Map<number, string>();
    s.kind.stdout.on('data', (c) => {
      puffer += String(c);
      for (let nl = puffer.indexOf('\n'); nl >= 0; nl = puffer.indexOf('\n')) {
        const zeile = puffer.slice(0, nl); puffer = puffer.slice(nl + 1);
        try {
          const j = JSON.parse(zeile) as { id?: number; result?: { content?: Array<{ text?: string }> }; error?: { message?: string } };
          if (typeof j.id === 'number') antworten.set(j.id, j.error?.message ?? (j.result?.content ?? []).map((x) => x.text ?? '').join('\n'));
        } catch { /* keine Antwort */ }
      }
    });
    const warte = (id: number) => vi.waitFor(() => { if (!antworten.has(id)) throw new Error('noch nichts'); return antworten.get(id)!; }, { timeout: 40_000, interval: 25 });
    sende({ id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } });
    await warte(0);
    sende({ method: 'notifications/initialized' });
    let n = 0;
    return { text: s.text, rufe: () => { const id = ++n; sende({ id, method: 'tools/call', params: { name: 'get_api_status', arguments: {} } }); return warte(id); } };
  }

  /**
   * Eine Uhr, die sich vorstellen laesst: liegt die Datei da, ist es 61 s spaeter.
   * So laeuft die Abkuehlung (60 s) ohne eine Minute Wartezeit ab.
   */
  function uhr(): { env: Record<string, string>; vor: () => void } {
    const o = ordner('uhr');
    const datei = join(o, 'spaeter');
    const lade = join(o, 'uhr.mjs');
    writeFileSync(lade, `import { existsSync } from 'node:fs';\nconst jetzt = Date.now.bind(Date);\nDate.now = () => jetzt() + (existsSync(${JSON.stringify(datei)}) ? 61_000 : 0);\n`);
    return { env: { NODE_OPTIONS: `--import=${pathToFileURL(lade).href}` }, vor: () => writeFileSync(datei, '') };
  }

  it('Editor: war die API beim ersten Aufruf weg, holt ein spaeterer das Test-Brain statt der Anmeldung', async () => {
    const l = await api([502, 502, 502, 201]);
    const heim = ordner();
    const u = uhr();
    const e = await editor(l, heim, u.env);

    const erste = await e.rufe();
    expect(erste).toContain('the user must sign in once');
    // Direkt danach: derselbe Link, kein neuer Code, keine neue Anfrage.
    expect(await e.rufe()).toContain('Signing you in');
    expect(l.tests).toBe(3);
    expect(l.wieOft('/auth/device')).toBe(1);

    u.vor();
    const spaeter = await e.rufe();
    expect(spaeter).toContain('a test Brain was created');
    expect(spaeter).not.toContain('Signing you in');
    expect(l.tests).toBe(4);
    expect(l.wieOft('/auth/device')).toBe(1);
    expect(ablage(heim)).toMatchObject({ apiKey: TEST, instanceId: INSTANZ });

    // Der Link von vorhin laeuft ab, waehrend der Mensch laengst arbeitet. Gescheitert ist niemand.
    const bisher = l.wieOft('/auth/device/token');
    l.abgelaufen = true;
    await vi.waitFor(() => { expect(l.wieOft('/auth/device/token')).toBeGreaterThan(bisher); }, { timeout: 10_000, interval: 25 });
    await new Promise((r) => setTimeout(r, 400));
    expect(l.namen()).not.toContain('device_flow_failed');
  }, 60_000);

  it('Editor: wer den Link danach doch noch bestaetigt, landet im eigenen Konto', async () => {
    const l = await api([502, 502, 502, 201]);
    const heim = ordner();
    const u = uhr();
    const e = await editor(l, heim, u.env);
    await e.rufe();
    u.vor();
    await e.rufe();
    expect(ablage(heim).apiKey).toBe(TEST);
    l.freigegeben = true;
    await vi.waitFor(() => { expect(ablage(heim).apiKey).toBe(KONTO); }, { timeout: 20_000, interval: 50 });
    await vi.waitFor(() => { expect(l.namen()).toContain('device_flow_completed'); }, { timeout: 5_000, interval: 50 });
  }, 60_000);

  it('Editor: eine Anmeldung, die der Mensch selbst gestartet hat, unterbricht kein Test-Brain', async () => {
    const l = await api();
    const heim = ordner();
    merkeAnmeldung({
      deviceCode: 'dc-1', userCode: 'ABCD-EFGH', verifyUrl: 'http://127.0.0.1:9/device?code=ABCD-EFGH',
      pollInterval: 5000, deadline: Date.now() + 20 * 60_000, apiUrl: l.url,
    }, { home: heim });
    const e = await editor(l, heim);
    expect(await e.rufe()).toContain('Signing you in');
    expect(l.tests).toBe(0);
  }, 60_000);

  it.each<[string, Record<string, string>, RegExp]>([
    ['ohne Brain', {}, /sets up a free test Brain, no sign-in needed/],
    ['mit einem fremden Brain in der Umgebung', { CACHLY_BRAIN_INSTANCE_ID: FREMD }, /shows a link to sign in once/],
  ])('Editor %s: der Hinweis beim Start sagt, was der erste Aufruf tut', async (_, mehr, satz) => {
    const l = await api([403]);
    const e = await editor(l, ordner(), mehr);
    await vi.waitFor(() => { expect(e.text()).toMatch(satz); }, { timeout: 10_000, interval: 25 });
  }, 60_000);

  it('ein alter Test-Schluessel im Ordner macht aus `autopilot --pair` kein fremdes Konto', async () => {
    // Der Code ist verbraucht, und der gespeicherte Schluessel kennt das Brain nicht.
    const l = await api();
    const heim = ordner();
    mkdirSync(join(heim, '.cachly'));
    writeFileSync(join(heim, '.cachly', 'credentials.json'), JSON.stringify({ apiKey: TEST }));
    const lauf = starte(['autopilot', '--pair', 'a1b2c3d4e5f60718293a4b5c6d7e8f90', '--instance-id', FREMD], heim, { CACHLY_API_URL: l.url });
    lauf.kind.stdin.end();
    await vi.waitFor(() => { expect(lauf.text()).toContain('code=ABCD-EFGH'); }, { timeout: 30_000, interval: 25 });
    expect(l.tests).toBe(0);
    expect(ablage(heim).apiKey).toBe(TEST);
  }, 60_000);
});
