/**
 * Der Anker fuer Klienten ohne Hooks: der MCP-Server merkt selbst, wann der Anfang der Sitzung vermutlich weg ist.
 *
 * ── Warum (27.12.2026) ──────────────────────────────────────────────────────
 *
 * MCP kennt kein Ereignis fuer ein Verdichten. In einem Klienten ohne Hooks standen die Regeln einmal in der Antwort
 * auf session_start und danach nie wieder: gemessen 75 von 100 Runden ohne eine einzige Regel im Kontext
 * (bench/experimental-compaction-shield, Teil C).
 *
 * ── Was der Server sieht ────────────────────────────────────────────────────
 *
 * Nur die Aufrufe seiner eigenen Werkzeuge. Daraus vier Zeichen:
 *
 *   alter         seit dem letzten Anker liefen ALLE_AUFRUFE Aufrufe oder ALLE_MS vergingen
 *   pause         zwischen zwei Aufrufen lagen PAUSE_MS
 *   wiederholung  dieselbe Frage noch einmal, nach mindestens ABSTAND_WIEDERHOLT anderen Aufrufen: sie wurde vergessen
 *   thema         die Frage teilt kein Wort mit dem Ziel und den letzten Fragen
 *
 * In den ersten JUNG_AUFRUFE Aufrufen und JUNG_MS Minuten kommt nie ein Anker: dort steht das Briefing noch da.
 * Ein session_start beginnt eine neue Epoche. Nach LANG_AUFRUFE Aufrufen oder LANG_MS raet der Anker zur Uebergabe.
 *
 * ── Was im Anker steht ──────────────────────────────────────────────────────
 *
 * Dasselbe wie nach einem Verdichten in Claude Code (anker.ts, hoechstens 350 Token). Der Merkzettel kommt hier aus den
 * Werkzeugaufrufen: Ziel aus session_start und session_ping, Sperren aus remember_context("wip:…"), offene Fehlschlaege
 * aus learn_from_attempts. Saetze des Menschen sieht ein MCP-Server nicht.
 *
 * ── Wo er schweigt ──────────────────────────────────────────────────────────
 *
 * Im HTTP-Modus (dort gibt es keine Sitzung), mit CACHLY_ANKER=0, bei Antworten in JSON, und wenn derselbe Editor in
 * diesem Projekt Hooks hat: dann kommt der Anker von dort (haltenHooksWache).
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { baueAnker, ANKER_ETIKETT } from './anker.js';
import { darfEingeblendetWerden, istErsetzt, istUeberholt } from './einblendung-zulassung.js';
import { schwaerze } from './geheimnis-filter.js';
import { regelRang, type KritischeLektion } from './kritische-regeln.js';
import { hookOrt, neuerZettel, sitzungsOrdner, type Merkzettel } from './merkzettel.js';
import { STOPWORDS } from './search.js';
import { bisFrist } from './sinn-budget.js';
import { pruefeVerdacht } from './tuersteher.js';

export const ALLE_AUFRUFE = 7;
export const ALLE_MS = 20 * 60_000;
export const JUNG_AUFRUFE = 10;
export const JUNG_MS = 20 * 60_000;
export const PAUSE_MS = 45 * 60_000;
export const ABSTAND_WIEDERHOLT = 5;
/** So viele Aufrufe liegen mindestens zwischen zwei Ankern, egal was die Zeichen sagen. */
export const ABSTAND_ANKER = 3;
export const LANG_AUFRUFE = 40;
export const LANG_MS = 3 * 3_600_000;

export type Grund = '' | 'alter' | 'pause' | 'wiederholung' | 'thema';

export interface Epoche {
  zettel: Merkzettel;
  /** Beginn der Epoche und Zeitpunkt des letzten Aufrufs (ms). */
  anfang: number;
  zuletzt: number;
  aufrufe: number;
  /** Aufrufe und Zeitpunkt, seit die Regeln zuletzt in einer Antwort standen. */
  seitAnker: number;
  ankerAm: number;
  /** Die letzten Fragen, die juengste zuletzt: Nummer des Aufrufs und ihre Woerter. */
  fragen: Array<{ nr: number; worte: Set<string> }>;
  /** Fuer die Bilanz am Ende (session_end): nur Gezaehltes. */
  anker: number;
}

export const neueEpoche = (jetzt: number, ziel = ''): Epoche => ({
  zettel: { ...neuerZettel(), ziel }, anfang: jetzt, zuletzt: jetzt, aufrufe: 0, seitAnker: 0, ankerAm: jetzt, fragen: [], anker: 0,
});

const text = (x: unknown): string => (typeof x === 'string' ? x : '');
const satz = (x: unknown, n: number): string => {
  const roh = text(x).replace(/\s+/g, ' ').trim();
  // Was der Tuersteher beim Speichern markieren wuerde, wiederholt auch der Anker nicht.
  if (!roh || pruefeVerdacht(roh).length) return '';
  const t = schwaerze(roh).text;
  return t.length > n ? `${t.slice(0, n - 1).replace(/\s+\S*$/, '')}…` : t;
};
const lege = (liste: string[], neu: string, gehoertDazu: (alt: string) => boolean): string[] => [...liste.filter((x) => !gehoertDazu(x)), ...(neu ? [neu] : [])].slice(-12);

/** Was ein Aufruf ueber den Stand der Arbeit sagt. */
function notiere(z: Merkzettel, name: string, a: Record<string, unknown>): void {
  const wip = /^wip:/i.test(text(a.key)) ? text(a.key).slice(4) : '';
  if (name === 'forget_context' && wip) z.sperren = lege(z.sperren, '', (s) => s.includes(wip));
  else if (name === 'remember_context' && wip) {
    const inhalt = satz(a.content, 160);
    z.sperren = lege(z.sperren, !inhalt || /^"?done\b/i.test(inhalt) ? '' : inhalt.includes(wip) ? inhalt : `wip ${wip}: ${inhalt}`, (s) => s.includes(wip));
  } else if (name === 'remember_context' && /^(?:rule|regel):/i.test(text(a.key))) {
    z.vorgaben = lege(z.vorgaben, satz(a.content, 220), (s) => s === satz(a.content, 220));
  } else if (name === 'session_ping') {
    z.ziel = satz(a.task, 200) || z.ziel;
    z.letzte = satz(a.next_step, 160) || z.letzte;
    if (Array.isArray(a.files_touched)) z.dateien = a.files_touched.map((f) => satz(f, 120)).filter(Boolean).slice(0, 6);
  } else if (name === 'learn_from_attempts' && text(a.topic)) {
    delete z.offen[text(a.topic)];
    const meldung = satz(a.what_failed, 120);
    if (a.outcome === 'failure' && meldung) z.offen = Object.fromEntries([...Object.entries(z.offen), [text(a.topic), [satz(a.topic, 80), meldung] as [string, string]]].slice(-12));
  }
}

/** Die Frage eines Aufrufs, wenn er eine stellt. */
const frageVon = (name: string, a: Record<string, unknown>): string => {
  if (name === 'smart_recall' || name === 'brain_search') return text(a.query);
  if (name === 'recall_best_solution') return text(a.topic);
  return name === 'causal_trace' ? text(a.problem) : '';
};
/** Die Woerter, wie sie dastehen: tokenize() ergaenzt Nebenformen, und zwei verschiedene Fragen saehen gleich aus. */
const worteVon = (s: string): Set<string> => new Set((s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter((w) => !STOPWORDS.has(w)));
const gemeinsam = (a: Set<string>, b: Set<string>): number => [...a].filter((w) => b.has(w)).length;

/** Traegt einen Aufruf ein und sagt, warum der Anker jetzt faellig ist ('' = nicht). Ohne Platte und Netz. */
export function nimmAufruf(e: Epoche, name: string, a: Record<string, unknown>, jetzt: number): Grund {
  const pause = jetzt - e.zuletzt >= PAUSE_MS;
  e.zuletzt = jetzt;
  e.aufrufe++;
  e.seitAnker++;
  notiere(e.zettel, name, a);

  const worte = worteVon(frageVon(name, a));
  let wiederholt = false;
  let neuesThema = false;
  if (worte.size > 0) {
    wiederholt = e.fragen.some((f) => e.aufrufe - f.nr > ABSTAND_WIEDERHOLT
      && gemeinsam(worte, f.worte) / Math.max(worte.size, f.worte.size) >= 0.8);
    const bisher = [worteVon(e.zettel.ziel), ...e.fragen.slice(-3).map((f) => f.worte)];
    neuesThema = e.fragen.length >= 3 && worte.size >= 2 && bisher.every((b) => gemeinsam(worte, b) === 0);
    e.fragen = [...e.fragen, { nr: e.aufrufe, worte }].slice(-20);
  }
  e.zettel.lang = e.aufrufe >= LANG_AUFRUFE || jetzt - e.anfang >= LANG_MS;

  if (e.aufrufe <= JUNG_AUFRUFE && jetzt - e.anfang <= JUNG_MS) return '';
  if (e.seitAnker < ABSTAND_ANKER && !pause) return '';
  if (pause) return 'pause';
  if (wiederholt) return 'wiederholung';
  if (e.seitAnker >= ALLE_AUFRUFE || jetzt - e.ankerAm >= ALLE_MS) return 'alter';
  return neuesThema ? 'thema' : '';
}

/** Die Lektionen, die ein Anker brauchen kann: ausdruecklich Kritisches, und Regeln, die abgeloest sind (nur ihr Name). */
const fuerAnker = (l: KritischeLektion): boolean => regelRang(l) > 0
  && (darfEingeblendetWerden(l) || (regelRang(l) === 2 && (istErsetzt(l) || istUeberholt(l))));

/** Baut den Anker und merkt ihn sich. '' wenn es nichts zu sagen gibt. */
export function ankerJetzt(e: Epoche, lektionen: readonly KritischeLektion[], jetzt: number): string {
  const { text: block } = baueAnker(lektionen.filter(fuerAnker), e.zettel, { jetzt });
  if (!block) return '';
  e.seitAnker = 0;
  e.ankerAm = jetzt;
  e.anker++;
  return block;
}

/**
 * Hat derselbe Editor in diesem Projekt gerade Hooks laufen? Jede Eingabe schreibt dort den Merkzettel; ein frischer
 * Zettel mit derselben Ortsmarke heisst: der Anker kommt vom Hook, zweimal waere Verschwendung.
 */
export function haltenHooksWache(heim: string, editor: string, projektId: string | undefined, jetzt: number): boolean {
  if (!editor || !projektId) return false;
  try {
    const ordner = sitzungsOrdner(heim);
    return readdirSync(ordner).some((n) => {
      const pfad = join(ordner, n);
      try {
        return jetzt - statSync(pfad).mtimeMs < LANG_MS && (JSON.parse(readFileSync(pfad, 'utf8')) as Merkzettel).wo === hookOrt(editor, projektId);
      } catch { return false; }
    });
  } catch { return false; }
}

/** Traegt die Antwort die Regeln schon selbst, oder darf nichts angehaengt werden (JSON)? */
export const antwortPasst = (antwort: string): boolean => !/^\s*[[{]/.test(antwort) && !antwort.includes(`<${ANKER_ETIKETT}`);

// ── Die Epoche dieses Prozesses (stdio: ein Klient, ein Prozess) ─────────────

let _epoche: Epoche | null = null;
/** Lektionen anderer Projekte, die ohne die Trennung in einer Antwort gestanden haetten. Zaehlt je Prozess. */
let _ferngehalten = 0;

export const dieseEpoche = (jetzt = Date.now()): Epoche => (_epoche ??= neueEpoche(jetzt));
export const zaehleFerngehaltene = (n: number): void => { _ferngehalten += n; };
/** Nur fuer Tests. */
export function vergissEpoche(): void { _epoche = null; _ferngehalten = 0; }

export interface AnkerQuellen {
  heim: string;
  /** Name des Editors, wie ihn der Hook schreibt ("claude", "cursor", …). */
  editor: string;
  projektId?: string;
  lektionen: () => Promise<readonly KritischeLektion[]>;
}
/** Laenger wartet keine Antwort auf ihren Anker: dann kommt er beim naechsten Aufruf. */
const ANKER_FRIST_MS = 1_500;

/** Der Anker fuer diese Antwort, '' wenn keiner faellig ist. Fuehrt in jedem Fall den Zettel. Wirft nie. */
export async function ankerFuerAntwort(
  name: string, args: Record<string, unknown>, antwort: { text: string; fehler: boolean }, q: AnkerQuellen, jetzt = Date.now(),
): Promise<string> {
  try {
    if (name === 'session_start') {
      // Das Briefing nennt die Regeln selbst: ab hier zaehlt es neu.
      if (!antwort.fehler) _epoche = neueEpoche(jetzt, satz(args.focus, 200));
      return '';
    }
    const e = dieseEpoche(jetzt);
    if (!nimmAufruf(e, name, args, jetzt) || antwort.fehler || !antwortPasst(antwort.text)) return '';
    if (haltenHooksWache(q.heim, q.editor, q.projektId, jetzt)) {
      e.seitAnker = 0;
      e.ankerAm = jetzt;
      return '';
    }
    const lektionen = await bisFrist(q.lektionen(), jetzt + ANKER_FRIST_MS);
    return lektionen ? ankerJetzt(e, lektionen, jetzt) : '';
  } catch {
    return '';
  }
}

/** compact_recover: der Klient sagt selbst, dass verdichtet wurde. Der Anker steht dann in dieser Antwort. */
export function ankerNachVerdichtung(lektionen: readonly KritischeLektion[], jetzt = Date.now()): string {
  const e = dieseEpoche(jetzt);
  e.zettel.verdichtet++;
  return ankerJetzt(e, lektionen, jetzt);
}

/** Die Bilanz fuer session_end: nur Gezaehltes, '' wenn es nichts zu zaehlen gab. */
export function bilanzZeile(): string {
  const teile = [
    _epoche?.anker ? `rules and goal re-sent ${_epoche.anker}×` : '',
    _ferngehalten ? `${_ferngehalten} lesson(s) from other projects kept out of answers` : '',
  ].filter(Boolean);
  return teile.length ? `🛡 **This session:** ${teile.join(' · ')}` : '';
}
