/**
 * Der MCP-Eintrag `cachly` fuer Codex, Gemini CLI und Antigravity (GROW-018, 16.10.2026).
 *
 * Beide lesen kein .mcp.json. Bis 0.10.207 bekamen sie beim Einrichten nur
 * Hooks; den MCP-Server musste jeder selbst mit `codex mcp add` bzw.
 * `gemini mcp add` eintragen — `setup` und `autopilot` nannten die Zeile nicht
 * einmal. Jetzt schreibt cachly den Eintrag ins PROJEKT, wie bei den anderen
 * Editoren:
 *
 *   Codex       .codex/config.toml    [mcp_servers.cachly]
 *   Gemini CLI  .gemini/settings.json mcpServers.cachly
 *
 * Gemessen am 16.10.2026 mit codex-cli 0.163.0 und gemini 0.64.0: beide lesen
 * die Projektdatei, schalten sie aber erst ein, wenn der Ordner als vertraut
 * gilt (beide fragen danach beim ersten Start). `gemini mcp list` verband sich
 * mit dem `npx`-Eintrag unter Windows; `cmd /c npx` verband sich nicht.
 *
 * Kein Schluessel im Eintrag: der Server holt ihn beim Start aus der Umgebung
 * oder ~/.cachly/credentials.json (buildServerEnv ohne includeApiKey).
 * `uninstall` nimmt beide Eintraege wieder heraus (uninstall.ts).
 */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { GEMINI_SETTINGS_DATEI } from './ambient-hooks.js';
import { eigeneFelder } from './mcp-json-lesen.js';
import { mitZeilenende } from './zeilenende.js';
import { legeOrdnerAn, schreibeSicher } from './datei-sicher.js';

export const CODEX_CONFIG_DATEI = '.codex/config.toml';
/**
 * Grok Build (xAI) liest die Projektdatei `.grok/config.toml` mit derselben
 * Tabelle `[mcp_servers.<name>]` (command, args, env) wie Codex
 * (docs.x.ai/build/features/mcp-servers). Darum schreibt cachly dort den
 * gleichen Block wie fuer Codex.
 */
export const GROK_CONFIG_DATEI = '.grok/config.toml';

const istObjekt = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

const SERVER_BEFEHL = 'npx';
const SERVER_ARGS = ['-y', '@cachly-dev/mcp-server@latest'] as const;

export type McpEintragStatus = 'written' | 'updated' | 'unchanged' | 'skipped' | 'kept';

export interface McpEintragErgebnis {
  /** Datei relativ zum Projekt. */
  datei: string;
  status: McpEintragStatus;
  /** Bei 'skipped' und 'kept': warum die Datei unberuehrt blieb. */
  grund?: string;
}

// ── Vorhandener Startbefehl bleibt ───────────────────────────────────────────

const SERVER_PAKET = '@cachly-dev/mcp-server';

export interface Starter { command: string; args: string[] }

export const istPaketArg = (a: string): boolean => a === SERVER_PAKET || a.startsWith(SERVER_PAKET + '@');

/**
 * Der Startbefehl eines vorhandenen cachly-Eintrags, wenn er dasselbe Paket
 * startet; sonst `standard`.
 *
 * Warum (0.14.17): init schrieb in jeden Eintrag `npx -y @cachly-dev/mcp-server@latest`
 * und machte aus `cmd /c npx -y ...` (so verlangt es Claude Code unter Windows)
 * ein nacktes `npx`. Codex und Gemini CLI verbinden unter Windows nur mit `npx`,
 * Claude Code nur mit `cmd /c npx` — welcher Starter stimmt, weiss der Nutzer
 * oder sein Editor, nicht init. Darum bleiben `command` und alles VOR dem
 * Paketnamen stehen; nur die Paketangabe selbst kommt aus `standard`
 * (`@latest`). Ein Eintrag, der ein anderes Programm startet (lokale
 * Installation: `node dist/index.js`), wird wie bisher ersetzt.
 */
export function behalteStarter(vorhanden: unknown, standard: Starter): Starter {
  if (!istObjekt(vorhanden)) return standard;
  const { command, args } = vorhanden;
  if (typeof command !== 'string' || !command.trim()) return standard;
  if (!Array.isArray(args) || !args.every((a) => typeof a === 'string')) return standard;
  const stelle = (args as string[]).findIndex(istPaketArg);
  const paket = standard.args.find(istPaketArg);
  if (stelle < 0 || !paket) return standard;
  return { command, args: [...(args as string[]).slice(0, stelle), paket] };
}

// ── Vorhandener env-Block bleibt ─────────────────────────────────────────────

/** Felder, in denen ein Schluessel im Klartext stehen kann (GROW-033). */
const SCHLUESSEL_FELDER = new Set(['CACHLY_JWT', 'CACHLY_API_KEY']);

/**
 * Ein Wert, den der Editor beim Start einsetzt: `${env:NAME}` (Cursor, VS Code),
 * `${NAME}` / `${NAME:-x}` (Claude Code), `${input:id}` (VS Code), `$NAME`,
 * `{env:NAME}` / `{file:pfad}` (OpenCode).
 */
export function istVariablenVerweis(wert: unknown): boolean {
  if (typeof wert !== 'string') return false;
  return /\$\{[^}]+\}/.test(wert) || /\{(?:env|file):[^}]+\}/.test(wert) || /^\$[A-Za-z_][A-Za-z0-9_]*$/.test(wert.trim());
}

/**
 * Fuehrt den env-Block eines vorhandenen cachly-Eintrags mit dem neuen zusammen.
 *
 * Fehler B (05.12.2026): init ersetzte den ganzen Eintrag. Aus einer
 * .cursor/mcp.json verschwanden "CACHLY_JWT": "${env:CACHLY_JWT}" und
 * "CACHLY_API_URL": "${env:CACHLY_API_URL}". Ohne CACHLY_JWT nahm der Server
 * den Schluessel aus dem Heimordner, also den eines anderen Kontos (Fehler A).
 * Bis 0.14.18 galt die Regel nur fuer .mcp.json und Co. (index.ts), nicht fuer
 * Codex, Grok, Gemini CLI und Antigravity hier: deren env ersetzte init ganz.
 *
 * Regel: Alles bleibt, ausser einem Schluessel im Klartext (der gehoert nach
 * ~/.cachly/credentials.json, GROW-033). Die neuen Werte (Instanz, selbst
 * gehostete Adresse) gewinnen.
 */
export function behalteEnv(alt: unknown, neu: Record<string, string>): Record<string, string> {
  const bleibt: Record<string, string> = {};
  if (alt && typeof alt === 'object' && !Array.isArray(alt)) {
    for (const [k, v] of Object.entries(alt as Record<string, unknown>)) {
      if (typeof v !== 'string') continue;
      if (SCHLUESSEL_FELDER.has(k) && !istVariablenVerweis(v)) continue;
      bleibt[k] = v;
    }
  }
  return { ...bleibt, ...neu };
}

// ── Codex: TOML ──────────────────────────────────────────────────────────────

/** TOML-Text in doppelten Anfuehrungszeichen; die JSON-Maskierung ist gueltiges TOML. */
const tomlText = (s: string): string => JSON.stringify(s);
const TOML_SCHLUESSEL = /^[A-Za-z0-9_-]+$/;
/** Ein Schluessel: nackt oder in Anfuehrungszeichen. */
const TOML_KEY = String.raw`(?:[A-Za-z0-9_-]+|"(?:[^"\\]|\\.)*"|'[^']*')`;
/** Ein Text als Wert (basic oder literal, eine Zeile). */
const TOML_TEXT = String.raw`(?:"(?:[^"\\]|\\.)*"|'[^']*')`;

/** Die Zeile `env = { … }`; ein Schluessel, der nicht nackt stehen darf, bekommt Anfuehrungszeichen. */
function envZeile(env: Record<string, string>): string {
  const paare = Object.entries(env).map(([k, v]) => `${TOML_SCHLUESSEL.test(k) ? k : tomlText(k)} = ${tomlText(v)}`);
  return `env = { ${paare.join(', ')} }`;
}

/**
 * Eine Tabellen-Kopfzeile: `[a.b]`, `[[a.b]]` oder `[projects.'C:\x']`, danach
 * hoechstens ein Kommentar. Komma und Klammer nur in Anfuehrungszeichen
 * (`[projects."/srv/Meier, Partner"]`): sonst galt die fremde Tabelle als Teil von
 * cachly und wurde geloescht. Eine Fortsetzungszeile eines Arrays (`"a", "b"],`) ist keine.
 */
const KOPFZEILE = new RegExp(String.raw`^\s*\[\[?\s*${TOML_KEY}(?:\s*\.\s*${TOML_KEY})*\s*\]\]?\s*(?:#.*)?$`);
/** Die Tabelle des cachly-Servers samt Untertabellen (`[mcp_servers.cachly.env]` schreibt `codex mcp add`). */
const CACHLY_KOPF = /^\s*\[\s*mcp_servers\s*\.\s*(?:cachly|"cachly"|'cachly')\s*(?:\.[^\]]*)?\]\s*(?:#.*)?$/;
/** cachly in einer Form, die hier nicht verlustfrei umgeschrieben wird (Inline-Tabelle, gepunkteter Schluessel). */
const ANDERE_CACHLY_FORM = /^\s*(?:mcp_servers\s*\.\s*)?["']?cachly["']?\s*(?:\.|=)/m;

/**
 * Wie lange Codex und Grok Build auf den Start des Servers warten (Sekunden).
 *
 * Warum (02.12.2026): Codex wartet ohne Angabe 10 s, Grok Build 30 s. Ein
 * kalter `npx`-Start (Paket noch nicht im Cache) dauerte hier rund 13 s; Grok
 * meldete "server timed out (no response within 30s)" und hatte cachly danach
 * nicht. Codex liest den Schluessel (`codex mcp get cachly --json` zeigt
 * `startup_timeout_sec: 90.0`, codex-cli 0.163.0).
 */
export const STARTZEIT_SEKUNDEN = 90;

/** Der Block, den cachly in .codex/config.toml schreibt. `befehl` nur fuer Grok unter Windows anders. */
export function codexMcpBlock(env: Record<string, string>, befehl: string = SERVER_BEFEHL): string {
  for (const k of Object.keys(env)) {
    if (!TOML_SCHLUESSEL.test(k)) throw new Error(`env name not usable as a TOML key: ${k}`);
  }
  return [
    '[mcp_servers.cachly]',
    `command = ${tomlText(befehl)}`,
    `args = [${SERVER_ARGS.map(tomlText).join(', ')}]`,
    `startup_timeout_sec = ${STARTZEIT_SEKUNDEN}`,
    envZeile(env),
  ].join('\n');
}

/**
 * Der Block fuer .grok/config.toml. Unter Windows `npx.cmd`: Mit `npx` meldete
 * `grok mcp doctor` am 02.12.2026 "server started", aber keine Antwort; mit
 * `npx.cmd` kam der Handshake (27 Werkzeuge). Sonst wie bei Codex.
 */
export function grokMcpBlock(env: Record<string, string>, plattform: NodeJS.Platform = process.platform): string {
  return codexMcpBlock(env, plattform === 'win32' ? 'npx.cmd' : SERVER_BEFEHL);
}

/**
 * Der Text ohne die Tabelle `[mcp_servers.cachly]` und ihre Untertabellen.
 * Alles andere bleibt Zeile fuer Zeile. `rest` ist '' wenn nichts uebrig bleibt.
 */
export function ohneCodexMcpEintrag(text: string): { rest: string; entfernt: boolean } {
  const rest: string[] = [];
  let drin = false;
  let entfernt = false;
  for (const zeile of text.replace(/\r\n/g, '\n').split('\n')) {
    if (KOPFZEILE.test(zeile)) {
      drin = CACHLY_KOPF.test(zeile);
      if (drin) { entfernt = true; continue; }
    }
    if (!drin) rest.push(zeile);
  }
  const t = rest.join('\n').replace(/\s+$/, '');
  return { rest: t ? t + '\n' : '', entfernt };
}

/** Ein TOML-Text in Anfuehrungszeichen (basic oder literal) als Wert, sonst null. */
function tomlWert(t: string): string | null {
  const m = /^\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)')\s*$/.exec(t);
  if (!m) return null;
  if (m[2] !== undefined) return m[2];
  try { return JSON.parse(`"${m[1]}"`) as string; } catch { return null; }
}

/** `command` und `args` der Tabelle [mcp_servers.cachly] im Text, soweit lesbar. */
export function codexStarterAus(text: string): { command?: string; args?: string[] } {
  const zeilen: string[] = [];
  let drin = false;
  for (const zeile of text.replace(/\r\n/g, '\n').split('\n')) {
    if (KOPFZEILE.test(zeile)) {
      drin = /^\s*\[\s*mcp_servers\s*\.\s*(?:cachly|"cachly"|'cachly')\s*\]\s*(?:#.*)?$/.test(zeile);
      continue;
    }
    if (drin) zeilen.push(zeile);
  }
  const block = zeilen.join('\n');
  const c = /^\s*command\s*=\s*(.+?)\s*(?:#.*)?$/m.exec(block);
  const a = /^\s*args\s*=\s*\[([^\]]*)\]/m.exec(block);
  const command = c ? tomlWert(c[1]!) : null;
  let args: string[] | undefined;
  if (a) {
    const teile = [...a[1]!.matchAll(/"(?:[^"\\]|\\.)*"|'[^']*'/g)].map((m) => tomlWert(m[0]));
    if (teile.every((t): t is string => t !== null)) args = teile;
  }
  return { ...(command !== null ? { command } : {}), ...(args ? { args } : {}) };
}

/** Schluessel oder Wert aus TOML als Text (nackter Schluessel bleibt, wie er ist). */
const tomlName = (t: string): string | null => (/^[A-Za-z0-9_-]+$/.test(t) ? t : tomlWert(t));

/**
 * Der env des vorhandenen cachly-Eintrags: Inline-Tabelle `env = { … }` in
 * [mcp_servers.cachly] oder Untertabelle [mcp_servers.cachly.env] (so schreibt
 * `codex mcp add`). Was sich nicht als Text-Paar lesen laesst (Zahl, mehrzeilig,
 * verschachtelt), ergibt `grund`: dann bleibt die Datei, statt still Werte zu verlieren.
 */
export function codexEnvAus(text: string): { env: Record<string, string> } | { grund: string } {
  const env: Record<string, string> = {};
  const unlesbar = { grund: 'has an "env" for cachly that cachly cannot read without losing values' };
  const paar = new RegExp(String.raw`^\s*(${TOML_KEY})\s*=\s*(${TOML_TEXT})\s*$`);
  let tabelle: 'haupt' | 'env' | null = null;
  for (const zeile of text.replace(/\r\n/g, '\n').split('\n')) {
    if (KOPFZEILE.test(zeile)) {
      tabelle = /^\s*\[\s*mcp_servers\s*\.\s*(?:cachly|"cachly"|'cachly')\s*\]\s*(?:#.*)?$/.test(zeile) ? 'haupt'
        : /^\s*\[\s*mcp_servers\s*\.\s*(?:cachly|"cachly"|'cachly')\s*\.\s*(?:env|"env"|'env')\s*\]\s*(?:#.*)?$/.test(zeile) ? 'env'
          : null;
      continue;
    }
    const z = zeile.trim();
    if (tabelle === null || !z || z.startsWith('#')) continue;
    if (tabelle === 'haupt') {
      if (!/^env\s*=/.test(z)) continue;
      const m = /^env\s*=\s*\{(.*)\}\s*(?:#.*)?$/.exec(z);
      if (!m) return unlesbar;
      const innen = m[1]!.trim();
      // Paar fuer Paar von links; jedes endet an einem Komma oder am Ende.
      const schritt = new RegExp(String.raw`\s*(${TOML_KEY})\s*=\s*(${TOML_TEXT})\s*(,|$)`, 'y');
      let pos = 0;
      while (pos < innen.length) {
        schritt.lastIndex = pos;
        const t = schritt.exec(innen);
        if (!t || t[0].length === 0) return unlesbar;
        const k = tomlName(t[1]!);
        const v = tomlWert(t[2]!);
        if (k === null || v === null) return unlesbar;
        env[k] = v;
        pos = schritt.lastIndex;
      }
    } else {
      const p = paar.exec(z.replace(/\s+#[^"']*$/, ''));
      const k = p ? tomlName(p[1]!) : null;
      const v = p ? tomlWert(p[2]!) : null;
      if (k === null || v === null) return unlesbar;
      env[k] = v;
    }
  }
  return { env };
}

/** Der Block mit dem Startbefehl aus `starter` statt dem Standard (die zwei Zeilen `command` und `args`). */
function blockMitStarter(block: string, starter: Starter): string {
  return block.split('\n').map((z) => {
    if (z.startsWith('command = ')) return `command = ${tomlText(starter.command)}`;
    if (z.startsWith('args = ')) return `args = [${starter.args.map(tomlText).join(', ')}]`;
    return z;
  }).join('\n');
}

/** Der Block mit `env` statt der env-Zeile des Standards. */
function blockMitEnv(block: string, env: Record<string, string>): string {
  return block.split('\n').map((z) => (z.startsWith('env = ') ? envZeile(env) : z)).join('\n');
}

/**
 * Setzt den cachly-Block ans Ende; ein vorhandener wird ersetzt, sein
 * Startbefehl und sein env bleiben (behalteStarter, behalteEnv). Pure.
 */
export function setzeCodexMcpEintrag(
  text: string,
  env: Record<string, string>,
  block: string = codexMcpBlock(env),
): { text: string; changed: boolean } | { grund: string } {
  const normal = text.replace(/\r\n/g, '\n');
  const { rest } = ohneCodexMcpEintrag(normal);
  if (ANDERE_CACHLY_FORM.test(rest)) {
    return { grund: 'has a "cachly" server in a form cachly does not rewrite (inline table or dotted key)' };
  }
  const altEnv = codexEnvAus(normal);
  if ('grund' in altEnv) return altEnv;
  const vorgabe = codexStarterAus(block);
  const starter = behalteStarter(codexStarterAus(normal), {
    command: vorgabe.command ?? SERVER_BEFEHL,
    args: vorgabe.args ?? [...SERVER_ARGS],
  });
  const neuerBlock = blockMitEnv(blockMitStarter(block, starter), behalteEnv(altEnv.env, env));
  const neu = (rest ? rest + '\n' : '') + neuerBlock + '\n';
  return { text: neu, changed: neu !== normal };
}

/** Schreibt die TOML-Datei im Projekt. Wirft nie wegen des Inhalts, nur bei Dateisystemfehlern. */
async function schreibeTomlMcp(projectDir: string, datei: string, env: Record<string, string>, block: string): Promise<McpEintragErgebnis> {
  const pfad = resolve(projectDir, datei);
  const roh = existsSync(pfad) ? await readFile(pfad, 'utf-8') : '';
  const vorher = roh.charCodeAt(0) === 0xfeff ? roh.slice(1) : roh;
  const r = setzeCodexMcpEintrag(vorher, env, block);
  if ('grund' in r) return { datei, status: 'skipped', grund: r.grund };
  if (!r.changed) return { datei, status: 'unchanged' };
  legeOrdnerAn(dirname(pfad));
  schreibeSicher(pfad, r.text);
  return { datei, status: roh ? 'updated' : 'written' };
}

/** Schreibt .codex/config.toml im Projekt. */
export async function installCodexMcp(projectDir: string, env: Record<string, string>): Promise<McpEintragErgebnis> {
  return schreibeTomlMcp(projectDir, CODEX_CONFIG_DATEI, env, codexMcpBlock(env));
}

/** Schreibt .grok/config.toml im Projekt (Grok Build). */
export async function installGrokMcp(
  projectDir: string,
  env: Record<string, string>,
  plattform: NodeJS.Platform = process.platform,
): Promise<McpEintragErgebnis> {
  return schreibeTomlMcp(projectDir, GROK_CONFIG_DATEI, env, grokMcpBlock(env, plattform));
}

// ── Gemini CLI: JSON ─────────────────────────────────────────────────────────

/** JSON-Text mit sortierten Schluesseln: gleicher Inhalt, gleicher Text. */
export function kanonisch(x: unknown): string {
  const sortiere = (v: unknown): unknown => Array.isArray(v)
    ? v.map(sortiere)
    : istObjekt(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortiere(v[k])])) : v;
  return JSON.stringify(sortiere(x));
}

/**
 * Schreibt mcpServers.cachly in eine JSON-Datei des Projekts. Eine Datei, die
 * sich nicht als reines JSON lesen laesst (Kommentare), bleibt unberuehrt.
 */
async function schreibeMcpServersJson(
  projectDir: string,
  datei: string,
  eintrag: { command: string; args: string[]; env: Record<string, string> },
  optionen: { vorhandenenEintragBehalten?: boolean } = {},
): Promise<McpEintragErgebnis> {
  const pfad = resolve(projectDir, datei);
  const roh = existsSync(pfad) ? await readFile(pfad, 'utf-8') : '';
  const text = roh.charCodeAt(0) === 0xfeff ? roh.slice(1) : roh;
  let d: unknown;
  try {
    d = text.trim() ? JSON.parse(text) : {};
  } catch {
    const grund = /^\s*\/\/|\/\*/m.test(text) ? 'has comments, and cachly only rewrites plain JSON' : 'is not valid JSON';
    return { datei, status: 'skipped', grund };
  }
  if (!istObjekt(d)) return { datei, status: 'skipped', grund: 'is not a JSON object' };
  if (d.mcpServers !== undefined && !istObjekt(d.mcpServers)) {
    return { datei, status: 'skipped', grund: 'has a "mcpServers" field that is not an object' };
  }
  const vorhanden = (d.mcpServers as Record<string, unknown> | undefined)?.cachly;
  // Startbefehl und env eines vorhandenen Eintrags bleiben (behalteStarter, behalteEnv).
  // Eigene Felder des Nutzers (alwaysAllow, disabled, timeout) ebenso.
  eintrag = {
    ...eigeneFelder(vorhanden),
    ...eintrag,
    ...behalteStarter(vorhanden, { command: eintrag.command, args: eintrag.args }),
    env: behalteEnv(istObjekt(vorhanden) ? vorhanden.env : undefined, eintrag.env),
  };
  if (optionen.vorhandenenEintragBehalten && vorhanden !== undefined && kanonisch(vorhanden) !== kanonisch(eintrag)) {
    return { datei, status: 'kept', grund: 'already has a different "cachly" entry' };
  }
  const neu = { ...d, mcpServers: { ...(d.mcpServers ?? {}), cachly: eintrag } };
  if (JSON.stringify(neu) === JSON.stringify(d)) return { datei, status: 'unchanged' };
  legeOrdnerAn(dirname(pfad));
  schreibeSicher(pfad, mitZeilenende(JSON.stringify(neu, null, 2)));
  return { datei, status: roh ? 'updated' : 'written' };
}

export const CLAUDE_MCP_DATEI = '.mcp.json';
/** .mcp.json (Claude Code) fuer `team-pack`. Kein Schluessel in der Datei. */
export async function installClaudeMcp(projectDir: string, env: Record<string, string>): Promise<McpEintragErgebnis> {
  return schreibeMcpServersJson(projectDir, CLAUDE_MCP_DATEI, { command: SERVER_BEFEHL, args: [...SERVER_ARGS], env });
}

/** .gemini/settings.json: mcpServers.cachly neben den Gemini-Hooks (ambient-hooks.ts). */
export async function installGeminiMcp(projectDir: string, env: Record<string, string>): Promise<McpEintragErgebnis> {
  return schreibeMcpServersJson(projectDir, GEMINI_SETTINGS_DATEI, { command: SERVER_BEFEHL, args: [...SERVER_ARGS], env });
}

// ── Google Antigravity (CLI `agy` und IDE): JSON ─────────────────────────────

/**
 * Die Projektdatei, die Antigravity liest. Gemessen am 30.11.2026 mit agy
 * 1.5.20 unter Windows 11: `<Projekt>/.agents/mcp_config.json` mit
 * `{"mcpServers": {"cachly": {command, args, env}}}`; agy rief damit die
 * cachly-Werkzeuge auf. Die globale Datei laut Google-Doku ist
 * `~/.gemini/config/mcp_config.json` — die schreibt cachly nicht.
 */
export const ANTIGRAVITY_MCP_DATEI = '.agents/mcp_config.json';

/**
 * Start-Befehl fuer Antigravity. Unter Windows ist `npx` eine .cmd-Datei und
 * muss ueber `cmd /c` laufen (so gemessen); sonst `npx` direkt.
 */
export function antigravityServerBefehl(plattform: NodeJS.Platform = process.platform): { command: string; args: string[] } {
  return plattform === 'win32'
    ? { command: 'cmd', args: ['/c', SERVER_BEFEHL, ...SERVER_ARGS] }
    : { command: SERVER_BEFEHL, args: [...SERVER_ARGS] };
}

/**
 * Schreibt mcpServers.cachly in .agents/mcp_config.json. Kein Schluessel in der
 * Datei: der Server holt ihn aus der Umgebung (CACHLY_JWT) oder
 * ~/.cachly/credentials.json.
 */
export async function installAntigravityMcp(
  projectDir: string,
  env: Record<string, string>,
  plattform: NodeJS.Platform = process.platform,
): Promise<McpEintragErgebnis> {
  return schreibeMcpServersJson(projectDir, ANTIGRAVITY_MCP_DATEI, { ...antigravityServerBefehl(plattform), env });
}

/**
 * Die globale Datei laut Antigravity-Doku (mcp_servers.md, nachgelesen
 * 02.12.2026): gilt fuer alle Sitzungen von agy und IDE, relativ zum Heimordner.
 * Die IDE las am 02.12.2026 weder `.agents/mcp_config.json` noch `.mcp.json`.
 */
export const ANTIGRAVITY_GLOBAL_DATEI = '.gemini/config/mcp_config.json';

/**
 * Schreibt mcpServers.cachly in ~/.gemini/config/mcp_config.json. Kein
 * Schluessel in der Datei (der Server liest ihn aus ~/.cachly/credentials.json,
 * credentials.ts resolveApiKey). Anders als bei den Projektdateien wird ein
 * schon vorhandener, abweichender `cachly`-Eintrag NICHT ueberschrieben: die
 * Datei gehoert dem Nutzer, ein handgeschriebener Eintrag (z. B. lokale
 * Installation mit CACHLY_JWT) soll bleiben. `ersetzen: true` ueberschreibt ihn.
 * Andere Server und andere Felder bleiben unberuehrt.
 */
export async function installAntigravityGlobalMcp(
  heimDir: string,
  env: Record<string, string>,
  plattform: NodeJS.Platform = process.platform,
  ersetzen = false,
): Promise<McpEintragErgebnis> {
  const r = await schreibeMcpServersJson(heimDir, ANTIGRAVITY_GLOBAL_DATEI, { ...antigravityServerBefehl(plattform), env }, { vorhandenenEintragBehalten: !ersetzen });
  return { ...r, datei: '~/' + ANTIGRAVITY_GLOBAL_DATEI };
}
