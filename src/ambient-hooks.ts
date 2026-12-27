// Ambient Recall (Phase 4) — Claude Code hook-script generators.
//
// Builds the SessionStart + UserPromptSubmit hook scripts (and the
// .claude/settings.json fragment that wires them) so recall is PUSHED into
// context automatically, without the agent having to remember to call it
// (roadmap §6.1). This is the packaging that turns cachly's existing recall
// into "memory that is just there".
//
// Design mirrors cls-hook.ts:
//   • Pure string builders — exhaustively unit-tested.
//   • No untrusted input is interpolated into the script; the hook payload
//     (which contains the user's prompt) is piped to the CLI on stdin, never
//     spliced into shell/JS source.
//   • Versioned so installers can upgrade old hooks in place.
//   • Graceful: a crashing hook must NEVER block the agent — every path exits 0
//     with no output, so Claude Code simply proceeds without the extra context
//     (§6.3 guardrail 5).

import { existsSync, readFileSync } from 'node:fs';
import { readFile, writeFile, chmod, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CURSOR_FLAG, type CursorEreignis } from './cursor-hook.js';
import { COPILOT_FLAG, COPILOT_HOOK_EVENTS, type CopilotEreignis } from './copilot-hook.js';
import { CODEX_FLAG, CODEX_HOOK_EVENTS, type CodexEreignis } from './codex-hook.js';
import { GEMINI_FLAG, GEMINI_HOOK_EVENTS, type GeminiEreignis } from './gemini-hook.js';
import { ANTIGRAVITY_FLAG, ANTIGRAVITY_GLOBAL_FLAG, ANTIGRAVITY_HOOK_EVENTS, type AntigravityEreignis } from './antigravity-hook.js';
import { GROK_FLAG, GROK_HOOK_EVENTS, GROK_SCHREIB_WERKZEUGE, type GrokEreignis } from './grok-hook.js';
import { schreibeSicher } from './datei-sicher.js';
import { istCachlyEintrag } from './hook-zugang.js';
import { istPluginAktiv } from './plugins/registry.js';

/**
 * Bumped whenever a hook script changes so installers can upgrade old hooks.
 * v3: hooks became Node scripts (.mjs) invoked as `node "<path>"` — the
 * cross-platform shape from the Claude Code hooks guide. The v1/v2 POSIX shell
 * scripts silently never ran on native Windows (no /bin/sh); Node is already a
 * hard requirement of this package, so the hook now runs identically on
 * Windows, macOS and Linux.
 * v4 (GROW-015): the script no longer embeds the caller's key as a string
 * literal. It resolves CACHLY_JWT at run time from the environment instead,
 * so a `.claude/hooks/` script that gets committed to a repo never leaks a
 * secret. Bumping the version replaces old v1-v3 scripts (which DID embed
 * the key) the next time setup/autopilot runs.
 * v5 (11.10.2026): no npx. Each script loads the hook bundle that sits next
 * to it (HOOK_BUENDEL, copied by installAmbientHooks) in the same process.
 * v4 spawned `npx -y @cachly-dev/mcp-server@latest ambient-recall` per prompt:
 * measured 7.7 s warm and 17.1 s cold against a 10 s limit.
 */
export const AMBIENT_HOOK_VERSION = 'v5';

/**
 * The CLI subcommand that runs one hook from the published package
 * (`cachly ambient-recall`). Hooks from v5 on no longer call it; it stays for
 * project hooks from before v5, and runs the same function as the bundle
 * (ambient-hook.ts).
 */
export const AMBIENT_CLI_SUBCOMMAND = 'ambient-recall';

/**
 * The npx-free hook bundle: one file, no node_modules, built from
 * src/ambient-hook-start.ts by scripts/plugin-hooks-schreiben.mjs. It lives in
 * the package under hooks/ (the plugin calls it there) and is copied next to
 * the project hook scripts under .claude/hooks/.
 */
export const HOOK_BUENDEL = 'cachly-ambient-einblendung.mjs';

export type AmbientHookEvent = 'SessionStart' | 'UserPromptSubmit' | 'PreToolUse' | 'Stop';

/**
 * Ereignisse, die nur das Plugin verdrahtet (16.12.2026). Die Projekt-Installation
 * bleibt bei AmbientHookEvent: VS Code und JetBrains bauen dasselbe settings-Fragment
 * selbst und vergleichen es mit SETTINGS_VORLAGE.
 */
export type PluginZusatzEreignis = 'PreCompact' | 'PostToolUse' | 'PostToolUseFailure';

export interface AmbientHookOptions {
  instanceId: string;
  /**
   * Accepted for backward compatibility but never embedded in the generated
   * script (GROW-015): the hook resolves its key at run time (hook-zugang.ts).
   */
  apiKey?: string;
  /** Adresse der API. Vorgabe: CACHLY_API_URL beim Einrichten. '' = keine Zeile (Vorlage). */
  apiUrl?: string;
}

/**
 * Die Zeile mit der eigenen API-Adresse (`--api-url`). Claude Code startet Hooks ohne
 * das env aus .mcp.json: ohne die Zeile gingen Prompt und Schluessel eines
 * selbst betriebenen Servers an api.cachly.dev (belegt 24.12.2026).
 */
function apiZeile(apiUrl: string | undefined): string[] {
  try {
    const u = new URL((apiUrl ?? process.env.CACHLY_API_URL ?? '').trim());
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.origin === 'https://api.cachly.dev') return [];
    return [`process.env.CACHLY_API_URL ||= '${jsString(u.href.replace(/\/+$/, ''))}';`];
  } catch {
    return [];
  }
}

/** Escape a value for embedding inside a single-quoted JS string literal. */
function jsString(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

/**
 * One project hook script (v5): bakes in the instance id the user chose for
 * this project, then loads the bundle next to it in the same process — no
 * child process, no npx. The bundle reads the payload on stdin, resolves the
 * key at run time (GROW-015: never a literal here) and always exits 0.
 */
function buildHook(event: AmbientHookEvent, opts: AmbientHookOptions): string {
  return [
    `#!/usr/bin/env node`,
    `// cachly Ambient Recall — ${event} ${AMBIENT_HOOK_VERSION}`,
    `// Pushes relevant memory into context automatically. Cross-platform Node hook`,
    `// (no shell script — runs identically on Windows/macOS/Linux). Never blocks`,
    `// the agent: every failure path exits 0 with no output (graceful degrade).`,
    `// Runs the hook bundle next to this file (${HOOK_BUENDEL}) in this process.`,
    `process.env.CACHLY_BRAIN_INSTANCE_ID = '${jsString(opts.instanceId)}';`,
    ...apiZeile(opts.apiUrl),
    `process.env.CACHLY_HOOK_EVENT = '${jsString(event)}';`,
    `process.argv.splice(2, process.argv.length, '${jsString(event)}');`,
    `try {`,
    `  await import('./${HOOK_BUENDEL}');`,
    `} catch {`,
    `  process.exit(0);`,
    `}`,
  ].join('\n');
}

/**
 * Platzhalter der Skript-Vorlage fuer das JetBrains-Plugin. Das Plugin
 * (Kotlin) kann buildHook nicht aufrufen und schrieb bis 0.9.7 eine eigene
 * Abschrift — die blieb bei v3 stehen, mit npx je Prompt (7,7 s warm, 17,1 s
 * kalt gegen 10 s Grenze). Seit 04.11.2026 liest es diese Vorlage aus seinen
 * Ressourcen (scripts/plugin-hooks-schreiben.mjs schreibt sie dorthin) und
 * setzt Ereignis und Instanz ein, escaped wie jsString.
 */
export const VORLAGE_EREIGNIS = '__CACHLY_EREIGNIS__';
export const VORLAGE_INSTANZ = '__CACHLY_INSTANZ__';
export const HOOK_VORLAGE = 'cachly-ambient-vorlage.mjs';

/** Das Projekt-Skript mit Platzhaltern statt Ereignis und Instanz. */
export function buildAmbientHookVorlage(): string {
  return buildHook(VORLAGE_EREIGNIS as AmbientHookEvent, { instanceId: VORLAGE_INSTANZ, apiUrl: '' });
}

/**
 * Where the bundle sits in this package: `hooks/` next to `src/` in the
 * monorepo (tests), or next to `dist/` in the published package. null when
 * neither exists.
 */
export function hookBuendelQuelle(): string | null {
  const hier = dirname(fileURLToPath(import.meta.url));
  for (const kandidat of [
    resolve(hier, '..', PLUGIN_HOOK_DIR, HOOK_BUENDEL),
    resolve(hier, '..', '..', PLUGIN_HOOK_DIR, HOOK_BUENDEL),
  ]) {
    if (existsSync(kandidat)) return kandidat;
  }
  return null;
}

/**
 * SessionStart hook: emits the session briefing as additionalContext at the
 * start of every session — the automatic replacement for "the agent should call
 * session_start".
 */
export function buildSessionStartHook(opts: AmbientHookOptions): string {
  return buildHook('SessionStart', opts);
}

/**
 * UserPromptSubmit hook — the core of Ambient Recall. Runs before every user
 * message, recalls on the prompt through the relevance gate, and pushes gated
 * hits into context. This is the most-forgotten call, made automatic.
 */
export function buildUserPromptSubmitHook(opts: AmbientHookOptions): string {
  return buildHook('UserPromptSubmit', opts);
}

/**
 * PreToolUse hook (Ausbau) — file-open briefing. Fires before Edit/Write-class
 * tools (settings matcher `Edit|Write|MultiEdit`); the CLI recalls file-scoped
 * lessons and injects them as additionalContext — the automatic "prüf mal, ob's
 * zu dieser Datei Lessons gibt" (roadmap §6.1).
 */
export function buildPreToolUseHook(opts: AmbientHookOptions): string {
  return buildHook('PreToolUse', opts);
}

/**
 * Stop hook (Ausbau) — auto-learn. After a turn whose final message carries a
 * clear fix signal, the CLI feeds one observation to auto_learn_session — the
 * automatic replacement for the forgotten `learn_from_attempts` call.
 */
export function buildStopHook(opts: AmbientHookOptions): string {
  return buildHook('Stop', opts);
}

export interface AmbientHookPaths {
  sessionStart: string;
  userPromptSubmit: string;
  /** Ausbau hooks — optional so MVP-era (v1) callers keep working. */
  preToolUse?: string;
  stop?: string;
  /** Plugin und `init`: den Merkzettel vor dem Verdichten fortschreiben (vor-compact.ts). */
  preCompact?: string;
  /** Nur das Plugin: Bash-Wache (bash-wache.ts), Erfolg und Fehlschlag, Matcher BASH_MATCHER. */
  postToolUse?: string;
  postToolUseFailure?: string;
  /** Opt-in (plugins/guardrails): zweite PreToolUse-Gruppe mit Matcher Bash, gleiches Skript wie preToolUse. */
  guardrails?: boolean;
}

export interface HookCommand {
  type: 'command';
  command: string;
  /** Per-hook timeout in seconds (Claude Code hooks config). */
  timeout?: number;
}
export interface HookMatcherGroup {
  /** Tool matcher — only meaningful for PreToolUse/PostToolUse. */
  matcher?: string;
  hooks: HookCommand[];
}

// Per-event latency budgets (seconds). The hook self-limits its fetch and the
// reader; these are the outer safety net so a wedged hook never stalls a turn.
const EVENT_TIMEOUTS: Record<string, number> = {
  SessionStart: 30,
  UserPromptSubmit: 10,
  PreToolUse: 10,
  Stop: 60, // auto-learn may do a real write; Stop is not latency-critical
  // PreCompact ends on its own after 1.5 s, the Bash watch (plugin only) after
  // 3 s (HOOK_FRIST_MS); these are only the outer safety net.
  PreCompact: 5,
  PostToolUse: 5,
  PostToolUseFailure: 5,
};

/** Matcher for the PreToolUse briefing: only file-mutating tools. */
export const PRE_TOOL_USE_MATCHER = 'Edit|Write|MultiEdit|NotebookEdit';

/** Matcher der Bash-Wache: nur das Werkzeug Bash (bash-wache.ts). */
export const BASH_MATCHER = 'Bash';

/**
 * Build the `.claude/settings.json` `hooks` fragment that wires the scripts.
 * The caller merges this into the user's existing settings (never overwrites).
 * Shape matches Claude Code's hooks config: an array of matcher groups, each
 * with a list of `{ type: "command", command, timeout }` entries.
 */
export function buildAmbientSettingsHooks(
  paths: AmbientHookPaths,
  /** Arguments after the script path, per event (the plugin passes `<Event> --plugin`). */
  argsFor?: (event: AmbientHookEvent | PluginZusatzEreignis) => string,
): Record<string, HookMatcherGroup[]> {
  // v3: the command is `node "<script>"` — a plain string that both /bin/sh
  // (macOS/Linux, Windows+Git-Bash) and PowerShell (native Windows fallback)
  // execute identically, so one settings shape covers every platform.
  const entry = (event: AmbientHookEvent | PluginZusatzEreignis, scriptPath: string, matcher?: string): HookMatcherGroup => ({
    ...(matcher ? { matcher } : {}),
    hooks: [{
      type: 'command',
      command: `node "${scriptPath}"${argsFor ? ` ${argsFor(event)}` : ''}`,
      timeout: EVENT_TIMEOUTS[event],
    }],
  });
  const frag: Record<string, HookMatcherGroup[]> = {
    SessionStart: [entry('SessionStart', paths.sessionStart)],
    UserPromptSubmit: [entry('UserPromptSubmit', paths.userPromptSubmit)],
  };
  if (paths.preToolUse) frag.PreToolUse = [entry('PreToolUse', paths.preToolUse, PRE_TOOL_USE_MATCHER)];
  if (paths.preToolUse && paths.guardrails) frag.PreToolUse!.push(entry('PreToolUse', paths.preToolUse, BASH_MATCHER));
  if (paths.stop) frag.Stop = [entry('Stop', paths.stop)];
  if (paths.preCompact) frag.PreCompact = [entry('PreCompact', paths.preCompact)];
  if (paths.postToolUse) frag.PostToolUse = [entry('PostToolUse', paths.postToolUse, BASH_MATCHER)];
  if (paths.postToolUseFailure) frag.PostToolUseFailure = [entry('PostToolUseFailure', paths.postToolUseFailure, BASH_MATCHER)];
  return frag;
}

// ── Installer ────────────────────────────────────────────────────────────────
// Writes the two hook scripts into `.claude/hooks/` and merges the settings
// fragment into `.claude/settings.json`. Idempotent and non-destructive:
//   • re-running upgrades the scripts in place (version marker) and never
//     duplicates a settings entry that already points at our script,
//   • foreign hooks in the user's settings are preserved (we append, never
//     overwrite the arrays).
// Never throws — returns a status the caller can log.

export const CLAUDE_HOOK_DIR = '.claude/hooks';
export const CLAUDE_SETTINGS_DATEI = '.claude/settings.json';
/** Script filename per event — shared marker `cachly-ambient-` drives upgrades. */
const SCRIPT_NAMES: Record<AmbientHookEvent, string> = {
  SessionStart: 'cachly-ambient-session-start.mjs',
  UserPromptSubmit: 'cachly-ambient-prompt-submit.mjs',
  PreToolUse: 'cachly-ambient-pre-tool.mjs',
  Stop: 'cachly-ambient-stop.mjs',
};
const AMBIENT_SCRIPT_MARKER = '.claude/hooks/cachly-ambient-';

/**
 * Das settings.json-Fragment, so wie installAmbientHooks es schreibt (Pfade
 * ueber ${CLAUDE_PROJECT_DIR}). VS Code und JetBrains bauen es selbst; ihre
 * Tests vergleichen gegen diese Vorlage (04.11.2026). Bis dahin standen
 * Zeitgrenzen, Matcher und Befehlsform dort ohne jeden Vergleich.
 */
export const SETTINGS_VORLAGE = 'cachly-ambient-settings.vorlage.json';
export function buildAmbientSettingsVorlage(): string {
  const pfad = (e: AmbientHookEvent) => `\${CLAUDE_PROJECT_DIR}/${CLAUDE_HOOK_DIR}/${SCRIPT_NAMES[e]}`;
  const fragment = buildAmbientSettingsHooks({
    sessionStart: pfad('SessionStart'),
    userPromptSubmit: pfad('UserPromptSubmit'),
    preToolUse: pfad('PreToolUse'),
    stop: pfad('Stop'),
  });
  return `${JSON.stringify(fragment, null, 2)}\n`;
}

export interface AmbientInstallResult {
  sessionStartPath: string;
  promptSubmitPath: string;
  preToolUsePath: string;
  stopPath: string;
  /** The hook bundle the four scripts load (v5). */
  bundlePath: string;
  scripts: 'written' | 'upgraded' | 'unchanged';
  /** 'skipped': settings.json was not readable as plain JSON and stayed as it was. */
  settings: 'written' | 'merged' | 'unchanged' | 'skipped';
  /** Why settings.json was skipped. */
  grund?: string;
}

interface HookCommandEntry {
  matcher?: string;
  hooks?: Array<{ type?: string; command?: string; timeout?: number }>;
}
interface ClaudeSettings {
  hooks?: Record<string, HookCommandEntry[]>;
  [k: string]: unknown;
}

/** True when this hook runs a cachly-ambient script. */
function isAmbientHook(h: unknown, currentPaths: Set<string>): boolean {
  const cmd = String((h as { command?: unknown } | null)?.command ?? '');
  // Matches v1/v2 entries (bare script path), v3 entries (`node "<path>"`),
  // and marker-less test/custom paths passed as the current fragment.
  // Windows paths carry `\`: without the swap, an entry from another checkout
  // location was not recognised and the next run added a second one.
  return (
    cmd.replace(/\\/g, '/').includes(AMBIENT_SCRIPT_MARKER) ||
    currentPaths.has(cmd) ||
    [...currentPaths].some((p) => cmd.includes(`"${p}"`))
  );
}

/**
 * Merge our hook entries into an existing settings object without disturbing
 * anything else. Idempotent AND upgrade-safe: existing cachly-ambient groups
 * (from any prior version/paths) are replaced by the current fragment rather
 * than accumulated; foreign groups are always preserved. Pure — unit-tested.
 */
export function mergeAmbientSettings(
  existing: ClaudeSettings,
  paths: AmbientHookPaths,
): { settings: ClaudeSettings; changed: boolean } {
  const next: ClaudeSettings = { ...existing, hooks: { ...(existing.hooks ?? {}) } };
  const hooks = next.hooks!;
  const fragment = buildAmbientSettingsHooks(paths);
  const currentPaths = new Set(
    [paths.sessionStart, paths.userPromptSubmit, paths.preToolUse, paths.stop].filter(
      (p): p is string => !!p,
    ),
  );

  for (const [event, ourGroups] of Object.entries(fragment)) {
    pruefeListe(hooks[event], event);
    // Einzeln, nicht je Gruppe: haengt der Nutzer seinen Hook in unsere Gruppe,
    // blieb sie sonst ganz stehen und unser Hook lief doppelt.
    const foreign = ohneEigene(hooks[event] ?? [], (h) => isAmbientHook(h, currentPaths)) as HookCommandEntry[];
    hooks[event] = [...foreign, ...ourGroups];
  }
  const changed = JSON.stringify(next) !== JSON.stringify(existing);
  return { settings: next, changed };
}

export interface AmbientInstallOptions {
  /**
   * `true` (default since 0.10.228): settings.json gets
   * `node "${CLAUDE_PROJECT_DIR}/.claude/hooks/…"` — valid on every checkout
   * location and for every teammate who gets the committed file. `false`:
   * absolute paths, as before 0.10.228.
   *
   * Gemessen 04.11.2026 mit Claude Code 2.1.314 unter Windows (Git Bash):
   * `${CLAUDE_PROJECT_DIR}` und `$CLAUDE_PROJECT_DIR` laufen wie der absolute
   * Pfad. Aus einem Unterordner gestartet, laedt Claude Code die Projekt-
   * settings.json gar nicht — auch der absolute Pfad lief dort nicht. Die
   * Klammerform empfiehlt die Hook-Doku; aktuelle Versionen setzen sie selbst
   * ein (auch fuer PowerShell), aeltere ab v1.0.58 ueber die Umgebungsvariable.
   * Die `args`-Form gibt es erst ab v2.1.139 und wird deshalb nicht benutzt.
   * NOTE: never pass an apiKey together with portable — committed scripts
   * must not embed credentials; the CLI falls back to the env's CACHLY_JWT.
   */
  portable?: boolean;
  /** Opt-in Guardrails-Hook (Bash). Standard: CACHLY_PLUGINS enthaelt guardrails. */
  guardrails?: boolean;
  /**
   * Settings file relative to projectDir (default `.claude/settings.json`).
   * `join` passes `.claude/settings.local.json` when the team has checked in
   * settings.json (join-dateien.ts hookZiel): joining must not change the
   * team's committed file. Claude Code merges hooks from both files.
   */
  settingsDatei?: string;
}

/**
 * Install/upgrade the Ambient Recall hooks in `projectDir`. Best-effort:
 * a filesystem error surfaces as a thrown error only for the top-level caller,
 * which wraps it in try/catch (the git-hook feature is non-critical).
 */
export async function installAmbientHooks(
  projectDir: string,
  instanceId: string,
  apiKey?: string,
  options: AmbientInstallOptions = {},
): Promise<AmbientInstallResult> {
  const hookDir = resolve(projectDir, CLAUDE_HOOK_DIR);

  const opts: AmbientHookOptions = { instanceId, apiKey };
  const events: AmbientHookEvent[] = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'Stop'];
  const scriptFor: Record<AmbientHookEvent, string> = {
    SessionStart: buildSessionStartHook(opts),
    UserPromptSubmit: buildUserPromptSubmitHook(opts),
    PreToolUse: buildPreToolUseHook(opts),
    Stop: buildStopHook(opts),
  };
  const pathFor = (e: AmbientHookEvent) => resolve(hookDir, SCRIPT_NAMES[e]);

  // v5: the scripts load the bundle next to them. Without it they would do
  // nothing at all — so a package without the bundle fails loudly here.
  const bundleSource = hookBuendelQuelle();
  if (!bundleSource) throw new Error(`cachly hook bundle ${HOOK_BUENDEL} missing from the package`);
  const bundle = readFileSync(bundleSource, 'utf-8');
  const bundlePath = resolve(hookDir, HOOK_BUENDEL);

  const readIf = async (p: string): Promise<string> => {
    try { return await readFile(p, 'utf-8'); } catch { return ''; }
  };

  // settings.json first. A file we cannot read as plain JSON stays as it is, and
  // no scripts are written that nothing would call. Until 0.10.204 a parse error
  // made it `{}`: the user's permissions and own hooks were gone, no backup.
  const settingsPath = resolve(projectDir, options.settingsDatei ?? CLAUDE_SETTINGS_DATEI);
  const settingsExisted = existsSync(settingsPath);
  const commandFor = (e: AmbientHookEvent) =>
    options.portable !== false ? `\${CLAUDE_PROJECT_DIR}/${CLAUDE_HOOK_DIR}/${SCRIPT_NAMES[e]}` : pathFor(e);
  const mische = (vorhanden: ClaudeSettings) => mergeAmbientSettings(vorhanden, {
    sessionStart: commandFor('SessionStart'),
    userPromptSubmit: commandFor('UserPromptSubmit'),
    preToolUse: commandFor('PreToolUse'),
    stop: commandFor('Stop'),
    // Vor dem Verdichten (27.12.2026): bisher nur im Plugin. Dasselbe Skript wie beim Sitzungsstart, das Ereignis
    // steht in der Nutzlast. So bleibt es bei vier Skripten, und SETTINGS_VORLAGE (VS Code, JetBrains) unveraendert.
    preCompact: commandFor('SessionStart'),
    // Opt-in: nur wenn CACHLY_PLUGINS=guardrails beim Installieren gesetzt ist (plugins/registry.ts).
    ...((options.guardrails ?? istPluginAktiv('guardrails')) ? { guardrails: true } : {}),
  });
  let zusammen = mische({});
  if (settingsExisted) {
    const roh = await readIf(settingsPath);
    try {
      // A BOM (Notepad, PowerShell 5) does not make the file broken.
      const ohneBom = roh.charCodeAt(0) === 0xfeff ? roh.slice(1) : roh;
      const p = ohneBom.trim() ? (JSON.parse(ohneBom) as unknown) : {};
      if (!istObjekt(p)) throw new NichtZusammenfuehrbar('is not a JSON object');
      if (p.hooks !== undefined && !istObjekt(p.hooks)) throw new NichtZusammenfuehrbar('has a "hooks" field that is not an object');
      zusammen = mische(p as ClaudeSettings);
    } catch (e) {
      const grund = e instanceof NichtZusammenfuehrbar ? e.message
        : /^\s*\/\/|\/\*/m.test(roh) ? 'has comments, and cachly only rewrites plain JSON'
        : 'is not valid JSON';
      return {
        sessionStartPath: pathFor('SessionStart'),
        promptSubmitPath: pathFor('UserPromptSubmit'),
        preToolUsePath: pathFor('PreToolUse'),
        stopPath: pathFor('Stop'),
        bundlePath,
        scripts: 'unchanged',
        settings: 'skipped',
        grund,
      };
    }
  }

  let anyExisting = false;
  let allCurrent = (await readIf(bundlePath)) === bundle;
  for (const e of events) {
    const prev = await readIf(pathFor(e));
    if (prev) anyExisting = true;
    if (prev !== scriptFor[e] + '\n') allCurrent = false;
  }
  const scripts: AmbientInstallResult['scripts'] = allCurrent ? 'unchanged' : anyExisting ? 'upgraded' : 'written';

  if (scripts !== 'unchanged') {
    await mkdir(hookDir, { recursive: true });
    // Bundle first: a script that already runs must never find a half-written one missing.
    await writeFile(bundlePath, bundle, 'utf-8');
    for (const e of events) {
      await writeFile(pathFor(e), scriptFor[e] + '\n', 'utf-8');
      await chmod(pathFor(e), 0o755).catch(() => {});
    }
  }

  // Merge the settings fragment (upgrade-safe: prior ambient groups replaced,
  // also the absolute-path entries written before 0.10.228 — they carry the
  // same `.claude/hooks/cachly-ambient-` marker). Default: ${CLAUDE_PROJECT_DIR}
  // so the settings work at any checkout location (see AmbientInstallOptions).
  // These are SCRIPT PATHS — buildAmbientSettingsHooks wraps them as
  // `node "<path>"`, so the portable var sits inside the double quotes and is
  // expanded by the shell at hook time.
  const { settings, changed } = zusammen;
  let settingsStatus: AmbientInstallResult['settings'];
  if (!settingsExisted) settingsStatus = 'written';
  else if (!changed) settingsStatus = 'unchanged';
  else settingsStatus = 'merged';
  if (settingsStatus !== 'unchanged') {
    await mkdir(resolve(projectDir, '.claude'), { recursive: true });
    schreibeSicher(settingsPath, JSON.stringify(settings, null, 2) + '\n'); // volle Platte: die alte Datei bleibt
  }

  return {
    sessionStartPath: pathFor('SessionStart'),
    promptSubmitPath: pathFor('UserPromptSubmit'),
    preToolUsePath: pathFor('PreToolUse'),
    stopPath: pathFor('Stop'),
    bundlePath,
    scripts,
    settings: settingsStatus,
  };
}

// ── Cursor ───────────────────────────────────────────────────────────────────
//
// Warum (11.10.2026): Die Einblendung kam nur in Claude Code an. Cursor hat
// eigene Hooks (Rohtext https://cursor.com/docs/hooks.md). Dort kann
// beforeSubmitPrompt dem Prompt nichts anfuegen; Kontext geht nur ueber
// sessionStart und postToolUse (`additional_context`). Der Ablauf steht in
// cursor-hook.ts; hier steht nur, was setup/autopilot/init dafuer schreibt:
//   • .cursor/hooks/cachly-ambient-einblendung.mjs  das Buendel (dasselbe wie unter .claude/hooks/)
//   • .cursor/hooks/cachly-ambient-cursor.mjs       traegt die Instanz, ruft das Buendel mit --cursor
//   • .cursor/hooks.json                            drei Eintraege, fremde bleiben stehen
// Projekt-Hooks laufen laut Doku "from the project root"; darum relative Pfade
// `.cursor/hooks/...`, wie in den Beispielen der Doku.

export const CURSOR_HOOK_DIR = '.cursor/hooks';
export const CURSOR_HOOKS_DATEI = '.cursor/hooks.json';
export const CURSOR_SKRIPT = 'cachly-ambient-cursor.mjs';

/** Zeitlimit je Ereignis in Sekunden (Feld `timeout` in hooks.json). */
export const CURSOR_TIMEOUTS: Record<CursorEreignis, number> = {
  sessionStart: 30,
  beforeSubmitPrompt: 10,
  postToolUse: 5,
};

/**
 * Das kleine Skript vor dem Buendel, fuer jeden Editor mit eigenem Format:
 * Instanz dieses Projekts (nie ein Schluessel, GROW-015), dann das Kennzeichen
 * des Editors, dann das Buendel daneben im selben Prozess.
 */
export function buildEditorHook(editor: string, flag: string, ereignisse: readonly string[], opts: AmbientHookOptions, zusatz: readonly string[] = []): string {
  return [
    `#!/usr/bin/env node`,
    `// cachly Ambient Recall — ${editor} ${AMBIENT_HOOK_VERSION}`,
    `// Einblendung fuer ${editor}: ${ereignisse.join(', ')}.`,
    `// Blockiert nie: jeder Fehler endet mit Exit 0. Ruft das Buendel daneben`,
    `// (${HOOK_BUENDEL}) in diesem Prozess.`,
    `process.env.CACHLY_BRAIN_INSTANCE_ID = '${jsString(opts.instanceId)}';`,
    ...apiZeile(opts.apiUrl),
    `process.argv.push(${[flag, ...zusatz].map((f) => `'${f}'`).join(', ')});`,
    `try {`,
    `  await import('./${HOOK_BUENDEL}');`,
    `} catch {`,
    `  process.exit(0);`,
    `}`,
  ].join('\n');
}

/** Das kleine Skript vor dem Buendel: Instanz dieses Projekts, dann `--cursor`. */
export function buildCursorHook(opts: AmbientHookOptions): string {
  return buildEditorHook('Cursor', CURSOR_FLAG, ['sessionStart', 'beforeSubmitPrompt', 'postToolUse'], opts);
}

export interface CursorHookEintrag {
  command?: string;
  timeout?: number;
  [k: string]: unknown;
}
export interface CursorHooksDatei {
  version?: number;
  hooks?: Record<string, CursorHookEintrag[]>;
  [k: string]: unknown;
}

/** Die cachly-Eintraege fuer .cursor/hooks.json. */
export function buildCursorHooks(): Record<CursorEreignis, CursorHookEintrag[]> {
  const eintrag = (e: CursorEreignis): CursorHookEintrag[] => [
    { command: `node ${CURSOR_HOOK_DIR}/${CURSOR_SKRIPT} ${e}`, timeout: CURSOR_TIMEOUTS[e] },
  ];
  return {
    sessionStart: eintrag('sessionStart'),
    beforeSubmitPrompt: eintrag('beforeSubmitPrompt'),
    postToolUse: eintrag('postToolUse'),
  };
}

/**
 * Fuegt die cachly-Eintraege in eine vorhandene hooks.json ein. Fremde
 * Eintraege und Ereignisse bleiben, alte cachly-Eintraege werden ersetzt
 * (nie doppelt). `version` bleibt, fehlt sie, kommt 1 (Pflichtfeld laut Doku).
 * Rein — getestet.
 */
export function mergeCursorHooks(existing: CursorHooksDatei): { datei: CursorHooksDatei; changed: boolean } {
  return mergeFlach(existing, buildCursorHooks());
}

/**
 * Zusammenfuehren fuer Dateien mit flachen Listen je Ereignis und `version`
 * (Cursor, Copilot). Fremde Eintraege und Ereignisse bleiben, alte
 * cachly-Eintraege werden ersetzt (nie doppelt). `version` bleibt; fehlt sie,
 * kommt 1 (Pflichtfeld in beiden Formaten). Ist ein Ereignis keine Liste,
 * wirft es NichtZusammenfuehrbar, statt den Wert still zu ersetzen.
 */
export function mergeFlach<T extends { version?: number; hooks?: Record<string, unknown[]>; [k: string]: unknown }>(
  existing: T,
  unsere: Record<string, unknown[]>,
): { datei: T; changed: boolean } {
  const hooks: Record<string, unknown[]> = { ...(existing.hooks ?? {}) };
  for (const [e, eintraege] of Object.entries(unsere)) {
    pruefeListe(hooks[e], e);
    const fremd = (hooks[e] ?? []).filter((h) => !istCachlyEintrag(h));
    hooks[e] = [...fremd, ...eintraege];
  }
  const datei = { ...existing, version: typeof existing.version === 'number' ? existing.version : 1, hooks } as T;
  return { datei, changed: JSON.stringify(datei) !== JSON.stringify(existing) };
}

/** Eine Matcher-Gruppe wie bei Claude Code, Codex und Gemini: `{ matcher?, hooks: [...] }`. */
export interface HookGruppe {
  matcher?: string;
  hooks?: Array<Record<string, unknown>>;
  [k: string]: unknown;
}

/** Matcher-Gruppen ohne unsere Hooks. Fremde Hooks bleiben; eine leer gewordene Gruppe faellt weg. */
function ohneEigene(gruppen: unknown[], istEigener: (h: unknown) => boolean): unknown[] {
  return gruppen.flatMap((g) => {
    const liste = (g as HookGruppe | null)?.hooks;
    if (!Array.isArray(liste)) return [g];
    const rest = liste.filter((h) => !istEigener(h));
    if (rest.length === liste.length) return [g];
    return rest.length ? [{ ...(g as HookGruppe), hooks: rest }] : [];
  });
}

/**
 * Zusammenfuehren fuer Dateien mit Matcher-Gruppen (Codex, Gemini). Aus jeder
 * Gruppe fallen nur die cachly-Eintraege; eine Gruppe, die dadurch leer wird,
 * faellt ganz. Fremde Eintraege bleiben auch in gemischten Gruppen stehen.
 * Alle anderen Felder der Datei (bei Gemini die ganzen Einstellungen) bleiben.
 * Ist ein Ereignis keine Liste, wirft es NichtZusammenfuehrbar.
 */
function mergeGruppen<T extends { hooks?: Record<string, unknown>; [k: string]: unknown }>(
  existing: T,
  unsere: Record<string, HookGruppe[]>,
): { datei: T; changed: boolean } {
  const hooks: Record<string, unknown> = { ...(existing.hooks ?? {}) };
  for (const [e, gruppen] of Object.entries(unsere)) {
    pruefeListe(hooks[e], e);
    const fremd = ohneEigene((hooks[e] ?? []) as unknown[], istCachlyEintrag);
    hooks[e] = [...fremd, ...gruppen];
  }
  const datei = { ...existing, hooks } as T;
  return { datei, changed: JSON.stringify(datei) !== JSON.stringify(existing) };
}

/** Was setup/autopilot/init je Editor geschrieben hat. */
export interface EditorInstallResult {
  scriptPath: string;
  bundlePath: string;
  /** Die Konfigurationsdatei des Editors (hooks.json, settings.json …). */
  hooksPath: string;
  scripts: 'written' | 'upgraded' | 'unchanged';
  /**
   * 'skipped': die Datei liess sich nicht zusammenfuehren — sie bleibt
   * unangetastet, Skript und Buendel werden gar nicht erst geschrieben.
   */
  hooks: 'written' | 'merged' | 'unchanged' | 'skipped';
  /** Nur bei 'skipped': warum, als Satzende fuer die Ausgabe ("has comments"). */
  grund?: string;
}
export type CursorInstallResult = EditorInstallResult;

interface HookDateien {
  projectDir: string;
  /** Ordner fuer Skript und Buendel, relativ zum Projekt. */
  hookDir: string;
  skriptName: string;
  /** Inhalt des kleinen Skripts (buildEditorHook). */
  skript: string;
  /** Konfigurationsdatei des Editors, relativ zum Projekt. */
  configDatei: string;
  /** true: die Datei hat kein Feld `hooks` (Antigravity: oberste Schluessel sind Hook-Namen). */
  ohneHooksFeld?: boolean;
  /** Fuehrt die cachly-Eintraege ein; bekommt den absoluten Pfad des Skripts. */
  merge: (vorhanden: Record<string, unknown>, scriptPath: string) => { datei: unknown; changed: boolean };
}

/**
 * Der eine Installer fuer Editoren mit eigenem Format: Buendel und Skript
 * schreiben (nur wenn noetig), die Konfiguration zusammenfuehren. Eine
 * Konfiguration, die kein JSON-Objekt ist oder deren `hooks` kein Objekt ist,
 * bleibt unangetastet. Wirft nur bei Dateifehlern.
 */
export async function installiereHookDateien(d: HookDateien): Promise<EditorInstallResult> {
  const hookDir = resolve(d.projectDir, d.hookDir);
  const bundleSource = hookBuendelQuelle();
  if (!bundleSource) throw new Error(`cachly hook bundle ${HOOK_BUENDEL} missing from the package`);
  const bundle = readFileSync(bundleSource, 'utf-8');
  const bundlePath = resolve(hookDir, HOOK_BUENDEL);
  const scriptPath = resolve(hookDir, d.skriptName);
  const script = d.skript + '\n';

  const readIf = async (p: string): Promise<string> => {
    try { return await readFile(p, 'utf-8'); } catch { return ''; }
  };

  // Erst die Konfiguration: laesst sie sich nicht zusammenfuehren, bleibt das
  // Projekt ganz unberuehrt — keine Skripte, die nichts aufruft.
  const hooksPath = resolve(d.projectDir, d.configDatei);
  const roh = existsSync(hooksPath) ? await readIf(hooksPath) : '';
  const leer = !roh.trim();
  let zusammen: { datei: unknown; changed: boolean };
  try {
    // Ein BOM (Notepad, PowerShell 5) macht die Datei nicht kaputt.
    const ohneBom = roh.charCodeAt(0) === 0xfeff ? roh.slice(1) : roh;
    const p = leer ? {} : (JSON.parse(ohneBom) as unknown);
    if (!istObjekt(p)) throw new NichtZusammenfuehrbar('is not a JSON object');
    if (!d.ohneHooksFeld && p.hooks !== undefined && !istObjekt(p.hooks)) throw new NichtZusammenfuehrbar('has a "hooks" field that is not an object');
    zusammen = d.merge(p, scriptPath);
  } catch (e) {
    // Eine Datei des Nutzers, die wir nicht verlustfrei lesen, wird nicht ueberschrieben.
    // Gemini erlaubt Kommentare in settings.json; JSON.parse nicht.
    const grund = e instanceof NichtZusammenfuehrbar ? e.message
      : /^\s*\/\/|\/\*/m.test(roh) ? 'has comments, and cachly only rewrites plain JSON'
      : 'is not valid JSON';
    return { scriptPath, bundlePath, hooksPath, scripts: 'unchanged', hooks: 'skipped', grund };
  }

  await mkdir(hookDir, { recursive: true });
  const altSkript = await readIf(scriptPath);
  const allCurrent = altSkript === script && (await readIf(bundlePath)) === bundle;
  const scripts: EditorInstallResult['scripts'] = allCurrent ? 'unchanged' : altSkript ? 'upgraded' : 'written';
  if (scripts !== 'unchanged') {
    // Buendel zuerst: ein laufendes Skript darf nie ein halbes vorfinden.
    await writeFile(bundlePath, bundle, 'utf-8');
    await writeFile(scriptPath, script, 'utf-8');
    await chmod(scriptPath, 0o755).catch(() => {});
  }

  let hooks: EditorInstallResult['hooks'];
  if (leer) hooks = 'written';
  else if (!zusammen.changed) hooks = 'unchanged';
  else hooks = 'merged';
  if (hooks !== 'unchanged') {
    // Den Einzug des Nutzers behalten (4 Leerzeichen, Tabs); neu: 2.
    const einzug = /^([ \t]+)"/m.exec(roh)?.[1] ?? 2;
    await mkdir(dirname(hooksPath), { recursive: true });
    schreibeSicher(hooksPath, JSON.stringify(zusammen.datei, null, einzug) + '\n');
  }

  return { scriptPath, bundlePath, hooksPath, scripts, hooks };
}

function istObjekt(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === 'object' && !Array.isArray(x);
}

/** Die Datei ist JSON, aber in einer Form, die wir nicht verlustfrei zusammenfuehren. */
class NichtZusammenfuehrbar extends Error {}

/** `hooks.<Ereignis>` muss fehlen oder eine Liste sein — sonst ginge der Wert beim Schreiben verloren. */
function pruefeListe(wert: unknown, ereignis: string): asserts wert is unknown[] | undefined {
  if (wert !== undefined && !Array.isArray(wert)) {
    throw new NichtZusammenfuehrbar(`has a "hooks.${ereignis}" entry that is not a list`);
  }
}

/** Installiert/erneuert den Cursor-Hook in `projectDir`. Wirft nur bei Dateifehlern. */
export async function installCursorHooks(projectDir: string, instanceId: string): Promise<CursorInstallResult> {
  return installiereHookDateien({
    projectDir,
    hookDir: CURSOR_HOOK_DIR,
    skriptName: CURSOR_SKRIPT,
    skript: buildCursorHook({ instanceId }),
    configDatei: CURSOR_HOOKS_DATEI,
    merge: (vorhanden) => mergeCursorHooks(vorhanden as CursorHooksDatei),
  });
}

// ── VS Code mit GitHub Copilot ───────────────────────────────────────────────
//
// Warum (11.10.2026): siehe copilot-hook.ts. Was setup/autopilot/init schreibt:
//   • .github/hooks/cachly-ambient-einblendung.mjs  das Buendel
//   • .github/hooks/cachly-ambient-copilot.mjs      traegt die Instanz, ruft das Buendel mit --copilot
//   • .github/hooks/cachly-ambient.json             drei Eintraege im Copilot-Format
// Copilot-Format (`version: 1`, camelCase, `timeoutSec`), weil es das einzige
// ist, das VS Code Local UND Copilot CLI laut Doku lesen; VS Code bildet
// `command` und `timeoutSec` selbst ab (vscode hookSchema.ts
// normalizeHookCommand). `cwd: "."` ist die Wurzel des Repos — so steht es im
// Beispiel der Copilot-CLI-Anleitung; ohne `cwd` nimmt VS Code dieselbe Wurzel.

export const COPILOT_HOOK_DIR = '.github/hooks';
export const COPILOT_HOOKS_DATEI = '.github/hooks/cachly-ambient.json';
export const COPILOT_SKRIPT = 'cachly-ambient-copilot.mjs';

/** Zeitlimit je Ereignis in Sekunden (`timeoutSec`; Vorgabe beider Laufzeiten: 30). */
export const COPILOT_TIMEOUTS: Record<CopilotEreignis, number> = {
  sessionStart: 30,
  userPromptSubmitted: 10,
  postToolUse: 5,
};

export interface CopilotHookEintrag {
  type?: string;
  command?: string;
  cwd?: string;
  timeoutSec?: number;
  [k: string]: unknown;
}
export interface CopilotHooksDatei {
  version?: number;
  hooks?: Record<string, CopilotHookEintrag[]>;
  [k: string]: unknown;
}

/** Das kleine Skript fuer .github/hooks/: Instanz dieses Projekts, dann `--copilot`. */
export function buildCopilotHook(opts: AmbientHookOptions): string {
  return buildEditorHook('VS Code / Copilot', COPILOT_FLAG, COPILOT_HOOK_EVENTS, opts);
}

/** Die cachly-Eintraege fuer .github/hooks/cachly-ambient.json. */
export function buildCopilotHooks(): Record<CopilotEreignis, CopilotHookEintrag[]> {
  const eintrag = (e: CopilotEreignis): CopilotHookEintrag[] => [{
    type: 'command',
    command: `node ${COPILOT_HOOK_DIR}/${COPILOT_SKRIPT} ${e}`,
    cwd: '.',
    timeoutSec: COPILOT_TIMEOUTS[e],
  }];
  return {
    sessionStart: eintrag('sessionStart'),
    userPromptSubmitted: eintrag('userPromptSubmitted'),
    postToolUse: eintrag('postToolUse'),
  };
}

export function mergeCopilotHooks(existing: CopilotHooksDatei): { datei: CopilotHooksDatei; changed: boolean } {
  return mergeFlach(existing, buildCopilotHooks());
}

/** Installiert/erneuert den VS-Code-/Copilot-Hook in `projectDir`. Wirft nur bei Dateifehlern. */
export async function installCopilotHooks(projectDir: string, instanceId: string): Promise<EditorInstallResult> {
  return installiereHookDateien({
    projectDir,
    hookDir: COPILOT_HOOK_DIR,
    skriptName: COPILOT_SKRIPT,
    skript: buildCopilotHook({ instanceId }),
    configDatei: COPILOT_HOOKS_DATEI,
    merge: (vorhanden) => mergeCopilotHooks(vorhanden as CopilotHooksDatei),
  });
}

// ── OpenAI Codex CLI ─────────────────────────────────────────────────────────
//
// Warum (11.10.2026): siehe codex-hook.ts. Was setup/autopilot/init schreibt:
//   • .codex/hooks/cachly-ambient-einblendung.mjs  das Buendel
//   • .codex/hooks/cachly-ambient-codex.mjs        traegt die Instanz, ruft das Buendel mit --codex
//   • .codex/hooks.json                            vier Gruppen (SessionStart, UserPromptSubmit, PreToolUse, Stop), fremde bleiben stehen
// Der Befehl nennt das Skript mit ABSOLUTEM Pfad, wie die Claude-Hooks: Codex
// fuehrt Befehle "with the session cwd as their working directory" aus und
// "may be started from a subdirectory". Der Vorschlag der Doku
// (`$(git rev-parse --show-toplevel)`) laeuft unter Windows nicht — Codex ruft
// dort `cmd.exe /C` (codex-rs/hooks/src/engine/command_runner.rs).
// Projekt-Hooks laedt Codex nur, wenn der Nutzer dem Ordner `.codex/` traut,
// und jeden neuen Hook erst nach Pruefung in `/hooks`.

export const CODEX_HOOK_DIR = '.codex/hooks';
export const CODEX_HOOKS_DATEI = '.codex/hooks.json';
export const CODEX_SKRIPT = 'cachly-ambient-codex.mjs';

/** Zeitlimit je Ereignis in Sekunden (`timeout`; Codex-Vorgabe 600). */
export const CODEX_TIMEOUTS: Record<CodexEreignis, number> = {
  SessionStart: 30,
  UserPromptSubmit: 10,
  PreToolUse: 10,
  Stop: 60, // wie bei Claude: Auto-Lernen schreibt ueber das Netz (HOOK_FRIST_MS.Stop 50 s)
};

/**
 * Matcher fuer PreToolUse: Codex aendert Dateien nur ueber `apply_patch`. Der
 * Name steht so in der Doku (`^apply_patch$`; `Edit` und `Write` sind Aliase).
 */
export const CODEX_PRE_TOOL_USE_MATCHER = '^apply_patch$';

export interface CodexHooksDatei {
  hooks?: Record<string, HookGruppe[]>;
  [k: string]: unknown;
}

/** Das kleine Skript fuer .codex/hooks/: Instanz dieses Projekts, dann `--codex`. */
export function buildCodexHook(opts: AmbientHookOptions): string {
  return buildEditorHook('Codex', CODEX_FLAG, CODEX_HOOK_EVENTS, opts);
}

/** Die cachly-Gruppen fuer .codex/hooks.json; `skriptPfad` ist absolut. */
export function buildCodexHooks(skriptPfad: string): Record<CodexEreignis, HookGruppe[]> {
  const gruppe = (e: CodexEreignis): HookGruppe[] => [{
    ...(e === 'PreToolUse' ? { matcher: CODEX_PRE_TOOL_USE_MATCHER } : {}),
    hooks: [{ type: 'command', command: `node "${skriptPfad}" ${e}`, timeout: CODEX_TIMEOUTS[e] }],
  }];
  return {
    SessionStart: gruppe('SessionStart'),
    UserPromptSubmit: gruppe('UserPromptSubmit'),
    PreToolUse: gruppe('PreToolUse'),
    Stop: gruppe('Stop'),
  };
}

export function mergeCodexHooks(existing: CodexHooksDatei, skriptPfad: string): { datei: CodexHooksDatei; changed: boolean } {
  return mergeGruppen(existing, buildCodexHooks(skriptPfad));
}

/** Installiert/erneuert den Codex-Hook in `projectDir`. Wirft nur bei Dateifehlern. */
export async function installCodexHooks(projectDir: string, instanceId: string): Promise<EditorInstallResult> {
  return installiereHookDateien({
    projectDir,
    hookDir: CODEX_HOOK_DIR,
    skriptName: CODEX_SKRIPT,
    skript: buildCodexHook({ instanceId }),
    configDatei: CODEX_HOOKS_DATEI,
    merge: (vorhanden, scriptPath) => mergeCodexHooks(vorhanden as CodexHooksDatei, scriptPath),
  });
}

// ── Gemini CLI ───────────────────────────────────────────────────────────────
//
// Warum (11.10.2026): siehe gemini-hook.ts. Was setup/autopilot/init schreibt:
//   • .gemini/hooks/cachly-ambient-einblendung.mjs  das Buendel
//   • .gemini/hooks/cachly-ambient-gemini.mjs       traegt die Instanz, ruft das Buendel mit --gemini
//   • .gemini/settings.json                         `hooks` zusammengefuehrt, alle anderen Einstellungen bleiben
// Relative Pfade wie in den Beispielen der Doku (`node .gemini/hooks/…`):
// Gemini startet Hooks mit `cwd` = Projektwurzel (hookRunner.ts, `cwd: input.cwd`).
// Gemini prueft Projekt-Hooks per Fingerabdruck und warnt vor jedem neuen.

export const GEMINI_HOOK_DIR = '.gemini/hooks';
export const GEMINI_SETTINGS_DATEI = '.gemini/settings.json';
export const GEMINI_SKRIPT = 'cachly-ambient-gemini.mjs';

/** Zeitlimit je Ereignis in MILLISEKUNDEN (`timeout` bei Gemini; Vorgabe 60000). */
export const GEMINI_TIMEOUTS_MS: Record<GeminiEreignis, number> = {
  SessionStart: 30_000,
  BeforeAgent: 10_000,
};

/** Namen fuer `/hooks disable <name>` und die Liste `hooksConfig.disabled`. */
const GEMINI_NAMEN: Record<GeminiEreignis, string> = {
  SessionStart: 'cachly-briefing',
  BeforeAgent: 'cachly-recall',
};

export interface GeminiSettingsDatei {
  hooks?: Record<string, HookGruppe[]>;
  [k: string]: unknown;
}

/** Das kleine Skript fuer .gemini/hooks/: Instanz dieses Projekts, dann `--gemini`. */
export function buildGeminiHook(opts: AmbientHookOptions): string {
  return buildEditorHook('Gemini CLI', GEMINI_FLAG, GEMINI_HOOK_EVENTS, opts);
}

/** Die cachly-Gruppen fuer .gemini/settings.json. */
export function buildGeminiHooks(): Record<GeminiEreignis, HookGruppe[]> {
  const gruppe = (e: GeminiEreignis): HookGruppe[] => [{
    hooks: [{
      name: GEMINI_NAMEN[e],
      type: 'command',
      command: `node ${GEMINI_HOOK_DIR}/${GEMINI_SKRIPT} ${e}`,
      timeout: GEMINI_TIMEOUTS_MS[e],
    }],
  }];
  return { SessionStart: gruppe('SessionStart'), BeforeAgent: gruppe('BeforeAgent') };
}

export function mergeGeminiHooks(existing: GeminiSettingsDatei): { datei: GeminiSettingsDatei; changed: boolean } {
  return mergeGruppen(existing, buildGeminiHooks());
}

/** Installiert/erneuert den Gemini-Hook in `projectDir`. Wirft nur bei Dateifehlern. */
export async function installGeminiHooks(projectDir: string, instanceId: string): Promise<EditorInstallResult> {
  return installiereHookDateien({
    projectDir,
    hookDir: GEMINI_HOOK_DIR,
    skriptName: GEMINI_SKRIPT,
    skript: buildGeminiHook({ instanceId }),
    configDatei: GEMINI_SETTINGS_DATEI,
    merge: (vorhanden) => mergeGeminiHooks(vorhanden as GeminiSettingsDatei),
  });
}

// ── Google Antigravity (agy und IDE) ─────────────────────────────────────────
//
// Siehe antigravity-hook.ts (Probe vom 06.12.2026). Was setup/init schreibt:
//   • .agents/hooks/cachly-ambient-einblendung.mjs   das Buendel
//   • .agents/hooks/cachly-ambient-antigravity.mjs   traegt die Instanz, ruft das Buendel mit --antigravity
//   • .agents/hooks.json                             nur der Schluessel `cachly`; fremde Hook-Namen bleiben
// Der Hook-Prozess laeuft in `<projekt>/.agents`, nicht in der Projektwurzel:
// darum steht der Befehl mit ABSOLUTEM Pfad (Vorwaertsschraegstriche; mit
// Leerzeichen in Anfuehrungszeichen — erlaubt, weil der Befehl mit `node` beginnt).

export const ANTIGRAVITY_HOOK_DIR = '.agents/hooks';
export const ANTIGRAVITY_HOOKS_DATEI = '.agents/hooks.json';
export const ANTIGRAVITY_SKRIPT = 'cachly-ambient-antigravity.mjs';
/** Der Hook-Name (oberster Schluessel in hooks.json), unter dem cachly steht. */
export const ANTIGRAVITY_HOOK_NAME = 'cachly';

/** Zeitlimit je Ereignis in SEKUNDEN (Feld `timeout`). */
export const ANTIGRAVITY_TIMEOUTS_S: Record<AntigravityEreignis, number> = {
  SessionStart: 10,
  PreInvocation: 10,
};

export interface AntigravityHookEintrag {
  type: 'command';
  command: string;
  timeout: number;
}
export type AntigravityHooksDatei = Record<string, unknown>;

/** Das kleine Skript fuer .agents/hooks/: Instanz dieses Projekts, dann `--antigravity`. */
export function buildAntigravityHook(opts: AmbientHookOptions): string {
  return buildEditorHook('Antigravity', ANTIGRAVITY_FLAG, ANTIGRAVITY_HOOK_EVENTS, opts);
}

/** Der Befehl: `node <absoluter Pfad> <Ereignis>`, Pfad mit Vorwaertsschraegstrichen. */
export function antigravityBefehl(skriptPfad: string, e: AntigravityEreignis): string {
  const pfad = skriptPfad.replace(/\\/g, '/');
  // Auch ohne Leerzeichen: `&`, `;`, `(` und `'` haetten den Befehl zerlegt (…/R&D/…).
  return `node ${/[^\p{L}\p{N}/:._~-]/u.test(pfad) ? `"${pfad}"` : pfad} ${e}`;
}

/** Der Wert unter dem Schluessel `cachly` in .agents/hooks.json. */
export function buildAntigravityHooks(skriptPfad: string): Record<AntigravityEreignis, AntigravityHookEintrag[]> {
  const eintrag = (e: AntigravityEreignis): AntigravityHookEintrag[] => [
    { type: 'command', command: antigravityBefehl(skriptPfad, e), timeout: ANTIGRAVITY_TIMEOUTS_S[e] },
  ];
  return { SessionStart: eintrag('SessionStart'), PreInvocation: eintrag('PreInvocation') };
}

/**
 * Setzt oder ersetzt den Schluessel `cachly`; alle anderen obersten Schluessel
 * (Hook-Namen anderer Werkzeuge) bleiben unveraendert. Ist `cachly` kein
 * Objekt, wirft es NichtZusammenfuehrbar — die Datei bleibt dann byte-gleich.
 */
export function mergeAntigravityHooks(
  existing: AntigravityHooksDatei,
  skriptPfad: string,
): { datei: AntigravityHooksDatei; changed: boolean } {
  if (existing[ANTIGRAVITY_HOOK_NAME] !== undefined && !istObjekt(existing[ANTIGRAVITY_HOOK_NAME])) {
    throw new NichtZusammenfuehrbar(`has a "${ANTIGRAVITY_HOOK_NAME}" entry that is not an object`);
  }
  const datei = { ...existing, [ANTIGRAVITY_HOOK_NAME]: buildAntigravityHooks(skriptPfad) };
  return { datei, changed: JSON.stringify(datei) !== JSON.stringify(existing) };
}

/** Installiert/erneuert den Antigravity-Hook in `projectDir`. Wirft nur bei Dateifehlern. */
export async function installAntigravityHooks(projectDir: string, instanceId: string): Promise<EditorInstallResult> {
  return installiereHookDateien({
    projectDir,
    hookDir: ANTIGRAVITY_HOOK_DIR,
    skriptName: ANTIGRAVITY_SKRIPT,
    skript: buildAntigravityHook({ instanceId }),
    configDatei: ANTIGRAVITY_HOOKS_DATEI,
    ohneHooksFeld: true,
    merge: (vorhanden, scriptPath) => mergeAntigravityHooks(vorhanden, scriptPath),
  });
}

// ── Google Antigravity: globales Plugin (17.12.2026) ─────────────────────────
//
// setup traegt cachly global in ~/.gemini/config/mcp_config.json ein. Die Einblendung
// lag bisher nur im Projekt (.agents/hooks.json). In ~, in einem neuen Ordner oder im
// Oberordner eines Monorepos feuerte darum kein Hook, und weil Antigravity die
// MCP-Werkzeuge erst bei Bedarf laedt, fragte das Modell das Brain nie.
// Antigravity laedt jedes Plugin unter ~/.gemini/config/plugins/<name>/ in JEDER
// Sitzung (agy-customizations/docs/plugins.md). Was hier entsteht:
//   • plugin.json                                 Pflicht-Manifest, Name "cachly"
//   • hooks.json                                  direkt im Plugin-Ordner (Doku: nicht hooks/hooks.json)
//   • hooks/cachly-ambient-antigravity.mjs        Instanz, --antigravity --antigravity-global
//   • hooks/cachly-ambient-einblendung.mjs        das Buendel
//   • rules/AGENTS.md                             der cachly-Anweisungsblock
// Kein mcp_config.json im Plugin: der Server steht schon in der globalen Datei, ein
// zweiter Eintrag startete ihn doppelt. Hat ein Projekt selbst einen cachly-Hook,
// schweigt der globale (antigravity-hook.ts projektHatCachlyHook).

export const ANTIGRAVITY_PLUGIN_ORDNER = '.gemini/config/plugins/cachly';
export const ANTIGRAVITY_PLUGIN_HOMEPAGE = 'https://cachly.dev';

/** Inhalt von plugin.json. homepage dient uninstall als Erkennung "von cachly". */
export function buildAntigravityPluginManifest(): Record<string, unknown> {
  return {
    name: 'cachly',
    author: { name: 'cachly', url: ANTIGRAVITY_PLUGIN_HOMEPAGE },
    homepage: ANTIGRAVITY_PLUGIN_HOMEPAGE,
  };
}

/** Ist dieser plugin.json-Text der von cachly? Wirft nie. */
export function istCachlyAntigravityPlugin(text: string): boolean {
  try {
    const p = JSON.parse(text) as Record<string, unknown>;
    return p?.name === 'cachly' && p?.homepage === ANTIGRAVITY_PLUGIN_HOMEPAGE;
  } catch {
    return false;
  }
}

export interface AntigravityPluginErgebnis {
  ordner: string;
  status: 'written' | 'updated' | 'unchanged' | 'skipped';
  grund?: string;
}

/**
 * Installiert/erneuert das globale Antigravity-Plugin unter `<heimDir>/.gemini/config/plugins/cachly/`.
 * `regeln` ist der Anweisungsblock fuer rules/AGENTS.md. Wirft nur bei Dateifehlern.
 */
export async function installAntigravityGlobalPlugin(heimDir: string, instanceId: string, regeln: string): Promise<AntigravityPluginErgebnis> {
  const ordner = resolve(heimDir, ANTIGRAVITY_PLUGIN_ORDNER);
  const manifestPfad = resolve(ordner, 'plugin.json');
  const vorher = existsSync(manifestPfad) ? readFileSync(manifestPfad, 'utf-8') : '';
  // Ein fremdes Plugin gleichen Namens bleibt unberuehrt.
  if (vorher && !istCachlyAntigravityPlugin(vorher)) {
    return { ordner, status: 'skipped', grund: 'holds a plugin that is not from cachly' };
  }
  const hooks = await installiereHookDateien({
    projectDir: ordner,
    hookDir: 'hooks',
    skriptName: ANTIGRAVITY_SKRIPT,
    skript: buildEditorHook('Antigravity (global plugin)', ANTIGRAVITY_FLAG, ANTIGRAVITY_HOOK_EVENTS, { instanceId }, [ANTIGRAVITY_GLOBAL_FLAG]),
    configDatei: 'hooks.json',
    ohneHooksFeld: true,
    merge: (vorhanden, scriptPath) => mergeAntigravityHooks(vorhanden, scriptPath),
  });
  if (hooks.hooks === 'skipped') return { ordner, status: 'skipped', grund: `hooks.json ${hooks.grund ?? 'could not be read'}` };
  const schreibe = async (pfad: string, inhalt: string): Promise<boolean> => {
    const alt = existsSync(pfad) ? readFileSync(pfad, 'utf-8') : null;
    if (alt === inhalt) return false;
    await mkdir(dirname(pfad), { recursive: true });
    await writeFile(pfad, inhalt, 'utf-8');
    return true;
  };
  const manifestNeu = await schreibe(manifestPfad, JSON.stringify(buildAntigravityPluginManifest(), null, 2) + '\n');
  const regelnNeu = await schreibe(resolve(ordner, 'rules', 'AGENTS.md'), regeln.endsWith('\n') ? regeln : regeln + '\n');
  const geaendert = manifestNeu || regelnNeu || hooks.scripts !== 'unchanged' || hooks.hooks !== 'unchanged';
  return { ordner, status: !vorher ? 'written' : geaendert ? 'updated' : 'unchanged' };
}

// ── Grok Build (xAI) ─────────────────────────────────────────────────────────
//
// Warum: siehe grok-hook.ts. Was setup/init schreibt:
//   • .grok/hooks/cachly-ambient-einblendung.mjs  das Buendel
//   • .grok/hooks/cachly-ambient-grok.mjs         traegt die Instanz, schneller Weg, ruft das Buendel mit --grok
//   • .grok/hooks/cachly.json                     drei Gruppen (SessionStart, UserPromptSubmit, PreToolUse), fremde bleiben stehen
// Grok liest jede *.json in .grok/hooks/ und fuehrt Hooks mit der Arbeitsmappe der
// Sitzung aus. Mit `args` startet es EIN Programm ohne Shell und setzt
// `${CLAUDE_PROJECT_DIR}` in den Argumenten ein — kein Anfuehrungszeichen-Problem
// unter Windows. Die Vorgabe-Frist von Grok ist 5 s; darum steht immer eine da.
// Projekt-Hooks fuehrt Grok erst aus, wenn der Mensch dem Ordner einmal mit
// /hooks-trust traut.

export const GROK_HOOK_DIR = '.grok/hooks';
export const GROK_HOOKS_DATEI = '.grok/hooks/cachly.json';
export const GROK_SKRIPT = 'cachly-ambient-grok.mjs';

/** Zeitlimit je Ereignis in Sekunden (`timeout`; Grok-Vorgabe 5). */
export const GROK_TIMEOUTS: Record<GrokEreignis, number> = {
  SessionStart: 30,
  UserPromptSubmit: 10,
  PreToolUse: 10,
  Stop: 10,
};

export interface GrokHooksDatei {
  hooks?: Record<string, HookGruppe[]>;
  [k: string]: unknown;
}

/**
 * Das kleine Skript fuer .grok/hooks/: Instanz dieses Projekts und der schnelle
 * Weg. PreToolUse feuert vor JEDEM Werkzeug; gibt es keinen wartenden Text und
 * schreibt das Werkzeug keine Datei, endet das Skript mit `{}`, ohne das Buendel
 * zu laden und ohne Netz. Sonst reicht es stdin an das Buendel weiter (`--grok`).
 * Die Ablage-Regeln stehen in grok-hook.ts (grokAblageName); ein Test haelt beide gleich.
 */
export function buildGrokHook(opts: AmbientHookOptions): string {
  return [
    `#!/usr/bin/env node`,
    `// cachly Ambient Recall — Grok Build ${AMBIENT_HOOK_VERSION}`,
    `// Einblendung fuer Grok Build: ${GROK_HOOK_EVENTS.join(', ')}.`,
    `// Schneller Weg: PreToolUse ohne wartenden Text und ohne Schreibwerkzeug endet hier mit {}.`,
    `// Blockiert nie: jeder Fehler endet mit {} und Exit 0. Ruft das Buendel daneben`,
    `// (${HOOK_BUENDEL}) in diesem Prozess.`,
    `import { createHash } from 'node:crypto';`,
    `import { existsSync } from 'node:fs';`,
    `import { tmpdir } from 'node:os';`,
    `import { join } from 'node:path';`,
    `process.env.CACHLY_BRAIN_INSTANCE_ID = '${jsString(opts.instanceId)}';`,
    ...apiZeile(opts.apiUrl),
    `const SCHREIB = ${JSON.stringify(GROK_SCHREIB_WERKZEUGE)};`,
    `const ende = () => process.stdout.write('{}', () => process.exit(0));`,
    `let roh = '';`,
    `let weiter = false;`,
    `try {`,
    `  if (!process.stdin.isTTY) {`,
    `    const teile = [];`,
    `    for await (const t of process.stdin) teile.push(t);`,
    `    roh = Buffer.concat(teile).toString('utf8');`,
    `  }`,
    `  const ereignis = process.argv[2] ?? '';`,
    `  weiter = ereignis === 'SessionStart' || ereignis === 'UserPromptSubmit';`,
    `  if (ereignis === 'PreToolUse') {`,
    `    let p = null;`,
    `    try { p = JSON.parse(roh); } catch { /* kein JSON: nichts zu tun */ }`,
    `    const text = (x) => (typeof x === 'string' ? x : '');`,
    `    const sitzung = text(p?.sessionId) || text(p?.session_id) || text(process.env.GROK_SESSION_ID);`,
    `    const ordner = process.env.CACHLY_GROK_ABLAGE || tmpdir();`,
    `    const wartet = !!sitzung && existsSync(join(ordner, 'cachly-grok-pending-' + createHash('sha256').update(sitzung).digest('hex').slice(0, 16) + '.json'));`,
    `    weiter = wartet || SCHREIB.includes(text(p?.toolName) || text(p?.tool_name));`,
    `  }`,
    `} catch {`,
    `  weiter = false;`,
    `}`,
    `if (!weiter) {`,
    `  ende();`,
    `} else {`,
    `  try {`,
    `    globalThis.__cachlyHookStdin = roh;`,
    `    process.argv.push('${GROK_FLAG}');`,
    `    await import('./${HOOK_BUENDEL}');`,
    `  } catch {`,
    `    ende();`,
    `  }`,
    `}`,
  ].join('\n');
}

/**
 * Die cachly-Gruppen fuer .grok/hooks/cachly.json. PreToolUse ohne Matcher =
 * alle Werkzeuge; das Skript entscheidet selbst, ob es etwas zu tun gibt.
 */
export function buildGrokHooks(): Record<'SessionStart' | 'UserPromptSubmit' | 'PreToolUse', HookGruppe[]> {
  const gruppe = (e: 'SessionStart' | 'UserPromptSubmit' | 'PreToolUse'): HookGruppe[] => [{
    hooks: [{
      type: 'command',
      command: 'node',
      args: ['${CLAUDE_PROJECT_DIR}/' + `${GROK_HOOK_DIR}/${GROK_SKRIPT}`, e],
      timeout: GROK_TIMEOUTS[e],
    }],
  }];
  return {
    SessionStart: gruppe('SessionStart'),
    UserPromptSubmit: gruppe('UserPromptSubmit'),
    PreToolUse: gruppe('PreToolUse'),
  };
}

export function mergeGrokHooks(existing: GrokHooksDatei): { datei: GrokHooksDatei; changed: boolean } {
  return mergeGruppen(existing, buildGrokHooks());
}

/** Installiert/erneuert den Grok-Hook in `projectDir`. Wirft nur bei Dateifehlern. */
export async function installGrokHooks(projectDir: string, instanceId: string): Promise<EditorInstallResult> {
  return installiereHookDateien({
    projectDir,
    hookDir: GROK_HOOK_DIR,
    skriptName: GROK_SKRIPT,
    skript: buildGrokHook({ instanceId }),
    configDatei: GROK_HOOKS_DATEI,
    merge: (vorhanden) => mergeGrokHooks(vorhanden as GrokHooksDatei),
  });
}

// ── Claude-Code-Plugin ───────────────────────────────────────────────────────
//
// Warum (11.10.2026): Das Plugin brachte nur den MCP-Server mit. Die
// Einblendung vor jedem Prompt, das Sitzungs-Briefing und der Schreibbeleg
// kamen allein ueber `init`/`setup`/`autopilot` (installAmbientHooks). Wer
// cachly ueber den Marktplatz installierte, bekam das staerkste Merkmal nie.
//
// Jetzt liegen unter sdk/mcp/hooks/ (der Spiegel cachly-mcp nimmt sie mit;
// dort ist es die Plugin-Wurzel) zwei erzeugte Dateien:
//   • hooks.json — von hier (buildPluginHooksJson),
//   • das Hook-Buendel HOOK_BUENDEL — esbuild aus src/ambient-hook-start.ts.
// `npm run plugin-hooks:write` schreibt beide, der Waechter
// src/__tests__/plugin-hooks.test.ts vergleicht sie byteweise mit der Quelle.
//
// Das Plugin ruft das Buendel direkt: `node "<buendel>" <Ereignis> --plugin`.
// `--plugin` heisst: Schluessel und Instanz zur Laufzeit suchen, und
// zuruecktreten, wenn das Projekt dieselben Hooks schon hat (hook-zugang.ts).

/**
 * Events the plugin ships. PreToolUse stays a project-install extra: one more
 * hook run before every single edit for every plugin user.
 *
 * 16.12.2026: PreCompact (vor-compact.ts) sichert den Arbeitsstand vor dem
 * Verdichten. PostToolUse und PostToolUseFailure mit Matcher `Bash` sind die
 * Bash-Wache (bash-wache.ts): bei einem gewoehnlichen Befehl ohne offenen
 * Fehlschlag endet der Lauf nach einem existsSync, ohne Netz und ohne Ausgabe.
 * Die Projekt-Installation bekommt diese drei nicht (siehe PluginZusatzEreignis).
 */
export const PLUGIN_HOOK_EVENTS = ['SessionStart', 'UserPromptSubmit', 'Stop', 'PreCompact', 'PostToolUse', 'PostToolUseFailure'] as const;

/** Directory under the plugin root (= sdk/mcp) that holds hooks.json and the bundle. */
export const PLUGIN_HOOK_DIR = 'hooks';

/**
 * The plugin's `hooks/hooks.json`, which Claude Code loads from that default
 * location. Same shape and timeouts as the project install; the command runs
 * the bundle directly with the event and `--plugin`.
 */
export function buildPluginHooksJson(): string {
  const buendel = '${CLAUDE_PLUGIN_ROOT}/' + `${PLUGIN_HOOK_DIR}/${HOOK_BUENDEL}`;
  const hooks = buildAmbientSettingsHooks(
    { sessionStart: buendel, userPromptSubmit: buendel, stop: buendel, preCompact: buendel, postToolUse: buendel, postToolUseFailure: buendel },
    (event) => `${event} --plugin`,
  );
  return JSON.stringify({ hooks }, null, 2) + '\n';
}


// ── Editor-Hooks, die init nicht von selbst schreibt ─────────────────────────

/**
 * Editoren, in deren Projektordner schon ein Ordner liegt, deren cachly-Hooks
 * aber fehlen — und die `init` nur mit `--editor <name>` schreibt.
 *
 * Warum (0.14.17): `init` ohne `--editor` meint Claude Code und schrieb nur dessen
 * Hooks. Wer `.codex/` im Projekt hatte, fand danach keine `.codex/hooks.json`
 * und erfuhr nicht, warum. Jetzt nennt init den Befehl.
 */
export function fehlendeEditorHooks(projectDir: string, editor: string): Array<{ editor: 'codex' | 'gemini' | 'cursor' | 'grok'; ordner: string }> {
  const kandidaten = [
    { editor: 'codex' as const, ordner: '.codex', datei: CODEX_HOOKS_DATEI },
    { editor: 'gemini' as const, ordner: '.gemini', datei: GEMINI_SETTINGS_DATEI },
    { editor: 'cursor' as const, ordner: '.cursor', datei: CURSOR_HOOKS_DATEI },
    { editor: 'grok' as const, ordner: '.grok', datei: GROK_HOOKS_DATEI },
  ];
  return kandidaten.filter((k) => {
    if (k.editor === editor) return false;
    if (!existsSync(resolve(projectDir, k.ordner))) return false;
    try {
      return !readFileSync(resolve(projectDir, k.datei), 'utf-8').includes('cachly-ambient');
    } catch {
      return true;
    }
  }).map(({ editor: e, ordner }) => ({ editor: e, ordner }));
}
