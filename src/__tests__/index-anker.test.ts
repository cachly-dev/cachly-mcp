/**
 * Kaltstart-Haenger von smart_recall im Remote-MCP (23.12.2026).
 *
 * Gemessen vorher: der Index hing an der Verbindung (10 min Lebensdauer, eine je
 * Schluessel), und jedes Speichern irgendeines Kunden warf ihn fuer alle weg.
 * Geprueft wird vor allem, was NICHT geteilt werden darf.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import type { Redis } from 'ioredis';
import {
  ANKER_MAX, ANKER_RUHE_MS, ankerVon, ankerZahl, bindeAnker, vergissAnker, zugangsMerkmal, type ZugangsMerkmale,
} from '../index-anker.js';
import {
  bestandAusDokumenten, bestandHolen, bestandOderRohtexte, keywordSearch, keywordSearchMitBestand, meldeBestandsAenderung,
  WORTBESTAND_HOECHSTALTER_MS,
} from '../search.js';
import { suchbestandFuer, vorlaeufigerBestand } from '../kalte-wortsuche.js';
import { setzeMehrmandant } from '../remote-zugang.js';
import { MockRedis } from './redis-mock.js';
import { erzeugeLektionen, PROBEFRAGEN } from './helfer/wortsuche-korpus.js';

const MUSTER = ['cachly:lesson:best:*'];
const ZUGANG: ZugangsMerkmale = { instanzId: 'i1', host: 'h', port: 1, password: 'geheim', mitglied: false };

/** Zaehlt, wie oft Lektionen ueber DIESE Verbindung gelesen werden. */
class Verbindung extends MockRedis {
  gelesen = 0;
  kaputt = false;
  constructor(private readonly speicher?: MockRedis) { super(); }
  scanStream(o: { match: string; count?: number }) {
    this.gelesen++;
    if (this.kaputt) {
      const e = new EventEmitter();
      setImmediate(() => e.emit('error', new Error('Connection is closed.')));
      return e as ReturnType<MockRedis['scanStream']>;
    }
    return (this.speicher ?? { scanStream: (x: typeof o) => super.scanStream(x) }).scanStream(o);
  }
  pipeline() { return this.speicher ? this.speicher.pipeline() : super.pipeline(); }
  async get(k: string) { return this.speicher ? this.speicher.get(k) : super.get(k); }
  async incr(k: string) { return this.speicher ? this.speicher.incr(k) : super.incr(k); }
}
const als = (v: Verbindung): Redis => v as unknown as Redis;
const lektion = (t: string, text: string): [string, string] =>
  [`cachly:lesson:best:${t}`, JSON.stringify({ topic: t, outcome: 'success', what_worked: text })];

async function speicherMit(...l: Array<[string, string]>): Promise<MockRedis> {
  const s = new MockRedis();
  for (const [k, v] of l) await s.set(k, v);
  return s;
}
function verbinde(s: MockRedis, zugang: Partial<ZugangsMerkmale> = {}): Verbindung {
  const v = new Verbindung(s);
  bindeAnker(v, zugangsMerkmal({ ...ZUGANG, ...zugang }));
  return v;
}

beforeEach(() => { vergissAnker(); });
afterEach(() => { vergissAnker(); setzeMehrmandant(false); delete process.env.CACHLY_INDEX_TEILEN; vi.useRealTimers(); });

describe('Anker: wer teilt sich einen Index?', () => {
  it('dieselben Zugangsdaten teilen, auch ueber eine neue Verbindung', () => {
    const a = {}; const b = {};
    bindeAnker(a, zugangsMerkmal(ZUGANG));
    bindeAnker(b, zugangsMerkmal({ ...ZUGANG }));
    expect(ankerVon(a)).toBe(ankerVon(b));
  });

  it.each<[string, Partial<ZugangsMerkmale>]>([
    ['andere Instanz', { instanzId: 'i2' }],
    ['anderes Kennwort', { password: 'neu' }],
    ['anderer Benutzer', { username: 'm-1' }],
    ['Mitglied statt Besitzer', { mitglied: true }],
    ['anderer Port', { port: 2 }],
    ['anderer Rechner', { host: 'h2' }],
    ['anderer Konto-Bereich', { raeume: { konto: 'raum:x:' } }],
  ])('%s: kein gemeinsamer Index', (_n, anders) => {
    const a = {}; const b = {};
    bindeAnker(a, zugangsMerkmal(ZUGANG));
    bindeAnker(b, zugangsMerkmal({ ...ZUGANG, ...anders }));
    expect(ankerVon(a)).not.toBe(ankerVon(b));
  });

  it('ohne Kennwort, ohne Bindung oder abgeschaltet: jede Verbindung fuer sich', () => {
    expect(zugangsMerkmal({ ...ZUGANG, password: undefined })).toBeUndefined();
    const a = {};
    bindeAnker(a, undefined);
    expect(ankerVon(a)).toBe(a);
    process.env.CACHLY_INDEX_TEILEN = '0';
    bindeAnker(a, zugangsMerkmal(ZUGANG));
    expect(ankerVon(a)).toBe(a);
  });

  it('das Merkmal verraet das Kennwort nicht', () => {
    expect(zugangsMerkmal(ZUGANG)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('Ruhende und Ueberzaehlige werden losgelassen', () => {
    for (let i = 0; i < ANKER_MAX + 5; i++) {
      const v = {};
      bindeAnker(v, zugangsMerkmal({ ...ZUGANG, instanzId: `i${i}` }));
      ankerVon(v, 1000);
    }
    expect(ankerZahl()).toBe(ANKER_MAX);
    const spaet = {};
    bindeAnker(spaet, zugangsMerkmal({ ...ZUGANG, instanzId: 'spaet' }));
    ankerVon(spaet, 1000 + ANKER_RUHE_MS);
    expect(ankerZahl()).toBe(1);
  });
});

describe('Wortbestand am Anker', () => {
  it('eine neue Verbindung desselben Zugangs liest nicht neu', async () => {
    const s = await speicherMit(lektion('ci:platte', 'Die Platte war voll'));
    await keywordSearch(als(verbinde(s)), MUSTER, 'platte voll', 5);
    const zweite = verbinde(s);
    expect((await keywordSearch(als(zweite), MUSTER, 'platte voll', 5)).length).toBe(1);
    expect(zweite.gelesen).toBe(0);
  });

  it('fuenf Schluessel gleichzeitig kalt: EIN Bau', async () => {
    const s = await speicherMit(lektion('ci:platte', 'Die Platte war voll'));
    const v = Array.from({ length: 5 }, () => verbinde(s));
    await Promise.all(v.map((x) => keywordSearch(als(x), MUSTER, 'platte voll', 5)));
    expect(v.reduce((n, x) => n + x.gelesen, 0)).toBe(1);
  });

  it('MANDANTEN: gleicher Speicherort im Kopf, anderes Brain, keine fremde Lektion', async () => {
    const a = verbinde(await speicherMit(lektion('a:geheim', 'Mandant Meier zahlt nicht')));
    const b = verbinde(await speicherMit(lektion('b:eigen', 'Lohnlauf montags')), { instanzId: 'i2' });
    await keywordSearch(als(a), MUSTER, 'mandant meier', 5);
    expect(await keywordSearch(als(b), MUSTER, 'mandant meier', 5)).toEqual([]);
  });

  it('speichert ein anderer Kunde, bleibt mein Index stehen; der eigene wird erneuert', async () => {
    const sa = await speicherMit(lektion('a:eins', 'Kabel gezogen'));
    const a = verbinde(sa);
    const b = verbinde(await speicherMit(lektion('b:eins', 'Lohnlauf')), { instanzId: 'i2' });
    await keywordSearch(als(a), MUSTER, 'kabel', 5);
    await meldeBestandsAenderung(als(b));
    await keywordSearch(als(a), MUSTER, 'kabel', 5);
    expect(a.gelesen).toBe(1);

    await sa.set(...lektion('a:neu', 'fail2ban sperrt den Runner'));
    await meldeBestandsAenderung(als(a));
    const treffer = await keywordSearch(als(verbinde(sa)), MUSTER, 'fail2ban', 5);
    expect(treffer.map((t) => t.key)).toEqual(['cachly:lesson:best:a:neu']);
  });

  it('bricht die fremde Verbindung waehrend des Baus weg, baut der Wartende selbst', async () => {
    const s = await speicherMit(lektion('ci:platte', 'Die Platte war voll'));
    const kaputt = verbinde(s); kaputt.kaputt = true;
    const heil = verbinde(s);
    const erste = keywordSearch(als(kaputt), MUSTER, 'platte', 5);
    const zweite = keywordSearch(als(heil), MUSTER, 'platte', 5);
    await expect(erste).rejects.toThrow(/closed/);
    expect((await zweite).length).toBe(1);
  });

  it('Remote: nach 10 min wartet die Frage auf das Nachladen (Geloeschtes verschwindet)', async () => {
    setzeMehrmandant(true);
    vi.useFakeTimers({ toFake: ['Date'], now: 1_000_000 });
    const s = await speicherMit(lektion('ci:platte', 'Die Platte war voll'), lektion('ci:rest', 'Kabel gezogen'));
    await bestandHolen(als(verbinde(s)), MUSTER);
    await s.del('cachly:lesson:best:ci:platte');
    vi.setSystemTime(1_000_000 + WORTBESTAND_HOECHSTALTER_MS);
    expect(await keywordSearch(als(verbinde(s)), MUSTER, 'platte voll', 5)).toEqual([]);
  });
});

describe('Neubau auf dem alten Bestand', () => {
  // Feste Uhr: das Alter einer Lektion zaehlt mit, und zwei Aufrufe liegen sonst Millisekunden auseinander.
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 11, 23) }); });

  it('liefert genau dasselbe wie ein Bau von null: geaendert, neu, geloescht', () => {
    const alt = bestandAusDokumenten(erzeugeLektionen(120))!;
    const neu = erzeugeLektionen(130).slice(3).map((p, i) => (i % 9 === 0 ? { ...p, content: p.content.replace(/a/g, 'o') } : p));
    const aufAltem = bestandAusDokumenten(neu, alt)!;
    const vonNull = bestandAusDokumenten(neu)!;
    expect(aufAltem.avgDL).toBe(vonNull.avgDL);
    expect([...aufAltem.docFreq]).toEqual([...vonNull.docFreq]);
    for (const q of PROBEFRAGEN.slice(0, 20)) {
      const form = (b: typeof alt) => keywordSearchMitBestand(b, q, 25).map((m) => [m.key, m.score.toFixed(9), m.matchedWords]);
      expect(form(aufAltem)).toEqual(form(vonNull));
    }
  });

  it('auch nach dem Entwerten ueber die Verbindung (Wortfolge aus dem vorigen Index)', async () => {
    const s = await speicherMit(...erzeugeLektionen(80).map((p) => [p.key, p.content] as [string, string]));
    const v = als(verbinde(s));
    await bestandHolen(v, MUSTER);
    await s.set(...lektion('zz:neu', 'aardvark zyzzyva mittendrin deploymentkette'));
    await s.del(erzeugeLektionen(80)[5].key);
    await meldeBestandsAenderung(v);
    const inkrementell = (await bestandHolen(v, MUSTER))!;
    const vonNull = bestandAusDokumenten(inkrementell.docs.map((d) => ({ key: d.key, content: d.content })))!;
    for (const q of ['aardv', 'deploymentk', 'zyzz', ...PROBEFRAGEN.slice(0, 15)]) {
      const form = (b: typeof vonNull) => keywordSearchMitBestand(b, q, 25).map((m) => [m.key, m.score.toFixed(6), m.matchedWords]);
      expect(form(inkrementell), q).toEqual(form(vonNull));
    }
  });
});

describe('Vorlaeufige Wortsuche', () => {
  const fuellwort = 'Der Ausrolllauf brach ab, weil die Zwischenablage voll lief und niemand es bemerkte. ';
  const grosse = (n: number): Array<[string, string]> => Array.from({ length: n }, (_, i) =>
    lektion(`fall:${i}`, `${fuellwort.repeat(20)} Nummer ${i} ${i === 777 ? 'quarzfalter im Getriebe' : ''}`));

  it('grosses Brain: antwortet aus den Rohtexten, der volle Index entsteht daneben', async () => {
    const s = await speicherMit(...grosse(1000));
    const v = als(verbinde(s));
    const e = (await suchbestandFuer(v, MUSTER, 'quarzfalter getriebe'))!;
    expect(e.imBau).toBeDefined();
    expect(e.bestand.docs.length).toBeLessThan(400);
    expect(keywordSearchMitBestand(e.bestand, 'quarzfalter getriebe', 3)[0].key).toBe('cachly:lesson:best:fall:777');
    await e.imBau;
    const danach = (await suchbestandFuer(v, MUSTER, 'quarzfalter getriebe'))!;
    expect(danach.imBau).toBeUndefined();
    expect(danach.bestand.docs.length).toBe(1000);
  });

  it('kleines Brain: gleich der volle Index; leeres: null, nur einmal gelesen', async () => {
    const klein = (await suchbestandFuer(als(verbinde(await speicherMit(...grosse(5)))), MUSTER, 'quarzfalter'))!;
    expect(klein.imBau).toBeUndefined();
    expect(klein.bestand.docs.length).toBe(5);
    const leer = verbinde(new MockRedis(), { instanzId: 'leer' });
    expect(await suchbestandFuer(als(leer), MUSTER, 'quarzfalter')).toBeNull();
    expect(leer.gelesen).toBe(1);
  });

  it('schaetzt die Haeufigkeit im ganzen Brain, nicht in der Auswahl', () => {
    const paare = grosse(1000).map(([key, content]) => ({ key, content }));
    const b = vorlaeufigerBestand(paare, 'quarzfalter ausrolllauf')!;
    expect(b.schaetzung!.n).toBe(1000);
    expect(b.schaetzung!.df('ausrolllauf')).toBe(1000);
    expect(b.schaetzung!.df('quarzfalter')).toBe(1);
  });

  it('scheitert das Lesen, scheitert der Aufruf (kein stilles "leer")', async () => {
    const v = verbinde(new MockRedis()); v.kaputt = true;
    await expect(bestandOderRohtexte(als(v), MUSTER)).rejects.toThrow(/closed/);
  });
});
