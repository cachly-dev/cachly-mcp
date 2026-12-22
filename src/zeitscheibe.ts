/**
 * Zeitscheiben fuer lange Rechenarbeit im Kaltstart (Vorfall 21.12.2026).
 *
 * ── Was passiert war ───────────────────────────────────────────────────────
 *
 * Live auf node-1 (Brain mit rund 84.000 Schluesseln): die ersten zwei kalten
 * smart_recall je `mcp-http`-Container liefen in die 30-s-Frist
 * (speicher-wache.ts), im Protokoll `[aussetzer] bedeutung-abbruch (Command
 * timed out)`. Der dritte Aufruf antwortete in 3,5 bis 4,7 s. Die Valkey-CPU
 * war es nicht.
 *
 * Die Ursache liegt im Prozess, nicht im Speicher: beim Kaltstart laden alle
 * Bestaende GLEICHZEITIG ueber eine Verbindung (brain.ts, smart_recall). Der
 * Wortbestand zerlegt dabei jeden Eintrag in einem Rutsch — synchron, ohne
 * die Ereignisschleife je freizugeben (`bestandAusDokumenten`, schon bei
 * 3.344 Eintraegen 5,4 bis 6,0 s). ioredis startet die `commandTimeout`-Uhr
 * (8000 ms, index.ts) beim Absenden. Die MGETs der Vektorbestaende waren also
 * laengst unterwegs, ihre Antworten lagen im Socket — gelesen werden konnten
 * sie erst nach der Zerlegung. Dauert die laenger als 8 s, laeuft zuerst die
 * Uhr ab: "Command timed out", der Vektorbestand verwirft alles, und der
 * naechste Aufruf faengt von vorn an.
 *
 * Nachgestellt mit einem lokalen Valkey und 84.000 Schluesseln: die
 * Zerlegung hielt die Schleife 19,3 s am Stueck fest; Vektor-, Zweit- und
 * Eingangsbestand scheiterten alle mit "Command timed out".
 *
 * ── Was hier steht ─────────────────────────────────────────────────────────
 *
 * Eine Zeitscheibe: wer lange rechnet, fragt nach jedem Stueck `faellig()`,
 * und gibt die Schleife frei (`pause()`), sobald die Scheibe um ist. Die
 * Antworten der anderen Bestaende werden dazwischen gelesen, keine Uhr laeuft
 * ab. Die Rechnung selbst bleibt dieselbe.
 */

/** Wie lange eine Scheibe hoechstens am Stueck rechnet (ms). */
export const SCHEIBE_MS = 25;

/** Gibt die Ereignisschleife einmal frei: I/O und Zeitgeber kommen dran. */
export function gibFrei(): Promise<void> {
  return new Promise((r) => setImmediate(r));
}

export class Zeitscheibe {
  private anfang: number;
  /** Wie oft freigegeben wurde — fuer Tests und Zeitmessung. */
  pausen = 0;

  constructor(
    private readonly ms = SCHEIBE_MS,
    private readonly uhr: () => number = () => performance.now(),
  ) {
    this.anfang = this.uhr();
  }

  /** Ist die Scheibe aufgebraucht? */
  faellig(): boolean {
    return this.uhr() - this.anfang >= this.ms;
  }

  /** Gibt frei und beginnt eine neue Scheibe. */
  async pause(): Promise<void> {
    this.pausen++;
    await gibFrei();
    this.anfang = this.uhr();
  }
}
