/**
 * Die automatische Einblendung — EIN Kern fuer beide Hook-Wege.
 *
 * ── Warum es diese Datei gibt (08.10.2026) ──────────────────────────────────
 *
 * Bis heute gab es zwei Einblendungen:
 *
 *   Weg 1 (unsere Repo-Fassung, tools/ambient-recall/*.mjs): ganzer Bestand
 *     ungekuerzt von `/export`, auf der Platte vorgehalten, lokal sortiert
 *     (PR #661), die Spitze vom Leser nachgemischt (PR #672), gerahmt (#691).
 *   Weg 2 (was Kunden per `init`/`autopilot` bekommen): der Hook ruft
 *     `cachly ambient-recall`, das rief `smart_recall` mit einem Zeitdeckel
 *     von 3 Sekunden.
 *
 * Gemessen am 08.10.2026 mit 10 echten Fachfragen gegen den Echtbestand:
 * Weg 2 blendete 0 von 10 ein — jede Frage endete genau am 3-s-Deckel
 * (3004 bis 3018 ms). Kunden bekamen also nichts, waehrend wir selbst
 * Weg 1 benutzten. Zwei Wege mit einer Zahl ist der Fehler vom 20.08.2026.
 *
 * Jetzt steht die ganze Logik von Weg 1 HIER. `cachly ambient-recall` ruft
 * sie direkt; tools/ambient-recall/ bekommt sie als gebuendelte Datei
 * (`einblendung-kern.gen.mjs`, erzeugt von scripts/einblendung-kern-buendeln.mjs,
 * bewacht von __tests__/einblendung-kern-abgleich.test.ts) und ist nur noch
 * eine duenne Huelle.
 *
 * ── Was das kostet ──────────────────────────────────────────────────────────
 *
 *   * Je Prompt kein Netzaufruf fuer den Bestand: er liegt auf der Platte.
 *     Ist er aelter als BESTAND_TTL_MS, frischt ein abgekoppelter Nebenlauf
 *     ihn auf; der laufende Prompt wartet nie darauf.
 *   * Ein Netzaufruf je Prompt fuer den Leser, hoechstens LESER_HOOK_ZEITLIMIT_MS.
 *     Antwortet er nicht, bleibt die lokale Ordnung — Rueckfall statt nichts.
 *     Faellt er 3-mal in Folge aus, fragt der Hook ihn 10 Minuten nicht
 *     (Leser-Sicherung, leser-sicherung.ts; Zustand in sicherungsPfad).
 *   * Pro Lektion ANZEIGE_ZEICHEN Zeichen, hoechstens drei Lektionen, 600 Token.
 *
 * Node 18+ (natives fetch/fs). Nur Node-Bordmittel — die gebuendelte Datei
 * laeuft ohne node_modules.
 */

import { readFileSync, existsSync, writeFileSync, statSync, appendFileSync } from 'node:fs';
import { schreibeGanz } from './platten-ablage.js';
import { dirname, join } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { spawn } from 'node:child_process';

import { Einblendbestand, torWoerter, zaehleBelege, type EinblendLektion } from './einblendung-kern.js';
import { heuhaufenText } from './cjk-woerter.js';
import { REGEL_ANFANG } from './stehende-regeln.js';
import { bestandPfad, kurzHash, leseBestand, type BestandDatei } from './bestand-datei.js';
import { rahmeEin, RAHMEN_HINWEIS } from './einblendung-rahmen.js';
import { wohlgeformt } from './kuerzen.js';
import { quittungsZeile } from './quittung.js';
import { darfEingeblendetWerden } from './einblendung-zulassung.js';
import { aktiverRegelBlock, alterAb30, angepinnteRegeln, handeltVon, regelnNachVerdichtung, regelRang, type RegelBlock } from './kritische-regeln.js';
import { istBlossesThema } from './blosses-thema.js';
import { regelBlock, type RegelStand } from './firmenregeln.js';
import { leserText as leserTextZuschnitt } from './seltenheitsbestand.js';
import { mischeMitLeser } from './leser.js';
import { LeserSicherung, dateiSpeicher, frageLeser, type LeserAntwort } from './leser-sicherung.js';
import {
  LESER_TIEFE_EINBLENDUNG,
  LESER_ZEITLIMIT_MS,
  PFAD_EINBLENDUNG_MIN_NAEHE,
  SINN_EINBLENDUNG_PLAETZE,
  SINN_EINBLENDUNG_ZEITLIMIT_MS,
} from './rangfolge-stellschrauben.js';
import { abgeschaltet } from './schalter.js';
import { textListe } from './text-liste.js';
import { merkeGebundene, projektKontext, trenne, type ProjektOrt } from './projekt-bereich.js';
import { merkeStatus } from './status-cache.js';
import { sinnTreffer, lektionsNaehe, type ExportVektor } from './einblendung-sinn.js';
import { ohnePfade, pfadeAusFrage, pfadTreffer, pfadwegWieVorher } from './einblendung-pfad.js';
// Gueltigkeit nach Version (Abhakliste 4.5): Logik und Begruendung in der Datei selbst.
import { stufeEinblendungNachVersion } from './gueltigkeit-version.js';
import {
  ARME,
  BASIS_MIN_BELEGE,
  MERKMAL_KANDIDATEN,
  OHNE_LERNEN,
  entscheide,
  leseArmZaehlung,
  lernEinstellungen,
  lernenAuffrischen,
  merkeEntscheidung,
  neuerSatz,
  sitzungsKennung,
  zugKennung,
  type Entscheidung,
  type Kandidat,
} from './lernen.js';
import { meldeKopf } from './melde-weg.js';

// Alles, was der abhaengigkeitsfreie Hook braucht, reist ueber diese Datei.
export * from './einblendung-kern.js';
export { mischeMitLeser };
export { belohnungMelden, lernenAuffrischen, lernEinstellungen, ARME } from './lernen.js';
// KI-Postfach (03.12.2026): auch der Repo-Hook (tools/ambient-recall) holt die Post.
export { holePostfach } from './postfach.js';

/** Zugangsdaten der Einblendung. */
/** Wo der Bestand liegt: steht seit 05.12.2026 in bestand-datei.ts, der Server schreibt ihn auch. */
export { bestandPfad };

export interface EinblendConfig {
  apiUrl: string;
  jwt: string;
  instanceId: string;
}

/**
 * Wie lange der vorgehaltene Bestand als frisch gilt.
 *
 * Zehn Minuten sind ein Kompromiss, kein Messwert: `/export` liest den ganzen
 * Bestand (gemessen gegen den Echtbestand: 760 Lektionen, 1,6 MB, 0,9 s), das
 * soll nicht im Minutentakt laufen.
 */
export const BESTAND_TTL_MS = 10 * 60 * 1000;

/**
 * Junges Brain (12.10.2026): so lange nach dem ersten Bestand gilt ein Brain
 * als im Aufbau. Probe mit dem echten Plugin an einer frischen Installation:
 * Der erste Treffer speicherte 9 von spaeter 21 Lektionen, weil der Start-
 * Import (startwissen.ts) 25 s bis 200 s braucht — und der Bestand blieb
 * zehn Minuten stehen. Ein Brain im Aufbau wird deshalb oefter und ohne
 * Verzoegerung neu geholt.
 */
export const JUNG_FENSTER_MS = 5 * 60 * 1000;
/** Im Aufbau gilt der Bestand nur so lange als frisch. */
export const BESTAND_TTL_JUNG_MS = 10 * 1000;
/** Zeitdeckel fuer das Neuholen im Aufbau: der Prompt wartet hoechstens so lange. */
export const JUNG_ABRUF_MS = 2000;
/** Ein Brain mit weniger Lektionen ist klein: sein Neuholen kostet fast nichts (ein Export von 50 Lektionen ist rund 100 KB). */
export const KLEIN_LEKTIONEN = 50;
/** Ein kleines Brain ausserhalb des Aufbaus: halbe Minute statt zehn. */
export const BESTAND_TTL_KLEIN_MS = 60 * 1000;

/** Wie lange der Bestand auf der Platte als frisch gilt — und ob ein Veralteter sofort neu geholt wird. */
export interface BestandFrist {
  ttlMs: number;
  /** true: der Prompt holt neu und wartet (hoechstens JUNG_ABRUF_MS). false: alter Stand, Auffrischen im Nebenlauf. */
  sofort: boolean;
}

/**
 * Die Frist fuer einen Bestand, nach Alter des Brains und Zahl der Lektionen.
 *
 *   Aufbau  (erster Bestand juenger als 5 min)  10 s, der Prompt holt neu
 *   klein   (weniger als 50 Lektionen)          60 s, Nebenlauf
 *   sonst                                       10 min, Nebenlauf (wie bisher)
 *
 * `seitMs` ist das Alter des ERSTEN Bestands dieser Instanz auf der Platte.
 */
export function bestandFrist(anzahl: number, seitMs: number): BestandFrist {
  if (seitMs < JUNG_FENSTER_MS) return { ttlMs: BESTAND_TTL_JUNG_MS, sofort: true };
  if (anzahl < KLEIN_LEKTIONEN) return { ttlMs: BESTAND_TTL_KLEIN_MS, sofort: false };
  return { ttlMs: BESTAND_TTL_MS, sofort: false };
}

/** Obergrenze fuer den Abruf, damit ein langsamer Server nie einen Zug aufhaelt. */
export const ABRUF_TIMEOUT_MS = 8000;
/**
 * Dieselbe Grenze im Nebenlauf, auf den niemand wartet: 60 s.
 *
 * Bis 27.12.2026 galten auch dort 8 s. Unter Last braucht der Export eines grossen
 * Brains 8 bis 9,5 s: SessionStart brach ab, jeder Nebenlauf danach ebenso, und der
 * Bestand auf der Platte wurde nicht mehr frisch.
 */
export const NEBENLAUF_ABRUF_MS = 60_000;
/**
 * So lange wartet der Sitzungsstart auf jeden seiner Abrufe, wenn schon ein Bestand auf der Platte
 * liegt (ambient-cli.ts). Danach gilt der, und ein Nebenlauf holt den frischen fuer den naechsten Prompt.
 */
export const START_GEDULD_MS = 2500;
/** Fruehestens so oft darf ein Nebenlauf starten — gegen einen Prozess-Schwarm bei Dauerfehler. */
const NEBENLAUF_SPERRE_MS = 60 * 1000;
/**
 * Wie viel Text je Lektion eingeblendet wird. 120 Zeichen — der entscheidende
 * Satz einer Lektion soll nach Hausregel in den ersten 100 Zeichen von
 * `what_worked` stehen. Wer die Zahl hebt, hebt die Token je Prompt.
 */
export const ANZEIGE_ZEICHEN = 120;

/**
 * Die besten so vielen Kandidaten liest der Leser im Hook: 10, nicht die 25
 * von smart_recall. Bei 25 kam der Leser unter Bau-Last nur in 31,6 % der
 * Prompts binnen 2,5 s, bei 10 in 90,9 % (Zahlen an LESER_TIEFE_EINBLENDUNG
 * in rangfolge-stellschrauben.ts).
 */
export const LESER_TIEFE = LESER_TIEFE_EINBLENDUNG;
/** So viel Text je Kandidat bekommt der Leser (Zuschnitt des Trainings). */
export const LESER_MAX_ZEICHEN = 1500;
/**
 * Zeitlimit des Lesers im Hook — dieselbe Zahl wie im Produkt.
 *
 * Bis zum 08.10.2026 stand hier 1500 ms. Gemessen an dem Tag: der Hausleser
 * braucht fuer 25 Texte 1650 bis 1856 ms auf dem Server (2488/1741/1880 ms beim
 * Client). Mit 1500 ms lief er im Netz-Protokoll unserer eigenen Sitzungen bei
 * 4 von 72 Prompts — die Einblendung war faktisch ohne Leser. Antwortet er
 * auch in 2500 ms nicht, bleibt wie bisher die lokale Ordnung.
 */
export const LESER_HOOK_ZEITLIMIT_MS = LESER_ZEITLIMIT_MS;

/** Wohin das Netz-Protokoll je Prompt geht ("wurde etwas eingeblendet, und warum nicht"). */
export const NETZ_PROTOKOLL = join(tmpdir(), 'cachly-ambient-netlog.jsonl');

// ── Zugangsdaten: erst Umgebung, dann die naechste .mcp.json nach oben ───────
export function resolveConfig(startDir: string = process.cwd()): EinblendConfig {
  const cfg: EinblendConfig = {
    apiUrl: process.env.CACHLY_API_URL || 'https://api.cachly.dev',
    jwt: process.env.CACHLY_JWT || '',
    instanceId: process.env.CACHLY_BRAIN_INSTANCE_ID || '',
  };
  if (cfg.jwt && cfg.instanceId) return cfg;

  let dir = startDir;
  for (let i = 0; i < 8; i++) {
    const p = join(dir, '.mcp.json');
    if (existsSync(p)) {
      try {
        const env = JSON.parse(readFileSync(p, 'utf8'))?.mcpServers?.cachly?.env ?? {};
        cfg.apiUrl = cfg.apiUrl || env.CACHLY_API_URL || 'https://api.cachly.dev';
        cfg.jwt = cfg.jwt || env.CACHLY_JWT || '';
        cfg.instanceId = cfg.instanceId || env.CACHLY_BRAIN_INSTANCE_ID || '';
        if (cfg.jwt && cfg.instanceId) return cfg;
      } catch { /* eine kaputte .mcp.json ist kein Grund, den Zug aufzuhalten */ }
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return cfg;
}

/**
 * Wo die Leser-Sicherung einer Instanz ihren Zustand haelt. Jeder Prompt ist
 * ein eigener Prozess — ohne Datei wuesste der naechste nichts vom letzten.
 */
export function sicherungsPfad(instanceId: string): string {
  return ablage('leser-sicherung', instanceId, 'json');
}

/** Eine Datei je Zweck und Instanz im Temp-Ordner. */
const ablage = (zweck: string, instanceId: string, endung: string): string => join(tmpdir(), `cachly-${zweck}-${kurzHash(instanceId)}.${endung}`);

/**
 * Wo die Bedeutungsvektoren einer Instanz liegen — getrennt vom Bestand, damit
 * dessen Logik (Vorab-Bestand, Frist) unberuehrt bleibt. Geschrieben bei jedem
 * Export mit Vektoren, gelesen je Prompt.
 */
export function vektorPfad(instanceId: string): string {
  return ablage('ambient-vektoren', instanceId, 'json');
}

function schreibeVektoren(instanceId: string, vektoren: Record<string, ExportVektor>): void {
  try {
    schreibeGanz(vektorPfad(instanceId), JSON.stringify({ at: Date.now(), vektoren }));
  } catch { /* bestes Bemuehen: ohne Datei nimmt der Hook den Wortweg */ }
}

/** Vektoren je Thema: ein Objekt, keine Liste. */
const sindVektoren = (x: unknown): x is Record<string, ExportVektor> => !!x && typeof x === 'object' && !Array.isArray(x);

/** Die vorgehaltenen Vektoren, oder null, wenn es keine (lesbaren) gibt. */
export function leseVektoren(instanceId: string): Record<string, ExportVektor> | null {
  try {
    const c = JSON.parse(readFileSync(vektorPfad(instanceId), 'utf8')) as { vektoren?: unknown };
    if (sindVektoren(c?.vektoren)) return c.vektoren;
  } catch { /* keine Datei = kein Bedeutungsweg */ }
  return null;
}

/** Ist der Bedeutungsweg abgeschaltet (CACHLY_EINBLENDUNG_SINN=0/off/aus/false)? */
export function sinnwegAus(): boolean {
  return abgeschaltet('CACHLY_EINBLENDUNG_SINN');
}

/**
 * Der Fragevektor vom Server (POST /api/v1/embed, Suchzeile). Dasselbe Modell,
 * mit dem die Lektionsvektoren gebaut sind. null bei jedem Fehler oder nach
 * dem Zeitlimit — dann bleibt es beim Wortweg.
 */
export async function frageVektorApi(
  cfg: EinblendConfig,
  prompt: string,
  { zeitlimitMs = SINN_EINBLENDUNG_ZEITLIMIT_MS, fetchFn = fetch }: { zeitlimitMs?: number; fetchFn?: typeof fetch } = {},
): Promise<number[] | null> {
  if (!cfg?.jwt || !cfg?.apiUrl || !prompt.trim()) return null;
  try {
    const res = await fetchFn(`${cfg.apiUrl}/api/v1/embed`, {
      method: 'POST',
      headers: {
        ...meldeKopf(cfg.jwt),
        // Suchen vor Schreibenden (api/internal/handler/embed_schlange.go).
        'X-Cachly-Embed-Zweck': 'suche',
      },
      body: JSON.stringify({ text: prompt.slice(0, 2000) }),
      signal: AbortSignal.timeout(zeitlimitMs),
    });
    if (!res.ok) return null;
    const j = await res.json() as { embedding?: unknown };
    return Array.isArray(j?.embedding) && j.embedding.every((x) => typeof x === 'number')
      ? j.embedding as number[]
      : null;
  } catch {
    return null;
  }
}

/** GET /export dieser Instanz. */
export const frageExport = (cfg: EinblendConfig, fristMs: number, holen: typeof fetch = fetch, kopf: Record<string, string> = {}): Promise<Response> =>
  holen(`${cfg.apiUrl}/api/v1/instances/${cfg.instanceId}/export`, {
    headers: { Authorization: `Bearer ${cfg.jwt}`, ...kopf },
    signal: AbortSignal.timeout(fristMs),
  });

/**
 * Den ganzen Bestand vom Server holen — ungekuerzt.
 *
 * `/export` und nicht `/recall`: /recall ist die Zusammenfassung fuers
 * Dashboard (oberste 50, what_worked auf 120 Zeichen, what_failed und context
 * fehlen). Genau diese Kuerzung war der Grund, warum die Einblendung nicht
 * richtig sortieren KONNTE (api/internal/handler/export_handler.go).
 *
 * Rueckgabe: Array der Lektionen, oder null bei jedem Fehler.
 *
 * Eine leere Liste MIT `note` ist ebenfalls null: So antwortet /export, wenn
 * die Instanz nicht laeuft ("instance is not running — nothing could be
 * read", export_handler.go). Das ist kein leeres Brain. Bis zum 14.10.2026
 * ueberschrieb diese Antwort den Bestand auf der Platte mit nichts — auch den
 * Vorab-Bestand, den der Start-Import eines neuen Brains dort ablegt, waehrend
 * seine Instanz noch startet (startwissen-hook.ts).
 */
async function holeVomServer(
  cfg: EinblendConfig,
  { fetchFn, zeitlimitMs }: { fetchFn?: typeof fetch; zeitlimitMs: number },
): Promise<EinblendLektion[] | null> {
  try {
    // X-Cachly-Vektoren (seit 01.12.2026): dazu die Bedeutungsvektoren je
    // Lektion fuer den Bedeutungsweg (einblendung-sinn.ts). Eine Kopfzeile,
    // kein Adresszusatz: Die Adresse bleibt dieselbe, und ein Server ohne den
    // Schalter liefert die Vektoren einfach nicht; dann bleibt es beim Wortweg.
    const res = await frageExport(cfg, zeitlimitMs, fetchFn, { 'X-Cachly-Vektoren': '1' });
    if (!res.ok) return null;
    const j = await res.json() as { lessons?: unknown; note?: unknown; vectors?: unknown; bound_projects?: unknown };
    if (!Array.isArray(j?.lessons)) return null;
    if (j.lessons.length === 0 && typeof j.note === 'string' && j.note) return null;
    if (sindVektoren(j.vectors)) schreibeVektoren(cfg.instanceId, j.vectors);
    merkeGebundene(j.bound_projects, homedir());
    // Der Export reicht die gespeicherten Werte roh durch: als Objekt ODER als
    // JSON-Zeichenkette. Beides annehmen.
    return (j.lessons as unknown[])
      .map((l) => (typeof l === 'string' ? sicherParsen(l) : l))
      .filter((l): l is EinblendLektion => !!l && typeof l === 'object');
  } catch {
    return null;
  }
}

function sicherParsen(s: string): unknown {
  try { return JSON.parse(s); } catch { return null; }
}

/**
 * Woher ein Bestand kommt, der auf die Platte geht:
 *   server     Antwort von /export; ein laufender Vorab-Bestand ergaenzt sie
 *   vorab      die Lektionen des Start-Imports, bevor der Server sie hat
 *   abschluss  der Start-Import ist fertig: der Server-Stand gilt allein
 */
export type BestandArt = 'server' | 'vorab' | 'abschluss';

/**
 * `seit` ist der Zeitpunkt des ERSTEN Bestands dieser Instanz und bleibt bei
 * jedem Neuschreiben stehen. Alte Dateien ohne das Feld gelten als `at`.
 *
 * `vorab` haelt die Lektionen des Start-Imports, solange er laeuft. Warum
 * (14.10.2026, Live-Probe mit 0.10.196): Ein Prompt bei 12 s holte den Stand
 * des Servers mitten im Import — 13 von 30 Lektionen — und ersetzte damit den
 * vollen Vorab-Bestand. Bis der Nebenlauf fertig war, fehlten 17 Lektionen.
 * Jetzt ergaenzt der Vorab-Bestand jeden Server-Stand um die Themen, die dort
 * noch fehlen. Er endet mit dem Abschluss des Imports oder nach
 * JUNG_FENSTER_MS, falls der Nebenlauf nie fertig wird.
 *
 * Rueckgabe: die Lektionen, die jetzt auf der Platte liegen.
 */
function schreibeBestand(pfad: string, lektionen: EinblendLektion[], art: BestandArt = 'server'): EinblendLektion[] {
  const jetzt = Date.now();
  const alt = leseBestand(pfad);
  const seit = alt?.seit ?? jetzt;
  let vorab: EinblendLektion[] | undefined;
  if (art === 'vorab') vorab = lektionen;
  else if (art === 'server' && alt?.vorab && jetzt - seit < JUNG_FENSTER_MS) vorab = alt.vorab;
  const lessons = art === 'server' && vorab ? ergaenzeUmVorab(lektionen, vorab) : lektionen;
  try {
    schreibeGanz(pfad, JSON.stringify({ at: jetzt, seit, lessons, ...(vorab ? { vorab } : {}) }));
  } catch { /* der Zwischenspeicher ist bestes Bemuehen, kein Muss */ }
  return lessons;
}

/** Der Server-Stand plus jede Vorab-Lektion, deren Thema er noch nicht hat. Der Server geht vor. */
export function ergaenzeUmVorab(vomServer: EinblendLektion[], vorab: EinblendLektion[]): EinblendLektion[] {
  const da = new Set(vomServer.map((l) => l.topic));
  return [...vomServer, ...vorab.filter((l) => !da.has(l.topic))];
}

/**
 * Legt einen Bestand ab, bevor der Server ihn liefern kann: die Lektionen, die
 * der Start-Import eines neuen Brains gerade selbst gebaut hat
 * (startwissen-hook.ts). Nur, wenn auf der Platte noch keine Lektion liegt —
 * ein Bestand vom Server geht immer vor. true = geschrieben.
 *
 * Warum (14.10.2026): Live gemessen kam der erste Block ab 11 s. So lange
 * braucht die neue Instanz zum Starten, erst dann nimmt /learn die Lektionen
 * an. Der Nebenlauf kennt sie aber nach rund 0,3 s. Der naechste Prompt liest
 * sie von hier. Bis der Import fertig ist, ergaenzen sie jeden Stand vom
 * Server (schreibeBestand).
 */
export function schreibeVorabBestand(instanceId: string, lektionen: EinblendLektion[]): boolean {
  if (!instanceId || lektionen.length === 0) return false;
  const pfad = bestandPfad(instanceId);
  if ((leseBestand(pfad)?.lessons.length ?? 0) > 0) return false;
  schreibeBestand(pfad, lektionen, 'vorab');
  return true;
}

/**
 * Einen abgekoppelten Nebenlauf starten, der den Bestand auffrischt.
 *
 * `befehl` sind die Argumente fuer `node` — der Weg, auf dem der Nebenlauf
 * dieselbe Funktion mit `force` ruft. Die Repo-Fassung gibt ihr
 * bestand-auffrischen.mjs, die CLI sich selbst mit `ambient-auffrischen`.
 *
 * Die Sperrdatei verhindert einen Prozess-Schwarm, wenn der Server dauerhaft
 * nicht antwortet: hoechstens ein Nebenlauf je NEBENLAUF_SPERRE_MS und Zweck.
 * Der Start-Import (startwissen-hook.ts) nutzt dieselbe Funktion mit eigenem
 * Zweck und `ordner`: er laeuft nicht im Projektordner, denn unter Windows
 * sperrt ein Prozess sein Arbeitsverzeichnis gegen Loeschen und Umbenennen.
 * true = der Nebenlauf ist gestartet.
 */
export function starteNebenlauf(
  cfg: EinblendConfig,
  befehl: string[],
  { zweck = 'ambient-auffrischen', ordner }: { zweck?: string; ordner?: string } = {},
): boolean {
  // Je Zweck eine Sperre: der Start-Import haelt das Auffrischen nicht auf.
  const sperre = ablage(zweck, cfg.instanceId, 'lock');
  try {
    if (existsSync(sperre) && Date.now() - statSync(sperre).mtimeMs < NEBENLAUF_SPERRE_MS) return false;
    writeFileSync(sperre, String(Date.now()), { mode: 0o600 });
  } catch { return false; }

  try {
    const kind = spawn(process.execPath, befehl, {
      detached: true,
      stdio: 'ignore',
      ...(ordner ? { cwd: ordner } : {}),
      env: {
        ...process.env,
        CACHLY_API_URL: cfg.apiUrl,
        CACHLY_JWT: cfg.jwt,
        CACHLY_BRAIN_INSTANCE_ID: cfg.instanceId,
      },
    });
    kind.unref();
    return true;
  } catch {
    // kein Nebenlauf ist kein Fehler: der naechste Prompt versucht es erneut
    return false;
  }
}

export type BestandQuelle = 'nicht-eingerichtet' | 'server' | 'platte' | 'platte-alt' | 'server-nicht-erreichbar';

export interface HoleBestandOptionen {
  /** SessionStart und Nebenlauf: immer frisch holen (Rueckfall: alter Stand auf der Platte). */
  force?: boolean;
  /** Argumente fuer `node`, die den Nebenlauf starten. Fehlt es, wird nicht im Hintergrund aufgefrischt. */
  nebenlauf?: string[];
  /** Zeitdeckel fuer den Abruf, wenn wirklich gewartet werden muss. Vorgabe ABRUF_TIMEOUT_MS, mit `lernen` NEBENLAUF_ABRUF_MS. */
  abrufMs?: number;
  /**
   * Nur der Nebenlauf: mit dem frischen Abruf die Zaehlungen je Arm holen und
   * ruhende Entscheidungen melden (lernen.ts). Nicht beim SessionStart — dort
   * wartet der Mensch aufs Briefing.
   */
  lernen?: boolean;
  /**
   * Nur der Start-Import nach dem letzten /learn: der Server-Stand gilt allein,
   * der Vorab-Bestand endet (schreibeBestand).
   */
  vorabSchliessen?: boolean;
  /** Nur fuer Tests. */
  fetchFn?: typeof fetch;
}

/**
 * Der vorgehaltene Bestand.
 *
 *   force         -> frisch holen; scheitert das oder dauert es laenger als `abrufMs`,
 *                    der alte Stand von der Platte und das Auffrischen im Nebenlauf
 *   frisch genug  -> Platte, 0 ms
 *   zu alt        -> Platte SOFORT, Auffrischen im Nebenlauf
 *   gar nichts da -> einmal warten und holen
 *
 * `quelle` benennt, WOHER der Bestand kam — sonst wird Stille als gruen gebucht.
 */
export async function holeBestand(
  cfg: EinblendConfig,
  {
    force = false, nebenlauf, lernen = false, abrufMs = lernen ? NEBENLAUF_ABRUF_MS : ABRUF_TIMEOUT_MS,
    vorabSchliessen = false, fetchFn,
  }: HoleBestandOptionen = {},
): Promise<{ lessons: EinblendLektion[]; quelle: BestandQuelle; at?: number }> {
  if (!cfg.jwt || !cfg.instanceId) return { lessons: [], quelle: 'nicht-eingerichtet' };
  const pfad = bestandPfad(cfg.instanceId);
  const da = force ? null : leseBestand(pfad);
  const frist = da && fristVon(da);
  if (frist?.frisch) return { lessons: da!.lessons, quelle: 'platte' };

  // Gewartet wird mit `force`, ohne Bestand auf der Platte und im Aufbau des Brains: dort sieht der
  // naechste Prompt sonst wieder den alten Stand. Im Aufbau hoechstens JUNG_ABRUF_MS.
  const warten = !frist || frist.sofort;
  if (warten) {
    // Im Nebenlauf zusaetzlich: Zaehlungen je Arm holen, ruhende Entscheidungen
    // melden (lernen.ts) — parallel, eigener Zeitdeckel, scheitert still.
    const [frisch] = await Promise.all([
      holeVomServer(cfg, { fetchFn, zeitlimitMs: da ? Math.min(abrufMs, JUNG_ABRUF_MS) : abrufMs }),
      lernen ? lernenAuffrischen(cfg, { fetchFn }) : undefined,
    ]);
    if (frisch) return { lessons: schreibeBestand(pfad, frisch, vorabSchliessen ? 'abschluss' : 'server'), quelle: 'server' };
  }
  if (nebenlauf && (force || !warten)) starteNebenlauf(cfg, nebenlauf);
  const alt = force ? leseBestand(pfad) : da;
  return alt
    ? { lessons: alt.lessons, quelle: 'platte-alt', at: alt.at }
    : { lessons: [], quelle: 'server-nicht-erreichbar' };
}

/** Gilt der Bestand noch als frisch, und wartet ein Prompt auf den neuen (bestandFrist)? */
function fristVon(da: BestandDatei): { frisch: boolean; sofort: boolean } {
  const jetzt = Date.now();
  const { ttlMs, sofort } = bestandFrist(da.lessons.length, jetzt - da.seit);
  return { frisch: jetzt - da.at < ttlMs, sofort };
}

/**
 * Gilt der Bestand auf der Platte noch als frisch? Der Nebenlauf fragt das vor dem Export: seit er
 * auch das Firmenwissen holt, startet er oft nur deswegen, und der Export wiegt mehrere MB.
 */
export function bestandIstFrisch(instanceId: string): boolean {
  const da = leseBestand(bestandPfad(instanceId));
  return !!da && fristVon(da).frisch;
}

/** Die Teile, die es gibt, mit einer Leerzeile dazwischen. */
export const untereinander = (...teile: Array<string | null | undefined>): string => teile.filter(Boolean).join('\n\n');

/** Grobe Token-Schaetzung: vier Zeichen je Token. */
export function estimateTokens(str: unknown): number {
  return Math.ceil(String(str).length / 4);
}

/**
 * Eine Lektion als eine Zeile, gekuerzt auf ANZEIGE_ZEICHEN. Eine ausdrueckliche Regel traegt 📌,
 * eine Lektion ab 30 Tagen ihr Alter: ohne beides sah die KI einer Notiz von vor vier Monaten
 * nicht an, dass die Regel daneben von heute ist.
 */
export function renderLesson(l: EinblendLektion, andererBereich = false): string {
  const sev = `${regelRang(l) === 2 ? '📌 ' : ''}${l.severity ? `[${l.severity}] ` : ''}`;
  const what = String(l.what_worked ?? '').replace(/\s+/g, ' ').trim();
  const kurz = what.length > ANZEIGE_ZEICHEN ? `${what.slice(0, ANZEIGE_ZEICHEN)}…` : what;
  // Gueltigkeit nach Version: "gilt fuer next@<15, hier 15.2.0" (nur bei Abweichlern gesetzt).
  const vh = typeof l.versionshinweis === 'string' ? ` [${l.versionshinweis}]` : '';
  const ort = geltungsort(l);
  return `- ${sev}${l.topic}${alterAb30(l)}${vh}${ort && ` [${ort}]`}${andererBereich ? ` · ${ANDERER_BEREICH}` : ''}: ${kurz}`;
}

/** So heisst eine Lektion, die nur Worte mit der Frage teilt (ANDERER_BEREICH_ANTEIL). */
export const ANDERER_BEREICH = 'other scope';

/**
 * Der Ordner, in dem die Lektion spielt: der gemeinsame Anfang ihrer `file_paths`, '' ohne einen. Zwei aehnliche Regeln
 * fuer `src/billing` und `src/reports` sind damit auseinanderzuhalten. Absolute Pfade nennen Benutzernamen und bleiben weg.
 */
export function geltungsort(l: EinblendLektion): string {
  const ordner = textListe(l.file_paths).map((p) => p.replace(/\\/g, '/').replace(/^\.\//, '')).filter((p) => !/^(?:\/|~|[a-z]:)/i.test(p)).map((p) => p.split('/').slice(0, -1));
  const erster = ordner[0] ?? [];
  const n = erster.findIndex((teil, i) => ordner.some((o) => o[i] !== teil));
  const pfad = erster.slice(0, n < 0 ? undefined : n).join('/');
  return pfad.length <= 40 ? pfad : '';
}

export interface AuswahlOptionen {
  /** Tor: so viele verschiedene Frageworte muss eine Lektion enthalten. */
  minBelege?: number;
  topK?: number;
  tokenBudget?: number;
}

export interface Auswahl {
  lessons: EinblendLektion[];
  /** Die unter `lessons`, die nur Worte mit der Frage teilen. Sie bleiben an ihrem Platz und werden beschriftet. */
  andere?: ReadonlySet<EinblendLektion>;
  tokens: number;
  topScore: number;
  belege: number;
}

const LEER: Auswahl = { lessons: [], tokens: 0, topScore: 0, belege: 0 };

/** Ein sortierter Kandidat; `leser` ist der Punkt des Lesers, wenn er ihn gelesen hat. */
export interface Geordnet {
  lektion: EinblendLektion;
  punkte: number;
  belege: number;
  leser?: number;
  /** Naehe aus dem Bedeutungsweg (einblendung-sinn.ts), wenn die Lektion von dort kam. */
  sinn?: number;
}

/** So viele Plaetze haben passende Regeln je Prompt, zusaetzlich zu den Lektionen. */
export const REGEL_PLAETZE = 2;
/**
 * Eine Regel ueber dem Tor passt zur Frage, wenn ein Frage-Wort in ihrem Namen steht (handeltVon), wenn
 * sie aus dem Bedeutungsweg kommt oder mindestens diesen Anteil der Punkte des besten Wort-Treffers
 * hat. Gemessen am 27.12.2026 an 499 Lektionen und 100 Fragen, 10 % der Lektionen zur Regel
 * erklaert (npm run bench:regeln). Ohne eigene Plaetze stand die richtige Regel bei 31 % der Fragen da:
 *
 *   Bedingung               richtige Regel gezeigt   fremde Regelzeilen je Frage
 *   keine (nur das Tor)     46 %                     1,80
 *   Punkte ab 0,5           43 %                     0,88
 *   Punkte ab 0,6 oder Name 47 %                     0,88
 *   nur Name                44 %                     0,42
 */
export const REGEL_MIN_ANTEIL = 0.6;

/**
 * Unter diesem Anteil der besten Punkte heisst ein Treffer "other scope", aber nur, wenn eine andere der gezeigten Lektionen
 * die Frage schon im Namen traegt: Dann gibt es eine zustaendige, und diese hier teilt nur Worte mit ihr.
 *
 * Warum (27.12.2026): Die sechs Fehler in Messlauf 5 (bench/agenten-checker) kamen nicht von einer fehlenden Regel. Der Agent
 * mischte eine aehnliche hinein: die Kalenderwochen-Regel der Berichte in den Pfad fuer Anhaenge.
 *
 * Eingestellt an 19 gestanzten Aufgaben und den 50 ungeraden Fragen des echten Bestands (falsch beschriftete richtige / beschriftete
 * andere, je Satz):
 *   kein Frage-Wort im eigenen Namen, wie bei den Regeln   0/19  31/38   8/20  69/130   nimmt der richtigen oft das Gewicht
 *   dieser Weg, 0,7                                        0/19  30/38   0/20   5/130
 */
const ANDERER_BEREICH_ANTEIL = 0.7;

/** Die Punkte des besten Wort-Treffers. Treffer aus dem Bedeutungsweg messen auf einer anderen Skala. */
const besteWortpunkte = (liste: Geordnet[]): number => Math.max(0, ...liste.map((x) => (x.sinn === undefined ? x.punkte : 0)));

/** Die passenden Regeln unter den Kandidaten (angepinnteRegeln). Keine, die fuer andere Versionen gilt. */
function regelnAus(frage: string, kandidaten: Geordnet[]): Geordnet[] {
  const beste = besteWortpunkte(kandidaten);
  const worte = torWoerter(frage);
  return angepinnteRegeln(
    stufeEinblendungNachVersion(kandidaten),
    (x) => x.lektion,
    (x) => !x.lektion.versionshinweis
      && (x.sinn !== undefined || x.punkte >= REGEL_MIN_ANTEIL * beste || handeltVon(x.lektion, worte)),
    REGEL_PLAETZE,
  );
}

/**
 * Die Lektionen fuer die Ausgabe: passende Regeln zuerst, dahinter die `topK` der Rangfolge wie
 * bisher. Regeln verdraengen nichts, und nichts verdraengt sie: `kandidaten` ist alles ueber dem
 * Tor, auch was der Arm (lernen.ts) oder die Plaetze des Bedeutungswegs aussortiert haben.
 * Exportiert fuer den Messstand (bench/regel-vorrang-messen.ts).
 */
export function waehleAus(frage: string, sortiert: Geordnet[], topK: number, tokenBudget: number, kandidaten = sortiert): Auswahl {
  const regeln = regelnAus(frage, kandidaten);
  if (sortiert.length + regeln.length === 0) return { ...LEER };
  const gewaehlt: EinblendLektion[] = [];
  let verbraucht = 0;
  // Gueltigkeit nach Version: Lektionen, die nicht zu den Versionen dieses
  // Projekts passen, stehen hinten und tragen einen Hinweis. Ohne `gilt_fuer`
  // unter den Kandidaten: dieselbe Liste, kein Dateizugriff.
  sortiert = stufeEinblendungNachVersion(sortiert);
  const themen = new Set(regeln.map((x) => x.lektion.topic));
  const spitze = sortiert[0] ?? regeln[0];
  const beste = besteWortpunkte(sortiert);
  const worte = torWoerter(frage);
  // Hat der Leser gelesen und die Lektion in seine obere Haelfte gesetzt, wiegt das mehr als die Wortpunkte.
  const gelesen = sortiert.flatMap((x) => x.leser ?? []);
  const leserMitte = (Math.min(...gelesen) + Math.max(...gelesen)) / 2;
  const leserHoch = (x: Geordnet) => x.leser !== undefined && x.leser >= leserMitte;
  const andere = new Set<EinblendLektion>();
  const auswahl = [...regeln, ...sortiert.slice(0, topK).filter((y) => !themen.has(y.lektion.topic))];
  const zustaendig = auswahl.some((x) => zaehleBelege(worte, heuhaufenText(String(x.lektion.topic ?? '').replace(REGEL_ANFANG, ''))) > 0);
  for (const x of auswahl) {
    const t = estimateTokens(renderLesson(x.lektion));
    if (verbraucht + t > tokenBudget) break;
    gewaehlt.push(x.lektion);
    if (zustaendig && x !== spitze && x.sinn === undefined && x.punkte < ANDERER_BEREICH_ANTEIL * beste && !leserHoch(x)) andere.add(x.lektion);
    verbraucht += t;
  }
  return {
    lessons: gewaehlt,
    andere,
    tokens: verbraucht,
    // Die Punktzahl ist nur INNERHALB dieses Aufrufs vergleichbar.
    topScore: Math.round(spitze.punkte * 100) / 100,
    belege: spitze.belege,
  };
}

/**
 * Die Lektionen fuer einen Prompt auswaehlen — ohne Leser.
 *
 *   TOR       — `belege` zaehlt, wie viele verschiedene Frageworte im Text der
 *               Lektion vorkommen. Unter `minBelege` wird nichts eingeblendet.
 *   ORDNUNG   — `Einblendbestand.sortiere` (Wortsuche + Seltenheit).
 */
export function selectRelevant(
  prompt: string,
  lessons: EinblendLektion[],
  { minBelege = 2, topK = 3, tokenBudget = 600 }: AuswahlOptionen = {},
): Auswahl {
  if (!Array.isArray(lessons) || lessons.length === 0) return { ...LEER };
  if (torWoerter(prompt).length === 0) return { ...LEER };
  const sortiert = new Einblendbestand(lessons).sortiere(prompt).filter((x) => x.belege >= minBelege);
  if (sortiert.length === 0) return { ...LEER };
  return waehleAus(prompt, sortiert, topK, tokenBudget);
}

// ── Der Leser fuer die Einblendung ───────────────────────────────────────────
//
// Dieselbe Mischung wie im MCP-Server (leser.ts): die besten `tiefe`
// Kandidaten der lokalen Sortierung liest der Leser-Endpunkt (POST
// /api/v1/rerank, mit Instanz-Kennung — die API entscheidet, welcher Leser
// liest), Hauspunkt und Leserpunkt werden je auf 0..1 gespreizt und 1:1
// addiert. Alles hinter `tiefe` behaelt seine Ordnung.

/** Der Text, den der Leser je Lektion sieht. */
export function leserText(l: EinblendLektion): string {
  return leserTextZuschnitt(l as Record<string, unknown>, LESER_MAX_ZEICHEN);
}

/**
 * Der Leser fuer einen Prompt — hinter der Leser-Sicherung dieser Instanz.
 * `uebersprungen` heisst: die Sicherung ist offen, es gab keinen Netzaufruf.
 */
export async function leserAnfrageApi(
  cfg: EinblendConfig,
  prompt: string,
  texte: string[],
  { zeitlimitMs = LESER_HOOK_ZEITLIMIT_MS, fetchFn }: { zeitlimitMs?: number; fetchFn?: typeof fetch } = {},
): Promise<LeserAntwort> {
  if (!cfg?.jwt || !cfg?.instanceId || texte.length === 0 || abgeschaltet('CACHLY_LESER')) return { art: 'ohne' };
  const sicherung = new LeserSicherung(dateiSpeicher(sicherungsPfad(cfg.instanceId)));
  return frageLeser({
    url: `${cfg.apiUrl}/api/v1/rerank`,
    jwt: cfg.jwt,
    frage: prompt,
    texte,
    instanceId: cfg.instanceId,
    zeitlimitMs,
    fetchFn,
  }, sicherung);
}

/** Wie leserAnfrageApi, aber `null` fuer jede Antwort ohne Punkte. */
export async function leserPunkteApi(
  cfg: EinblendConfig,
  prompt: string,
  texte: string[],
  optionen: { zeitlimitMs?: number; fetchFn?: typeof fetch } = {},
): Promise<{ scores: number[]; provider: string; ms: number } | null> {
  const a = await leserAnfrageApi(cfg, prompt, texte, optionen);
  return a.art === 'punkte' ? { scores: a.scores, provider: a.provider, ms: a.ms } : null;
}

export interface AuswahlMitLeser extends Auswahl {
  /**
   * Wer die Spitze gemischt hat: der Anbieter ('tei', der eigene Dienst), wenn der
   * Leser geantwortet hat. 'uebersprungen': die Leser-Sicherung war offen,
   * der Leser wurde nicht gefragt. 'aus': nicht gefragt (abgeschaltet, nichts
   * zu lesen) oder gefragt ohne brauchbare Antwort.
   */
  leser: string;
  leserMs: number;
}

interface Ordnung {
  /** Alle Kandidaten ueber dem Tor, die besten `tiefe` vom Leser nachgemischt. */
  sortiert: Geordnet[];
  leser: string;
  leserMs: number;
}

/**
 * Sortieren, Tor, Leser — ohne Auswahl. Die Auswahl (wie viele, welches Tor)
 * trifft der Aufrufer; promptEinblendung tut das je Arm (lernen.ts).
 */
async function ordneMitLeser(
  prompt: string,
  lessons: EinblendLektion[],
  cfg: EinblendConfig,
  { minBelege, tiefe, zeitlimitMs, fetchFn }: { minBelege: number; tiefe: number; zeitlimitMs: number; fetchFn?: typeof fetch },
): Promise<Ordnung> {
  // Ohne Lektionen oder ohne ein Wort, das zaehlt ("danke"), wird der Bestand gar nicht erst gebaut.
  let sortiert: Geordnet[] = lessons.length && torWoerter(prompt).length
    ? new Einblendbestand(lessons).sortiere(prompt).filter((x) => x.belege >= minBelege)
    : [];
  let leserArt = 'aus';
  let leserMs = 0;
  if (sortiert.length > 1 && tiefe > 0) {
    const kopf = sortiert.slice(0, tiefe);
    const rest = sortiert.slice(tiefe);
    const antwort = await leserAnfrageApi(cfg, prompt, kopf.map((x) => leserText(x.lektion)), { zeitlimitMs, fetchFn });
    if (antwort.art === 'punkte') {
      const neu = mischeMitLeser(kopf.map((x) => x.punkte), antwort.scores, 1.0);
      sortiert = [...neu.map((i) => ({ ...kopf[i], leser: antwort.scores[i] })), ...rest];
      leserArt = antwort.provider;
      leserMs = antwort.ms;
    } else if (antwort.art === 'uebersprungen') {
      leserArt = 'uebersprungen';
    }
  }
  return { sortiert, leser: leserArt, leserMs };
}

/**
 * Wie selectRelevant, aber die besten `tiefe` werden vom Leser neu gemischt.
 * Antwortet der Leser nicht binnen `zeitlimitMs`, bleibt die lokale Ordnung.
 */
export async function selectRelevantMitLeser(
  prompt: string,
  lessons: EinblendLektion[],
  cfg: EinblendConfig,
  {
    minBelege = 2, topK = 3, tokenBudget = 600, tiefe = LESER_TIEFE,
    zeitlimitMs = LESER_HOOK_ZEITLIMIT_MS, fetchFn,
  }: AuswahlOptionen & { tiefe?: number; zeitlimitMs?: number; fetchFn?: typeof fetch } = {},
): Promise<AuswahlMitLeser> {
  const o = await ordneMitLeser(prompt, lessons, cfg, { minBelege, tiefe, zeitlimitMs, fetchFn });
  return { ...waehleAus(prompt, o.sortiert, topK, tokenBudget), leser: o.leser, leserMs: o.leserMs };
}

// ── Die fertigen Einblendungen ───────────────────────────────────────────────

/** Der Text, den Claude Code je Prompt einblendet — oder '' fuer "nichts". */
export function promptKontext(a: Auswahl): string {
  if (!a.lessons.length) return '';
  const body = a.lessons.map((l) => renderLesson(l, a.andere?.has(l))).join('\n');
  const regel = (a.lessons.some((l) => regelRang(l) === 2) ? ' 📌 = active rule, it wins over older notes.' : '')
    + (a.andere?.size ? ` "${ANDERER_BEREICH}" = shares words, but is about something else: do not mix it into this task.` : '');
  return `🧠 Cachly Brain — relevant lessons for this task (auto-recall, ${a.lessons.length}):${regel}\n` +
    `${rahmeEin(body)}\n(ambient-recall · ~${a.tokens} tokens · match score ${a.topScore})`;
}

/** Wie viele Lektionen das Sitzungs-Briefing zeigt. */
export const SITZUNG_TOP_N = 5;

/**
 * Das Sitzungs-Briefing: die ausdruecklichen Regeln dieses Brains, dann die meistgenutzten
 * Lektionen, ohne Changelog-Rauschen (blosse Kategorie-Themen wie "deploy:" oder "auto:*",
 * deren what_worked ein Code-Klumpen ist). Leer, wenn der Bestand leer ist.
 */
export function sitzungsKontext(alle: EinblendLektion[], regeln?: RegelStand | null): string {
  return briefing(alle, regeln, aktiverRegelBlock(alle));
}

/**
 * Das Briefing je Startquelle. Nach /compact (source "compact") stehen im Regelblock auch die
 * kritischen Lektionen. Bei startup, resume, clear und allen anderen Quellen ist die Ausgabe
 * zeichengleich mit sitzungsKontext.
 */
export function sitzungsKontextFuerQuelle(
  alle: EinblendLektion[],
  regeln: RegelStand | null | undefined,
  source?: string,
): string {
  return source === 'compact' ? briefing(alle, regeln, regelnNachVerdichtung(alle)) : sitzungsKontext(alle, regeln);
}

/** Firmenregeln (firmenregeln.ts) zuerst und ausserhalb jedes Lektionsrahmens, dann Regeln, dann Lektionen. */
function briefing(alle: EinblendLektion[], regeln: RegelStand | null | undefined, block: RegelBlock): string {
  return untereinander(regelBlock(regeln ?? null), block.text, sitzungsLektionen(alle, block.themen));
}

/** `schonGezeigt`: Themen, die im Regelblock stehen. Sie kommen hier nicht noch einmal. */
function sitzungsLektionen(alle: EinblendLektion[], schonGezeigt: ReadonlySet<unknown>): string {
  // Eine beim Speichern als verdaechtig markierte Lektion kommt nicht von selbst in den
  // Kontext (verdacht-marke.ts). Dieselbe Regel wie in Einblendbestand, hier fuers Briefing:
  // auch nur Teamweites (12.11.2026), der Hook weiss nicht, wer fragt.
  // Post kommt ueber den 📬-Block, nie als Lektion (postfach-thema.ts, Welle B).
  const lessons = alle.filter((l) => darfEingeblendetWerden(l));
  if (!lessons.length) return '';
  const sinnvoll = lessons.filter((l) => {
    const topic = String(l.topic ?? '');
    if (/^auto:/.test(topic)) return false;
    if (istBlossesThema(topic)) return false;
    return true;
  });
  const top = (sinnvoll.length ? sinnvoll : lessons)
    .filter((l) => !schonGezeigt.has(l.topic))
    .sort((a, b) => (Number(b.recall_count) || 0) - (Number(a.recall_count) || 0))
    .slice(0, SITZUNG_TOP_N);
  if (!top.length) return '';
  const body = top.map((l) => renderLesson(l)).join('\n');
  // 03.11.2026 (plugin-briefing-claims-proven-reuse-on-empty-brain): "proven reuse" nur,
  // wenn eine der gezeigten Lektionen wirklich schon abgerufen wurde. Ein frisches Brain
  // hat nur Starter-Lektionen mit recall_count 0.
  const bewaehrt = top.some((l) => (Number(l.recall_count) || 0) > 0);
  // 17.11.2026: Lektionen aus der Git-Historie des Projekts (Start-Import, source
  // brain_from_git) hiessen hier "not yet from your project" — dabei stammen sie genau
  // daher. Die KI las sie so als allgemeine Tipps.
  const ausGit = !bewaehrt && top.some((l) => l.source === 'brain_from_git'
    || (Array.isArray(l.tags) && l.tags.includes('git-history')));
  const [kopf, herkunft] = bewaehrt ? ['Top by proven reuse', '$&']
    : ausGit ? ["From this project's git history (not reused yet)", "Notes drawn from this project's git history."]
      : ['Starter tips (not yet from your project)', 'General starter notes, not yet from your project.'];
  // `$&` laesst den ersten Satz des Hinweises, wie er ist ("Stored notes from earlier sessions.").
  const hinweis = RAHMEN_HINWEIS.replace(/^.*?\./, herkunft);
  return `🧠 Cachly Brain — ambient recall active (${lessons.length} lessons). ` +
    `${kopf}:\n${rahmeEin(body, hinweis)}\n` +
    `(Relevant lessons for each task are auto-injected per prompt. ~${estimateTokens(body)} tokens.)`;
}

/**
 * Die JSON-Antwort, die Claude Code von einem Hook erwartet. '' = nichts beitragen.
 *
 * `systemMessage` ist die Quittung fuer den MENSCHEN (quittung.ts): Claude Code zeigt das Feld im Chat,
 * das Modell bekommt es nicht. Leer = das Feld fehlt, die Antwort bleibt wie bisher.
 */
export function hookAusgabe(event: string, additionalContext: string, systemMessage: string = ''): string {
  if (!additionalContext) return '';
  return JSON.stringify({
    ...(systemMessage ? { systemMessage: wohlgeformt(systemMessage) } : {}),
    hookSpecificOutput: { hookEventName: event, additionalContext: wohlgeformt(additionalContext) },
  });
}

export interface PromptEinblendungOptionen {
  /** Argumente fuer `node`, die den Nebenlauf starten (siehe starteNebenlauf). */
  nebenlauf?: string[];
  /** Zeitdeckel fuer den Bestandsabruf, falls noch nichts auf der Platte liegt. */
  abrufMs?: number;
  /** false: ohne Leser sortieren (z. B. vor jedem Edit, wo jede Sekunde zaehlt). */
  leser?: boolean;
  /** Sitzungskennung fuers Netz-Protokoll. */
  session?: string | null;
  /** Protokollzeile schreiben (Vorgabe: ja). */
  protokoll?: boolean;
  /**
   * Hook-Ereignis. Gelernt (Kontrollgruppe, Arme) wird nur bei
   * 'UserPromptSubmit' — vor einem Edit (PreToolUse) bleibt alles wie bisher.
   */
  ereignis?: string;
  /** Welcher Editor fragt ('claude', 'cursor', 'copilot', 'codex', 'gemini', ...). */
  editor?: string;
  /** false: ohne Lernen (Arm 0, keine Kontrollgruppe). Sonst entscheidet die Umgebung (lernen.ts). */
  lernen?: boolean;
  /** Das Projekt dieser Sitzung: Lektionen anderer Projekte bleiben draussen (projekt-bereich.ts). */
  ort?: ProjektOrt;
  /** Gesetzt, wenn der Anker faellig ist: in Editoren, die ein Verdichten nicht melden (anker.ts). */
  anker?: (lektionen: EinblendLektion[]) => { text: string };
  /** Nur fuer Tests. */
  fetchFn?: typeof fetch;
}

export interface PromptEinblendung {
  /** Fertiger Einblendetext oder ''. */
  kontext: string;
  /** Die Quittung fuer den Menschen (quittung.ts); '' wenn nichts eingeblendet wurde (auch in der Kontrollgruppe). */
  quittung: string;
  auswahl: AuswahlMitLeser;
  quelle: BestandQuelle;
  bestand: number;
  /** Wie entschieden wurde (lernen.ts). `kontrolle`: berechnet, nicht gezeigt. */
  entscheidung: Entscheidung;
}

/** Je Thema der erste Eintrag. */
function einmalJeThema(liste: Geordnet[]): Geordnet[] {
  const gesehen = new Set<unknown>();
  return liste.filter((x) => !gesehen.has(x.lektion.topic) && gesehen.add(x.lektion.topic));
}

const aufTausendstel = (n: number): number => Math.round(n * 1000) / 1000;

/** Die Kandidaten, die gemerkt werden: die besten MERKMAL_KANDIDATEN und jeder ausgewaehlte. */
function kandidatenFuer(sortiert: Geordnet[], ausgewaehlt: EinblendLektion[]): Kandidat[] {
  return sortiert.map(({ lektion, punkte, belege, leser }, rang) => ({
    thema: String(lektion.topic ?? ''),
    rang,
    punkte: aufTausendstel(punkte),
    belege,
    leser: Number.isFinite(leser) ? aufTausendstel(leser!) : null,
    gezeigt: ausgewaehlt.includes(lektion),
  })).filter(({ rang, gezeigt }) => rang < MERKMAL_KANDIDATEN || gezeigt);
}

/**
 * Die vorderen Plaetze aus Pfad-Nominierten und Bedeutungsweg. Nominierte stehen vorn. Liegt mit `teilen` eine Lektion ausserhalb
 * der genannten Datei naeher an der Frage als jede Nominierte, steht sie davor: Eine Frage nennt oft eine Datei und meint etwas
 * anderes. Die Datei behaelt ihre `plaetze`, der zusaetzliche kommt aus der Wortliste.
 */
function pfadUndSinn(nominiert: Geordnet[], nachSinn: Geordnet[], plaetze: number, teilen: boolean): Geordnet[] {
  const themen = new Set(nominiert.map((x) => x.lektion.topic));
  const [a, b] = [nominiert[0], nachSinn[0]];
  if (teilen && a && b && !themen.has(b.lektion.topic) && (b.sinn ?? -2) > (a.sinn ?? -2)) return [b, ...nominiert.slice(0, plaetze)];
  return [...nominiert, ...nachSinn.filter((x) => !themen.has(x.lektion.topic))].slice(0, plaetze);
}

/**
 * Der ganze Weg je Prompt: Bestand holen, sortieren, Leser, Tor, Rahmen.
 * Beide Hooks (Repo-Fassung und `cachly ambient-recall`) rufen GENAU diese
 * Funktion — es gibt keinen zweiten Weg.
 *
 * Seit 12.10.2026 mit Lernen (lernen.ts): ein Arm bestimmt Tor und Zahl der
 * Lektionen (Arm 0 = der Stand davor), ein kleiner Anteil ist Kontrollgruppe
 * (berechnet, gemerkt, NICHT gezeigt). Die Entscheidung landet in einer
 * lokalen Datei; gemeldet wird erst am Ende des Zugs — vor dem Prompt gibt es
 * keinen zusaetzlichen Netzaufruf.
 */
export async function promptEinblendung(
  prompt: string,
  cfg: EinblendConfig,
  {
    nebenlauf, abrufMs, leser = true, session = null, protokoll = true,
    ereignis = 'UserPromptSubmit', editor = '', lernen = true, ort, anker, fetchFn,
  }: PromptEinblendungOptionen = {},
): Promise<PromptEinblendung> {
  const beginn = performance.now();
  const { lessons: alle, quelle } = await holeBestand(cfg, { nebenlauf, abrufMs, fetchFn });
  const bereich = ort && projektKontext(ort.ordner, { ...ort, lektionen: alle });
  const lessons = trenne(alle, bereich, prompt).hier;
  const einstellungen = lernEinstellungen();
  const lernt = lernen && einstellungen.aktiv && ereignis === 'UserPromptSubmit' && !!cfg.instanceId;
  const entscheidung: Entscheidung = lernt
    ? entscheide({ instanceId: cfg.instanceId, sitzung: session, prompt, zaehlung: leseArmZaehlung(cfg.instanceId), einstellungen })
    : OHNE_LERNEN;
  const arm = ARME[entscheidung.arm] ?? ARME[0];

  // Wortweg (mit Leser) und Fragevektor laufen GLEICHZEITIG: der
  // Bedeutungsweg kostet so keine zusaetzliche Wartezeit, solange der
  // Fragevektor nicht laenger braucht als der Leser. Vor einem Edit
  // (leser = false) zaehlt jede Sekunde: dann auch kein Bedeutungsweg.
  const mitSinn = leser && !sinnwegAus() && lessons.length > 0;
  const sinnStart = Date.now();
  // Dateipfade: Wortweg und erster Fragevektor sehen die Frage unveraendert, mit Pfad. Die Pfade nominieren zusaetzlich ueber
  // `file_paths` der Lektionen (pfadTreffer). Steht einer im Prompt, kommt ein zweiter Fragevektor ohne ihn dazu, und je
  // Lektion zaehlt die groessere Naehe. Beide laufen gleichzeitig; ohne Pfad bleibt es bei einem Aufruf.
  const wieVorher = pfadwegWieVorher();
  const fragePfade = pfadeAusFrage(prompt, { windows: !wieVorher });
  const frage = prompt;
  const fassungen = [...new Set([frage, ...(!wieVorher && fragePfade.length > 0 ? [ohnePfade(frage)] : [])])].filter((t) => t.trim());
  const [o, frageVektoren] = await Promise.all([
    ordneMitLeser(frage, lessons, cfg, {
      minBelege: BASIS_MIN_BELEGE,
      tiefe: leser ? LESER_TIEFE : 0,
      zeitlimitMs: LESER_HOOK_ZEITLIMIT_MS,
      fetchFn,
    }),
    mitSinn
      ? Promise.all(fassungen.map((t) => frageVektorApi(cfg, t, { fetchFn }))).then((v) => v.filter((x) => x !== null))
      : Promise.resolve([]),
  ]);
  const sinnMs = mitSinn ? Date.now() - sinnStart : 0;

  // Bedeutungsweg zuerst, hoechstens SINN_EINBLENDUNG_PLAETZE Plaetze, danach
  // die Wortliste ohne Doppel. Messung und Begruendung:
  // rangfolge-stellschrauben.ts (SINN_EINBLENDUNG_*).
  const vektoren = frageVektoren.length > 0 ? leseVektoren(cfg.instanceId) : null;
  const plaetze = Math.min(SINN_EINBLENDUNG_PLAETZE, arm.topK);
  const nahe: Geordnet[] = vektoren
    ? sinnTreffer(frageVektoren, lessons, vektoren, { plaetze: Infinity })
      .map((t) => ({ lektion: t.lektion, punkte: t.naehe, belege: 0, sinn: t.naehe }))
    : [];
  const nachSinn = nahe.slice(0, plaetze);
  const nominiert: Geordnet[] = pfadTreffer(fragePfade, frage, lessons, {
    minNaehe: wieVorher ? Infinity : PFAD_EINBLENDUNG_MIN_NAEHE,
    naeheVon: (l) => (vektoren ? lektionsNaehe(frageVektoren, vektoren[String(l.topic ?? '')]) : -2),
  }).map(({ lektion, belege, naehe }) => ({ lektion, punkte: naehe > -2 ? naehe : belege, belege, ...(naehe > -2 ? { sinn: naehe } : {}) }));
  const sinn = pfadUndSinn(nominiert, nachSinn, plaetze, !wieVorher);
  const sinnThemen = new Set(sinn.map((x) => x.lektion.topic));
  const liste: Geordnet[] = [
    ...sinn,
    ...o.sortiert.filter((x) => x.belege >= arm.minBelege && !sinnThemen.has(x.lektion.topic)),
  ];
  const auswahl: AuswahlMitLeser = {
    ...waehleAus(frage, liste, arm.topK, 600, einmalJeThema([...sinn, ...nahe, ...o.sortiert])),
    leser: o.leser,
    leserMs: o.leserMs,
  };
  const kontext = entscheidung.kontrolle ? '' : promptKontext(auswahl);
  /** Was wirklich im Kontext steht: in der Kontrollgruppe nichts. */
  const gezeigt = kontext ? auswahl.lessons : [];
  // Gemerkt wird, was zur Wahl stand: Bedeutungsweg und Wortweg (Basistor).
  const kandidatenListe: Geordnet[] = [
    ...sinn,
    ...o.sortiert.filter((x) => !sinnThemen.has(x.lektion.topic)),
  ];

  if (lernt && kandidatenListe.length > 0) {
    merkeEntscheidung(cfg.instanceId, session, neuerSatz({
      sitzung: sitzungsKennung(session),
      zug: zugKennung(prompt),
      ereignis,
      editor,
      arm: entscheidung.arm,
      kontrolle: entscheidung.kontrolle,
      erkundet: entscheidung.erkundet,
      ausgewaehlt: auswahl.lessons.length,
      kandidatenZahl: kandidatenListe.length,
      belege: auswahl.belege,
      topScore: auswahl.topScore,
      leser: auswahl.leser,
      leserMs: auswahl.leserMs,
      quelle,
      bestand: lessons.length,
      kandidaten: kandidatenFuer(kandidatenListe, auswahl.lessons),
    }));
  }

  if (protokoll) {
    try {
      appendFileSync(NETZ_PROTOKOLL, JSON.stringify({
        at: Date.now(),
        session,
        prompt_tokens: estimateTokens(prompt),
        injected_tokens: kontext ? auswahl.tokens : 0, // Bruttokosten dieses Zuges
        matches: gezeigt.length, // 0 = nichts eingeblendet
        // Lernen (lernen.ts): Arm und Kontrollgruppe. In der Kontrollgruppe
        // steht hier, was gezeigt WORDEN WAERE.
        arm: entscheidung.arm,
        kontrolle: entscheidung.kontrolle,
        ausgewaehlt: auswahl.lessons.length,
        top_score: auswahl.topScore,
        belege: auswahl.belege,
        leser: auswahl.leser,
        leser_ms: auswahl.leserMs,
        // Bedeutungsweg: wie viele Plaetze er belegt hat, ob ein Fragevektor
        // kam und wie lange das dauerte. "sinn_vektor: false" bei langem
        // sinn_ms heisst: Zeitlimit oder Server ohne Antwort.
        sinn: sinn.length,
        sinn_vektor: frageVektoren.length > 0,
        sinn_ms: sinnMs,
        // WOHER der Bestand kam und WIE GROSS er war — sonst sieht "matches: 0"
        // gleich aus, egal ob der Prompt belanglos war oder der Server schwieg.
        quelle,
        bestand: lessons.length,
      }) + '\n');
    } catch { /* bestes Bemuehen */ }
  }
  // Der ganze Abruf bis hierher, gemessen: Bestand, Sortieren, Leser, Tor. Ohne Editor (Messstand, Proben)
  // bleibt es bei der Quittung ohne Messung.
  const ms = performance.now() - beginn;
  // Anker und Statuszeile gelten der Sitzung, nicht der Frage: sie bleiben im eigenen Projekt, auch wenn sie ein
  // anderes nennt. Vor einem Edit (PreToolUse) steht keine Quittung im Chat, also zaehlt es auch nicht als Treffer.
  const eigene = trenne(alle, bereich).hier;
  if (ort && ereignis === 'UserPromptSubmit') {
    merkeStatus(ort.heim, cfg.instanceId, {
      lektionen: eigene.filter((l) => darfEingeblendetWerden(l)).length, // so viele nennt auch startZeile (quittung.ts)
      geladen: gezeigt,
      ms,
    });
  }
  return {
    kontext: untereinander(anker?.(eigene).text, kontext),
    quittung: quittungsZeile(gezeigt, editor ? { ms } : undefined),
    auswahl, quelle, bestand: lessons.length, entscheidung,
  };
}
