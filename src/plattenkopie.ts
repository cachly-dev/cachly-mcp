/**
 * Plattenkopie der Bestaende fuer den Kaltstart (11.12.2026).
 *
 * Ein frischer MCP-Prozess laedt jeden Bestand einmal ganz vom Server: rund
 * 3.300 Lektionen fuer die Wortsuche und je rund 3.000 Vektoren fuer
 * Bedeutung, Namen und Zweitmodell. Gemessen am Haupt-Brain (69.466
 * Schluessel): smart_recall kalt 33-34 s, warm 0,9 s. Der Unterschied ist fast
 * nur Datenmenge uebers Internet.
 *
 * Darum legt jeder Bestand nach einem vollen Laden eine Kopie auf die Platte.
 * Der naechste Prozess fuellt sich daraus und holt vom Server nur Schluessel,
 * die die Kopie nicht hat. Die Werte aus der Kopie prueft das naechste
 * Nachladen im Hintergrund. Das ist dieselbe Regel wie bei einem abgelaufenen
 * Bestand im laufenden Prozess (bestand-frische.ts): er antwortet sofort, das
 * Nachladen laeuft nebenher.
 *
 * Eine sofortige Pruefung im Hintergrund war der erste Entwurf. Gemessen am
 * 11.12.2026 machte sie den Kaltstart langsamer (37 bis 53 s): sie lief ueber
 * dieselbe Verbindung wie die Frage, die gerade wartete.
 *
 * Die Deinstallation (`cachly uninstall`) entfernt alle `cachly-kopie-*`-Dateien.
 *
 * Ort und Schutz wie beim Bestand der Einblendung (bestand-datei.ts): eine
 * Datei je Zugang in tmpdir(), Rechte 0600. "Je Zugang" heisst: Instanz,
 * Benutzer, Zugangsart und Konto-Bereich gehen in den Dateinamen ein. Ein
 * Mitglied mit eigenem Konto-Bereich liest nie die Kopie des Besitzers.
 *
 * Aus ist die Kopie:
 *   - im Messmodus (CACHLY_RECALL_NUR_LESEN=1): dort muss jede Frage dieselben
 *     Treffer geben, unabhaengig vom Stand einer Datei;
 *   - mit CACHLY_PLATTENKOPIE=0;
 *   - im Remote-MCP (HTTP-Betrieb), ausser mit CACHLY_PLATTENKOPIE=1;
 *   - fuer Verbindungen ohne bekannten Zugang (Testdoppel, alte Wege).
 */
import { readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { istMehrmandant } from './remote-zugang.js';
import { zugangVon } from './rolle.js';
import { zeitpunkt } from './zeitmessung.js';

/**
 * Kopie aller Lektionen (`cachly:lesson:best:*`, Rohwert = JSON). Seltenheitsbestand
 * und session_start lesen dieselben Schluessel und teilen sie sich.
 */
export const LEKTIONS_KOPIE = 'lektionen';

/** Format der Datei. Eine andere Zahl auf der Platte gilt als "keine Kopie". */
const FORMAT = 1;

/** Aelter als das wird eine Kopie nicht mehr benutzt. */
export const KOPIE_HOECHSTALTER_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Eine Kopie wird hoechstens so oft neu geschrieben. Der Wortbestand baut im
 * laufenden Betrieb jede Minute neu; jedes Mal mehrere MB zu schreiben bringt
 * nichts, weil der naechste Prozess ohnehin im Hintergrund nachprueft.
 */
export const KOPIE_SCHREIB_ABSTAND_MS = 5 * 60 * 1000;

export interface Kopie {
  /** Zeitpunkt des Schreibens. */
  at: number;
  /** Schluessel -> Rohwert, genau wie vom Server gelesen. */
  werte: Record<string, string>;
}

/** Ist die Plattenkopie fuer diesen Prozess eingeschaltet? */
export function kopieAn(): boolean {
  if (process.env.CACHLY_RECALL_NUR_LESEN === '1') return false;
  if (process.env.CACHLY_PLATTENKOPIE === '0') return false;
  // Remote-MCP (setzeMehrmandant; der Betrieb setzt nur PORT, nicht MCP_HTTP_PORT): ein langlebiger Prozess fuer alle Nutzer. Die
  // Kopie spart dort keinen Kaltstart, kostet aber je Bestand einen
  // JSON-Text des GANZEN Bestands im Heap (Lesen und Schreiben) — genau die
  // Spitzen, die am 21.12.2026 zum Heap-Absturz beitrugen. Ausdruecklich
  // CACHLY_PLATTENKOPIE=1 schaltet sie dort wieder an.
  if ((istMehrmandant() || process.env.MCP_HTTP_PORT) && process.env.CACHLY_PLATTENKOPIE !== '1') return false;
  return true;
}

/**
 * Der Teil des Dateinamens, der den Zugang festhaelt, oder undefined, wenn
 * fuer diese Verbindung keine Kopie gefuehrt wird.
 */
export function kopieKennung(redis: unknown): string | undefined {
  if (!kopieAn()) return undefined;
  const z = zugangVon(redis);
  if (!z?.instanceId) return undefined;
  const merkmal = JSON.stringify([z.instanceId, z.access, z.username ?? '', z.raeume?.konto ?? '']);
  return createHash('sha1').update(merkmal).digest('hex').slice(0, 16);
}

/** Wo die Kopie eines Bestands fuer diesen Zugang liegt. */
export function kopiePfad(kennung: string, name: string): string {
  const sauber = name.replace(/[^a-z0-9-]/gi, '-').slice(0, 60);
  return join(tmpdir(), `cachly-kopie-${kennung}-${sauber}.json`);
}

/** Die Kopie, oder null: keine, unlesbar, zu alt, anderes Format, Kopie aus. */
export async function leseKopie(redis: unknown, name: string, jetzt = Date.now()): Promise<Kopie | null> {
  const kennung = kopieKennung(redis);
  if (!kennung) return null;
  try {
    const roh = JSON.parse(await readFile(kopiePfad(kennung, name), 'utf8')) as {
      format?: unknown; at?: unknown; werte?: unknown;
    };
    if (roh.format !== FORMAT || typeof roh.at !== 'number') return null;
    if (jetzt - roh.at > KOPIE_HOECHSTALTER_MS || roh.at > jetzt + 60_000) return null;
    if (!roh.werte || typeof roh.werte !== 'object' || Array.isArray(roh.werte)) return null;
    const werte: Record<string, string> = {};
    for (const [k, v] of Object.entries(roh.werte as Record<string, unknown>)) {
      if (typeof v === 'string') werte[k] = v;
    }
    return { at: roh.at, werte };
  } catch {
    return null;
  }
}

/** Letzter Schreibzeitpunkt je Datei in diesem Prozess. */
const zuletztGeschrieben = new Map<string, number>();

/**
 * Schreibt die Kopie: erst in eine Nebendatei, dann umbenennen. Ein Prozess,
 * der gleichzeitig liest, sieht so die alte oder die neue Datei, nie eine
 * halbe. Bestes Bemuehen: ein Fehler beim Schreiben aendert keine Antwort.
 *
 * Rueckgabe: true, wenn geschrieben wurde.
 */
export async function schreibeKopie(
  redis: unknown,
  name: string,
  werte: Map<string, string> | Record<string, string>,
  opts: { sofort?: boolean; jetzt?: number } = {},
): Promise<boolean> {
  const kennung = kopieKennung(redis);
  if (!kennung) return false;
  const pfad = kopiePfad(kennung, name);
  const jetzt = opts.jetzt ?? Date.now();
  const zuletzt = zuletztGeschrieben.get(pfad);
  if (!opts.sofort && zuletzt !== undefined && jetzt - zuletzt < KOPIE_SCHREIB_ABSTAND_MS) return false;
  zuletztGeschrieben.set(pfad, jetzt);
  const objekt = werte instanceof Map ? Object.fromEntries(werte) : werte;
  // Endung .tmp: bleibt die Nebendatei nach einem Absturz liegen, erkennt
  // die Deinstallation sie trotzdem (uninstall.ts, TMP_DATEI_MUSTER).
  const neben = `${pfad}.${process.pid}.tmp`;
  try {
    await writeFile(neben, JSON.stringify({ format: FORMAT, at: jetzt, werte: objekt }), { mode: 0o600 });
    await rename(neben, pfad);
    return true;
  } catch {
    try { await unlink(neben); } catch { /* war nie da */ }
    return false;
  }
}

/**
 * Holt einen Block Rohwerte. `null` = der Schluessel hat keinen Wert (mehr),
 * `undefined` = die Anfrage fuer diesen Schluessel ist gescheitert.
 */
export type BlockHolen = (block: string[]) => Promise<Array<string | null | undefined>>;

export interface WerteErgebnis {
  werte: Map<string, string>;
  /** Schluessel, deren Wert aus der Kopie stammt (nicht vom Server bestaetigt). */
  ausKopie: Set<string>;
  /** false, wenn Anfragen auch nach einer Wiederholung scheiterten. */
  vollstaendig: boolean;
}

/**
 * Die Rohwerte zu einer Liste von Schluesseln.
 *
 * Erster Lauf eines Bestands in diesem Prozess: was die Plattenkopie hat,
 * kommt aus ihr; vom Server kommt nur der Rest. Jeder spaetere Lauf liest
 * alles vom Server. Die Bestaende laden ohnehin jede Minute im Hintergrund
 * nach (bestand-frische.ts), so wird ein Wert aus der Kopie spaetestens dann
 * gegen den Server geprueft.
 *
 * Gescheiterte Anfragen werden einmal wiederholt. Gemessen am 11.12.2026: Beim
 * Kaltstart laufen alle Bestaende gleichzeitig ueber eine Verbindung, und im
 * Wortbestand fielen 1.046 von 3.344 GETs nach der 8-s-Frist still heraus.
 * Ein unvollstaendiges Ergebnis wird nie als Kopie geschrieben.
 */
export async function werteMitKopie(
  redis: unknown,
  name: string,
  schluessel: string[],
  hole: BlockHolen,
  opts: { ersterLauf: boolean; blockGroesse?: number },
): Promise<WerteErgebnis> {
  const groesse = opts.blockGroesse ?? 100;
  const kopie = opts.ersterLauf ? await leseKopie(redis, name) : null;
  if (kopie) zeitpunkt(`kopie: ${name} gelesen (${Object.keys(kopie.werte).length})`);
  const werte = new Map<string, string>();
  const ausKopie = new Set<string>();
  const holen: string[] = [];
  for (const k of schluessel) {
    const alt = kopie?.werte[k];
    if (alt !== undefined) { werte.set(k, alt); ausKopie.add(k); } else holen.push(k);
  }

  const holeAlle = async (liste: string[]): Promise<string[]> => {
    const gescheitert: string[] = [];
    for (let i = 0; i < liste.length; i += groesse) {
      const block = liste.slice(i, i + groesse);
      // Ein abgelehnter Block (z. B. "Command timed out", Vorfall 21.12.2026)
      // zaehlt wie ein Block ohne Antwort: er wird einmal wiederholt. Bis dahin
      // riss die Ablehnung das GANZE Laden mit, auch alles schon Geholte.
      const antwort = await hole(block).catch((): Array<string | null | undefined> => []);
      for (let j = 0; j < block.length; j++) {
        const w = antwort[j];
        if (w === undefined) gescheitert.push(block[j]);
        else if (w !== null) werte.set(block[j], w);
      }
    }
    return gescheitert;
  };
  let gescheitert = await holeAlle(holen);
  if (gescheitert.length > 0) gescheitert = await holeAlle(gescheitert);
  const vollstaendig = gescheitert.length === 0;

  // Alles vom Server und vollstaendig: Kopie fuer den naechsten Prozess. Der
  // erste Lauf schreibt sofort, spaetere hoechstens alle paar Minuten.
  if (vollstaendig && ausKopie.size === 0) {
    void schreibeKopie(redis, name, werte, { sofort: opts.ersterLauf });
  }
  return { werte, ausKopie, vollstaendig };
}

/** Nur fuer Tests: vergisst, wann zuletzt geschrieben wurde. */
export function vergissSchreibzeiten(): void {
  zuletztGeschrieben.clear();
}
