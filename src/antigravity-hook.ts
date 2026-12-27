// Google Antigravity (CLI `agy` und IDE) — dieselbe Einblendung, ueber den einen Hook-Lauf.
//
// ── Was Antigravity kann (Probe vom 06.12.2026, dreifach) ───────────────────
//
//   • Antigravity laedt `<projekt>/.agents/hooks.json` von selbst. Oberster
//     Schluessel ist ein frei waehlbarer Hook-Name (unserer: `cachly`), darunter
//     Ereignis → Liste von Handlern `{ type: 'command', command, timeout }`.
//   • Antwort auf stdout, damit Text beim Modell ankommt:
//     `{"injectSteps":[{"systemMessage":{"systemMessage":"<text>"}}]}`.
//     Nichts beizutragen: `{}`.
//   • Eingabe (camelCase): hookEventName, conversationId, cwd, workspacePaths,
//     lastUserInput, transcriptPath, modelName ...; PreInvocation zusaetzlich
//     initialNumSteps, invocationNum.
//   • Fallen: (1) Der Hook-Prozess laeuft im Ordner `<projekt>/.agents`, nicht in
//     der Projektwurzel — die Wurzel steht in `cwd` / `workspacePaths`.
//     (2) `lastUserInput` liegt schon bei SessionStart vor. (3) PreInvocation
//     feuert je Prompt mehrfach (einmal je Modellaufruf) — darum blenden wir
//     nur einmal je Prompt ein.
//   • PreToolUse verlangt ein `decision`-Feld, Stop kennt keine Einblendung:
//     beide bedienen wir nicht. Die Hooks fuegen nur Text hinzu, sie sperren nichts.
//   • Ein Verdichten langer Unterhaltungen meldet Antigravity keinem Hook. Darum
//     kommt der Anker (anker.ts) von selbst wieder, wie in jedem Editor ohne Meldung.

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import type { HookPayload } from './ambient-cli.js';
import { kontextAus } from './cursor-hook.js';

/** Argument, mit dem das kleine Skript in .agents/hooks/ das Buendel ruft. */
export const ANTIGRAVITY_FLAG = '--antigravity';

/**
 * Zusatz-Argument des globalen Plugins (~/.gemini/config/plugins/cachly/, 17.12.2026).
 * Antigravity fuehrt Plugin-Hooks UND Projekt-Hooks aus. Hat das Projekt selbst
 * einen cachly-Hook, schweigt der globale, sonst kaeme das Briefing doppelt.
 */
export const ANTIGRAVITY_GLOBAL_FLAG = '--antigravity-global';

/** true, wenn `<wurzel>/.agents/hooks.json` einen Eintrag `cachly` hat. Wirft nie. */
export function projektHatCachlyHook(wurzel: string): boolean {
  try {
    const roh = readFileSync(join(wurzel, '.agents', 'hooks.json'), 'utf8');
    const p = JSON.parse(roh.charCodeAt(0) === 0xfeff ? roh.slice(1) : roh) as unknown;
    return !!p && typeof p === 'object' && !Array.isArray(p) && 'cachly' in (p as Record<string, unknown>);
  } catch {
    return false;
  }
}

export type AntigravityEreignis = 'SessionStart' | 'PreInvocation';

/** Die Ereignisse, die setup/init in .agents/hooks.json verdrahten. */
export const ANTIGRAVITY_HOOK_EVENTS: readonly AntigravityEreignis[] = ['SessionStart', 'PreInvocation'];

export interface AntigravityNutzlast {
  hookEventName?: string;
  conversationId?: string;
  cwd?: string;
  workspacePaths?: unknown;
  lastUserInput?: string;
}

const NAMEN = new Set<string>(ANTIGRAVITY_HOOK_EVENTS);

/**
 * Ereignisse, die universal-setup.ts zusaetzlich verdrahtet (Stop, PostInvocation).
 * Sie blenden nichts ein; der Hook antwortet gueltig mit `{}`. Sie sind der Haken
 * fuer spaetere Module (Selbstbewertung) — ihre Nutzlast ist noch nicht belegt.
 */
export const ANTIGRAVITY_ZUSATZ_EREIGNISSE = ['Stop', 'PostInvocation'] as const;
const ZUSATZ = new Set<string>(ANTIGRAVITY_ZUSATZ_EREIGNISSE);

/** true, wenn dieser Lauf eines der Zusatz-Ereignisse ist. */
export function antigravityZusatzEreignis(p: AntigravityNutzlast | null, args: string[]): boolean {
  const name = p?.hookEventName ?? args.find((a) => ZUSATZ.has(a));
  return !!name && ZUSATZ.has(name);
}

/** Das Ereignis dieses Laufs: aus der Eingabe, sonst aus den Argumenten. null = keines, das wir bedienen. */
export function antigravityEreignis(p: AntigravityNutzlast | null, args: string[]): AntigravityEreignis | null {
  const name = p?.hookEventName ?? args.find((a) => NAMEN.has(a));
  return name && NAMEN.has(name) ? (name as AntigravityEreignis) : null;
}

function text(x: unknown): string | undefined {
  return typeof x === 'string' && x.trim() ? x : undefined;
}

/**
 * Die Projektwurzel. Der Hook-Prozess laeuft in `<projekt>/.agents`; die Wurzel
 * steht in stdin `cwd`, sonst `workspacePaths[0]`, sonst (Ordner heisst
 * `.agents`) im Elternordner des Prozess-Ordners.
 */
export function antigravityWurzel(p: AntigravityNutzlast | null, prozessOrdner: string = process.cwd()): string {
  const aus = text(p?.cwd) ?? (Array.isArray(p?.workspacePaths) ? text(p.workspacePaths[0]) : undefined);
  if (aus) return aus;
  return basename(prozessOrdner) === '.agents' ? dirname(prozessOrdner) : prozessOrdner;
}

/** Bildet die Antigravity-Eingabe auf die Claude-Nutzlast ab. PreInvocation → UserPromptSubmit. */
export function claudeNutzlast(e: AntigravityEreignis, p: AntigravityNutzlast, wurzel: string): HookPayload {
  const session_id = typeof p.conversationId === 'string' ? p.conversationId : undefined;
  return e === 'SessionStart'
    ? { hook_event_name: 'SessionStart', source: 'startup', session_id, cwd: wurzel }
    : { hook_event_name: 'UserPromptSubmit', prompt: typeof p.lastUserInput === 'string' ? p.lastUserInput : '', session_id, cwd: wurzel };
}

/** Die Antwort in Antigravitys Format — immer eine JSON-Zeile. */
export function antigravityAusgabe(kontext: string): string {
  return kontext ? JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: kontext } }] }) : '{}';
}

// ── Einmal je Prompt ────────────────────────────────────────────────────────

const ABLAGE_PRAEFIX = 'cachly-agy-';
const ABLAGE_MAX_ALTER_MS = 6 * 3600_000;

function sha256(s: string, laenge: number): string {
  return createHash('sha256').update(s).digest('hex').slice(0, laenge);
}

function ablagePfad(ordner: string, konversation: string): string {
  return join(ordner, `${ABLAGE_PRAEFIX}${sha256(konversation, 16)}.json`);
}

/** Was je Unterhaltung liegt: der letzte Prompt. */
interface Ablage { fp?: unknown; t?: number }

function leseAblage(pfad: string): Ablage | null {
  try { return JSON.parse(readFileSync(pfad, 'utf8')) as Ablage; } catch { return null; }
}

function schreibeAblage(pfad: string, a: Ablage): void {
  const tmp = `${pfad}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ ...a, t: Date.now() }), 'utf8');
  renameSync(tmp, pfad);
}

/**
 * true, wenn dieser Prompt in dieser Unterhaltung schon eingeblendet wurde.
 * Sonst merkt sich die Funktion ihn (atomar: Temp-Datei + rename) und gibt
 * false zurueck. Wirft nie; kann die Ablage nicht schreiben, gilt der Prompt
 * als neu (lieber doppelt als nie).
 */
export function promptSchonGesehen(konversation: string, prompt: string, ordner: string = tmpdir()): boolean {
  try {
    const pfad = ablagePfad(ordner, konversation);
    const fp = sha256(prompt, 64);
    const alt = leseAblage(pfad) ?? {}; // keine oder kaputte Ablage = neuer Prompt
    if (alt.fp === fp) return true;
    schreibeAblage(pfad, { fp });
    return false;
  } catch {
    return false;
  }
}

/**
 * Raeumt Ablagen weg, die aelter als 6 Stunden sind. Wirft nie. Nur im Nebenlauf: bis 27.12.2026 las
 * jeder Sitzungsstart dafuer den ganzen Temp-Ordner (Messung an raeumeWissensVorraete, wissenssuche.ts).
 */
export function raeumeAblagen(ordner: string = tmpdir(), jetzt: number = Date.now()): void {
  try {
    if (!existsSync(ordner)) return;
    for (const n of readdirSync(ordner)) {
      if (!n.startsWith(ABLAGE_PRAEFIX) || !n.endsWith('.json')) continue;
      const pfad = join(ordner, n);
      try {
        if (jetzt - statSync(pfad).mtimeMs > ABLAGE_MAX_ALTER_MS) unlinkSync(pfad);
      } catch { /* ein anderer Lauf war schneller */ }
    }
  } catch { /* egal */ }
}

export interface AntigravityAufruf {
  payload: AntigravityNutzlast | null;
  args: string[];
  /** Der bestehende Hook-Lauf fuer eine Claude-Nutzlast (ambient-hook.ts hookAntwort). */
  claudeLauf: (raw: string, claudeEreignis: string) => Promise<string>;
  /** Nur Tests: Ordner der Ablage fuer "einmal je Prompt". */
  ablageOrdner?: string;
  /** Nur Tests: Ordner des Hook-Prozesses statt process.cwd(). */
  prozessOrdner?: string;
}

/** Was der Antigravity-Hook auf stdout schreibt. Wirft nie. '' nur fuer Ereignisse, die wir nicht bedienen. */
export async function antigravityHookAntwort(c: AntigravityAufruf): Promise<string> {
  const e = antigravityEreignis(c.payload, c.args);
  if (!e) return antigravityZusatzEreignis(c.payload, c.args) ? '{}' : '';
  try {
    const p = c.payload ?? {};
    const wurzel = antigravityWurzel(p, c.prozessOrdner);
    // Globales Plugin: der Projekt-Hook hat Vorrang (dort steht auch die Instanz des Projekts).
    if (c.args.includes(ANTIGRAVITY_GLOBAL_FLAG) && projektHatCachlyHook(wurzel)) return '{}';
    const claude = claudeNutzlast(e, p, wurzel);
    const konversation = claude.session_id ?? '';
    if (e !== 'SessionStart') {
      // Ohne Prompt nichts einzublenden; derselbe Prompt nur einmal (Falle 3).
      if (!claude.prompt?.trim()) return '{}';
      if (promptSchonGesehen(konversation, claude.prompt, c.ablageOrdner)) return '{}';
    }
    return antigravityAusgabe(kontextAus(await c.claudeLauf(JSON.stringify(claude), claude.hook_event_name!)));
  } catch {
    return '{}';
  }
}
