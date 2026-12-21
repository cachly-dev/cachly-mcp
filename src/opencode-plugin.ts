/**
 * Auto-Memory fuer OpenCode: ein kleines Plugin im Benutzerordner
 * ($XDG_CONFIG_HOME/opencode oder ~/.config/opencode), nie im Projekt. So
 * bleibt `git status` sauber.
 *
 * Signaturen nach @opencode-ai/plugin@1.19.6 (dist/index.d.ts):
 *   "chat.message"(input {sessionID}, output {message, parts})
 *   "experimental.chat.system.transform"(input {sessionID?, model}, output {system: string[]})
 * OpenCode wartet auf jeden Hook. Darum wartet das Plugin hoechstens
 * PLUGIN_FRIST_MS. Der Helfer wird dann NICHT beendet: er hat seine eigene
 * Frist und legt den Bestand auf die Platte, der naechste Prompt trifft ihn.
 *
 * Das Plugin rechnet nichts selbst: es startet das Hook-Buendel, das auch
 * Claude Code nutzt (Kopie neben dem Plugin, `--opencode`). Suche, Rahmen und
 * Saeuberung sind damit dieselben. Es haengt an `output.system` an und
 * erfindet keine Nachrichtenteile: ein falscher Teil liesse die Nachricht
 * scheitern, ein Text mehr in `system` nicht.
 */
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { HOOK_BUENDEL, hookBuendelQuelle } from './ambient-hooks.js';
import { RAHMEN_ETIKETT, RAHMEN_HINWEIS, STEUERZEICHEN, UNSICHTBARE_ZEICHEN, GEFAEHRLICHE_ETIKETTEN } from './einblendung-rahmen.js';

export const PLUGIN_DATEI = 'cachly-memory.js';
export const HELFER_ORDNER = 'cachly-memory';
/** Erste Zeile jeder Datei, die wir schreiben. Nur solche Dateien aendern und loeschen wir. */
export const PLUGIN_MARKE = '// cachly-memory plugin for OpenCode';
const VERSION_ZEILE = /^\/\/ cachly-memory-plugin-version: (\d+(?:\.\d+)*)/m;
/** So lange darf eine Einblendung OpenCode hoechstens aufhalten. */
export const PLUGIN_FRIST_MS = 2_500;

export interface OpencodeOrte { heim: string; xdg?: string }

export function opencodeKonfigOrdner(o: OpencodeOrte): string {
  return resolve(o.xdg || join(o.heim, '.config'), 'opencode');
}

export function opencodePluginPfade(o: OpencodeOrte): { plugin: string; helfer: string } {
  const basis = opencodeKonfigOrdner(o);
  return { plugin: join(basis, 'plugins', PLUGIN_DATEI), helfer: join(basis, HELFER_ORDNER, HOOK_BUENDEL) };
}

const regex = (r: RegExp): string => `new RegExp(${JSON.stringify(r.source)}, ${JSON.stringify(r.flags)})`;

/** Der Text des Plugins. Nur node:-Importe, nur EIN Export (OpenCode ruft jeden Export auf). */
export function baueOpencodePlugin(o: { version: string; node: string; helfer: string; limitMs?: number }): string {
  const limit = o.limitMs ?? PLUGIN_FRIST_MS;
  return `${PLUGIN_MARKE}
// cachly-memory-plugin-version: ${o.version}
// Written by \`npx -y @cachly-dev/mcp-server\`. Removed by \`uninstall --global\`. Do not edit.
// Fail-open: offline, no key, timeout or error means OpenCode goes on without memory.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

const NODE = ${JSON.stringify(o.node)};
const HELPER = ${JSON.stringify(o.helfer)};
const LIMIT_MS = ${limit};
const BACKGROUND_MS = 30000;
const CONTROL = ${regex(STEUERZEICHEN)};
const INVISIBLE = ${regex(UNSICHTBARE_ZEICHEN)};
const TAGS = ${regex(GEFAEHRLICHE_ETIKETTEN)};
// A complete frame, possibly behind a headline of the helper.
const FRAMED = /(^|\\n)<cachly-(memory|company-rules)>\\n[\\s\\S]*\\n<\\/cachly-\\2>/;
const NOTICE = ${JSON.stringify(RAHMEN_HINWEIS)};

// The helper already frames and cleans its text. This is the second lock.
function frame(text) {
  const clean = String(text || '').replace(CONTROL, '').replace(INVISIBLE, '').trim();
  if (!clean) return '';
  if (FRAMED.test(clean)) return clean;
  const safe = clean.replace(TAGS, (tag) => tag.replace(/</g, '\\u2039').replace(/>/g, '\\u203a'));
  return '<${RAHMEN_ETIKETT}>\\n' + NOTICE + '\\n\\n' + safe + '\\n</${RAHMEN_ETIKETT}>';
}

function ask(payload, cwd) {
  return new Promise((done) => {
    let child;
    let timer;
    let out = '';
    let finished = false;
    const end = (value) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      done(value);
    };
    try {
      if (!existsSync(HELPER)) return end('');
      child = spawn(existsSync(NODE) ? NODE : 'node', [HELPER, payload.hook_event_name, '--opencode'], {
        cwd,
        env: { ...process.env, CLAUDE_PROJECT_DIR: cwd },
        stdio: ['pipe', 'pipe', 'ignore'],
        windowsHide: true,
      });
      timer = setTimeout(() => {
        // Stop waiting, but let it finish: it has its own deadline and fills
        // the lesson cache, so the next prompt is fast.
        try {
          child.unref();
          child.stdout.unref && child.stdout.unref();
          setTimeout(() => { try { child.kill(); } catch {} }, BACKGROUND_MS).unref();
        } catch {}
        end('');
      }, LIMIT_MS);
      child.on('error', () => end(''));
      child.stdin.on('error', () => {});
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => { out += chunk; });
      child.on('close', () => {
        try { end(frame(JSON.parse(out).hookSpecificOutput.additionalContext)); } catch { end(''); }
      });
      child.stdin.end(JSON.stringify(payload));
    } catch {
      end('');
    }
  });
}

export const CachlyMemory = async (ctx) => {
  const cwd = (ctx && ctx.directory) || process.cwd();
  const sessions = new Map();
  return {
    'chat.message': async (input, output) => {
      try {
        const id = input && input.sessionID;
        if (!id) return;
        let s = sessions.get(id);
        if (!s) {
          s = { briefing: '', tries: 0, notes: [] };
          sessions.set(id, s);
          if (sessions.size > 50) sessions.delete(sessions.keys().next().value);
        }
        const prompt = ((output && output.parts) || [])
          .filter((p) => p && p.type === 'text' && !p.synthetic && !p.ignored)
          .map((p) => p.text)
          .join('\\n')
          .trim();
        const base = { session_id: id, cwd };
        const wantBriefing = !s.briefing && s.tries < 2;
        if (wantBriefing) s.tries += 1;
        const [briefing, note] = await Promise.all([
          wantBriefing ? ask({ ...base, hook_event_name: 'SessionStart' }, cwd) : '',
          prompt ? ask({ ...base, hook_event_name: 'UserPromptSubmit', prompt }, cwd) : '',
        ]);
        if (briefing) s.briefing = briefing;
        // Earlier notes stay: the system prompt is rebuilt on every step.
        if (note && !s.notes.includes(note)) s.notes = [...s.notes, note].slice(-3);
      } catch {}
    },
    'experimental.chat.system.transform': async (input, output) => {
      try {
        const s = sessions.get(input && input.sessionID);
        if (!s || !output || !Array.isArray(output.system)) return;
        for (const text of [s.briefing, ...s.notes]) {
          if (text && !output.system.includes(text)) output.system.push(text);
        }
      } catch {}
    },
  };
};
`;
}

const liesText = (pfad: string): string | null => {
  try { return existsSync(pfad) ? readFileSync(pfad, 'utf8') : null; } catch { return null; }
};

export const istUnserPlugin = (text: string): boolean => text.startsWith(PLUGIN_MARKE);

/** > 0: a ist neuer als b. */
function vergleiche(a: string, b: string): number {
  const [x, y] = [a, b].map((v) => v.split('-')[0].split('.').map(Number));
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d;
  }
  return 0;
}

export interface PluginErgebnis {
  pfad: string;
  status: 'written' | 'updated' | 'unchanged' | 'kept' | 'skipped';
  grund?: string;
}

/** Schreibt Plugin und Helfer. Idempotent; eine neuere Fassung und fremde Dateien bleiben. */
export async function installOpencodePlugin(o: OpencodeOrte & {
  version: string;
  /** Das Node, das gerade installiert; OpenCode selbst laeuft auf Bun. */
  node?: string;
  /** Nur Tests. */
  quelle?: string;
  limitMs?: number;
}): Promise<PluginErgebnis> {
  const { plugin, helfer } = opencodePluginPfade(o);
  const alt = liesText(plugin);
  if (alt !== null && !istUnserPlugin(alt)) {
    return { pfad: plugin, status: 'skipped', grund: 'a file of this name exists that cachly did not write' };
  }
  const altVersion = alt ? VERSION_ZEILE.exec(alt)?.[1] : undefined;
  if (altVersion && vergleiche(altVersion, o.version) > 0 && existsSync(helfer)) {
    return { pfad: plugin, status: 'kept', grund: `a newer version (${altVersion}) is installed` };
  }
  const quelle = o.quelle ?? hookBuendelQuelle();
  if (!quelle) return { pfad: plugin, status: 'skipped', grund: 'the hook bundle is missing from this package' };
  const buendel = readFileSync(quelle, 'utf8');
  const neu = baueOpencodePlugin({ version: o.version, node: o.node ?? process.execPath, helfer, limitMs: o.limitMs });
  if (alt === neu && liesText(helfer) === buendel) return { pfad: plugin, status: 'unchanged' };
  // Erst der Helfer, dann das Plugin, das ihn ruft.
  await mkdir(dirname(helfer), { recursive: true });
  await writeFile(helfer, buendel, 'utf8');
  await mkdir(dirname(plugin), { recursive: true });
  await writeFile(plugin, neu, 'utf8');
  return { pfad: plugin, status: alt === null ? 'written' : 'updated' };
}

/** Fuer `doctor`. null = kein OpenCode und kein Plugin. */
export function befundOpencodePlugin(
  o: OpencodeOrte,
  version: string,
  opencodeGenutzt: boolean,
): { status: 'ok' | 'warn' | 'fail'; detail: string; hint?: string } | null {
  const { plugin, helfer } = opencodePluginPfade(o);
  const text = liesText(plugin);
  const hint = 'Run `npx -y @cachly-dev/mcp-server@latest init --editor opencode` in a project.';
  if (text === null || !istUnserPlugin(text)) {
    return opencodeGenutzt
      ? { status: 'warn', detail: 'not installed, OpenCode gets memory only when the model calls the MCP tools', hint }
      : null;
  }
  if (!existsSync(helfer)) return { status: 'fail', detail: `${plugin}: its helper file is missing`, hint };
  const da = VERSION_ZEILE.exec(text)?.[1] ?? '0';
  if (vergleiche(version, da) > 0) return { status: 'warn', detail: `${plugin} is version ${da}, current is ${version}`, hint };
  return { status: 'ok', detail: `${plugin} (version ${da})` };
}
