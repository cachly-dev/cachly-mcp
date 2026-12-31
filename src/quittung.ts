/**
 * Die Quittung im Chat: eine Zeile, die der Mensch sieht, wenn Cachly gerade
 * Wissen aus dem Brain geholt hat.
 *
 *   ✓ Cachly Memory (2026-12-03 · docker:layer-cache +2)          in der Antwort von smart_recall
 *   [Cachly | 41 ms] 2 lessons loaded · 1 dead end caught (docker:layer-cache)     im Editor, je Prompt
 *
 * ── Warum es sie gibt (21.12.2026) ──────────────────────────────────────────
 *
 * Der Hook legt die Lektionen als `additionalContext` in den Kontext des
 * Modells. Der Mensch sieht davon nichts: Hat Cachly einen Fehler verhindert,
 * merkt es niemand. Die Quittung macht den Treffer sichtbar. Sie steht im
 * Feld `systemMessage` der Hook-Antwort (das zeigt Claude Code dem Menschen)
 * und als erste Zeile der Antwort von `smart_recall`.
 *
 * Regeln:
 *   - Nur bei einem echten Treffer. Keine Lektion, keine Quittung.
 *   - Das Datum ist das echte Datum der Lektion (`verified_at`, sonst `ts`),
 *     als JJJJ-MM-TT: in jeder Sprache gleich lesbar. Ohne lesbares Datum
 *     entfaellt es, es wird keines erfunden.
 *   - Das Thema ist das der besten Lektion. Weitere zaehlt `+N`.
 *   - Das Thema kommt aus dem Brain, und dort schreiben auch andere. Darum
 *     wird es entschaerft (keine Steuer- und Unsichtbar-Zeichen, keine
 *     Etiketten) und auf eine Zeile gekuerzt.
 *   - CACHLY_RECEIPT=0 schaltet sie ab. Im Kompakt-Modus (CACHLY_RECALL_COMPACT=1,
 *     Bench) kommt sie nie.
 *
 * ── Die Beleg-Zeile (31.12.2026) ────────────────────────────────────────────
 *
 * "✓ Cachly Memory" sagt, DASS etwas kam, nicht was es wert ist. Mit einer
 * Messung (QuittungsMessung) nennt die Zeile drei Zahlen, und jede ist gemessen
 * oder gezaehlt: wie lange der Abruf dauerte, wie viele Lektionen geladen sind
 * und wie viele davon einen festgehaltenen Fehlschlag tragen (istSackgasse). Eine
 * Sackgasse, die keine ist, steht nicht da; eine Dauer, die keine ist, auch nicht.
 * In Klammern steht das Thema der Sackgasse, sonst das der besten Lektion.
 */

import type { Anker } from './anker.js';
import { entschaerfe } from './einblendung-rahmen.js';
import { darfEingeblendetWerden } from './einblendung-zulassung.js';
import { regelRang, type KritischeLektion } from './kritische-regeln.js';
import { kuerzeAnWortgrenze } from './kuerzen.js';
import { summe, zaehlung } from './projekt-bereich.js';
import { abgeschaltet } from './schalter.js';
import { anzahl, dauerText, istDeutsch, istSackgasse, sackgassenText, type GeladeneLektion } from './status-cache.js';

export const QUITTUNG_MARKE = '✓ Cachly Memory';

/** So lang darf das Thema in der Quittung werden. */
export const QUITTUNG_THEMA_MAX = 60;

export interface QuittungsLektion extends GeladeneLektion {
  ts?: unknown;
  verified_at?: unknown;
}

/** Was beim Abruf gemessen wurde. */
export interface QuittungsMessung {
  /** Dauer des Abrufs in Millisekunden. */
  ms: number;
  /** Vorgabe: die Sprache des Rechners (istDeutsch). */
  deutsch?: boolean;
}

/** JJJJ-MM-TT aus einem ISO-Zeitstempel, oder '' (kein Datum erfinden). */
export function quittungsDatum(wert: unknown): string {
  if (typeof wert !== 'string' || !wert.trim()) return '';
  const ms = Date.parse(wert);
  if (!Number.isFinite(ms)) return '';
  const tag = new Date(ms);
  // Jahre ausserhalb 1970..2999 sind kein Lektionsdatum, sondern ein kaputter Wert.
  const jahr = tag.getUTCFullYear();
  if (jahr < 1970 || jahr > 2999) return '';
  return tag.toISOString().slice(0, 10);
}

// Farb- und Cursor-Befehle des Terminals, ganz: `entschaerfe` nimmt nur das ESC und liesse `[31m` stehen.
// eslint-disable-next-line no-control-regex
const ANSI = /(?:\x1b\[|\x9b)[\d;?]*[a-z]/gi;
const ohneAnsi = (wert: unknown): string => (typeof wert === 'string' ? wert.replace(ANSI, '') : '');

/**
 * Das Thema fuer die Anzeige: eine Zeile, entschaerft, hoechstens QUITTUNG_THEMA_MAX Zeichen. Diese Funktion, die
 * Laenge und `mehrzahl` stehen wortgleich in sdk/vscode/src/lib/quittung.ts; der Test dort wird rot, wenn sie abweichen.
 */
export function quittungsThema(wert: unknown): string {
  if (typeof wert !== 'string') return '';
  const rein = entschaerfe(wert).replace(/\s+/g, ' ').replace(/[()]/g, '').trim();
  if (!rein) return '';
  return rein.length > QUITTUNG_THEMA_MAX ? `${rein.slice(0, QUITTUNG_THEMA_MAX - 1)}…` : rein;
}

/**
 * Fremder Text in einer Zeile, mit Klammern: ein Pfad wie `app/(shop)/page.tsx` bleibt ganz. Ist er laenger als
 * 120 Zeichen, bleibt das Ende stehen, dort steht der Dateiname.
 */
export const eineZeile = (wert: unknown): string => entschaerfe(ohneAnsi(wert)).replace(/\s+/g, ' ').trim().slice(-120);

/**
 * Die Quittung fuer die gezeigten Lektionen (beste zuerst) oder '' bei keiner.
 * Eine Lektion ohne brauchbares Thema bekommt keine Quittung: "(2026-12-03 · )" sagte nichts.
 * Mit `messung` die Beleg-Zeile, ohne sie die Zeile wie seit 21.12.2026.
 */
export function quittungsZeile(lektionen: ReadonlyArray<QuittungsLektion>, messung?: QuittungsMessung): string {
  const beste = lektionen[0];
  const thema = quittungsThema(ohneAnsi(beste?.topic));
  if (!thema || abgeschaltet('CACHLY_RECEIPT') || process.env.CACHLY_RECALL_COMPACT === '1') return '';
  if (messung) {
    const de = messung.deutsch ?? istDeutsch();
    const sackgassen = lektionen.filter(istSackgasse);
    const dauer = dauerText(messung.ms);
    const geladen = de ? anzahl(lektionen.length, 'Lektion', 'en', ' geladen') : anzahl(lektionen.length, 'lesson', 's', ' loaded');
    const abgefangen = sackgassenText(sackgassen.length, de);
    return `[Cachly${dauer && ` | ${dauer}`}] ${geladen}${abgefangen && ` · ${abgefangen}`} (${quittungsThema(ohneAnsi(sackgassen[0]?.topic)) || thema})`;
  }
  const datum = quittungsDatum(beste.verified_at) || quittungsDatum(beste.ts);
  const mehr = lektionen.length > 1 ? ` +${lektionen.length - 1}` : '';
  return `${QUITTUNG_MARKE} (${datum ? `${datum} · ` : ''}${thema}${mehr})`;
}

// ── Die erste Zeile von session_start und smart_recall (31.12.2026) ──────────
//
// Claude Code und Cursor klappen Werkzeugantworten zu. Wer aufklappt, und die KI, die den Stand
// weitergibt, liest die erste Zeile: dort stehen die Zahlen und der Treffer. Nur, was in genau dieser
// Antwort gezaehlt oder gelesen wurde. Keine "gesparten Token": dafuer gibt es keine Messung
// (geliefert.ts). CACHLY_RECEIPT=0 schaltet auch diese Zeile ab.

/** Hoechstens so viele Zeichen Lektionstext in der ersten Zeile. */
export const KOPF_TEXT_MAX = 80;

/** Thema fuer die erste Zeile: wie in der Quittung, ohne Backticks (es steht zwischen zweien). */
const kopfThema = (wert: unknown): string => quittungsThema(ohneAnsi(wert)).replace(/`/g, '');

/** Lektionstext in einer Zeile: entschaerft, ohne Fett- und Code-Zeichen, an der Wortgrenze gekuerzt. */
export function kopfText(wert: unknown): string {
  const rein = entschaerfe(ohneAnsi(wert)).replace(/\*\*|`/g, '').replace(/\s+/g, ' ').trim();
  return kuerzeAnWortgrenze(rein, KOPF_TEXT_MAX);
}

/** Eine Lektion, wie die erste Zeile sie liest. */
export interface KopfLektion {
  topic?: unknown;
  outcome?: unknown;
  what_worked?: unknown;
  what_failed?: unknown;
}

/**
 * " — 3 active rules · 65 lessons · watch out: `deploy:api` (run migrations first)" fuer session_start.
 * `falle` ist der erste bekannte Fehlschlag zur Aufgabe (PRE-WARNING). Was null ist, fehlt.
 */
export function briefingKopf({ regeln, lektionen, falle }: { regeln: number; lektionen: number; falle?: KopfLektion }): string {
  if (abgeschaltet('CACHLY_RECEIPT')) return '';
  const thema = kopfThema(falle?.topic);
  const text = kopfText(falle?.what_failed || falle?.what_worked);
  const teile = [
    regeln && mehrzahl(regeln, 'active rule'),
    lektionen && mehrzahl(lektionen, 'lesson'),
    thema && `watch out: \`${thema}\`${text && ` (${text})`}`,
  ].filter(Boolean);
  return teile.length ? ` — ${teile.join(' · ')}` : '';
}

/**
 * " — ✅ `docker:layer-cache`: copy manifests first · +2 more" fuer smart_recall. `belegte` sind die
 * gezeigten Lektionen mit Beleg, beste zuerst. Ein Fehlschlag heisst "dead end" und nennt, was nicht ging.
 */
export function recallKopf(belegte: ReadonlyArray<KopfLektion>): string {
  const [beste, ...weitere] = belegte;
  const thema = kopfThema(beste?.topic);
  if (!thema || abgeschaltet('CACHLY_RECEIPT')) return '';
  const gescheitert = beste!.outcome === 'failure';
  const text = kopfText(gescheitert ? beste!.what_failed || beste!.what_worked : beste!.what_worked || beste!.what_failed);
  const marke = gescheitert ? '❌ dead end' : beste!.outcome === 'partial' ? '⚠️ partial' : '✅';
  return ` — ${marke} \`${thema}\`${text && `: ${text}`}${weitere.length ? ` · +${weitere.length} more` : ''}`;
}

/** Nach dem Git-Import der ersten Sitzung (index.ts): die erste Zeile des Briefings nennt, wie viel dazukam. */
export function mitGitZahl(briefing: string, gelernt: number): string {
  if (!gelernt || abgeschaltet('CACHLY_RECEIPT')) return briefing;
  // Nicht zwingend die erste Zeile des Textes: davor koennen Firmenregeln und Wissen stehen.
  return briefing.replace(/^🧠 \*\*Session Briefing\*\*.*$/m,
    (zeile) => `${zeile}${zeile.includes(' — ') ? ' · ' : ' — '}${mehrzahl(gelernt, 'lesson')} learned from your git history`);
}

/** Wenn smart_recall schweigt, weil kein Treffer belegt ist (abstention.ts). */
export const keinTrefferKopf = (): string => (abgeschaltet('CACHLY_RECEIPT') ? '' : ' — no confirmed match');

/** Statt eines Siegers, wenn die zwei besten zu dicht beieinander liegen (rangfolge.ts). */
export function knappKopf(erster: string, zweiter: string): string {
  if (abgeschaltet('CACHLY_RECEIPT')) return '';
  return ` — ⚖️ two close matches, compare: \`${kopfThema(erster)}\` / \`${kopfThema(zweiter)}\``;
}

// ── Beim Sitzungsstart und nach dem Verdichten (27.12.2026) ──────────────────
//
// Dieselbe Regel wie oben: nur Gezaehltes, nur fuer den Menschen (systemMessage). Das Modell zahlt dafuer
// kein Token. Was null ist, fehlt.

const mehrzahl = (n: number, eins: string, viele = `${eins}s`): string => `${n} ${n === 1 ? eins : viele}`;

/** "cachly: 3 active rules · 65 lessons · 2 of other projects kept out (fambande 2)", '' bei einem leeren Brain. */
export function startZeile(hier: readonly KritischeLektion[], woanders: ReadonlyMap<string, readonly unknown[]>): string {
  const da = hier.filter((l) => darfEingeblendetWerden(l));
  if (!da.length && !woanders.size) return '';
  const regeln = da.filter((l) => regelRang(l) === 2).length;
  return `cachly: ${[
    regeln && mehrzahl(regeln, 'active rule'),
    mehrzahl(da.length, 'lesson'),
    woanders.size && `${summe(woanders)} of other projects kept out (${entschaerfe(zaehlung(woanders))})`,
  ].filter(Boolean).join(' · ')}`;
}

/** Was der Anker nach dem Verdichten zurueckgebracht hat. */
export function ankerZeile({ zahl }: Pick<Anker, 'zahl'>, token: number): string {
  const teile = [
    zahl.regeln && mehrzahl(zahl.regeln, 'rule'),
    zahl.vorgaben && mehrzahl(zahl.vorgaben, 'instruction') + ' of yours',
    zahl.ziel && 'the goal',
    zahl.sperren && mehrzahl(zahl.sperren, 'lock'),
    zahl.offen && mehrzahl(zahl.offen, 'failing command'),
    zahl.zahlen && mehrzahl(zahl.zahlen, 'fact'),
  ].filter(Boolean);
  return `cachly: brought back after compaction: ${teile.join(', ')}${zahl.abgeloest ? `; ${zahl.abgeloest} marked as outdated` : ''} (about ${token} tokens)`;
}
