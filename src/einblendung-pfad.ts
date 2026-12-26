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
import { heuhaufenText } from './cjk-woerter.js';
import { darfEingeblendetWerden } from './einblendung-zulassung.js';
import { PFAD_EINBLENDUNG_MIN_BELEGE, PFAD_EINBLENDUNG_MIN_GUETE } from './rangfolge-stellschrauben.js';
import { abgeschaltet } from './schalter.js';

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

/** Ein Pfad samt Zeilennummer (`:142:7`). */
const PFAD_ZEILE_RE = new RegExp(String.raw`(?:${PFAD_RE.source})(:\d+(?::\d+)?(?!\d))?`, 'gi');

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

/**
 * Windows-Pfade in der Schreibweise mit `/`: `C:\work\api\main.go` wird `/work/api/main.go`.
 *
 * Ohne das blieb von einem Windows-Pfad nur der Dateiname uebrig. Der passt bei README.md oder index.ts
 * auf den halben Bestand, der richtige Ordner zaehlte nicht mit.
 */
function mitSchraegstrich(text: string): string {
  return text
    .replace(/(?<![A-Za-z0-9])[A-Za-z]:(?=[\\/][\w.([@-])/g, '')
    .replace(/\\(?=[\w.([@-])/g, '/');
}

/**
 * Seit 26.12.2026 stoert ein Pfad im Prompt weniger: ganze Windows-Pfade, ein zweiter Fragevektor ohne Pfad,
 * Bedeutungsnaehe statt eines gemeinsamen Wortes, und eine Lektion ausserhalb der genannten Datei darf vorn stehen, wenn
 * sie naeher an der Frage liegt. Geprueft an 140 neuen Fragen: bench/crosslingual-asia/NACHTRAG-dateipfad.md.
 *
 * Zurueck zur Fassung davor mit CACHLY_EINBLENDUNG_PFAD=0/off/aus/false.
 */
export function pfadwegWieVorher(): boolean {
  return abgeschaltet('CACHLY_EINBLENDUNG_PFAD');
}

/** Die Dateipfade einer Frage (Schraegstrich-Pfade und Dateinamen mit bekannter Endung), ohne Doppel. */
export function pfadeAusFrage(text: string, { windows = false }: { windows?: boolean } = {}): string[] {
  let roh = String(text ?? '').replace(URL_RE, ' ').replace(SPAN_RE, (m) => ` ${m.slice(1, -1)} `);
  if (windows) roh = mitSchraegstrich(roh);
  const aus = new Set<string>();
  for (const m of roh.matchAll(PFAD_RE)) {
    const t = m[0].replace(/[.,;:]+$/, '');
    if (istPfad(t)) aus.add(t);
  }
  return [...aus];
}

/**
 * Die Frage ohne Pfade, Code-Spans und Links, fuer den zweiten Fragevektor.
 * Reste wie "()" oder " :" werden aufgeraeumt, Laufwerk und Zeilennummer (`C:`, `:142:7`) gehen mit dem Pfad.
 */
export function ohnePfade(text: string): string {
  const orig = String(text ?? '');
  let t = orig.replace(URL_RE, ' ').replace(SPAN_RE, ' ');
  if (pfadeAusFrage(t, { windows: true }).length > 0) {
    t = mitSchraegstrich(t).replace(PFAD_ZEILE_RE, (m: string, zeile = '') => {
      const pfad = m.slice(0, m.length - zeile.length);
      const kern = pfad.replace(/\.+$/, '');
      return istPfad(kern) ? ` ${pfad.slice(kern.length)}` : m;
    });
  }
  if (t === orig) return orig;
  // Leerraum zuerst auf ein Zeichen, dann ohne `\s+` suchen: sonst braucht eine lange Luecke im Text Minuten.
  return t
    .replace(/\s+/g, ' ')
    .replace(/[([] ?[)\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/ ([:,;.)?!])/g, '$1')
    .replace(/([([]) /g, '$1')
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
function gleicheEnden(a: string[], b: string[]): number {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
}

/**
 * Die Pfade der Frage, einmal zerlegt und nach Dateiname abgelegt. Ein eingefuegtes `git status` nennt Tausende:
 * Jeden mit jeder Lektion zu vergleichen, hielt den Prompt bei 1.000 Pfaden und 1.000 Lektionen 1,3 s auf.
 */
function nachDateiname(pfade: string[]): Map<string, string[][]> {
  const aus = new Map<string, string[][]>();
  for (const p of pfade) {
    const s = segmente(p);
    const name = s[s.length - 1];
    if (name === undefined) continue;
    const gleiche = aus.get(name);
    if (gleiche) gleiche.push(s); else aus.set(name, [s]);
  }
  return aus;
}

function besteGuete(frage: Map<string, string[][]>, lektionPfade: unknown): number {
  if (!Array.isArray(lektionPfade)) return 0;
  let best = 0;
  for (const l of lektionPfade) {
    if (typeof l !== 'string') continue;
    const b = segmente(l);
    for (const a of frage.get(b[b.length - 1] ?? '') ?? []) best = Math.max(best, gleicheEnden(a, b));
  }
  return best;
}

/** Beste Pfadguete einer Frage gegen alle `file_paths` einer Lektion. */
export function pfadGuete(fragePfade: string[], lektionPfade: unknown): number {
  return besteGuete(nachDateiname(fragePfade), lektionPfade);
}

export interface PfadTreffer<L extends EinblendLektion = EinblendLektion> {
  lektion: L;
  guete: number;
  belege: number;
  /** Bedeutungsnaehe zur Frage, -2 ohne Vektor. */
  naehe: number;
}

/**
 * Lektionen, deren `file_paths` zu einem Pfad der Frage passen UND die auch
 * inhaltlich etwas mit der Frage teilen: mindestens PFAD_EINBLENDUNG_MIN_BELEGE
 * Frage-Inhaltswoerter im Lektionstext oder, wenn gesetzt, eine Bedeutungsnaehe
 * ab `minNaehe` (so zaehlt der Pfad auch ueber Sprachen hinweg).
 * Ein Pfad allein blendet nichts ein.
 *
 * Sortiert: Pfadguete, dann Naehe, dann Belege. Dieselben Filter wie im Wortweg (verdaechtig, nur Teamweites).
 */
export function pfadTreffer<L extends EinblendLektion>(
  fragePfade: string[],
  frage: string,
  lektionen: L[],
  {
    minGuete = PFAD_EINBLENDUNG_MIN_GUETE, minBelege = PFAD_EINBLENDUNG_MIN_BELEGE,
    minNaehe = Infinity, naeheVon = () => -2,
  }: { minGuete?: number; minBelege?: number; minNaehe?: number; naeheVon?: (l: L) => number } = {},
): PfadTreffer<L>[] {
  if (fragePfade.length === 0) return [];
  const tokens = torWoerter(frage);
  const pfade = nachDateiname(fragePfade);
  const aus: PfadTreffer<L>[] = [];
  for (const l of lektionen) {
    const guete = besteGuete(pfade, l.file_paths);
    if (guete < minGuete || !darfEingeblendetWerden(l)) continue;
    const belege = zaehleBelege(tokens, heuhaufenText(lektionsText(l as Record<string, unknown>)));
    const naehe = naeheVon(l);
    if (belege >= minBelege || naehe >= minNaehe) aus.push({ lektion: l, guete, belege, naehe });
  }
  return aus.sort((a, b) => (b.guete - a.guete) || (b.naehe - a.naehe) || (b.belege - a.belege));
}
