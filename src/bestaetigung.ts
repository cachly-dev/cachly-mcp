// Ein Update ohne neue Tatsache von jemand anderem ist eine Bestaetigung.
//
// ── Warum es das gibt (Cursor-Messung 05.12.2026, Befund E) ─────────────────
//
// Im Demo-Brain stand die Vorfall-Lektion `db:checkout-pool-size` (@heinrich via
// claude-code): Pool bei 20 lassen, 4 Repliken x 100 = 400 > max_connections=100,
// Dateien, Commit. Cursor (@lena) rief in jedem Lauf learn_from_attempts mit
// demselben Thema auf, um sie zu "bestaetigen". Die Grund-Pflicht hielt das
// nicht auf: erst "Update rejected", beim naechsten Aufruf kam ein Grund
// ("Same request again; verified still valid against pool.ts ..."). In 5 Laeufen
// wurde die Lektion 4-mal ueberschrieben; am Ende stand dort eine kurze
// Ablehnungsnotiz von @lena statt der Vorfall-Lektion.
//
// ── Warum 0.14.14 nicht reichte (Cursor-Lauf 8, 05.12.2026 ~18:25) ─────────
//
// 0.14.14 liess einen anderen Schreiber ersetzen, sobald seine Fassung EINE
// neue Tatsache trug. Cursor schrieb "Kept max at 20 (4x20=80 of 100)": die 80
// ist nur ausgerechnet, galt aber als neu. Damit ging auch der Wechsel
// partial -> success durch, und die Vorbehalte des Originals ("not verified
// against telemetry") waren weg. Wer nacherzaehlt, fuegt fast immer eine
// Einzelheit hinzu; an der Tatsachen-Erkennung laesst sich das nicht dicht
// machen. Darum ersetzt ein anderer Schreiber seit 0.14.15 GAR NICHT mehr.
//
// ── Die Regel ───────────────────────────────────────────────────────────────
//
//   Gleicher Schreiber (Autor, sonst     Update wie bisher. Umformulieren der
//   Agent; gleicherSchreiber)
//                                        eigenen Lektion bleibt erlaubt (die
//                                        entscheidende Zahl nach vorn holen).
//   Schreiber unbekannt (alte Lektion)   Update wie bisher.
//   Anderer Schreiber, anderes Ergebnis  Abgewiesen, nichts geschrieben. Wege:
//                                        lesson_verified (haelt=true/false)
//                                        oder ein neues Thema mit `ersetzt`.
//   Anderer Schreiber, gleiches          Bestaetigung: Text, Ergebnis und
//   Ergebnis, keine neue Tatsache        Urheber bleiben; verified_at und das
//                                        Pruefprotokoll aendern sich.
//   Anderer Schreiber, gleiches          Nachtrag: wie die Bestaetigung, und
//   Ergebnis, neue Tatsache              seine Fassung steht UNTER der Lektion
//                                        (`nachtraege`, hoechstens 5), mit Name.
//
// "Neu" heisst: weder in der Lektion noch in einem frueheren Nachtrag. Wer
// dieselbe Fassung jeden Lauf wieder schickt, bestaetigt nur.
//
// "Tatsache" heisst: eine Zahl, ein Pfad oder Dateiname, ein Bezeichner mit _
// oder Binnenmajuskel. Woerter zaehlen nicht: eine Umformulierung bringt
// Woerter, eine Korrektur bringt (fast immer) eine Zahl, eine Datei oder einen
// Befehl. Datumsangaben zaehlen nicht ("geprueft am 05.12." ist keine neue
// Tatsache ueber die Sache).

/** Die Felder einer Lektion, die Tatsachen tragen. */
export interface TatsachenFelder {
  what_worked?: unknown;
  what_failed?: unknown;
  context?: unknown;
  file_paths?: unknown;
  commands?: unknown;
}

const DATUM = /^(\d{1,2}\.\d{1,2}\.(\d{2,4})?|\d{4}-\d{2}-\d{2}(t[\d:.]+z?)?)$/;
// Uhrzeit ("08:44", "08:44:28") und ISO-Zeitstempel ("2026-12-05t10:00:00z") sind wie Datumsangaben keine
// Tatsache. Geprueft wird VOR dem Zerlegen am Doppelpunkt, sonst blieben "08" und "44" als Zahlen stehen.
const UHRZEIT = /^\d{1,2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?(?:z|[+-]\d{2}:?\d{2})?$/;
const ISO_ZEIT = /^\d{4}-\d{2}-\d{2}t\d{1,2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?(?:z|[+-]\d{2}:?\d{2})?$/;
const ZAHL_MIT_EINHEIT = /^(\d+(?:[.,]\d+)?)([a-z%]{1,3})$/;

function alsText(x: unknown): string {
  if (typeof x === 'string') return x;
  if (Array.isArray(x)) return x.filter((e) => typeof e === 'string').join(' ');
  return '';
}

/** Satzzeichen am Rand. Der Blick zurueck haelt lange Ketten linear (Audit 12/2026). */
const RAND = /^[.!?…-]+|(?<![.!?…])[.!?…]+$/g;

/** Fuegt einen Pfad und seinen Dateinamen hinzu ("src/db/pool.ts" und "pool.ts"). */
function pfadDazu(menge: Set<string>, pfad: string): void {
  const p = pfad.replace(/\\/g, '/').replace(/(?<!\/)\/+$/, '');
  if (!p) return;
  menge.add(p);
  const name = p.split('/').pop();
  if (name) menge.add(name);
}

/** Die Tatsachen eines Textes, kleingeschrieben. */
export function tatsachenAus(text: string): Set<string> {
  const menge = new Set<string>();
  const roh = String(text ?? '').toLowerCase();
  for (const stueck of roh.split(/[\s()[\]{}<>,;"'`|*=]+/)) {
    const ohneRand = stueck.replace(RAND, '');
    if (UHRZEIT.test(ohneRand) || ISO_ZEIT.test(ohneRand) || DATUM.test(stueck)) continue;
    // "replicas:4" und "max_connections=100" in ihre Teile; ":" in Adressen (http://) bleibt im Pfad.
    const teile = /^[a-z][a-z0-9+.-]*:\/\//.test(stueck) ? [stueck] : stueck.split(':');
    for (const t0 of teile) {
      const t = t0.replace(RAND, '');
      if (!t || DATUM.test(t) || DATUM.test(t0)) continue;
      if (t.includes('/') || t.includes('\\')) { pfadDazu(menge, t); continue; }
      if (/[a-z0-9]\.[a-z][a-z0-9]{0,5}$/.test(t) && !/^\d/.test(t)) { menge.add(t); continue; }
      if (/\d/.test(t)) {
        const m = ZAHL_MIT_EINHEIT.exec(t);
        menge.add(m ? m[1]! : t);
        continue;
      }
      if (t.includes('_')) { menge.add(t); continue; }
    }
  }
  // Binnenmajuskel steht nur im Original (vor dem Kleinschreiben).
  for (const m of String(text ?? '').matchAll(/\b[a-z]+[A-Z][A-Za-z0-9]*\b/g)) menge.add(m[0].toLowerCase());
  return menge;
}

/** Alle Tatsachen einer Lektion (Text, Kontext, Dateien, Befehle). */
export function tatsachenDerLektion(l: TatsachenFelder): Set<string> {
  const menge = tatsachenAus([alsText(l.what_worked), alsText(l.what_failed), alsText(l.context), alsText(l.commands)].join(' '));
  if (Array.isArray(l.file_paths)) for (const p of l.file_paths) if (typeof p === 'string') pfadDazu(menge, p.toLowerCase());
  return menge;
}

/** Tatsachen der neuen Fassung, die in der alten fehlen. */
export function neueTatsachen(alt: TatsachenFelder, neu: TatsachenFelder): string[] {
  const vorher = tatsachenDerLektion(alt);
  return [...tatsachenDerLektion(neu)].filter((t) => !vorher.has(t));
}

function agentVon(source: unknown): string {
  const roh = source && typeof source === 'object' ? (source as { agent?: unknown }).agent : undefined;
  return typeof roh === 'string' && roh !== 'unbekannt' ? roh.split('/')[0]!.trim().toLowerCase() : '';
}

// Ein KI-Name ist kein Mensch. Gemessen am Haus-Brain (05.12.2026, nach Lauf 8):
// alle 3 "fremden" Fassungspaare der letzten 90 Tage waren Heinrichs eigene
// Sitzungen, einmal mit author "heinrich", einmal "claude" oder "claude-code".
// Ohne diesen Filter haetten sie nur noch einen Nachtrag schreiben duerfen.
const KI_NAMEN = new Set([
  'claude', 'claude-code', 'claude code', 'cursor', 'codex', 'copilot', 'github-copilot',
  'gemini', 'antigravity', 'grok', 'windsurf', 'cline', 'continue', 'zed', 'opencode', 'hermes', 'hermes-agent',
  'assistant', 'ai', 'agent', 'bot', 'unknown', 'unbekannt',
]);

/** Der Mensch hinter `author`, kleingeschrieben; leer, wenn dort nur eine KI steht. */
export function personAus(author: unknown, source?: unknown): string {
  const a = typeof author === 'string' ? author.trim().toLowerCase().replace(/^@/, '') : '';
  if (!a || KI_NAMEN.has(a) || a === agentVon(source)) return '';
  return a;
}

/**
 * Derselbe Schreiber? Tragen beide einen Autor, zaehlt nur der Autor (ein
 * Mensch mit zwei KIs bleibt ein Schreiber). Sonst der Agent ohne Version.
 * undefined: nicht zu sagen (alte Lektion ohne Herkunft) — dann gilt das
 * Update wie bisher.
 *
 * Gemessen am Haus-Brain (05.12.2026, 2506 Fassungspaare der letzten 90 Tage):
 * Fassungen ohne Agent neben solchen mit Agent sind haeufig; ein Vergleich
 * "Autor UND Agent" hielt dort 1290 Paare desselben Menschen fuer fremde
 * Schreiber. Mit dieser Regel: 475 Paare mit geaendertem Text, davon 348
 * gleicher Schreiber (61 ohne neue Tatsache, also Umformulierungen), 124 nicht
 * zu sagen, 3 fremd mit neuer Tatsache, 0 Bestaetigungen. Die 3 "fremden"
 * waren Heinrich mit author "claude"/"claude-code" (personAus); mit dem
 * KI-Namen-Filter (0.14.15) ist es 0. Die Regel trifft den Alltag dort also
 * nicht. Messwerkzeug: .agent/cachly/messungen/bestaetigung-messen.mts.
 */
export function gleicherSchreiber(
  a: { author?: unknown; source?: unknown },
  b: { author?: unknown; source?: unknown },
): boolean | undefined {
  const autorA = personAus(a.author, a.source), autorB = personAus(b.author, b.source);
  if (autorA && autorB) return autorA === autorB;
  const agentA = agentVon(a.source), agentB = agentVon(b.source);
  if (agentA && agentB) return agentA === agentB;
  return undefined;
}

export type UpdateArt = 'update' | 'bestaetigung' | 'nachtrag' | 'ergebniswechsel-fremd';

/** Hoechstens so viele Nachtraege je Lektion; die aeltesten fallen heraus. */
export const NACHTRAEGE_MAX = 5;

/** Die Lektion samt ihren Nachtraegen als EIN Tatsachen-Bestand. */
function mitNachtraegen(l: TatsachenFelder & { nachtraege?: unknown }): TatsachenFelder {
  const liste = Array.isArray(l.nachtraege) ? (l.nachtraege as TatsachenFelder[]).filter((n) => n && typeof n === 'object') : [];
  const alle = [l, ...liste];
  return {
    what_worked: alle.map((x) => alsText(x.what_worked)).join(' '),
    what_failed: alle.map((x) => alsText(x.what_failed)).join(' '),
    context: alle.map((x) => alsText(x.context)).join(' '),
    commands: alle.map((x) => alsText(x.commands)).join(' '),
    file_paths: alle.flatMap((x) => (Array.isArray(x.file_paths) ? x.file_paths : [])),
  };
}

/**
 * Was ist dieses Update? Siehe die Regel oben. `alt` und `neu` tragen die
 * Tatsachen-Felder, `outcome`, `author` und `source`; `alt` dazu seine
 * `nachtraege`. `neu` in der Antwort: die Tatsachen, die die Fassung mitbringt.
 */
export function updateArt(
  alt: TatsachenFelder & { outcome?: unknown; author?: unknown; source?: unknown; nachtraege?: unknown },
  neu: TatsachenFelder & { outcome?: unknown; author?: unknown; source?: unknown },
): { art: UpdateArt; neu: string[] } {
  if (gleicherSchreiber(alt, neu) !== false) return { art: 'update', neu: [] };
  const dazu = neueTatsachen(mitNachtraegen(alt), neu);
  if (alt.outcome !== neu.outcome) return { art: 'ergebniswechsel-fremd', neu: dazu };
  return { art: dazu.length > 0 ? 'nachtrag' : 'bestaetigung', neu: dazu };
}

/** Ein Nachtrag, wie er in der Lektion steht. */
export interface Nachtrag {
  ts: string;
  by: string;
  author?: string;
  what_worked: string;
  what_failed?: string;
  context?: string;
  file_paths?: string[];
  commands?: string[];
  grund?: string;
  neu: string[];
}

/** Haengt einen Nachtrag an und behaelt die letzten NACHTRAEGE_MAX. */
export function mitNachtrag(bisher: unknown, n: Nachtrag): Nachtrag[] {
  const liste = Array.isArray(bisher) ? (bisher as Nachtrag[]).filter((x) => x && typeof x === 'object') : [];
  return [...liste, n].slice(-NACHTRAEGE_MAX);
}

const NACHTRAG_ZEICHEN = 500;

function kurz(s: string): string {
  const t = s.trim().replace(/\s+/g, ' ');
  return t.length > NACHTRAG_ZEICHEN ? `${t.slice(0, NACHTRAG_ZEICHEN - 1)}…` : t;
}

/** Der Block fuer recall_best_solution; leer ohne Nachtraege. */
export function nachtragBlock(nachtraege: unknown): string {
  if (!Array.isArray(nachtraege)) return '';
  const zeilen = (nachtraege as Partial<Nachtrag>[])
    .filter((n) => n && typeof n === 'object' && typeof n.what_worked === 'string')
    .map((n) => {
      const tag = typeof n.ts === 'string' && !Number.isNaN(Date.parse(n.ts)) ? new Date(n.ts).toLocaleDateString('de-DE') : '?';
      const teile = [
        kurz(n.what_worked!),
        n.what_failed ? `Failed: ${kurz(n.what_failed)}` : '',
        Array.isArray(n.neu) && n.neu.length ? `(new: ${n.neu.slice(0, 8).join(', ')})` : '',
      ].filter(Boolean);
      return `  · ${tag} ${n.by ?? 'unknown'}: ${teile.join(' ')}`;
    });
  if (zeilen.length === 0) return '';
  return ['**Addenda by other writers** (the lesson above stays as its author wrote it):', ...zeilen].join('\n');
}

/**
 * Die Autoren, die hinter der Lektion stehen: der Urheber und wer sie
 * bestaetigt oder ergaenzt hat. Der Abruf zeigt ab zwei "Team-verified".
 */
export function mitAutor(
  lektion: { author?: unknown; authors?: unknown; source?: unknown },
  autor: string | undefined,
  quelle?: unknown,
): string[] {
  const bisher = Array.isArray(lektion.authors)
    ? (lektion.authors as unknown[]).filter((a): a is string => typeof a === 'string' && personAus(a) !== '')
    : personAus(lektion.author, lektion.source) ? [String(lektion.author).trim()] : [];
  const a = (autor ?? '').trim();
  if (!personAus(a, quelle) || bisher.some((b) => b.toLowerCase() === a.toLowerCase())) return bisher;
  return [...bisher, a];
}
