/**
 * Die Seltenheit der Wörter im Bestand — einmal gelesen, dann stehend.
 *
 * ── Warum es das gibt ───────────────────────────────────────────────────────
 *
 * `bewerteTopf` (src/rangfolge.ts) gewichtet die Seltenheits-Deckung mit 1,3 —
 * dem höchsten Gewicht von allen. Sie zu rechnen verlangt die Wortstatistik
 * über den GANZEN Bestand, nicht nur über die Kandidaten.
 *
 * Diese Statistik bei jeder Frage neu aufzubauen wäre genau der Fehler, den
 * der Wortabgleich heute macht: gemessen am 19.08.2026 baut er seinen Index
 * bei JEDER Frage neu, 1,6 ms je Lektion — bei 2000 Lektionen 3,2 Sekunden,
 * womit das 3-Sekunden-Budget der automatischen Einblendung reißt.
 *
 * Also dasselbe Muster wie `Vektorbestand`: einmal laden, eine Minute lang
 * gültig, danach nachladen. Ein voller Lesevorgang je Minute statt einer je
 * Frage.
 *
 * ── Was hier NICHT passiert ─────────────────────────────────────────────────
 *
 * Es wird keine zweite Zerlegung gebaut. `inhaltsWoerter` und `grobStamm`
 * kommen aus rangfolge.ts — dieselben Funktionen, die auch der Sortierer
 * benutzt. Zwei Zerlegungen desselben Textes wären zwei Wahrheiten, und die
 * Deckung würde gegen eine Statistik gerechnet, die anders zählt als sie.
 */

import { BESTAND_SCAN_SCHRITT } from './scan-schritt.js';
import { werteMitKopie, LEKTIONS_KOPIE } from './plattenkopie.js';
import type { Redis } from 'ioredis';
import { Seltenheit, inhaltsWoerter, grobStamm } from './rangfolge.js';
import { SELTEN_NOMINIER_DF_ANTEIL, SELTEN_TOPF } from './rangfolge-stellschrauben.js';
import { wartetAufFrischenBestand } from './bestand-frische.js';
import { wortbestandDecke } from './speicher-wache.js';

const LEKTION_PRAEFIX = 'cachly:lesson:best:';

/** Der Text einer Lektion, so wie ihn auch der Messstand bildet. */
export function lektionsText(l: Record<string, unknown>): string {
  const s = (v: unknown): string => (typeof v === 'string' ? v : '');
  return [s(l.topic), s(l.what_worked), s(l.what_failed)].filter(Boolean).join(' ');
}

/**
 * Der Text, den der LESER sieht — genau der Zuschnitt des Trainings
 * (bench/leser/leser-trainieren.py: Thema, Zeilenumbruch, what_worked,
 * hoechstens maxZeichen). what_failed bleibt draussen, weil es im Training
 * draussen blieb: ein anders zugeschnittener Text ist ein anderes Modell.
 */
export function leserText(l: Record<string, unknown>, maxZeichen: number): string {
  const s = (v: unknown): string => (typeof v === 'string' ? v : '');
  return `${s(l.topic)}\n${s(l.what_worked)}`.slice(0, maxZeichen);
}

/**
 * Wie viele Themen der Seltenheits-Nominierer beitraegt: SELTEN_TOPF, oder
 * CACHLY_SELTEN_TOPF (ganze Zahl 0..50; 0 = aus). Ein unlesbarer Wert faellt
 * auf die Stellschraube zurueck: ein Tippfehler darf den Recall nicht kippen.
 */
export function seltenTopfGroesse(env: Record<string, string | undefined> = process.env): number {
  const roh = env.CACHLY_SELTEN_TOPF;
  if (roh === undefined || roh.trim() === '') return SELTEN_TOPF;
  const n = Number(roh);
  return Number.isInteger(n) && n >= 0 && n <= 50 ? n : SELTEN_TOPF;
}

/**
 * Der Topf des Sortierers: Wortsuche, dann Bedeutung, dann die Nominierten
 * der Seltenheit — ohne Doppelte, in dieser Reihenfolge. Die Reihenfolge der
 * bisherigen Mitglieder bleibt also gleich; Nominierte haengen hinten an.
 */
export function bildeTopf(wortThemen: readonly string[], sinnThemen: readonly string[], seltenThemen: readonly string[] = []): string[] {
  return [...new Set([...wortThemen, ...sinnThemen, ...seltenThemen])];
}

export class Seltenheitsbestand {
  private seltenheit: Seltenheit | null = null;
  private texte = new Map<string, string>();
  private leserTexte = new Map<string, string>();
  /** Stamm-Wortmenge je Thema: dieselbe Zerlegung, die der Sortierer je Kandidat baut. */
  private wortmengen = new Map<string, Set<string>>();
  /** Stamm -> Themen, die ihn tragen (nur fuer den Nominierer). */
  private invers = new Map<string, string[]>();
  private geladen = 0;

  constructor(private readonly frischeMs = 60_000, private readonly leserMaxZeichen = 1500) {}

  get groesse(): number { return this.texte.size; }

  /** Der Wortschatz einer Lektion, oder ein leerer Text, wenn sie fehlt. */
  textVon(topic: string): string { return this.texte.get(topic) ?? ''; }

  /**
   * Die Stamm-Wortmenge einer Lektion, beim Laden EINMAL gebaut. Gleich
   * `new Set([...inhaltsWoerter(textVon(t))].map(grobStamm))`; fehlt das
   * Thema, wird genau das gerechnet (leere Menge bei leerem Text).
   */
  wortmengeVon(topic: string): Set<string> {
    return this.wortmengen.get(topic) ?? new Set([...inhaltsWoerter(this.textVon(topic))].map(grobStamm));
  }

  /**
   * Die Seltenheitsdeckung als eigener Nominierer fuer den Topf.
   *
   * Liefert hoechstens `anzahl` Themen mit der hoechsten
   * `Seltenheit.deckung` (> 0), bei Gleichstand nach Themenname — die
   * Ausgabe ist fuer denselben Bestand und dieselbe Frage immer dieselbe.
   *
   * Kandidat wird nur, wer mindestens ein SELTENES Fragewort traegt (Stamm in
   * hoechstens SELTEN_NOMINIER_DF_ANTEIL der Lektionen, mindestens aber in
   * einer). So bleibt der Aufwand bei der Zahl der Lektionen mit seltenen
   * Fragewoertern statt beim ganzen Bestand. Gerechnet wird die Deckung
   * aber ueber ALLE Fragewoerter, genau wie im Sortierer.
   */
  nominiere(frageWoerter: Set<string>, anzahl: number): string[] {
    const st = this.seltenheit;
    if (!st || anzahl <= 0 || frageWoerter.size === 0) return [];
    const grenze = Math.max(1, Math.floor(SELTEN_NOMINIER_DF_ANTEIL * st.bestandsGroesse));
    const kandidaten = new Set<string>();
    for (const w of frageWoerter) {
      const df = st.dokumentFrequenz(w);
      if (df === 0 || df > grenze) continue;
      for (const t of this.invers.get(grobStamm(w)) ?? []) kandidaten.add(t);
    }
    const bewertet: { t: string; d: number }[] = [];
    for (const t of kandidaten) {
      const d = st.deckung(frageWoerter, this.wortmengeVon(t));
      if (d > 0) bewertet.push({ t, d });
    }
    bewertet.sort((a, b) => (b.d - a.d) || (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
    return bewertet.slice(0, anzahl).map((x) => x.t);
  }

  /** Der Text fuer den Leser (Thema + what_worked, Trainingszuschnitt). */
  leserTextVon(topic: string): string { return this.leserTexte.get(topic) ?? ''; }

  /**
   * Alle Themen des Bestands.
   *
   * Wird für die Vorauswahl gebraucht: sie muss über ALLE Lektionen laufen,
   * nicht nur über die, die zufällig einen bestimmten Vektor haben. Genau
   * daran ist der erste Verdrahtungsversuch am 20.08.2026 gescheitert — die
   * Vorauswahl lief nur über die 399 Lektionen mit Fehlertext, und die
   * restlichen 108 konnten nicht mehr gefunden werden (Trefferlage 90 % auf
   * 70 % gefallen).
   */
  themen(): IterableIterator<string> { return this.texte.keys(); }

  /** Die Statistik selbst. `null`, solange nie geladen wurde. */
  get statistik(): Seltenheit | null { return this.seltenheit; }

  /**
   * Frisch ab dem Ende des Ladens; ein zweiter Aufruf wartet auf das laufende,
   * ein abgelaufener Bestand antwortet sofort und laedt im Hintergrund nach
   * (siehe `Vektorbestand.aktualisiere`).
   */
  async aktualisiere(redis: Redis, jetzt = Date.now()): Promise<void> {
    const vorhanden = this.seltenheit !== null;
    if (vorhanden && jetzt - this.geladen < this.frischeMs) return;
    if (!this.laufend) this.laufend = this.lade(redis, jetzt).finally(() => { this.laufend = null; });
    if (vorhanden && !wartetAufFrischenBestand()) {
      this.laufend.catch(() => { /* scheitert das Nachladen, bleibt der alte Bestand stehen */ });
      return;
    }
    return this.laufend;
  }

  private laufend: Promise<void> | null = null;

  private async lade(redis: Redis, jetzt: number): Promise<void> {
    const start = Date.now();
    const schluessel: string[] = [];
    let cursor = '0';
    do {
      const [next, gefunden] = await redis.scan(cursor, 'MATCH', `${LEKTION_PRAEFIX}*`, 'COUNT', BESTAND_SCAN_SCHRITT);
      cursor = next;
      schluessel.push(...gefunden);
    } while (cursor !== '0');

    if (schluessel.length === 0) return; // Lieber die alte Statistik als gar keine.
    // Harte Decke (speicher-wache.ts, Vorfall 21.12.2026): Texte, Wortmengen
    // und Invers-Index liegen je Lektion im Heap.
    const decke = wortbestandDecke();
    if (schluessel.length > decke) schluessel.length = decke;

    // Erstes Laden in diesem Prozess: aus der Plattenkopie, was sie hat
    // (plattenkopie.ts). Dieselbe Kopie wie session_start: gleiche Schluessel,
    // gleiche Rohwerte.
    const erstesLaden = this.seltenheit === null;
    const { werte } = await werteMitKopie(
      redis, LEKTIONS_KOPIE, schluessel,
      async (block) => redis.mget(...block),
      { ersterLauf: erstesLaden, blockGroesse: 500 },
    );
    const texte = new Map<string, string>();
    const leserTexte = new Map<string, string>();
    for (const k of schluessel) {
      const roh = werte.get(k);
      if (!roh) continue;
      try {
        const o = JSON.parse(roh) as Record<string, unknown>;
        const topic = typeof o.topic === 'string' && o.topic
          ? o.topic
          : k.slice(LEKTION_PRAEFIX.length);
        if (topic) {
          texte.set(topic, lektionsText(o));
          leserTexte.set(topic, leserText(o, this.leserMaxZeichen));
        }
      } catch { /* eine kaputte Zeile ist ein Thema fuer doctor, nicht fuer den Recall */ }
    }

    const wortmengen = new Map<string, Set<string>>();
    const invers = new Map<string, string[]>();
    for (const [topic, text] of texte) {
      const menge = new Set([...inhaltsWoerter(text)].map(grobStamm));
      wortmengen.set(topic, menge);
      for (const s of menge) {
        const liste = invers.get(s);
        if (liste) liste.push(topic); else invers.set(s, [topic]);
      }
    }

    this.texte = texte;
    this.leserTexte = leserTexte;
    this.wortmengen = wortmengen;
    this.invers = invers;
    this.seltenheit = new Seltenheit([...texte.values()]);
    this.geladen = jetzt + (Date.now() - start);
  }
}
