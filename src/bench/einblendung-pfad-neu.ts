/**
 * MESS-KOPIE E2b: einblendung-pfad.ts mit Laufwerk/Zeile-Erkennung und pfadAlsWoerter (Arme iv-vi). NICHT ausgeliefert, siehe Befund in VORREGISTRIERUNG-einblendung-pfad.md.
 *
 * Anlass: Dieselbe Frage fand die Lektion ohne Dateipfad (Naehe 0,57), mit
 * Pfad nicht mehr (unter 0,55). Der Pfad ist Rauschen fuer den Fragevektor,
 * und `file_paths` der Lektion zaehlte nirgends. Diese Datei liefert die
 * beiden Bausteine; Messung und Entscheidung stehen in
 * bench/VORREGISTRIERUNG-einblendung-pfad.md.
 *
 * Rein: kein Netz, keine Platte. Nur Node-Bordmittel (reist im Hook-Buendel).
 */

import { torWoerter, zaehleBelege, type EinblendLektion } from '../einblendung-kern.js';
import { lektionsText } from '../seltenheitsbestand.js';
import { istMarkiert } from '../verdacht-marke.js';
import { istTeamweit } from '../utils.js';
import { PFAD_EINBLENDUNG_MIN_BELEGE, PFAD_EINBLENDUNG_MIN_GUETE } from '../rangfolge-stellschrauben.js';

const ENDUNGEN = [
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'py', 'go', 'rs', 'java', 'kt', 'php', 'rb', 'md', 'mdx',
  'json', 'jsonl', 'yml', 'yaml', 'toml', 'sql', 'sh', 'css', 'scss', 'html', 'vue', 'svelte', 'env',
  'lock', 'conf', 'xml', 'c', 'h', 'cpp', 'cs', 'swift', 'tf', 'txt', 'ini', 'cfg', 'gradle', 'proto',
];

const SEGMENT = String.raw`(?:\([\w-]+\)|[\w.@\-\[\]]+)`;
const TRENNER = String.raw`[\\/]`;
// Laufwerk "C:" davor und ":zeile(:spalte)" dahinter gehoeren zum Pfad (E2b).
const ZEILE = String.raw`(?::\d+(?::\d+)?)?`;
const URL_RE = /https?:\/\/[^\s)>\]"']+/g;
const SPAN_RE = /`[^`\n]*`/g;
const PFAD_RE = new RegExp(
  String.raw`(?<![\w./@-])(?:[A-Za-z]:)?(?:\.{0,2}${TRENNER})?${SEGMENT}(?:${TRENNER}${SEGMENT})+${ZEILE}`
  + '|'
  + String.raw`(?<![\w./@-])[\w-]*\.(?:${ENDUNGEN.join('|')})(?![\w/\\])${ZEILE}`
  + '|'
  + String.raw`(?<![\w./@-])\.[a-z][\w-]{2,}(?![\w/.])`,
  'gi',
);
const ENDUNG_RE = new RegExp(`\\.(?:${ENDUNGEN.join('|')})$`, 'i');

function istPfad(t: string, mitLaufwerk: boolean): boolean {
  const s = t.replace(/[.,;:]+$/, '');
  if (!s) return false;
  const letzter = s.split('/').pop() ?? '';
  if (s.includes('/')) {
    // "und/oder": zwei Woerter ohne Dateiendung und ohne weiteren Schraegstrich
    return mitLaufwerk || /\.\w{1,6}$/.test(letzter) || s.split('/').length >= 3 || /^(\.{1,2}|~)?\//.test(s);
  }
  return /^\.[a-z]/i.test(s) || ENDUNG_RE.test(s);
}

interface PfadStelle {
  start: number;
  end: number;
  /** Reiner Pfad: ohne Laufwerk, ohne Zeile/Spalte, mit "/" als Trenner. */
  pfad: string;
}

/** Wo im Text Pfade stehen (mit Laufwerk und Zeile in der Stelle, ohne beides im `pfad`). */
function pfadStellen(text: string): PfadStelle[] {
  const aus: PfadStelle[] = [];
  for (const m of text.matchAll(PFAD_RE)) {
    const roh = m[0].replace(/[.,;:]+$/, '');
    const laufwerk = /^[A-Za-z]:(?=[\\/])/.test(roh);
    const pfad = roh
      .replace(/^[A-Za-z]:(?=[\\/])/, '')
      .replace(/:\d+(?::\d+)?$/, '')
      .replace(/\\/g, '/')
      .replace(laufwerk ? /^\/+/ : /^$/, '');
    if (m.index !== undefined && istPfad(pfad, laufwerk)) aus.push({ start: m.index, end: m.index + roh.length, pfad });
  }
  return aus;
}

/** Die Dateipfade einer Frage (Schraegstrich-Pfade und Dateinamen mit bekannter Endung), ohne Doppel. */
export function pfadeAusFrage(text: string): string[] {
  const roh = String(text ?? '').replace(URL_RE, ' ').replace(SPAN_RE, (m) => ` ${m.slice(1, -1)} `);
  const aus: string[] = [];
  for (const st of pfadStellen(roh)) if (!aus.includes(st.pfad)) aus.push(st.pfad);
  return aus;
}

/** Raeumt Reste wie "()" oder " :" auf, die das Herausnehmen hinterlaesst. */
function raeumeAuf(t: string): string {
  return t
    .replace(/[([]\s*[)\]]/g, ' ')
    .replace(/\s+([:,;.)?!])/g, '$1')
    .replace(/([([])\s+/g, '$1')
    .replace(/\s+/g, ' ')
    .replace(/^[\s:,;]+/, '')
    .trim();
}

/** Ersetzt jede Pfad-Stelle durch `ersatz(pfad)`; Rest bleibt. */
function ersetzePfade(t: string, ersatz: (pfad: string) => string): string {
  let aus = '';
  let pos = 0;
  for (const st of pfadStellen(t)) {
    aus += `${t.slice(pos, st.start)} ${ersatz(st.pfad)} `;
    pos = st.end;
  }
  return aus + t.slice(pos);
}

/**
 * Die Frage ohne Pfade, Code-Spans und Links. Laufwerk ("C:") und Zeile (":142")
 * gehoeren zum Pfad und fallen mit weg. Eine Frage ohne Pfad, Code-Span und Link
 * kommt unveraendert zurueck.
 */
export function ohnePfade(text: string): string {
  const orig = String(text ?? '');
  const t = ersetzePfade(orig.replace(URL_RE, ' ').replace(SPAN_RE, ' '), () => '');
  return t === orig ? orig : raeumeAuf(t);
}

/** Ordnernamen, die nichts ueber das Thema sagen (vorab festgelegt, E2b). */
export const ALLGEMEINE_ORDNER = new Set([
  'src', 'lib', 'app', 'internal', 'pkg', 'cmd', 'components', 'utils', 'work', 'home', 'users',
  'test', 'tests', 'dist', 'build', 'node_modules',
]);

/**
 * Die Woerter eines Pfades: Endung der Datei weg, Teile an / \ . _ - getrennt,
 * reine Zahlen und allgemeine Ordnernamen weg. Reihenfolge bleibt.
 */
export function pfadWoerter(pfad: string): string[] {
  const teile = pfad.replace(/\\/g, '/').split('/').filter((t) => !ALLGEMEINE_ORDNER.has(t.toLowerCase()));
  if (teile.length) teile[teile.length - 1] = teile[teile.length - 1].replace(ENDUNG_RE, '');
  return teile.join('/')
    .split(/[/\\._-]+/)
    .map((w) => w.replace(/[()[\]@~]/g, ''))
    .filter((w) => w && !/^\d+$/.test(w) && !ALLGEMEINE_ORDNER.has(w.toLowerCase()));
}

/**
 * Die Frage, in der jeder Pfad durch seine Woerter ersetzt ist (statt ihn zu
 * loeschen); Links und Code-Spans ohne Pfad fallen wie in `ohnePfade` weg.
 * Ohne Pfad, Code-Span und Link: derselbe Text.
 */
export function pfadAlsWoerter(text: string): string {
  const orig = String(text ?? '');
  const t = orig.replace(URL_RE, ' ').replace(SPAN_RE, (m) => (pfadStellen(m.slice(1, -1)).length ? ` ${m.slice(1, -1)} ` : ' '));
  const neu = ersetzePfade(t, (p) => pfadWoerter(p).join(' '));
  return neu === orig ? orig : raeumeAuf(neu);
}

function segmente(p: string): string[] {
  return p.trim().toLowerCase().replace(/\\/g, '/').replace(/^(\.\/|\/)+/, '').split('/').filter(Boolean);
}

/**
 * Wie gut ein Pfad der Frage zu einem Pfad der Lektion passt:
 * 0 = gar nicht, 1 = nur der Dateiname, 2 und mehr = so viele Pfadteile am Ende gleich
 * ("mail/confirmation.ts" = 2). Verglichen wird vom Ende her, Ordner davor duerfen abweichen.
 */
export function pfadGueteEinzeln(fragePfad: string, lektionPfad: string): number {
  const a = segmente(fragePfad);
  const b = segmente(lektionPfad);
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
}

/** Beste Pfadguete einer Frage gegen alle `file_paths` einer Lektion. */
export function pfadGuete(fragePfade: string[], lektionPfade: unknown): number {
  if (!Array.isArray(lektionPfade) || fragePfade.length === 0) return 0;
  let best = 0;
  for (const f of fragePfade) {
    for (const l of lektionPfade) {
      if (typeof l !== 'string') continue;
      best = Math.max(best, pfadGueteEinzeln(f, l));
    }
  }
  return best;
}

export interface PfadTreffer<L extends EinblendLektion = EinblendLektion> {
  lektion: L;
  guete: number;
  belege: number;
}

/**
 * Lektionen, deren `file_paths` zu einem Pfad der Frage passen UND die auch
 * inhaltlich etwas mit der Frage teilen (mindestens PFAD_EINBLENDUNG_MIN_BELEGE
 * Frage-Inhaltswoerter im Lektionstext). Ein Pfad allein blendet nichts ein.
 *
 * `fragePfade` kommen aus dem Originalprompt, `frageOhnePfad` ist die bereinigte
 * Frage (die Pfadwoerter selbst zaehlen nicht als Beleg). Sortiert: Pfadguete,
 * dann Belege. Dieselben Filter wie im Wortweg (verdaechtig, nur Teamweites).
 */
export function pfadTreffer<L extends EinblendLektion>(
  fragePfade: string[],
  frageOhnePfad: string,
  lektionen: L[],
  { minGuete = PFAD_EINBLENDUNG_MIN_GUETE, minBelege = PFAD_EINBLENDUNG_MIN_BELEGE }: { minGuete?: number; minBelege?: number } = {},
): PfadTreffer<L>[] {
  if (fragePfade.length === 0) return [];
  const tokens = torWoerter(frageOhnePfad);
  const aus: PfadTreffer<L>[] = [];
  for (const l of lektionen) {
    const guete = pfadGuete(fragePfade, l.file_paths);
    if (guete < minGuete || istMarkiert(l) || !istTeamweit(l as { visibility?: string; group?: unknown })) continue;
    const belege = zaehleBelege(tokens, lektionsText(l as Record<string, unknown>).toLowerCase());
    if (belege >= minBelege) aus.push({ lektion: l, guete, belege });
  }
  return aus.sort((a, b) => (b.guete - a.guete) || (b.belege - a.belege));
}
