import { beforeEach, describe, expect, it } from 'vitest';
import type { Redis } from 'ioredis';
import { handleBrainTool } from '../handlers/brain.js';
import { MockRedis } from './redis-mock.js';
import { keywordSearch, wortindexEntwerten, type KeywordMatch } from '../search.js';
import { beurteileTreffer, abstentionSatz, istBelegt, SCHWEIGEN_MARKE } from '../abstention.js';
import {
  HALBES_GEWICHT,
  STANDARD_SCHWELLEN,
  wortArt,
  unscharfWert,
  wortGewichtBerechnen,
} from '../wort-gewicht.js';
import { istBeleglos } from '../beleglose-woerter.js';
import { GEWICHT_MIN_BESTAND } from '../rangfolge-stellschrauben.js';

/**
 * Fremde Frage, ein Alltagswort als Beleg: die Zurueckhaltung muss schweigen.
 *
 * Die Luecke (zurueckhaltung-messen.ts, 27.08.2026): 0 von 10 Fremdfragen
 * wurden verschwiegen, weil "im", "zu", "braucht" und ein zufaellig
 * aehnliches Einzelwort die Schwelle von EINEM Wortbeleg allein erreichten.
 *
 * Die Gegenproben sind die eigentliche Arbeit. Eine Zurueckhaltung, die zu
 * oft greift, nimmt Treffer weg, die geholfen haetten. Darum steht hier
 * ebenso, was NICHT schweigen darf: ein seltenes Wort, zwei mittelhaeufige,
 * und in einem kleinen Brain jedes Fachwort.
 *
 * Bis 23.12.2026 galt fuer kleine Brains (unter 200 Lektionen) gar kein Gewicht.
 * Gemessen (`npm run bench:qualitaet`): sie beantworteten 455 von 480 Fremdfragen
 * mit unpassenden Lektionen. Jetzt zaehlen dort Woerter ohne Thema nicht mehr.
 */

const MUSTER = ['cachly:lesson:best:*'];

const lektion = (topic: string, text: string): string =>
  JSON.stringify({ topic, outcome: 'success', what_worked: text, ts: '2026-12-01T10:00:00.000Z' });

/**
 * Ein Bestand mit bekannten Haeufigkeiten (n Lektionen):
 *   - "braucht" steht in JEDER Lektion            -> alltaeglich
 *   - "futter", "winter" und "stelle" in je 20 (bei n = 240: 8 %) -> mittelhaeufig
 *   - "kennungN" steht in genau einer Lektion      -> selten
 * Jede Lektion hat ausserdem einen eigenen Titel, damit der Titel-Bonus
 * keine zweite Rolle spielt.
 */
async function bestand(n: number): Promise<MockRedis> {
  const r = new MockRedis();
  for (let i = 0; i < n; i++) {
    const teile = [`Der Build ${i} braucht Zeit im Cache.`, `Eintrag kennung${i} ist einmalig.`];
    if (i < 20) teile.push('Das futter und der winter sind hier gemeint. Die stelle ist markiert.');
    await r.set(`cachly:lesson:best:ci:thema-${i}`, lektion(`ci:thema-${i}`, teile.join(' ')));
  }
  return r;
}

const suche = (r: MockRedis, frage: string): Promise<KeywordMatch[]> =>
  keywordSearch(r as unknown as Redis, MUSTER, frage, 10);

/** Dieselbe Abbildung wie im Abruf (handlers/brain.ts): je Treffer die Belege. */
const urteil = (treffer: KeywordMatch[]) =>
  beurteileTreffer(treffer.map((t) => ({ wortBelege: t.wortBelege, wortGewicht: t.wortGewicht })));

beforeEach(() => {
  wortindexEntwerten();
});

describe('wort-gewicht: Haeufigkeit entscheidet, wie viel ein Wort belegt', () => {
  const n = 500;

  it('selten, mittel und alltaeglich werden nach Anteil UND Mindestzahl getrennt', () => {
    expect(wortArt(1, n)).toBe('selten');
    expect(wortArt(9, n)).toBe('selten'); // unter der Mindestzahl, auch wenn Anteil knapp ueber 1 %
    expect(wortArt(11, n)).toBe('mittel'); // 2,2 %
    expect(wortArt(100, n)).toBe('mittel'); // genau 20 %: nicht darueber
    expect(wortArt(101, n)).toBe('alltag');
  });

  it('ein Alltagswort traegt 0, ein mittelhaeufiges 0,5, ein seltenes 1', () => {
    expect(wortGewichtBerechnen([300], n)).toBe(0);
    expect(wortGewichtBerechnen([40], n)).toBe(HALBES_GEWICHT);
    expect(wortGewichtBerechnen([2], n)).toBe(1);
  });

  it('nicht getroffene Woerter (null) zaehlen nichts', () => {
    expect(wortGewichtBerechnen([null, null, 2, null], n)).toBe(1);
  });

  it('GEGENPROBE: zwei mittelhaeufige Woerter zusammen erreichen die Schwelle 1', () => {
    expect(wortGewichtBerechnen([40, 40], n)).toBe(1);
  });

  it('TOR: unter dem Mindestbestand wird nicht gewichtet (undefined)', () => {
    expect(wortGewichtBerechnen([300], GEWICHT_MIN_BESTAND - 1)).toBeUndefined();
    expect(wortGewichtBerechnen([300], GEWICHT_MIN_BESTAND)).toBe(0);
  });

  it('TOR bei kleinem Bestand: ohne Mindestzahl waere jedes Wort alltaeglich', () => {
    // 3 von 5 Lektionen = 60 %. Die Mindestzahl haelt die Anteile heraus.
    expect(wortArt(3, 5)).toBe('selten');
    expect(wortArt(3, 5, { ...STANDARD_SCHWELLEN, mindestBestand: 1 })).toBe('selten');
  });
});

describe('Suche: wortGewicht je Treffer, wortBelege bleibt unveraendert', () => {
  it('Alltagswort allein: wortBelege zaehlt, wortGewicht ist 0', async () => {
    const r = await bestand(240);
    const treffer = await suche(r, 'braucht');
    expect(treffer.length).toBeGreaterThan(0);
    for (const t of treffer) {
      expect(t.wortBelege).toBeGreaterThanOrEqual(1);
      expect(t.wortGewicht).toBe(0);
    }
  });

  it('ein seltenes Wort belegt: der Treffer mit "kennung17" traegt 1', async () => {
    const r = await bestand(240);
    const treffer = await suche(r, 'kennung17 braucht');
    const erster = treffer[0];
    expect(erster.key).toBe('cachly:lesson:best:ci:thema-17');
    expect(erster.wortGewicht).toBe(1);
  });

  it('mittelhaeufiges Wort: 20 von 240 Lektionen tragen 0,5', async () => {
    const r = await bestand(240);
    const treffer = await suche(r, 'futter');
    const t = treffer.find((x) => x.key === 'cachly:lesson:best:ci:thema-3');
    expect(t).toBeDefined();
    expect(t!.wortGewicht).toBe(HALBES_GEWICHT);
  });

  it('ein Wort und sein Stamm zaehlen EINMAL: "stelle" gibt wortBelege 2, aber Gewicht 0,5', async () => {
    const r = await bestand(240);
    const treffer = await suche(r, 'stelle');
    const t = treffer.find((x) => x.key === 'cachly:lesson:best:ci:thema-3');
    expect(t).toBeDefined();
    expect(t!.matchedWords).toEqual(expect.arrayContaining(['stelle', 'stell']));
    expect(t!.wortBelege).toBe(2); // zwei Token, ein getipptes Wort: der alte Zaehler
    expect(t!.wortGewicht).toBe(HALBES_GEWICHT); // eins, und nur mittelhaeufig
    expect(beurteileTreffer([{ wortBelege: t!.wortBelege }]).schweigen).toBe(false);
    expect(urteil([t!]).schweigen).toBe(true);
  });

  it('GEGENPROBE: zwei mittelhaeufige Woerter ("futter winter") belegen zusammen', async () => {
    const r = await bestand(240);
    const treffer = await suche(r, 'futter winter');
    expect(treffer[0].wortGewicht).toBe(1);
    expect(urteil(treffer).schweigen).toBe(false);
  });

  it('PREIS: ein Tippfehler allein ist kein Wortbeleg mehr, wortBelege zaehlt ihn weiter', async () => {
    const r = await bestand(240);
    const treffer = await suche(r, 'futtre'); // meint "futter"
    expect(treffer[0].matchedWords).toContain('~futtre');
    expect(treffer[0].wortBelege).toBe(1);
    expect(treffer[0].wortGewicht).toBe(0);
    expect(beurteileTreffer(treffer.map((x) => ({ wortBelege: x.wortBelege }))).schweigen).toBe(false);
    expect(urteil(treffer).schweigen).toBe(true);
  });

  it('TOR: im kleinen Bestand zaehlt keine Haeufigkeit, jedes Fachwort belegt voll', async () => {
    const r = await bestand(GEWICHT_MIN_BESTAND - 1);
    const treffer = await suche(r, 'cache'); // steht in JEDER Lektion
    expect(treffer.length).toBeGreaterThan(0);
    for (const t of treffer) expect(t.wortGewicht).toBe(1);
    expect(urteil(treffer).schweigen).toBe(false);
  });

  it('GEGENPROBE: besteht die Frage nur aus Woertern ohne Thema, zaehlen sie weiter', async () => {
    const treffer = await suche(await bestand(50), 'braucht');
    expect(treffer.length).toBeGreaterThan(0);
    expect(urteil(treffer).schweigen).toBe(false);
  });
});

describe('Urteil: ein Alltagswort allein reicht nicht mehr', () => {
  it('die Fremdfrage schweigt, obwohl die alte Regel einen Beleg sah', async () => {
    const r = await bestand(240);
    // Einziger Treffer ist "braucht": in jeder Lektion, also alltaeglich.
    const treffer = await suche(r, 'Welche Temperatur braucht ein Sauerteig zum Gehen');
    expect(treffer.length).toBeGreaterThan(0);
    expect(treffer[0].matchedWords).toEqual(['braucht']);
    expect(treffer[0].wortBelege).toBe(1);

    const alt = beurteileTreffer(treffer.map((t) => ({ wortBelege: t.wortBelege })));
    expect(alt.schweigen, 'Ausgangslage: die alte Regel schweigt hier nicht').toBe(false);
    expect(urteil(treffer).schweigen).toBe(true);
  });

  it('abstentionSatz nennt die gewichtete Zahl, nicht den rohen Zaehler', () => {
    const u = beurteileTreffer([{ wortBelege: 5, wortGewicht: 0.5 }, { wortBelege: 3, wortGewicht: 0 }]);
    expect(u.schweigen).toBe(true);
    expect(u.besteWortBelege).toBe(0.5);
    const satz = abstentionSatz(u);
    expect(satz).toContain(SCHWEIGEN_MARKE);
    expect(satz).toContain('word evidence 0.5 (needed: 1');
    expect(satz).toContain('everyday words and words in more than 20% of lessons count 0');
    expect(satz).not.toContain('evidence 5 ');
  });

  it('GEGENPROBE: ohne wortGewicht gilt wortBelege wie bisher', () => {
    expect(istBelegt({ wortBelege: 1 })).toBe(true);
    expect(istBelegt({ wortBelege: 0.5 })).toBe(false);
    expect(beurteileTreffer([{ wortBelege: 1 }]).schweigen).toBe(false);
  });

  it('GEGENPROBE: wortGewicht ersetzt wortBelege, aber nicht Bedeutung oder Kante', () => {
    expect(istBelegt({ wortBelege: 4, wortGewicht: 0 })).toBe(false);
    expect(istBelegt({ wortBelege: 4, wortGewicht: 0, lokalNaehe: 0.7 })).toBe(true);
    expect(istBelegt({ wortBelege: 4, wortGewicht: 0, semScore: 0.5 })).toBe(true);
    expect(istBelegt({ wortBelege: 4, wortGewicht: 0, ckgScore: 0.5 })).toBe(true);
    expect(istBelegt({ wortBelege: 0, wortGewicht: 1 })).toBe(true);
  });
});

describe('Code-Index zaehlt nicht mit: nur Lektionen bestimmen, was alltaeglich ist', () => {
  /**
   * Der Wortbestand enthaelt auch `cachly:idx:*` (Code-Auszuege) und
   * `cachly:ctx:*`. Ein Brain mit 20 Lektionen und einem Index von 250 Dateien
   * hat 270 Eintraege und liegt damit ueber dem Tor, aber 230 davon sind Code.
   * Woerter, die im Code in jeder Datei stehen ("tunnel", "config"), waeren
   * alltaeglich und trugen keinen Beleg: falsches Schweigen.
   */
  const MIT_INDEX = ['cachly:lesson:best:*', 'cachly:idx:*'];

  async function brainMitIndex(lektionen: number, dateien: number): Promise<MockRedis> {
    const r = new MockRedis();
    for (let i = 0; i < lektionen; i++) {
      await r.set(`cachly:lesson:best:infra:tunnel-${i}`, lektion(`infra:tunnel-${i}`, `Der tunnel ${i} bricht ab, wenn die config fehlt.`));
    }
    for (let i = 0; i < dateien; i++) {
      await r.set(`cachly:idx:src/datei-${i}.ts`, `File: src/datei-${i}.ts\nexport const tunnel = lade(config, ${i});`);
    }
    return r;
  }

  it('20 Lektionen + 250 Index-Eintraege: keine Haeufigkeit, "tunnel" belegt voll', async () => {
    const r = await brainMitIndex(20, 250);
    const treffer = await keywordSearch(r as unknown as Redis, MIT_INDEX, 'tunnel bricht ab', 10);
    expect(treffer.length).toBeGreaterThan(0);
    expect(Math.max(...treffer.map((t) => t.wortGewicht!))).toBeGreaterThanOrEqual(1);
    expect(urteil(treffer).schweigen).toBe(false);
  });

  it('220 Lektionen + 250 Index-Eintraege: gewogen wird nach Lektionen allein', async () => {
    const r = await brainMitIndex(220, 250);
    const treffer = await keywordSearch(r as unknown as Redis, MIT_INDEX, 'tunnel', 1000); // alle: Index-Auszuege ranken vorn
    const lektionsTreffer = treffer.filter((t) => t.key.startsWith('cachly:lesson:best:'));
    expect(lektionsTreffer.length).toBeGreaterThan(0);
    // "tunnel" steht in JEDER Lektion, also ist es dort alltaeglich: Gewicht 0.
    for (const t of lektionsTreffer) expect(t.wortGewicht).toBe(0);
  });

  it('GEGENPROBE: ein seltenes Wort in einer von 220 Lektionen belegt, obwohl der Index es oft nennt', async () => {
    const r = await brainMitIndex(220, 250);
    await r.set('cachly:lesson:best:infra:sonderfall', lektion('infra:sonderfall', 'Der Sonderfall quarkzeichen tritt nur hier auf.'));
    for (let i = 0; i < 100; i++) await r.set(`cachly:idx:src/quark-${i}.ts`, `File: q.ts\nconst quarkzeichen = ${i};`);
    const treffer = await keywordSearch(r as unknown as Redis, MIT_INDEX, 'quarkzeichen', 1000);
    const l = treffer.find((t) => t.key === 'cachly:lesson:best:infra:sonderfall');
    expect(l).toBeDefined();
    expect(l!.wortGewicht).toBe(1); // 1 von 221 Lektionen: selten, auch wenn 101 von 571 Eintraegen es nennen
  });
});

describe('Abruf (smart_recall): Fremdfrage schweigt, seltenes Wort wird geliefert', () => {
  const noopApiFetch = async () =>
    ({ ok: false, status: 503, json: async () => ({}) }) as unknown as Response;

  const frage = async (r: MockRedis, query: string): Promise<string> =>
    String(
      await handleBrainTool(
        'smart_recall',
        { instance_id: 'i1', query },
        async () => r as unknown as Redis,
        noopApiFetch,
      ),
    );

  it('Fremdfrage: nur Alltagswoerter treffen, der Abruf sagt "No matches found"', async () => {
    const r = await bestand(240);
    const out = await frage(r, 'Welche Temperatur braucht ein Sauerteig zum Gehen');
    expect(out).toContain(SCHWEIGEN_MARKE);
  });

  it('GEGENPROBE: dieselbe Frage mit einem seltenen Wort wird beantwortet', async () => {
    const r = await bestand(240);
    const out = await frage(r, 'Welche Temperatur braucht kennung42');
    expect(out).not.toContain(SCHWEIGEN_MARKE);
    expect(out).toContain('ci:thema-42');
  });

  it('kleines Brain: dieselbe Fremdfrage schweigt, ein Fachwort wird beantwortet', async () => {
    const r = await bestand(GEWICHT_MIN_BESTAND - 50);
    expect(await frage(r, 'Welche Temperatur braucht ein Sauerteig zum Gehen')).toContain(SCHWEIGEN_MARKE);
    expect(await frage(r, 'Wie lange braucht der Cache')).not.toContain(SCHWEIGEN_MARKE);
  });

  it('kleines Brain: Tippfehler und Wortteil belegen, zufaellig aehnliche Woerter nicht', () => {
    expect(unscharfWert('zertifiakt', 'zertifikat')).toBe(1);
    expect(unscharfWert('tunnel', 'tunnelkonfiguration')).toBe(1);
    expect(unscharfWert('zertifikatsfehler', 'zertifikat')).toBe(0.5);
    expect(unscharfWert('kater', 'karte')).toBe(0);
    expect(unscharfWert('hund', 'hand')).toBe(0);
  });

  it('beide Schreibweisen: "für" und "fuer", "Welches" und "welches" sagen nichts ueber das Thema', () => {
    for (const w of ['Welches', 'brauche', 'schnellsten', 'plötzlich', 'ploetzlich', 'need', "don't"]) expect(istBeleglos(w), w).toBe(true);
    for (const w of ['build', 'start', 'cache', 'Zugriff', 'timeout', 'go2']) expect(istBeleglos(w), w).toBe(false);
  });
});
