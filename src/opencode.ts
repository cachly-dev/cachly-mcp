/**
 * OpenCode (opencode.ai, Standard-Agent in Omarchy): MCP-Eintrag `cachly` in
 * der Projekt-`opencode.json` / `opencode.jsonc`.
 *
 * Format nach opencode.ai/v1/docs/mcp-servers (stabil ist 1.19.6, gelesen
 * 12.12.2026): `mcp.<name>` mit `type: "local"`, `command` als Liste und
 * `environment`. OpenCode 2 liest diese Form weiter (opencode.ai/docs/migrate-v1);
 * wer schon die neue Form `mcp.servers.<name>` nutzt, bekommt den Eintrag dort.
 *
 * Das Schema auf opencode.ai fuehrt V1 als "deprecated". Trotzdem V1 fuer neue
 * Dateien, gemessen mit dem echten OpenCode 1.19.6 am 12.12.2026: V1 mit
 * `timeout: 90000` wartet auf einen langsamen Start, V2 mit
 * `timeout: { startup: 90000 }` bricht nach 30 s ab, weil 1.19.6 die V2-Wartezeit
 * verwirft. Belege und Schema-Test: __tests__/opencode-schema.test.ts.
 *
 * Kein Schluessel in der Datei: der Server holt ihn aus der Umgebung oder
 * ~/.cachly/credentials.json. Fremde Felder und Server bleiben. Eine Datei mit
 * Kommentaren wird nicht angefasst.
 */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { behalteEnv, behalteStarter, istVariablenVerweis, type McpEintragErgebnis } from './editor-mcp-eintrag.js';
import { mitZeilenende } from './zeilenende.js';
import { legeOrdnerAn, schreibeSicher } from './datei-sicher.js';

export const OPENCODE_CONFIG_DATEI = 'opencode.json';
/** Alle Projektdateien, die OpenCode liest; spaetere gewinnen. */
export const OPENCODE_DATEIEN = ['opencode.json', 'opencode.jsonc', '.opencode/opencode.json', '.opencode/opencode.jsonc'] as const;
export const OPENCODE_SCHEMA = 'https://opencode.ai/config.json';

/**
 * Felder, die das offizielle Schema (opencode.ai/config.json, gelesen 12.12.2026)
 * je Form fuer einen lokalen Server erlaubt: V1 `#/$defs/McpLocalConfig`,
 * V2 `#/$defs/Mcp.LocalConfigEncoded`. Beide mit additionalProperties:false.
 */
export const OPENCODE_FELDER = {
  v1: ['type', 'command', 'cwd', 'environment', 'enabled', 'timeout'],
  v2: ['type', 'command', 'cwd', 'environment', 'disabled', 'codemode', 'timeout', 'protocol', 'pool'],
} as const;

const BEFEHL = ['npx', '-y', '@cachly-dev/mcp-server@latest'] as const;
/** Ein kalter `npx`-Start brauchte ~13 s; OpenCode wartet ohne Angabe 30 s. */
const WARTEZEIT_MS = 90_000;

const istObjekt = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

const ohneBom = (t: string): string => (t.charCodeAt(0) === 0xfeff ? t.slice(1) : t);

/** V2 sammelt Server unter `mcp.servers`; ein V1-Server namens "servers" traegt ein `type`. */
function istV2(mcp: Record<string, unknown>): mcp is Record<string, unknown> & { servers: Record<string, unknown> } {
  return istObjekt(mcp.servers) && !('type' in mcp.servers) && !('enabled' in mcp.servers);
}

/** `ja`, wenn OpenCode auf diesem Rechner oder in diesem Projekt benutzt wird. */
export function opencodeDa(
  h: { heim: string; plattform: NodeJS.Platform },
  umgebung: { path?: string; xdg?: string },
  projekt: string,
  existiert: (p: string) => boolean,
): boolean {
  if ([...OPENCODE_DATEIEN, '.opencode'].some((d) => existiert(join(projekt, d)))) return true;
  if (existiert(join(umgebung.xdg || join(h.heim, '.config'), 'opencode'))) return true;
  const namen = h.plattform === 'win32' ? ['opencode.exe', 'opencode.cmd'] : ['opencode'];
  // ~/.opencode/bin: dorthin legt der curl-Installer das Programm.
  const ordner = [join(h.heim, '.opencode', 'bin'), ...(umgebung.path ?? '').split(h.plattform === 'win32' ? ';' : ':').filter(Boolean)];
  return ordner.some((o) => namen.some((n) => existiert(join(o, n))));
}

/**
 * OpenCode ersetzt in Werten nur `{env:NAME}`; `${NAME}` (Claude, Cursor) und
 * `$NAME` kaemen als Text beim Server an. Ein ganzer Wert in dieser Form wird
 * darum `{env:NAME}`, damit die gemeinte Variable wirklich ankommt.
 */
export function mitOpencodeVerweisen(env: Record<string, string>): Record<string, string> {
  const aus: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    const m = /^\s*\$\{(?:env:)?([A-Za-z_][A-Za-z0-9_]*)\}\s*$/.exec(v) ?? /^\s*\$([A-Za-z_][A-Za-z0-9_]*)\s*$/.exec(v);
    aus[k] = m ? `{env:${m[1]}}` : v;
  }
  return aus;
}

/**
 * Der cachly-Eintrag in der Form der Datei. Felder der anderen Form werden
 * uebersetzt (enabled <-> disabled, timeout als Zahl <-> { startup }), alles,
 * was das Schema fuer diese Form nicht kennt, faellt heraus. Die Reihenfolge
 * vorhandener Felder bleibt, damit ein zweiter Lauf nichts aendert.
 */
function baueEintrag(
  alt: Record<string, unknown>,
  v2: boolean,
  command: string[],
  environment: Record<string, string>,
): Record<string, unknown> {
  const erlaubt = new Set<string>(v2 ? OPENCODE_FELDER.v2 : OPENCODE_FELDER.v1);
  const rest = Object.fromEntries(Object.entries(alt).filter(([k]) => erlaubt.has(k)));
  const aus = alt.enabled === false || alt.disabled === true;
  const t = alt.timeout;
  const zeit = typeof t === 'number' ? t : istObjekt(t) && typeof t.startup === 'number' ? t.startup : WARTEZEIT_MS;
  const basis = { ...rest, type: 'local', command };
  if (v2) {
    return { ...basis, environment, ...(aus ? { disabled: true } : {}), timeout: istObjekt(t) ? t : { startup: zeit } };
  }
  return { ...basis, enabled: !aus, environment, timeout: zeit };
}

export interface OpencodeErgebnis extends McpEintragErgebnis {
  /** true: der Eintrag ist vom Nutzer abgeschaltet und bleibt es. */
  aus?: boolean;
}

/** In welche Datei: die mit dem staerksten vorhandenen cachly-Eintrag, sonst die erste vorhandene. */
async function zielDatei(projekt: string): Promise<string> {
  const da = OPENCODE_DATEIEN.filter((d) => existsSync(resolve(projekt, d)));
  for (const d of [...da].reverse()) {
    if ((await readFile(resolve(projekt, d), 'utf-8')).includes('"cachly"')) return d;
  }
  return da[0] ?? OPENCODE_CONFIG_DATEI;
}

/**
 * Schreibt oder aktualisiert den cachly-Eintrag. `uebernimm` bekommt einen
 * Klartext-Schluessel, der in der Datei stand, bevor er entfernt wird.
 */
export async function installOpencodeMcp(
  projectDir: string,
  env: Record<string, string>,
  uebernimm: (schluessel: string) => void = () => {},
): Promise<OpencodeErgebnis> {
  const datei = await zielDatei(projectDir);
  const pfad = resolve(projectDir, datei);
  const roh = existsSync(pfad) ? await readFile(pfad, 'utf-8') : '';
  const text = ohneBom(roh);
  let d: unknown;
  try {
    d = text.trim() ? JSON.parse(text) : { $schema: OPENCODE_SCHEMA };
  } catch {
    return { datei, status: 'skipped', grund: 'has comments or is not plain JSON, and cachly only rewrites plain JSON' };
  }
  if (!istObjekt(d)) return { datei, status: 'skipped', grund: 'is not a JSON object' };
  if (d.mcp !== undefined && !istObjekt(d.mcp)) return { datei, status: 'skipped', grund: 'has an "mcp" field that is not an object' };
  const mcp = (d.mcp ?? {}) as Record<string, unknown>;
  // Ein vorhandener Eintrag bleibt an seinem Ort, auch in einer Datei mit beiden
  // Formen; sonst gaebe es cachly zweimal. Neu: V2 nur, wo die Datei schon V2 ist.
  const v2 = istV2(mcp) && (istObjekt(mcp.servers.cachly) || !istObjekt(mcp.cachly));
  const liste = v2 ? (mcp.servers as Record<string, unknown>) : mcp;
  const alt = istObjekt(liste.cachly) ? liste.cachly : undefined;
  if (alt?.type === 'remote') return { datei, status: 'kept', grund: 'already has a remote "cachly" server' };

  const altBefehl = Array.isArray(alt?.command) ? (alt.command as unknown[]) : [];
  const starter = behalteStarter({ command: altBefehl[0], args: altBefehl.slice(1) }, { command: BEFEHL[0], args: BEFEHL.slice(1) });
  const altEnv = istObjekt(alt?.environment) ? alt.environment : {};
  for (const k of ['CACHLY_JWT', 'CACHLY_API_KEY']) {
    const v = altEnv[k];
    if (typeof v === 'string' && v && !istVariablenVerweis(v)) uebernimm(v);
  }
  const eintrag = baueEintrag(alt ?? {}, v2, [starter.command, ...starter.args], mitOpencodeVerweisen(behalteEnv(altEnv, env)));
  const aus = v2 ? eintrag.disabled === true : eintrag.enabled === false;
  const neu = {
    ...d,
    mcp: v2 ? { ...mcp, servers: { ...liste, cachly: eintrag } } : { ...mcp, cachly: eintrag },
  };
  // Der Vergleich ueber die Werte: eine andere Einrueckung ist keine Aenderung.
  if (roh && JSON.stringify(neu) === JSON.stringify(d)) return { datei, status: 'unchanged', aus };
  legeOrdnerAn(dirname(pfad));
  schreibeSicher(pfad, mitZeilenende(JSON.stringify(neu, null, 2)));
  return { datei, status: roh ? 'updated' : 'written', aus };
}

/**
 * Der Text ohne den cachly-Eintrag (V1 und V2). '' = nichts Eigenes bleibt uebrig
 * (nur "$schema"); null = nichts zu tun oder nicht als JSON lesbar.
 */
export function ohneOpencodeMcpEintrag(text: string): string | null {
  let d: unknown;
  try { d = JSON.parse(ohneBom(text)); } catch { return null; }
  if (!istObjekt(d) || !istObjekt(d.mcp)) return null;
  const mcp = d.mcp;
  const listen = [mcp, ...(istV2(mcp) ? [mcp.servers] : [])].filter((l) => 'cachly' in l);
  if (listen.length === 0) return null;
  for (const l of listen) delete l.cachly;
  if (istObjekt(mcp.servers) && Object.keys(mcp.servers).length === 0) delete mcp.servers;
  if (Object.keys(mcp).length === 0) delete d.mcp;
  if (Object.keys(d).every((k) => k === '$schema')) return '';
  return mitZeilenende(JSON.stringify(d, null, 2));
}

export interface OpencodeBefund {
  status: 'ok' | 'warn' | 'fail';
  detail: string;
  hint?: string;
}

const INIT_OPENCODE = 'Run `npx -y @cachly-dev/mcp-server@latest init --editor opencode` here.';

/**
 * Fuer `doctor`: steht ein brauchbarer cachly-Eintrag in der opencode.json des
 * Projekts? null = kein OpenCode in diesem Projekt. Prueft gegen dieselben
 * Felder wie das offizielle Schema (OPENCODE_FELDER) und gegen die Fallen, die
 * mit dem echten OpenCode 1.19.6 gemessen sind: `${VAR}` wird nicht ersetzt,
 * ohne `timeout` endet ein Start nach 30 s.
 */
export function befundOpencode(projekt: string, lies: (p: string) => string | null): OpencodeBefund | null {
  let gefunden: { datei: string; eintrag: Record<string, unknown>; v2: boolean } | undefined;
  let unlesbar: string | undefined;
  let irgendeine = false;
  for (const datei of OPENCODE_DATEIEN) {
    const text = lies(resolve(projekt, datei));
    if (text === null) continue;
    irgendeine = true;
    let d: unknown;
    try { d = JSON.parse(ohneBom(text)); } catch {
      if (text.includes('cachly')) unlesbar = datei;
      continue;
    }
    if (!istObjekt(d) || !istObjekt(d.mcp)) continue;
    const mcp = d.mcp;
    // Spaetere Dateien gewinnen, wie in OpenCode.
    if (istV2(mcp) && istObjekt(mcp.servers.cachly)) gefunden = { datei, eintrag: mcp.servers.cachly, v2: true };
    else if (istObjekt(mcp.cachly)) gefunden = { datei, eintrag: mcp.cachly, v2: false };
  }
  if (!irgendeine) return null;
  if (!gefunden) {
    return unlesbar
      ? { status: 'warn', detail: `${unlesbar} has comments, so the "cachly" entry could not be checked`, hint: 'Check it with `opencode mcp list`.' }
      : { status: 'warn', detail: 'opencode.json has no "cachly" MCP server', hint: INIT_OPENCODE };
  }
  const { datei, eintrag: e, v2 } = gefunden;
  const wo = `${datei}: ${v2 ? 'mcp.servers.cachly' : 'mcp.cachly'}`;
  if (e.type === 'remote') return { status: 'ok', detail: `${wo} (remote)` };
  if (e.type === undefined && Object.keys(e).every((k) => k === 'enabled')) {
    return e.enabled === false
      ? { status: 'warn', detail: `${wo} only switches cachly off`, hint: 'Remove that entry to use cachly in this project.' }
      : { status: 'warn', detail: `${wo} has no "type" and "command"`, hint: INIT_OPENCODE };
  }
  if (e.type !== 'local' || !Array.isArray(e.command) || e.command.length === 0 || !e.command.every((x) => typeof x === 'string')) {
    return { status: 'fail', detail: `${wo} needs "type": "local" and "command" as a list of strings`, hint: INIT_OPENCODE };
  }
  const fremd = Object.keys(e).filter((k) => !(OPENCODE_FELDER[v2 ? 'v2' : 'v1'] as readonly string[]).includes(k));
  const env = istObjekt(e.environment) ? e.environment : {};
  const keinText = Object.entries(env).filter(([, v]) => typeof v !== 'string').map(([k]) => k);
  const shell = Object.entries(env).filter(([, v]) => typeof v === 'string' && /^\s*\$(?:\{[^}]*\}|[A-Za-z_]\w*)\s*$/.test(v)).map(([k]) => k);
  const klartext = ['CACHLY_JWT', 'CACHLY_API_KEY'].filter((k) => typeof env[k] === 'string' && env[k] && !istVariablenVerweis(env[k]));
  const probleme: string[] = [];
  if (fremd.length) probleme.push(`fields OpenCode does not know: ${fremd.join(', ')}`);
  if (keinText.length) probleme.push(`environment values that are not text: ${keinText.join(', ')}`);
  if (shell.length) probleme.push(`OpenCode does not replace \${...} or $NAME, use {env:NAME}: ${shell.join(', ')}`);
  if (klartext.length) probleme.push(`a key in the project file (${klartext.join(', ')}); it belongs in ~/.cachly/credentials.json`);
  if (e.timeout === undefined && !v2) probleme.push('no "timeout": OpenCode gives up after 30 s, a cold npx start can take longer');
  if (probleme.length) return { status: 'warn', detail: `${wo}: ${probleme.join('; ')}`, hint: `${INIT_OPENCODE} It fixes the entry and keeps your other settings.` };
  if (v2 ? e.disabled === true : e.enabled === false) {
    return { status: 'warn', detail: `${wo} is switched off`, hint: v2 ? 'Remove "disabled": true to use cachly.' : 'Set "enabled": true to use cachly.' };
  }
  return { status: 'ok', detail: `${wo} (local). Check the connection with \`opencode mcp list\`.` };
}

/** Was der Nutzer selbst eintraegt, wenn cachly die Datei nicht anfassen kann. */
export function opencodeSchnipsel(env: Record<string, string>): string {
  return JSON.stringify({
    $schema: OPENCODE_SCHEMA,
    mcp: { cachly: baueEintrag({}, false, [...BEFEHL], mitOpencodeVerweisen(env)) },
  });
}
