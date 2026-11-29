/**
 * ABNAHME E6b (eingefroren 28.11.2026): Suchfragen der Kunden-KI werden Tueren einer Lektion.
 *
 * Worker aendern diese Datei nicht. Passt sie nicht zum Code: STOP + BLOCKED an den Orchestrator.
 * Zielort: sdk/mcp/src/__tests__/abnahme-e6b-fragen-tueren.test.ts (Pack E6b-1).
 *
 * HEUTE ROT (origin/main 7e201a48): `suchfragenAus` und `SUCHFRAGEN_JE_LEKTION` gibt es in
 * eingaenge.ts nicht, und `schreibeEingaenge` liest `search_questions` nicht. Das ist gewollt.
 *
 * Vertrag: VERTRAG-e6b.md, Abschnitte V1 bis V3.
 *
 * Fall 7 beweist, dass das Produkt genau die Tueren schreibt, die E6b-0 gemessen hat. Er laeuft nur mit
 *   E6B_VEKTOREN=<arbeit>/vektoren-haiku.json  E6B_WOLKEN=<arbeit>/wolken-haiku.jsonl
 * Ohne die beiden Variablen (CI) wird er uebersprungen. Das Tor von E6b-1 setzt sie und verlangt 7 von 7.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as eingaenge from '../eingaenge.js';
import { packe, entpacke, kosinus } from '../bedeutung.js';

const { schreibeEingaenge, Eingangsbestand, EINGANG_PRAEFIX, EINGAENGE_JE_LEKTION } = eingaenge;
// Ueber den Modul-Namensraum gelesen, damit die Datei schon vor dem Bau uebersetzt und rot ist statt kaputt.
const suchfragenAus = (eingaenge as unknown as { suchfragenAus: (e: unknown) => string[] | undefined }).suchfragenAus;
const SUCHFRAGEN_JE_LEKTION = (eingaenge as unknown as { SUCHFRAGEN_JE_LEKTION: number }).SUCHFRAGEN_JE_LEKTION;

/** Kleiner Speicher-Ersatz: nur, was schreibeEingaenge und Eingangsbestand benutzen. */
class Speicher {
  readonly hashes = new Map<string, Map<string, string>>();
  async del(k: string): Promise<number> { return this.hashes.delete(k) ? 1 : 0; }
  async hset(k: string, ...felder: string[]): Promise<number> {
    const h = this.hashes.get(k) ?? new Map<string, string>();
    for (let i = 0; i < felder.length; i += 2) h.set(felder[i], felder[i + 1]);
    this.hashes.set(k, h);
    return felder.length / 2;
  }
  async hgetall(k: string): Promise<Record<string, string>> { return Object.fromEntries(this.hashes.get(k) ?? []); }
  async scan(_c: string, _m: string, muster: string): Promise<[string, string[]]> {
    const praefix = muster.replace(/\*$/, '');
    return ['0', [...this.hashes.keys()].filter((k) => k.startsWith(praefix))];
  }
}

/** Ein fester Vektor je Text: gleicher Text, gleicher Vektor; anderer Text, fast sicher ein anderer. */
function vektorVon(text: string): number[] {
  const v = new Array<number>(16).fill(0);
  for (let i = 0; i < text.length; i++) v[(text.charCodeAt(i) * 7 + i) % 16] += ((text.charCodeAt(i) % 13) - 6);
  v[0] += 1;
  return v;
}
const einbetten = async (t: string): Promise<number[] | null> => vektorVon(t);

const FRAGEN = [
  'warum kommt mein container nach dem neustart nicht mehr hoch',
  'der dienst startet nicht und im log steht nichts brauchbares',
  'wo sehe ich woran der start scheitert',
];
const MIT_FEHLERTEXT = { topic: 'deploy:api', what_worked: 'Der Dienst meldete "connection refused on port 5432" bis die Datenbank zuerst startete.', what_failed: '' };
const OHNE_FEHLERTEXT = { topic: 'team:urlaub', what_worked: 'urlaub wird im portal beantragt und vom teamleiter freigegeben', what_failed: '' };

describe('E6b: Suchfragen als Tueren', () => {
  it('1. suchfragenAus: fehlt bleibt fehlt, leer bleibt leer, sonst hoechstens 3 saubere Fragen', () => {
    expect(SUCHFRAGEN_JE_LEKTION).toBe(3);
    expect(suchfragenAus(undefined)).toBeUndefined();
    expect(suchfragenAus(null)).toBeUndefined();
    expect(suchfragenAus([])).toEqual([]);
    expect(suchfragenAus(['  wie   komme ich an die datenbank  ', 'kurz', 'WIE KOMME ICH AN DIE DATENBANK', 42, 'x'.repeat(201),
      'wo beantrage ich den zugang', 'wer gibt den zugang frei', 'eine vierte frage die zu viel ist']))
      .toEqual(['wie komme ich an die datenbank', 'wo beantrage ich den zugang', 'wer gibt den zugang frei']);
    expect(suchfragenAus(['was heisst <b>das</b> hier\u0007 genau'])).toEqual(['was heisst bdas/b hier genau']);
    expect(suchfragenAus('wie starte ich den dienst | wo liegt das log\nwer hilft mir dabei'))
      .toEqual(['wie starte ich den dienst', 'wo liegt das log', 'wer hilft mir dabei']);
  });

  it('2. Lektion mit Fehlertext und 3 Suchfragen: alle stehen als Tueren im selben Hash', async () => {
    const r = new Speicher();
    const n = await schreibeEingaenge(r as never, 'deploy:api', { ...MIT_FEHLERTEXT, search_questions: FRAGEN }, einbetten);
    const h = await r.hgetall(`${EINGANG_PRAEFIX}deploy:api`);
    for (const f of FRAGEN) expect(h[f]).toBe(packe(vektorVon(f)));
    expect(Object.keys(h)).toContain('connection refused on port 5432');
    expect(Object.keys(h).length).toBe(n);
    expect(n).toBeGreaterThanOrEqual(4);
    expect(n).toBeLessThanOrEqual(EINGAENGE_JE_LEKTION + SUCHFRAGEN_JE_LEKTION);
  });

  it('3. Neu gelernt ohne Suchfragen: die alten Fragen-Tueren sind weg', async () => {
    const r = new Speicher();
    await schreibeEingaenge(r as never, 'deploy:api', { ...MIT_FEHLERTEXT, search_questions: FRAGEN }, einbetten);
    await schreibeEingaenge(r as never, 'deploy:api', { ...MIT_FEHLERTEXT }, einbetten);
    const h = await r.hgetall(`${EINGANG_PRAEFIX}deploy:api`);
    for (const f of FRAGEN) expect(h[f]).toBeUndefined();
    expect(Object.keys(h)).toContain('connection refused on port 5432');
  });

  it('4. Lektion ohne Fehlertext bekommt trotzdem ihre Fragen-Tueren', async () => {
    const r = new Speicher();
    expect(await schreibeEingaenge(r as never, 'team:urlaub', { ...OHNE_FEHLERTEXT }, einbetten)).toBe(0);
    expect(await schreibeEingaenge(r as never, 'team:urlaub', { ...OHNE_FEHLERTEXT, search_questions: FRAGEN }, einbetten)).toBe(3);
    expect(Object.keys(await r.hgetall(`${EINGANG_PRAEFIX}team:urlaub`)).sort()).toEqual([...FRAGEN].sort());
    // Mehr als 3 uebergeben: es bleiben die ersten 3. Unsaubere Eingabe geht durch suchfragenAus.
    await schreibeEingaenge(r as never, 'team:urlaub', { ...OHNE_FEHLERTEXT, search_questions: [...FRAGEN, 'eine vierte frage die zu viel ist'] }, einbetten);
    expect(Object.keys(await r.hgetall(`${EINGANG_PRAEFIX}team:urlaub`)).length).toBe(3);
  });

  it('5. Scheitert das Einbetten, bleibt der alte Hash stehen und nichts wirft', async () => {
    const r = new Speicher();
    await schreibeEingaenge(r as never, 'team:urlaub', { ...OHNE_FEHLERTEXT, search_questions: FRAGEN }, einbetten);
    const n = await schreibeEingaenge(r as never, 'team:urlaub', { ...OHNE_FEHLERTEXT, search_questions: FRAGEN }, async () => null);
    expect(n).toBe(0);
    expect(Object.keys(await r.hgetall(`${EINGANG_PRAEFIX}team:urlaub`)).length).toBe(3);
  });

  it('6. Die Suche findet die Lektion ueber ihre Frage: beste Naehe 1, fremde Lektion darunter', async () => {
    const r = new Speicher();
    await schreibeEingaenge(r as never, 'team:urlaub', { ...OHNE_FEHLERTEXT, search_questions: FRAGEN }, einbetten);
    await schreibeEingaenge(r as never, 'deploy:api', { ...MIT_FEHLERTEXT }, einbetten);
    const b = new Eingangsbestand();
    await b.aktualisiere(r as never);
    const q = entpacke(packe(vektorVon(FRAGEN[1])))!;
    expect(b.besteNaehe(q, 'team:urlaub')).toBeGreaterThan(0.999);
    expect(b.besteNaehe(q, 'deploy:api')).toBeLessThan(b.besteNaehe(q, 'team:urlaub'));
    expect(b.besteNaehe(q, 'gibt:es-nicht')).toBe(-2);
  });

  const vekPfad = process.env.E6B_VEKTOREN; const wolkenPfad = process.env.E6B_WOLKEN;
  it.skipIf(!vekPfad || !wolkenPfad)('7. Das Produkt schreibt genau die Tueren, die E6b-0 gemessen hat (499 Lektionen)', async () => {
    const hier = dirname(fileURLToPath(import.meta.url));
    const korpus = JSON.parse(readFileSync(join(hier, '../bench/korpus/korpus.json'), 'utf8')) as { lektionen: Array<Record<string, unknown> & { topic: string }> };
    const v = JSON.parse(readFileSync(vekPfad!, 'utf8')) as { eingaenge: Record<string, Record<string, string>> };
    const jeThema = new Map<string, string[]>();
    for (const z of readFileSync(wolkenPfad!, 'utf8').split('\n').filter(Boolean)) {
      const { topic, frage } = JSON.parse(z) as { topic: string; frage: string };
      jeThema.set(topic, [...(jeThema.get(topic) ?? []), frage]);
    }
    expect(korpus.lektionen.length).toBe(499);
    expect(jeThema.size).toBe(499);
    const r = new Speicher();
    let fragenTueren = 0;
    for (const l of korpus.lektionen) {
      const fragen = (jeThema.get(l.topic) ?? []).slice(0, 3);
      const gemessen = v.eingaenge[l.topic] ?? {};
      const ausMessung = async (t: string): Promise<number[] | null> => (gemessen[t] ? entpacke(gemessen[t]) : vektorVon(t));
      await schreibeEingaenge(r as never, l.topic, { ...l, search_questions: fragen }, ausMessung);
      const h = await r.hgetall(`${EINGANG_PRAEFIX}${l.topic}`);
      for (const f of fragen) {
        expect(gemessen[f], `E6b-0 hat keinen Vektor fuer "${f}"`).toBeTruthy();
        expect(h[f], `Tuer fehlt im Produkt-Hash: ${l.topic} / ${f}`).toBeTruthy();
        expect(kosinus(entpacke(h[f])!, entpacke(gemessen[f])!)).toBeGreaterThan(0.9999);
        fragenTueren++;
      }
    }
    expect(fragenTueren).toBeGreaterThanOrEqual(499);
    expect(fragenTueren).toBeLessThanOrEqual(1497);
  });
});
