/**
 * Was cachly leistet, steht sichtbar da (31.12.2026). Claude Code klappt Werkzeugaufrufe zu
 * "Called 2 MCP tools" zusammen; drei Stellen zeigen dem Menschen trotzdem, was ankam:
 *
 *   1. die Beleg-Zeile je Prompt (quittung.ts):   [Cachly | 41 ms] 2 lessons loaded · 1 dead end caught (thema)
 *   2. die Statuszeile (status-cache.ts, statusline.ts)
 *   3. die Vorschau aus der Git-Geschichte in der ersten Minute (startwissen-hook.ts)
 *
 * Geprueft wird vor allem, dass nichts davon erfunden ist: Dauer gemessen, Treffer und Sackgassen gezaehlt,
 * jeder Fix ein echter Commit. Und dass keine Anzeige einen Abruf stoert.
 *
 * GEGENPROBE: ohne `beginn` in einblendung.ts stimmt die Dauer nicht mit der Verzoegerung der Gegenstelle ueberein;
 * ohne merkeStatus bleibt der Stand leer; ohne unlinkSync in nimmVorschau kommt die Vorschau zweimal.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import { createServer as createTcp, type AddressInfo, type Server as TcpServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type { Redis } from 'ioredis';
import { hookAntwort, type HookAufruf } from '../ambient-hook.js';
import { HOOK_BUENDEL, PLUGIN_HOOK_DIR } from '../ambient-hooks.js';
import { bestandPfad, promptEinblendung, sicherungsPfad, vektorPfad } from '../einblendung.js';
import { handleBrainTool } from '../handlers/brain.js';
import { zufallFuer } from '../lernen.js';
import { QUITTUNG_MARKE, QUITTUNG_THEMA_MAX, eineZeile, quittungsZeile } from '../quittung.js';
import { importiereStartwissen, nimmVorschau, vorschauPfad, type HookImportUmfeld } from '../startwissen-hook.js';
import {
  SACKGASSEN_MAX, dauerText, istDeutsch, istSackgasse, lektionenInAntwort, leseStatus, merkeStatus, statusCachePfad, statusZeile,
} from '../status-cache.js';
import { statuslineAusgabe, statuslineHilfe } from '../statusline.js';
import { MockRedis } from './redis-mock.js';

const SDK = resolve(__dirname, '..', '..');
const BUENDEL = join(SDK, PLUGIN_HOOK_DIR, HOOK_BUENDEL);
const EINSTIEG = join(SDK, 'src', 'index.ts');
const TSX = createRequire(import.meta.url).resolve('tsx/cli');

/** Die Beleg-Zeile, englisch oder deutsch: welche kommt, haengt am Rechner. Gruppen: ms, Lektionen, Sackgassen, Thema. */
const BELEG = /^\[Cachly \| (<1|\d+) ms\] (\d+) (?:lessons? loaded|Lektion(?:en)? geladen)(?: · (\d+) (?:dead ends? caught|Sackgassen? abgefangen))? \((.+)\)$/;

let tmp: string;
let heim: string;
let projekt: string;
let instanz: string;
const alteUmgebung = { ...process.env };

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'cachly-aha-'));
  heim = join(tmp, 'heim');
  projekt = join(tmp, 'projekt');
  mkdirSync(heim);
  mkdirSync(projekt);
  // Bestand, Sicherung und Vektoren liegen je Instanz im gemeinsamen Temp-Ordner.
  instanz = `aha-${process.pid}-${Math.random().toString(36).slice(2, 10)}`;
  // homedir() folgt diesen beiden: kein Test schreibt in das echte Heim.
  process.env.HOME = heim;
  process.env.USERPROFILE = heim;
});

afterEach(() => {
  for (const k of Object.keys(process.env)) if (!(k in alteUmgebung)) delete process.env[k];
  Object.assign(process.env, alteUmgebung);
  for (const p of [bestandPfad(instanz), sicherungsPfad(instanz), vektorPfad(instanz)]) rmSync(p, { force: true });
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

// ── 1. Die Beleg-Zeile ───────────────────────────────────────────────────────

describe('quittungsZeile mit Messung: die Beleg-Zeile', () => {
  const zwei = [
    { topic: 'docker:layer-cache', outcome: 'success', what_failed: '' },
    { topic: 'deploy:fail2ban', outcome: 'success', what_failed: 'Der Neustart allein half nicht.' },
  ];

  it('nennt Dauer, geladene Lektionen, Sackgassen und das Thema der Sackgasse, auf Deutsch und Englisch', () => {
    expect(quittungsZeile(zwei, { ms: 3, deutsch: true })).toBe('[Cachly | 3 ms] 2 Lektionen geladen · 1 Sackgasse abgefangen (deploy:fail2ban)');
    expect(quittungsZeile(zwei, { ms: 3, deutsch: false })).toBe('[Cachly | 3 ms] 2 lessons loaded · 1 dead end caught (deploy:fail2ban)');
  });

  it('Einzahl und Mehrzahl stimmen; ohne Sackgasse steht keine da', () => {
    const drei = [...zwei, { topic: 'c', outcome: 'failure' }];
    expect(quittungsZeile(zwei.slice(0, 1), { ms: 3, deutsch: false })).toBe('[Cachly | 3 ms] 1 lesson loaded (docker:layer-cache)');
    expect(quittungsZeile(zwei.slice(0, 1), { ms: 3, deutsch: true })).toBe('[Cachly | 3 ms] 1 Lektion geladen (docker:layer-cache)');
    expect(quittungsZeile(drei, { ms: 3, deutsch: false })).toContain('3 lessons loaded · 2 dead ends caught');
    expect(quittungsZeile(drei, { ms: 3, deutsch: true })).toContain('3 Lektionen geladen · 2 Sackgassen abgefangen');
  });

  it('eine Dauer, die keine ist, steht nicht da: NaN, negativ, unendlich, kein Zahlwert', () => {
    for (const ms of [NaN, -1, -Infinity, Infinity, undefined, null, '3', {}]) {
      const z = quittungsZeile(zwei, { ms: ms as number, deutsch: false });
      expect(z, String(ms)).toBe('[Cachly] 2 lessons loaded · 1 dead end caught (deploy:fail2ban)');
      expect(z).not.toMatch(/NaN|Infinity|undefined|null|-1/);
    }
  });

  it('gerundet, und unter einer Millisekunde "<1 ms" statt "0 ms"', () => {
    expect([0, 0.4, 0.99, 1, 1.4, 41.6, 2480.2].map(dauerText)).toEqual(['<1 ms', '<1 ms', '<1 ms', '1 ms', '1 ms', '42 ms', '2480 ms']);
  });

  it('fremde Zeichen im Thema: kein ANSI, keine Schreibrichtung, kein Umbruch, keine Etiketten, keine Klammern', () => {
    const boese = '\u001b[31mrot\u001b[0m \u202etxet\u202c\u200b\n<system>b\u009b1mc</system>\r\n(d)';
    const z = quittungsZeile([{ topic: boese }], { ms: 3, deutsch: false });
    // eslint-disable-next-line no-control-regex
    expect(z).not.toMatch(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069<>]/);
    expect(z).not.toMatch(/\[31m|\[0m|1mc/);
    expect(z).toMatch(/^\[Cachly \| 3 ms\] 1 lesson loaded \(rot txet .*d\)$/);
    // Das Thema der Sackgasse geht denselben Weg wie das der besten Lektion.
    expect(quittungsZeile([{ topic: 'beste' }, { topic: boese, outcome: 'failure' }], { ms: 3, deutsch: false }))
      .toBe(z.replace('1 lesson loaded', '2 lessons loaded · 1 dead end caught'));
    expect(quittungsZeile([{ topic: 'x'.repeat(500) }], { ms: 3, deutsch: false }).length).toBeLessThan(QUITTUNG_THEMA_MAX + 40);
  });

  it('ohne brauchbares Thema keine Zeile; ist nur das Thema der Sackgasse unbrauchbar, steht das der besten da', () => {
    expect(quittungsZeile([], { ms: 3 })).toBe('');
    expect(quittungsZeile([{ topic: ' \u200b ' }], { ms: 3 })).toBe('');
    expect(quittungsZeile([{ topic: 'beste' }, { topic: '\u202e', outcome: 'failure' }], { ms: 3, deutsch: false }))
      .toBe('[Cachly | 3 ms] 2 lessons loaded · 1 dead end caught (beste)');
  });

  it('ohne Messung bleibt die Zeile Zeichen fuer Zeichen wie bisher, auch mit den neuen Feldern', () => {
    const l = { topic: 'docker:layer-cache', ts: '2026-12-03T00:00:00Z', outcome: 'failure', what_failed: 'x' };
    expect(quittungsZeile([l, l, l])).toBe(`${QUITTUNG_MARKE} (2026-12-03 · docker:layer-cache +2)`);
  });

  it('CACHLY_RECEIPT=0 und der Kompakt-Modus (Bench) schalten beide Formen ab', () => {
    for (const wert of ['0', 'off', 'aus', 'false', ' FALSE ']) {
      process.env.CACHLY_RECEIPT = wert;
      expect([quittungsZeile(zwei), quittungsZeile(zwei, { ms: 3 })], wert).toEqual(['', '']);
    }
    process.env.CACHLY_RECEIPT = '1';
    expect(quittungsZeile(zwei)).toContain(QUITTUNG_MARKE);
    process.env.CACHLY_RECALL_COMPACT = '1';
    expect([quittungsZeile(zwei), quittungsZeile(zwei, { ms: 3 })]).toEqual(['', '']);
  });
});

describe('istSackgasse: nur ein festgehaltener Fehlschlag zaehlt', () => {
  it('outcome "failure" oder ein Text in what_failed', () => {
    for (const l of [
      { outcome: 'failure' }, { outcome: 'failure', what_failed: '' }, { outcome: 'success', what_failed: 'retry half nicht' },
      { what_failed: 'None of the retries helped.' }, { what_failed: 'デプロイの再試行は失敗した' }, { what_failed: 'null pointer im Parser' },
    ]) expect(istSackgasse(l), JSON.stringify(l)).toBe(true);
  });

  it('leere Felder und Platzhalter einer KI sind keine', () => {
    for (const what_failed of ['', '  \n', '-', '—', '...', 'none', 'None.', 'N/A', 'n/a', 'na', 'null', 'nothing', 'nichts', undefined, null, 0, 7, [], {}]) {
      expect(istSackgasse({ outcome: 'success', what_failed }), JSON.stringify(what_failed)).toBe(false);
    }
    expect(istSackgasse({ outcome: 'partial' })).toBe(false);
    expect(istSackgasse({})).toBe(false);
  });
});

// ── Der Hook-Weg: hookAntwort, wie ihn das Buendel ruft ──────────────────────

const FRAGE = 'Warum meldet der Deploy auf node-1 connection refused, obwohl WireGuard aktiv ist?';
const THEMA = 'betrieb:fail2ban-bannt-deploy-kanal';
const LEKTION = {
  topic: THEMA,
  what_worked: 'fail2ban auf node-1 bannte den WireGuard-Peer 10.8.0.6; der Deploy meldete connection refused, obwohl WireGuard aktiv war. '
    + 'Abhilfe: ignoreip 10.8.0.0/24 in jail.local und fail2ban neu starten.',
  what_failed: 'Den Runner neu zu starten aenderte nichts.',
  outcome: 'success', severity: 'critical', recall_count: 2, ts: '2026-12-03T08:00:00Z',
};
const FREMD = { topic: 'backup:rclone', what_worked: 'rclone sync mit --immutable gegen den zweiten Bucket.', outcome: 'success', severity: 'minor', ts: '2026-12-01T08:00:00Z' };
const ARCHIV = { ...FREMD, topic: 'alt:archiviert', state: 'archived' };

function netz(lektionen: unknown[], verzoegerungMs = 0): typeof fetch {
  return (async (url: string | URL) => {
    const u = String(url);
    if (u.endsWith('/export')) {
      await new Promise((r) => setTimeout(r, verzoegerungMs));
      return new Response(JSON.stringify({ lessons: lektionen.map((l) => JSON.stringify(l)) }), { status: 200 });
    }
    return new Response('{}', { status: 503 });
  }) as typeof fetch;
}

/** Ein Hook-Lauf ohne Prozess. Gibt die gelesene Antwort zurueck, {} fuer "nichts". */
async function hook(ereignis: string, mehr: Partial<HookAufruf> & { prompt?: string; nutzlast?: object } = {}): Promise<{
  systemMessage?: string; hookSpecificOutput?: { additionalContext: string };
}> {
  const { prompt = FRAGE, nutzlast = {}, ...rest } = mehr;
  const env = { CACHLY_JWT: 'cky_test', CACHLY_BRAIN_INSTANCE_ID: instanz, ...(process.env.CACHLY_RECEIPT ? { CACHLY_RECEIPT: process.env.CACHLY_RECEIPT } : {}) };
  const aus = await hookAntwort({
    args: [ereignis], raw: JSON.stringify({ hook_event_name: ereignis, session_id: 's1', cwd: projekt, prompt, source: 'startup', ...nutzlast }),
    umfeld: { env, heim, projekt }, apiUrl: 'http://fixture.invalid', keineInstanzAufloesung: true, fetchFn: netz([LEKTION, FREMD, ARCHIV]), ...rest,
  });
  return aus ? JSON.parse(aus) : {};
}

describe('Hook-Weg: gemessen und gezaehlt', () => {
  it('der Mensch sieht die Beleg-Zeile, das Modell bekommt sie nicht', async () => {
    const aus = await hook('UserPromptSubmit');
    const m = BELEG.exec(aus.systemMessage ?? '');
    expect(m, aus.systemMessage).not.toBeNull();
    expect(m!.slice(2)).toEqual(['1', '1', THEMA]);
    expect(aus.hookSpecificOutput!.additionalContext).toContain(THEMA);
    expect(aus.hookSpecificOutput!.additionalContext).not.toContain('[Cachly');
  });

  it('die Dauer ist die echte: mindestens so lang wie die Gegenstelle braucht, hoechstens so lang wie der ganze Lauf', async () => {
    const start = performance.now();
    const aus = await hook('UserPromptSubmit', { fetchFn: netz([LEKTION], 120) });
    const wand = performance.now() - start;
    const ms = Number(BELEG.exec(aus.systemMessage ?? '')![1]);
    expect(ms).toBeGreaterThanOrEqual(115); // setTimeout darf eine Spur zu frueh kommen
    expect(ms).toBeLessThanOrEqual(Math.ceil(wand));
    // Dieselbe Zahl traegt die Statuszeile.
    expect(Math.round(leseStatus(heim, instanz).ms as number)).toBe(ms);
  });

  it('der Stand zaehlt Treffer einzeln und dieselbe Sackgasse nur einmal; archivierte Lektionen zaehlen nicht', async () => {
    await hook('UserPromptSubmit');
    await hook('UserPromptSubmit', { nutzlast: { session_id: 's2' } });
    await hook('UserPromptSubmit', { nutzlast: { session_id: 's3' } });
    const s = leseStatus(heim, instanz);
    expect(s).toMatchObject({ lektionen: 2, treffer: 3 });
    expect(s.sackgassen).toHaveLength(1);
    expect(statusZeile(s, false)).toMatch(/^🧠 cachly · 2 lessons · 3 hits · 1 dead end caught · (?:<1|\d+) ms$/);
  });

  it('ohne Treffer: keine Zeile, kein Treffer im Stand, aber die Zahl der Lektionen', async () => {
    expect(await hook('UserPromptSubmit', { prompt: 'danke, passt' })).toEqual({});
    expect(leseStatus(heim, instanz)).toMatchObject({ lektionen: 2, treffer: 0, sackgassen: [] });
  });

  it('vor einem Edit (PreToolUse) kommt der Kontext, aber keine Zeile, und gezaehlt wird nichts', async () => {
    const aus = await hook('PreToolUse', { nutzlast: { tool_name: 'Edit', tool_input: { file_path: `${projekt}/betrieb/fail2ban-deploy-wireguard.md` } } });
    expect(aus.hookSpecificOutput?.additionalContext).toContain(THEMA);
    expect(aus.systemMessage).toBeUndefined();
    expect(existsSync(statusCachePfad(heim))).toBe(false);
  });

  it('CACHLY_RECEIPT=0: der Kontext bleibt, nur die Zeile fehlt', async () => {
    process.env.CACHLY_RECEIPT = '0';
    const aus = await hook('UserPromptSubmit');
    expect(aus.hookSpecificOutput!.additionalContext).toContain(THEMA);
    expect('systemMessage' in aus).toBe(false);
  });

  it('die Kontrollgruppe (lernen.ts) bekommt nichts gezeigt, also zaehlt auch nichts', async () => {
    Object.assign(process.env, { CACHLY_LERNEN: '1', CACHLY_NO_TELEMETRY: '', CACHLY_KONTROLLE_ANTEIL: '0.5' });
    const sitzung = Array.from({ length: 99 }, (_, i) => `s${i}`).find((s) => zufallFuer(instanz, s, FRAGE).kontrolle < 0.5)!;
    const r = await promptEinblendung(FRAGE, { apiUrl: 'http://fixture.invalid', jwt: 'x', instanceId: instanz }, {
      session: sitzung, editor: 'claude', protokoll: false, ort: { ordner: projekt, heim }, fetchFn: netz([LEKTION]),
    });
    expect(r.entscheidung.kontrolle).toBe(true);
    expect([r.kontext, r.quittung]).toEqual(['', '']);
    expect(leseStatus(heim, instanz)).toMatchObject({ lektionen: 1, treffer: 0, sackgassen: [] });
  });

  it('laesst sich der Stand nicht schreiben, kommt die Einblendung trotzdem', async () => {
    writeFileSync(join(heim, '.cachly'), 'eine Datei, wo der Ordner sein sollte');
    const aus = await hook('UserPromptSubmit');
    expect(aus.systemMessage).toMatch(BELEG);
    expect(aus.hookSpecificOutput!.additionalContext).toContain(THEMA);
  });
});

// ── 2. Stand und Statuszeile ─────────────────────────────────────────────────

describe('status-cache: haelt jede Datei aus', () => {
  const schreibe = (text: string) => { mkdirSync(join(heim, '.cachly'), { recursive: true }); writeFileSync(statusCachePfad(heim), text); };
  const leer = { lektionen: 0, treffer: 0, sackgassen: [] };

  it('fehlt sie oder ist sie kaputt: alles null, und der naechste Eintrag heilt sie', () => {
    expect(leseStatus(heim, instanz)).toMatchObject(leer);
    for (const text of ['', '{', '[]', '[1,2]', 'null', '42', '"text"', '{"x":5}', '{"x":null,"y":"z"}']) {
      schreibe(text);
      expect(leseStatus(heim, instanz), text).toMatchObject(leer);
      merkeStatus(heim, instanz, { lektionen: 4, geladen: [{ topic: 'a', outcome: 'failure' }], ms: 5 });
      expect(leseStatus(heim, instanz), text).toMatchObject({ lektionen: 4, treffer: 1, ms: 5 });
    }
  });

  it('unsinnige Zahlen werden null, nie "NaN" oder "-3 hits"', () => {
    merkeStatus(heim, instanz, {});
    const k = Object.keys(JSON.parse(readFileSync(statusCachePfad(heim), 'utf8')))[0];
    schreibe(JSON.stringify({ [k]: { at: 'gestern', lektionen: -5, treffer: '7', sackgassen: 'viele', ms: -1 } }));
    expect(statusZeile(leseStatus(heim, instanz), false)).toBe('🧠 cachly · no recalls yet');
    schreibe(JSON.stringify({ [k]: { treffer: 2.9, sackgassen: ['a', null, 3, 'b'], ms: null } }));
    expect(statusZeile(leseStatus(heim, instanz), false)).toBe('🧠 cachly · 2 hits · 2 dead ends caught');
  });

  it('behaelt andere Brains, und kein Text aus dem Brain steht in der Datei', () => {
    merkeStatus(heim, 'brain-a', { lektionen: 10, geladen: [{ topic: 'geheim:projektname', what_failed: 'vertraulicher Satz' }], ms: 9 });
    merkeStatus(heim, 'brain-b', { lektionen: 20 });
    expect([leseStatus(heim, 'brain-a').lektionen, leseStatus(heim, 'brain-b').lektionen]).toEqual([10, 20]);
    const roh = readFileSync(statusCachePfad(heim), 'utf8');
    for (const wort of ['geheim', 'projektname', 'vertraulich', 'brain-a']) expect(roh).not.toContain(wort);
    if (process.platform !== 'win32') expect(statSync(statusCachePfad(heim)).mode & 0o777).toBe(0o600);
    expect(readdirSync(join(heim, '.cachly'))).toEqual(['status-cache.json']);
  });

  it('merkt sich hoechstens SACKGASSEN_MAX verschiedene', () => {
    merkeStatus(heim, instanz, { geladen: Array.from({ length: SACKGASSEN_MAX + 50 }, (_, i) => ({ topic: `t${i}`, outcome: 'failure' })) });
    expect(leseStatus(heim, instanz).sackgassen).toHaveLength(SACKGASSEN_MAX);
  });
});

describe('statusline: die eine Zeile', () => {
  const stand = { at: 1, lektionen: 65, treffer: 12, sackgassen: ['a', 'b', 'c'], ms: 40.6 };

  it('Lektionen, Treffer, Sackgassen, Dauer; was null ist, fehlt', () => {
    expect(statusZeile(stand, false)).toBe('🧠 cachly · 65 lessons · 12 hits · 3 dead ends caught · 41 ms');
    expect(statusZeile(stand, true)).toBe('🧠 cachly · 65 Lektionen · 12 Treffer · 3 Sackgassen abgefangen · 41 ms');
    expect(statusZeile({ ...stand, lektionen: 1, treffer: 1, sackgassen: ['a'] }, false)).toBe('🧠 cachly · 1 lesson · 1 hit · 1 dead end caught · 41 ms');
    expect(statusZeile({ ...stand, treffer: 0, sackgassen: [] }, false)).toBe('🧠 cachly · 65 lessons');
    expect(statusZeile({ at: 0, lektionen: 0, treffer: 0, sackgassen: [] }, true)).toBe('🧠 cachly · noch kein Abruf');
  });

  it('zeigt das Brain des Projekts; kennt der Rechner es nicht, das zuletzt benutzte', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: 1_000 });
    try {
      merkeStatus(heim, 'brain-a', { lektionen: 10 });
      vi.setSystemTime(2_000);
      merkeStatus(heim, 'brain-b', { lektionen: 20 });
      const zeile = (id?: string) => {
        writeFileSync(join(projekt, '.mcp.json'), JSON.stringify({ mcpServers: { cachly: { env: { CACHLY_BRAIN_INSTANCE_ID: id ?? '' } } } }));
        return statuslineAusgabe({ env: {}, heim, projekt });
      };
      expect(zeile('brain-a')).toMatch(/ 10 /);
      expect(zeile('brain-b')).toMatch(/ 20 /);
      expect(zeile('nie-benutzt')).toMatch(/ 20 /);
      vi.setSystemTime(3_000);
      merkeStatus(heim, 'brain-a', {}); // ein Sitzungsstart genuegt
      expect(zeile()).toMatch(/ 10 /);
    } finally { vi.useRealTimers(); }
  });

  it('ein Sitzungsstart macht das Brain zum aktuellen, ohne einen Treffer zu zaehlen', async () => {
    merkeStatus(heim, 'anderes-brain', { lektionen: 500, geladen: [{ topic: 'a', outcome: 'failure' }] });
    await new Promise((r) => setTimeout(r, 5));
    await hook('SessionStart');
    // Ohne den Eintrag kaemen beide Male die 500 des anderen Brains: es waere das zuletzt benutzte.
    for (const id of [instanz, 'unbekannt']) expect(leseStatus(heim, id), id).toMatchObject({ lektionen: 0, treffer: 0, sackgassen: [] });
    expect(leseStatus(heim, 'anderes-brain').lektionen).toBe(500);
  });

  it('braucht unter 15 ms, auch mit 50 Brains und je 200 Sackgassen', () => {
    for (let b = 0; b < 50; b++) merkeStatus(heim, `brain-${b}`, { lektionen: 900, geladen: Array.from({ length: 200 }, (_, i) => ({ topic: `t${i}`, outcome: 'failure' })), ms: 12 });
    const laeufe = Array.from({ length: 7 }, () => {
      const t = performance.now();
      statuslineAusgabe({ env: { CACHLY_BRAIN_INSTANCE_ID: 'brain-7' }, heim, projekt });
      return performance.now() - t;
    });
    // Der schnellste Lauf misst den Befehl, die anderen die Last der Maschine.
    expect(Math.min(...laeufe)).toBeLessThan(15);
  });

  it('--help nennt einen Eintrag, den man so einfuegen kann, unter Windows mit Schraegstrichen nach vorn', () => {
    const eintrag = JSON.parse(/"statusLine": (\{.*\})/.exec(statuslineHilfe('C:\\Users\\Ada L\\statusline.js'))![1]);
    expect(eintrag).toEqual({ type: 'command', command: 'node "C:/Users/Ada L/statusline.js"' });
  });
});

// ── 3. Die Vorschau ──────────────────────────────────────────────────────────

const commit = (n: number, betreff: string, tag: string, ...dateien: string[]) =>
  [`COMMIT|||${String(n).padStart(40, '0')}|||${betreff}|||${tag}|||Ada`, ...dateien, ''].join('\n');
const LOG = [
  commit(1, 'Add invoice export', '2026-12-30', 'web/export.ts'),
  commit(2, 'Fix deploy connection refused: fail2ban banned the runner', '2026-12-29', 'infra/jail.local', 'docs/x.md'),
  commit(3, 'Fix empty commit without files', '2026-12-28'),
  commit(4, 'Fix deploy connection refused again', '2026-12-27', 'infra/other.conf'),
  commit(5, 'Fix login redirect loop', '2026-12-20', 'web/app/(auth)/route.ts'),
  commit(6, 'Fix redis timeout under load', '2026-12-10', 'api/cache.go'),
  commit(7, 'Fix older thing entirely', '2026-12-01', 'old.ts'),
].join('\n');

/** Der Start-Import gegen eine Gegenstelle ohne Netz. `vorhanden`: Lektionen, die das Brain schon hat. */
function importiere(mehr: Partial<HookImportUmfeld> = {}, vorhanden: string[] = []) {
  return importiereStartwissen({
    cfg: { apiUrl: 'http://fixture.invalid', jwt: 'x', instanceId: instanz }, heim, projekt, env: { HOME: heim },
    fetchFn: (async (u: string | URL) => new Response(JSON.stringify(String(u).endsWith('/export') ? { lessons: vorhanden } : { ok: true }))) as typeof fetch,
    gitWurzel: async () => projekt, gitLog: () => LOG, schlafen: async () => {}, ...mehr,
  });
}
const vorschau = () => JSON.parse(readFileSync(vorschauPfad(heim, instanz), 'utf8')) as { lektionen: number; fixes: unknown[] };

describe('Vorschau: die neuesten Fixes aus der Git-Geschichte', () => {
  it('drei Fixes mit Datum, Thema und Datei, der neueste zuerst, je Thema einer', async () => {
    await importiere();
    expect(vorschauPfad(heim, instanz)).toMatch(/[\\/]\.cachly[\\/]startwissen-vorschau-[0-9a-f]{12}\.json$/);
    expect(vorschau()).toEqual({
      lektionen: 6,
      fixes: [
        { datum: '2026-12-29', thema: 'fix:deploy-connection-refused', datei: 'infra/jail.local' },
        { datum: '2026-12-20', thema: 'fix:login-redirect-loop', datei: 'web/app/(auth)/route.ts' },
        { datum: '2026-12-10', thema: 'fix:redis-timeout-under', datei: 'api/cache.go' },
      ],
    });
  });

  it('aus einem echten Repository: jede Zeile steht so in `git log`', async () => {
    const git = (args: string[], datum = '2026-11-05T12:00:00+0000') => execFileSync('git', ['-c', 'user.name=Ada', '-c', 'user.email=ada@example.org', '-c', 'commit.gpgsign=false', ...args], {
      cwd: projekt, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GIT_AUTHOR_DATE: datum, GIT_COMMITTER_DATE: datum },
    });
    git(['init', '-q']);
    writeFileSync(join(projekt, 'über uns.ts'), '1');
    git(['add', '.']);
    git(['commit', '-q', '-m', 'Fix crash on startup page'], '2026-11-04T12:00:00+0000');
    writeFileSync(join(projekt, 'neu.ts'), '1');
    git(['add', '.']);
    git(['commit', '-q', '-m', 'Add new page'], '2026-11-05T12:00:00+0000');
    await importiere({ gitWurzel: undefined, gitLog: undefined });
    expect(vorschau().fixes).toEqual([{ datum: '2026-11-04', thema: 'fix:crash-startup-page', datei: 'über uns.ts' }]);
    expect(git(['log', '--format=%ad %s', '--date=short'])).toContain('2026-11-04 Fix crash on startup page');
  });

  it('kein Fix, kein Repo, kein Heim, abgeschaltet oder schon Lektionen im Brain: keine Vorschau, nichts wird erfunden', async () => {
    const nichts = () => expect(existsSync(vorschauPfad(heim, instanz))).toBe(false);
    const frisch = () => rmSync(bestandPfad(instanz), { force: true });
    await importiere({ gitLog: () => commit(1, 'Add only features here', '2026-12-30', 'a.ts') }); nichts(); frisch();
    await importiere({ gitWurzel: async () => '' }); nichts(); frisch(); // der Startvorrat ist nicht seine Geschichte
    await importiere({ env: { HOME: heim, CACHLY_STARTWISSEN: '0' } }); nichts(); frisch();
    // Der Server schwieg nur: das Brain kennt schon etwas und hat hier nichts aus Git gelernt.
    expect((await importiere({}, ['{"topic":"x"}'])).art).toBe('hat-lektionen'); nichts(); frisch();
    expect(await importiere({ heim: undefined })).toMatchObject({ art: 'git', gesendet: 6 }); nichts(); frisch();
    // Der Vorab-Bestand haengt nicht an der Vorschau: ohne Heim liegt er genauso da, auch wenn die Instanz nie antwortet.
    await importiere({ heim: undefined, ...nieBereit }); nichts();
    expect(JSON.parse(readFileSync(bestandPfad(instanz), 'utf8')).vorab).toHaveLength(6);
  });

  const nieBereit = { fetchFn: (async () => new Response('{}', { status: 503 })) as typeof fetch, bereitFristMs: 0 };

  it('nur zum ersten Bestand: ein zweiter Import desselben Brains zeigt sie nicht noch einmal', async () => {
    await importiere(nieBereit);
    expect(nimmVorschau(heim, instanz, {}, false)).not.toBe('');
    await importiere(nieBereit);
    expect(nimmVorschau(heim, instanz, {}, false)).toBe('');
  });

  it('laesst sie sich nicht schreiben, laeuft der Import weiter', async () => {
    writeFileSync(join(heim, '.cachly'), 'kein Ordner');
    expect(await importiere()).toEqual({ art: 'git', lektionen: 6, gesendet: 6 });
  });

  it('ein Geheimnis im Betreff steht nicht in der Datei', async () => {
    await importiere({ gitLog: () => commit(1, 'Fix auth ghp_abcdefghijklmnopqrstuvwxyz0123456789 rotation', '2026-12-30', 'a.ts') });
    expect(readFileSync(vorschauPfad(heim, instanz), 'utf8')).not.toMatch(/ghp_|abcdefghijklmnop/);
  });
});

describe('nimmVorschau: genau einmal', () => {
  it('eine Kopfzeile und je Fix eine Zeile; danach ist sie weg', async () => {
    await importiere();
    expect(nimmVorschau(heim, instanz, {}, false).split('\n')).toEqual([
      '[Cachly] 6 lessons learned from your git history. Latest fixes:',
      '  2026-12-29 · fix:deploy-connection-refused · infra/jail.local',
      '  2026-12-20 · fix:login-redirect-loop · web/app/(auth)/route.ts',
      '  2026-12-10 · fix:redis-timeout-under · api/cache.go',
    ]);
    expect(existsSync(vorschauPfad(heim, instanz))).toBe(false);
    expect(nimmVorschau(heim, instanz, {}, false)).toBe('');
  });

  it('auf Deutsch, und mit CACHLY_RECEIPT=0 gar nicht, aber aufgeraeumt', async () => {
    await importiere();
    expect(nimmVorschau(heim, instanz, {}, true)).toMatch(/^\[Cachly\] 6 Lektionen aus deiner Git-Historie gelernt\. Letzte Fixes:\n/);
    rmSync(bestandPfad(instanz), { force: true });
    await importiere();
    expect(nimmVorschau(heim, instanz, { CACHLY_RECEIPT: '0' }, false)).toBe('');
    expect(existsSync(vorschauPfad(heim, instanz))).toBe(false);
  });

  it('feindliche Dateinamen bleiben eine Zeile ohne Steuerzeichen', async () => {
    await importiere({ gitLog: () => commit(1, 'Fix parser crash here', '2026-12-30', 'src/\u001b[2Ja\u202eb.ts') });
    const text = nimmVorschau(heim, instanz, {}, false);
    expect(text.split('\n')).toHaveLength(2);
    // eslint-disable-next-line no-control-regex
    expect(text).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u202a-\u202e]|\[2J/);
    expect(eineZeile('a\nb\u001b[1;31mc')).toBe('a bc');
    // Ein Repo kann Pfade beliebiger Laenge haben. Vom langen Pfad bleibt das Ende, dort steht der Dateiname.
    const lang = eineZeile(`${'tief/'.repeat(900)}(shop)/page.tsx`);
    expect([lang.length, lang.slice(-16)]).toEqual([120, '/(shop)/page.tsx']);
  });

  it('eine kaputte Datei bringt keinen Hook zu Fall', async () => {
    mkdirSync(join(heim, '.cachly'));
    for (const text of ['', '{', 'null', '{}', '{"fixes":5}', '{"lektionen":2,"fixes":[null]}']) {
      writeFileSync(vorschauPfad(heim, instanz), text);
      expect(nimmVorschau(heim, instanz, {}, false), text).toBe('');
      expect((await hook('UserPromptSubmit')).systemMessage, text).toMatch(BELEG);
    }
  });
});

describe('Vorschau im Hook: der naechste Prompt zeigt sie, auch ohne Treffer', () => {
  const zeigt = (aus: { systemMessage?: string }) => /fix:deploy-connection-refused · infra\/jail\.local/.test(aus.systemMessage ?? '');

  it('ohne Treffer steht nur systemMessage da; beim zweiten Prompt nichts mehr', async () => {
    await importiere();
    const leer = { prompt: 'danke, passt', fetchFn: netz([]) };
    const eins = await hook('UserPromptSubmit', leer);
    expect(zeigt(eins)).toBe(true);
    expect(eins.hookSpecificOutput).toBeUndefined();
    expect(await hook('UserPromptSubmit', leer)).toEqual({});
  });

  it('mit Treffer steht sie vor der Beleg-Zeile, der Kontext fuer das Modell bleibt unveraendert', async () => {
    await importiere();
    rmSync(bestandPfad(instanz), { force: true });
    const aus = await hook('UserPromptSubmit');
    const zeilen = aus.systemMessage!.split('\n');
    expect(zeilen).toHaveLength(5);
    expect(zeilen[4]).toMatch(BELEG);
    expect(aus.hookSpecificOutput!.additionalContext).toBe((await hook('UserPromptSubmit', { nutzlast: { session_id: 's2' } })).hookSpecificOutput!.additionalContext);
  });

  it('auch ein Sitzungsstart zeigt sie, vor seiner eigenen Zeile', async () => {
    await importiere();
    const aus = await hook('SessionStart');
    expect(zeigt(aus)).toBe(true);
    expect(aus.systemMessage!.split('\n').at(-1)).toMatch(/^cachly: 2 lessons/);
  });

  it('zwei Hooks im selben Moment: genau einer zeigt sie', async () => {
    await importiere();
    const aus = await Promise.all([hook('UserPromptSubmit'), hook('UserPromptSubmit', { nutzlast: { session_id: 's2' } })]);
    expect(aus.filter(zeigt)).toHaveLength(1);
  });

  it('wer sie nicht zeigen kann, verbraucht sie nicht: andere Editoren, andere Ereignisse', async () => {
    await importiere();
    await hook('UserPromptSubmit', { args: ['UserPromptSubmit', '--codex'] });
    await hook('UserPromptSubmit', { editor: 'cursor' });
    await hook('PreToolUse', { nutzlast: { tool_name: 'Edit', tool_input: { file_path: `${projekt}/a.ts` } } });
    expect(existsSync(vorschauPfad(heim, instanz))).toBe(true);
    expect(zeigt(await hook('UserPromptSubmit'))).toBe(true);
  });
});

// ── 4. Der Server zaehlt mit ─────────────────────────────────────────────────

describe('lektionenInAntwort: liest die echten Antworten der Werkzeuge', () => {
  const redis = new MockRedis();
  const rufe = async (werkzeug: string, args: object) => String(await handleBrainTool(
    werkzeug, { instance_id: 'aha', ...args }, async () => redis as unknown as Redis, async <T>() => ({ ok: false, status: 503, json: async () => ({}) }) as unknown as T,
  ));

  beforeAll(async () => {
    const lege = (topic: string, mehr: object) => redis.set(`cachly:lesson:best:${topic}`, JSON.stringify({ topic, outcome: 'success', ts: '2026-12-01T00:00:00Z', ...mehr }));
    await lege('einlesen:schalter', { severity: 'critical', what_worked: 'Der Schalter fuer den Einleseweg heisst EINLESEWEG_ZWEI.', what_failed: 'Die Vorgabe zu aendern half nicht.' });
    await lege('einlesen:reihenfolge', { severity: 'minor', what_worked: 'Der Einleseweg braucht den Schalter vor dem Start.' });
  });

  it('smart_recall: jede gezeigte Lektion, und der Fehlschlag nur, wo er dasteht', async () => {
    const text = await rufe('smart_recall', { query: 'Schalter Einleseweg' });
    const l = lektionenInAntwort('smart_recall', text);
    expect(l.map((x) => x.topic).sort()).toEqual(['einlesen:reihenfolge', 'einlesen:schalter']);
    expect(l.filter(istSackgasse).map((x) => x.topic)).toEqual(['einlesen:schalter']);
  });

  it('smart_recall ohne Treffer: nichts', async () => {
    expect(lektionenInAntwort('smart_recall', await rufe('smart_recall', { query: 'Zebrastreifen Mondfinsternis Kartoffelsalat' }))).toEqual([]);
  });

  it('recall_best_solution: die eine Lektion, mit und ohne Fehlschlag', async () => {
    const eins = lektionenInAntwort('recall_best_solution', await rufe('recall_best_solution', { topic: 'einlesen:schalter' }));
    expect(eins).toEqual([{ topic: 'einlesen:schalter', what_failed: 'Die Vorgabe zu aendern half nicht.' }]);
    const zwei = lektionenInAntwort('recall_best_solution', await rufe('recall_best_solution', { topic: 'einlesen:reihenfolge' }));
    expect([zwei.length, zwei.filter(istSackgasse).length]).toEqual([1, 0]);
    expect(lektionenInAntwort('recall_best_solution', await rufe('recall_best_solution', { topic: 'gibt:es-nicht' }))).toEqual([]);
  });

  it('andere Werkzeuge zaehlen nicht, auch wenn ihr Text so aussieht', () => {
    for (const w of ['learn_from_attempts', 'session_start', 'team_recall']) expect(lektionenInAntwort(w, '**💡 a**\n>   ⚠️ b\n**Best solution for `x`**')).toEqual([]);
  });
});

// ── 5. Echte Prozesse ────────────────────────────────────────────────────────

/** Ein Speicher, der nur GET auf seine Werte kennt; alles andere ist leer. Genug RESP fuer recall_best_solution. */
function speicherAttrappe(werte: Record<string, string>): TcpServer {
  const text = (s: string) => `$${Buffer.byteLength(s)}\r\n${s}\r\n`;
  const antwort = ([name = '', ...a]: string[]): string => {
    switch (name.toUpperCase()) {
      case 'INFO': return text('# Server\r\nredis_version:7.2.0\r\nloading:0\r\n');
      case 'PING': return '+PONG\r\n';
      case 'GET': return a[0]! in werte ? text(werte[a[0]!]!) : '$-1\r\n';
      case 'MGET': return `*${a.length}\r\n${a.map((k) => (k in werte ? text(werte[k]!) : '$-1\r\n')).join('')}`;
      case 'SCAN': case 'HSCAN': case 'SSCAN': return '*2\r\n$1\r\n0\r\n*0\r\n';
      case 'HGET': case 'EVAL': case 'EVALSHA': case 'LINDEX': return '$-1\r\n';
      case 'HGETALL': case 'SMEMBERS': case 'LRANGE': case 'KEYS': case 'ZRANGE': case 'ZREVRANGE': case 'HMGET': return '*0\r\n';
      case 'AUTH': case 'SELECT': case 'CLIENT': case 'SET': case 'SETEX': case 'HELLO': case 'LTRIM': return '+OK\r\n';
      default: return ':1\r\n';
    }
  };
  return createTcp((s: Socket) => {
    let puffer = '';
    let sammeln: string[] | null = null;
    s.on('error', () => undefined);
    s.setEncoding('latin1');
    s.on('data', (d: string) => {
      puffer += d;
      for (;;) {
        const kopf = /^\*(\d+)\r\n/.exec(puffer);
        if (!kopf) return;
        let pos = kopf[0].length;
        const befehl: string[] = [];
        for (let i = 0; i < Number(kopf[1]); i++) {
          const l = /^\$(\d+)\r\n/.exec(puffer.slice(pos));
          if (!l || puffer.length < pos + l[0].length + Number(l[1]) + 2) return;
          pos += l[0].length;
          befehl.push(Buffer.from(puffer.slice(pos, pos + Number(l[1])), 'latin1').toString('utf8'));
          pos += Number(l[1]) + 2;
        }
        puffer = puffer.slice(pos);
        const name = befehl[0]!.toUpperCase();
        if (name === 'MULTI') { sammeln = []; s.write('+OK\r\n'); } else if (name === 'EXEC') { s.write(`*${sammeln!.length}\r\n${sammeln!.join('')}`); sammeln = null; } else if (sammeln) { sammeln.push(antwort(befehl)); s.write('+QUEUED\r\n'); } else s.write(antwort(befehl));
      }
    });
  });
}

const lausche = async (s: Server | TcpServer): Promise<number> => {
  await new Promise<void>((r) => { s.listen(0, '127.0.0.1', () => r()); });
  return (s.address() as AddressInfo).port;
};

/** Nur was ein Prozess zum Starten braucht, nie ein echter Schluessel. Die Netzsperre der Suite gilt weiter. */
function kindUmgebung(extra: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const k of ['PATH', 'PATHEXT', 'SystemRoot', 'ComSpec', 'WINDIR', 'TEMP', 'TMP', 'NODE_OPTIONS', 'CACHLY_NETZSPERRE_LOG']) if (process.env[k]) env[k] = process.env[k]!;
  return { ...env, HOME: heim, USERPROFILE: heim, APPDATA: heim, CACHLY_LERNEN: '0', CACHLY_POSTFACH: '0', CACHLY_NO_TELEMETRY: '1', CACHLY_UPDATE_CHECK: 'false', CACHLY_REGELN_ORDNER: tmp, ...extra };
}

const kinder = new Set<ReturnType<typeof spawn>>();
afterEach(async () => {
  await Promise.all([...kinder].map((k) => new Promise<void>((r) => { if (k.exitCode !== null) r(); else { k.once('close', () => r()); k.kill('SIGKILL'); } })));
  kinder.clear();
});

describe('echter Prozess: cachly statusline', () => {
  /** `stdin` bleibt offen: Wer darauf wartet, haengt hier bis zur Frist. */
  const starte = (args: string[], extra: Record<string, string>) => new Promise<{ status: number | null; stdout: string; stderr: string }>((fertig, scheitert) => {
    const k = spawn(process.execPath, [TSX, ...args], { env: kindUmgebung(extra), cwd: projekt, stdio: ['pipe', 'pipe', 'pipe'] });
    kinder.add(k);
    let stdout = ''; let stderr = '';
    k.stdout.on('data', (d) => { stdout += d; });
    k.stderr.on('data', (d) => { stderr += d; });
    k.on('close', (status) => fertig({ status, stdout, stderr }));
    setTimeout(() => scheitert(new Error(`haengt: ${stdout}${stderr}`)), 18_000).unref();
  });

  it('eine Zeile, Exit 0, kein Aufruf an die API und kein Warten auf stdin; direkt gestartet dieselbe', async () => {
    const anfragen: string[] = [];
    const api = createServer((req, res) => { anfragen.push(req.url ?? ''); res.end('{}'); });
    const url = `http://127.0.0.1:${await lausche(api)}`;
    try {
      mkdirSync(join(heim, '.cachly'));
      writeFileSync(join(heim, '.cachly', 'credentials.json'), JSON.stringify({ apiKey: 'cky_live_statusline', instanceId: instanz }));
      merkeStatus(heim, instanz, { lektionen: 65, geladen: [{ topic: 'a', outcome: 'failure' }], ms: 7 });
      merkeStatus(heim, 'anderes', { lektionen: 999 });
      const laeufe = await Promise.all([[EINSTIEG, 'statusline'], [join(SDK, 'src', 'statusline.ts')]].map((args) => starte(args, { CACHLY_API_URL: url })));
      for (const r of laeufe) {
        expect(r).toMatchObject({ status: 0, stderr: '' });
        expect(r.stdout).toMatch(/^🧠 cachly · 65 (?:lessons · 1 hit · 1 dead end caught|Lektionen · 1 Treffer · 1 Sackgasse abgefangen) · 7 ms\n$/);
      }
      expect(anfragen).toEqual([]);
    } finally { api.closeAllConnections(); api.close(); }
  });

  it('frisch installiert, ohne Schluessel und ohne Stand: trotzdem eine Zeile; --help erklaert den Eintrag', async () => {
    const [leer, hilfe] = await Promise.all([starte([EINSTIEG, 'statusline'], {}), starte([EINSTIEG, 'statusline', '--help'], {})]);
    expect(leer).toMatchObject({ status: 0, stderr: '' });
    expect(leer.stdout).toMatch(/^🧠 cachly · (?:no recalls yet|noch kein Abruf)\n$/);
    expect(hilfe.status).toBe(0);
    expect(hilfe.stdout).toContain('"statusLine": {"type":"command","command":"node ');
    expect(existsSync(join(heim, '.cachly'))).toBe(false); // nur gelesen
  });
});

describe('echter Prozess: der MCP-Server zaehlt seine Abrufe mit', () => {
  it('recall_best_solution ueber stdio: ein Treffer, eine Sackgasse, gemessene Dauer im Stand; im Kompakt-Modus nichts', async () => {
    const id = '44444444-5555-6666-7777-888888888888';
    const speicher = speicherAttrappe({ [`cachly:lesson:best:${THEMA}`]: JSON.stringify(LEKTION) });
    const port = await lausche(speicher);
    const inst = { id, name: 'test', status: 'running', tier: 'dev', host: '127.0.0.1', port, tls_enabled: false };
    const api = createServer((req, res) => {
      const pfad = (req.url ?? '').split('?')[0]!;
      req.resume();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(pfad.endsWith(id) ? inst : pfad.endsWith('/connection') ? { password: 'x', tls_enabled: false } : pfad.endsWith('/role') ? { role: 'owner' } : pfad.endsWith('/instances') ? { data: [inst] } : {}));
    });
    const url = `http://127.0.0.1:${await lausche(api)}`;
    const rufe = async (extra: Record<string, string>): Promise<string> => {
      const k = spawn(process.execPath, [TSX, EINSTIEG], {
        cwd: projekt, stdio: ['pipe', 'pipe', 'ignore'],
        env: kindUmgebung({ CACHLY_API_URL: url, CACHLY_JWT: 'cky_live_aha0000000000000000000000', CACHLY_BRAIN_INSTANCE_ID: id, CACHLY_STARTWISSEN: 'false', CACHLY_AUTO_INDEX: 'false', ...extra }),
      });
      kinder.add(k);
      let aus = '';
      k.stdout.on('data', (d) => { aus += d; });
      const sende = (m: object) => k.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
      sende({ id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
      sende({ method: 'notifications/initialized' });
      sende({ id: 1, method: 'tools/call', params: { name: 'recall_best_solution', arguments: { topic: THEMA } } });
      await vi.waitFor(() => expect(aus).toContain('"id":1'), { timeout: 18_000, interval: 50 });
      return aus;
    };
    try {
      expect(await rufe({ CACHLY_RECALL_COMPACT: '1' })).toContain('What failed (avoid this)');
      expect(leseStatus(heim, id)).toMatchObject({ treffer: 0, sackgassen: [] });
      expect(await rufe({})).toContain('What failed (avoid this)');
      const s = leseStatus(heim, id);
      expect(s.treffer).toBe(1);
      expect(s.sackgassen).toHaveLength(1);
      expect(s.ms).toBeGreaterThan(0);
    } finally { api.closeAllConnections(); api.close(); speicher.close(); }
  }, 40_000);
});

describe('echter Prozess: die erste Minute mit dem Plugin', () => {
  let api: Server;
  let url: string;
  let id: string;
  let gelernt: Array<Record<string, unknown>>;

  beforeAll(async () => {
    api = createServer((req, res) => {
      let rumpf = '';
      req.on('data', (d) => { rumpf += d; });
      req.on('end', () => {
        const json = (status: number, body: unknown) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
        if (req.url === '/auth/instant-trial') return json(201, { api_key: 'cky_trial_aha00000000000000000000000', instance_id: id, trial: true, trial_ends_at: '2027-01-13T12:00:00Z' });
        if (req.url?.endsWith('/export')) return json(200, { lessons: gelernt.map((l) => JSON.stringify(l)) });
        if (req.url?.endsWith('/learn')) { gelernt.push(JSON.parse(rumpf)); return json(200, { ok: true }); }
        if (req.url?.endsWith('/knowledge/search')) return json(200, { hits: [], pool: 0 });
        return json(503, {});
      });
    });
    url = `http://127.0.0.1:${await lausche(api)}`;
  });
  afterAll(() => { api.closeAllConnections(); api.close(); });

  const lauf = (ereignis: string, nutzlast: object) => new Promise<{ systemMessage?: string; hookSpecificOutput?: { additionalContext: string } }>((fertig) => {
    const k = spawn(process.execPath, [BUENDEL, ereignis, '--plugin'], { cwd: projekt, env: kindUmgebung({ CLAUDE_PROJECT_DIR: projekt, CLAUDE_PLUGIN_ROOT: join(tmp, 'plugin'), CACHLY_API_URL: url }) });
    kinder.add(k);
    let aus = '';
    k.stdout.on('data', (d) => { aus += d; });
    k.on('close', () => fertig(aus ? JSON.parse(aus) : {}));
    k.stdin.end(JSON.stringify({ hook_event_name: ereignis, session_id: 's1', cwd: projekt, ...nutzlast }));
  });

  it('Sitzungsstart legt an, der Nebenlauf liest Git, der erste Prompt zeigt Fixes und Beleg, der zweite nur den Beleg', async () => {
    id = `11111111-2222-3333-4444-${Math.random().toString(16).slice(2, 14).padEnd(12, '0')}`;
    gelernt = [];
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Ada', '-c', 'user.email=ada@example.org', '-c', 'commit.gpgsign=false', ...args], { cwd: projekt, stdio: 'ignore' });
    git('init', '-q');
    writeFileSync(join(projekt, 'jail.local'), 'ignoreip = 10.8.0.0/24\n');
    git('add', '.');
    git('commit', '-q', '-m', 'Fix deploy connection refused: fail2ban banned the runner');
    try {
      await lauf('SessionStart', { source: 'startup' });
      await vi.waitFor(() => expect(existsSync(vorschauPfad(heim, id))).toBe(true), { timeout: 15_000, interval: 50 });
      // Der Import soll fertig sein, bevor afterEach den Ordner wegraeumt.
      await vi.waitFor(() => expect(existsSync(join(heim, '.cachly', 'startwissen-auftrag.json'))).toBe(true), { timeout: 15_000, interval: 50 });
      const prompt = { prompt: 'deploy says connection refused, is fail2ban the reason?' };
      const eins = (await lauf('UserPromptSubmit', prompt)).systemMessage!.split('\n');
      expect(eins[0]).toMatch(/^\[Cachly\] 1 (?:lesson learned from your git history|Lektion aus deiner Git-Historie gelernt)\./);
      expect(eins[1]).toMatch(/^ {2}\d{4}-\d{2}-\d{2} · fix:deploy-connection-refused · jail\.local$/);
      expect(eins[2]).toMatch(BELEG);
      expect(eins).toHaveLength(3);
      expect((await lauf('UserPromptSubmit', { ...prompt, session_id: 's2' })).systemMessage).toMatch(BELEG);
      expect(statuslineAusgabe({ env: {}, heim, projekt })).toMatch(/^🧠 cachly · 1 \S+ · 2 \S+ · (?:<1|\d+) ms$/);
    } finally {
      for (const p of [bestandPfad(id), sicherungsPfad(id), vektorPfad(id)]) rmSync(p, { force: true });
    }
  }, 60_000);
});

it('istDeutsch: die Sprache kommt vom Rechner und kostet keine 15 ms', () => {
  const t = performance.now();
  expect(typeof istDeutsch()).toBe('boolean');
  expect(performance.now() - t).toBeLessThan(15);
  expect(istDeutsch()).toBe(Intl.DateTimeFormat().resolvedOptions().locale.startsWith('de'));
});

it('die Statuszeile zieht weder Suche noch Server nach (Startzeit, statusline.ts)', () => {
  const gesehen = new Set<string>();
  const folge = (datei: string): void => {
    if (gesehen.has(datei)) return;
    gesehen.add(datei);
    for (const m of readFileSync(datei, 'utf8').matchAll(/^(?:import|export) (?!type )[^;]*?from '(\.[^']+)\.js'/gms)) folge(resolve(dirname(datei), `${m[1]}.ts`));
  };
  folge(join(SDK, 'src', 'statusline.ts'));
  expect([...gesehen].map((d) => d.replace(/^.*[\\/]/, '')).sort()).toEqual([
    'bestand-datei.ts', 'credentials.ts', 'git-ohne-shell.ts', 'hook-zugang.ts', 'platten-ablage.ts', 'status-cache.ts', 'statusline.ts', 'zugang.ts',
  ]);
});
