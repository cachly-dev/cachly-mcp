/**
 * Plattenkopie der Bestaende (11.12.2026).
 *
 * Gemessen am Haupt-Brain: smart_recall in einem frischen Prozess 33-34 s,
 * warm 0,9 s. Der Unterschied ist das Herunterladen aller Lektionen und
 * Vektoren. Die Kopie auf der Platte nimmt dem naechsten Prozess das ab.
 *
 * Die Proben hier:
 *   - die Kopie gehoert genau einem Zugang (Instanz, Benutzer, Konto-Bereich);
 *   - ein zweiter Prozess holt vom Server nur, was NEU ist;
 *   - was sich auf dem Server geaendert hat, kommt im Hintergrund nach;
 *   - im Messmodus und mit CACHLY_PLATTENKOPIE=0 gibt es keine Kopie.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { mkdtempSync, rmSync, existsSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { Redis } from 'ioredis';
import { MockRedis } from './redis-mock.js';
import { merkeVollenZugang } from '../rolle.js';
import {
  kopieKennung, kopiePfad, leseKopie, schreibeKopie, vergissSchreibzeiten, werteMitKopie, KOPIE_HOECHSTALTER_MS,
} from '../plattenkopie.js';
import { Vektorbestand, packe, VEKTOR_PRAEFIX } from '../bedeutung.js';
import { bestandHolen } from '../search.js';

let ordner = '';
const alteUmgebung: Record<string, string | undefined> = {};

beforeAll(() => {
  ordner = mkdtempSync(join(tmpdir(), 'cachly-kopie-probe-'));
  for (const k of ['TMPDIR', 'TEMP', 'TMP', 'CACHLY_RECALL_NUR_LESEN', 'CACHLY_PLATTENKOPIE']) alteUmgebung[k] = process.env[k];
  process.env.TMPDIR = ordner; process.env.TEMP = ordner; process.env.TMP = ordner;
});
afterAll(() => {
  for (const [k, v] of Object.entries(alteUmgebung)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  rmSync(ordner, { recursive: true, force: true });
});
beforeEach(() => {
  delete process.env.CACHLY_RECALL_NUR_LESEN;
  delete process.env.CACHLY_PLATTENKOPIE;
  vergissSchreibzeiten();
});

let zaehler = 0;
/** Eine Verbindung mit Zugang, wie speicher-zugang.ts sie anlegt. */
function verbindung(instanz: string, username = 'besitzer'): MockRedis {
  const r = new MockRedis();
  merkeVollenZugang(r, { instanceId: instanz, username });
  return r;
}
const neueInstanz = () => `inst-${process.pid}-${++zaehler}`;

async function bisDa(pfad: string): Promise<void> {
  for (let i = 0; i < 100 && !existsSync(pfad); i++) await new Promise((r) => setTimeout(r, 10));
}

describe('plattenkopie — Zugang, Format, Alter', () => {
  it('ohne bekannten Zugang keine Kopie', async () => {
    const r = new MockRedis();
    expect(kopieKennung(r)).toBeUndefined();
    expect(await schreibeKopie(r, 'x', { a: '1' })).toBe(false);
    expect(await leseKopie(r, 'x')).toBeNull();
  });

  it('schreibt und liest dieselben Werte; anderer Benutzer sieht sie nicht', async () => {
    const inst = neueInstanz();
    const a = verbindung(inst, 'anna');
    const b = verbindung(inst, 'bert');
    expect(kopieKennung(a)).not.toBe(kopieKennung(b));
    expect(await schreibeKopie(a, 'wort-x', new Map([['k1', 'v1'], ['k2', 'v2']]))).toBe(true);
    expect((await leseKopie(a, 'wort-x'))?.werte).toEqual({ k1: 'v1', k2: 'v2' });
    expect(await leseKopie(b, 'wort-x')).toBeNull();
    if (process.platform !== 'win32') {
      expect(statSync(kopiePfad(kopieKennung(a)!, 'wort-x')).mode & 0o777).toBe(0o600);
    }
  });

  it('zu alte Kopie und fremdes Format gelten als keine', async () => {
    const r = verbindung(neueInstanz());
    const jetzt = Date.now();
    await schreibeKopie(r, 'alt', { k: 'v' }, { jetzt: jetzt - KOPIE_HOECHSTALTER_MS - 1000, sofort: true });
    expect(await leseKopie(r, 'alt', jetzt)).toBeNull();
    writeFileSync(kopiePfad(kopieKennung(r)!, 'fremd'), JSON.stringify({ format: 99, at: jetzt, werte: { k: 'v' } }));
    expect(await leseKopie(r, 'fremd', jetzt)).toBeNull();
  });

  it('im Messmodus und mit CACHLY_PLATTENKOPIE=0 aus', async () => {
    const r = verbindung(neueInstanz());
    await schreibeKopie(r, 'm', { k: 'v' }, { sofort: true });
    process.env.CACHLY_RECALL_NUR_LESEN = '1';
    expect(await leseKopie(r, 'm')).toBeNull();
    delete process.env.CACHLY_RECALL_NUR_LESEN;
    process.env.CACHLY_PLATTENKOPIE = '0';
    expect(await leseKopie(r, 'm')).toBeNull();
    expect(await schreibeKopie(r, 'm', { k: 'v2' }, { sofort: true })).toBe(false);
  });

  it('schreibt im Abstand von weniger als 5 Minuten nur mit sofort', async () => {
    const r = verbindung(neueInstanz());
    expect(await schreibeKopie(r, 'takt', { k: '1' })).toBe(true);
    expect(await schreibeKopie(r, 'takt', { k: '2' })).toBe(false);
    expect((await leseKopie(r, 'takt'))?.werte.k).toBe('1');
    expect(await schreibeKopie(r, 'takt', { k: '3' }, { sofort: true })).toBe(true);
    expect((await leseKopie(r, 'takt'))?.werte.k).toBe('3');
  });
});

/** Zaehlt, welche Schluessel per MGET geholt werden. */
function zaehleMget(r: MockRedis): string[] {
  const geholt: string[] = [];
  const echt = r.mget.bind(r);
  r.mget = async (...keys: string[]) => { geholt.push(...keys); return echt(...keys); };
  return geholt;
}

describe('werteMitKopie', () => {
  it('wiederholt gescheiterte Anfragen einmal und schreibt nur Vollstaendiges', async () => {
    const r = verbindung(neueInstanz());
    let versuche = 0;
    const hole = async (block: string[]) => block.map((k) => {
      if (k === 'b' && versuche++ < 1) return undefined; // erst Fehler, dann Wert
      return `wert-${k}`;
    });
    const eins = await werteMitKopie(r, 'wieder', ['a', 'b'], hole, { ersterLauf: true });
    expect(eins.vollstaendig).toBe(true);
    expect([...eins.werte.entries()]).toEqual([['a', 'wert-a'], ['b', 'wert-b']]);
    await bisDa(kopiePfad(kopieKennung(r)!, 'wieder'));
    expect((await leseKopie(r, 'wieder'))?.werte).toEqual({ a: 'wert-a', b: 'wert-b' });

    vergissSchreibzeiten();
    const kaputt = async (block: string[]) => block.map((k) => (k === 'c' ? undefined : `neu-${k}`));
    const zwei = await werteMitKopie(r, 'kaputt', ['a', 'c'], kaputt, { ersterLauf: true });
    expect(zwei.vollstaendig).toBe(false);
    await new Promise((res) => setTimeout(res, 50));
    expect(await leseKopie(r, 'kaputt')).toBeNull();
  });

  it('erster Lauf nimmt die Kopie, spaetere Laeufe holen alles', async () => {
    const r = verbindung(neueInstanz());
    await schreibeKopie(r, 'lauf', { a: 'alt-a' }, { sofort: true });
    const geholt: string[] = [];
    const hole = async (block: string[]) => { geholt.push(...block); return block.map((k) => `neu-${k}`); };
    const erst = await werteMitKopie(r, 'lauf', ['a', 'b'], hole, { ersterLauf: true });
    expect(geholt).toEqual(['b']);
    expect(erst.werte.get('a')).toBe('alt-a');
    expect([...erst.ausKopie]).toEqual(['a']);
    geholt.length = 0;
    const spaeter = await werteMitKopie(r, 'lauf', ['a', 'b'], hole, { ersterLauf: false });
    expect(geholt).toEqual(['a', 'b']);
    expect(spaeter.werte.get('a')).toBe('neu-a');
  });
});

describe('Vektorbestand mit Plattenkopie', () => {
  it('zweiter Prozess holt nur neue Vektoren; das naechste Nachladen prueft den Rest', async () => {
    const inst = neueInstanz();
    const v = (i: number) => packe([i, 1, 0, 0]);
    const erster = verbindung(inst);
    for (let i = 1; i <= 5; i++) await erster.set(`${VEKTOR_PRAEFIX}t${i}`, v(i));
    const a = new Vektorbestand();
    await a.aktualisiere(erster as unknown as Redis);
    expect(a.groesse).toBe(5);
    await bisDa(kopiePfad(kopieKennung(erster)!, `vektor${VEKTOR_PRAEFIX}`));

    // Neuer Prozess: t6 kam dazu, t2 wurde anderswo neu geschrieben, t5 geloescht.
    vergissSchreibzeiten();
    const zweiter = verbindung(inst);
    for (let i = 1; i <= 4; i++) await zweiter.set(`${VEKTOR_PRAEFIX}t${i}`, v(i));
    await zweiter.set(`${VEKTOR_PRAEFIX}t2`, packe([0, 0, 1, 0]));
    await zweiter.set(`${VEKTOR_PRAEFIX}t6`, v(6));
    const geholt = zaehleMget(zweiter);
    const b = new Vektorbestand(0); // frischeMs 0: jedes aktualisiere laedt nach
    await b.aktualisiere(zweiter as unknown as Redis);
    expect(geholt).toEqual([`${VEKTOR_PRAEFIX}t6`]);
    expect(b.themen().sort()).toEqual(['t1', 't2', 't3', 't4', 't6']);
    expect(b.rohvektor('t2')![0]).toBeGreaterThan(0.9); // noch der alte Wert aus der Kopie

    // Naechstes Nachladen: alle Werte aus der Kopie werden gegen den Server geprueft.
    geholt.length = 0;
    await b.aktualisiere(zweiter as unknown as Redis, Date.now() + 1);
    await b.aktualisiere(zweiter as unknown as Redis, Date.now() + 2); // wartet auf das laufende Laden
    await new Promise((r) => setTimeout(r, 20));
    expect([...new Set(geholt)].sort()).toEqual(['t1', 't2', 't3', 't4'].map((t) => `${VEKTOR_PRAEFIX}${t}`));
    const t2 = b.rohvektor('t2')!;
    expect(t2[2]).toBeGreaterThan(0.9);
    expect(t2[0]).toBeCloseTo(0, 5);
  });

  it('ohne Zugang (Testdoppel) laedt er wie bisher alles', async () => {
    const r = new MockRedis();
    for (let i = 1; i <= 3; i++) await r.set(`${VEKTOR_PRAEFIX}u${i}`, packe([i, 0, 0, 1]));
    const geholt = zaehleMget(r);
    const b = new Vektorbestand();
    await b.aktualisiere(r as unknown as Redis);
    expect(geholt.length).toBe(3);
  });
});

describe('Wortbestand mit Plattenkopie', () => {
  const lektion = (topic: string, text: string) => JSON.stringify({ topic, outcome: 'success', what_worked: text, ts: new Date().toISOString() });

  it('zweiter Prozess liest nur neue Lektionen; nach der Frische-Minute wieder alles', async () => {
    const inst = neueInstanz();
    const muster = ['cachly:lesson:best:*'];
    const erster = verbindung(inst);
    await erster.set('cachly:lesson:best:a', lektion('a', 'Pinguine brueten im Winter'));
    await erster.set('cachly:lesson:best:b', lektion('b', 'Robben jagen Fische'));
    const voll = await bestandHolen(erster as unknown as Redis, muster);
    expect(voll?.docs.length).toBe(2);
    expect(voll?.ausKopie).toBeUndefined();
    for (let i = 0; i < 100 && !(await kopieDa(erster)); i++) await new Promise((r) => setTimeout(r, 10));

    vergissSchreibzeiten();
    const zweiter = verbindung(inst);
    await zweiter.set('cachly:lesson:best:a', lektion('a', 'Pinguine brueten im Winter'));
    await zweiter.set('cachly:lesson:best:b', lektion('b', 'Robben schlafen am Strand'));
    await zweiter.set('cachly:lesson:best:c', lektion('c', 'Wale singen'));
    const geholt: string[] = [];
    const echtePipeline = zweiter.pipeline.bind(zweiter);
    zweiter.pipeline = () => {
      const p = echtePipeline();
      const get = p.get.bind(p);
      p.get = (k: string) => { geholt.push(k); return get(k); };
      return p;
    };
    const ausKopie = await bestandHolen(zweiter as unknown as Redis, muster);
    expect(geholt).toEqual(['cachly:lesson:best:c']);
    expect(ausKopie?.ausKopie).toBe(true);
    expect(ausKopie?.docs.length).toBe(3);
    expect(JSON.stringify(ausKopie?.docs)).not.toContain('Strand');

    // Nach WORTBESTAND_FRISCHE_MS baut der naechste Aufruf im Hintergrund neu —
    // diesmal alles vom Server, also mit dem neuen Text von b.
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(Date.now() + 61_000);
      geholt.length = 0;
      process.env.CACHLY_RECALL_NUR_LESEN = '1'; // Messmodus: auf den Neubau warten
      const neu = await bestandHolen(zweiter as unknown as Redis, muster);
      expect(geholt.sort()).toEqual(['cachly:lesson:best:a', 'cachly:lesson:best:b', 'cachly:lesson:best:c']);
      expect(neu?.ausKopie).toBeUndefined();
      expect(JSON.stringify(neu?.docs)).toContain('Strand');
    } finally {
      delete process.env.CACHLY_RECALL_NUR_LESEN;
      vi.useRealTimers();
    }
  });
});

/** Liegt fuer diese Verbindung irgendeine Wort-Kopie auf der Platte? */
async function kopieDa(r: MockRedis): Promise<boolean> {
  const { readdirSync } = await import('node:fs');
  const kennung = kopieKennung(r)!;
  return readdirSync(ordner).some((f) => f.startsWith(`cachly-kopie-${kennung}-wort-`) && f.endsWith('.json'));
}
