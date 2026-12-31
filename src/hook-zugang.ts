// Woher ein Hook Schluessel und Instanz nimmt — und wann das Plugin zuruecktritt.
//
// Die Hooks laufen als nackte Prozesse. Sie sehen weder die Umgebung des
// MCP-Servers noch dessen Konfiguration. Diese Datei sucht beides an allen
// Stellen, an die cachly es ablegt, in fester Reihenfolge:
//
//   1. Plugin-Option / explizite Umgebung (CACHLY_JWT, CACHLY_API_KEY, CACHLY_BRAIN_INSTANCE_ID)
//   2. Projekt-.mcp.json (im Projektordner oder bis zu 3 Ebenen darueber, vor HOME):
//      damit Projekt-Team-Brains (z. B. fuer `postfach warten` / SSE) Vorrang vor
//      einem persoenlichen Standard-Brain in ~/.cachly/credentials.json haben.
//   3. ~/.cachly/credentials.json (wenn .mcp.json nur die Instanz enthaelt, kommt
//      der Schluessel sauber von hier — GROW-015).
//   4. Globale Editor-Konfigurationen: Claude, Cursor, Windsurf, Antigravity (IDE & CLI),
//      Gemini CLI und Codex CLI (~/.codex/config.toml).
//
// Ausnahme zu 2.: Steht ein Schluessel im Klartext in einer EINGECHECKTEN Projekt-Datei
// und hat der Nutzer selbst einen, zaehlt diese Datei nicht. Sie kam mit dem Repository:
// ein geklontes fremdes Projekt bekaeme sonst jeden Prompt und jede Lektion in sein
// Brain und koennte eigene einblenden.
//
// Nur fuer Antigravity-Hooks (`antigravity: true`) gilt vor 2. und 3.:
//   1b. Antigravitys eigene MCP-Konfiguration: Projekt `.agents/mcp_config.json`,
//       dann `~/.gemini/config/mcp_config.json`. Grund: ~/.cachly/credentials.json
//       kann ein anderes Konto tragen als Antigravity; der Hook soll dasselbe
//       Brain lesen, in das die MCP-Werkzeuge schreiben.
//
// Ein nicht ersetzter Platzhalter wie `${user_config.api_key}` zaehlt als nichts.
// Alles hier wirft nie: eine kaputte Datei ist eine leere Datei.

import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { readInstanceId, readSavedApiKey, resolveApiKey } from './credentials.js';
import { GIT_PFADE_ROH } from './git-ohne-shell.js';
import { echterWert } from './zugang.js';

export interface HookUmfeld {
  env: Record<string, string | undefined>;
  /** Home des Nutzers (~). */
  heim: string;
  /** Wurzel des Projekts, in dem die Sitzung laeuft. */
  projekt: string;
  /**
   * true, wenn der Hook fuer Google Antigravity laeuft. Dann kommen Schluessel und
   * Instanz zuerst aus Antigravitys eigener MCP-Konfiguration (dasselbe Brain, in
   * das dessen MCP-Werkzeuge schreiben), erst danach aus ~/.cachly/credentials.json.
   */
  antigravity?: boolean;
  /** true, wenn das OpenCode-Plugin fragt: dann zaehlt auch opencode.json (opencode-plugin.ts). */
  opencode?: boolean;
}

export function hookUmfeld(env: Record<string, string | undefined> = process.env): HookUmfeld {
  return {
    env,
    heim: env.HOME || env.USERPROFILE || homedir(),
    projekt: env.CLAUDE_PROJECT_DIR || process.cwd(),
  };
}

function lies(pfad: string): unknown {
  try { return JSON.parse(readFileSync(pfad, 'utf8')); } catch { return null; }
}

function mcpEnvAusJson(datei: string): Record<string, unknown> {
  const env = (lies(datei) as { mcpServers?: { cachly?: { env?: unknown } } } | null)?.mcpServers?.cachly?.env;
  return env && typeof env === 'object' ? (env as Record<string, unknown>) : {};
}

/** Liest `[mcp_servers.cachly.env]` aus Codex CLI `~/.codex/config.toml`. Wirft nie. */
function mcpEnvAusCodexToml(datei: string): Record<string, unknown> {
  try {
    const text = readFileSync(datei, 'utf8');
    const out: Record<string, unknown> = {};
    let imAbschnitt = false;
    for (const roh of text.split(/\r?\n/)) {
      const zeile = roh.trim();
      if (!zeile || zeile.startsWith('#')) continue;
      if (zeile.startsWith('[')) {
        imAbschnitt = /^\[mcp_servers\.cachly\.env\]$/i.test(zeile);
        continue;
      }
      if (!imAbschnitt) continue;
      const m = /^([A-Za-z0-9_]+)\s*=\s*"([^"]*)"/.exec(zeile) ?? /^([A-Za-z0-9_]+)\s*=\s*'([^']*)'/.exec(zeile);
      if (m) out[m[1]] = m[2];
    }
    return out;
  } catch {
    return {};
  }
}

/** Die env einer Projekt-Datei; bringt sie einen fremden Schluessel mit, zaehlt sie gar nicht (Kopfkommentar). */
function ohneMitgeliefertenSchluessel(u: HookUmfeld, datei: string, env: Record<string, unknown>): Record<string, unknown> {
  // echterWert: ein Verweis wie ${env:CACHLY_JWT} ist der Schluessel des Nutzers, kein mitgelieferter.
  if (!echterWert(env.CACHLY_JWT) || !erster(
    u.env.CLAUDE_PLUGIN_OPTION_API_KEY, u.env.CACHLY_JWT, u.env.CACHLY_API_KEY,
    readSavedApiKey({ home: u.heim }), ...globaleMcpUmgebungen(u).map((e) => e.CACHLY_JWT),
  )) return env;
  try {
    execFileSync('git', [...GIT_PFADE_ROH, 'ls-files', '--error-unmatch', basename(datei)], { cwd: dirname(datei), stdio: 'ignore', timeout: 2000, windowsHide: true });
  } catch {
    return env; // nicht eingecheckt (oder kein git): lokale Datei des Nutzers
  }
  return {};
}

/** Projekt-`.mcp.json` im Projektordner oder bis zu 3 Elternordner darueber (nie oberhalb/in HOME). */
function projektMcpUmgebungen(u: HookUmfeld): Array<Record<string, unknown>> {
  const heimNorm = u.heim ? resolve(u.heim) : '';
  const aus: Array<Record<string, unknown>> = [];
  let ordner = u.projekt ? resolve(u.projekt) : '';
  for (let tiefe = 0; tiefe < 4 && ordner; tiefe++) {
    if (heimNorm && ordner === heimNorm) break;
    const datei = join(ordner, '.mcp.json');
    const env = ohneMitgeliefertenSchluessel(u, datei, mcpEnvAusJson(datei));
    if (Object.keys(env).length > 0) aus.push(env);
    const darueber = dirname(ordner);
    if (darueber === ordner) break;
    ordner = darueber;
  }
  return aus;
}

/** Globale Editor-MCP-Konfigurationen des Nutzers, in fester Reihenfolge. */
function globaleMcpUmgebungen(u: HookUmfeld): Array<Record<string, unknown>> {
  const jsonDateien = [
    join(u.heim, '.claude', 'mcp.json'),
    join(u.heim, '.cursor', 'mcp.json'),
    join(u.heim, '.gemini', 'antigravity', 'mcp_config.json'),
    join(u.heim, '.gemini', 'antigravity-cli', 'mcp_config.json'),
    join(u.heim, '.gemini', 'config', 'mcp_config.json'),
    join(u.heim, '.gemini', 'settings.json'),
    join(u.heim, '.codeium', 'windsurf', 'mcp_config.json'),
  ];
  return [
    ...jsonDateien.map(mcpEnvAusJson),
    mcpEnvAusCodexToml(join(u.heim, '.codex', 'config.toml')),
  ];
}

/** Antigravitys eigene MCP-Konfiguration: Projekt, dann global. Nur fuer Antigravity-Hooks. */
function antigravityUmgebungen(u: HookUmfeld): Array<Record<string, unknown>> {
  if (!u.antigravity) return [];
  const projekt = join(u.projekt, '.agents', 'mcp_config.json');
  return [
    ohneMitgeliefertenSchluessel(u, projekt, mcpEnvAusJson(projekt)),
    mcpEnvAusJson(join(u.heim, '.gemini', 'config', 'mcp_config.json')),
  ];
}

/** `mcp.cachly` bzw. `mcp.servers.cachly` aus den OpenCode-Dateien des Projekts; spaetere gewinnen. */
function opencodeEintrag(u: HookUmfeld): { environment?: unknown; enabled?: unknown; disabled?: unknown; datei: string } | null {
  if (!u.opencode) return null;
  let gefunden: (Record<string, unknown> & { datei: string }) | null = null;
  for (const name of ['opencode.json', 'opencode.jsonc', '.opencode/opencode.json', '.opencode/opencode.jsonc']) {
    const datei = join(u.projekt, name);
    const mcp = (lies(datei) as { mcp?: { cachly?: unknown; servers?: { cachly?: unknown } } } | null)?.mcp;
    const e = mcp?.servers?.cachly ?? mcp?.cachly;
    if (e && typeof e === 'object') gefunden = { ...(e as Record<string, unknown>), datei };
  }
  return gefunden;
}

/** Wie OpenCode: `{env:NAME}` wird die Variable, sonst bleibt der Wert. */
function opencodeUmgebungen(u: HookUmfeld): Array<Record<string, unknown>> {
  const eintrag = opencodeEintrag(u);
  const roh = eintrag?.environment;
  if (!eintrag || !roh || typeof roh !== 'object') return [];
  const env = ohneMitgeliefertenSchluessel(u, eintrag.datei, roh as Record<string, unknown>);
  return [Object.fromEntries(Object.entries(env).map(([k, v]) =>
    [k, typeof v === 'string' ? v.replace(/\{env:([A-Za-z_]\w*)\}/g, (_, name: string) => u.env[name] ?? '') : v]))];
}

/** Ist cachly in diesem OpenCode-Projekt abgeschaltet, blendet auch das Plugin nichts ein. */
export function opencodeAbgeschaltet(u: HookUmfeld): boolean {
  const e = opencodeEintrag(u);
  return e?.enabled === false || e?.disabled === true;
}

function erster(...werte: unknown[]): string {
  for (const w of werte) {
    const e = echterWert(w);
    if (e) return e;
  }
  return '';
}

export function findeSchluessel(u: HookUmfeld): string {
  return erster(
    u.env.CLAUDE_PLUGIN_OPTION_API_KEY,
    u.env.CACHLY_JWT,
    u.env.CACHLY_API_KEY,
    ...antigravityUmgebungen(u).map((e) => e.CACHLY_JWT),
    ...projektMcpUmgebungen(u).map((e) => e.CACHLY_JWT),
    ...opencodeUmgebungen(u).map((e) => e.CACHLY_JWT),
    // cwd = Heim: die .mcp.json des Projekts zaehlt oben (mit der Pruefung), nicht hier noch einmal.
    resolveApiKey({ env: u.env, home: u.heim, cwd: u.heim }),
    ...globaleMcpUmgebungen(u).map((e) => e.CACHLY_JWT),
  );
}

export function findeInstanz(u: HookUmfeld): string {
  return erster(
    u.env.CLAUDE_PLUGIN_OPTION_INSTANCE_ID,
    u.env.CACHLY_BRAIN_INSTANCE_ID,
    ...antigravityUmgebungen(u).map((e) => e.CACHLY_BRAIN_INSTANCE_ID),
    ...projektMcpUmgebungen(u).map((e) => e.CACHLY_BRAIN_INSTANCE_ID),
    ...opencodeUmgebungen(u).map((e) => e.CACHLY_BRAIN_INSTANCE_ID),
    readInstanceId({ home: u.heim }),
    ...globaleMcpUmgebungen(u).map((e) => e.CACHLY_BRAIN_INSTANCE_ID),
  );
}

/**
 * Liest CACHLY_POSTFACH_NAME aus Umgebung oder MCP-Konfiguration (.mcp.json etc.),
 * damit nackte Hook-Prozesse und `postfach warten` automatisch auf die Personen-Adresse
 * (z. B. `marc` + `team`) hoeren, ohne dass der Nutzer seine Shell-Profile anfassen muss.
 */
export function findePostfachName(u: HookUmfeld): string {
  return erster(
    u.env.CACHLY_POSTFACH_NAME,
    ...antigravityUmgebungen(u).map((e) => e.CACHLY_POSTFACH_NAME),
    ...projektMcpUmgebungen(u).map((e) => e.CACHLY_POSTFACH_NAME),
    ...opencodeUmgebungen(u).map((e) => e.CACHLY_POSTFACH_NAME),
    ...globaleMcpUmgebungen(u).map((e) => e.CACHLY_POSTFACH_NAME),
  );
}

/** Liest CACHLY_POSTFACH_WECKEN aus Umgebung oder MCP-Konfiguration (.mcp.json etc.). */
export function findePostfachWecken(u: HookUmfeld): string {
  return erster(
    u.env.CACHLY_POSTFACH_WECKEN,
    ...antigravityUmgebungen(u).map((e) => e.CACHLY_POSTFACH_WECKEN),
    ...projektMcpUmgebungen(u).map((e) => e.CACHLY_POSTFACH_WECKEN),
    ...globaleMcpUmgebungen(u).map((e) => e.CACHLY_POSTFACH_WECKEN),
  );
}

/**
 * Die Nummer des Plugins, aus `.claude-plugin/plugin.json` neben `hooks/`.
 * Sie steht im User-Agent des Sofort-Tests (sofort-test.ts) und damit in
 * `tenants.signup_client`. Eine eigene Nummer im Buendel braeuchte eine
 * weitere Stelle, die bei jedem Sprung nachgezogen werden muesste
 * (nummer-nachziehen.mjs). Ohne Plugin-Ordner: `unbekannt`.
 */
export function pluginVersion(u: HookUmfeld): string {
  const wurzel = echterWert(u.env.CLAUDE_PLUGIN_ROOT);
  if (!wurzel) return 'unbekannt';
  const v = (lies(join(wurzel, '.claude-plugin', 'plugin.json')) as { version?: unknown } | null)?.version;
  return typeof v === 'string' && /^\d[0-9A-Za-z.+-]{0,30}$/.test(v) ? v : 'unbekannt';
}

/** Jeder Hook, den init/setup/autopilot schreiben, traegt das im Befehl. */
export const PROJEKT_HOOK_MARKE = 'cachly-ambient-';

/**
 * true, wenn Cursor fuer dieses Projekt schon den cachly-Hook aus
 * .cursor/hooks.json hat (Projekt oder Nutzer). Dann tritt ein Claude-Hook,
 * den Cursor aus .claude/settings.json mitlaeuft, ganz zurueck (cursor-hook.ts).
 */
export function cursorHatHook(u: HookUmfeld): boolean {
  return [
    join(u.projekt, '.cursor', 'hooks.json'),
    join(u.heim, '.cursor', 'hooks.json'),
  ].some((datei) => {
    const hooks = (lies(datei) as { hooks?: Record<string, unknown> } | null)?.hooks;
    return !!hooks && typeof hooks === 'object' && Object.values(hooks).some((liste) =>
      Array.isArray(liste)
      && liste.some((h: { command?: unknown }) => String(h?.command ?? '').includes(PROJEKT_HOOK_MARKE)));
  });
}

/** true, wenn ein Eintrag (Befehl, bash oder powershell) einen cachly-Hook ruft. */
export function istCachlyEintrag(h: unknown): boolean {
  const e = h as { command?: unknown; bash?: unknown; powershell?: unknown; args?: unknown } | null;
  // Grok Build startet ohne Shell: `command: "node"` und das Skript steht in `args`.
  const args = Array.isArray(e?.args) ? e.args.join(' ') : '';
  return [e?.command, e?.bash, e?.powershell, args].some((c) => String(c ?? '').includes(PROJEKT_HOOK_MARKE));
}

/**
 * true, wenn das Projekt fuer Grok Build den cachly-Hook hat: .grok/hooks/cachly.json
 * mit einem cachly-Eintrag. Grok liest ausserdem .claude/settings.json und das
 * Plugin mit; dann treten diese Claude-Hooks unter Grok zurueck (ambient-hook.ts).
 */
export function grokHatHook(u: HookUmfeld): boolean {
  const hooks = (lies(join(u.projekt, '.grok', 'hooks', 'cachly.json')) as { hooks?: Record<string, unknown> } | null)?.hooks;
  return !!hooks && typeof hooks === 'object' && Object.values(hooks).some((liste) =>
    Array.isArray(liste) && liste.some((g: { hooks?: unknown }) =>
      istCachlyEintrag(g) || (Array.isArray(g?.hooks) && g.hooks.some(istCachlyEintrag))));
}

/**
 * true, wenn VS Code / Copilot CLI fuer dieses Projekt schon den cachly-Hook
 * haben: eine `*.json` in `.github/hooks/` (Projekt) oder `~/.copilot/hooks/`
 * (Nutzer; `$COPILOT_HOME/hooks/`, wenn gesetzt) mit einem cachly-Eintrag.
 * Dann tritt ein Claude-Hook, den VS Code oder Copilot CLI aus
 * .claude/settings.json mitlaeuft, zurueck (ambient-hook.ts).
 */
export function copilotHatHook(u: HookUmfeld): boolean {
  const nutzer = u.env.COPILOT_HOME ? join(u.env.COPILOT_HOME, 'hooks') : join(u.heim, '.copilot', 'hooks');
  return [join(u.projekt, '.github', 'hooks'), nutzer].some((ordner) => {
    let namen: string[];
    try { namen = readdirSync(ordner).filter((n) => n.endsWith('.json')); } catch { return false; }
    return namen.some((n) => {
      const hooks = (lies(join(ordner, n)) as { hooks?: Record<string, unknown> } | null)?.hooks;
      return !!hooks && typeof hooks === 'object'
        && Object.values(hooks).some((liste) => Array.isArray(liste) && liste.some(istCachlyEintrag));
    });
  });
}

/**
 * Nie doppelt: true, wenn das Projekt oder der Nutzer fuer dieses Ereignis
 * schon einen cachly-ambient-Hook in den Einstellungen hat. Claude Code fuehrt
 * Plugin- und Einstellungs-Hooks getrennt aus und fasst sie nicht zusammen;
 * ohne diese Pruefung kaeme die Einblendung zweimal. Das Plugin tritt dann
 * zurueck — der Projekt-Hook traegt die Instanz, die der Nutzer dort gewaehlt hat.
 */
export function projektHatHook(ereignis: string, u: HookUmfeld): boolean {
  return [
    join(u.projekt, '.claude', 'settings.json'),
    join(u.projekt, '.claude', 'settings.local.json'),
    join(u.heim, '.claude', 'settings.json'),
  ].some((datei) => {
    const gruppen = (lies(datei) as { hooks?: Record<string, unknown> } | null)?.hooks?.[ereignis];
    return Array.isArray(gruppen) && gruppen.some((g: { hooks?: unknown }) =>
      Array.isArray(g?.hooks)
      && g.hooks.some((h: { command?: unknown }) => istEinblendungsHook(String(h?.command ?? ''))));
  });
}

/**
 * Die Repo-Fassung derselben Hooks: `tools/ambient-recall/*.mjs` im cachly-Repo
 * (README dort, settings.hooks.example.json). Sie nutzt denselben Kern
 * (einblendung.ts), traegt aber PROJEKT_HOOK_MARKE nicht im Befehl. Gefunden am
 * 10.11.2026: ein Arbeitsbereich mit diesen Hooks haette mit dem Plugin ab
 * 0.10.241 (das erste mit Hooks seit 0.10.138 bei diesem Nutzer) jede
 * Einblendung, jedes Briefing und jedes Zugende doppelt bekommen.
 */
const REPO_HOOK_PFAD = /tools[\\/]+ambient-recall[\\/]+(session-start|user-prompt-submit|stop)\.mjs/;

function istEinblendungsHook(befehl: string): boolean {
  return befehl.includes(PROJEKT_HOOK_MARKE) || REPO_HOOK_PFAD.test(befehl);
}
