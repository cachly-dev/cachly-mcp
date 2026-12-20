/**
 * Universal Setup (Plugin C, opt-in): `init --universal [--seed-git] [--dry-run]`.
 *
 * ── Was schon da war (und hier NICHT neu gebaut wird) ───────────────────────
 *   • editor-erkennung.ts  erkenneHookEditoren: Cursor, Copilot/VS Code, Codex,
 *                          Gemini, Antigravity, Grok (Projektordner ODER Rechner).
 *   • projektdateien.ts    globalerEditorDa('windsurf'), Windsurf-MCP-Datei.
 *   • ambient-hooks.ts     installAmbientHooks (Claude), installCursorHooks
 *                          (Projekt), installCopilot/Codex/Gemini/Antigravity/GrokHooks.
 *   • startwissen.ts       Git-Startwissen im Hintergrund beim ersten SessionStart;
 *                          brain_from_git als Werkzeug.
 *   • hook-zugang.ts       cursorHatHook liest SCHON ~/.cursor/hooks.json —
 *                          nur schrieb sie niemand.
 *
 * ── Was neu ist ─────────────────────────────────────────────────────────────
 *   1. EIN Befund ueber alle Clients (Claude Code, Cursor, Antigravity, VS Code,
 *      Windsurf, Codex, Gemini, Grok) und ein Lauf, der jeden erkannten bedient.
 *   2. Der Nutzer-Hook ~/.cursor/hooks.json (gilt in JEDEM Projekt). Tritt zurueck,
 *      wenn das Projekt eigene cachly-Hooks hat (--cursor-global, nie doppelt).
 *   3. Antigravity: zusaetzlich `Stop` und `PostInvocation` im Schluessel `cachly`.
 *      Sie blenden nichts ein (Antwort `{}`) — nur der Haken fuer Folgemodule.
 *   4. `--seed-git`: die ersten Lektionen sofort aus `git log` (brain_from_git).
 *
 * ── Was bewusst NICHT geschrieben wird ──────────────────────────────────────
 *   • Windsurf-Hooks: ihr Format ist hier nicht belegt (kein Rohtext der Doku
 *     geprueft). Windsurf wird erkannt und gemeldet, nicht beschrieben.
 *   • MCP-Eintraege fremder Clients: die schreibt `init --editor X` / `setup`.
 *
 * ── Garantien ───────────────────────────────────────────────────────────────
 *   Idempotent (zweiter Lauf: alles 'unchanged'), fremde Hooks bleiben, eine
 *   Datei, die kein einfaches JSON ist, bleibt unangetastet. Wirft nie: jeder
 *   Schritt meldet sein eigenes Ergebnis. Opt-in: ohne `--universal` aendert
 *   sich am bisherigen `init` nichts.
 */
import { resolve } from 'node:path';
import {
  CURSOR_HOOK_DIR,
  CURSOR_HOOKS_DATEI,
  CURSOR_SKRIPT,
  CURSOR_TIMEOUTS,
  ANTIGRAVITY_HOOK_NAME,
  ANTIGRAVITY_TIMEOUTS_S,
  antigravityBefehl,
  buildEditorHook,
  installAmbientHooks,
  installCursorHooks,
  type AmbientInstallResult,
  installCodexHooks,
  installCopilotHooks,
  installGeminiHooks,
  installGrokHooks,
  installiereHookDateien,
  mergeAntigravityHooks,
  mergeFlach,
  type AntigravityHooksDatei,
  type CursorHookEintrag,
  type EditorInstallResult,
} from './ambient-hooks.js';
import { CURSOR_FLAG, CURSOR_GLOBAL_FLAG, CURSOR_HOOK_EVENTS, type CursorEreignis } from './cursor-hook.js';
import { ANTIGRAVITY_ZUSATZ_EREIGNISSE } from './antigravity-hook.js';
import { erkenneHookEditoren, type HookEditor, type HookErkennungOpts } from './editor-erkennung.js';
import { globalerEditorDa } from './projektdateien.js';

export type UniversalClient = 'claude' | HookEditor | 'windsurf';

export interface ClientBefund {
  client: UniversalClient;
  /** Anzeigename. */
  name: string;
  /** 'schreibbar': wir koennen Hooks schreiben. 'nur-erkannt': erkannt, aber ohne belegtes Hook-Format. */
  hooks: 'schreibbar' | 'nur-erkannt';
}

const NAMEN: Record<UniversalClient, string> = {
  claude: 'Claude Code',
  cursor: 'Cursor',
  copilot: 'VS Code (Copilot)',
  codex: 'Codex CLI',
  gemini: 'Gemini CLI',
  antigravity: 'Antigravity',
  grok: 'Grok Build',
  windsurf: 'Windsurf',
};

/**
 * Welche Clients sind da? Baut auf erkenneHookEditoren auf und ergaenzt Claude
 * Code (~/.claude oder .claude im Projekt) und Windsurf (~/.codeium/windsurf).
 * Feste Reihenfolge, rein (alle Umgebungsangaben kommen von aussen).
 */
export function erkenneAlleClients(o: HookErkennungOpts): ClientBefund[] {
  const aus: ClientBefund[] = [];
  if (o.existiert(resolve(o.cwd, '.claude')) || o.existiert(resolve(o.heim.heim, '.claude'))) {
    aus.push({ client: 'claude', name: NAMEN.claude, hooks: 'schreibbar' });
  }
  for (const e of erkenneHookEditoren(o)) aus.push({ client: e, name: NAMEN[e], hooks: 'schreibbar' });
  if (globalerEditorDa('windsurf', o.heim, o.existiert)) {
    aus.push({ client: 'windsurf', name: NAMEN.windsurf, hooks: 'nur-erkannt' });
  }
  return aus;
}

// ── Cursor: Nutzer-Hooks (~/.cursor/hooks.json) ─────────────────────────────

/** Die cachly-Eintraege fuer ~/.cursor/hooks.json: absoluter Pfad, denn Cursor startet sie nicht im Projekt. */
export function buildCursorNutzerHooks(skriptPfad: string): Record<CursorEreignis, CursorHookEintrag[]> {
  const pfad = skriptPfad.replace(/\\/g, '/');
  const eintrag = (e: CursorEreignis): CursorHookEintrag[] => [
    { command: `node "${pfad}" ${e}`, timeout: CURSOR_TIMEOUTS[e] },
  ];
  return { sessionStart: eintrag('sessionStart'), beforeSubmitPrompt: eintrag('beforeSubmitPrompt'), postToolUse: eintrag('postToolUse') };
}

/** Schreibt ~/.cursor/hooks.json (+ Skript und Buendel nach ~/.cursor/hooks/). Wirft nur bei Dateifehlern. */
export async function installCursorNutzerHooks(heim: string, instanceId: string): Promise<EditorInstallResult> {
  return installiereHookDateien({
    projectDir: heim,
    hookDir: CURSOR_HOOK_DIR,
    skriptName: CURSOR_SKRIPT,
    skript: buildEditorHook('Cursor (user)', CURSOR_FLAG, CURSOR_HOOK_EVENTS, { instanceId }, [CURSOR_GLOBAL_FLAG]),
    configDatei: CURSOR_HOOKS_DATEI,
    merge: (vorhanden, skriptPfad) => mergeFlach(vorhanden as never, buildCursorNutzerHooks(skriptPfad)),
  });
}

// ── Antigravity: Stop + PostInvocation ──────────────────────────────────────

/**
 * Wie mergeAntigravityHooks, plus `Stop` und `PostInvocation` unter `cachly`.
 * Fremde Hook-Namen bleiben; der Wert unter `cachly` wird ganz ersetzt (nie doppelt). Rein.
 */
export function mergeAntigravityErweitert(
  existing: AntigravityHooksDatei,
  skriptPfad: string,
): { datei: AntigravityHooksDatei; changed: boolean } {
  const kern = mergeAntigravityHooks(existing, skriptPfad).datei;
  const eigene = { ...(kern[ANTIGRAVITY_HOOK_NAME] as Record<string, unknown>) };
  for (const e of ANTIGRAVITY_ZUSATZ_EREIGNISSE) {
    eigene[e] = [{ type: 'command', command: antigravityBefehl(skriptPfad, e as never), timeout: ANTIGRAVITY_TIMEOUTS_S.PreInvocation }];
  }
  const datei = { ...kern, [ANTIGRAVITY_HOOK_NAME]: eigene };
  return { datei, changed: JSON.stringify(datei) !== JSON.stringify(existing) };
}

/** Der Antigravity-Hook mit den Zusatz-Ereignissen: Skript und Konfiguration wie installAntigravityHooks. */
export async function installAntigravityErweitert(projectDir: string, instanceId: string): Promise<EditorInstallResult> {
  return installiereHookDateien({
    projectDir,
    hookDir: '.agents/hooks',
    skriptName: 'cachly-ambient-antigravity.mjs',
    skript: buildEditorHook('Antigravity', '--antigravity', ['SessionStart', 'PreInvocation', ...ANTIGRAVITY_ZUSATZ_EREIGNISSE], { instanceId }),
    configDatei: '.agents/hooks.json',
    ohneHooksFeld: true,
    merge: (vorhanden, skriptPfad) => mergeAntigravityErweitert(vorhanden, skriptPfad),
  });
}

// ── Der Lauf ────────────────────────────────────────────────────────────────

export type SchrittStatus = 'written' | 'upgraded' | 'merged' | 'unchanged' | 'skipped' | 'would-write' | 'not-supported' | 'failed';

export interface SchrittErgebnis {
  client: UniversalClient | 'git';
  schritt: string;
  status: SchrittStatus;
  detail?: string;
}

/** Die Schreiber — austauschbar, damit der Lauf ohne echte Dateien pruefbar ist. */
export interface UniversalSchreiber {
  claude: (projektDir: string, instanceId: string) => Promise<Pick<AmbientInstallResult, 'scripts' | 'settings' | 'grund'>>;
  editor: Record<Exclude<HookEditor, 'cursor' | 'antigravity'>, (projektDir: string, instanceId: string) => Promise<EditorInstallResult>>;
  cursorProjekt: (projektDir: string, instanceId: string) => Promise<EditorInstallResult>;
  cursorNutzer: (heim: string, instanceId: string) => Promise<EditorInstallResult>;
  antigravity: (projektDir: string, instanceId: string) => Promise<EditorInstallResult>;
}

export interface UniversalOptionen {
  projektDir: string;
  heim: string;
  instanceId: string;
  /** Umgebung fuer die Erkennung (siehe HookErkennungOpts). */
  erkennung: HookErkennungOpts;
  /** Nur zeigen, was geschrieben wuerde. */
  dryRun?: boolean;
  /** Nur der Git-Schritt (`--seed-git` ohne `--universal`): keine Client-Hooks. */
  nurGit?: boolean;
  /** `--seed-git`: ruft brain_from_git; gibt die Zahl der Lektionen zurueck (oder null bei Fehlschlag). */
  seedGit?: () => Promise<number | null>;
  schreiber?: Partial<UniversalSchreiber>;
}

const ECHTE_SCHREIBER: UniversalSchreiber = {
  claude: (d, i) => installAmbientHooks(d, i),
  editor: { copilot: installCopilotHooks, codex: installCodexHooks, gemini: installGeminiHooks, grok: installGrokHooks },
  cursorProjekt: installCursorHooks,
  cursorNutzer: installCursorNutzerHooks,
  antigravity: installAntigravityErweitert,
};

function ausEditorErgebnis(client: UniversalClient, schritt: string, r: EditorInstallResult): SchrittErgebnis {
  if (r.hooks === 'skipped') return { client, schritt, status: 'skipped', detail: `${r.hooksPath} ${r.grund ?? 'could not be merged'} — left untouched` };
  const status: SchrittStatus = r.hooks === 'unchanged' && r.scripts === 'unchanged' ? 'unchanged'
    : r.hooks === 'written' ? 'written' : r.hooks === 'merged' ? 'merged' : 'upgraded';
  return { client, schritt, status, detail: r.hooksPath };
}

/**
 * Erkennt alle Clients und bedient jeden erkannten. Wirft nie; jeder Schritt hat
 * sein eigenes Ergebnis. Mit `dryRun` wird nichts geschrieben.
 */
export async function universalSetup(o: UniversalOptionen): Promise<{ clients: ClientBefund[]; schritte: SchrittErgebnis[] }> {
  const s: UniversalSchreiber = { ...ECHTE_SCHREIBER, ...o.schreiber, editor: { ...ECHTE_SCHREIBER.editor, ...o.schreiber?.editor } };
  const clients = o.nurGit ? [] : erkenneAlleClients(o.erkennung);
  const schritte: SchrittErgebnis[] = [];

  const schritt = async (client: UniversalClient, name: string, lauf: () => Promise<SchrittErgebnis>): Promise<void> => {
    if (o.dryRun) { schritte.push({ client, schritt: name, status: 'would-write' }); return; }
    try { schritte.push(await lauf()); } catch (e) {
      schritte.push({ client, schritt: name, status: 'failed', detail: e instanceof Error ? e.message : String(e) });
    }
  };

  for (const c of clients) {
    switch (c.client) {
      case 'claude':
        await schritt('claude', '.claude/settings.json', async () => {
          const r = await s.claude(o.projektDir, o.instanceId);
          if (r.settings === 'skipped') return { client: 'claude', schritt: '.claude/settings.json', status: 'skipped', detail: `${r.grund ?? 'not plain JSON'} — left untouched` };
          const status: SchrittStatus = r.settings === 'unchanged' && r.scripts === 'unchanged' ? 'unchanged' : r.settings === 'merged' ? 'merged' : r.settings === 'written' ? 'written' : 'upgraded';
          return { client: 'claude', schritt: '.claude/settings.json', status };
        });
        break;
      case 'cursor':
        await schritt('cursor', '.cursor/hooks.json', async () => ausEditorErgebnis('cursor', '.cursor/hooks.json', await s.cursorProjekt(o.projektDir, o.instanceId)));
        await schritt('cursor', '~/.cursor/hooks.json', async () => ausEditorErgebnis('cursor', '~/.cursor/hooks.json', await s.cursorNutzer(o.heim, o.instanceId)));
        break;
      case 'antigravity':
        await schritt('antigravity', '.agents/hooks.json (+Stop, PostInvocation)', async () => ausEditorErgebnis('antigravity', '.agents/hooks.json (+Stop, PostInvocation)', await s.antigravity(o.projektDir, o.instanceId)));
        break;
      case 'windsurf':
        schritte.push({ client: 'windsurf', schritt: 'hooks', status: 'not-supported', detail: 'detected; hook format not verified, nothing written' });
        break;
      default: {
        const lauf = s.editor[c.client];
        await schritt(c.client, 'hooks', async () => ausEditorErgebnis(c.client, 'hooks', await lauf(o.projektDir, o.instanceId)));
      }
    }
  }

  if (o.seedGit) {
    if (o.dryRun) schritte.push({ client: 'git', schritt: 'seed-git', status: 'would-write' });
    else {
      try {
        const n = await o.seedGit();
        schritte.push(n === null
          ? { client: 'git', schritt: 'seed-git', status: 'failed', detail: 'brain_from_git did not finish' }
          : { client: 'git', schritt: 'seed-git', status: n > 0 ? 'written' : 'unchanged', detail: `${n} lesson(s) from git log` });
      } catch (e) {
        schritte.push({ client: 'git', schritt: 'seed-git', status: 'failed', detail: e instanceof Error ? e.message : String(e) });
      }
    }
  }
  return { clients, schritte };
}

/** Eine Zeile je Schritt fuer die Konsole. Rein. */
export function formatiereUniversal(r: { clients: ClientBefund[]; schritte: SchrittErgebnis[] }): string[] {
  if (!r.clients.length && !r.schritte.length) return ['ℹ️  Universal setup: no supported client found on this machine or in this project.'];
  const zeichen: Record<SchrittStatus, string> = {
    written: '✅', upgraded: '✅', merged: '✅', unchanged: '✓ ', skipped: '⚠️', 'would-write': '…', 'not-supported': 'ℹ️', failed: '❌',
  };
  return [
    ...(r.clients.length ? [`Universal setup — found: ${r.clients.map((c) => c.name).join(', ')}`] : []),
    ...r.schritte.map((x) => `${zeichen[x.status]} ${x.client}: ${x.schritt} — ${x.status}${x.detail ? ` (${x.detail})` : ''}`),
  ];
}
