// `cachly doctor` — one-command setup diagnosis.
//
// The activation funnel dies silently: a missing JWT, an unreachable API, a
// half-installed hook set or a stale v1 shell hook all look identical from the
// editor ("the brain just doesn't answer"). doctor makes every link of the
// chain visible in one run: environment → credential → API → instance → hooks
// → ledger. Pure check functions with injected effects so the whole module is
// unit-testable; the CLI shell in index.ts only wires and prints.

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { AMBIENT_HOOK_VERSION } from './ambient-hooks.js';
import { netBalance, type TurnRecord } from './ambient-recall.js';
import { cachlyUrl } from './cachly-url.js';
import { befundHermes } from './hermes.js';
import { befundOpencode } from './opencode.js';
import { befundOpencodePlugin, type OpencodeOrte } from './opencode-plugin.js';

export type DoctorStatus = 'ok' | 'warn' | 'fail';

export interface DoctorCheck {
  /** Short stable label, e.g. "Node.js", "Credential", "Hooks". */
  name: string;
  status: DoctorStatus;
  /** One line of what was found. */
  detail: string;
  /** Actionable next step — only set when status is not ok. */
  hint?: string;
}

/** package.json `engines`. Darunter laeuft oft noch etwas, zugesagt ist es nicht. */
const MIN_NODE_MAJOR = 20;
/** Ohne eingebautes fetch geht nichts. */
const FETCH_NODE_MAJOR = 18;
/** `npx skills add` (Paket skills 1.11.0, 14.12.2026) stuerzt darunter ab. */
const SKILLS_NODE = [22, 20] as const;

export function checkNodeVersion(version: string = process.version): DoctorCheck {
  const [major = NaN, minor = 0] = version.replace(/^v/, '').split('.').map(Number);
  const install = `Install a current LTS from nodejs.org; \`npx skills add\` needs ${SKILLS_NODE.join('.')}+.`;
  if (!Number.isFinite(major) || major < FETCH_NODE_MAJOR) {
    return { name: 'Node.js', status: 'fail', detail: `${version} — too old`, hint: `cachly needs Node ${MIN_NODE_MAJOR}+. ${install}` };
  }
  if (major < MIN_NODE_MAJOR) {
    return { name: 'Node.js', status: 'warn', detail: `${version} — older than the package supports`, hint: `cachly needs Node ${MIN_NODE_MAJOR}+. ${install}` };
  }
  const fuerSkills = major > SKILLS_NODE[0] || (major === SKILLS_NODE[0] && minor >= SKILLS_NODE[1]);
  return { name: 'Node.js', status: 'ok', detail: fuerSkills ? version : `${version} (fine for cachly; \`npx skills add\` needs ${SKILLS_NODE.join('.')}+)` };
}

/** Credential present and roughly the right shape (cky_… API key or JWT). */
export function checkCredential(jwt: string): DoctorCheck {
  if (!jwt) {
    return {
      name: 'Credential',
      status: 'fail',
      detail: 'CACHLY_JWT is not set',
      hint: 'Run `npx -y @cachly-dev/mcp-server@latest autopilot` (browser sign-in) or export CACHLY_JWT=<cky_…>.',
    };
  }
  const looksApiKey = jwt.startsWith('cky_');
  const looksJwt = jwt.split('.').length === 3;
  if (!looksApiKey && !looksJwt) {
    return {
      name: 'Credential',
      status: 'warn',
      detail: 'CACHLY_JWT is set but looks neither like a cky_… key nor a JWT',
      hint: 'Re-copy the key from the dashboard (API Keys) — it may be truncated.',
    };
  }
  return { name: 'Credential', status: 'ok', detail: looksApiKey ? 'API key (cky_…)' : 'JWT' };
}

type FetchLike = (url: string, init?: { signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; headers?: { get(name: string): string | null } }>;

/** API reachable at all (public /health — no auth involved). */
export async function checkApiReachable(apiUrl: string, fetchFn: FetchLike = fetch): Promise<DoctorCheck> {
  try {
    const res = await fetchFn(`${apiUrl}/health`, { signal: AbortSignal.timeout(5000) });
    if (res.ok && (res.headers?.get('content-type') ?? '').includes('text/html')) {
      return {
        name: 'API',
        status: 'fail',
        detail: `${apiUrl} answered with a web page instead of data`,
        hint: 'A Wi-Fi login page or a proxy may be in between, or CACHLY_API_URL is wrong.',
      };
    }
    if (res.ok) return { name: 'API', status: 'ok', detail: `${apiUrl} reachable` };
    return {
      name: 'API',
      status: 'fail',
      detail: `${apiUrl}/health returned HTTP ${res.status}`,
      hint: `The API answered but is unhealthy — check ${cachlyUrl('/status', 'doctor')} or your CACHLY_API_URL.`,
    };
  } catch {
    return {
      name: 'API',
      status: 'fail',
      detail: `${apiUrl} not reachable`,
      hint: 'Check your network/proxy. Self-hosted: is CACHLY_API_URL correct and the API running?',
    };
  }
}

/** Credential actually accepted by the API (authenticated list call). */
export async function checkAuthAccepted(apiUrl: string, jwt: string, fetchFn: FetchLike = fetch): Promise<DoctorCheck> {
  if (!jwt) {
    return { name: 'Auth', status: 'fail', detail: 'skipped — no credential', hint: 'Fix the Credential check first.' };
  }
  try {
    const res = await (fetchFn as unknown as typeof fetch)(`${apiUrl}/api/v1/instances`, {
      headers: { Authorization: `Bearer ${jwt}` },
      signal: AbortSignal.timeout(5000),
    } as RequestInit);
    if (res.ok) return { name: 'Auth', status: 'ok', detail: 'credential accepted' };
    if (res.status === 401 || res.status === 403) {
      return {
        name: 'Auth',
        status: 'fail',
        detail: `API rejected the credential (HTTP ${res.status})`,
        hint: 'The key is expired or revoked. Create a new one in the dashboard, or re-run autopilot.',
      };
    }
    if (res.status === 429) {
      return { name: 'Auth', status: 'warn', detail: 'not checked, too many requests (HTTP 429)', hint: 'Wait about a minute, then run doctor again. If it stays, the key was rejected too often: create a new one in the dashboard.' };
    }
    return { name: 'Auth', status: 'warn', detail: `not checked, the server answered HTTP ${res.status}`, hint: 'This says nothing about your key. Try again in a minute.' };
  } catch {
    return { name: 'Auth', status: 'warn', detail: 'could not verify (network error)' };
  }
}

/**
 * Vektor-Deckung der eigenen Instanz (Karte hcg8neyut0kd).
 *
 * Gemessen am 20.08.2026: der Bedeutungspfad lief in Produktion monatelang
 * stumm aus — 0 Vektoren bei 506 Lektionen, von aussen nicht von "alles in
 * Ordnung" zu unterscheiden. Die Messung gab es nur hinter der Admin-Route;
 * dieser Check fragt den neuen Eigentuemer-Endpunkt.
 */
export async function checkVectorCoverage(
  apiUrl: string,
  jwt: string,
  instanceId: string | undefined,
  fetchFn: FetchLike = fetch,
): Promise<DoctorCheck> {
  if (!jwt || !instanceId) {
    return { name: 'Vectors', status: 'warn', detail: 'skipped — no credential or instance' };
  }
  try {
    const res = await (fetchFn as unknown as typeof fetch)(
      `${apiUrl}/api/v1/instances/${instanceId}/vector-coverage`,
      { headers: { Authorization: `Bearer ${jwt}` }, signal: AbortSignal.timeout(12_000) } as RequestInit,
    );
    if (!res.ok) {
      // Der dritte Ausgang: nicht erreichbar heisst NICHT GEMESSEN, nie "0 %".
      return { name: 'Vectors', status: 'warn', detail: `coverage not measured (HTTP ${res.status})` };
    }
    const j = await res.json() as { lessons: number; vectors: number; percent: number; status: string };
    if (j.status === 'leer') return { name: 'Vectors', status: 'ok', detail: 'no lessons yet' };
    if (j.status === 'nicht-gemessen') return { name: 'Vectors', status: 'warn', detail: 'instance not running — not measured' };
    if (j.status === 'aus') {
      return {
        name: 'Vectors', status: 'fail',
        detail: `semantic search is OFF: ${j.lessons} lessons, 0 vectors`,
        hint: 'Embeddings never ran for this instance. Check the embed provider; recall runs word-only until fixed.',
      };
    }
    if (j.status === 'luecke') {
      return {
        name: 'Vectors', status: 'warn',
        detail: `${j.vectors}/${j.lessons} lessons have vectors (${j.percent.toFixed(0)}%)`,
        hint: 'Some lessons are invisible to semantic search. Large writes under the rate limit can skip embedding.',
      };
    }
    return { name: 'Vectors', status: 'ok', detail: `${j.vectors}/${j.lessons} vectors (${j.percent.toFixed(0)}%)` };
  } catch {
    return { name: 'Vectors', status: 'warn', detail: 'could not verify (network error)' };
  }
}

/** Brain instance configured (env or auto-provisioned default). */
export function checkInstance(instanceId: string | undefined): DoctorCheck {
  if (!instanceId) {
    return {
      name: 'Instance',
      status: 'warn',
      detail: 'no CACHLY_BRAIN_INSTANCE_ID set and no default instance resolved',
      hint: 'Run `npx -y @cachly-dev/mcp-server@latest init` in your project, or export CACHLY_BRAIN_INSTANCE_ID.',
    };
  }
  const uuidish = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(instanceId);
  return uuidish
    ? { name: 'Instance', status: 'ok', detail: instanceId.slice(0, 8) + '…' }
    : {
        name: 'Instance',
        status: 'warn',
        detail: `"${instanceId.slice(0, 24)}" does not look like an instance UUID`,
        hint: 'Copy the instance ID from the dashboard (Instances → your brain).',
      };
}

export interface HookInspection {
  settingsExists: boolean;
  wiredEvents: string[];
  scriptFiles: { path: string; exists: boolean; version: 'current' | 'stale' | 'unknown' }[];
  /**
   * Editoren ausser Claude Code, deren Hook-Datei cachly verdrahtet (cli-2, 03.11.2026).
   * Optional, damit aeltere Aufrufer und Tests ohne das Feld weiter passen.
   */
  editorHooks?: string[];
  /**
   * Ereignisse, die das Claude-Code-Plugin cachly-brain verdrahtet (05.12.2026).
   * Leer, wenn es nicht installiert oder abgeschaltet ist.
   */
  pluginHooks?: string[];
}

const PLUGIN_SCHLUESSEL = 'cachly-brain@cachly';

/** Ordner der Claude-Code-Einstellungen des Nutzers; CLAUDE_CONFIG_DIR wie in Claude Code. */
export function claudeNutzerOrdner(): string {
  return process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
}

function liesJson(pfad: string): unknown {
  try { return JSON.parse(readFileSync(pfad, 'utf-8')); } catch { return null; }
}

/**
 * Welche Ereignisse das Claude-Code-Plugin cachly-brain verdrahtet.
 *
 * Warum (05.12.2026): Wer das Plugin nutzt, hat keine Hooks in
 * .claude/settings.json. doctor meldete dann "not installed", obwohl die
 * Einblendung lief. Aus den Einstellungen wird NUR enabledPlugins gelesen:
 * dieselbe Datei kann Umgebungsvariablen mit Schluesseln tragen.
 * Vorrang wie in Claude Code: lokal vor Projekt vor Nutzer.
 */
export function inspectPluginHooks(projectDir: string, claudeOrdner: string = claudeNutzerOrdner()): string[] {
  const an = (pfad: string): boolean | undefined => {
    const v = (liesJson(pfad) as { enabledPlugins?: Record<string, unknown> } | null)?.enabledPlugins?.[PLUGIN_SCHLUESSEL];
    return typeof v === 'boolean' ? v : undefined;
  };
  const eingeschaltet = an(resolve(projectDir, '.claude/settings.local.json'))
    ?? an(resolve(projectDir, '.claude/settings.json'))
    ?? an(join(claudeOrdner, 'settings.json'));
  if (!eingeschaltet) return [];
  const installiert = (liesJson(join(claudeOrdner, 'plugins', 'installed_plugins.json')) as
    { plugins?: Record<string, unknown> } | null)?.plugins?.[PLUGIN_SCHLUESSEL];
  for (const e of Array.isArray(installiert) ? installiert as Array<{ installPath?: unknown; projectPath?: unknown }> : []) {
    if (typeof e?.installPath !== 'string') continue;
    // Ein Plugin, das nur fuer ein anderes Projekt installiert ist, zaehlt hier nicht.
    if (typeof e.projectPath === 'string' && resolve(e.projectPath) !== resolve(projectDir)) continue;
    const hooks = (liesJson(join(e.installPath, 'hooks', 'hooks.json')) as { hooks?: Record<string, unknown> } | null)?.hooks;
    if (!hooks || typeof hooks !== 'object') continue;
    const ereignisse = Object.entries(hooks).filter(([, g]) => JSON.stringify(g).includes('cachly-ambient')).map(([ev]) => ev);
    if (ereignisse.length) return ereignisse;
  }
  return [];
}

/** Hook-Datei und Buendel je Editor ausser Claude Code (Pfade wie in ambient-hooks.ts). */
const EDITOR_HOOK_DATEIEN: ReadonlyArray<{ editor: string; konfig: string; buendel: string }> = [
  { editor: 'cursor',  konfig: '.cursor/hooks.json',                 buendel: '.cursor/hooks/cachly-ambient-einblendung.mjs' },
  { editor: 'copilot', konfig: '.github/hooks/cachly-ambient.json',  buendel: '.github/hooks/cachly-ambient-einblendung.mjs' },
  { editor: 'codex',   konfig: '.codex/hooks.json',                  buendel: '.codex/hooks/cachly-ambient-einblendung.mjs' },
  { editor: 'gemini',  konfig: '.gemini/settings.json',              buendel: '.gemini/hooks/cachly-ambient-einblendung.mjs' },
  { editor: 'antigravity', konfig: '.agents/hooks.json',            buendel: '.agents/hooks/cachly-ambient-einblendung.mjs' },
  { editor: 'grok',    konfig: '.grok/hooks/cachly.json',            buendel: '.grok/hooks/cachly-ambient-einblendung.mjs' },
];

/** Read-only look at .claude/ in projectDir — never throws. */
export function inspectAmbientHooks(projectDir: string, claudeOrdner: string = claudeNutzerOrdner()): HookInspection {
  const out: HookInspection = {
    settingsExists: false, wiredEvents: [], scriptFiles: [], editorHooks: [],
    pluginHooks: inspectPluginHooks(projectDir, claudeOrdner),
  };
  // cli-2 (03.11.2026): init --editor cursor|copilot|codex|gemini schreibt die Hooks
  // in eigene Dateien. doctor sah nur .claude/settings.json und warnte zu Unrecht.
  for (const e of EDITOR_HOOK_DATEIEN) {
    try {
      const konfig = resolve(projectDir, e.konfig);
      if (existsSync(konfig) && readFileSync(konfig, 'utf-8').includes('cachly-ambient') && existsSync(resolve(projectDir, e.buendel))) {
        out.editorHooks!.push(e.editor);
      }
    } catch { /* unlesbar = nicht verdrahtet */ }
  }
  try {
    const settingsPath = resolve(projectDir, '.claude/settings.json');
    out.settingsExists = existsSync(settingsPath);
    if (out.settingsExists) {
      const parsed = JSON.parse(readFileSync(settingsPath, 'utf-8')) as {
        hooks?: Record<string, Array<{ hooks?: Array<{ command?: string }> }>>;
      };
      for (const [event, groups] of Object.entries(parsed.hooks ?? {})) {
        // Normalise Windows backslash paths so the marker match and the path
        // extraction below work on every platform (node fs accepts / on Windows).
        const norm = (c: string | undefined) => (c ?? '').replace(/\\/g, '/');
        const ours = (groups ?? []).some((g) =>
          (g.hooks ?? []).some((h) => norm(h.command).includes('.claude/hooks/cachly-ambient-')),
        );
        if (ours) {
          out.wiredEvents.push(event);
          for (const g of groups ?? []) {
            for (const h of g.hooks ?? []) {
              const cmd = norm(h.command);
              const m = cmd.match(/["']?([^"']*\.claude\/hooks\/cachly-ambient-[^"']+)["']?/);
              if (!m) continue;
              // Beide Schreibweisen der Variable: seit 0.10.228 schreibt setup die
              // mit Klammern (`${CLAUDE_PROJECT_DIR}`), aeltere Einrichtungen ohne.
              const scriptPath = m[1].replace(/\$\{CLAUDE_PROJECT_DIR\}|\$CLAUDE_PROJECT_DIR/, projectDir);
              const exists = existsSync(scriptPath);
              let version: 'current' | 'stale' | 'unknown' = 'unknown';
              if (exists) {
                try {
                  const body = readFileSync(scriptPath, 'utf-8');
                  version = body.includes(AMBIENT_HOOK_VERSION) ? 'current' : 'stale';
                } catch { /* keep unknown */ }
              }
              out.scriptFiles.push({ path: scriptPath, exists, version });
            }
          }
        }
      }
    }
  } catch { /* corrupt settings → report as not wired */ }
  return out;
}

const AMBIENT_EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'Stop'];

/** Ambient hooks wired, scripts present, version current. */
/**
 * OpenCode hat keine Hook-Datei; was zaehlt, ist der MCP-Eintrag in opencode.json.
 * null = kein OpenCode in diesem Projekt, dann keine Zeile.
 */
export function checkOpencode(projectDir: string, lies: (p: string) => string | null = liesText): DoctorCheck | null {
  const b = befundOpencode(projectDir, lies);
  return b ? { name: 'OpenCode', ...b } : null;
}

/** Hermes Agent: der Eintrag in seiner config.yaml. null = kein Hermes auf diesem Rechner. */
export function checkHermes(ordner: string, lies: (p: string) => string | null = liesText, existiert: (p: string) => boolean = existsSync): DoctorCheck | null {
  const b = befundHermes(ordner, lies, existiert);
  return b ? { name: 'Hermes Agent', ...b } : null;
}

/** Das Auto-Memory-Plugin im Benutzerordner. null = weder OpenCode noch Plugin. */
export function checkOpencodePlugin(orte: OpencodeOrte, version: string, opencodeGenutzt: boolean): DoctorCheck | null {
  const b = befundOpencodePlugin(orte, version, opencodeGenutzt);
  return b ? { name: 'OpenCode memory plugin', ...b } : null;
}

function liesText(pfad: string): string | null {
  try { return existsSync(pfad) ? readFileSync(pfad, 'utf-8') : null; } catch { return null; }
}

/** Hat das Projekt cachly-Dateien fuer ein anderes Werkzeug als Hermes? */
export function andererEditorImProjekt(projectDir: string, lies: (p: string) => string | null = liesText): boolean {
  return ['CLAUDE.md', '.mcp.json', '.claude/settings.json', '.cursor/mcp.json', '.vscode/mcp.json', '.codex/config.toml',
    '.gemini/settings.json', '.agents/mcp_config.json', '.grok/config.toml', 'opencode.json']
    .some((rel) => lies(join(projectDir, rel))?.includes('cachly'));
}

export function checkHooks(inspection: HookInspection, { hermesAllein = false }: { hermesAllein?: boolean } = {}): DoctorCheck {
  if (!inspection.settingsExists || inspection.wiredEvents.length === 0) {
    const andere = inspection.editorHooks ?? [];
    const plugin = inspection.pluginHooks ?? [];
    if (andere.length > 0 || plugin.length > 0) {
      const wo = [...(plugin.length ? [`Claude Code via the cachly-brain plugin (${plugin.join(', ')})`] : []), ...andere];
      return { name: 'Hooks', status: 'ok', detail: `Ambient Recall hooks wired for ${wo.join(', ')}` };
    }
    if (hermesAllein) {
      return { name: 'Hooks', status: 'ok', detail: 'not needed: Hermes Agent has no hook files, it gets cachly through MCP and AGENTS.md' };
    }
    return {
      name: 'Hooks',
      status: 'warn',
      detail: 'Ambient Recall hooks are not installed in this project',
      hint: 'Run `npx -y @cachly-dev/mcp-server@latest init` here (add `--editor cursor|copilot|codex|gemini|antigravity|grok` if you do not use Claude Code; OpenCode needs no hook file, `init --editor opencode` installs its memory plugin). Memory then injects itself (no hooks = pull-only).',
    };
  }
  const missingEvents = AMBIENT_EVENTS.filter((e) => !inspection.wiredEvents.includes(e));
  const missingFiles = inspection.scriptFiles.filter((f) => !f.exists);
  const stale = inspection.scriptFiles.filter((f) => f.exists && f.version === 'stale');
  if (missingFiles.length > 0) {
    return {
      name: 'Hooks',
      status: 'fail',
      detail: `settings.json wires hooks whose script files are missing (${missingFiles.length})`,
      hint: 'Re-run `npx -y @cachly-dev/mcp-server@latest init` to rewrite the scripts.',
    };
  }
  if (stale.length > 0) {
    return {
      name: 'Hooks',
      status: 'warn',
      detail: `installed hooks are an older version (current: ${AMBIENT_HOOK_VERSION}); v1/v2 shell hooks never ran on native Windows`,
      hint: 'Re-run `npx -y @cachly-dev/mcp-server@latest init` to upgrade in place.',
    };
  }
  if (missingEvents.length > 0) {
    return {
      name: 'Hooks',
      status: 'warn',
      detail: `partial install — missing events: ${missingEvents.join(', ')}`,
      hint: 'Re-run `npx -y @cachly-dev/mcp-server@latest init` to add the missing hooks.',
    };
  }
  return { name: 'Hooks', status: 'ok', detail: `all 4 events wired, scripts ${AMBIENT_HOOK_VERSION}` };
}

/** Net-token ledger readable. Telemetry only — it never pauses injection (08.10.2026). */
export function checkLedger(entries: TurnRecord[], ledgerPath: string): DoctorCheck {
  const bal = netBalance(entries);
  if (entries.length === 0) {
    return {
      name: 'Ledger',
      status: 'ok',
      detail: `empty (${ledgerPath}) — fills up once ambient hooks inject`,
    };
  }
  return {
    name: 'Ledger',
    status: 'ok',
    detail: `${entries.length} entries, net ${bal.net >= 0 ? '+' : ''}${bal.net} tokens`,
  };
}

const ICON: Record<DoctorStatus, string> = { ok: '✅', warn: '⚠️ ', fail: '❌' };

/** Render the report; deterministic, no colors (CI-friendly). */
export function renderDoctorReport(checks: DoctorCheck[]): string {
  const lines: string[] = ['', '🩺 cachly doctor', ''];
  for (const c of checks) {
    lines.push(`   ${ICON[c.status]} ${c.name.padEnd(11)} ${c.detail}`);
    if (c.hint && c.status !== 'ok') lines.push(`      ↳ ${c.hint}`);
  }
  const fails = checks.filter((c) => c.status === 'fail').length;
  const warns = checks.filter((c) => c.status === 'warn').length;
  lines.push('');
  lines.push(
    fails > 0
      ? `   ${fails} problem${fails > 1 ? 's' : ''} to fix${warns ? `, ${warns} warning${warns > 1 ? 's' : ''}` : ''}.`
      : warns > 0
        ? `   No blockers — ${warns} warning${warns > 1 ? 's' : ''}.`
        : '   Everything looks healthy. Your brain is wired.',
  );
  lines.push('');
  return lines.join('\n');
}

/** Exit code contract: 1 only on hard failures (warnings stay 0 for CI use). */
export function doctorExitCode(checks: DoctorCheck[]): 0 | 1 {
  return checks.some((c) => c.status === 'fail') ? 1 : 0;
}
