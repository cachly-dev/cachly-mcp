/**
 * Personendaten-Stufe je Instanz: die Stufe kommt von der API (Feld
 * modus in GET /instances/:id/personendaten-schutz), wird 60 s gemerkt und
 * bestimmt, was learn_from_attempts vor dem Speichern schwaerzt.
 *
 * Ohne Speicher: Stufe holen, merken, Ausfall.
 * Mit echtem Valkey (CACHLY_TEST_VALKEY_URL): learn_from_attempts Ende zu Ende.
 */

import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { Redis } from 'ioredis';
import { handleBrainTool } from '../handlers/brain.js';
import {
  holePersonendatenStufe, setzePersonendatenStufenZurueck, schwaerzePersonendatenLektion,
} from '../personendaten-stufe.js';

type Api = Parameters<typeof handleBrainTool>[3];

const IBAN = 'DE02120300000000202051'; // gueltige Pruefziffer
const IBAN_FALSCH = 'DE02120300000000202052';
const MAIL = 'erika.musterfrau@kanzlei-xy.de';

const apiMit = (antworten: Array<unknown | Error>) => {
  const f = vi.fn(async () => {
    const a = antworten.length > 1 ? antworten.shift() : antworten[0];
    if (a instanceof Error) throw a;
    return a;
  });
  return { f, api: f as unknown as Api };
};

beforeEach(() => { setzePersonendatenStufenZurueck(); vi.useRealTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('Stufe aus der API-Antwort', () => {
  it.each(['aus', 'standard', 'streng'] as const)('liest %s', async (stufe) => {
    const { api, f } = apiMit([{ modus: stufe }]);
    expect(await holePersonendatenStufe('i1', api)).toBe(stufe);
    expect(f).toHaveBeenCalledWith('/api/v1/instances/i1/personendaten-schutz');
  });

  it('merkt die Stufe 60 s je Instanz, danach fragt sie neu', async () => {
    vi.useFakeTimers();
    const { api, f } = apiMit([{ modus: 'streng' }, { modus: 'aus' }]);
    expect(await holePersonendatenStufe('i1', api)).toBe('streng');
    expect(await holePersonendatenStufe('i1', api)).toBe('streng');
    expect(f).toHaveBeenCalledTimes(1);
    expect(await holePersonendatenStufe('i2', api)).toBe('aus'); // andere Instanz: eigene Abfrage
    expect(f).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(61_000);
    expect(await holePersonendatenStufe('i1', api)).toBe('aus');
    expect(f).toHaveBeenCalledTimes(3);
  });
});

describe('Abfrage schlaegt fehl', () => {
  it('ohne bekannte Stufe: standard (sicher geschlossen)', async () => {
    const { api } = apiMit([new Error('503')]);
    expect(await holePersonendatenStufe('i1', api)).toBe('standard');
  });

  it('Antwort ohne das Feld (aeltere API): standard', async () => {
    const { api } = apiMit([{ lesson_count: 3 }]);
    expect(await holePersonendatenStufe('i1', api)).toBe('standard');
  });

  it('die zuletzt bekannte Stufe gewinnt bei spaeterem Ausfall', async () => {
    vi.useFakeTimers();
    const { api } = apiMit([{ modus: 'aus' }, new Error('503')]);
    expect(await holePersonendatenStufe('i1', api)).toBe('aus');
    vi.advanceTimersByTime(61_000);
    expect(await holePersonendatenStufe('i1', api)).toBe('aus'); // nicht standard
  });
});

describe('schwaerzePersonendatenLektion', () => {
  const felder = { instance_id: 'i1', topic: 't', what_worked: `IBAN ${IBAN} Mail ${MAIL}`, commands: [`echo ${IBAN}`], author: MAIL };

  it('standard: IBAN weg, E-Mail bleibt, Autor und Kennungen unberuehrt', async () => {
    const { api } = apiMit([{ modus: 'standard' }]);
    const r = await schwaerzePersonendatenLektion(felder, 'i1', api);
    expect(r.felder.what_worked).toBe(`IBAN [GESCHWAERZT] Mail ${MAIL}`);
    expect(r.felder.commands).toEqual(['echo [GESCHWAERZT]']);
    expect(r.felder.author).toBe(MAIL);
    expect(r.arten).toEqual(['iban']);
  });

  it('streng: auch die E-Mail', async () => {
    const { api } = apiMit([{ modus: 'streng' }]);
    const r = await schwaerzePersonendatenLektion(felder, 'i1', api);
    expect(r.felder.what_worked).toBe('IBAN [GESCHWAERZT] Mail [GESCHWAERZT]');
    expect(r.arten).toEqual(['email', 'iban']);
  });

  it('aus: unveraendert', async () => {
    const { api } = apiMit([{ modus: 'aus' }]);
    const r = await schwaerzePersonendatenLektion(felder, 'i1', api);
    expect(r.felder).toBe(felder);
    expect(r.arten).toEqual([]);
  });

  it.each(['standard', 'streng'])('Gegenprobe %s: IBAN mit falscher Pruefziffer bleibt stehen', async (stufe) => {
    setzePersonendatenStufenZurueck();
    const { api } = apiMit([{ modus: stufe }]);
    const r = await schwaerzePersonendatenLektion({ what_worked: `Konto ${IBAN_FALSCH} Tippfehler` }, 'i1', api);
    expect(r.felder.what_worked).toContain(IBAN_FALSCH);
    expect(r.arten).toEqual([]);
  });
});

const ADRESSE = process.env.CACHLY_TEST_VALKEY_URL ?? '';

/** Eigene Datenbank-Nummer: die Nummer in der URL wuerde die Option `db` ueberstimmen und in DB 0 schreiben. */
const verbinde = (db: number): Redis => {
  const u = new URL(ADRESSE);
  return new Redis({ host: u.hostname, port: Number(u.port || 6379), db, ...(u.password ? { password: decodeURIComponent(u.password) } : {}) });
};

describe.runIf(ADRESSE)('learn_from_attempts gegen echten Valkey', () => {
  const IID = 'pd-stufe-probe';
  const DB = 12; // eigene, freie Nummer (8 bis 11 belegt)
  let redis: Redis;
  const themen: string[] = [];

  const lerne = async (stufe: unknown, text: string, extra: Record<string, unknown> = {}) => {
    setzePersonendatenStufenZurueck();
    const topic = `pd:probe-${themen.length}-${Math.random().toString(36).slice(2, 8)}`;
    themen.push(topic);
    const api = (async (pfad: string) => {
      if (pfad.endsWith('/personendaten-schutz') && stufe !== 'ausfall') return { modus: stufe };
      throw new Error('503');
    }) as unknown as Api;
    const antwort = String(await handleBrainTool('learn_from_attempts',
      { instance_id: IID, topic, outcome: 'success', what_worked: text, ...extra }, async () => redis, api));
    const roh = await redis.get(`cachly:lesson:best:${topic}`);
    return { antwort, gespeichert: roh ?? '' };
  };

  beforeEach(async () => {
    if (!redis) { redis = verbinde(DB); await redis.flushdb(); }
  });
  afterAll(async () => {
    if (!redis) return;
    await redis.flushdb(); // nur die eigene Datenbank
    await redis.quit();
  });

  it('standard: der gespeicherte Text ist geschwaerzt, die Antwort nennt die Art, nie den Wert', async () => {
    const r = await lerne('standard', `Zahlung auf ${IBAN} gebucht, Rueckfragen an ${MAIL}`);
    expect(r.gespeichert).not.toContain(IBAN);
    expect(r.gespeichert).toContain('[GESCHWAERZT]');
    expect(r.gespeichert).toContain(MAIL);
    expect(r.antwort).toContain('Personal data redacted');
    expect(r.antwort).toContain('iban');
    expect(r.antwort).not.toContain(IBAN);
  });

  it('streng: auch die E-Mail ist weg', async () => {
    const r = await lerne('streng', `Zahlung auf ${IBAN}, Rueckfragen an ${MAIL}`);
    expect(r.gespeichert).not.toContain(IBAN);
    expect(r.gespeichert).not.toContain(MAIL);
  });

  it('aus: unveraendert gespeichert, kein Hinweis', async () => {
    const r = await lerne('aus', `Zahlung auf ${IBAN}, Rueckfragen an ${MAIL}`);
    expect(r.gespeichert).toContain(IBAN);
    expect(r.gespeichert).toContain(MAIL);
    expect(r.antwort).not.toContain('Personal data redacted');
  });

  it('Abfrage faellt aus und nichts ist bekannt: standard, die IBAN wird geschwaerzt', async () => {
    const r = await lerne('ausfall', `Zahlung auf ${IBAN}`);
    expect(r.gespeichert).not.toContain(IBAN);
  });

  it('session_end ruft die Stufe nur ab, wenn aus der Zusammenfassung eine Lektion entsteht', async () => {
    const pfade: string[] = [];
    const api = (async (pfad: string) => {
      pfade.push(pfad);
      if (pfad.endsWith('/personendaten-schutz')) return { modus: 'standard' };
      throw new Error('503');
    }) as unknown as Api;
    const ende = (summary: string) => handleBrainTool('session_end', { instance_id: IID, summary }, async () => redis, api);
    setzePersonendatenStufenZurueck();
    await ende('kurz');
    expect(pfade.filter((p) => p.endsWith('/personendaten-schutz'))).toEqual([]);
    const text = `We fixed the payment refund flow for ${IBAN} and deployed the new release today`;
    await ende(text);
    await ende(text + ' again');
    expect(pfade.filter((p) => p.endsWith('/personendaten-schutz')).length).toBe(1); // Merker
    const roh = (await redis.keys('cachly:lesson:best:auto:*')).map((k) => k);
    const inhalt = (await Promise.all(roh.map((k) => redis.get(k)))).join('');
    expect(inhalt).not.toContain(IBAN);
    await redis.del(...roh);
  });
});
