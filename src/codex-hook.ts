// OpenAI Codex CLI — dieselbe Einblendung, ueber den einen Hook-Lauf.
//
// ── Was Codex kann (Rohtext https://developers.openai.com/codex/hooks.md, 11.10.2026) ──
//
//   • `UserPromptSubmit`, Eingabe `prompt`. Antwort
//     `{"hookSpecificOutput":{"hookEventName":"UserPromptSubmit","additionalContext":"…"}}`
//     — "That additionalContext text is added as extra developer context."
//   • `SessionStart` (startup, resume, clear, compact): dieselbe Form.
//   • Gemeinsame Eingabe: `session_id`, `transcript_path`, `cwd`,
//     `hook_event_name`, `model`; zugbezogene Ereignisse dazu `turn_id`.
//
// Das ist Claudes Format, Feld fuer Feld. Der Codex-Lauf bildet darum fast
// nichts um; er baut die Antwort aus dem Text neu (nie eine Block-Antwort).
//
// ── PreToolUse und Stop (0.14.18, geprueft 06.12.2026 mit codex-cli 0.163.0) ──
//
// Beleg 1: `codex app-server`, Anfrage `hooks/list`, listet beide Ereignisse
// (`preToolUse`, `stop`) samt Matcher, Frist und `currentHash`. Beleg 2: das
// Schema im Codex-Repository (codex-rs/hooks/schema/generated) und die Doku.
//
//   • `PreToolUse`: Eingabe `tool_name`, `tool_use_id`, `tool_input`. Eine Datei
//     aendert Codex NUR ueber `apply_patch` (`tool_name: "apply_patch"`, auch
//     wenn der Matcher `Edit` oder `Write` heisst). `tool_input.command` ist
//     der ganze Patch-Text; die Pfade stehen in den Zeilen `*** Add File: …`,
//     `*** Update File: …`, `*** Delete File: …`. Es gibt KEIN `file_path`.
//     Antwort: `{"hookSpecificOutput":{"hookEventName":"PreToolUse",
//     "additionalContext":"…"}}` — "Plain text on stdout is ignored".
//   • `Stop`: Eingabe `last_assistant_message`, `stop_hook_active`,
//     `transcript_path`. "Stop expects JSON on stdout when it exits 0", das
//     Schema kennt hier KEIN `hookSpecificOutput`: darum immer `{}`. Ein
//     `decision: "block"` hiesse "Codex, mach weiter" und kommt nie vor.
//
// Das Protokoll (`transcript_path`) reichen wir NICHT weiter: Codex nennt das
// Format "not a stable interface", und die Pruefungen des Claude-Laufs (Schreib-
// beleg, Belohnung) lesen Claudes Zeilenformat. Auto-Lernen liest die letzte
// Nachricht, wie bei VS Code.
//
// Grenze: Ob Codex die Antwort wirklich ins Modell einblendet, ist hier nur
// ueber Schema und Doku belegt, nicht mit einem Modelllauf (kostet Geld).
//
// Grenze: Codex gibt dem Modell je Hook-Ausgabe "roughly 2,500 tokens"
// (`additionalContextLimit`, Vorgabe 2500); was darueber liegt, landet auf der
// Platte, das Modell sieht nur Anfang und Ende. Die Einblendung bleibt weit
// darunter: hoechstens drei Lektionen je Prompt (Budget 600 Token,
// einblendung.ts) und fuenf im Briefing, je Lektion 120 Zeichen. Gemessen am
// echten Bestand: siehe codex-hook.test.ts.

import type { HookPayload } from './ambient-cli.js';
import { kontextAus } from './cursor-hook.js';
import { hookAusgabe } from './einblendung.js';

/** Argument, mit dem das kleine Skript in .codex/hooks/ das Buendel ruft. */
export const CODEX_FLAG = '--codex';

export type CodexEreignis = 'SessionStart' | 'UserPromptSubmit' | 'PreToolUse' | 'Stop';

/**
 * Die Ereignisse, die setup/autopilot in .codex/hooks.json verdrahtet.
 * Reihenfolge: die alten zwei zuerst. Ihr Befehl und ihre Frist bleiben
 * unveraendert, sonst merkt sich Codex einen neuen Fingerabdruck und der Nutzer
 * muss sie in /hooks erneut freigeben.
 */
export const CODEX_HOOK_EVENTS: readonly CodexEreignis[] = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'Stop'];

/**
 * Der eine Satz, der Codex-Nutzern sagt, was nach dem Einrichten noch fehlt
 * (init-Schlussmeldung; 0.14.17). Codex fuehrt Projekt-Hooks erst aus, wenn der
 * Mensch sie einmal in /hooks bestaetigt hat; bis dahin laeuft es still nur mit MCP.
 * Die Zahl kommt aus CODEX_HOOK_EVENTS, damit sie mit neuen Ereignissen mitwaechst.
 */
export const CODEX_FREIGABE_HINWEIS =
  `Open \`codex\`, type \`/hooks\` and trust the ${CODEX_HOOK_EVENTS.length} cachly hooks once. Until then Codex runs without them.`;

/** Codex' Grenze je Hook-Ausgabe in Token (Doku, "Large hook output"). */
export const CODEX_KONTEXT_GRENZE_TOKEN = 2500;

export interface CodexNutzlast {
  hook_event_name?: string;
  session_id?: string;
  turn_id?: string;
  cwd?: string;
  prompt?: string;
  source?: string;
  /** PreToolUse */
  tool_name?: string;
  tool_input?: unknown;
  /** Stop */
  last_assistant_message?: string | null;
  stop_hook_active?: boolean;
}

/**
 * Die Dateien, die ein `apply_patch`-Text anfasst, in der Reihenfolge des Textes
 * (Format: "*** Begin Patch", dann "*** Add File: p" / "*** Update File: p" /
 * "*** Delete File: p", ggf. "*** Move to: q"). Rein.
 */
export function patchDateien(patch: unknown): string[] {
  if (typeof patch !== 'string') return [];
  const gefunden: string[] = [];
  for (const zeile of patch.split(/\r?\n/)) {
    const m = /^\*\*\* (?:Add|Update|Delete) File: (.+?)\s*$/.exec(zeile);
    if (m && !gefunden.includes(m[1])) gefunden.push(m[1]);
  }
  return gefunden;
}

/** Der Befehlstext aus `tool_input` (Codex: `tool_input.command`). */
function befehlstext(input: unknown): unknown {
  return input && typeof input === 'object' ? (input as { command?: unknown }).command : undefined;
}
const NAMEN = new Set<string>(CODEX_HOOK_EVENTS);

/** Das Ereignis dieses Laufs: aus der Eingabe, sonst aus den Argumenten. null = keines, das wir bedienen. */
export function codexEreignis(p: CodexNutzlast | null, args: string[]): CodexEreignis | null {
  const name = p?.hook_event_name ?? args.find((a) => NAMEN.has(a));
  return name && NAMEN.has(name) ? (name as CodexEreignis) : null;
}

/** Nur die Felder, die der Hook-Lauf braucht — dieselben Namen wie bei Claude. */
export function claudeNutzlast(e: CodexEreignis, p: CodexNutzlast): HookPayload {
  const session_id = typeof p.session_id === 'string' ? p.session_id : undefined;
  const cwd = typeof p.cwd === 'string' ? p.cwd : undefined;
  if (e === 'SessionStart') {
    return { hook_event_name: 'SessionStart', source: typeof p.source === 'string' ? p.source : 'startup', session_id, cwd };
  }
  if (e === 'PreToolUse') {
    // Eine Datei wie `Edit` bei Claude: der Pfad der ersten angefassten Datei.
    const datei = patchDateien(befehlstext(p.tool_input))[0];
    return { hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: datei ? { file_path: datei } : {}, session_id, cwd };
  }
  if (e === 'Stop') {
    return {
      hook_event_name: 'Stop',
      last_assistant_message: typeof p.last_assistant_message === 'string' ? p.last_assistant_message : '',
      stop_hook_active: p.stop_hook_active === true,
      session_id,
      cwd,
    };
  }
  return { hook_event_name: 'UserPromptSubmit', prompt: typeof p.prompt === 'string' ? p.prompt : '', session_id, cwd };
}

export interface CodexAufruf {
  payload: CodexNutzlast | null;
  args: string[];
  /** Der bestehende Hook-Lauf fuer eine Claude-Nutzlast (ambient-hook.ts hookAntwort). */
  claudeLauf: (raw: string, claudeEreignis: string) => Promise<string>;
}

/** Die gueltige Antwort auf Stop: Codex liest dort JSON, Klartext waere ungueltig. */
export const CODEX_STOP_ANTWORT = '{}';

/** Was der Codex-Hook auf stdout schreibt — oder '' ("Exit 0 with no output is treated as success"). Wirft nie. */
export async function codexHookAntwort(c: CodexAufruf): Promise<string> {
  const e = codexEreignis(c.payload, c.args);
  if (!e) return '';
  try {
    if (e === 'PreToolUse') {
      // Nur Dateiaenderungen (apply_patch) mit lesbarem Pfad; Bash, MCP & Co. nie.
      if (c.payload?.tool_name !== 'apply_patch') return '';
      if (!patchDateien(befehlstext(c.payload.tool_input)).length) return '';
    }
    const claude = claudeNutzlast(e, c.payload ?? {});
    const antwort = await c.claudeLauf(JSON.stringify(claude), e);
    // Stop: der Claude-Lauf lernt nebenbei; seine Antwort (eine Block-Frage) gilt hier nie.
    return e === 'Stop' ? CODEX_STOP_ANTWORT : hookAusgabe(e, kontextAus(antwort));
  } catch {
    return e === 'Stop' ? CODEX_STOP_ANTWORT : '';
  }
}
