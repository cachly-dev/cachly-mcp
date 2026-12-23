/**
 * Regression: Heap-Absturz des Remote-MCP bei smart_recall (21.12.2026).
 *
 * `cachly-mcp-http-1` fiel mehrfach mit "JavaScript heap out of memory"
 * (384 MB) um, sobald smart_recall gegen das Haupt-Brain lief (69.466
 * Schluessel, 3.022 Lektionen, je Lektion bis zu ~13 Vektoren). Gemessen:
 * 8,1 KB Heap je 1024er-Vektor, weil jeder als `number[]` plus Rohtext lag.
 *
 * Geprueft wird hier:
 *   1. Die kompakten Vektoren rechnen BITGLEICH zu vorher (keine Rangfolge kippt).
 *   2. Der Heap je Vektor ist klar begrenzt (Zahl aus der Messung oben).
 *   3. Wiederholtes Nachladen laesst den Heap nicht wachsen.
 *   4. Die harten Decken (Vektoren, Eingaenge je Lektion, Wortbestand) greifen.
 *   5. Speicherwache: bei knappem Heap sucht smart_recall nur mit Woertern,
 *      laedt KEINEN Bedeutungsbestand und antwortet trotzdem.
 *   6. Viele parallele und wiederholte smart_recall-Aufrufe: kein Absturz,
 *      Heap-Wachstum begrenzt.
 *   7. Die harte Frist antwortet klar, statt zu haengen.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

/** Schaltbare Speicherwache: der Rest des Moduls bleibt echt. */
const lage = vi.hoisted(() => ({ knapp: false }));
vi.mock('../speicher-wache.js', async (original) => {
  const echt = await original<typeof import('../speicher-wache.js')>();
  return { ...echt, speicherKnapp: () => lage.knapp };
});

/** Deterministische Einbettung: ein Begriffsfeld, eine Richtung. */
vi.mock('../embeddings.js', async (original) => {
  const echt = await original<typeof import('../embeddings.js')>();
  return {
    ...echt,
    hasEmbedProvider: () => true,
    EMBED_PROVIDER: 'cachly',
    computeEmbedding: vi.fn(async (t: string) => {
      const v = new Array(64).fill(0);
      v[t.toLowerCase().includes('zebra') ? 0 : 1] = 1;
      return v;
    }),
  };
});

import {
  packe, entpacke, entpackeKompakt, kosinus, kosinusKompakt, auspacken, rohtextVon,
  Vektorbestand, VEKTOR_PRAEFIX, NAME_VEKTOR_PRAEFIX, ZWEIT_VEKTOR_PRAEFIX,
} from '../bedeutung.js';
import { Eingangsbestand, EINGANG_KAPPE_JE_LEKTION, EINGANG_PRAEFIX } from '../eingaenge.js';
import { begrenzeWortbestand } from '../search.js';
import { mitFrist, fristText, speicherSchwelle, recallFrist } from '../speicher-wache.js';
import * as wache from '../speicher-wache.js';
import { kopieAn } from '../plattenkopie.js';
import { handleBrainTool, bestaendeFuer } from '../handlers/brain.js';
import type { Redis } from 'ioredis';
import { MockRedis } from './redis-mock.js';
import { istMehrmandant, setzeMehrmandant } from '../remote-zugang.js';

setFlagsFromString('--expose-gc');
const gc = runInNewContext('gc') as () => void;
const heap = (): number => { gc(); gc(); return process.memoryUsage().heapUsed; };

/** Zufallsvektor, reproduzierbar. */
function vektor(dim: number, saat: number): number[] {
  let x = saat * 2654435761 % 4294967296;
  return Array.from({ length: dim }, () => { x = (x * 1664525 + 1013904223) % 4294967296; return x / 2147483648 - 1; });
}

/** Rohwert im alten Format (reine float32-Folge). */
function packeAlt(v: number[]): string {
  return Buffer.from(new Float32Array(v).buffer).toString('base64');
}

class VektorAttrappe {
  store = new Map<string, string>();
  async scan(_c: string, _m: string, muster: string) {
    const p = muster.replace('*', '');
    return ['0', [...this.store.keys()].filter((k) => k.startsWith(p))] as [string, string[]];
  }
  async mget(...k: string[]) { return k.map((x) => this.store.get(x) ?? null); }
}

const ENV_SCHLUESSEL = ['CACHLY_VEKTOR_MAX', 'CACHLY_WORTBESTAND_MAX', 'MCP_HTTP_PORT', 'CACHLY_PLATTENKOPIE'] as const;
const gemerkt: Record<string, string | undefined> = {};
beforeEach(() => { for (const k of ENV_SCHLUESSEL) gemerkt[k] = process.env[k]; lage.knapp = false; });
afterEach(() => { for (const k of ENV_SCHLUESSEL) { if (gemerkt[k] === undefined) delete process.env[k]; else process.env[k] = gemerkt[k]; } });

describe('kompakte Vektoren — bitgleich zu number[]', () => {
  it('neues Format (int8 + Skala): Naehe, Auspacken und Rohtext identisch', () => {
    for (let s = 1; s <= 25; s++) {
      const roh = packe(vektor(1024, s));
      const frage = vektor(1024, s + 1000);
      const k = entpackeKompakt(roh)!;
      expect(k.q).toBeInstanceOf(Int8Array);
      expect(kosinusKompakt(frage, k)).toBe(kosinus(frage, entpacke(roh)!));
      expect(auspacken(k)).toEqual(entpacke(roh));
      expect(rohtextVon(k)).toBe(roh);
    }
  });

  it('altes Format (float32): ebenso identisch', () => {
    const roh = packeAlt(vektor(256, 7));
    const frage = vektor(256, 8);
    const k = entpackeKompakt(roh)!;
    expect(k.q).toBeInstanceOf(Float32Array);
    expect(kosinusKompakt(frage, k)).toBe(kosinus(frage, entpacke(roh)!));
    expect(auspacken(k)).toEqual(entpacke(roh));
    expect(rohtextVon(k)).toBe(roh);
  });

  it('falsche Laenge und Muell: wie vorher (-1 bzw. null)', () => {
    const k = entpackeKompakt(packe([1, 0, 0]))!;
    expect(kosinusKompakt([1, 0], k)).toBe(-1);
    expect(entpackeKompakt('')).toBeNull();
    expect(entpackeKompakt(Buffer.from([1, 2, 3]).toString('base64'))).toBeNull();
  });
});

describe('Heap je Vektor klar begrenzt (Vorfall: 8,1 KB je 1024er-Vektor)', () => {
  it('3.022 Lektionen x 1024 Zahlen: weniger als 2 KB Heap je Vektor', async () => {
    const r = new VektorAttrappe();
    const N = 3022;
    for (let i = 0; i < N; i++) r.store.set(`${VEKTOR_PRAEFIX}thema-${i}`, packe(vektor(1024, i)));
    const vor = heap();
    const b = new Vektorbestand();
    await b.aktualisiere(r as unknown as Redis);
    const nach = heap();
    expect(b.groesse).toBe(N);
    const jeVektor = (nach - vor) / N;
    // Vorher gemessen: ~8.300 Byte. Jetzt rund 400; 2.000 laesst Luft fuer Laufzeitrauschen.
    expect(jeVektor).toBeLessThan(2000);
    // Die Rangfolge arbeitet weiter.
    expect(b.aehnlichste(vektor(1024, 17), 1)[0].topic).toBe('thema-17');
  });

  it('wiederholtes Nachladen (abgelaufen, geaenderte Werte) waechst nicht', async () => {
    const r = new VektorAttrappe();
    for (let i = 0; i < 1000; i++) r.store.set(`${VEKTOR_PRAEFIX}t-${i}`, packe(vektor(512, i)));
    const b = new Vektorbestand(0);
    await b.aktualisiere(r as unknown as Redis);
    const basis = heap();
    for (let runde = 1; runde <= 15; runde++) {
      for (let i = 0; i < 1000; i++) r.store.set(`${VEKTOR_PRAEFIX}t-${i}`, packe(vektor(512, i + runde * 7919)));
      await b.aktualisiere(r as unknown as Redis, Date.now() + runde * 1000);
    }
    expect(b.groesse).toBe(1000);
    expect(heap() - basis).toBeLessThan(8 * 1024 * 1024);
  });
});

describe('harte Decken', () => {
  it('CACHLY_VEKTOR_MAX: ein Bestand nimmt nicht mehr Vektoren auf', async () => {
    process.env.CACHLY_VEKTOR_MAX = '150';
    const r = new VektorAttrappe();
    for (let i = 0; i < 400; i++) r.store.set(`${VEKTOR_PRAEFIX}t-${i}`, packe(vektor(16, i)));
    const b = new Vektorbestand();
    await b.aktualisiere(r as unknown as Redis);
    expect(b.groesse).toBe(150);
  });

  it('Eingaenge: hoechstens EINGANG_KAPPE_JE_LEKTION je Lektion', async () => {
    const hashes = new Map<string, Record<string, string>>();
    const tueren: Record<string, string> = {};
    for (let i = 0; i < 200; i++) tueren[`f${i}`] = packe(vektor(32, i));
    hashes.set(`${EINGANG_PRAEFIX}entgleist`, tueren);
    hashes.set(`${EINGANG_PRAEFIX}normal`, { a: packe(vektor(32, 1)), b: packe(vektor(32, 2)) });
    const r = {
      async scan(_c: string, _m: string, muster: string) {
        const p = muster.replace('*', '');
        return ['0', [...hashes.keys()].filter((k) => k.startsWith(p))];
      },
      async hgetall(k: string) { return hashes.get(k) ?? {}; },
    };
    const e = new Eingangsbestand();
    await e.aktualisiere(r as unknown as Redis);
    expect(e.groesse).toBe(2);
    expect(e.anzahlEingaenge).toBe(EINGANG_KAPPE_JE_LEKTION + 2);
  });

  it('Wortbestand: Lektionen zuerst, dann Kontext, zuletzt Index; Reihenfolge bleibt', () => {
    const keys = [
      'cachly:idx:a', 'cachly:ctx:x', 'cachly:lesson:best:l1', 'cachly:idx:b',
      'cachly:ctx:y', 'cachly:lesson:best:l2',
    ];
    expect(begrenzeWortbestand(keys, 10)).toBe(keys);
    expect(begrenzeWortbestand(keys, 3)).toEqual(['cachly:ctx:x', 'cachly:lesson:best:l1', 'cachly:lesson:best:l2']);
  });

  it('Plattenkopie ist im Remote-MCP aus (ausser ausdruecklich an)', () => {
    delete process.env.CACHLY_PLATTENKOPIE;
    delete process.env.MCP_HTTP_PORT;
    expect(kopieAn()).toBe(true);
    process.env.MCP_HTTP_PORT = '3000';
    expect(kopieAn()).toBe(false);
    process.env.CACHLY_PLATTENKOPIE = '1';
    expect(kopieAn()).toBe(true);
  });
  it('Audit 12/2026: im Mehrmandanten-Betrieb aus, auch wenn nur PORT gesetzt ist', () => {
    delete process.env.CACHLY_PLATTENKOPIE;
    delete process.env.MCP_HTTP_PORT;
    const vorher = istMehrmandant();
    setzeMehrmandant(true);
    try {
      expect(kopieAn()).toBe(false);
    } finally {
      setzeMehrmandant(vorher);
    }
  });
});

describe('Speicherwache und Frist', () => {
  it('speicherKnapp rechnet gegen die Heap-Grenze', async () => {
    const echt = await vi.importActual<typeof import('../speicher-wache.js')>('../speicher-wache.js');
    expect(echt.speicherKnapp({ benutzt: 69, grenze: 100 }, 0.7)).toBe(false);
    expect(echt.speicherKnapp({ benutzt: 70, grenze: 100 }, 0.7)).toBe(true);
    expect(echt.speicherKnapp({ benutzt: 1, grenze: 0 }, 0.7)).toBe(false);
    expect(speicherSchwelle({ CACHLY_SPEICHER_SCHWELLE: 'quatsch' })).toBe(0.7);
    expect(speicherSchwelle({ CACHLY_SPEICHER_SCHWELLE: '0.5' })).toBe(0.5);
    expect(recallFrist({ CACHLY_RECALL_FRIST_MS: '5' })).toBe(30_000);
    expect(recallFrist({ CACHLY_RECALL_FRIST_MS: '5000' })).toBe(5000);
  });

  it('mitFrist: haengt die Arbeit, kommt nach der Frist eine klare Meldung — ohne unbehandelte Ablehnung', async () => {
    let ablehnen!: (e: Error) => void;
    const haengt = new Promise<string>((_r, rej) => { ablehnen = rej; });
    const t0 = Date.now();
    const aus = await mitFrist(haengt, 50, () => fristText(50));
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(aus).toContain('did not finish');
    ablehnen(new Error('spaet'));
    await new Promise((r) => setTimeout(r, 10));
  });

  it('mitFrist: schnelle Arbeit kommt unveraendert durch', async () => {
    expect(await mitFrist(Promise.resolve('ok'), 1000, () => 'frist')).toBe('ok');
  });
});

// ── smart_recall Ende-zu-Ende ───────────────────────────────────────────────

const noopApiFetch = async () => ({ ok: false, status: 503, json: async () => ({}) }) as unknown as Response;

/** Ein Brain mit vielen Lektionen und je vier Vektor-Sichten, direkt in den Speicher gelegt. */
async function grossesBrain(n: number): Promise<MockRedis> {
  const r = new MockRedis();
  const conn = r as unknown as Redis;
  for (let i = 0; i < n; i++) {
    const topic = i === 0 ? 'savanne:zebra-herde' : `notiz:eintrag-${i}`;
    const what = i === 0
      ? 'Futterplan: das Zebra lebt in Herden auf offener Savanne.'
      : `Futterplan: Eintrag ${i} ueber Lagerbestand und Lieferung ${i % 97}.`;
    await conn.set(`cachly:lesson:best:${topic}`, JSON.stringify({
      topic, outcome: 'success', what_worked: what, severity: 'minor', ts: new Date(2026, 11, 1).toISOString(),
    }));
    const v = i === 0 ? (() => { const x = new Array(64).fill(0); x[0] = 1; return x; })() : vektor(64, i);
    for (const p of [VEKTOR_PRAEFIX, NAME_VEKTOR_PRAEFIX, ZWEIT_VEKTOR_PRAEFIX]) await conn.set(`${p}${topic}`, packe(v));
  }
  return r;
}

describe('smart_recall unter Last', () => {
  it('knapper Heap: Antwort nur mit Woertern, KEIN Bedeutungsbestand geladen', async () => {
    const r = await grossesBrain(40);
    const conn = r as unknown as Redis;
    lage.knapp = true;
    const aus = String(await handleBrainTool('smart_recall', { instance_id: 'speicher-knapp', query: 'Futterplan Zebra Savanne' }, async () => conn, noopApiFetch));
    expect(aus).toContain('savanne:zebra-herde');
    expect(bestaendeFuer(conn).vektor.groesse).toBe(0);
    expect(bestaendeFuer(conn).eingang.groesse).toBe(0);
    lage.knapp = false;
    // Sobald wieder Luft ist, laeuft der volle Weg.
    await handleBrainTool('smart_recall', { instance_id: 'speicher-knapp', query: 'Futterplan Zebra Savanne' }, async () => conn, noopApiFetch);
    await new Promise((res) => setTimeout(res, 50));
    expect(bestaendeFuer(conn).vektor.groesse).toBe(40);
  });

  it('20 parallele plus 20 wiederholte Abrufe: kein Absturz, Heap-Wachstum begrenzt', async () => {
    const r = await grossesBrain(600);
    const conn = r as unknown as Redis;
    const frage = (q: string) => handleBrainTool('smart_recall', { instance_id: 'last', query: q }, async () => conn, noopApiFetch).then(String);
    // Aufwaermen: Bestaende stehen danach.
    expect(await frage('Futterplan Zebra Savanne')).toContain('savanne:zebra-herde');
    const basis = heap();
    const parallel = await Promise.all(Array.from({ length: 20 }, (_, i) => frage(`Futterplan Lieferung ${i} Zebra`)));
    for (const a of parallel) expect(a.length).toBeGreaterThan(0);
    for (let i = 0; i < 20; i++) expect((await frage(`Lagerbestand Eintrag ${i}`)).length).toBeGreaterThan(0);
    // Gemerkte Spuren und Protokolle duerfen etwas wachsen, ein Bestand je
    // Aufruf (das alte Fehlerbild) waere ein Vielfaches davon.
    expect(heap() - basis).toBeLessThan(40 * 1024 * 1024);
  }, 60_000);

  it('die Frist des Remote-MCP gilt auch fuer smart_recall selbst', async () => {
    const hang = new Promise<string | null>(() => { /* haengt fuer immer */ });
    const aus = await wache.mitFrist<string | null>(hang, 30, () => wache.fristText(30));
    expect(aus).toMatch(/smart_recall did not finish within/);
  });
});
