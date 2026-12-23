import { createServer, type Server as HttpServer } from 'node:http';
import { spawn, type ChildProcess } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import {
  ABLEHNUNG_TTL_MS,
  ANLEITUNG_OHNE_KOPF,
  BegrenzterSpeicher,
  MAX_AUTH_KOPF,
  ZUGANG_MAX,
  ZUGANG_TTL_MS,
  ZugangAbgelehnt,
  baueKontext,
  baueZugangsAufloeser,
  bauePruefGrenze,
  leseAufruferIp,
  bereinigeArgumente,
  hashDesSchluessels,
  imMandant,
  istRemoteErlaubt,
  leseBearer,
  leseInstanzKopf,
  leseMcpPfad,
  mandantKontext,
  poolSchluessel,
  waehleRemoteInstanz,
  instanzWahlFehlerText,
  PFAD_EIGENE_BINDUNG,
} from '../remote-zugang.js';
import { rsaAussteller, unterschreibe, zugangsAnsprueche } from './helfer/test-jwt.js';
import { connect } from 'node:net';

/**
 * ABNAHME Remote-MCP (HTTP-Modus): hinter /mcp steht das Brain des Aufrufers.
 * Der Kern ist die Trennung der Mandanten, nicht die Bequemlichkeit.
 */

const KEY_A = 'cky_live_AAAAAAAAAAAAAAAAAAAAAAAA';
const KEY_B = 'cky_live_BBBBBBBBBBBBBBBBBBBBBBBB';
const INST_1 = '11111111-1111-4111-8111-111111111111';
const INST_2 = '22222222-2222-4222-8222-222222222222';
const INST_3 = '33333333-3333-4333-8333-333333333333';
/** Ein Schluessel mit ZWEI Brains (INST_1, INST_2), wie das OpenBot-Konto vom 21.12.2026. */
const KEY_MEHR = 'cky_live_MEHRMEHRMEHRMEHRMEHRMEHR';
const KEY_GEBUNDEN = 'cky_live_gebunden_0123456789abcdef';

describe('Kopf lesen', () => {
  it('nimmt Bearer mit cky_-Schluessel', () => {
    expect(leseBearer(`Bearer ${KEY_A}`)).toEqual({ art: 'ok', schluessel: KEY_A });
    expect(leseBearer(`bearer   ${KEY_A}`)).toEqual({ art: 'ok', schluessel: KEY_A });
  });

  it('fehlender oder leerer Kopf ist "fehlt", kein Fehler', () => {
    expect(leseBearer(undefined)).toEqual({ art: 'fehlt' });
    expect(leseBearer('   ')).toEqual({ art: 'fehlt' });
  });

  it('lehnt Basic, Token ohne Schema und fremde Formen ab', () => {
    expect(leseBearer('Basic dXNlcjpwYXNz')).toEqual({ art: 'abgelehnt', grund: 'kein-bearer' });
    expect(leseBearer(KEY_A)).toEqual({ art: 'abgelehnt', grund: 'kein-bearer' });
    expect(leseBearer('Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc')).toEqual({ art: 'abgelehnt', grund: 'form' });
    expect(leseBearer('Bearer cky_ kurz')).toEqual({ art: 'abgelehnt', grund: 'kein-bearer' });
  });

  it('begrenzt die Kopfgroesse', () => {
    const lang = `Bearer cky_${'a'.repeat(MAX_AUTH_KOPF)}`;
    expect(leseBearer(lang)).toEqual({ art: 'abgelehnt', grund: 'zu-lang' });
    // Die Grenze stieg am 20.11.2026 von 256 auf 8192 Zeichen, weil Keycloak-
    // Zugangstokens 1 bis 2 KB lang sind. Ein ueberlanger cky_-Schluessel kommt
    // trotzdem nicht durch: seine Form laesst hoechstens 204 Zeichen zu.
    expect(MAX_AUTH_KOPF).toBe(8192);
    expect(leseBearer(`Bearer cky_${'a'.repeat(400)}`)).toEqual({ art: 'abgelehnt', grund: 'form' });
  });

  it('doppelter Kopf wird abgelehnt', () => {
    expect(leseBearer([`Bearer ${KEY_A}`, `Bearer ${KEY_B}`])).toEqual({ art: 'abgelehnt', grund: 'mehrfach' });
  });

  it('der Grund einer Ablehnung enthaelt nie den Kopf', () => {
    const r = leseBearer('Bearer cky_!!!!!!!!!!!!!!!!!!!');
    expect(JSON.stringify(r)).not.toContain('!!!!');
  });

  it('X-Cachly-Instance: nur UUID', () => {
    expect(leseInstanzKopf(INST_1.toUpperCase())).toEqual({ art: 'ok', instanzId: INST_1 });
    expect(leseInstanzKopf(undefined)).toEqual({ art: 'fehlt' });
    expect(leseInstanzKopf('../../etc/passwd')).toEqual({ art: 'abgelehnt' });
    expect(leseInstanzKopf('x'.repeat(5000))).toEqual({ art: 'abgelehnt' });
    expect(leseInstanzKopf([INST_1, INST_2])).toEqual({ art: 'abgelehnt' });
  });
});

describe('Pool-Schluessel', () => {
  it('enthaelt den Hash des Schluessels und die Instanz, nie den Schluessel', () => {
    const k = poolSchluessel(KEY_A, INST_1);
    expect(k).toBe(`${hashDesSchluessels(KEY_A)}:${INST_1}`);
    expect(k).not.toContain(KEY_A);
    expect(k).not.toContain('cky_');
  });

  it('gleiche Instanz mit anderem Schluessel ergibt einen anderen Eintrag', () => {
    expect(poolSchluessel(KEY_A, INST_1)).not.toBe(poolSchluessel(KEY_B, INST_1));
    expect(poolSchluessel(KEY_A, INST_1)).not.toBe(poolSchluessel(KEY_A, INST_2));
    expect(poolSchluessel(KEY_A, INST_1)).not.toBe(INST_1);
  });

  it('ein Pool mit diesen Schluesseln gibt einem fremden Schluessel nichts heraus', () => {
    const pool = new BegrenzterSpeicher<string>({ max: 10, ttlMs: 1000 });
    pool.set(poolSchluessel(KEY_A, INST_1), 'verbindung-von-A');
    expect(pool.get(poolSchluessel(KEY_B, INST_1))).toBeUndefined();
    expect(pool.get(INST_1)).toBeUndefined();
    expect(pool.get(poolSchluessel(KEY_A, INST_1))).toBe('verbindung-von-A');
  });
});

describe('Begrenzter Speicher: Ablaufzeit und Obergrenze', () => {
  it('ein Eintrag laeuft nach der Lebensdauer ab, auch wenn er oft benutzt wird', () => {
    let t = 0;
    const weg: string[] = [];
    const s = new BegrenzterSpeicher<string>({ max: 5, ttlMs: 600_000, jetzt: () => t, beiEntfernen: (_w, g) => weg.push(g) });
    s.set('k', 'v');
    t = 599_000;
    expect(s.get('k')).toBe('v'); // Zugriff verlaengert NICHT
    t = 600_001;
    expect(s.get('k')).toBeUndefined();
    expect(weg).toEqual(['abgelaufen']);
  });

  it('bei Ueberlauf geht der am laengsten ungenutzte; die Verbindung wird geschlossen', () => {
    const geschlossen: string[] = [];
    const s = new BegrenzterSpeicher<string>({ max: 2, ttlMs: 1000, beiEntfernen: (w, g) => { if (g === 'verdraengt') geschlossen.push(w); } });
    s.set('a', 'A');
    s.set('b', 'B');
    s.get('a'); // a ist jetzt neuer als b
    s.set('c', 'C');
    expect(geschlossen).toEqual(['B']);
    expect(s.has('a') && s.has('c') && !s.has('b')).toBe(true);
    expect(s.groesse).toBe(2);
  });

  it('Standardgrenzen: 200 Eintraege, 10 Minuten', () => {
    expect(ZUGANG_MAX).toBe(200);
    expect(ZUGANG_TTL_MS).toBe(600_000);
  });

  it('vergissWenn entfernt nur denselben Wert (ein neuer Eintrag bleibt)', () => {
    const s = new BegrenzterSpeicher<object>({ max: 5, ttlMs: 1000 });
    const alt = {};
    const neu = {};
    s.set('k', neu);
    s.vergissWenn('k', alt);
    expect(s.get('k')).toBe(neu);
  });
});

describe('Zugang aufloesen: die API entscheidet', () => {
  const liste = (ids: string[]) => ({ status: 200, body: { data: ids.map((id) => ({ id })) } });

  it('ohne Kopf und mit genau einer Instanz: diese', async () => {
    const z = baueZugangsAufloeser(async () => liste([INST_1]));
    await expect(z.loese(KEY_A, undefined)).resolves.toBe(INST_1);
  });

  it('mehrere oder keine Instanz: Fehler mit Hinweis auf den Kopf', async () => {
    const viele = baueZugangsAufloeser(async () => liste([INST_1, INST_2]));
    await expect(viele.loese(KEY_A, undefined)).rejects.toThrow(/X-Cachly-Instance/);
    const keine = baueZugangsAufloeser(async () => liste([]));
    await expect(keine.loese(KEY_A, undefined)).rejects.toThrow(/has no Brain yet/);
  });

  /** Attrappe der API fuer einen Schluessel, der an INST_1 gebunden ist. */
  const gebundeneApi = (gefragt: string[], bindung: { status: number; body: unknown }) => async (pfad: string) => {
    gefragt.push(pfad);
    if (pfad === PFAD_EIGENE_BINDUNG) return bindung;
    return { status: pfad === `/api/v1/instances/${INST_1}` ? 200 : 403, body: null };
  };

  it('gebundener Schluessel ohne Wahl: seine Instanz, von der API bestaetigt und gemerkt', async () => {
    const gefragt: string[] = [];
    const z = baueZugangsAufloeser(gebundeneApi(gefragt, { status: 200, body: { instance_id: INST_1.toUpperCase() } }));
    await expect(z.loese(KEY_A, undefined)).resolves.toBe(INST_1);
    await expect(z.loese(KEY_A, undefined)).resolves.toBe(INST_1);
    expect(gefragt).toEqual(['/api/v1/instances', PFAD_EIGENE_BINDUNG, `/api/v1/instances/${INST_1}`]);
  });

  it('gebundener Schluessel mit fremder Instanz im Kopf: weiter 403, ohne Umbiegen auf die eigene', async () => {
    const gefragt: string[] = [];
    const z = baueZugangsAufloeser(gebundeneApi(gefragt, { status: 200, body: { instance_id: INST_1 } }));
    const fehler = await z.loese(KEY_A, INST_2).catch((e: unknown) => e);
    expect((fehler as ZugangAbgelehnt).httpStatus).toBe(403);
    expect(gefragt).toEqual([`/api/v1/instances/${INST_2}`]);
  });

  it('gebundenes Brain ist weg (404): 403, nie ein anderes Brain', async () => {
    const z = baueZugangsAufloeser(gebundeneApi([], { status: 200, body: { instance_id: INST_2 } }));
    const fehler = await z.loese(KEY_A, undefined).catch((e: unknown) => e);
    expect((fehler as ZugangAbgelehnt).httpStatus).toBe(403);
  });

  it('Bindung nicht lesbar: 429 bleibt 429, 5xx wird 502, Unsinn wird die alte 400', async () => {
    const status = async (bindung: { status: number; body: unknown }) => {
      const e = await baueZugangsAufloeser(gebundeneApi([], bindung)).loese(KEY_A, undefined).catch((x: unknown) => x);
      return (e as ZugangAbgelehnt).httpStatus;
    };
    expect(await status({ status: 429, body: null })).toBe(429);
    expect(await status({ status: 503, body: null })).toBe(502);
    expect(await status({ status: 200, body: { instance_id: null } })).toBe(400);
    expect(await status({ status: 200, body: { instance_id: '../me' } })).toBe(400);
  });

  it('aeltere API ohne den Bindungs-Weg (403): Hinweis auf den Kopf, kein Absturz', async () => {
    const z = baueZugangsAufloeser(async () => ({ status: 403, body: null }));
    const fehler = await z.loese(KEY_A, undefined).catch((e: unknown) => e);
    expect(fehler).toBeInstanceOf(ZugangAbgelehnt);
    expect((fehler as ZugangAbgelehnt).httpStatus).toBe(400);
    expect((fehler as ZugangAbgelehnt).message).toContain('X-Cachly-Instance');
  });

  it('mit Kopf: die API wird nach GENAU dieser Instanz gefragt; fremde Instanz wird abgelehnt', async () => {
    const gefragt: string[] = [];
    const z = baueZugangsAufloeser(async (pfad, schluessel) => {
      gefragt.push(`${pfad}|${schluessel}`);
      return { status: schluessel === KEY_A ? 200 : 403, body: null };
    });
    await expect(z.loese(KEY_A, INST_1)).resolves.toBe(INST_1);
    const fremd = await z.loese(KEY_B, INST_1).catch((e: unknown) => e);
    expect((fremd as ZugangAbgelehnt).httpStatus).toBe(403);
    expect(gefragt).toEqual([`/api/v1/instances/${INST_1}|${KEY_A}`, `/api/v1/instances/${INST_1}|${KEY_B}`]);
  });

  it('403 und 404 klingen gleich (kein Orakel fuer fremde Instanz-IDs)', async () => {
    const a = await baueZugangsAufloeser(async () => ({ status: 403, body: null })).loese(KEY_A, INST_1).catch((e: Error) => e.message);
    const b = await baueZugangsAufloeser(async () => ({ status: 404, body: null })).loese(KEY_A, INST_1).catch((e: Error) => e.message);
    expect(a).toBe(b);
  });

  it('falscher Schluessel: 401, und die Fehlermeldung enthaelt ihn nicht', async () => {
    const z = baueZugangsAufloeser(async () => ({ status: 401, body: null }));
    const fehler = (await z.loese(KEY_A, undefined).catch((e: unknown) => e)) as ZugangAbgelehnt;
    expect(fehler.httpStatus).toBe(401);
    expect(fehler.message).not.toContain(KEY_A);
    expect(fehler.message).not.toContain('cky_');
  });

  it('Ergebnisse gelten 10 Minuten, danach fragt der Server die API erneut (Widerruf wirkt)', async () => {
    let t = 0;
    let widerrufen = false;
    let aufrufe = 0;
    const z = baueZugangsAufloeser(
      async () => { aufrufe++; return widerrufen ? { status: 401, body: null } : liste([INST_1]); },
      { jetzt: () => t },
    );
    await z.loese(KEY_A, undefined);
    await z.loese(KEY_A, undefined);
    expect(aufrufe).toBe(1); // zweiter Aufruf aus dem Speicher
    widerrufen = true;
    t = ZUGANG_TTL_MS - 1;
    await expect(z.loese(KEY_A, undefined)).resolves.toBe(INST_1); // noch im Fenster
    t = ZUGANG_TTL_MS + 1;
    await expect(z.loese(KEY_A, undefined)).rejects.toThrow(/was rejected/);
    expect(aufrufe).toBe(2);
  });

  it('ein abgelehnter Schluessel trifft die API nicht bei jedem Versuch, aber nach einer Minute wieder', async () => {
    let t = 0;
    let aufrufe = 0;
    const z = baueZugangsAufloeser(async () => { aufrufe++; return { status: 401, body: null }; }, { jetzt: () => t });
    for (let i = 0; i < 5; i++) await z.loese(KEY_A, undefined).catch(() => undefined);
    expect(aufrufe).toBe(1);
    t = ABLEHNUNG_TTL_MS + 1;
    await z.loese(KEY_A, undefined).catch(() => undefined);
    expect(aufrufe).toBe(2);
  });

  it('Netzfehler und 5xx werden NICHT gemerkt', async () => {
    let aufrufe = 0;
    const z = baueZugangsAufloeser(async () => {
      aufrufe++;
      if (aufrufe === 1) throw new Error('ECONNRESET');
      if (aufrufe === 2) return { status: 503, body: null };
      return liste([INST_1]);
    });
    await expect(z.loese(KEY_A, undefined)).rejects.toThrow('ECONNRESET');
    await expect(z.loese(KEY_A, undefined)).rejects.toThrow(/503/);
    await expect(z.loese(KEY_A, undefined)).resolves.toBe(INST_1);
  });

  it('zwei Schluessel teilen nie ein Ergebnis', async () => {
    const z = baueZugangsAufloeser(async (_p, schluessel) => liste([schluessel === KEY_A ? INST_1 : INST_2]));
    const [a, b] = await Promise.all([z.loese(KEY_A, undefined), z.loese(KEY_B, undefined)]);
    expect([a, b]).toEqual([INST_1, INST_2]);
  });
});

describe('Grenze fuer Schluesselpruefungen je Aufrufer-IP (Fund 2)', () => {
  const liste = (ids: string[]) => ({ status: 200, body: { data: ids.map((id) => ({ id })) } });
  const erfunden = (i: number) => `cky_live_ERFUNDEN${String(i).padStart(10, '0')}`;

  it('der 21. unbekannte Schluessel einer IP bekommt 429 mit Retry-After, ohne API-Aufruf', async () => {
    let aufrufe = 0;
    const z = baueZugangsAufloeser(async () => { aufrufe++; return { status: 401, body: null }; }, { grenze: bauePruefGrenze() });
    for (let i = 0; i < 20; i++) {
      await expect(z.loese(erfunden(i), undefined, '203.0.113.9')).rejects.toMatchObject({ httpStatus: 401 });
    }
    expect(aufrufe).toBe(20);
    const fehler = (await z.loese(erfunden(21), undefined, '203.0.113.9').catch((e: unknown) => e)) as ZugangAbgelehnt;
    expect(fehler.httpStatus).toBe(429);
    expect(fehler.retryAfterS).toBeGreaterThan(0);
    expect(aufrufe).toBe(20);
  });

  it('eine andere IP ist nicht betroffen', async () => {
    let aufrufe = 0;
    const z = baueZugangsAufloeser(async () => { aufrufe++; return { status: 401, body: null }; }, { grenze: bauePruefGrenze() });
    for (let i = 0; i < 25; i++) await z.loese(erfunden(i), undefined, '203.0.113.9').catch(() => undefined);
    await expect(z.loese(erfunden(99), undefined, '203.0.113.10')).rejects.toMatchObject({ httpStatus: 401 });
    expect(aufrufe).toBe(21);
  });

  it('bekannte, gueltige Schluessel aus dem Merker zaehlen nicht und werden nie gesperrt', async () => {
    let aufrufe = 0;
    const z = baueZugangsAufloeser(async (_p, k) => { aufrufe++; return k === KEY_A ? liste([INST_1]) : { status: 401, body: null }; }, { grenze: bauePruefGrenze() });
    await expect(z.loese(KEY_A, undefined, '203.0.113.9')).resolves.toBe(INST_1);
    for (let i = 0; i < 30; i++) await z.loese(erfunden(i), undefined, '203.0.113.9').catch(() => undefined);
    const vorher = aufrufe;
    await expect(z.loese(KEY_A, undefined, '203.0.113.9')).resolves.toBe(INST_1);
    expect(aufrufe).toBe(vorher);
  });

  it('wiederholte Pruefung desselben abgelehnten Schluessels zaehlt nur einmal (Merker)', async () => {
    let aufrufe = 0;
    const z = baueZugangsAufloeser(async () => { aufrufe++; return { status: 401, body: null }; }, { grenze: bauePruefGrenze() });
    for (let i = 0; i < 50; i++) await expect(z.loese(erfunden(1), undefined, '203.0.113.9')).rejects.toMatchObject({ httpStatus: 401 });
    expect(aufrufe).toBe(1);
  });

  it('das Fenster laeuft ab, danach geht es wieder', () => {
    let t = 1_000;
    const g = bauePruefGrenze({ max: 2, fensterMs: 60_000, jetzt: () => t });
    expect(g.zaehle('a').erlaubt).toBe(true);
    expect(g.zaehle('a').erlaubt).toBe(true);
    expect(g.zaehle('a')).toMatchObject({ erlaubt: false, retryAfterS: 60 });
    t += 60_001;
    expect(g.zaehle('a').erlaubt).toBe(true);
  });

  it('der Speicher der IP-Zaehler ist begrenzt (LRU)', () => {
    const g = bauePruefGrenze({ max: 1, maxIps: 3 });
    for (let i = 0; i < 10; i++) g.zaehle(`10.0.0.${i}`);
    expect(g.zaehle('10.0.0.0').erlaubt).toBe(true); // verdraengt, Zaehler beginnt neu
    expect(g.zaehle('10.0.0.9').erlaubt).toBe(false); // juengste, noch gezaehlt
  });

  it('ein 429 der API wird 429 mit Retry-After (kein 502) und nicht gemerkt', async () => {
    let n = 0;
    const z = baueZugangsAufloeser(async () => (++n === 1 ? { status: 429, body: null, retryAfterS: 17 } : liste([INST_1])));
    const fehler = (await z.loese(KEY_A, undefined).catch((e: unknown) => e)) as ZugangAbgelehnt;
    expect(fehler.httpStatus).toBe(429);
    expect(fehler.retryAfterS).toBe(17);
    await expect(z.loese(KEY_A, undefined)).resolves.toBe(INST_1);
  });

  it('ohne Retry-After der API gilt 60 s; mit Instanzkopf ebenso 429', async () => {
    const z = baueZugangsAufloeser(async () => ({ status: 429, body: null }));
    const fehler = (await z.loese(KEY_A, INST_1).catch((e: unknown) => e)) as ZugangAbgelehnt;
    expect(fehler.httpStatus).toBe(429);
    expect(fehler.retryAfterS).toBe(60);
  });

  it('Aufrufer-IP: X-Real-IP, sonst Verbindung; Muell und Mehrfachkoepfe werden ignoriert', () => {
    expect(leseAufruferIp('198.51.100.7', '127.0.0.1')).toBe('198.51.100.7');
    expect(leseAufruferIp(undefined, '::ffff:127.0.0.1')).toBe('::ffff:127.0.0.1');
    expect(leseAufruferIp('nicht-eine-ip', '127.0.0.1')).toBe('127.0.0.1');
    expect(leseAufruferIp(['1.1.1.1', '2.2.2.2'], '127.0.0.1')).toBe('127.0.0.1');
    expect(leseAufruferIp(undefined, undefined)).toBe('unbekannt');
  });
});

describe('Argumente im HTTP-Modus', () => {
  it('instance_id wird gesetzt; eine ANDERE Instanz ist ein Fehler, kein stilles Umbiegen', () => {
    expect(bereinigeArgumente({ query: 'x' }, INST_1)).toEqual({ args: { query: 'x', instance_id: INST_1 } });
    expect(bereinigeArgumente({ instance_id: INST_1.toUpperCase() }, INST_1)).toEqual({ args: { instance_id: INST_1 } });
    expect('fehler' in bereinigeArgumente({ instance_id: INST_2 }, INST_1)).toBe(true);
  });

  it('Pfade des Servers fliegen raus', () => {
    const r = bereinigeArgumente({ workspace_path: '/etc', repo_path: '/', dir: '/', project_dir: '/', query: 'q' }, INST_1);
    expect(r).toEqual({ args: { query: 'q', instance_id: INST_1 } });
  });

  it('nur Kernwerkzeuge ohne Dateizugriff sind freigegeben', () => {
    for (const ok of ['smart_recall', 'learn_from_attempts', 'session_start', 'recall_best_solution', 'cache_get', 'roadmap_list']) {
      expect(istRemoteErlaubt(ok)).toBe(true);
    }
    for (const nein of ['brain_from_git', 'index_project', 'autopilot', 'cls_install_hooks', 'brain_watch', 'setup_ai_memory', 'gibt_es_nicht']) {
      expect(istRemoteErlaubt(nein)).toBe(false);
    }
  });

  it('die Anleitung nennt Kopf, autopilot und die Schluessel-Seite', () => {
    expect(ANLEITUNG_OHNE_KOPF).toContain('claude mcp add --transport http cachly https://mcp.cachly.dev/mcp --header "Authorization: Bearer <key>"');
    expect(ANLEITUNG_OHNE_KOPF).toContain('npx -y @cachly-dev/mcp-server@latest autopilot');
    expect(ANLEITUNG_OHNE_KOPF).toContain('https://cachly.dev/setup-ai');
  });
});

// ── Instanzwahl ohne zweiten Kopf (OpenBot, 21.12.2026) ─────────────────────
// OpenBot erlaubt unter "Add custom MCP" nur den Authorization-Kopf. Konten mit
// mehr als einem Brain bekamen 400. Jetzt waehlt auch die URL die Instanz.

describe('Instanzwahl: Kopf, dann Pfad /mcp/<id>, dann ?instance=', () => {
  const q = (s: string) => new URLSearchParams(s);

  it('MCP-Pfade: /mcp, /, /mcp/<seg> und /mcp/<seg>/; alles andere ist kein MCP-Pfad', () => {
    expect(leseMcpPfad('/mcp')).toEqual({ art: 'mcp' });
    expect(leseMcpPfad('/')).toEqual({ art: 'mcp' });
    expect(leseMcpPfad('/mcp/')).toEqual({ art: 'mcp' });
    expect(leseMcpPfad(`/mcp/${INST_1}`)).toEqual({ art: 'mcp', segment: INST_1 });
    expect(leseMcpPfad(`/mcp/${INST_1}/`)).toEqual({ art: 'mcp', segment: INST_1 });
    expect(leseMcpPfad(`/mcp/${INST_1}/mehr`)).toEqual({ art: 'kein' });
    expect(leseMcpPfad('/mcpx')).toEqual({ art: 'kein' });
    expect(leseMcpPfad('/stats')).toEqual({ art: 'kein' });
  });

  it('nur Pfad: die Instanz aus dem Pfad, klein geschrieben', () => {
    expect(waehleRemoteInstanz({ kopf: undefined, pfadSegment: INST_2.toUpperCase() }))
      .toEqual({ art: 'ok', instanzId: INST_2, quelle: 'pfad' });
  });

  it('nur Query: ?instance= und der Alias ?instance_id=', () => {
    expect(waehleRemoteInstanz({ kopf: undefined, suche: q(`instance=${INST_2}`) }))
      .toEqual({ art: 'ok', instanzId: INST_2, quelle: 'query' });
    expect(waehleRemoteInstanz({ kopf: undefined, suche: q(`instance_id=${INST_3}`) }))
      .toEqual({ art: 'ok', instanzId: INST_3, quelle: 'query' });
  });

  it('Reihenfolge: Kopf vor Pfad vor Query, instance vor instance_id', () => {
    expect(waehleRemoteInstanz({ kopf: INST_1, pfadSegment: INST_2, suche: q(`instance=${INST_3}`) }))
      .toEqual({ art: 'ok', instanzId: INST_1, quelle: 'kopf' });
    expect(waehleRemoteInstanz({ kopf: undefined, pfadSegment: INST_2, suche: q(`instance=${INST_3}`) }))
      .toEqual({ art: 'ok', instanzId: INST_2, quelle: 'pfad' });
    expect(waehleRemoteInstanz({ kopf: '', suche: q(`instance=${INST_3}&instance_id=${INST_1}`) }))
      .toEqual({ art: 'ok', instanzId: INST_3, quelle: 'query' });
  });

  it('keine Quelle: fehlt (dann entscheidet die API wie bisher)', () => {
    expect(waehleRemoteInstanz({ kopf: undefined, suche: q('foo=bar') })).toEqual({ art: 'fehlt' });
    expect(waehleRemoteInstanz({ kopf: undefined })).toEqual({ art: 'fehlt' });
  });

  it('keine UUID wird abgelehnt, ohne auf die naechste Quelle auszuweichen', () => {
    expect(waehleRemoteInstanz({ kopf: 'kaputt', pfadSegment: INST_1 })).toEqual({ art: 'abgelehnt', quelle: 'kopf' });
    expect(waehleRemoteInstanz({ kopf: undefined, pfadSegment: '..%2F..%2Fetc', suche: q(`instance=${INST_1}`) }))
      .toEqual({ art: 'abgelehnt', quelle: 'pfad' });
    expect(waehleRemoteInstanz({ kopf: undefined, suche: q('instance=../../etc/passwd') })).toEqual({ art: 'abgelehnt', quelle: 'query' });
    expect(waehleRemoteInstanz({ kopf: undefined, suche: q(`instance=${INST_1}&instance=${INST_2}`) }))
      .toEqual({ art: 'abgelehnt', quelle: 'query' });
    expect(waehleRemoteInstanz({ kopf: undefined, suche: q(`instance=${'x'.repeat(5000)}`) })).toEqual({ art: 'abgelehnt', quelle: 'query' });
  });

  it('die Fehlermeldung nennt die Quelle, nie den Wert', () => {
    expect(instanzWahlFehlerText('pfad')).toContain('/mcp/<instance-id>');
    expect(instanzWahlFehlerText('query')).toContain('?instance=');
    expect(instanzWahlFehlerText('kopf')).toContain('X-Cachly-Instance');
  });

  it('die Anleitung ohne Kopf nennt den Weg mit nur einem Kopf', () => {
    expect(ANLEITUNG_OHNE_KOPF).toContain('https://mcp.cachly.dev/mcp/<instance-id>');
  });
});

// ── AsyncLocalStorage durch das echte SDK ────────────────────────────────────

function sseOderJson(text: string): { result?: { content?: Array<{ text?: string }>; tools?: unknown[]; isError?: boolean }; error?: unknown } {
  const zeile = text.split('\n').find((l) => l.startsWith('data:'));
  return JSON.parse(zeile ? zeile.slice(5) : text);
}

const KOPF = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };

async function rpc(url: string, methode: string, params: unknown, extra: Record<string, string> = {}): Promise<{ status: number; text: string; headers: Headers }> {
  const r = await fetch(url, {
    method: 'POST',
    headers: { ...KOPF, ...extra },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: methode, params }),
  });
  return { status: r.status, text: await r.text(), headers: r.headers };
}

describe('AsyncLocalStorage: zwei gleichzeitige Anfragen, zwei Welten', () => {
  let http: HttpServer;
  let url = '';

  beforeAll(async () => {
    http = createServer((req, res) => {
      const bearer = leseBearer(req.headers.authorization);
      if (bearer.art !== 'ok') { res.writeHead(401); res.end(); return; }
      const inst = req.headers['x-test-instanz'] === '2' ? INST_2 : INST_1;
      const kontext = baueKontext(bearer.schluessel, inst);
      void imMandant(kontext, async () => {
        const s = new Server({ name: 't', version: '0' }, { capabilities: { tools: {} } });
        s.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [{ name: 'wer', inputSchema: { type: 'object' } }] }));
        s.setRequestHandler(CallToolRequestSchema, async () => {
          // Die Antwort kommt NACH einer Pause, in der die andere Anfrage laeuft.
          const vorher = mandantKontext();
          await new Promise((r) => setTimeout(r, 60));
          await Promise.resolve();
          const nachher = mandantKontext();
          return { content: [{ type: 'text', text: JSON.stringify({ vorher: vorher?.schluesselHash, nachher: nachher?.schluesselHash, instanz: nachher?.instanzId }) }] };
        });
        const t = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
        res.on('close', () => { void t.close(); void s.close(); });
        await s.connect(t);
        await t.handleRequest(req, res);
      });
    });
    await new Promise<void>((r) => http.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`;
  });

  afterAll(async () => { await new Promise<void>((r) => http.close(() => r())); });

  it('jede Anfrage sieht nur ihren eigenen Schluessel-Hash, vor und nach dem Warten', async () => {
    const aufruf = (key: string, instanz: string) =>
      rpc(url, 'tools/call', { name: 'wer', arguments: {} }, { Authorization: `Bearer ${key}`, 'X-Test-Instanz': instanz });
    const antworten = await Promise.all([
      aufruf(KEY_A, '1'), aufruf(KEY_B, '2'), aufruf(KEY_A, '1'), aufruf(KEY_B, '2'),
      aufruf(KEY_A, '1'), aufruf(KEY_B, '2'),
    ]);
    const hashA = hashDesSchluessels(KEY_A);
    const hashB = hashDesSchluessels(KEY_B);
    const gesehen = antworten.map((a) => JSON.parse(sseOderJson(a.text).result!.content![0].text!) as { vorher: string; nachher: string; instanz: string });
    gesehen.forEach((g, i) => {
      const erwartet = i % 2 === 0 ? { h: hashA, inst: INST_1 } : { h: hashB, inst: INST_2 };
      expect(g.vorher).toBe(erwartet.h);
      expect(g.nachher).toBe(erwartet.h);
      expect(g.instanz).toBe(erwartet.inst);
    });
  });

  it('ausserhalb einer Anfrage gibt es keinen Kontext', () => {
    expect(mandantKontext()).toBeUndefined();
  });
});

// ── Der echte Server im HTTP-Modus, gegen eine Attrappe der API ──────────────

describe('HTTP-Server (echter Prozess, Attrappen-API auf Loopback)', () => {
  let api: HttpServer;
  let kind: ChildProcess;
  let base = '';
  let stderr = '';
  let aussteller = '';
  const apiAnfragen: Array<{ pfad: string; auth: string }> = [];
  // Der Anmeldedienst ist eine Attrappe auf demselben Loopback-Server: er liefert
  // die Schluesselliste, der Test haelt den privaten Schluessel (helfer/test-jwt.ts).
  const anmeldung = rsaAussteller('kc-1');
  const RESSOURCE = 'https://mcp.example.test/mcp';
  const token = (sub: string, extra: Record<string, unknown> = {}) =>
    unterschreibe(anmeldung, { ...zugangsAnsprueche(aussteller, [RESSOURCE, 'account'], sub), ...extra });

  beforeAll(async () => {
    api = createServer((req, res) => {
      const auth = String(req.headers.authorization ?? '');
      apiAnfragen.push({ pfad: req.url ?? '', auth });
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/realms/test/protocol/openid-connect/certs') { res.end(JSON.stringify({ keys: [anmeldung.jwk] })); return; }
      if (auth.includes('DRAUSSEN429')) { res.writeHead(429, { 'Retry-After': '23' }); res.end('{"error":"too many requests"}'); return; }
      // Zugangstoken: die echte API prueft die Unterschrift; die Attrappe liest nur den Inhaber.
      const jwt = /^Bearer (ey\S+)$/.exec(auth)?.[1];
      if (jwt) {
        const sub = (JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString()) as { sub?: string }).sub;
        if (sub === 'von-der-api-widerrufen') { res.writeHead(401); res.end('{"error":"invalid or expired token"}'); return; }
        if (req.url === '/api/v1/instances') {
          const data = sub === 'mit-brains'
            ? [
              { id: INST_2, status: 'suspended', created_at: '2026-11-19T00:00:00Z' },
              { id: INST_1, status: 'running', created_at: '2026-11-01T00:00:00Z', lesson_saves: 40 },
              { id: INST_3, status: 'running', created_at: '2026-10-01T00:00:00Z', lesson_saves: 0 },
            ]
            : [{ id: INST_2, status: 'provisioning', created_at: '2026-11-19T00:00:00Z' }];
          res.end(JSON.stringify({ data, count: data.length }));
          return;
        }
        res.writeHead(403); res.end('{"error":"forbidden"}');
        return;
      }
      if (auth === `Bearer ${KEY_MEHR}`) {
        if (req.url === '/api/v1/instances') { res.end(JSON.stringify({ data: [{ id: INST_1 }, { id: INST_2 }] })); return; }
        if (req.url === `/api/v1/instances/${INST_1}` || req.url === `/api/v1/instances/${INST_2}`) { res.end('{"status":"running"}'); return; }
        // Fremde Instanz: die echte API antwortet 404 (oder 403).
        res.writeHead(404); res.end('{"error":"not found"}');
        return;
      }
      if (auth === `Bearer ${KEY_GEBUNDEN}`) {
        // Gebunden an INST_2: InstanceScopeGuard sperrt die Liste und jede andere Instanz.
        if (req.url === PFAD_EIGENE_BINDUNG) { res.end(JSON.stringify({ instance_id: INST_2 })); return; }
        if (req.url === `/api/v1/instances/${INST_2}`) { res.end('{"status":"running"}'); return; }
        res.writeHead(403); res.end('{"error":"forbidden"}');
        return;
      }
      if (auth !== `Bearer ${KEY_A}`) { res.writeHead(401); res.end('{"error":"unauthorized"}'); return; }
      if (req.url === '/api/v1/instances') { res.end(JSON.stringify({ data: [{ id: INST_1, status: 'running' }] })); return; }
      if (req.url === `/api/v1/instances/${INST_1}`) { res.end(JSON.stringify({ id: INST_1, status: 'running' })); return; }
      res.writeHead(403); res.end('{"error":"forbidden"}');
    });
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    const apiPort = (api.address() as AddressInfo).port;
    aussteller = `http://127.0.0.1:${apiPort}/realms/test`;

    const frei = createServer();
    await new Promise<void>((r) => frei.listen(0, '127.0.0.1', r));
    const port = (frei.address() as AddressInfo).port;
    await new Promise<void>((r) => frei.close(() => r()));

    const tsx = fileURLToPath(new URL('../../node_modules/tsx/dist/cli.mjs', import.meta.url));
    const index = fileURLToPath(new URL('../index.ts', import.meta.url));
    kind = spawn(process.execPath, [tsx, index], {
      env: {
        ...process.env,
        PORT: String(port),
        CACHLY_API_URL: `http://127.0.0.1:${apiPort}`,
        // Ein Schluessel im Prozess darf im HTTP-Modus nie gelten.
        CACHLY_JWT: 'cky_live_PROZESSSCHLUESSEL_DARF_NIE_GELTEN',
        CACHLY_BRAIN_INSTANCE_ID: INST_2,
        // OAuth gegen die Attrappe; die Schluesselliste folgt der Keycloak-Vorgabe
        // <ISSUER>/protocol/openid-connect/certs, die Zielgruppe der Ressource.
        MCP_OAUTH_RESOURCE: RESSOURCE,
        MCP_OAUTH_ISSUER: aussteller,
        CACHLY_UPDATE_CHECK: 'false',
        CACHLY_NO_TELEMETRY: '1',
        HOME: process.env.TEMP ?? process.env.TMPDIR ?? '/tmp',
        USERPROFILE: process.env.TEMP ?? process.env.TMPDIR ?? '/tmp',
      },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    kind.stderr!.on('data', (d: Buffer) => { stderr += d.toString(); });
    base = `http://127.0.0.1:${port}`;
    const bis = Date.now() + 45_000;
    for (;;) {
      try { if ((await fetch(`${base}/health`)).ok) break; } catch { /* noch nicht da */ }
      if (Date.now() > bis) throw new Error(`Server startete nicht. stderr: ${stderr.slice(0, 500)}`);
      await new Promise((r) => setTimeout(r, 200));
    }
  }, 60_000);

  afterAll(async () => {
    kind?.kill();
    await new Promise<void>((r) => api.close(() => r()));
  });

  const aufruf = (name: string, args: Record<string, unknown>, kopf: Record<string, string> = {}) =>
    rpc(`${base}/mcp`, 'tools/call', { name, arguments: args }, kopf);

  // Film E, 30.11.2026: Clients, die nur application/json (oder keinen Accept) senden,
  // bekamen 406. Jetzt antwortet der Server mit einfachem JSON.
  it('POST initialize mit nur "Accept: application/json": 200 und einfaches JSON statt 406', async () => {
    const r = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${KEY_A}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'nur-json', version: '0' } } }),
    });
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type') ?? '').toContain('application/json');
    expect(JSON.stringify(await r.json())).toContain('serverInfo');
  });

  it('POST initialize ganz ohne Accept-Kopf: 200', async () => {
    const r = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: '', Authorization: `Bearer ${KEY_A}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'ohne-accept', version: '0' } } }),
    });
    expect(r.status).toBe(200);
  });

  it('ein Schluessel ohne cky_: 401 mit englischer Meldung', async () => {
    const r = await rpc(`${base}/mcp`, 'tools/list', {}, { Authorization: 'Bearer kein-schluessel' });
    expect(r.status).toBe(401);
    expect(r.text).toContain('That is not a cachly API key (keys start with cky_)');
    expect(r.text).not.toContain('Das ist kein');
  });

  it('/health zeigt keine Suchanfragen mehr', async () => {
    const h = (await (await fetch(`${base}/health`)).json()) as Record<string, unknown>;
    expect(h.status).toBe('ok');
    expect(JSON.stringify(h)).not.toContain('zeroResults');
  });

  // GEAENDERT am 21.12.2026 (openclaw:doctor-meldet-ok-ohne-api-key-200-statt-401-21-12):
  // Bis dahin liefen initialize und tools/list ohne Kopf mit 200 ("Lazy
  // Authentication"). OpenClaw 2026.12.17 prueft mit `openclaw mcp doctor
  // --probe` genau diese beiden Aufrufe, OpenBot ebenso: beide meldeten "ok"/"On"
  // OHNE Schluessel und fragten nie nach einer Anmeldung. Diese Probe spielt den
  // Pruefschritt nach — jeder Aufruf muss 401 mit WWW-Authenticate bekommen.
  it('OpenClaw/OpenBot-Probe ohne Kopf: initialize, Benachrichtigung, tools/list, prompts/list, resources/list, ping -> 401', async () => {
    const init = await rpc(`${base}/mcp`, 'initialize', {
      protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'openclaw', version: '2026.12.17' },
    });
    const note = await fetch(`${base}/mcp`, {
      method: 'POST', headers: KOPF, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    });
    const weitere = await Promise.all(['tools/list', 'prompts/list', 'resources/list', 'ping'].map((m) => rpc(`${base}/mcp`, m, {})));
    for (const r of [init, note, ...weitere]) {
      expect(r.status).toBe(401);
      const kopf = r.headers.get('www-authenticate') ?? '';
      expect(kopf).toMatch(/^Bearer /);
      expect(kopf).toContain('resource_metadata="https://mcp.example.test/.well-known/oauth-protected-resource/mcp"');
      expect(kopf).toContain('scope="profile email cachly-mcp"');
    }
    expect(init.headers.get('www-authenticate')).toContain('error_description="Authentication required"');
    // Keine Werkzeugliste im Rumpf, aber die Anleitung mit beiden Wegen.
    expect(init.text).not.toContain('serverInfo');
    expect(weitere[0].text).not.toContain('"tools"');
    const text = (JSON.parse(init.text) as { error: { message: string } }).error.message;
    expect(text).toContain('https://cachly.dev/setup-ai');
    expect(text).toContain('OAuth');
  });

  it('ohne Kopf: GET (SSE-Strom) und DELETE bekommen ebenfalls 401, OPTIONS nicht', async () => {
    const get = await fetch(`${base}/mcp`, { headers: { Accept: 'text/event-stream' } });
    expect(get.status).toBe(401);
    expect(get.headers.get('www-authenticate') ?? '').toMatch(/^Bearer /);
    const del = await fetch(`${base}/mcp`, { method: 'DELETE' });
    expect(del.status).toBe(401);
    const opt = await fetch(`${base}/mcp`, { method: 'OPTIONS' });
    expect(opt.status).not.toBe(401);
  });

  it('ohne Kopf: auch die Epoche 2026-07-28 (MCP-Protocol-Version) bekommt 401', async () => {
    const r = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { ...KOPF, 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'tools/list' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    expect(r.status).toBe(401);
  });

  it('mit Schluessel: initialize und tools/list laufen wie bisher (200)', async () => {
    const kopf = { Authorization: `Bearer ${KEY_A}` };
    const init = await rpc(`${base}/mcp`, 'initialize', {
      protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'openclaw', version: '2026.12.17' },
    }, kopf);
    expect(init.status).toBe(200);
    expect(JSON.stringify(sseOderJson(init.text))).toContain('serverInfo');
    const liste = await rpc(`${base}/mcp`, 'tools/list', {}, kopf);
    expect(liste.status).toBe(200);
    expect(sseOderJson(liste.text).result!.tools!.length).toBeGreaterThan(5);
  });

  // GEAENDERT am 20.11.2026: Die Anleitung kam frueher als Werkzeugantwort (200,
  // isError). Claude startet die Anmeldung aber NUR auf eine HTTP-401 mit
  // WWW-Authenticate; eine 200 mit isError gibt es nur als Text an das Modell
  // weiter (claude.com/docs/connectors/building/lazy-authentication). Darum jetzt
  // 401 genau auf den Werkzeugaufruf — die Anleitung steht im Rumpf, damit Clients
  // mit vergessenem festem Kopf weiter lesen, was fehlt. Weiter gilt: kein 500er.
  it('ohne Kopf: ein Werkzeugaufruf bekommt 401 wie in der Claude-Doku, Anleitung im Rumpf, keinen 500er', async () => {
    const r = await aufruf('smart_recall', { query: 'x' });
    expect(r.status).toBe(401);
    const kopf = r.headers.get('www-authenticate') ?? '';
    expect(kopf).toMatch(/^Bearer /);
    expect(kopf).toContain('error="invalid_token"');
    expect(kopf).toContain('error_description="Authentication required"');
    expect(kopf).toContain('resource_metadata="https://mcp.example.test/.well-known/oauth-protected-resource/mcp"');
    expect(kopf).toContain('scope="profile email cachly-mcp"');
    const text = (JSON.parse(r.text) as { error: { message: string } }).error.message;
    expect(text).toContain('claude mcp add --transport http cachly https://mcp.cachly.dev/mcp');
    expect(text).toContain('autopilot');
    expect(text).toContain('https://cachly.dev/setup-ai');
    expect(text).toContain('OAuth');
  });

  it('ohne Kopf: ein Stapel mit EINEM Werkzeugaufruf bekommt 401; der Verteiler cachly_tool ebenso', async () => {
    const stapel = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: KOPF,
      body: JSON.stringify([
        { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
        { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'smart_recall', arguments: { query: 'x' } } },
      ]),
    });
    expect(stapel.status).toBe(401);
    const verteiler = await aufruf('cachly_tool', { tool: 'smart_recall', arguments: { query: 'x' } });
    expect(verteiler.status).toBe(401);
  });

  it('ohne Kopf: auch kaputtes JSON bekommt 401 (die Anmeldung kommt vor dem Rumpf)', async () => {
    const r = await fetch(`${base}/mcp`, { method: 'POST', headers: KOPF, body: '{"jsonrpc":"2.0",' });
    expect(r.status).toBe(401);
  });

  it('mit Schluessel: kaputtes JSON bekommt 400 (Parse error), wie vom SDK gewohnt', async () => {
    const r = await fetch(`${base}/mcp`, { method: 'POST', headers: { ...KOPF, Authorization: `Bearer ${KEY_A}` }, body: '{"jsonrpc":"2.0",' });
    expect(r.status).toBe(400);
    expect(await r.text()).toContain('-32700');
  });

  it('Metadaten (RFC 9728) unter beiden Pfaden, ohne Kopf, mit dem Anmeldedienst als einzigem Eintrag', async () => {
    for (const pfad of ['/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-protected-resource']) {
      const r = await fetch(`${base}${pfad}`);
      expect(r.status).toBe(200);
      expect(r.headers.get('content-type')).toContain('application/json');
      const m = (await r.json()) as Record<string, unknown>;
      expect(m.resource).toBe(RESSOURCE);
      expect(m.authorization_servers).toEqual([aussteller]);
      expect(m.bearer_methods_supported).toEqual(['header']);
      expect(m.scopes_supported).toEqual(['profile', 'email', 'cachly-mcp']);
      expect(m.resource_documentation).toBe('https://cachly.dev/docs/remote-mcp');
    }
    expect((await fetch(`${base}/.well-known/oauth-protected-resource`, { method: 'POST' })).status).toBe(405);
  });

  it('Anmeldung (OAuth): gueltiges Token oeffnet das LAUFENDE Brain mit den meisten Lektionen', async () => {
    const t = token('mit-brains');
    const liste = await rpc(`${base}/mcp`, 'tools/list', {}, { Authorization: `Bearer ${t}` });
    expect(liste.status).toBe(200);
    expect(sseOderJson(liste.text).result!.tools!.length).toBeGreaterThan(5);
    // Die API wurde mit DEMSELBEN Token gefragt.
    expect(apiAnfragen.some((a) => a.pfad === '/api/v1/instances' && a.auth === `Bearer ${t}`)).toBe(true);
    // INST_2 laeuft nicht; INST_3 laeuft und ist aelter, aber leer. Gewaehlt: INST_1.
    for (const fremd of [INST_2, INST_3]) {
      const r = await aufruf('smart_recall', { query: 'x', instance_id: fremd }, { Authorization: `Bearer ${t}` });
      expect(sseOderJson(r.text).result!.content![0].text!).toContain('is not the one this key opens');
    }
  });

  it('Anmeldung ohne laufendes Brain: Verbindung steht, der Werkzeugaufruf nennt das Dashboard', async () => {
    const t = token('ohne-brain');
    expect((await rpc(`${base}/mcp`, 'tools/list', {}, { Authorization: `Bearer ${t}` })).status).toBe(200);
    const r = await aufruf('smart_recall', { query: 'x' }, { Authorization: `Bearer ${t}` });
    expect(r.status).toBe(200);
    const antwort = sseOderJson(r.text).result!;
    expect(antwort.isError).toBe(true);
    expect(antwort.content![0].text).toContain('has no running Brain');
    expect(antwort.content![0].text).toContain('https://cachly.dev/instances');
  });

  it('Token mit fremder Zielgruppe, abgelaufen, fremd unterschrieben oder ID-Token: 401 invalid_token, ohne API-Aufruf', async () => {
    const fremd = rsaAussteller('kc-1'); // gleicher kid, anderer Schluessel
    const jetzt = Math.floor(Date.now() / 1000);
    const falsche = [
      unterschreibe(anmeldung, zugangsAnsprueche(aussteller, 'account', 'mit-brains')),
      unterschreibe(anmeldung, zugangsAnsprueche(aussteller, RESSOURCE, 'mit-brains', jetzt - 7200)),
      unterschreibe(fremd, zugangsAnsprueche(aussteller, RESSOURCE, 'mit-brains')),
      token('mit-brains', { typ: 'ID' }),
    ];
    const vorher = apiAnfragen.filter((a) => a.pfad.startsWith('/api/')).length;
    for (const t of falsche) {
      const r = await rpc(`${base}/mcp`, 'tools/list', {}, { Authorization: `Bearer ${t}`, 'X-Real-IP': '198.51.100.40' });
      expect(r.status).toBe(401);
      expect(r.headers.get('www-authenticate')).toContain('error="invalid_token"');
      expect(r.headers.get('www-authenticate')).toContain('resource_metadata=');
      expect(r.text).not.toContain(t);
    }
    expect(apiAnfragen.filter((a) => a.pfad.startsWith('/api/')).length).toBe(vorher);
  });

  it('Token eines anderen Ausstellers: 401, auch wenn es sonst stimmt', async () => {
    const t = unterschreibe(anmeldung, zugangsAnsprueche('https://evil.example/realms/test', RESSOURCE, 'mit-brains'));
    const r = await rpc(`${base}/mcp`, 'tools/list', {}, { Authorization: `Bearer ${t}` });
    expect(r.status).toBe(401);
    expect((JSON.parse(r.text) as { error: { message: string } }).error.message).toContain('not issued by the cachly sign-in service');
  });

  it('die API lehnt das Token ab (widerrufen): 401 invalid_token, damit der Client neu anmeldet', async () => {
    const r = await rpc(`${base}/mcp`, 'tools/list', {}, { Authorization: `Bearer ${token('von-der-api-widerrufen')}` });
    expect(r.status).toBe(401);
    expect(r.headers.get('www-authenticate')).toContain('error="invalid_token"');
  });

  it('der Schluessel des Prozesses gilt im HTTP-Modus nicht', async () => {
    await aufruf('smart_recall', { query: 'x' });
    expect(apiAnfragen.some((a) => a.auth.includes('PROZESSSCHLUESSEL'))).toBe(false);
  });

  it('falscher Schluessel: HTTP 401 mit WWW-Authenticate, der Schluessel steht nicht in der Antwort', async () => {
    const falsch = 'cky_live_FALSCHFALSCHFALSCHFALSCH';
    const r = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { ...KOPF, Authorization: `Bearer ${falsch}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    const text = await r.text();
    expect(r.status).toBe(401);
    expect(r.headers.get('www-authenticate')).toMatch(/Bearer/);
    expect(text).not.toContain(falsch);
  });

  it('kein Basic, kein zu langer Kopf', async () => {
    const basic = await rpc(`${base}/mcp`, 'tools/list', {}, { Authorization: 'Basic abc' });
    expect(basic.status).toBe(401);
    const lang = await rpc(`${base}/mcp`, 'tools/list', {}, { Authorization: `Bearer cky_${'a'.repeat(400)}` });
    expect(lang.status).toBe(401);
  });

  it('gueltiger Schluessel + fremde Instanz im Kopf: 403', async () => {
    const r = await rpc(`${base}/mcp`, 'tools/list', {}, { Authorization: `Bearer ${KEY_A}`, 'X-Cachly-Instance': INST_2 });
    expect(r.status).toBe(403);
  });

  it('gueltiger Schluessel: Zugang ueber die API, instance_id einer fremden Instanz wird abgewiesen', async () => {
    const r = await aufruf('smart_recall', { query: 'x', instance_id: INST_2 }, { Authorization: `Bearer ${KEY_A}` });
    expect(r.status).toBe(200);
    const text = sseOderJson(r.text).result!.content![0].text!;
    expect(text).toContain('is not the one this key opens');
  });

  it('gueltiger Schluessel: kein Anmelde-Ablauf, kein Anlegen eines Kontos (Fund der Live-Probe)', async () => {
    const r = await aufruf('learn_from_attempts', { topic: 't', outcome: 'success', what_worked: 'w' }, { Authorization: `Bearer ${KEY_A}` });
    expect(r.text).not.toMatch(/sign in|device|verify/i);
    expect(apiAnfragen.some((x) => x.pfad.includes('/auth/'))).toBe(false);
  });

  it('Werkzeuge mit Dateizugriff laufen nicht, Pfade werden nicht gelesen', async () => {
    const r = await aufruf('brain_from_git', { repo_path: '/' }, { Authorization: `Bearer ${KEY_A}` });
    const text = sseOderJson(r.text).result!.content![0].text!;
    expect(text).toContain('is not available on the remote server');
    const r2 = await aufruf('index_project', { dir: '/' }, { Authorization: `Bearer ${KEY_A}` });
    expect(sseOderJson(r2.text).result!.content![0].text!).toContain('is not available on the remote server');
  });

  it('API antwortet 429: der Aufrufer bekommt 429 mit Retry-After, kein 502', async () => {
    const r = await rpc(`${base}/mcp`, 'tools/list', {}, { Authorization: 'Bearer cky_live_DRAUSSEN429DRAUSSEN429', 'X-Real-IP': '198.51.100.20' });
    expect(r.status).toBe(429);
    expect(r.headers.get('retry-after')).toBe('23');
  });

  it('IP-Grenze: der 21. erfundene Schluessel einer IP bekommt 429 ohne Aufruf der API; ein bekannter Schluessel laeuft weiter', async () => {
    const ip = { 'X-Real-IP': '198.51.100.30' };
    // KEY_A einmal pruefen lassen, damit er sicher im Merker liegt (liegt er schon dort, zaehlt es nicht).
    expect((await rpc(`${base}/mcp`, 'tools/list', {}, { Authorization: `Bearer ${KEY_A}`, 'X-Real-IP': '198.51.100.99' })).status).toBe(200);
    const vorher = apiAnfragen.length;
    for (let i = 0; i < 20; i++) {
      const r = await rpc(`${base}/mcp`, 'tools/list', {}, { Authorization: `Bearer cky_live_ERFUNDEN${String(i).padStart(10, '0')}`, ...ip });
      expect(r.status).toBe(401);
    }
    expect(apiAnfragen.length - vorher).toBe(20);
    const gesperrt = await rpc(`${base}/mcp`, 'tools/list', {}, { Authorization: 'Bearer cky_live_ERFUNDEN9999999999', ...ip });
    expect(gesperrt.status).toBe(429);
    expect(Number(gesperrt.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(apiAnfragen.length - vorher).toBe(20);
    // Bekannter Schluessel aus dem Merker: weiter 200, auch von der gesperrten IP.
    expect((await rpc(`${base}/mcp`, 'tools/list', {}, { Authorization: `Bearer ${KEY_A}`, ...ip })).status).toBe(200);
    expect(apiAnfragen.length - vorher).toBe(20);
    // Eine andere IP ist frei.
    const andere = await rpc(`${base}/mcp`, 'tools/list', {}, { Authorization: 'Bearer cky_live_ERFUNDEN8888888888', 'X-Real-IP': '198.51.100.31' });
    expect(andere.status).toBe(401);
  });

  it('cky_-Schluessel laufen neben OAuth unveraendert (Regression)', async () => {
    const r = await rpc(`${base}/mcp`, 'tools/list', {}, { Authorization: `Bearer ${KEY_A}`, 'X-Real-IP': '198.51.100.50' });
    expect(r.status).toBe(200);
    const z = await aufruf('smart_recall', { query: 'x', instance_id: INST_2 }, { Authorization: `Bearer ${KEY_A}` });
    expect(sseOderJson(z.text).result!.content![0].text!).toContain('is not the one this key opens');
  });

  // ── OpenBot (21.12.2026): nur EIN Kopf, Instanz in der URL ──
  const geoeffnet = async (url: string, kopf: Record<string, string>): Promise<string> => {
    const r = await rpc(url, 'tools/call', { name: 'smart_recall', arguments: { query: 'x', instance_id: INST_3 } }, kopf);
    expect(r.status).toBe(200);
    return sseOderJson(r.text).result!.content![0].text!;
  };

  it('Konto mit zwei Brains ohne Wahl: 400, die Meldung nennt den URL-Weg', async () => {
    const r = await rpc(`${base}/mcp`, 'tools/list', {}, { Authorization: `Bearer ${KEY_MEHR}`, 'X-Real-IP': '198.51.100.70' });
    expect(r.status).toBe(400);
    expect(r.text).toContain('2 Brains');
    expect(r.text).toContain('https://mcp.cachly.dev/mcp/<instance-id>');
  });

  it('gebundener Schluessel an /mcp ohne Kopf und ohne Pfad: 200 statt 400; fremde Instanz weiter 403', async () => {
    const kopf = { Authorization: `Bearer ${KEY_GEBUNDEN}`, 'X-Real-IP': '198.51.100.71' };
    const ohne = await rpc(`${base}/mcp`, 'tools/list', {}, kopf);
    expect(ohne.status).toBe(200);
    const eigene = await rpc(`${base}/mcp`, 'tools/list', {}, { ...kopf, 'X-Cachly-Instance': INST_2 });
    expect(eigene.status).toBe(200);
    const fremd = await rpc(`${base}/mcp`, 'tools/list', {}, { ...kopf, 'X-Cachly-Instance': INST_1 });
    expect(fremd.status).toBe(403);
  });

  it('Pfad /mcp/<id>: nur der Authorization-Kopf genuegt, geoeffnet wird genau diese Instanz', async () => {
    const kopf = { Authorization: `Bearer ${KEY_MEHR}`, 'X-Real-IP': '198.51.100.71' };
    const init = await rpc(`${base}/mcp/${INST_2}`, 'initialize', {
      protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'openbot', version: '1' },
    }, kopf);
    expect(init.status).toBe(200);
    const liste = await rpc(`${base}/mcp/${INST_2}`, 'tools/list', {}, kopf);
    expect(liste.status).toBe(200);
    expect(sseOderJson(liste.text).result!.tools!.length).toBeGreaterThan(5);
    expect(await geoeffnet(`${base}/mcp/${INST_2}`, kopf)).toContain(`pass ${INST_2}`);
    expect(await geoeffnet(`${base}/mcp/${INST_1}/`, kopf)).toContain(`pass ${INST_1}`);
    // Die API wurde nach GENAU dieser Instanz gefragt (Berechtigung unveraendert dort).
    expect(apiAnfragen.some((a) => a.pfad === `/api/v1/instances/${INST_2}` && a.auth === `Bearer ${KEY_MEHR}`)).toBe(true);
  });

  it('Query ?instance=<id> und ?instance_id=<id> oeffnen die gewaehlte Instanz', async () => {
    const kopf = { Authorization: `Bearer ${KEY_MEHR}`, 'X-Real-IP': '198.51.100.72' };
    expect(await geoeffnet(`${base}/mcp?instance=${INST_2}`, kopf)).toContain(`pass ${INST_2}`);
    expect(await geoeffnet(`${base}/mcp?instance_id=${INST_1}`, kopf)).toContain(`pass ${INST_1}`);
  });

  it('Reihenfolge im echten Server: Kopf vor Pfad vor Query', async () => {
    const kopf = { Authorization: `Bearer ${KEY_MEHR}`, 'X-Real-IP': '198.51.100.73' };
    expect(await geoeffnet(`${base}/mcp/${INST_2}?instance=${INST_1}`, { ...kopf, 'X-Cachly-Instance': INST_1 })).toContain(`pass ${INST_1}`);
    expect(await geoeffnet(`${base}/mcp/${INST_2}?instance=${INST_1}`, kopf)).toContain(`pass ${INST_2}`);
  });

  it('fremde Instanz in Pfad oder Query: 403, gleich fuer 403 und 404, kein Leck', async () => {
    const kopf = { Authorization: `Bearer ${KEY_MEHR}`, 'X-Real-IP': '198.51.100.74' };
    const pfad = await rpc(`${base}/mcp/${INST_3}`, 'tools/list', {}, kopf);
    expect(pfad.status).toBe(403);
    expect(pfad.text).not.toContain('"tools"');
    const query = await rpc(`${base}/mcp?instance=${INST_3}`, 'tools/list', {}, kopf);
    expect(query.status).toBe(403);
    // KEY_A gehoert nur INST_1: INST_2 eines anderen Kontos bleibt zu.
    const anderer = await rpc(`${base}/mcp/${INST_2}`, 'tools/list', {}, { Authorization: `Bearer ${KEY_A}`, 'X-Real-IP': '198.51.100.74' });
    expect(anderer.status).toBe(403);
    expect(pfad.text).toBe(anderer.text);
  });

  it('keine UUID in Pfad oder Query: 400; ein tieferer Pfad ist 404', async () => {
    const kopf = { Authorization: `Bearer ${KEY_MEHR}`, 'X-Real-IP': '198.51.100.75' };
    const pfad = await rpc(`${base}/mcp/kein-brain`, 'tools/list', {}, kopf);
    expect(pfad.status).toBe(400);
    expect(pfad.text).toContain('/mcp/<instance-id>');
    expect(pfad.text).not.toContain('kein-brain');
    expect((await rpc(`${base}/mcp?instance=nope`, 'tools/list', {}, kopf)).status).toBe(400);
    expect((await rpc(`${base}/mcp/${INST_1}/tools`, 'tools/list', {}, kopf)).status).toBe(404);
  });

  it('ohne Schluessel: /mcp/<id> und ?instance= bekommen 401 (POST, GET, DELETE), nie 200', async () => {
    for (const url of [`${base}/mcp/${INST_1}`, `${base}/mcp?instance=${INST_1}`, `${base}/mcp?instance_id=${INST_1}`]) {
      const post = await rpc(url, 'tools/list', {});
      expect(post.status).toBe(401);
      expect(post.headers.get('www-authenticate') ?? '').toMatch(/^Bearer /);
      expect(post.text).not.toContain('"tools"');
      expect((await fetch(url, { headers: { Accept: 'text/event-stream' } })).status).toBe(401);
      expect((await fetch(url, { method: 'DELETE' })).status).toBe(401);
    }
    // Auch eine kaputte Instanz in der URL verraet ohne Schluessel nichts: 401 vor 400.
    expect((await rpc(`${base}/mcp/kein-brain`, 'tools/list', {})).status).toBe(401);
  });

  // Audit 12/2026: der alte Weg las den Rumpf unbegrenzt ueber das SDK.
  it('mit Schluessel: ein Rumpf ueber 4 MB bekommt 413, der Server lebt weiter', async () => {
    const r = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { ...KOPF, Authorization: `Bearer ${KEY_A}` },
      body: `{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{"x":"${'a'.repeat(4 * 1024 * 1024)}"}}`,
    });
    expect(r.status).toBe(413);
    expect((await rpc(`${base}/mcp`, 'tools/list', {}, { Authorization: `Bearer ${KEY_A}` })).status).toBe(200);
  });

  it('mit Schluessel: ein Stapel mit mehr als 20 Nachrichten bekommt 400, einer mit 20 laeuft', async () => {
    const stapel = (n: number) => fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { ...KOPF, Authorization: `Bearer ${KEY_A}` },
      body: JSON.stringify(Array.from({ length: n }, (_, i) => ({ jsonrpc: '2.0', id: i + 1, method: 'ping', params: {} }))),
    });
    const zuViele = await stapel(21);
    expect(zuViele.status).toBe(400);
    expect(await zuViele.text()).toContain('Batch too large');
    expect((await stapel(20)).status).toBe(200);
  });

  it('ohne Schluessel: "GET //" bekommt 400 statt einer ungefangenen Ausnahme', async () => {
    const antwort = await new Promise<string>((ok, fehler) => {
      const s = connect(Number(new URL(base).port), '127.0.0.1', () => s.write('GET // HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n'));
      let t = '';
      s.setTimeout(5_000, () => { s.destroy(); fehler(new Error('keine Antwort')); });
      s.on('data', (d) => { t += d.toString(); });
      s.on('end', () => ok(t));
      s.on('error', fehler);
    });
    expect(antwort).toMatch(/^HTTP\/1\.1 400 /);
    expect(stderr).not.toContain('uncaughtException');
  });

  it('bricht der Client mitten im Rumpf ab, bleibt keine unbehandelte Ausnahme', async () => {
    for (const auth of ['', `Authorization: Bearer ${KEY_A}\r\n`]) {
      await new Promise<void>((ok) => {
        const s = connect(Number(new URL(base).port), '127.0.0.1', () => {
          s.write(`POST /mcp HTTP/1.1\r\nHost: x\r\nAccept: application/json, text/event-stream\r\nContent-Type: application/json\r\n${auth}Content-Length: 1000\r\n\r\n{"jso`);
          setTimeout(() => { s.destroy(); ok(); }, 300);
        });
      });
    }
    expect((await fetch(`${base}/health`)).status).toBe(200);
    await new Promise((r) => setTimeout(r, 200));
    expect(stderr).not.toContain('unhandledRejection');
  });

  it('kein Schluessel und kein Token in stderr', () => {
    expect(stderr).not.toContain(KEY_A);
    expect(stderr).not.toContain(KEY_MEHR);
    expect(stderr).not.toContain('PROZESSSCHLUESSEL');
    expect(stderr).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}/);
  });
});
