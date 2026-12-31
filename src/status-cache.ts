/**
 * Der Stand fuer die Statuszeile: `~/.cachly/status-cache.json`.
 *
 *   🧠 cachly · 65 lessons · 12 hits · 3 dead ends caught · 41 ms
 *
 * ── Warum es ihn gibt (31.12.2026) ──────────────────────────────────────────
 *
 * Claude Code klappt Werkzeugaufrufe zu "Called 2 MCP tools (ctrl+o to expand)"
 * zusammen. Was cachly geliefert hat, sieht der Mensch dann nicht. Die Quittung
 * (quittung.ts) steht einmal je Prompt im Chat, die Statuszeile (statusline.ts)
 * steht immer da. Sie laeuft bei jedem Neuzeichnen und darf deshalb weder ins
 * Netz noch den Bestand lesen: Hook und Server zaehlen beim Abruf mit und legen
 * das Ergebnis hier ab, die Statuszeile liest nur diese eine kleine Datei.
 *
 * ── Was gezaehlt wird ───────────────────────────────────────────────────────
 *
 *   treffer     Abrufe, die mindestens eine Lektion geliefert haben
 *   sackgassen  verschiedene gelieferte Lektionen mit festgehaltenem Fehlschlag
 *               (istSackgasse). Jede zaehlt EINMAL, egal wie oft sie kam: sonst
 *               machte eine Lektion in 20 Prompts 20 Sackgassen daraus.
 *   ms          gemessene Dauer des letzten Abrufs mit Treffer
 *   lektionen   so viele, wie der Satz beim Sitzungsstart nennt (startZeile)
 *
 * Nichts davon ist geschaetzt. Was fehlt oder null ist, steht nicht da. Schreiben
 * zwei Prozesse im selben Moment, kann ein Treffer fehlen; zu viele werden es nie.
 *
 * In der Datei stehen nur Zahlen und Kennungen (Hash von Brain und Thema), kein
 * Text aus dem Brain.
 *
 * Nur node:-Module und kleine Helfer: Die Statuszeile laedt diese Datei bei jedem
 * Neuzeichnen, das Hook-Buendel traegt sie mit (Grenze 256 KiB, plugin-hooks.test.ts).
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { kurzHash } from './bestand-datei.js';
import { schreibeGanz } from './platten-ablage.js';

/** So viele verschiedene Sackgassen merkt sich ein Brain hoechstens. */
export const SACKGASSEN_MAX = 999;

/** Die Felder einer Lektion, an denen gezaehlt wird. */
export interface GeladeneLektion {
  topic?: unknown;
  outcome?: unknown;
  what_failed?: unknown;
}

/** Der Stand eines Brains auf diesem Rechner. */
export interface StatusStand {
  /** Zuletzt benutzt (ms): jeder Prompt und jeder Sitzungsstart setzt es. */
  at: number;
  lektionen: number;
  treffer: number;
  /** Kennungen der Themen, nicht die Themen selbst. */
  sackgassen: string[];
  ms?: unknown;
}

export const statusCachePfad = (heim: string): string => join(heim, '.cachly', 'status-cache.json');

/** Platzhalter, mit denen eine KI ein leeres Feld fuellt. Sie sind kein Fehlschlag. */
const KEIN_FEHLSCHLAG = /^[\s.–—-]*(?:none|n\/?a|null|nothing|nichts)?[\s.!]*$/i;

/** Haelt die Lektion einen Fehlschlag fest? `outcome: 'failure'` oder ein Text in `what_failed`. */
export function istSackgasse({ outcome, what_failed }: GeladeneLektion): boolean {
  return outcome === 'failure' || (typeof what_failed === 'string' && !KEIN_FEHLSCHLAG.test(what_failed));
}

/**
 * Spricht dieser Rechner Deutsch? Alle anderen lesen Englisch, wie in jeder anderen Zeile von cachly.
 * PluralRules nennt die Sprache in 0,3 ms; DateTimeFormat braucht dafuer 14 bis 41 ms.
 */
export function istDeutsch(): boolean {
  try { return new Intl.PluralRules().resolvedOptions().locale.startsWith('de'); } catch { return false; }
}

/** Eine Anzahl in Worten, "1 lesson" und "3 lessons", mit `rest` dahinter. '' bei null. */
export const anzahl = (n: number, wort: string, endung = 's', rest = ''): string => (n ? `${n} ${wort}${n === 1 ? '' : endung}${rest}` : '');

/** "1 dead end caught" */
export const sackgassenText = (n: number, de: boolean): string => (de ? anzahl(n, 'Sackgasse', 'n', ' abgefangen') : anzahl(n, 'dead end', 's', ' caught'));

/** Laesst sich damit zaehlen? Nicht bei NaN, negativ, unendlich oder einem Text. */
const istZahl = (x: unknown): x is number => typeof x === 'number' && x >= 0 && x < Infinity;

/** "3 ms", "<1 ms" oder '', wenn der Wert keine Dauer ist. */
export const dauerText = (ms: unknown): string => (istZahl(ms) ? `${ms < 1 ? '<1' : Math.round(ms)} ms` : '');

const ganz = (x: unknown): number => (istZahl(x) ? Math.floor(x) : 0);

/** Die Datei kann alt, von Hand geaendert oder kaputt sein: hier wird aus jedem Eintrag ein brauchbarer Stand. */
function sauber(roh: unknown): StatusStand {
  const s = { ...(roh as Partial<StatusStand>) };
  return {
    at: ganz(s.at),
    lektionen: ganz(s.lektionen),
    treffer: ganz(s.treffer),
    sackgassen: Array.isArray(s.sackgassen) ? s.sackgassen.filter((x) => typeof x === 'string') : [],
    ms: s.ms,
  };
}

function leseAlle(heim: string): Record<string, unknown> {
  try { return { ...JSON.parse(readFileSync(statusCachePfad(heim), 'utf8')) }; } catch { return {}; }
}

/**
 * Der Stand dieses Brains. Ist es hier unbekannt, das zuletzt benutzte: Der Hook fragt die API, wenn die
 * Instanz in den Dateien nicht zum Schluessel passt (hook-instanz.ts); die Statuszeile darf das nicht.
 * Ohne Datei ist alles null. Wirft nie.
 */
export function leseStatus(heim: string, instanceId: string): StatusStand {
  const alle = leseAlle(heim);
  return sauber(alle[kurzHash(instanceId)] ?? Object.values(alle).sort((a, b) => sauber(b).at - sauber(a).at)[0]);
}

/**
 * Traegt einen Abruf ein. `geladen`: die Lektionen, die er geliefert hat; keine: es war kein Treffer, nur `at`
 * und die Zahl der Lektionen aendern sich. Wirft nie: eine Anzeige darf keinen Abruf stoeren.
 */
export function merkeStatus(
  heim: string,
  instanceId: string,
  { lektionen, geladen = [], ms }: { lektionen?: number; geladen?: readonly GeladeneLektion[]; ms?: number },
): void {
  try {
    const alle = leseAlle(heim);
    const k = kurzHash(instanceId);
    const alt = sauber(alle[k]);
    const neue = geladen.filter(istSackgasse).map((l) => kurzHash(String(l.topic)));
    alle[k] = {
      at: Date.now(),
      lektionen: lektionen ?? alt.lektionen,
      treffer: alt.treffer + (geladen.length ? 1 : 0),
      sackgassen: [...new Set([...alt.sackgassen, ...neue])].slice(-SACKGASSEN_MAX),
      ms: geladen.length ? ms : alt.ms,
    };
    schreibeGanz(statusCachePfad(heim), JSON.stringify(alle));
  } catch { /* siehe oben */ }
}

/**
 * Die Lektionen in der Antwort eines Abruf-Werkzeugs, so wie die KI sie liest (handlers/brain.ts). `what_failed` ist nur
 * gesetzt, wenn der Fehlschlag dort steht: smart_recall zeigt ihn bei kritischen und gescheiterten Lektionen
 * (lesson-preview.ts warningOf), recall_best_solution immer. Andere Werkzeuge zaehlen nicht mit.
 */
export function lektionenInAntwort(werkzeug: string, antwort: string): GeladeneLektion[] {
  if (werkzeug === 'smart_recall') {
    // Je Treffer eine Kopfzeile `**💡 thema** …`, darunter die Vorschau mit `> ` davor.
    return antwort.split(/^ *\*\*💡 /m).slice(1)
      .map((block) => ({ topic: block.split('**', 1)[0], what_failed: /^ *> {3}⚠️ (.+)/m.exec(block)?.[1] }));
  }
  const topic = werkzeug === 'recall_best_solution' ? /\*\*Best solution for `(.+?)`\*\*/.exec(antwort)?.[1] : undefined;
  return topic ? [{ topic, what_failed: /^\*\*What failed \(avoid this\):\*\* (.+)/m.exec(antwort)?.[1] }] : [];
}

/** Die eine Zeile: "🧠 cachly · 65 lessons · 12 hits · 3 dead ends caught · 41 ms". Was null ist, fehlt. */
export function statusZeile({ lektionen, treffer, sackgassen, ms }: StatusStand, de: boolean = istDeutsch()): string {
  const teile = [
    de ? anzahl(lektionen, 'Lektion', 'en') : anzahl(lektionen, 'lesson'),
    de ? anzahl(treffer, 'Treffer', '') : anzahl(treffer, 'hit'),
    sackgassenText(sackgassen.length, de),
    treffer ? dauerText(ms) : '',
  ].filter(Boolean);
  return ['🧠 cachly', ...(teile.length ? teile : [de ? 'noch kein Abruf' : 'no recalls yet'])].join(' · ');
}
