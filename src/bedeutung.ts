/**
 * Bedeutungsabgleich: die Frage findet die Lektion auch ohne gemeinsame Wörter.
 *
 * ── Warum es das gibt ────────────────────────────────────────────────────────
 *
 * Gemessen am 19.08.2026 an 499 echten Lektionen mit 100 Fragen in Alltags-
 * sprache:
 *
 *   Verfahren            Platz 1   Top 3   MRR
 *   Wörter (bisher)        21 %    33 %   29,3 %
 *   Bedeutung (bge-m3)     40 %    60 %   51,4 %
 *
 * Der Wortabgleich war ausgereizt: nach drei Reparaturen brachten weitere
 * Eingriffe je eine Frage. Der Grund liegt in der Aufgabe, nicht in der
 * Umsetzung. Eine Frage beschreibt ein SYMPTOM, die Lektion eine URSACHE.
 * "Der Deploy hängt beim Bauen" und "No space left on device" teilen kein Wort
 * und meinen dasselbe. Kein Wörterbuch schließt diese Lücke.
 *
 * ── Und es ist SCHNELLER, nicht langsamer ───────────────────────────────────
 *
 * Das war die Überraschung. Am selben Tag gemessen:
 *
 *   Wortabgleich (heute, 499 Lektionen)   788 ms   (Mitte)
 *   Einbettung der Frage (Netzaufruf)     282 ms
 *   Vergleich gegen 494 Vektoren            0 ms   (14 ms im schlechtesten Fall)
 *
 * Der Wortabgleich baut seinen Index bei JEDER Frage neu: alle Datensätze
 * holen, zerlegen, Worthäufigkeiten und Bigramme rechnen. Das wächst linear
 * mit dem Bestand — gemessen 1,6 ms je Lektion und Frage:
 *
 *   Lektionen     50    100    250    499    998   1996
 *   Wartezeit   75ms  156ms  408ms  792ms 1601ms 3185ms
 *
 * Bei 2000 Lektionen sind das 3,2 Sekunden. Die automatische Einblendung hat
 * ein 3-Sekunden-Budget — das erklärt, warum sie nichts liefert
 * (cachly:ambient-recall-blendet-nichts-ein).
 *
 * Der Bedeutungsabgleich kostet dagegen konstant einen Netzaufruf. Er wird
 * nicht langsamer, wenn der Bestand wächst.
 *
 * ── Was das Modul NICHT tut ─────────────────────────────────────────────────
 *
 * Es ersetzt den Wortabgleich nicht. Zwei Gründe:
 *
 *   1. Ohne Netz gibt es keine Einbettung. Der Wortabgleich läuft immer.
 *   2. Gemischt sind die ersten zehn Treffer besser als bei beiden einzeln
 *      (71 % gegen 68 und 47). Wörter finden das wörtlich Genannte, Bedeutung
 *      das sinngemäß Gemeinte.
 */

import { BESTAND_SCAN_SCHRITT } from './scan-schritt.js';
import { schreibeKopie, werteMitKopie } from './plattenkopie.js';
import type { Redis } from 'ioredis';
import { wartetAufFrischenBestand } from './bestand-frische.js';
import { meldeEinmal, VEKTOR_DECKE } from './aussetzer.js';

/** Wo ein Lektionsvektor liegt. Ein Schlüssel je Lektion, neben der Lektion. */
export const VEKTOR_PRAEFIX = 'cachly:lesson:vec:';

/**
 * Wo der Vektor des THEMENNAMENS liegt.
 *
 * Warum getrennt vom Volltextvektor: der Name ist kurz und frageähnlich, der
 * Volltext ist 1376 Zeichen lang. Eine 60-Zeichen-Frage gegen 60 Zeichen zu
 * halten ist symmetrisch, gegen 1376 nicht — der Sortierer bewertet beide
 * deshalb als eigene Merkmale (`naeheText` 1,0 und `naeheThema` 0,6).
 *
 * Gemessen am 19.08.2026: der Name allein findet nur 26 %, im Verbund trägt er
 * verlässlich. Bis zum 20.08. gab es diese Vektoren nur im Messstand
 * (korpus-gross.sicht-c.json), im Produkt nicht — der Sortierer aus
 * rangfolge.ts war deshalb auch gar nicht verdrahtet.
 */
export const NAME_VEKTOR_PRAEFIX = 'cachly:lesson:vecname:';
/** Zweitmodell-Vektoren (ZWEIT_MODELL, rangfolge-stellschrauben.ts) —
 *  gleicher Text wie vec:, anderes Modell. Nie mischen: Vektoren
 *  verschiedener Modelle sind nicht vergleichbar. */
export const ZWEIT_VEKTOR_PRAEFIX = 'cachly:lesson:vec2:';

/**
 * Themen, deren Volltext-Vektor noch fehlt (Karte hcg8neyut0kd Teil c). Der
 * Vermerk steht, bis der Vektor nachweislich geschrieben ist; smart_recall
 * und der Schreibpfad betten von hier nach. EINE Stelle fuer den Namen —
 * vorher stand er in brain.ts und share.ts je als eigene Zeichenkette.
 */
export const VEKTOR_NACHTRAG = 'cachly:vek:nachtrag';

/**
 * Dasselbe fuer Namens- und Zweit-Vektoren (21.10.2026). Bis dahin hatte nur
 * der Volltext-Vektor einen Nachtrag: ein gescheiterter Namens-Vektor fehlte
 * fuer immer, ein Zweit-Vektor heilte nur, solange die Deckung unter
 * ZWEIT_MINDESTDECKUNG lag. Gemessen in der LongMemEval-Probe 21.10.: eine
 * Frage mit 85/89 Namens- und 83/89 Zweit-Vektoren, ohne spaetere Heilung.
 */
export const NAME_VEKTOR_NACHTRAG = 'cachly:vek:nachtrag:name';
export const ZWEIT_VEKTOR_NACHTRAG = 'cachly:vek:nachtrag:zweit';

/** Der Text, aus dem der Namensvektor gebildet wird: Trennzeichen zu Wörtern. */
export function textFuerNamensVektor(topic: string): string {
  return topic.replace(/[:_-]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Vektoren werden als base64 gespeichert, nicht als JSON-Zahlenliste.
 *
 * 1024 Zahlen als JSON sind rund 20 KB je Lektion, als Float32 sind es 4 KB.
 * Bei 500 Lektionen ist das der Unterschied zwischen 10 MB und 2 MB, die bei
 * jedem kalten Start über die Leitung gehen.
 *
 * ── Seit 20.08.2026: int8 statt float32 ────────────────────────────────────
 *
 * Gemessen an diesem Tag: von 23,6 MB im Speicher waren 11,2 MB (47 %)
 * Vektoren — 6,0 MB Lektionsvektoren und 5,2 MB Eingänge. Der Freitarif hat
 * 25 MB. Der Bestand stand bei 94 % und die nächste Lektion wäre an einem
 * Schreibfehler gescheitert.
 *
 * Eine Zahl braucht hier keine 4 Bytes. Die Vektoren sind normiert, alle Werte
 * liegen dicht beieinander, und für den Kosinus zählt die RICHTUNG. Also wird
 * je Vektor eine Skala mitgeschrieben und jede Zahl als ein Byte abgelegt.
 * Aus 4096 Bytes werden 1033 — Faktor 3,96.
 *
 * Warum weiter base64 und nicht roh: rohe Bytes müssten überall als Buffer
 * gelesen werden. Eine einzige Stelle, die weiter Text liest, macht Vektoren
 * still kaputt statt laut. Der base64-Aufschlag von einem Drittel ist billiger
 * als diese Fehlerklasse.
 *
 * ── Aufbau des neuen Formats ───────────────────────────────────────────────
 *
 *   Byte 0     Kennung 0x01
 *   Byte 1–2   uint16 LE — wie viele Zahlen
 *   Byte 3–6   float32 LE — die Skala
 *   ab Byte 7  je Zahl ein int8
 *   danach     Füllbytes, bis die Länge durch 4 geteilt den Rest 1 lässt
 *
 * Die Füllbytes sind kein Schönheitsfehler, sie sind die Unterscheidung: das
 * alte Format ist IMMER durch 4 teilbar (float32), das neue lässt immer den
 * Rest 1. Die Kennung allein würde nicht reichen — ein float32 darf zufällig
 * mit 0x01 anfangen. Zwei unabhängige Merkmale, nicht eines.
 *
 * `entpacke` liest beide Formate. Alte Vektoren bleiben gültig und werden
 * ersetzt, wenn ihre Lektion das nächste Mal geschrieben wird.
 */
const KENNUNG_INT8 = 0x01;
const KOPF_BYTES = 7; // Kennung(1) + Anzahl(2) + Skala(4)

export function packe(vektor: number[]): string {
  let groesstes = 0;
  for (const x of vektor) { const a = Math.abs(x); if (a > groesstes) groesstes = a; }
  // Skala 1 bei einem Nullvektor: dann ist jede Zahl 0 und die Skala egal.
  const skala = groesstes > 0 ? groesstes / 127 : 1;

  let laenge = KOPF_BYTES + vektor.length;
  while (laenge % 4 !== 1) laenge++;

  const b = Buffer.alloc(laenge); // alloc, nicht allocUnsafe: die Füllbytes sollen 0 sein
  b.writeUInt8(KENNUNG_INT8, 0);
  b.writeUInt16LE(vektor.length, 1);
  b.writeFloatLE(skala, 3);
  for (let i = 0; i < vektor.length; i++) {
    const q = Math.round(vektor[i] / skala);
    b.writeInt8(q > 127 ? 127 : q < -127 ? -127 : q, KOPF_BYTES + i);
  }
  return b.toString('base64');
}

export function entpacke(s: string): number[] | null {
  try {
    const b = Buffer.from(s, 'base64');
    if (b.byteLength === 0) return null;

    // Neues Format: Kennung UND Restklasse 1 müssen beide stimmen.
    if (b[0] === KENNUNG_INT8 && b.byteLength % 4 === 1 && b.byteLength > KOPF_BYTES) {
      const anzahl = b.readUInt16LE(1);
      if (anzahl === 0 || KOPF_BYTES + anzahl > b.byteLength) return null;
      const skala = b.readFloatLE(3);
      if (!Number.isFinite(skala)) return null;
      const aus = new Array<number>(anzahl);
      for (let i = 0; i < anzahl; i++) aus[i] = b.readInt8(KOPF_BYTES + i) * skala;
      return aus;
    }

    // Altes Format: reine float32-Folge.
    if (b.byteLength % 4 !== 0) return null;
    const f = new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4);
    return Array.from(f);
  } catch {
    return null;
  }
}

/**
 * Kosinus-Ähnlichkeit zweier Vektoren.
 *
 * Die Länge wird bei JEDEM Aufruf neu gerechnet statt einmal vorher. Das ist
 * absichtlich: gemessen liegt der gesamte Vergleich gegen 494 Vektoren bei
 * 0 ms. Eine Vorberechnung wäre eine zweite Wahrheit über denselben Vektor —
 * und der Gewinn wäre nicht messbar.
 */
export function kosinus(a: number[], b: number[]): number {
  if (a.length !== b.length) return -1;
  let p = 0; let qa = 0; let qb = 0;
  for (let i = 0; i < a.length; i++) { p += a[i] * b[i]; qa += a[i] * a[i]; qb += b[i] * b[i]; }
  return qa && qb ? p / Math.sqrt(qa * qb) : 0;
}

/**
 * Ein Vektor, so kompakt gehalten, wie er im Speicher liegt (21.12.2026).
 *
 * ── Warum es das gibt ──────────────────────────────────────────────────────
 *
 * Am 21.12.2026 fiel `cachly-mcp-http-1` mehrfach mit "JavaScript heap out of
 * memory" (384 MB Heap) um, sobald smart_recall am Remote-MCP gegen das
 * Haupt-Brain lief (69.466 Schluessel, 3.022 Lektionen). Der Grund waren die
 * Bedeutungsbestaende: je Lektion bis zu rund 13 Vektoren (vec, vecname,
 * vec2, bis zu 8 gelernte Pfade, die Fehlertexte), jeder als `number[]` im
 * Heap — 8 Byte je Zahl plus Kopf, gemessen 8,1 KB je 1024er-Vektor mit
 * Rohtext. Bei 3.022 Lektionen sind das um 300 MB, je Verbindung.
 *
 * Gespeichert sind die Vektoren ohnehin als int8 mit einer Skala (`packe`).
 * Hier bleiben sie genau so: ein Int8Array (bzw. Float32Array fuer das alte
 * Format) mit eigenem Speicherblock AUSSERHALB des JS-Heaps, 1 Byte je Zahl.
 * Gerechnet wird mit `q[i] * skala` — exakt dieselbe Zahl, die `entpacke`
 * liefert, in derselben Reihenfolge. Die Naehen sind bitgleich zu vorher
 * (Probe: __tests__/recall-speicher-grenze.test.ts).
 */
export interface Packvektor {
  /** Die Rohbytes, genau wie vom Server gelesen (ohne base64). */
  readonly bytes: Uint8Array;
  /** Die Zahlen: int8 (neues Format) oder float32 (altes Format). */
  readonly q: Int8Array | Float32Array;
  /** Mit ihr wird jede Zahl multipliziert; beim alten Format 1. */
  readonly skala: number;
}

/** Wie `entpacke`, aber ohne die Zahlen in ein `number[]` zu kopieren. */
export function entpackeKompakt(s: string): Packvektor | null {
  try {
    const b = Buffer.from(s, 'base64');
    if (b.byteLength === 0) return null;
    // Eigener Speicherblock: Buffer.from legt kleine Werte in einen geteilten
    // 8-KB-Block; eine Sicht darauf hielte den ganzen Block fest.
    const bytes = new Uint8Array(b.byteLength);
    bytes.set(b);
    if (bytes[0] === KENNUNG_INT8 && bytes.byteLength % 4 === 1 && bytes.byteLength > KOPF_BYTES) {
      const anzahl = b.readUInt16LE(1);
      if (anzahl === 0 || KOPF_BYTES + anzahl > bytes.byteLength) return null;
      const skala = b.readFloatLE(3);
      if (!Number.isFinite(skala)) return null;
      return { bytes, q: new Int8Array(bytes.buffer, KOPF_BYTES, anzahl), skala };
    }
    if (bytes.byteLength % 4 !== 0) return null;
    return { bytes, q: new Float32Array(bytes.buffer, 0, bytes.byteLength / 4), skala: 1 };
  } catch {
    return null;
  }
}

/** Die Zahlen als `number[]` — genau das, was `entpacke` liefern wuerde. */
export function auspacken(v: Packvektor): number[] {
  const aus = new Array<number>(v.q.length);
  if (v.q instanceof Float32Array) { for (let i = 0; i < v.q.length; i++) aus[i] = v.q[i]; return aus; }
  for (let i = 0; i < v.q.length; i++) aus[i] = v.q[i] * v.skala;
  return aus;
}

/** Der Rohwert als base64 — fuer die Plattenkopie. */
export function rohtextVon(v: Packvektor): string {
  return Buffer.from(v.bytes.buffer, v.bytes.byteOffset, v.bytes.byteLength).toString('base64');
}

/**
 * `kosinus(frage, entpacke(roh))`, ohne das `number[]` zu bauen. Dieselben
 * Rechenschritte in derselben Reihenfolge: das Ergebnis ist bitgleich.
 */
export function kosinusKompakt(a: number[], v: Packvektor): number {
  const q = v.q;
  if (a.length !== q.length) return -1;
  let p = 0; let qa = 0; let qb = 0;
  if (q instanceof Float32Array) {
    for (let i = 0; i < a.length; i++) { const bi = q[i]; p += a[i] * bi; qa += a[i] * a[i]; qb += bi * bi; }
  } else {
    const s = v.skala;
    for (let i = 0; i < a.length; i++) { const bi = q[i] * s; p += a[i] * bi; qa += a[i] * a[i]; qb += bi * bi; }
  }
  return qa && qb ? p / Math.sqrt(qa * qb) : 0;
}

/** Sind zwei Rohwerte dieselben Bytes? (Ersetzt den Textvergleich des Bestands.) */
function gleicheBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * Hoechstzahl Vektoren je Bestand (eine Sicht, eine Verbindung). Eine harte
 * Decke gegen ein Brain, das weit groesser ist als alles Gemessene: bei
 * 1 Byte je Zahl sind 60.000 Vektoren zu 1024 Zahlen rund 60 MB ausserhalb
 * des Heaps. Was darueber liegt, bleibt fuer die Bedeutung unsichtbar — die
 * Wortsuche findet es weiter. CACHLY_VEKTOR_MAX setzt sie anders (>= 100).
 */
export function vektorDecke(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env.CACHLY_VEKTOR_MAX);
  return Number.isInteger(n) && n >= 100 ? n : 60_000;
}

/**
 * Der Text, aus dem der Vektor einer Lektion gebildet wird.
 *
 * Bewusst NICHT das rohe JSON: Feldnamen, Zeitstempel und Prüfspuren tragen
 * keine Bedeutung, verbrauchen aber vom Fenster des Einbettungsmodells. Der
 * Dienst kürzt bei rund 2000 Zeichen — gemessen liefern 2000, 4000 und 6000
 * Zeichen denselben Vektor. Was hinten steht, existiert für ihn nicht.
 */
export function textFuerVektor(lektion: Record<string, unknown>): string {
  const s = (v: unknown) => (typeof v === 'string' ? v : '');
  return [s(lektion.topic), s(lektion.what_worked), s(lektion.what_failed)]
    .filter(Boolean).join('\n').slice(0, 2000);
}

/**
 * Ein Vektorbestand, der im Arbeitsspeicher bleibt.
 *
 * Warum: 494 Vektoren sind rund 2 MB. Die bei jeder Frage aus dem Speicher zu
 * holen wäre langsamer als der Wortabgleich, den wir gerade ersetzen — der
 * Gewinn wäre weg, bevor er anfängt.
 *
 * Der MCP-Server läuft lange, also wird einmal geladen und danach nur
 * nachgetragen. Die Prüfung "hat sich etwas geändert" läuft über die ANZAHL
 * der Schlüssel, nicht über ihren Inhalt: eine geänderte Lektion bekommt beim
 * Lernen sofort ihren neuen Vektor geschrieben, und dieser Bestand holt ihn
 * beim nächsten Nachladen.
 */
export class Vektorbestand {
  /** Kompakt, ausserhalb des Heaps (siehe Packvektor); die Rohbytes fuer die Plattenkopie stecken darin. */
  private vektoren = new Map<string, Packvektor>();
  private geladen = 0;
  /** Einmal VOLLSTAENDIG vom Server (bzw. aus der Kopie) geladen. */
  private vollGeladen = false;
  /** Dieser Prozess hat sich schon einmal aus der Plattenkopie gefuellt (oder es versucht). */
  private kopieVersucht = false;
  /** Schluessel mit einem Wert aus der Kopie, den der Server noch nicht bestaetigt hat. */
  private ungeprueft = new Set<string>();
  /** Der Bestand hat sich seit der letzten geschriebenen Kopie geaendert. */
  private kopieVeraltet = false;

  /**
   * @param frischeMs wie lange ein geladener Bestand als frisch gilt
   * @param praefix   welche Sicht — Volltext (Standard) oder Themenname
   *
   * Der Präfix ist ein Parameter und keine zweite Klasse: die Mechanik ist
   * identisch (scannen, in Blöcken holen, entpacken, Gelöschtes vergessen).
   * Zwei Klassen dafür wären zwei Orte, an denen dieselbe Änderung nachgezogen
   * werden müsste.
   */
  constructor(
    private readonly frischeMs = 60_000,
    private readonly praefix: string = VEKTOR_PRAEFIX,
  ) {}

  /** Die Nähe einer Frage zu EINER Lektion. -2, wenn sie keinen Vektor hat. */
  naehe(frage: number[], topic: string): number {
    const v = this.vektoren.get(`${this.praefix}${topic}`);
    return v ? kosinusKompakt(frage, v) : -2;
  }

  /**
   * Der Vektor selbst — für die Rückkopplung, die aus den besten Treffern
   * einen angereicherten Fragevektor baut (`reichereAn`). `null`, wenn die
   * Lektion keinen hat; der Aufrufer filtert das weg.
   */
  rohvektor(topic: string): number[] | null {
    const v = this.vektoren.get(`${this.praefix}${topic}`);
    return v ? auspacken(v) : null;
  }

  get groesse(): number { return this.vektoren.size; }

  /** Hat diese Lektion in DIESER Sicht einen Vektor? (Nur der geladene Bestand.) */
  hat(topic: string): boolean {
    return this.vektoren.has(`${this.praefix}${topic}`);
  }

  /** Alle Themen mit Vektor in dieser Sicht — fuer den Abgleich zweier Sichten. */
  themen(): string[] {
    return [...this.vektoren.keys()].map((k) => k.slice(this.praefix.length));
  }

  /**
   * Lädt fehlende Vektoren nach. Tut nichts, wenn kürzlich geladen wurde.
   *
   * Läuft schon ein Laden, wartet ein zweiter Aufruf darauf, statt ein zweites
   * zu starten. Frisch ist der Bestand ab dem ENDE des Ladens, nicht ab seinem
   * Anfang: bis zum 11.11.2026 stand hier der Startzeitpunkt. Ein Laden über
   * ein langsames Netz dauerte 142 s — der Bestand war beim Fertigwerden schon
   * 82 s abgelaufen, und jeder folgende Aufruf lud alles wieder.
   *
   * Ist ein Bestand da, aber abgelaufen, antwortet er sofort und lädt im
   * Hintergrund nach — ausser im Messmodus (`bestand-frische.ts`). "Da" heisst:
   * EINMAL VOLLSTÄNDIG geladen. Das Laden füllt die Karte Block für Block; ein
   * halb gefüllter erster Bestand (gemessen: 600 von 1.247) ist kein Bestand,
   * auf den eine Frage antworten darf.
   */
  async aktualisiere(redis: Redis, jetzt = Date.now()): Promise<void> {
    if (this.vektoren.size > 0 && jetzt - this.geladen < this.frischeMs) return;
    const vorhanden = this.geladen > 0;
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
    const erstesLaden = !this.kopieVersucht;
    this.kopieVersucht = true;

    const schluessel: string[] = [];
    let cursor = '0';
    do {
      const [next, gefunden] = await redis.scan(cursor, 'MATCH', `${this.praefix}*`, 'COUNT', BESTAND_SCAN_SCHRITT);
      cursor = next;
      schluessel.push(...gefunden);
    } while (cursor !== '0');

    // Erstes Laden: was die Plattenkopie hat, kommt aus ihr (plattenkopie.ts).
    // Spaeter: fehlende Schluessel plus die Werte, die noch aus der Kopie
    // stammen und damit nie gegen den Server geprueft wurden.
    const fehlend = schluessel.filter((k) => !this.vektoren.has(k));
    const zuHolen = erstesLaden ? fehlend : [...fehlend, ...[...this.ungeprueft].filter((k) => this.vektoren.has(k))];
    // Nichts zu holen (der Normalfall im laufenden Betrieb): kein Umweg ueber
    // werteMitKopie, damit das Nachladen so kurz bleibt wie vorher.
    const ergebnis = !erstesLaden && zuHolen.length === 0
      ? { werte: new Map<string, string>(), ausKopie: new Set<string>(), vollstaendig: true }
      : await werteMitKopie(
        redis, this.kopieName, zuHolen,
        async (block) => redis.mget(...block),
        { ersterLauf: erstesLaden },
      );
    if (!erstesLaden) this.ungeprueft.clear();
    let geaendert = 0;
    const decke = vektorDecke();
    let ueberDecke = 0;
    for (const [k, roh] of ergebnis.werte) {
      const v = entpackeKompakt(roh);
      if (!v) continue;
      const alt = this.vektoren.get(k);
      if (alt && gleicheBytes(alt.bytes, v.bytes)) continue;
      // Harte Decke (vektorDecke): ein neuer Schluessel ueber ihr wird nicht
      // mehr aufgenommen. Ein bekannter darf sich weiter aendern.
      if (!alt && this.vektoren.size >= decke) { ueberDecke++; continue; }
      this.vektoren.set(k, v);
      geaendert++;
    }
    if (ueberDecke > 0) {
      meldeEinmal(VEKTOR_DECKE,
        `meaning index capped at ${decke} vectors per view (${ueberDecke} more not loaded); `
        + 'search still finds them by words. Set CACHLY_VEKTOR_MAX to change the cap');
    }
    for (const k of ergebnis.ausKopie) this.ungeprueft.add(k);

    // Gelöschte Lektionen wieder loswerden.
    if (schluessel.length < this.vektoren.size) {
      const da = new Set(schluessel);
      for (const k of [...this.vektoren.keys()]) {
        if (!da.has(k)) { this.vektoren.delete(k); this.ungeprueft.delete(k); geaendert++; }
      }
    }
    // Unvollstaendig (ein Block blieb auch nach der Wiederholung ohne Antwort,
    // Vorfall 21.12.2026): das Geholte BLEIBT — der naechste Aufruf holt nur
    // noch den Rest (`fehlend` oben) —, aber der Bestand gilt nicht als
    // geladen. Ein erstes Laden, das so endet, ist kein Bestand, auf den eine
    // Frage antworten darf: es meldet sich als Fehler, die Frage nimmt die
    // Woerter. Vorher verwarf eine einzige abgelaufene MGET alles Geholte, und
    // jeder kalte Aufruf fing wieder bei null an.
    if (!ergebnis.vollstaendig) {
      if (geaendert > 0) this.kopieVeraltet = true;
      if (!this.vollGeladen) {
        throw new Error(`meaning index still loading (${this.vektoren.size} of ${schluessel.length} vectors)`);
      }
      return;
    }
    // `jetzt` plus die Ladedauer: das Ende des Ladens, auch unter einer Test-Uhr.
    this.geladen = jetzt + (Date.now() - start);
    this.vollGeladen = true;

    // Die Kopie folgt dem Bestand. werteMitKopie schreibt nur, was es selbst
    // geholt hat; hier steht der ganze Bestand, also schreibt der Bestand.
    // Nur aus vollstaendig vom Server bestaetigten Werten.
    if (geaendert > 0) this.kopieVeraltet = true;
    if (this.kopieVeraltet && ergebnis.vollstaendig && this.ungeprueft.size === 0) {
      const roh = new Map<string, string>();
      for (const [k, v] of this.vektoren) roh.set(k, rohtextVon(v));
      void schreibeKopie(redis, this.kopieName, roh, { sofort: erstesLaden })
        .then((geschrieben) => { if (geschrieben) this.kopieVeraltet = false; });
    }
  }

  /** Dateiname der Plattenkopie dieser Sicht. */
  private get kopieName(): string {
    return `vektor${this.praefix}`;
  }

  /**
   * Die ähnlichsten Lektionen zu einem Fragevektor.
   *
   * Zurück kommen die THEMEN, nicht die Schlüssel — der Aufrufer arbeitet mit
   * Themen und soll das Schlüsselformat nicht kennen müssen.
   */
  aehnlichste(frage: number[], anzahl: number): Array<{ topic: string; naehe: number }> {
    const aus: Array<{ topic: string; naehe: number }> = [];
    for (const [k, v] of this.vektoren) {
      aus.push({ topic: k.slice(this.praefix.length), naehe: kosinusKompakt(frage, v) });
    }
    aus.sort((a, b) => (b.naehe - a.naehe) || (a.topic < b.topic ? -1 : a.topic > b.topic ? 1 : 0));
    return aus.slice(0, anzahl);
  }
}

/**
 * Mischt zwei Rangfolgen über die PLATZIERUNG, nicht über die Punktzahl.
 *
 * Punktzahlen aus BM25 und aus einem Kosinus sind nicht vergleichbar: die eine
 * ist nach oben offen, die andere liegt zwischen -1 und 1. Wer sie addiert oder
 * skaliert, wählt unbeabsichtigt einen Gewinner und merkt es nie.
 *
 * Reciprocal Rank Fusion braucht keine gemeinsame Einheit.
 *
 * ── Wie viel Wortabgleich? ──────────────────────────────────────────────────
 *
 * Gemessen am 19.08.2026 an 499 Lektionen mit 100 Fragen:
 *
 *   Wortgewicht   Platz 1   Top 3   Top 10   MRR
 *   0,0 (nur Sinn)   40 %    60 %     68 %   51,4 %
 *   0,1              41 %    63 %     71 %   53,5 %
 *   0,2              42 %    57 %     70 %   52,0 %
 *   0,3              39 %    55 %     71 %   49,0 %
 *   0,4              38 %    51 %     69 %   47,7 %
 *   1,0 (nur Wörter) 21 %    33 %     47 %   29,3 %
 *
 * 0,1 ist auf drei von vier Maßen vorn und überall besser als reine Bedeutung.
 * Wenig Wortabgleich hilft, viel schadet: die Wörter fangen den Fall, in dem
 * jemand eine Fehlermeldung wörtlich einfügt, und stören sonst.
 *
 * Zu 0,2 ist der Abstand bei Platz 1 EINE Frage. Das ist kein Beleg, sondern
 * eine Richtung — wer hier dreht, misst nach.
 */
export const WORT_GEWICHT = 0.1;

export function mischeRangfolgen(
  woerter: string[],
  bedeutung: string[],
  wortGewicht = WORT_GEWICHT,
  k = 60,
): string[] {
  const punkte = new Map<string, number>();
  woerter.forEach((t, i) => punkte.set(t, (punkte.get(t) ?? 0) + wortGewicht / (k + i + 1)));
  bedeutung.forEach((t, i) => punkte.set(t, (punkte.get(t) ?? 0) + (1 - wortGewicht) / (k + i + 1)));
  return [...punkte.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t);
}
