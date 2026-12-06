// Grok Build (xAI, `grok`) — dieselbe Einblendung, ueber den einen Hook-Lauf.
//
// ── Was Grok dem Modell zeigt (Doku 10-hooks.md, die Grok mitbringt) ──
//
//   • Ins Modell kommt NUR `{"hookSpecificOutput":{"hookEventName":"PreToolUse",
//     "additionalContext":"…"}}` aus PreToolUse (und aus PostToolUse).
//   • SessionStart liest nur ein oberstes `systemMessage` (der Nutzer sieht es,
//     das Modell nicht). UserPromptSubmit: Ausgabe und additionalContext fallen weg.
//
// Darum der Umweg, wie bei Copilot CLI (copilot-hook.ts):
//   SessionStart und UserPromptSubmit rechnen die Einblendung und legen sie als
//   "ausstehend" ab; der naechste PreToolUse liefert sie genau einmal. Dazu kommt
//   die Dateieinblendung vor Schreibwerkzeugen wie bei Claude (Lektionen zum Pfad).
//
// Ablage: eine kleine JSON-Datei je Sitzung im Temp-Ordner,
// `cachly-grok-pending-<sha256(sessionId), 16 Hex>.json`. Eintraege, die aelter
// als sechs Stunden sind, zaehlen nicht. Zugestellt wird ueber Umbenennen
// (atomar): laufen zwei Werkzeuge gleichzeitig, bekommt nur eines den Text.
//
// PreToolUse feuert vor JEDEM Werkzeug. Darum prueft das kleine Skript in
// .grok/hooks/ (buildGrokHook in ambient-hooks.ts) vorab, ob es etwas zu tun gibt,
// und beantwortet den Rest mit `{}`, ohne das Buendel zu laden.
//
// Nie eine `decision`: der Hook lenkt die Freigabe nicht, er gibt nur Kontext.
// Jeder Fehler endet mit `{}` — ein Hook darf kein Werkzeug aufhalten.
//
// Belegt mit einem angemeldeten Lauf (grok 2.0.7, 07.12.2026, `grok -p --trust`):
// Briefing und die Lektionen zur Frage kamen beim ersten Werkzeugaufruf beim
// Modell an, danach war die Ablage leer. Der Text des Prompts steht in keinem
// dokumentierten Feld; darum zaehlen `prompt`, `userPrompt`, `message` (erstes nicht leeres).

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { HookPayload } from './ambient-cli.js';
import { kontextAus } from './cursor-hook.js';
import { hookAusgabe } from './einblendung.js';

/** Argument, mit dem das kleine Skript in .grok/hooks/ das Buendel ruft. */
export const GROK_FLAG = '--grok';

export type GrokEreignis = 'SessionStart' | 'UserPromptSubmit' | 'PreToolUse' | 'Stop';

/** Die Ereignisse, die setup/init in .grok/hooks/cachly.json verdrahtet. */
export const GROK_HOOK_EVENTS: readonly GrokEreignis[] = ['SessionStart', 'UserPromptSubmit', 'PreToolUse'];

/**
 * Der eine Satz, der Grok-Nutzern sagt, was nach dem Einrichten noch fehlt
 * (init-Schlussmeldung). Grok fuehrt Projekt-Hooks erst aus, wenn der Ordner
 * mit /hooks-trust bestaetigt ist.
 */
export const GROK_FREIGABE_HINWEIS =
  'Open `grok` in this folder and run `/hooks-trust` once — Grok skips project hooks until the folder is trusted.';

/** Die Antwort, wenn es nichts zu sagen gibt — Grok liest JSON. */
export const GROK_LEER = '{}';

/** Werkzeuge, die eine Datei schreiben (Grok- und Claude-Namen). Dort kommen Lektionen zum Pfad. */
export const GROK_SCHREIB_WERKZEUGE: readonly string[] = [
  'search_replace', 'write', 'hashline_edit', 'Edit', 'Write', 'MultiEdit', 'StrReplace',
];

/** Ausstehender Text ist nach dieser Zeit wertlos. */
export const GROK_ABLAGE_FRIST_MS = 6 * 60 * 60 * 1000;
/** Hoechstens so viele Zeichen warten je Sitzung auf die Zustellung. */
export const GROK_ABLAGE_MAX_ZEICHEN = 6000;

export interface GrokNutzlast {
  hook_event_name?: string;
  hookEventName?: string;
  sessionId?: string;
  session_id?: string;
  cwd?: string;
  workspaceRoot?: string;
  prompt?: unknown;
  userPrompt?: unknown;
  message?: unknown;
  toolName?: string;
  tool_name?: string;
  toolInput?: unknown;
  tool_input?: unknown;
  source?: string;
}

const SNAKE: Record<string, GrokEreignis> = {
  session_start: 'SessionStart',
  user_prompt_submit: 'UserPromptSubmit',
  pre_tool_use: 'PreToolUse',
  stop: 'Stop',
};
const NAMEN = new Set<string>(['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'Stop']);

/** Das Ereignis dieses Laufs: erst das Argument des Befehls, dann die Eingabe. null = keines, das wir bedienen. */
export function grokEreignis(p: GrokNutzlast | null, args: string[]): GrokEreignis | null {
  const arg = args.find((a) => NAMEN.has(a));
  if (arg) return arg as GrokEreignis;
  for (const roh of [p?.hook_event_name, p?.hookEventName]) {
    if (typeof roh !== 'string') continue;
    if (NAMEN.has(roh)) return roh as GrokEreignis;
    if (SNAKE[roh]) return SNAKE[roh];
  }
  return null;
}

function text(x: unknown): string {
  return typeof x === 'string' ? x : '';
}

/** Die Sitzung: aus der Eingabe, sonst aus GROK_SESSION_ID. '' = keine. */
export function grokSitzung(p: GrokNutzlast | null, env: Record<string, string | undefined> = process.env): string {
  return text(p?.sessionId) || text(p?.session_id) || text(env.GROK_SESSION_ID);
}

/** Der Text des Prompts: erstes nicht leeres von `prompt`, `userPrompt`, `message`. */
export function grokPrompt(p: GrokNutzlast | null): string {
  for (const x of [p?.prompt, p?.userPrompt, p?.message]) if (typeof x === 'string' && x.trim()) return x;
  return '';
}

/** Name des Werkzeugs (`toolName`, sonst `tool_name`). */
export function grokWerkzeug(p: GrokNutzlast | null): string {
  return text(p?.toolName) || text(p?.tool_name);
}

/** Pfad der Datei, die ein Schreibwerkzeug anfasst (`file_path`, `path`, `filePath`). '' = keiner. */
export function grokDatei(p: GrokNutzlast | null): string {
  const roh = p?.toolInput ?? p?.tool_input;
  if (!roh || typeof roh !== 'object') return '';
  const i = roh as Record<string, unknown>;
  for (const k of ['file_path', 'path', 'filePath']) {
    const v = i[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return '';
}

/** true: ein Schreibwerkzeug mit lesbarem Pfad. */
export function grokSchreibt(p: GrokNutzlast | null): boolean {
  return GROK_SCHREIB_WERKZEUGE.includes(grokWerkzeug(p)) && !!grokDatei(p);
}

// ── Ablage ────────────────────────────────────────────────────────────────────

/** Ordner der Ablage: Temp-Ordner; `CACHLY_GROK_ABLAGE` ueberschreibt ihn (Tests). */
export function grokAblageOrdner(env: Record<string, string | undefined> = process.env): string {
  return env.CACHLY_GROK_ABLAGE || tmpdir();
}

const PRAEFIX = 'cachly-grok-pending-';

/** Dateiname der Ablage einer Sitzung. */
export function grokAblageName(sitzung: string): string {
  return `${PRAEFIX}${createHash('sha256').update(sitzung).digest('hex').slice(0, 16)}.json`;
}

interface Eintrag { ts: number; text: string }

function liesAblage(pfad: string, jetzt: number): Eintrag[] {
  try {
    const j = JSON.parse(readFileSync(pfad, 'utf8')) as { eintraege?: unknown };
    if (!Array.isArray(j.eintraege)) return [];
    return j.eintraege.filter((e): e is Eintrag =>
      !!e && typeof (e as Eintrag).ts === 'number' && typeof (e as Eintrag).text === 'string'
      && (e as Eintrag).text !== '' && jetzt - (e as Eintrag).ts <= GROK_ABLAGE_FRIST_MS);
  } catch {
    return [];
  }
}

/** Haelt die Summe unter der Grenze: aelteste Eintraege fallen zuerst, ein einzelner zu langer wird gekuerzt. */
function begrenze(eintraege: Eintrag[]): Eintrag[] {
  const liste = [...eintraege];
  const summe = () => liste.reduce((n, e) => n + e.text.length + 2, 0);
  while (liste.length > 1 && summe() > GROK_ABLAGE_MAX_ZEICHEN) liste.shift();
  if (liste.length === 1 && liste[0].text.length > GROK_ABLAGE_MAX_ZEICHEN) {
    liste[0] = { ...liste[0], text: liste[0].text.slice(0, GROK_ABLAGE_MAX_ZEICHEN) };
  }
  return liste;
}

/**
 * Legt Text fuer die Sitzung ab. `ersetzen`: ein neues Briefing verdraengt, was
 * noch wartet; sonst kommt der Text ans Ende (neuester zuletzt). Wirft nie.
 */
export function grokLegeAb(sitzung: string, inhalt: string, opt: { ersetzen?: boolean; ordner?: string; jetzt?: number } = {}): boolean {
  try {
    if (!sitzung || !inhalt.trim()) return false;
    const jetzt = opt.jetzt ?? Date.now();
    const pfad = join(opt.ordner ?? grokAblageOrdner(), grokAblageName(sitzung));
    const alt = opt.ersetzen ? [] : liesAblage(pfad, jetzt);
    const neu = begrenze([...alt, { ts: jetzt, text: inhalt }]);
    const tmp = `${pfad}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ eintraege: neu }), 'utf8');
    renameSync(tmp, pfad);
    return true;
  } catch {
    return false;
  }
}

/** true, wenn fuer die Sitzung eine Ablage liegt (ohne sie zu lesen). */
export function grokHatAblage(sitzung: string, ordner: string = grokAblageOrdner()): boolean {
  return !!sitzung && existsSync(join(ordner, grokAblageName(sitzung)));
}

/**
 * Holt den wartenden Text der Sitzung und loescht ihn — genau einmal. Das
 * Umbenennen ist atomar: wer verliert, findet die Datei nicht mehr. '' = nichts.
 */
export function grokHole(sitzung: string, opt: { ordner?: string; jetzt?: number } = {}): string {
  try {
    if (!sitzung) return '';
    const ordner = opt.ordner ?? grokAblageOrdner();
    const pfad = join(ordner, grokAblageName(sitzung));
    if (!existsSync(pfad)) return '';
    const mein = `${pfad}.${process.pid}.${Date.now()}.claim`;
    try { renameSync(pfad, mein); } catch { return ''; }
    const eintraege = liesAblage(mein, opt.jetzt ?? Date.now());
    try { unlinkSync(mein); } catch { /* bleibt liegen: raeumeAuf */ }
    return eintraege.map((e) => e.text).join('\n\n');
  } catch {
    return '';
  }
}

/** Loescht abgelaufene Ablagen im Ordner (aelter als die Frist). Wirft nie. */
export function grokRaeumeAuf(ordner: string = grokAblageOrdner(), jetzt: number = Date.now()): void {
  try {
    for (const n of readdirSync(ordner)) {
      if (!n.startsWith(PRAEFIX)) continue;
      const pfad = join(ordner, n);
      try { if (jetzt - statSync(pfad).mtimeMs > GROK_ABLAGE_FRIST_MS) unlinkSync(pfad); } catch { /* weg oder gesperrt */ }
    }
  } catch { /* kein Ordner */ }
}

// ── Lauf ──────────────────────────────────────────────────────────────────────

/** Nur die Felder, die der Hook-Lauf braucht — dieselben Namen wie bei Claude. */
export function claudeNutzlast(e: GrokEreignis, p: GrokNutzlast): HookPayload {
  const session_id = grokSitzung(p) || undefined;
  const cwd = text(p.cwd) || text(p.workspaceRoot) || undefined;
  if (e === 'SessionStart') return { hook_event_name: 'SessionStart', source: text(p.source) || 'startup', session_id, cwd };
  if (e === 'PreToolUse') {
    // Eine Datei wie `Edit` bei Claude: der Pfad der angefassten Datei.
    return { hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: grokDatei(p) }, session_id, cwd };
  }
  return { hook_event_name: 'UserPromptSubmit', prompt: grokPrompt(p), session_id, cwd };
}

export interface GrokAufruf {
  payload: GrokNutzlast | null;
  args: string[];
  /** Der bestehende Hook-Lauf fuer eine Claude-Nutzlast (ambient-hook.ts hookAntwort). */
  claudeLauf: (raw: string, claudeEreignis: string) => Promise<string>;
  /** Nur Tests: Ordner der Ablage. */
  ablage?: string;
  /** Nur Tests: Umgebung (GROK_SESSION_ID). */
  env?: Record<string, string | undefined>;
}

/** Was der Grok-Hook auf stdout schreibt: immer JSON, nie leer. Wirft nie. */
export async function grokHookAntwort(c: GrokAufruf): Promise<string> {
  try {
    const e = grokEreignis(c.payload, c.args);
    if (!e || e === 'Stop' || !c.payload) return GROK_LEER;
    const p = c.payload;
    const sitzung = grokSitzung(p, c.env);
    const ordner = c.ablage ?? grokAblageOrdner(c.env);

    if (e === 'SessionStart' || e === 'UserPromptSubmit') {
      if (!sitzung) return GROK_LEER;
      if (e === 'UserPromptSubmit' && !grokPrompt(p)) return GROK_LEER;
      const claude = claudeNutzlast(e, { ...p, sessionId: sitzung });
      const kontext = kontextAus(await c.claudeLauf(JSON.stringify(claude), e));
      if (kontext) grokLegeAb(sitzung, kontext, { ersetzen: e === 'SessionStart', ordner });
      grokRaeumeAuf(ordner);
      return GROK_LEER;
    }

    // PreToolUse: erst, was wartet; sonst die Lektionen zur Datei, die ein Schreibwerkzeug anfasst.
    const wartet = grokHole(sitzung, { ordner });
    if (wartet) return hookAusgabe('PreToolUse', wartet) || GROK_LEER;
    if (!grokSchreibt(p)) return GROK_LEER;
    const claude = claudeNutzlast('PreToolUse', { ...p, sessionId: sitzung });
    return hookAusgabe('PreToolUse', kontextAus(await c.claudeLauf(JSON.stringify(claude), 'PreToolUse'))) || GROK_LEER;
  } catch {
    return GROK_LEER;
  }
}
