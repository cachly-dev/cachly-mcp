/**
 * Woran die Suchbestaende im Arbeitsspeicher haengen (23.12.2026).
 *
 * ── Was gemessen wurde ─────────────────────────────────────────────────────
 *
 * Wortbestand und Bedeutungsbestaende hingen bis heute am Verbindungsobjekt
 * (WeakMap). Lokal ist das richtig: ein Prozess, eine Verbindung je Brain. Im
 * Remote-MCP nicht. Der Pool dort fuehrt eine Verbindung je SCHLUESSEL und
 * baut sie alle 10 Minuten neu (REMOTE_POOL_TTL_MS). Gemessen am echten
 * HTTP-Server (bench/kaltstart-messen.ts, 3.000 Lektionen, 0,5 CPU):
 *
 *   - 11 min Pause, dann wieder gefragt: 7,3 s statt 0,7 s. Der fertige Index
 *     ging mit der abgelaufenen Verbindung verloren.
 *   - Fuenf Agenten mit eigenem Schluessel auf EINEM Brain: jeder baute seinen
 *     eigenen Index, 8 bis 10 s je Erstaufruf, und der Prozess fiel mit
 *     "JavaScript heap out of memory" um, fuer alle Nutzer.
 *
 * ── Was hier steht ─────────────────────────────────────────────────────────
 *
 * Ein Anker je ZUGANG statt je Verbindung. Zwei Verbindungen teilen sich einen
 * Bestand genau dann, wenn sie sich mit denselben Zugangsdaten (Adresse,
 * Benutzer, Kennwort) und demselben Konto-Bereich am selben Speicher anmelden.
 * Das ist die Mandantengrenze: wer dieselben Zugangsdaten hat, liest mit SCAN
 * und GET ohnehin genau dieselben Schluessel. Die Zugangsdaten bekommt nur,
 * wen die API gerade geprueft hat; ein widerrufener Schluessel bekommt keine
 * Verbindung mehr und damit auch keinen Anker. Ein Mitglied (eigener Benutzer)
 * teilt nie mit dem Besitzer.
 *
 * Ohne gebundenes Merkmal (lokal, Tests, unbekannter Zugang) ist der Anker das
 * Verbindungsobjekt selbst: Verhalten wie bisher.
 *
 * Die Verbindung merkt sich nur das MERKMAL, nie den Anker. Sonst hielte jede
 * vergessene Verbindung im Pool ihren Bestand am Leben, und das Verdraengen
 * hier gaebe nichts frei.
 */
import { createHash } from 'node:crypto';
import { speicherKnapp } from './speicher-wache.js';

/** So lange lebt ein Bestand ohne Benutzung. */
export const ANKER_RUHE_MS = 30 * 60_000;
/** Hoechstzahl gleichzeitig gehaltener Zugaenge, der am laengsten ungenutzte geht zuerst. */
export const ANKER_MAX = 64;

export interface ZugangsMerkmale {
  instanzId: string;
  host: string;
  port: number;
  username?: string;
  password?: string;
  mitglied: boolean;
  /** Die Raeume dieser Verbindung; der Konto-Bereich bestimmt, welche Schluessel gelesen werden. */
  raeume?: unknown;
}

/** An aus: `CACHLY_INDEX_TEILEN=0` stellt das alte Verhalten her (ein Bestand je Verbindung). */
export function indexTeilenAn(env: Record<string, string | undefined> = process.env): boolean {
  return env.CACHLY_INDEX_TEILEN !== '0';
}

/**
 * Der Fingerabdruck eines Zugangs. `undefined` ohne Kennwort: dann ist nicht
 * belegt, dass zwei Verbindungen dasselbe duerfen, und jede behaelt ihren
 * eigenen Bestand.
 */
export function zugangsMerkmal(z: ZugangsMerkmale): string | undefined {
  if (!z.password || !z.instanzId) return undefined;
  return createHash('sha256').update(JSON.stringify([
    z.instanzId, z.host, z.port, z.username ?? '', z.password, z.mitglied, z.raeume ?? null,
  ])).digest('hex');
}

interface Eintrag { anker: object; zuletzt: number }
const merkmalJeVerbindung = new WeakMap<object, string>();
/** Einfuegereihenfolge = Reihenfolge der letzten Benutzung. */
const anker = new Map<string, Eintrag>();

/** Bindet eine frisch aufgebaute Verbindung an den Bestand ihres Zugangs. */
export function bindeAnker(verbindung: object, merkmal: string | undefined): void {
  if (!merkmal || !indexTeilenAn()) return;
  merkmalJeVerbindung.set(verbindung, merkmal);
  // Wer nicht mehr fragt, loest auch kein Aufraeumen aus: einmal je Minute
  // nachsehen. Erst ab der ersten Bindung, also nie in Hooks oder lokal.
  if (!aufraeumer) { aufraeumer = setInterval(() => raeumeAnkerAuf(), 60_000); aufraeumer.unref(); }
}
let aufraeumer: ReturnType<typeof setInterval> | undefined;

/** Das Objekt, unter dem die Bestaende dieser Verbindung liegen. */
export function ankerVon(verbindung: object, jetzt = Date.now()): object {
  const merkmal = merkmalJeVerbindung.get(verbindung);
  if (!merkmal) return verbindung;
  const da = anker.get(merkmal);
  const eintrag: Eintrag = { anker: da?.anker ?? {}, zuletzt: jetzt };
  anker.delete(merkmal);
  anker.set(merkmal, eintrag);
  if (!da) raeumeAnkerAuf(jetzt);
  return eintrag.anker;
}

/** Entfernt Abgelaufene und alles ueber ANKER_MAX. */
export function raeumeAnkerAuf(jetzt = Date.now()): void {
  for (const [k, e] of anker) {
    if (jetzt - e.zuletzt < ANKER_RUHE_MS && anker.size <= ANKER_MAX) break;
    anker.delete(k);
  }
}

/**
 * Bei knappem Heap (speicher-wache.ts): die Bestaende aller ANDEREN Zugaenge
 * loslassen. Ohne das blieb der Speicher knapp, solange irgendeine Verbindung
 * im Pool lag, und alle Nutzer suchten bis dahin nur mit Woertern. Wer
 * losgelassen wurde, baut beim naechsten Aufruf neu.
 */
export function gibAndereFrei(verbindung: object): number {
  if (!speicherKnapp()) return 0;
  const eigenes = merkmalJeVerbindung.get(verbindung);
  let frei = 0;
  for (const k of [...anker.keys()]) if (k !== eigenes) { anker.delete(k); frei++; }
  return frei;
}

/** Nur fuer Tests. */
export function ankerZahl(): number { return anker.size; }
export function vergissAnker(): void { anker.clear(); }
