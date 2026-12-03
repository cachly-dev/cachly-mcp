/**
 * Dateipfade in der Einblendung (E2, 01.12.2026).
 *
 * Anlass: Dieselbe Frage fand die Lektion ohne Dateipfad (Naehe 0,57), mit
 * Pfad nicht mehr (unter 0,55). Der Pfad ist Rauschen fuer den Fragevektor,
 * und `file_paths` der Lektion zaehlte nirgends. Diese Datei liefert die
 * beiden Bausteine; Messung und Entscheidung stehen in
 * bench/VORREGISTRIERUNG-einblendung-pfad.md.
 *
 * Rein: kein Netz, keine Platte. Nur Node-Bordmittel (reist im Hook-Buendel).
 */

import { torWoerter, zaehleBelege, type EinblendLektion } from './einblendung-kern.js';
import { lektionsText } from './seltenheitsbestand.js';
import { istMarkiert } from './verdacht-marke.js';
import { istPostfachThema } from './postfach-thema.js';
import { istTeamweit } from './utils.js';
import { PFAD_EINBLENDUNG_MIN_BELEGE, PFAD_EINBLENDUNG_MIN_GUETE } from './rangfolge-stellschrauben.js';

const ENDUNGEN = [
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'py', 'go', 'rs', 'java', 'kt', 'php', 'rb', 'md', 'mdx',
  'json', 'jsonl', 'yml', 'yaml', 'toml', 'sql', 'sh', 'css', 'scss', 'html', 'vue', 'svelte', 'env',
  'lock', 'conf', 'xml', 'c', 'h', 'cpp', 'cs', 'swift', 'tf', 'txt', 'ini', 'cfg', 'gradle', 'proto',
];

const SEGMENT = String.raw`(?:\([\w-]+\)|[\w.@\-\[\]]+)`;
const URL_RE = /https?:\/\/[^\s)>\]"']+/g;
const SPAN_RE = /`[^`\n]*`/g;
const PFAD_RE = new RegExp(
  String.raw`(?<![\w./@-])(?:\.{0,2}\/)?${SEGMENT}(?:\/${SEGMENT})+`
  + '|'
  + String.raw`(?<![\w./@-])[\w-]*\.(?:${ENDUNGEN.join('|')})(?![\w/])`
  + '|'
  + String.raw`(?<![\w./@-])\.[a-z][\w-]{2,}(?![\w/.])`,
  'gi',
);

function istPfad(t: string): boolean {
  const s = t.replace(/[.,;:]+$/, '');
  if (!s) return false;
  const letzter = s.split('/').pop() ?? '';
  if (s.includes('/')) {
    // "und/oder": zwei Woerter ohne Dateiendung und ohne weiteren Schraegstrich
    return /\.\w{1,6}$/.test(letzter) || s.split('/').length >= 3 || /^(\.{1,2}|~)?\//.test(s);
  }
  return /^\.[a-z]/i.test(s) || new RegExp(`\\.(?:${ENDUNGEN.join('|')})$`, 'i').test(s);
}

/** Die Dateipfade einer Frage (Schraegstrich-Pfade und Dateinamen mit bekannter Endung), ohne Doppel. */
export function pfadeAusFrage(text: string): string[] {
  const roh = String(text ?? '').replace(URL_RE, ' ').replace(SPAN_RE, (m) => ` ${m.slice(1, -1)} `);
  const aus: string[] = [];
  for (const m of roh.matchAll(PFAD_RE)) {
    const t = m[0].replace(/[.,;:]+$/, '');
    if (istPfad(t) && !aus.includes(t)) aus.push(t);
  }
  return aus;
}

/**
 * Die Frage ohne Pfade, Code-Spans und Links — so geht sie in den Fragevektor.
 * Reste wie "()" oder " :" werden aufgeraeumt.
 */
export function ohnePfade(text: string): string {
  const orig = String(text ?? '');
  const pfade = pfadeAusFrage(orig);
  let t = orig.replace(URL_RE, ' ').replace(SPAN_RE, ' ');
  for (const p of pfade.sort((a, b) => b.length - a.length)) t = t.split(p).join(' ');
  if (t === orig) return orig;
  return t
    .replace(/[([]\s*[)\]]/g, ' ')
    .replace(/\s+([:,;.)?!])/g, '$1')
    .replace(/([([])\s+/g, '$1')
    .replace(/\s+/g, ' ')
    .replace(/^[\s:,;]+/, '')
    .trim();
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
    if (guete < minGuete || istMarkiert(l) || istPostfachThema(l.topic) || !istTeamweit(l as { visibility?: string; group?: unknown })) continue;
    const belege = zaehleBelege(tokens, lektionsText(l as Record<string, unknown>).toLowerCase());
    if (belege >= minBelege) aus.push({ lektion: l, guete, belege });
  }
  return aus.sort((a, b) => (b.guete - a.guete) || (b.belege - a.belege));
}
