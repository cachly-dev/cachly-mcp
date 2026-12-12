/**
 * OpenCode (opencode.ai, Standard-Agent in Omarchy): MCP-Eintrag `cachly` in
 * der Projekt-`opencode.json` / `opencode.jsonc`.
 *
 * Format nach opencode.ai/v1/docs/mcp-servers (stabil ist 1.19.6, gelesen
 * 12.12.2026): `mcp.<name>` mit `type: "local"`, `command` als Liste und
 * `environment`. OpenCode 2 liest diese Form weiter (opencode.ai/docs/migrate-v1);
 * wer schon die neue Form `mcp.servers.<name>` nutzt, bekommt den Eintrag dort.
 *
 * Kein Schluessel in der Datei: der Server holt ihn aus der Umgebung oder
 * ~/.cachly/credentials.json. Fremde Felder und Server bleiben. Eine Datei mit
 * Kommentaren wird nicht angefasst.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { behalteEnv, behalteStarter, istVariablenVerweis, type McpEintragErgebnis } from './editor-mcp-eintrag.js';
import { mitZeilenende } from './zeilenende.js';

export const OPENCODE_CONFIG_DATEI = 'opencode.json';
/** Alle Projektdateien, die OpenCode liest; spaetere gewinnen. */
export const OPENCODE_DATEIEN = ['opencode.json', 'opencode.jsonc', '.opencode/opencode.json', '.opencode/opencode.jsonc'] as const;
export const OPENCODE_SCHEMA = 'https://opencode.ai/config.json';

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
  const v2 = istV2(mcp);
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
  const basis = {
    ...alt,
    type: 'local',
    command: [starter.command, ...starter.args],
  };
  const environment = behalteEnv(altEnv, env);
  const eintrag = v2
    ? { ...basis, environment, timeout: alt?.timeout ?? { startup: WARTEZEIT_MS } }
    : { ...basis, enabled: alt?.enabled ?? true, environment, timeout: alt?.timeout ?? WARTEZEIT_MS };
  const aus = v2 ? alt?.disabled === true : alt?.enabled === false;
  const neu = {
    ...d,
    mcp: v2 ? { ...mcp, servers: { ...liste, cachly: eintrag } } : { ...mcp, cachly: eintrag },
  };
  // Der Vergleich ueber die Werte: eine andere Einrueckung ist keine Aenderung.
  if (roh && JSON.stringify(neu) === JSON.stringify(d)) return { datei, status: 'unchanged', aus };
  await mkdir(dirname(pfad), { recursive: true });
  await writeFile(pfad, mitZeilenende(JSON.stringify(neu, null, 2)), 'utf-8');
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

/** Was der Nutzer selbst eintraegt, wenn cachly die Datei nicht anfassen kann. */
export function opencodeSchnipsel(env: Record<string, string>): string {
  return JSON.stringify({ mcp: { cachly: { type: 'local', command: BEFEHL, enabled: true, environment: env } } });
}
