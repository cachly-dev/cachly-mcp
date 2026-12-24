import { afterEach, describe, expect, it, vi } from 'vitest';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { installAmbientHooks, installCursorHooks } from '../ambient-hooks.js';
import { installCodexMcp, installGeminiMcp } from '../editor-mcp-eintrag.js';
import { installOpencodeMcp } from '../opencode.js';

/*
 * Derselbe Fehler wie bei Hermes (Livetest 14.12.2026), nur fuer die anderen
 * Editoren: ein Schreibfehler darf die vorhandene Datei nicht leeren. Die
 * Platte ist hier "voll": jedes Schreiben leert die Datei und wirft dann.
 */

const platte = vi.hoisted(() => ({ voll: null as null | ((pfad: string) => boolean) }));
const ENOSPC = () => Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });

vi.mock('node:fs', async (original) => {
  const echt = await original<typeof import('node:fs')>();
  const writeFileSync: typeof echt.writeFileSync = (pfad, daten, optionen) => {
    if (platte.voll?.(String(pfad))) {
      echt.writeFileSync(pfad, '', optionen);
      throw ENOSPC();
    }
    echt.writeFileSync(pfad, daten, optionen);
  };
  return { ...echt, default: { ...echt, writeFileSync }, writeFileSync };
});

vi.mock('node:fs/promises', async (original) => {
  const echt = await original<typeof import('node:fs/promises')>();
  const writeFile: typeof echt.writeFile = async (pfad, daten, optionen) => {
    if (platte.voll?.(String(pfad))) {
      await echt.writeFile(pfad, '', optionen);
      throw ENOSPC();
    }
    await echt.writeFile(pfad, daten, optionen);
  };
  return { ...echt, default: { ...echt, writeFile }, writeFile };
});

const ordner: string[] = [];
afterEach(() => {
  platte.voll = null;
  for (const o of ordner.splice(0)) rmSync(o, { recursive: true, force: true });
});

function projektMit(datei: string, inhalt: string): { projekt: string; pfad: string } {
  const projekt = mkdtempSync(join(tmpdir(), 'cachly-editor-voll-'));
  ordner.push(projekt);
  const pfad = join(projekt, datei);
  mkdirSync(dirname(pfad), { recursive: true });
  writeFileSync(pfad, inhalt);
  return { projekt, pfad };
}

const ENV = { CACHLY_BRAIN_INSTANCE_ID: '44444444-5555-6666-7777-888888888888' };

describe('Editor-Konfigurationen bei vollem Datentraeger', () => {
  it.each([
    ['Codex', '.codex/config.toml', 'model = "x"\n', installCodexMcp],
    ['Gemini', '.gemini/settings.json', '{\n  "theme": "dunkel"\n}\n', installGeminiMcp],
    ['OpenCode', 'opencode.json', '{\n  "theme": "dunkel"\n}\n', installOpencodeMcp],
  ] as const)('%s: die vorhandene Datei bleibt ganz, keine Reste', async (_n, datei, inhalt, schreibe) => {
    const { projekt, pfad } = projektMit(datei, inhalt);
    platte.voll = (p) => p.startsWith(pfad);
    await expect(schreibe(projekt, ENV)).rejects.toThrow('ENOSPC');
    platte.voll = null;
    expect(readFileSync(pfad, 'utf8')).toBe(inhalt);
    expect(readdirSync(dirname(pfad)).filter((n) => n.includes('cachly-tmp'))).toEqual([]);
  });
});

describe('Hook-Einstellungen bei vollem Datentraeger', () => {
  it.each([
    ['Claude Code', '.claude/settings.json', '{"permissions":{"allow":["Bash(ls)"]}}\n', installAmbientHooks],
    ['Cursor', '.cursor/hooks.json', '{"version":1,"hooks":{"stop":[{"command":"meins"}]}}\n', installCursorHooks],
  ] as const)('%s: die vorhandene Datei bleibt ganz', async (_n, datei, inhalt, schreibe) => {
    const { projekt, pfad } = projektMit(datei, inhalt);
    platte.voll = (p) => p.startsWith(pfad);
    await expect(schreibe(projekt, ENV.CACHLY_BRAIN_INSTANCE_ID)).rejects.toThrow('ENOSPC');
    platte.voll = null;
    expect(readFileSync(pfad, 'utf8')).toBe(inhalt);
  });
});

describe('init bei vollem Datentraeger (echter Prozess)', () => {
  const einstieg = join(dirname(fileURLToPath(import.meta.url)), '..', 'index.ts');
  const tsxCli = createRequire(import.meta.url).resolve('tsx/cli');

  it('.cursor/mcp.json bleibt ganz', async () => {
    const inhalt = '{\n  "mcpServers": {\n    "fs": { "command": "x" }\n  }\n}\n';
    const { projekt, pfad } = projektMit('.cursor/mcp.json', inhalt);
    const heim = join(projekt, 'heim');
    mkdirSync(heim);
    const stoerer = join(projekt, 'voll.mjs');
    writeFileSync(stoerer, [
      "import fs from 'node:fs';",
      "import { syncBuiltinESMExports } from 'node:module';",
      'const voll = (p) => /[\\\\/]\\.cursor[\\\\/]mcp\\.json/.test(String(p));',
      "const fehler = () => Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });",
      'const sync = fs.writeFileSync;',
      'const asynchron = fs.promises.writeFile;',
      "fs.writeFileSync = (p, d, o) => { if (voll(p)) { sync(p, '', o); throw fehler(); } return sync(p, d, o); };",
      "fs.promises.writeFile = async (p, d, o) => { if (voll(p)) { await asynchron(p, '', o); throw fehler(); } return asynchron(p, d, o); };",
      'syncBuiltinESMExports();',
      '',
    ].join('\n'));

    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (v === undefined || /^path$/i.test(k) || /^CACHLY_/.test(k)) continue;
      env[k] = v;
    }
    Object.assign(env, {
      PATH: '', HOME: heim, USERPROFILE: heim, APPDATA: heim, LOCALAPPDATA: heim, HERMES_HOME: '',
      NODE_OPTIONS: `--import=${pathToFileURL(stoerer).href}`,
      CACHLY_API_URL: 'http://127.0.0.1:9', CACHLY_AUTO_INDEX: 'false', CACHLY_NO_TELEMETRY: '1',
    });
    const kind = spawn(process.execPath, [
      tsxCli, einstieg, 'init', '--editor', 'cursor',
      '--instance-id', ENV.CACHLY_BRAIN_INSTANCE_ID, '--api-key', 'cky_live_plattevoll0000000000000000000',
    ], { env, cwd: projekt, stdio: ['ignore', 'pipe', 'pipe'] });
    let ausgabe = '';
    kind.stdout.on('data', (d) => { ausgabe += d; });
    kind.stderr.on('data', (d) => { ausgabe += d; });
    const code = await new Promise<number | null>((r) => kind.on('close', r));

    expect(readFileSync(pfad, 'utf8'), ausgabe).toBe(inhalt);
    expect(code, ausgabe).not.toBe(0);
    expect(ausgabe).toContain('ENOSPC');
  }, 60_000);
});
