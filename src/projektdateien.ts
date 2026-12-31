/**
 * Marker um den Block, den `init`, `setup` und `autopilot` in die
 * Anweisungsdateien schreiben. Dieses Modul ist die eine Quelle fuer den
 * Schreiber (index.ts) und den Rueckbau (uninstall.ts): Marker, Pfade und
 * Erkennungsmuster stehen nur hier.
 */
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export const CLAUDE_MD_MARKER_START = '<!-- cachly-brain-start -->';
export const CLAUDE_MD_MARKER_END   = '<!-- cachly-brain-end -->';

/**
 * Das Erkennungsmuster fuer einen Anweisungsblock: vom Start- bis zum
 * Endmarker, kleinster Treffer. `[\s\S]` muss seine Rueckstriche behalten, sonst
 * wird daraus im Template-Literal `[sS]` und das Ersetzen laeuft still ins Leere.
 */
export function blockMuster(flags = ''): RegExp {
  return new RegExp(`${CLAUDE_MD_MARKER_START}[\\s\\S]*?${CLAUDE_MD_MARKER_END}`, flags);
}

/**
 * Cursor loads rules from .cursor/rules/*.mdc with YAML frontmatter. alwaysApply
 * makes the block active in every request (the closest Cursor gets to a
 * SessionStart briefing). The frontmatter sits OUTSIDE the brain markers so
 * idempotent marker-replacement leaves it intact.
 */
export const CURSOR_MDC_FRONTMATTER =
  '---\n' +
  'description: Cachly AI Brain — persistent memory protocol (recall before tasks, learn after fixes)\n' +
  'alwaysApply: true\n' +
  '---\n\n';

/**
 * Kopf fuer .continue/rules/cachly.md. Continue gibt die Server-Anweisung
 * (`instructions`) nicht an das Modell weiter (core/context/mcp/MCPConnection.ts
 * liest sie nie, geprueft 03.11.2026) — dort ist die Regeldatei der einzige Weg.
 * `alwaysApply: true` heisst laut Doku "Always included, regardless of file context".
 */
export const CONTINUE_RULE_FRONTMATTER =
  '---\n' +
  'name: cachly AI Brain\n' +
  'description: Persistent memory protocol (recall before tasks, learn after fixes)\n' +
  'alwaysApply: true\n' +
  '---\n\n';

/** Die MCP-Konfigurationsdatei je Editor, relativ zum Projekt. */
export const EDITOR_FILES: Record<string, string> = {
  claude:   '.mcp.json',
  cursor:   '.cursor/mcp.json',
  windsurf: '.windsurf/mcp.json',
  copilot:  '.vscode/mcp.json',
  continue: '.continue/config.json',
  cline:    '.vscode/mcp.json',              // Cline respects VS Code project MCP config
  zed:      '.zed/settings.json',            // Zed project-level context_servers
};

// ── Editoren, deren MCP-Liste beim Nutzer liegt, nicht im Projekt ───────────
//
// Gefunden am 18.11.2026, belegt am installierten Programm:
//   - Windsurf 1.11.3 liest MCP-Server nur aus <Home>/.codeium/windsurf/
//     mcp_config.json (workbench.desktop.main.js: codeiumDirPathSegments
//     [".codeium","windsurf"] + mcpConfigFilePathSegments ["mcp_config.json"]).
//   - Cline 4.1.26 liest nur <VS-Code-Nutzer>/globalStorage/
//     saoudrizwan.claude-dev/settings/cline_mcp_settings.json; ".vscode/mcp.json"
//     kommt in seinem Code nicht vor.
// cachly schrieb bis 0.10.257 .windsurf/mcp.json und .vscode/mcp.json und
// meldete "Written" — keines der beiden Programme hat den Eintrag je gesehen.
// Dieselbe Fehlerklasse wie ~/.claude/mcp.json bis 0.10.226.
//
// EDITOR_FILES behaelt die alten Pfade nur, damit `uninstall` Reste aufraeumt.

/** Wo der Nutzer wohnt: Heimordner, Betriebssystem, unter Windows %APPDATA%. */
export interface Heim {
  heim: string;
  plattform: NodeJS.Platform;
  appData?: string;
}

/** Editoren, deren MCP-Datei global liegt. */
export const GLOBALE_MCP_EDITOREN: readonly string[] = ['windsurf', 'cline'];

/** Der Nutzerordner von VS Code (stabile Fassung). */
export function vsCodeNutzerOrdner(h: Heim): string {
  if (h.plattform === 'win32') return join(h.appData ?? join(h.heim, 'AppData', 'Roaming'), 'Code', 'User');
  if (h.plattform === 'darwin') return join(h.heim, 'Library', 'Application Support', 'Code', 'User');
  return join(h.heim, '.config', 'Code', 'User');
}

const CLINE_ORDNER = ['globalStorage', 'saoudrizwan.claude-dev'] as const;

/** Die MCP-Datei, die das Programm wirklich liest — oder null fuer Projekt-Editoren. */
export function globaleMcpDatei(editor: string, h: Heim): string | null {
  if (editor === 'windsurf') return join(h.heim, '.codeium', 'windsurf', 'mcp_config.json');
  if (editor === 'cline') return join(vsCodeNutzerOrdner(h), ...CLINE_ORDNER, 'settings', 'cline_mcp_settings.json');
  return null;
}

/** Ist das Programm auf diesem Rechner eingerichtet? (Ordner, den es selbst anlegt.) */
export function globalerEditorDa(editor: string, h: Heim, existiert: (p: string) => boolean): boolean {
  if (editor === 'windsurf') return existiert(join(h.heim, '.codeium', 'windsurf'));
  if (editor === 'cline') return existiert(join(vsCodeNutzerOrdner(h), ...CLINE_ORDNER));
  return false;
}

/**
 * Ist Google Antigravity (CLI `agy` oder IDE) auf diesem Rechner? Drei Spuren:
 * agy.exe im Windows-Installordner (%LOCALAPPDATA%\agy\bin), `agy` in einem
 * PATH-Ordner, ein Ordner ~/.gemini/antigravity* im Heimordner, die Datei ~/.gemini/config/mcp_config.json.
 * `liste` liefert die Namen eines Ordners (nur fuer den Heim-Ordner-Test).
 */
export function antigravityDa(
  h: Heim,
  umgebung: { localAppData?: string; path?: string },
  existiert: (p: string) => boolean,
  liste: (p: string) => string[] = () => [],
): boolean {
  if (umgebung.localAppData && existiert(join(umgebung.localAppData, 'agy', 'bin', 'agy.exe'))) return true;
  if (h.plattform === 'win32' && !umgebung.localAppData && existiert(join(h.heim, 'AppData', 'Local', 'agy', 'bin', 'agy.exe'))) return true;
  const trenner = h.plattform === 'win32' ? ';' : ':';
  const endungen = h.plattform === 'win32' ? ['agy.exe', 'agy.cmd', 'agy'] : ['agy'];
  for (const ordner of (umgebung.path ?? '').split(trenner).filter(Boolean)) {
    if (endungen.some((n) => existiert(join(ordner, n)))) return true;
  }
  if (liste(join(h.heim, '.gemini')).some((n) => n.startsWith('antigravity'))) return true;
  // Die globale MCP-Datei von Antigravity (Gemini CLI nutzt settings.json, nicht diese Datei).
  return existiert(join(h.heim, '.gemini', 'config', 'mcp_config.json'));
}

/**
 * Ist Grok Build (xAI) auf diesem Rechner eingerichtet? Sein Heimordner ist
 * `$GROK_HOME` oder `~/.grok` (docs.x.ai/build/settings).
 */
export function grokDa(h: Heim, grokHome: string | undefined, existiert: (p: string) => boolean): boolean {
  if (grokHome && existiert(grokHome)) return true;
  return existiert(join(h.heim, '.grok'));
}

/** Der Heimordner dieses Prozesses. */
export function diesesHeim(): Heim {
  return { heim: homedir(), plattform: process.platform, appData: process.env.APPDATA };
}

/** Format-Kennung fuer mergeMcpConfig: Windsurf und Cline lesen `mcpServers` (kein VS-Code-Format). */
export const MCPSERVERS_FORMAT = 'mcpServers';

/**
 * Wohin der MCP-Eintrag eines Editors gehoert: beim Nutzer (Windsurf, Cline)
 * oder im Projekt. `anzeige` ist der Pfad fuer die Ausgabe (~ statt
 * Heimordner), `format` der Editor-Name fuer mergeMcpConfig.
 */
export function mcpZiel(editor: string, projekt: string, h: Heim = diesesHeim()): { pfad: string; anzeige: string; format: string } {
  const global = globaleMcpDatei(editor, h);
  if (global) {
    const anzeige = global.startsWith(h.heim) ? '~' + global.slice(h.heim.length) : global;
    return { pfad: global, anzeige, format: MCPSERVERS_FORMAT };
  }
  const rel = EDITOR_FILES[editor] ?? '.mcp.json';
  return { pfad: resolve(projekt, rel), anzeige: rel, format: editor };
}

export interface AnweisungsDatei {
  /** Pfad im Projekt, in Teilen. */
  pfad: readonly string[];
  /** Wird nur geschrieben, wenn die Datei neu entsteht (Cursor .mdc braucht es). */
  prefix?: string;
  /** Nur in Projekten mit `.idea/`. */
  nurMitIdea?: boolean;
  /**
   * Nur schreiben, wenn einer dieser Ordner da ist: im Projekt (`projekt`)
   * oder im Heimordner (`heim`). So bekommt nicht jedes Projekt eine
   * GEMINI.md, nur eines, in dem Gemini CLI benutzt wird.
   */
  nurMit?: { projekt?: readonly string[]; heim?: readonly string[] };
  /**
   * Fuer welche Editoren die Datei gedacht ist. Nennt `init` einen Editor,
   * entsteht die Datei nur fuer diese Editoren — ausser sie liegt schon im
   * Projekt oder einer der `ordner` ist da (dann wird sie aktuell gehalten).
   * Ohne Editor (setup, autopilot, setup_ai_memory) gilt das nicht.
   */
  editoren?: readonly string[];
  /** Ordner im Projekt, die zeigen, dass der Editor dort benutzt wird. */
  ordner?: readonly string[];
}

export type BlockErgebnis = 'written' | 'updated' | 'appended' | 'unchanged';

/** Ergebnis je Datei: geschrieben oder ein gemeldeter Fehler samt Grund. */
export type SchreibErgebnis = BlockErgebnis | `failed:${string}`;

/** Soll diese Anweisungsdatei in diesem Projekt entstehen? */
export function sollSchreiben(d: AnweisungsDatei, projekt: string, heim: string, gibtEs: (pfad: string) => boolean, verbinde: (...teile: string[]) => string, editor?: string): boolean {
  if (d.nurMitIdea && !gibtEs(verbinde(projekt, '.idea'))) return false;
  if (d.nurMit) {
    const imProjekt = (d.nurMit.projekt ?? []).some((o) => gibtEs(verbinde(projekt, o)));
    // Wer Hermes nennt, bekommt keine Datei nur deshalb, weil im Benutzerordner ein anderes Werkzeug liegt.
    const imHeim = editor !== 'hermes' && (d.nurMit.heim ?? []).some((o) => gibtEs(verbinde(heim, o)));
    if (!imProjekt && !imHeim) return false;
  }
  // Kundenweg-Test 12.11.2026: der erste init-Lauf legte rund 10 Dateien ins
  // Projekt, fuer Editoren, die der Nutzer nie benutzt. Mit Editor nur noch
  // dessen Datei — und jede, die schon da ist oder deren Ordner da ist.
  if (editor && d.editoren && !d.editoren.includes(editor)) {
    const schonDa = gibtEs(verbinde(projekt, ...d.pfad));
    const ordnerDa = (d.ordner ?? []).some((o) => gibtEs(verbinde(projekt, o)));
    if (!schonDa && !ordnerDa) return false;
  }
  return true;
}

/**
 * Setzt einen Anweisungsblock (mit Markern) in eine Datei, ohne fremden Text
 * anzufassen: vorhandenen Block ersetzen, sonst anhaengen, sonst Datei neu
 * anlegen (`prefix` nur dann, z. B. Cursor-Frontmatter).
 *
 * Eine Funktion fuer `init`/`setup`/`autopilot` (index.ts) UND das Werkzeug
 * `setup_ai_memory` (handlers/team.ts). Letzteres schrieb bis 0.10.203 die
 * Datei einfach neu — eine vorhandene CLAUDE.md war danach weg (16.10.2026).
 */
export async function setzeAnweisungsblock(datei: string, block: string, prefix?: string): Promise<BlockErgebnis> {
  const { readFile, mkdir } = await import('node:fs/promises');
  // Die Datei gehoert dem Nutzer: bei voller Platte bleibt sie, wie sie war, nie halb und nie leer.
  const { schreibeSicher } = await import('./datei-sicher.js');
  const { existsSync } = await import('node:fs');
  const { dirname } = await import('node:path');
  await mkdir(dirname(datei), { recursive: true });
  if (existsSync(datei)) {
    const vorhanden = await readFile(datei, 'utf-8');
    if (vorhanden.includes(CLAUDE_MD_MARKER_START)) {
      // Funktion als Ersatz: ein "$" im Block (z. B. "$PATH") bleibt woertlich.
      const neu = vorhanden.replace(blockMuster(), () => block);
      // cli-7 (03.11.2026): gleicher Inhalt = nicht schreiben. Sonst aenderte jeder
      // init-Lauf die Dateizeit, Editoren luden neu, und "Updated" stimmte nicht.
      if (neu === vorhanden) return 'unchanged';
      schreibeSicher(datei, neu);
      return 'updated';
    }
    schreibeSicher(datei, vorhanden + '\n' + block + '\n');
    return 'appended';
  }
  schreibeSicher(datei, (prefix ?? '') + block + '\n');
  return 'written';
}

/** Alle Dateien, in die der Anweisungsblock geschrieben wird. */
export const ANWEISUNGS_DATEIEN: readonly AnweisungsDatei[] = [
  { pfad: ['CLAUDE.md'], editoren: ['claude'], ordner: ['.claude'] },
  // AGENTS.md lesen Codex, Zed (als Rueckfall, siehe unten), Antigravity (agy
  // hielt sich damit am 30.11.2026 an das Protokoll; `.agents/` ist sein Projektordner)
  // und Grok Build (docs.x.ai/build/features/project-rules; `.grok/` ist sein Projektordner).
  // OpenCode liest AGENTS.md (opencode.ai/docs/rules), Hermes Agent auch.
  { pfad: ['AGENTS.md'], editoren: ['codex', 'zed', 'antigravity', 'grok', 'opencode', 'hermes'], ordner: ['.codex', '.agents', '.grok', '.opencode'] },
  // Hermes Agent laedt nur die erste Datei: .hermes.md bzw. HERMES.md verdecken
  // AGENTS.md (Doku "Context Files", 14.12.2026). Darum dort mit hinein, wenn es sie gibt.
  { pfad: ['.hermes.md'], nurMit: { projekt: ['.hermes.md'] } },
  { pfad: ['HERMES.md'], nurMit: { projekt: ['HERMES.md'] } },
  { pfad: ['.github', 'copilot-instructions.md'], editoren: ['copilot'] },
  { pfad: ['.cursor', 'rules', 'cachly.mdc'], prefix: CURSOR_MDC_FRONTMATTER, editoren: ['cursor'], ordner: ['.cursor'] },
  { pfad: ['.windsurfrules'], editoren: ['windsurf'], ordner: ['.windsurf'] },
  { pfad: ['.clinerules'], editoren: ['cline'] },
  { pfad: ['.aiassistant', 'rules', 'cachly.md'], nurMitIdea: true },
  // Gemini CLI liest GEMINI.md (nicht AGENTS.md); nur dort, wo Gemini benutzt wird.
  { pfad: ['GEMINI.md'], nurMit: { projekt: ['.gemini'], heim: ['.gemini'] } },
  // JetBrains Junie liest .junie/guidelines.md; nur wo das Plugin .junie/ angelegt hat.
  { pfad: ['.junie', 'guidelines.md'], nurMit: { projekt: ['.junie'] } },
  // Continue liest .continue/rules/*.md; nur wo Continue benutzt wird (Projekt oder ~/.continue).
  { pfad: ['.continue', 'rules', 'cachly.md'], prefix: CONTINUE_RULE_FRONTMATTER, nurMit: { projekt: ['.continue'], heim: ['.continue'] } },
  // Zed liest genau EINE Regeldatei, die erste in dieser Reihenfolge: .rules,
  // .cursorrules, .windsurfrules, .clinerules, .github/copilot-instructions.md,
  // AGENT.md, AGENTS.md, CLAUDE.md (zed.dev/docs/ai/rules, Polsia 03.11.2026).
  // Unser Block steht immer in .windsurfrules — liegt aber schon eine eigene
  // .rules oder .cursorrules im Projekt, sieht Zed ihn nie. Deshalb kommt er
  // dort mit hinein, und nur dort, wo die Datei schon existiert: eine neue
  // .rules wuerde in Zed die eigenen Regeln aus .cursorrules verdecken.
  { pfad: ['.rules'], nurMit: { projekt: ['.rules'] } },
  { pfad: ['.cursorrules'], nurMit: { projekt: ['.cursorrules'] } },
];

/** Der Pflichtblock fuer alle Anweisungsdateien — die EINZIGE Quelle (init, autopilot, setup_ai_memory). */
export function buildClaudeMdBlock(instanceId: string): string {
  return `${CLAUDE_MD_MARKER_START}
## Cachly AI Brain — Always Active

The Brain MCP server runs automatically. Instance: \`${instanceId}\`

---

### AT THE START of every new conversation (mandatory — first thing, before anything else):
If your context already holds a cachly briefing (a \`<cachly-memory>\` block injected at session start, as the cachly hooks in Claude Code do), read it and start on the task. It already lists the matching lessons, and more are injected with every prompt. Do not call session_start or smart_recall for the same thing again. Only if none of the injected lessons fits the task, call smart_recall once.
Otherwise call both in ONE message, side by side (parallel tool calls, not one after the other):
\`\`\`
session_start(instance_id="${instanceId}", workspace_path="<absolute path to this project>", focus="<first topic the user mentioned>")
smart_recall(instance_id="${instanceId}", query="<what you are about to do>")
\`\`\`
Tool results are usually collapsed for the user, so show them in one line what cachly found: copy the 🧠 line at the top of the result.
If a lesson fits the task, name it in one sentence ("Your brain knows this pattern — [lesson].") and use it. Do not repeat the whole briefing.
If the brain is empty or has 0 lessons, seed it once:
\`\`\`
brain_from_git(instance_id="${instanceId}", repo_path="<workspace_path>", limit=100)
\`\`\`

### BEFORE every task (mandatory):
Where lessons are injected with each prompt, read them. Otherwise, for each later task in the same conversation, call smart_recall again with that task as the query.

### AFTER every fix, deploy, or discovery, and AT THE END of every conversation (mandatory):
Store the lesson and close the session in ONE message, side by side (parallel tool calls):
\`\`\`
learn_from_attempts(instance_id="${instanceId}", topic="<category:keyword>", outcome="success"|"failure",
  what_worked="<decisive fact first: number, address, command>", what_failed="...", severity="critical"|"major"|"minor",
  file_paths=["..."], commands=["..."], tags=["..."])
session_end(instance_id="${instanceId}", summary="<one sentence: what was done>", files_changed=["..."])
\`\`\`
More fixes later in the same conversation: learn_from_attempts again; session_end only once, at the very end.

### WHEN the user corrects you or states a standing rule (mandatory, right away):
"always do X", "never Y again", "why did you do X again?": store it before you go on. session_start shows it at the top of every later session.
\`\`\`
learn_from_attempts(instance_id="${instanceId}", topic="rule:<keyword>", outcome="success",
  what_worked="<the rule in the user's words>", severity="critical", tags=["rule"])
\`\`\`

### WHEN debugging any error (mandatory before grepping/reading files):
\`\`\`
causal_trace(instance_id="${instanceId}", problem="<exact error or symptom>")
\`\`\`
If a known fix exists in the Brain, use it directly. Skip research if Brain has the answer.

### BEFORE any risky operation (deploy, migration, dependency upgrade):
\`\`\`
brain_predict(instance_id="${instanceId}", context="<what you are about to do>")
\`\`\`
Report predicted failure risks to the user before proceeding.

### Half-finished code rule:
Never commit code that does not compile. Run \`tsc --noEmit\` / \`go build ./...\` before every commit.
${CLAUDE_MD_MARKER_END}`;
}
