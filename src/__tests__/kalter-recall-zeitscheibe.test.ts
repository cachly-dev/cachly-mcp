/**
 * Regression: kalter smart_recall lief in die 30-s-Frist (node-1, 21.12.2026).
 *
 * Brain mit rund 84.000 Schluesseln: die ersten zwei kalten Aufrufe je
 * `mcp-http`-Container endeten mit `[aussetzer] bedeutung-abbruch (Command
 * timed out)`. Ursache (zeitscheibe.ts): die Zerlegung des Wortbestands hielt
 * die Ereignisschleife am Stueck fest, waehrend die MGETs der
 * Vektorbestaende gegen die 8-s-Uhr von ioredis liefen. Eine abgelaufene
 * MGET verwarf dann das ganze Laden.
 *
 * Geprueft wird:
 *   1. Die Zeitscheibe gibt frei, sobald sie aufgebraucht ist.
 *   2. Der Wortbestand in Scheiben ist GLEICH dem am Stueck gebauten, und
 *      zwischendurch kommt die Ereignisschleife dran.
 *   3. werteMitKopie: ein abgelehnter Block wird wiederholt und reisst die
 *      anderen nicht mit.
 *   4. Vektorbestand: ein unvollstaendiges erstes Laden behaelt das Geholte,
 *      gilt nicht als Bestand, und das naechste Laden holt nur den Rest.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { Redis } from 'ioredis';
import { Zeitscheibe } from '../zeitscheibe.js';
import { bestandAusDokumenten, bestandAusDokumentenStueckweise } from '../search.js';
import { werteMitKopie } from '../plattenkopie.js';
import { Vektorbestand, VEKTOR_PRAEFIX, packe } from '../bedeutung.js';
import { MockRedis } from './redis-mock.js';

let altKopie: string | undefined;
beforeEach(() => { altKopie = process.env.CACHLY_PLATTENKOPIE; process.env.CACHLY_PLATTENKOPIE = '0'; });
afterEach(() => {
  if (altKopie === undefined) delete process.env.CACHLY_PLATTENKOPIE; else process.env.CACHLY_PLATTENKOPIE = altKopie;
});

function dokumente(n: number): Array<{ key: string; content: string }> {
  const w = ['deploy', 'valkey', 'timeout', 'index', 'embedding', 'recall', 'kubernetes', 'proxy', 'hetzner', 'cache'];
  return Array.from({ length: n }, (_, i) => ({
    key: `cachly:lesson:best:thema-${i}`,
    content: JSON.stringify({
      topic: `thema-${i}`,
      what_worked: Array.from({ length: 40 }, (_, j) => `${w[(i + j) % w.length]}${(i * j) % 37}`).join(' '),
    }),
  }));
}

describe('Zeitscheibe', () => {
  it('ist erst nach Ablauf faellig und beginnt nach der Pause neu', async () => {
    let jetzt = 0;
    const s = new Zeitscheibe(25, () => jetzt);
    expect(s.faellig()).toBe(false);
    jetzt = 24;
    expect(s.faellig()).toBe(false);
    jetzt = 25;
    expect(s.faellig()).toBe(true);
    await s.pause();
    expect(s.pausen).toBe(1);
    expect(s.faellig()).toBe(false);
  });
});

describe('Wortbestand in Zeitscheiben', () => {
  it('liefert denselben Bestand wie der Bau am Stueck', async () => {
    const paare = dokumente(600);
    const amStueck = bestandAusDokumenten(paare)!;
    // Scheibe 0 ms: nach JEDEM Dokument eine Pause — der strengste Fall.
    const scheibe = new Zeitscheibe(0);
    const inScheiben = (await bestandAusDokumentenStueckweise(paare, scheibe))!;

    expect(scheibe.pausen).toBeGreaterThan(500);
    expect(inScheiben.avgDL).toBe(amStueck.avgDL);
    expect([...inScheiben.docFreq]).toEqual([...amStueck.docFreq]);
    expect(inScheiben.docs.map((d) => [d.key, d.tokens])).toEqual(amStueck.docs.map((d) => [d.key, d.tokens]));
  });

  it('gibt beim Bauen die Ereignisschleife frei', async () => {
    const paare = dokumente(3000);
    let zeitgeberLiefen = 0;
    const uhr = setInterval(() => { zeitgeberLiefen++; }, 1);
    try {
      await bestandAusDokumentenStueckweise(paare, new Zeitscheibe(1));
    } finally {
      clearInterval(uhr);
    }
    // Am Stueck liefe der Zeitgeber waehrend des Baus kein einziges Mal.
    expect(zeitgeberLiefen).toBeGreaterThan(0);
  });

  it('leere Eingabe bleibt null', async () => {
    expect(await bestandAusDokumentenStueckweise([])).toBeNull();
    expect(await bestandAusDokumentenStueckweise([{ key: 'k', content: '' }])).toBeNull();
  });
});

describe('werteMitKopie mit abgelehntem Block', () => {
  const schluessel = Array.from({ length: 250 }, (_, i) => `k${i}`);

  it('wiederholt einen abgelehnten Block einmal und wird vollstaendig', async () => {
    let abgelehnt = 0;
    const r = await werteMitKopie({}, 'probe', schluessel, async (block) => {
      if (block[0] === 'k100' && abgelehnt === 0) { abgelehnt++; throw new Error('Command timed out'); }
      return block.map((k) => `wert-${k}`);
    }, { ersterLauf: false });
    expect(abgelehnt).toBe(1);
    expect(r.vollstaendig).toBe(true);
    expect(r.werte.size).toBe(250);
  });

  it('ein dauerhaft abgelehnter Block reisst die anderen nicht mit', async () => {
    const r = await werteMitKopie({}, 'probe', schluessel, async (block) => {
      if (block.includes('k150')) throw new Error('Command timed out');
      return block.map((k) => `wert-${k}`);
    }, { ersterLauf: false });
    expect(r.vollstaendig).toBe(false);
    expect(r.werte.size).toBe(150);
    expect(r.werte.get('k0')).toBe('wert-k0');
    expect(r.werte.has('k150')).toBe(false);
  });
});

describe('Vektorbestand: unvollstaendiges erstes Laden', () => {
  async function fuelle(n: number): Promise<MockRedis> {
    const redis = new MockRedis();
    for (let i = 0; i < n; i++) {
      await redis.set(`${VEKTOR_PRAEFIX}t${i}`, packe(Array.from({ length: 16 }, (_, j) => ((i + j) % 7) - 3)));
    }
    return redis;
  }

  it('behaelt das Geholte, meldet sich als Fehler und holt danach nur den Rest', async () => {
    const redis = await fuelle(250);
    const echtesMget = redis.mget.bind(redis);
    let stoerung = true;
    const geholt: string[] = [];
    redis.mget = async (...keys: string[]) => {
      // Der zweite Block laeuft (auch in der Wiederholung) in die Frist.
      if (stoerung && keys.includes(`${VEKTOR_PRAEFIX}t150`)) throw new Error('Command timed out');
      geholt.push(...keys);
      return echtesMget(...keys);
    };

    const bestand = new Vektorbestand();
    await expect(bestand.aktualisiere(redis as unknown as Redis)).rejects.toThrow(/still loading/);
    // Das Geholte bleibt — vorher war der Bestand nach der Ablehnung leer.
    expect(bestand.groesse).toBeGreaterThan(0);
    expect(bestand.groesse).toBeLessThan(250);
    const schonDa = bestand.groesse;

    stoerung = false;
    geholt.length = 0;
    await bestand.aktualisiere(redis as unknown as Redis);
    expect(bestand.groesse).toBe(250);
    // Nur der Rest wurde geholt, nicht alles von vorn.
    expect(geholt.length).toBe(250 - schonDa);

    // Jetzt vollstaendig: ein Aufruf in der Frische laedt nichts nach.
    geholt.length = 0;
    await bestand.aktualisiere(redis as unknown as Redis);
    expect(geholt.length).toBe(0);
  });

  it('ein vollstaendiges Laden verhaelt sich wie bisher', async () => {
    const redis = await fuelle(120);
    const bestand = new Vektorbestand();
    await bestand.aktualisiere(redis as unknown as Redis);
    expect(bestand.groesse).toBe(120);
  });
});
