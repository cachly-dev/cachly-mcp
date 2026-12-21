// Laeuft cachly in Codex wirklich? `cachly doctor` fragt Codex selbst.
//
// ── Der Anlass (05.12.2026, Uebergabe-Experiment und Film-Aufnahmen) ───────────
//
// `init --editor codex` schreibt .codex/config.toml (MCP-Server) und
// .codex/hooks.json (Briefing + Einblendung je Prompt). Codex laedt beides erst,
// wenn der Nutzer dem Ordner traut, und fuehrt jeden Hook erst aus, nachdem er
// ihn in /hooks freigegeben hat. `codex exec` fragt nie. Bis dahin laeuft Codex
// still ohne cachly — und doctor meldete trotzdem "Hooks ✅ wired for codex".
// Beleg: Mit freigegebenen Hooks lehnte Codex 3 von 3 Mal eine bekannte
// Fehlentscheidung ab, ohne Hooks fragte es cachly nicht (1 von 1 falsch).
//
// ── Warum Codex fragen statt seine Konfiguration lesen ──────────────────────
//
// Codex sucht die Ordner-Freigabe unter mehreren Schreibweisen (Ordner,
// Projektwurzel, git-Wurzel, kanonisch und wie getippt, unter Windows klein)
// und prueft Hooks per Fingerabdruck (codex-rs/config/src/loader/mod.rs,
// codex-rs/hooks/src/engine/discovery.rs). Das nachzubauen veraltet mit jeder
// Codex-Version. Codex 0.163 beantwortet beides selbst:
//   • `codex mcp list --json` im Projektordner: cachly fehlt, solange der Ordner
//     nicht freigegeben ist.
//   • `codex app-server`, Anfrage `hooks/list` mit `cwds`: je Hook `trustStatus`
//     (trusted, untrusted, modified, managed); ohne Ordner-Freigabe keine Hooks.
// Geprueft mit eigenem CODEX_HOME: Ordner nicht freigegeben -> [] bzw. keine
// Hooks; Ordner freigegeben -> cachly enabled, Hooks untrusted; ein Hook in
// [hooks.state] freigegeben -> dieser trusted, der andere untrusted.
//
// doctor liest nur. Er gibt nie etwas frei: das bleibt die Entscheidung des Nutzers.

import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { DoctorCheck } from './doctor.js';

/** Woran cachly seine Codex-Dateien erkennt (editor-mcp-eintrag.ts, ambient-hooks.ts). */
const MCP_MARKE = '[mcp_servers.cachly]';
const HOOK_MARKE = 'cachly-ambient-codex';

/** Laenger wartet doctor nicht auf Codex. Gemessen: 0,5 bis 0,8 s je Anfrage. */
const ZEITGRENZE_MS = 20_000;

export interface CodexEinrichtung {
  /** .codex/config.toml traegt [mcp_servers.cachly]. */
  mcp: boolean;
  /** .codex/hooks.json ruft cachly-ambient-codex.mjs. */
  hooks: boolean;
}

export interface CodexHookStand {
  /** Ereignis wie in hooks.json, z.B. "SessionStart". */
  ereignis: string;
  /** trustStatus von Codex: trusted, untrusted, modified, managed. */
  freigabe: string;
}

export interface CodexAuskunft {
  eingerichtet: CodexEinrichtung;
  /** Steht cachly in `codex mcp list` und ist an? null = Codex nicht befragbar. */
  mcpAn: boolean | null;
  mcpFehler?: string;
  /** Die cachly-Hooks, die Codex fuer diesen Ordner kennt. null = nicht befragbar. */
  hooks: CodexHookStand[] | null;
  hooksFehler?: string;
}

/** Was im Projekt fuer Codex eingerichtet ist. Liest nur, wirft nie. */
export function codexEinrichtung(projectDir: string): CodexEinrichtung {
  const enthaelt = (datei: string, marke: string): boolean => {
    try {
      const pfad = resolve(projectDir, datei);
      return existsSync(pfad) && readFileSync(pfad, 'utf-8').includes(marke);
    } catch {
      return false;
    }
  };
  return { mcp: enthaelt('.codex/config.toml', MCP_MARKE), hooks: enthaelt('.codex/hooks.json', HOOK_MARKE) };
}

/** Die beiden Fragen an Codex; in Tests ersetzt. Jede wirft mit einem kurzen Grund. */
export interface CodexFragen {
  /** Rohantwort von `codex mcp list --json`, im Projektordner. */
  mcpListe(cwd: string): Promise<unknown>;
  /** `result` der app-server-Anfrage `hooks/list` mit `cwds: [cwd]`. */
  hooksListe(cwd: string): Promise<unknown>;
}

/** Ereignisname aus hooks/list ("sessionStart") wie in hooks.json ("SessionStart"). */
const ereignisName = (e: string): string => e.charAt(0).toUpperCase() + e.slice(1);

/** Liest die cachly-Eintraege aus den Rohantworten. Wirft bei unbekannter Form. */
export function leseMcpAn(roh: unknown): boolean {
  if (!Array.isArray(roh)) throw new Error('unexpected answer from codex mcp list');
  return roh.some((e) => (e as { name?: unknown }).name === 'cachly' && (e as { enabled?: unknown }).enabled !== false);
}

export function leseCachlyHooks(roh: unknown): CodexHookStand[] {
  const daten = (roh as { data?: unknown } | null)?.data;
  if (!Array.isArray(daten)) throw new Error('unexpected answer from codex hooks/list');
  const stand: CodexHookStand[] = [];
  for (const ordner of daten) {
    for (const h of ((ordner as { hooks?: unknown }).hooks as Array<Record<string, unknown>> | undefined) ?? []) {
      if (typeof h.command !== 'string' || !h.command.includes(HOOK_MARKE)) continue;
      stand.push({ ereignis: ereignisName(String(h.eventName ?? '?')), freigabe: String(h.trustStatus ?? 'unknown') });
    }
  }
  return stand;
}

/** Fragt Codex, aber nur, wenn das Projekt cachly fuer Codex eingerichtet hat. */
export async function frageCodex(projectDir: string, fragen: CodexFragen = codexBefragen): Promise<CodexAuskunft> {
  const eingerichtet = codexEinrichtung(projectDir);
  const auskunft: CodexAuskunft = { eingerichtet, mcpAn: null, hooks: null };
  if (!eingerichtet.mcp && !eingerichtet.hooks) return auskunft;
  const grund = (e: unknown): string => (e instanceof Error ? e.message : String(e)).slice(0, 160);
  await Promise.all([
    fragen.mcpListe(projectDir).then(
      (roh) => { auskunft.mcpAn = leseMcpAn(roh); },
      (e) => { auskunft.mcpFehler = grund(e); },
    ).catch((e) => { auskunft.mcpFehler = grund(e); }),
    fragen.hooksListe(projectDir).then(
      (roh) => { auskunft.hooks = leseCachlyHooks(roh); },
      (e) => { auskunft.hooksFehler = grund(e); },
    ).catch((e) => { auskunft.hooksFehler = grund(e); }),
  ]);
  return auskunft;
}

const ERSTER_START =
  'Start `codex` in this folder once and trust it, then type /hooks and approve the cachly hooks. ' +
  '`codex exec` never asks — until then it runs without cachly.';

/** Die doctor-Zeile. null, wenn das Projekt cachly nicht fuer Codex eingerichtet hat. */
export function checkCodexFreigabe(a: CodexAuskunft): DoctorCheck | null {
  const { eingerichtet } = a;
  if (!eingerichtet.mcp && !eingerichtet.hooks) return null;
  const name = 'Codex';

  if (a.mcpAn === null && a.hooks === null) {
    return {
      name,
      status: 'warn',
      detail: `could not ask Codex whether it runs cachly here (${a.mcpFehler ?? a.hooksFehler ?? 'no answer'})`,
      hint: ERSTER_START,
    };
  }

  // Ohne Ordner-Freigabe kennt Codex keinen Projekt-Hook und laedt die Projekt-config.toml nicht.
  const hooksFehlen = eingerichtet.hooks && a.hooks !== null && a.hooks.length === 0;
  const mcpFehlt = eingerichtet.mcp && a.mcpAn === false;
  if (hooksFehlen || (mcpFehlt && !eingerichtet.hooks)) {
    return {
      name,
      status: 'warn',
      detail: 'Codex does not trust this folder yet — the cachly MCP server and hooks stay off',
      hint: ERSTER_START,
    };
  }
  if (mcpFehlt) {
    return {
      name,
      status: 'warn',
      detail: 'Codex trusts this folder but does not load the cachly MCP server',
      hint: 'Run `codex mcp list` here; re-run `npx -y @cachly-dev/mcp-server@latest init --editor codex` if cachly is missing.',
    };
  }

  const teile: string[] = [];
  if (a.mcpAn) teile.push('MCP server on');
  else if (a.mcpFehler) teile.push(`MCP server unknown (${a.mcpFehler})`);

  if (eingerichtet.hooks) {
    if (a.hooks === null) {
      return {
        name,
        status: 'warn',
        detail: `${teile.length ? teile.join(', ') + '; ' : ''}could not read hook approval (${a.hooksFehler ?? 'no answer'})`,
        hint: 'In Codex, type /hooks and check that the cachly hooks are approved.',
      };
    }
    const offen = a.hooks.filter((h) => h.freigabe !== 'trusted' && h.freigabe !== 'managed');
    if (offen.length > 0) {
      const liste = offen.map((h) => `${h.ereignis} (${h.freigabe})`).join(', ');
      return {
        name,
        status: 'warn',
        detail: `${teile.length ? teile.join(', ') + '; ' : ''}Codex runs ${a.hooks.length - offen.length} of ${a.hooks.length} cachly hooks — not approved: ${liste}`,
        hint: 'In Codex, type /hooks and approve the cachly hooks. `codex exec` never asks — do this once in an interactive session.',
      };
    }
    teile.push(`${a.hooks.length}/${a.hooks.length} hooks approved`);
  }
  return { name, status: a.mcpFehler ? 'warn' : 'ok', detail: `trusted in this folder: ${teile.join(', ')}` };
}

// ── Die echten Fragen an Codex ───────────────────────────────────────────────

const WINDOWS = process.platform === 'win32';

/**
 * Wie Codex ohne Shell startet (Waechter werkzeugeingaben-ohne-shell). Ausserhalb
 * von Windows findet spawn `codex` im PATH. Unter Windows startet spawn keine
 * .cmd-Datei ohne Shell; darum wie die Windows-Suche: je PATH-Ordner zuerst
 * `codex.exe` (eigenstaendige Installation), dann das npm-Paket, das `codex.cmd`
 * startet (`<ordner>\node_modules\@openai\codex\bin\codex.js`, geprueft 05.12.2026
 * an npm 11 und Codex 0.163). null = nicht gefunden.
 */
export function findeCodex(
  pfad: string = process.env.PATH ?? process.env.Path ?? '',
  windows: boolean = WINDOWS,
  gibtEs: (p: string) => boolean = existsSync,
): { befehl: string; vorArgs: string[] } | null {
  if (!windows) return { befehl: 'codex', vorArgs: [] };
  for (const ordner of pfad.split(';').map((o) => o.trim().replace(/^"|"$/g, '')).filter(Boolean)) {
    const exe = resolve(ordner, 'codex.exe');
    if (gibtEs(exe)) return { befehl: exe, vorArgs: [] };
    const js = resolve(ordner, 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
    if (gibtEs(resolve(ordner, 'codex.cmd')) && gibtEs(js)) return { befehl: process.execPath, vorArgs: [js] };
  }
  return null;
}

/** Startet `codex <args>` im Ordner, ohne Shell. Wirft, wenn Codex nicht gefunden wird. */
function starteCodex(args: string[], cwd: string): ChildProcess {
  const codex = findeCodex();
  if (!codex) throw new Error('codex CLI not found');
  return spawn(codex.befehl, [...codex.vorArgs, ...args], { cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
}

/**
 * Ganzen Baum beenden: codex.js startet codex.exe als Kind, und unter Windows
 * traefe kill() nur den ersten Prozess (Waisen-Klasse vom 05.12.2026).
 */
function beende(p: ChildProcess): void {
  if (p.exitCode !== null || p.pid === undefined) return;
  if (WINDOWS) {
    try { execFileSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); } catch { /* schon weg */ }
  } else {
    p.kill();
  }
}

const NICHT_GEFUNDEN = /not recognized|not found|ENOENT|cannot find/i;

function mcpListe(cwd: string): Promise<unknown> {
  return new Promise((ok, fehler) => {
    const p = starteCodex(['mcp', 'list', '--json'], cwd);
    let aus = '';
    let err = '';
    const uhr = setTimeout(() => { beende(p); fehler(new Error(`codex mcp list took longer than ${ZEITGRENZE_MS / 1000} s`)); }, ZEITGRENZE_MS);
    p.stdout?.on('data', (d) => { aus += d; });
    p.stderr?.on('data', (d) => { err += d; });
    p.on('error', (e) => { clearTimeout(uhr); fehler(NICHT_GEFUNDEN.test(e.message) ? new Error('codex CLI not found') : e); });
    p.on('close', (code) => {
      clearTimeout(uhr);
      if (code !== 0) {
        fehler(new Error(NICHT_GEFUNDEN.test(err) ? 'codex CLI not found' : `codex mcp list exited ${code}`));
        return;
      }
      const anfang = aus.indexOf('[');
      try { ok(JSON.parse(anfang >= 0 ? aus.slice(anfang) : aus)); } catch { fehler(new Error('codex mcp list printed no JSON')); }
    });
  });
}

function hooksListe(cwd: string): Promise<unknown> {
  return new Promise((ok, fehler) => {
    const p = starteCodex(['app-server'], cwd);
    let puffer = '';
    let err = '';
    let fertig = false;
    const schluss = (f: () => void): void => {
      if (fertig) return;
      fertig = true;
      clearTimeout(uhr);
      beende(p);
      f();
    };
    const uhr = setTimeout(() => schluss(() => fehler(new Error(`codex app-server took longer than ${ZEITGRENZE_MS / 1000} s`))), ZEITGRENZE_MS);
    const senden = (o: unknown): void => { p.stdin?.write(JSON.stringify(o) + '\n'); };
    p.stdin?.on('error', () => { /* Codex schon beendet: close meldet es */ });
    p.stderr?.on('data', (d) => { err += d; });
    p.stdout?.on('data', (d) => {
      puffer += d;
      let i: number;
      while ((i = puffer.indexOf('\n')) >= 0) {
        const zeile = puffer.slice(0, i);
        puffer = puffer.slice(i + 1);
        let m: { id?: unknown; result?: unknown; error?: { message?: string } };
        try { m = JSON.parse(zeile); } catch { continue; }
        if (m.id === 1) {
          if (m.error) { schluss(() => fehler(new Error(`codex app-server: ${m.error?.message ?? 'initialize failed'}`))); return; }
          senden({ method: 'initialized' });
          senden({ id: 2, method: 'hooks/list', params: { cwds: [cwd] } });
        } else if (m.id === 2) {
          // Aeltere Codex-Versionen kennen hooks/list nicht: dann ein Fehler statt result.
          if (m.error) schluss(() => fehler(new Error(`this Codex version cannot list hooks (${m.error?.message ?? 'error'})`)));
          else schluss(() => ok(m.result));
          return;
        }
      }
    });
    p.on('error', (e) => schluss(() => fehler(NICHT_GEFUNDEN.test(e.message) ? new Error('codex CLI not found') : e)));
    p.on('close', (code) => schluss(() => fehler(new Error(NICHT_GEFUNDEN.test(err) ? 'codex CLI not found' : `codex app-server exited ${code}`))));
    senden({ id: 1, method: 'initialize', params: { clientInfo: { name: 'cachly-doctor', version: '1' } } });
  });
}

export const codexBefragen: CodexFragen = { mcpListe, hooksListe };
