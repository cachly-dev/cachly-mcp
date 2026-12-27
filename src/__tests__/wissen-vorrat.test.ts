/**
 * Der Vorrat an Firmenwissen auf der Platte (wissenssuche.ts, 27.12.2026).
 *
 * Anlass: Unter Last lief die Suche im Prompt-Hook in ihre 4 s. In jedem Prompt stand dann "Company
 * knowledge could not be loaded in time". Hier steht, was der Vorrat zusagt:
 *   - Der Prompt wartet nicht: unter 20 ms, auch wenn der Server haengt.
 *   - Mandanten bleiben getrennt, auf der Platte steht nie Klartext.
 *   - Was auf dem Server weg ist, ist auch lokal weg: geloescht, zurueckgezogen, kein Zugriff.
 *   - Die Suche nach Bedeutung gilt, sobald sie da ist. Der Vorrat ersetzt nur das Warten.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  WISSEN_ABRUF_MS, WISSEN_FEHLER_HINWEIS, WISSEN_FRISCH_MS, WISSEN_GNADE_MS, WISSEN_HOECHSTALTER_MS,
  holeWissensVorrat, leseWissensVorrat, platzAusVorrat, raeumeWissensVorraete, schreibeWissensVorrat, setzeWissenZustandZurueck, sucheImVorrat,
  wissenFuerPrompt, wissenMitVorrat, wissensVorratPfad, wissensVorratVeraltet, type WissensVorrat, type WissensZugang,
} from '../wissenssuche.js';
import { runEinblendung } from '../ambient-cli.js';
import { bestandPfad } from '../einblendung.js';

const Z: WissensZugang = { apiUrl: 'http://api.invalid', jwt: 'cky_mandant_a', instanceId: `wissen-vorrat-${process.pid}` };
const FRAGE = 'Wie hoch ist die Erstattung fuer Hotelkosten auf Dienstreise?';

/** Ein Eintrag, wie ihn POST /knowledge/search liefert. */
const roh = (id: string, titel: string, text: string, extra: object = {}) => ({
  id, level: 'org', title: titel, text, score: 0.7, fits: true, source: { path: 'handbuch/reisen.md', heading: titel, link: '' }, ...extra,
});
const HOTEL = roh('w1', 'Hotelkosten Dienstreise', 'Hotelkosten auf Dienstreise werden bis 140 Euro je Nacht erstattet.');
const URLAUB = roh('w2', 'Urlaubsantrag', 'Urlaub wird zwei Wochen vorher im Personalsystem beantragt.');
const vorratAntwort = (hits: object[]) => ({ pool: hits.length, complete: true, hits });

type Anfrage = { url: string; auth: string; body: { purpose?: string; query?: string } };
/** Eine Gegenstelle. `antwort` bekommt den Zweck der Suche und liefert Status und Koerper, oder haengt. */
function netz(antwort: (zweck: string) => { status?: number; json?: unknown } | 'haengt') {
  const anfragen: Anfrage[] = [];
  const fetchFn = (async (url: string | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as Anfrage['body'];
    anfragen.push({ url: String(url), auth: String((init?.headers as Record<string, string>)?.Authorization ?? ''), body });
    const a = antwort(body.purpose ?? '');
    if (a === 'haengt') return new Promise<Response>((_, nein) => { init?.signal?.addEventListener('abort', () => nein(new Error('abgebrochen'))); });
    return new Response(JSON.stringify(a.json ?? {}), { status: a.status ?? 200 });
  }) as typeof fetch;
  return { fetchFn, anfragen };
}
const legeAb = (eintraege: object[], alterMs = 0, z = Z) => {
  const pool = eintraege.length;
  const e = eintraege.map((h) => {
    const r = h as ReturnType<typeof roh>;
    return { id: r.id, ebene: 'firma' as const, titel: r.title, text: r.text, naehe: r.score, fits: r.fits };
  });
  schreibeWissensVorrat(z, { at: Date.now() - alterMs, pool, eintraege: e });
};

let ordner = '';
const alterOrdner = process.env.CACHLY_REGELN_ORDNER;
beforeEach(() => {
  ordner = mkdtempSync(join(tmpdir(), 'wissen-vorrat-'));
  process.env.CACHLY_REGELN_ORDNER = ordner;
  setzeWissenZustandZurueck();
});
afterEach(() => {
  rmSync(ordner, { recursive: true, force: true });
  if (alterOrdner === undefined) delete process.env.CACHLY_REGELN_ORDNER;
  else process.env.CACHLY_REGELN_ORDNER = alterOrdner;
});

describe('Der Prompt wartet nicht', () => {
  it('haengt der Server, kommt der Platz trotzdem in unter 20 ms aus dem Vorrat', async () => {
    // 300 Eintraege: ein Topf, wie ihn eine Firma mit einem ganzen Handbuch hat (Deckel der API: 500).
    legeAb([HOTEL, ...Array.from({ length: 299 }, (_, i) => roh(`x${i}`, `Eintrag ${i}`, `Regel ${i} zum Ablauf ${i}. `.repeat(12)))]);
    const { fetchFn, anfragen } = netz(() => 'haengt');
    const zeiten: number[] = [];
    for (let i = 0; i < 15; i++) {
      const start = performance.now();
      const p = await wissenFuerPrompt(FRAGE, Z, { fetchFn, fristMs: 50 }).platz();
      zeiten.push(performance.now() - start);
      expect(p.stand).toBe('an');
      expect(p.text).toContain('140 Euro');
    }
    // Der Median: ein einzelner Aussetzer der Maschine ist keine Aussage ueber den Weg.
    const median = zeiten.sort((a, b) => a - b)[7]!;
    expect(median, `Median ${median.toFixed(1)} ms, bisher bis zu ${WISSEN_ABRUF_MS} ms`).toBeLessThan(20);
    expect(anfragen).toHaveLength(15); // gefragt wird trotzdem jedes Mal: die Suche gilt, wenn sie rechtzeitig da ist
  });

  it('der ganze Prompt-Hook: kein "could not be loaded in time", sondern das Wissen', async () => {
    legeAb([HOTEL, URLAUB]);
    const { fetchFn } = netz(() => 'haengt');
    const start = Date.now();
    const aus = await runEinblendung(JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt: FRAGE, session_id: 's' }), {
      cfg: Z, protokoll: false,
      fetchFn: (async (url: string | URL, init?: RequestInit) => (String(url).endsWith('/knowledge/search')
        ? fetchFn(url, init) : new Response(JSON.stringify({ lessons: [] })))) as typeof fetch,
    });
    rmSync(bestandPfad(Z.instanceId), { force: true });
    const kontext = JSON.parse(aus).hookSpecificOutput.additionalContext as string;
    expect(kontext).toContain('140 Euro');
    expect(kontext).not.toContain(WISSEN_FEHLER_HINWEIS);
    expect(Date.now() - start).toBeLessThan(1_000);
  });

  it('antwortet der Server auf gar nichts, behauptet der Hook nicht, das Firmenwissen fehle', async () => {
    const aus = (mitBestand: boolean) => runEinblendung(JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt: FRAGE, session_id: 's' }), {
      cfg: Z, protokoll: false, bis: Date.now() + 600,
      fetchFn: ((url: string | URL, init?: RequestInit) => (mitBestand && String(url).endsWith('/export')
        ? Promise.resolve(new Response(JSON.stringify({ lessons: [] }))) : netz(() => 'haengt').fetchFn(url, init))) as typeof fetch,
    });
    expect(await aus(false)).toBe('');
    // Kommt der Bestand an und nur die Wissenssuche nicht, steht die Zeile da wie bisher.
    expect(await aus(true)).toContain(WISSEN_FEHLER_HINWEIS);
    rmSync(bestandPfad(Z.instanceId), { force: true });
  });

  it('ein alter Vorrat gilt sofort weiter, sagt sein Alter und verlangt den Nebenlauf', async () => {
    legeAb([HOTEL], 3 * 3600_000);
    const w = wissenFuerPrompt(FRAGE, Z, { fetchFn: netz(() => 'haengt').fetchFn, fristMs: 50 });
    expect((await w.platz()).text).toContain('local copy, confirmed 3 h ago');
    expect(w.veraltet()).toBe(true);
  });

  it('ein frischer Vorrat: kein Alter, kein Nebenlauf', async () => {
    legeAb([HOTEL]);
    const w = wissenFuerPrompt(FRAGE, Z, { fetchFn: netz(() => 'haengt').fetchFn, fristMs: 50 });
    expect((await w.platz()).text).not.toContain('local copy');
    expect(w.veraltet()).toBe(false);
  });

  it('ohne Vorrat bleibt es beim alten Weg: warten, dann die Hinweiszeile und der Nebenlauf', async () => {
    const w = wissenFuerPrompt(FRAGE, Z, { fetchFn: netz(() => 'haengt').fetchFn, fristMs: 40 });
    expect((await w.platz()).stand).toBe('fehler');
    expect(w.veraltet()).toBe(true);
  });
});

describe('Die Suche nach Bedeutung gilt, sobald sie da ist', () => {
  it('schnelle Antwort: der Treffer der Suche, nicht der des Vorrats', async () => {
    legeAb([HOTEL]);
    const { fetchFn } = netz(() => ({ json: { pool: 1, hits: [roh('w9', 'Reisekosten', 'Uebernachtung: 140 Euro, seit Mai 160 Euro.')] } }));
    const w = wissenFuerPrompt(FRAGE, Z, { fetchFn });
    await new Promise((r) => setTimeout(r, 20)); // die Lektionen laufen daneben
    expect((await w.platz()).text).toContain('160 Euro');
  });

  it('kein gemeinsames Wort: der Vorrat raet nicht, die Suche bekommt bis WISSEN_GNADE_MS Zeit', async () => {
    legeAb([HOTEL]);
    const frage = 'Was darf mich eine Uebernachtung kosten?';
    expect(sucheImVorrat(frage, leseWissensVorrat(Z)!)).toEqual([]);
    const fetchFn = (async () => {
      await new Promise((r) => setTimeout(r, 120));
      return new Response(JSON.stringify({ pool: 1, hits: [HOTEL] }));
    }) as unknown as typeof fetch;
    expect((await wissenFuerPrompt(frage, Z, { fetchFn }).platz()).text).toContain('140 Euro');
  });

  it('... und hoechstens so lange: dann bleibt es still, ohne Fehlerzeile', async () => {
    legeAb([HOTEL]);
    const start = Date.now();
    const p = await wissenFuerPrompt('Was darf mich eine Uebernachtung kosten?', Z, { fetchFn: netz(() => 'haengt').fetchFn }).platz();
    const ms = Date.now() - start;
    expect(p.stand).toBe('leer');
    expect(ms).toBeGreaterThanOrEqual(WISSEN_GNADE_MS - 50);
    expect(ms).toBeLessThan(WISSEN_ABRUF_MS - 1000);
  });

  it('ein einzelnes gemeinsames Wort reicht dem Vorrat nicht', () => {
    legeAb([HOTEL, URLAUB]);
    expect(sucheImVorrat('Welche Dienstreise steht im Kalender?', leseWissensVorrat(Z)!)).toEqual([]);
  });

  it('nennt die Suche eine andere Zahl von Eintraegen, wird der Vorrat neu geholt', async () => {
    legeAb([HOTEL, URLAUB]);
    const w = wissenFuerPrompt(FRAGE, Z, { fetchFn: netz(() => ({ json: { pool: 1, hits: [HOTEL] } })).fetchFn });
    await new Promise((r) => setTimeout(r, 20));
    await w.platz();
    expect(w.veraltet()).toBe(true);
    // Auch der naechste Prompt sieht das: der Stand auf der Platte ist gealtert.
    expect(wissensVorratVeraltet(Z)).toBe(true);
  });
});

describe('Mandanten und Klartext', () => {
  it('ein anderer Schluessel, ein anderes Brain und eine andere Adresse sehen nichts', () => {
    legeAb([HOTEL]);
    for (const fremd of [{ jwt: 'cky_mandant_b' }, { instanceId: 'anderes-brain' }, { apiUrl: 'https://selbst.example' }]) {
      const z = { ...Z, ...fremd };
      expect(wissensVorratPfad(z)).not.toBe(wissensVorratPfad(Z));
      expect(leseWissensVorrat(z)).toBeNull();
    }
    expect(leseWissensVorrat(Z)!.eintraege[0]!.titel).toBe('Hotelkosten Dienstreise'); // unberuehrt
  });

  it('auch mit der Datei des anderen in der Hand: ohne dessen Schluessel nicht lesbar', async () => {
    legeAb([HOTEL]);
    const fremd = { ...Z, jwt: 'cky_mandant_b' };
    const { copyFileSync } = await import('node:fs');
    copyFileSync(wissensVorratPfad(Z), wissensVorratPfad(fremd));
    expect(leseWissensVorrat(fremd)).toBeNull();
    expect(existsSync(wissensVorratPfad(fremd))).toBe(false); // Unlesbares bleibt nicht liegen
  });

  it('auf der Platte steht kein Klartext, kein Schluessel und keine Kennung, auch nicht im Namen', async () => {
    const { fetchFn } = netz(() => ({ json: vorratAntwort([HOTEL, { ...URLAUB, search_questions: 'wie beantrage ich freie tage' }]) }));
    await holeWissensVorrat(Z, { fetchFn });
    const dateien = readdirSync(ordner);
    expect(dateien).toHaveLength(1);
    const inhalt = readFileSync(join(ordner, dateien[0]!), 'latin1');
    const bytes = Buffer.from((JSON.parse(inhalt) as { d: string }).d, 'base64').toString('latin1');
    for (const geheim of ['Hotelkosten', '140 Euro', 'Urlaub', 'handbuch', 'freie tage', '"pool"', Z.jwt, Z.instanceId, 'api.invalid']) {
      for (const wo of [inhalt, bytes, dateien[0]!]) expect(wo, geheim).not.toContain(geheim);
    }
    if (process.platform !== 'win32') expect(statSync(join(ordner, dateien[0]!)).mode & 0o077).toBe(0);
    expect(leseWissensVorrat(Z)!.eintraege).toHaveLength(2);
  });

  it('eine veraenderte Datei gilt nicht (AES-GCM) und ist danach weg', async () => {
    legeAb([HOTEL]);
    const pfad = wissensVorratPfad(Z);
    const { writeFileSync } = await import('node:fs');
    const d = Buffer.from((JSON.parse(readFileSync(pfad, 'utf8')) as { d: string }).d, 'base64');
    d[d.length - 3] = d[d.length - 3]! ^ 1;
    writeFileSync(pfad, JSON.stringify({ d: d.toString('base64') }));
    expect(leseWissensVorrat(Z)).toBeNull();
    expect(existsSync(pfad)).toBe(false);
  });
});

describe('CACHLY_WISSEN_VORRAT=0', () => {
  afterEach(() => { delete process.env.CACHLY_WISSEN_VORRAT; });

  it('nichts kommt auf die Platte, Vorhandenes verschwindet, und der Prompt sucht wie frueher', async () => {
    legeAb([HOTEL]);
    process.env.CACHLY_WISSEN_VORRAT = '0';
    const { fetchFn, anfragen } = netz(() => ({ json: { pool: 1, hits: [HOTEL] } }));
    const w = wissenFuerPrompt(FRAGE, Z, { fetchFn });
    expect((await w.platz()).text).toContain('140 Euro');
    expect(w.veraltet(), 'kein Nebenlauf').toBe(false);
    await holeWissensVorrat(Z, { fetchFn });
    expect(anfragen.map((a) => a.body.purpose)).toEqual(['prompt']);
    expect(readdirSync(ordner)).toEqual([]);
  });
});

describe('Loeschen: was auf dem Server weg ist, ist auch hier weg', () => {
  it('ein zurueckgezogener Eintrag verschwindet mit dem naechsten Abruf', async () => {
    legeAb([HOTEL, URLAUB], WISSEN_FRISCH_MS + 1000);
    await holeWissensVorrat(Z, { fetchFn: netz(() => ({ json: vorratAntwort([URLAUB]) })).fetchFn });
    expect(leseWissensVorrat(Z)!.eintraege.map((e) => e.id)).toEqual(['w2']);
  });

  it.each([
    ['das Wissen ist leer (pool 0)', { json: { pool: 0, hits: [] } }],
    ['der Schluessel ist ungueltig (401)', { status: 401 }],
    ['kein Mitglied mehr (403)', { status: 403 }],
    ['das Brain ist geloescht (404)', { status: 404 }],
  ])('%s: der Abruf im Hintergrund leert den Vorrat', async (_, antwort) => {
    legeAb([HOTEL], WISSEN_FRISCH_MS + 1000);
    await holeWissensVorrat(Z, { fetchFn: netz(() => antwort).fetchFn });
    expect(leseWissensVorrat(Z)).toMatchObject({ pool: 0, eintraege: [] });
    expect(readdirSync(ordner).filter((n) => n.startsWith('cachly-ambient-wissen-'))).toHaveLength(1); // kein Rest daneben
  });

  it.each([
    ['pool 0', { json: { pool: 0, hits: [] } }], ['401', { status: 401 }], ['403', { status: 403 }], ['404', { status: 404 }],
  ])('%s auf die Suche eines Prompts: nichts gezeigt, keine Fehlerzeile, Vorrat leer', async (_, antwort) => {
    legeAb([HOTEL]);
    const w = wissenFuerPrompt(FRAGE, Z, { fetchFn: netz(() => antwort).fetchFn });
    await new Promise((r) => setTimeout(r, 20));
    expect((await w.platz()).stand).toBe('leer');
    expect(leseWissensVorrat(Z)).toMatchObject({ pool: 0, eintraege: [] });
  });

  it('... und gilt der Schluessel wieder, holt schon der naechste Prompt den Vorrat neu', async () => {
    legeAb([HOTEL]);
    const prompt = async (antwort: { status?: number; json?: unknown }) => {
      const w = wissenFuerPrompt(FRAGE, Z, { fetchFn: netz(() => antwort).fetchFn });
      await new Promise((r) => setTimeout(r, 20));
      return { stand: (await w.platz()).stand, veraltet: w.veraltet() };
    };
    expect(await prompt({ status: 401 })).toEqual({ stand: 'leer', veraltet: false });
    // Sonst gaelte der leere Vorrat zehn Minuten als frisch, und unter Last fehlte das Wissen ohne ein Wort.
    expect(await prompt({ json: { pool: 1, hits: [HOTEL] } })).toEqual({ stand: 'an', veraltet: true });
    await holeWissensVorrat(Z, { fetchFn: netz(() => ({ json: vorratAntwort([HOTEL]) })).fetchFn });
    expect(leseWissensVorrat(Z)!.eintraege.map((e) => e.id)).toEqual(['w1']);
  });

  it('ohne Server gilt ein Vorrat hoechstens 24 Stunden, danach ist er geloescht', () => {
    legeAb([HOTEL], WISSEN_HOECHSTALTER_MS - 60_000);
    expect(leseWissensVorrat(Z)).not.toBeNull();
    legeAb([HOTEL], WISSEN_HOECHSTALTER_MS + 60_000);
    expect(leseWissensVorrat(Z)).toBeNull();
    expect(existsSync(wissensVorratPfad(Z))).toBe(false);
  });

  it('Reste eines alten Schluessels raeumt der Nebenlauf weg', () => {
    const alt = { ...Z, jwt: 'cky_alter_schluessel' };
    legeAb([HOTEL], 0, alt);
    const vorZweiTagen = new Date(Date.now() - 2 * WISSEN_HOECHSTALTER_MS);
    utimesSync(wissensVorratPfad(alt), vorZweiTagen, vorZweiTagen);
    legeAb([HOTEL]);
    raeumeWissensVorraete();
    expect(existsSync(wissensVorratPfad(alt))).toBe(false);
    expect(existsSync(wissensVorratPfad(Z))).toBe(true);
  });
});

describe('Der Abruf im Hintergrund', () => {
  it('fragt mit zweck "cache" und nur, wenn der Vorrat fehlt oder zu alt ist', async () => {
    const { fetchFn, anfragen } = netz(() => ({ json: vorratAntwort([HOTEL]) }));
    await holeWissensVorrat(Z, { fetchFn });
    await holeWissensVorrat(Z, { fetchFn });
    expect(anfragen).toHaveLength(1);
    expect(anfragen[0]).toMatchObject({ url: `${Z.apiUrl}/api/v1/instances/${Z.instanceId}/knowledge/search`, auth: `Bearer ${Z.jwt}`, body: { purpose: 'cache' } });
  });

  it('Netzfehler und 5xx: der alte Vorrat bleibt', async () => {
    for (const antwort of ['haengt', { status: 503 }, { status: 429 }] as const) {
      legeAb([HOTEL], WISSEN_FRISCH_MS + 1000);
      await holeWissensVorrat(Z, { fetchFn: netz(() => antwort).fetchFn, fristMs: 30 });
      expect(leseWissensVorrat(Z)!.eintraege).toHaveLength(1);
    }
  });

  it.each([
    ['422 "unknown purpose"', { status: 422, json: { error: 'unknown purpose "cache"' } }],
    ['Treffer ohne `complete`', { json: { pool: 5, hits: [URLAUB] } }],
  ])('aeltere API (%s): kein Vorrat, der Prompt sucht wie bisher, und 10 Minuten lang fragt niemand neu', async (_, antwort) => {
    const alt = netz(() => antwort);
    await holeWissensVorrat(Z, { fetchFn: alt.fetchFn });
    expect(leseWissensVorrat(Z)).toMatchObject({ pool: -1, eintraege: [] });
    await holeWissensVorrat(Z, { fetchFn: alt.fetchFn });
    expect(alt.anfragen).toHaveLength(1);
    const w = wissenFuerPrompt(FRAGE, Z, { fetchFn: netz((zweck) => (zweck === 'prompt' ? { json: { pool: 5, hits: [HOTEL] } } : antwort)).fetchFn });
    expect((await w.platz()).text).toContain('140 Euro');
    expect(w.veraltet()).toBe(false);
  });

  it('hat das Brain kein Wissen (pool 0), ist 10 Minuten Ruhe: kein Nebenlauf je Prompt', async () => {
    await holeWissensVorrat(Z, { fetchFn: netz(() => ({ json: { pool: 0, hits: [] } })).fetchFn });
    expect(wissensVorratVeraltet(Z)).toBe(false);
  });

  // Der haeufigste Fall: die meisten Brains haben gar kein Firmenwissen. Nach der Ruhe fragte der
  // naechste Prompt wieder, und unter Last stand dort "Company knowledge could not be loaded in time".
  it('... und danach wartet auch dann kein Prompt, wenn der Server haengt; die Meldung bleibt weg', async () => {
    await holeWissensVorrat(Z, { fetchFn: netz(() => ({ json: { pool: 0, hits: [] } })).fetchFn });
    rmSync(join(ordner, readdirSync(ordner).find((n) => n.startsWith('cachly-wissen-ruhe-'))!)); // die 10 Minuten sind um
    setzeWissenZustandZurueck();
    const start = performance.now();
    const w = wissenFuerPrompt(FRAGE, Z, { fetchFn: netz(() => 'haengt').fetchFn, fristMs: 60 });
    expect((await w.platz()).stand).toBe('leer');
    expect(performance.now() - start).toBeLessThan(50);
  });
});

describe('Der Vorrat als Rueckfall der Werkzeuge', () => {
  const kaputt = async () => { throw new Error('Zeitlimit'); };

  it('smart_recall und session_start bekommen ihn, wenn ihre Suche ausfaellt, mit Alter in der Ueberschrift', async () => {
    legeAb([HOTEL], 12 * 60_000);
    const { treffer, herkunft } = await wissenMitVorrat(FRAGE, Z.instanceId, kaputt, 'recall', Z);
    expect(treffer.map((t) => t.titel)).toEqual(['Hotelkosten Dienstreise']);
    expect(herkunft).toBe(' (local copy, confirmed 12 min ago)');
  });

  it('nie im HTTP-Modus (kein Zugang uebergeben), nie nach einem 401', async () => {
    legeAb([HOTEL]);
    expect((await wissenMitVorrat(FRAGE, Z.instanceId, kaputt, 'recall', null)).treffer).toEqual([]);
    const abgelehnt = async () => { throw new Error('HTTP 401'); };
    expect((await wissenMitVorrat(FRAGE, Z.instanceId, abgelehnt, 'recall', Z)).treffer).toEqual([]);
    expect(leseWissensVorrat(Z)).toMatchObject({ pool: 0, eintraege: [] });
  });
});

it('nur passende Eintraege, hoechstens drei: seltene Frageworte zaehlen mehr, Alltagsworte nichts', () => {
  const v: WissensVorrat = {
    at: Date.now(), pool: 40,
    eintraege: Array.from({ length: 40 }, (_, i) => ({
      id: `e${i}`, ebene: 'firma' as const, titel: `Prozess ${i}`, naehe: 0, fits: true,
      text: `Der Vertrag und die Rechnung ${i} gehen an die Buchhaltung.${i === 7 ? ' Skonto bei Rechnung innerhalb von zehn Tagen.' : ''}`,
    })),
  };
  // "Rechnung" und "Buchhaltung" stehen in jedem Eintrag und belegen nichts.
  expect(sucheImVorrat('Wer in der Buchhaltung bekommt die Rechnung?', v)).toEqual([]);
  expect(sucheImVorrat('Gibt es Skonto innerhalb weniger Tage auf die Rechnung?', v).map((t) => t.id)).toEqual(['e7']);
  expect(platzAusVorrat('danke', v).stand).toBe('leer');
});
