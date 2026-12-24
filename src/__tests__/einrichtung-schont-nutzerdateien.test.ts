import { afterEach, describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { mergeMcpConfig } from '../index.js';
import {
  antigravityBefehl, buildAmbientHookVorlage, buildAmbientSettingsHooks, buildCursorHook, buildGrokHook, buildSessionStartHook,
  installAmbientHooks, mergeAmbientSettings,
} from '../ambient-hooks.js';
import { installAntigravityMcp, setzeCodexMcpEintrag } from '../editor-mcp-eintrag.js';
import { credentialsPath, readSavedApiKey, saveApiKey } from '../credentials.js';
import { anmeldungPfad } from '../laufende-anmeldung.js';
import { pruefeGespeichertenSchluessel } from '../setup-zugang.js';
import { ersterFreierWert, flagsOhneWert, instanzAusArgumenten, leseFlag } from '../cli-argumente.js';

/*
 * Power-Developer-Lauf 24.12.2026: Einrichten darf nichts wegnehmen, nichts
 * verdoppeln und den Schluessel nie an einen falschen Ort bringen.
 */

const IID = '11111111-2222-3333-4444-555555555555';
const KEY = 'cky_live_abcdefabcdefabcdefabcdef';
const ordner: string[] = [];
const neuerOrdner = (): string => { const o = mkdtempSync(join(tmpdir(), 'cachly schont Müller ')); ordner.push(o); return o; };
afterEach(() => { vi.unstubAllEnvs(); for (const o of ordner.splice(0)) rmSync(o, { recursive: true, force: true }); });

function datei(rel: string, inhalt: string): string {
  const p = join(neuerOrdner(), rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, inhalt);
  return p;
}
const platte = { existsSync, readFile: async (p: string) => readFileSync(p, 'utf8') };

describe('mergeMcpConfig: vorhandene Server bleiben', () => {
  const andere = { servers: { github: { command: 'gh' } } };

  it('Byte-Order-Marke (Windows-Editoren) ist kein kaputtes JSON', async () => {
    const p = datei('.vscode/mcp.json', '\ufeff' + JSON.stringify(andere));
    const out = JSON.parse(await mergeMcpConfig(p, KEY, IID, 'copilot', platte, { home: neuerOrdner() }));
    expect(Object.keys(out.servers)).toEqual(['github', 'cachly']);
    expect(existsSync(p)).toBe(true);
  });

  it('Kommentare und Komma am Ende (JSONC): andere Server bleiben, das Original liegt daneben', async () => {
    const roh = '// meine Server\n{\n  "servers": { "github": { "command": "gh", "args": ["https://x.example/a,]"] }, }, /* ende */\n}\n';
    const p = datei('.vscode/mcp.json', roh);
    const out = JSON.parse(await mergeMcpConfig(p, KEY, IID, 'copilot', platte, { home: neuerOrdner() }));
    expect(out.servers.github).toEqual({ command: 'gh', args: ['https://x.example/a,]'] });
    expect(out.servers.cachly).toBeTruthy();
    expect(readFileSync(p + '.bak', 'utf8')).toBe(roh);
  });

  it('eine zweite Sicherung ueberschreibt die erste nicht', async () => {
    const p = datei('.mcp.json', '{ kaputt');
    writeFileSync(p + '.bak', 'erste Sicherung');
    await mergeMcpConfig(p, KEY, IID, 'claude', platte, { home: neuerOrdner() });
    expect(readFileSync(p + '.bak', 'utf8')).toBe('erste Sicherung');
    const texte = readdirSync(dirname(p)).map((n) => readFileSync(join(dirname(p), n), 'utf8'));
    expect(texte).toContain('{ kaputt');
  });

  it.each([
    ['null', 'copilot', 'servers'], ['[]', 'copilot', 'servers'], ['{"servers":[]}', 'copilot', 'servers'],
    ['[]', 'claude', 'mcpServers'], ['{"mcpServers":[]}', 'cursor', 'mcpServers'], ['{"mcpServers":"x"}', 'cursor', 'mcpServers'],
    ['{"context_servers":[]}', 'zed', 'context_servers'],
  ])('%s fuer %s: der Eintrag kommt wirklich in die Datei', async (inhalt, editor, feld) => {
    const p = datei('x.json', inhalt);
    const out = JSON.parse(await mergeMcpConfig(p, KEY, IID, editor, platte, { home: neuerOrdner() }));
    expect(out[feld].cachly).toBeTruthy();
  });

  it('eigene Felder am cachly-Eintrag bleiben (alwaysAllow, disabled, timeout)', async () => {
    const eigene = { alwaysAllow: ['smart_recall'], disabled: false, timeout: 90 };
    const alt = { command: 'npx', args: ['-y', '@cachly-dev/mcp-server@latest'], env: {}, ...eigene };
    const a = datei('a.json', JSON.stringify({ mcpServers: { cachly: alt } }));
    expect(JSON.parse(await mergeMcpConfig(a, KEY, IID, 'cline-global', platte)).mcpServers.cachly).toMatchObject(eigene);
    const b = datei('b.json', JSON.stringify({ servers: { cachly: { type: 'stdio', ...alt } } }));
    expect(JSON.parse(await mergeMcpConfig(b, KEY, IID, 'copilot', platte)).servers.cachly).toMatchObject(eigene);
    const c = datei('.agents/mcp_config.json', JSON.stringify({ mcpServers: { cachly: alt } }));
    await installAntigravityMcp(dirname(dirname(c)), { CACHLY_BRAIN_INSTANCE_ID: IID }, 'linux');
    expect(JSON.parse(readFileSync(c, 'utf8')).mcpServers.cachly).toMatchObject(eigene);
  });
});

describe('ein alter Remote-Eintrag wird ersetzt, nicht vermischt', () => {
  const remote = { type: 'http', url: 'https://mcp.cachly.dev/mcp', headers: { Authorization: `Bearer ${KEY}` }, disabled: true };
  it.each([['claude', 'mcpServers'], ['copilot', 'servers']])('%s', async (editor, feld) => {
    const p = datei('x.json', JSON.stringify({ [feld]: { cachly: remote } }));
    const text = await mergeMcpConfig(p, KEY, IID, editor, platte, { home: neuerOrdner() });
    const e = JSON.parse(text)[feld].cachly;
    expect(e.command).toBe('npx');
    expect(e.disabled).toBe(true);
    for (const weg of ['url', 'headers']) expect(e).not.toHaveProperty(weg);
    expect(e.type ?? 'stdio').toBe('stdio');
    expect(text).not.toContain(KEY);
  });
});

describe('Claude-Hooks: nie doppelt', () => {
  const p = (n: string) => '${CLAUDE_PROJECT_DIR}/.claude/hooks/cachly-ambient-' + n + '.mjs';
  const pfade = { sessionStart: p('session-start'), userPromptSubmit: p('prompt-submit'), preToolUse: p('pre-tool'), stop: p('stop') };

  it('ein eigener Hook in unserer Gruppe bleibt, unserer laeuft genau einmal', () => {
    const hooks = buildAmbientSettingsHooks(pfade);
    hooks.Stop![0]!.hooks.push({ type: 'command', command: 'say fertig' });
    const { settings } = mergeAmbientSettings({ hooks }, pfade);
    const befehle = settings.hooks!.Stop!.flatMap((g) => g.hooks ?? []).map((h) => h.command);
    expect(befehle.filter((b) => b!.includes('cachly-ambient-stop'))).toHaveLength(1);
    expect(befehle).toContain('say fertig');
    expect(mergeAmbientSettings(settings, pfade).changed).toBe(false);
  });

  it('eine null-Gruppe wirft nicht', () => {
    expect(() => mergeAmbientSettings({ hooks: { Stop: [null as never] } }, pfade)).not.toThrow();
  });

  it('hooks.Stop, das keine Liste ist: Datei bleibt, wie sie ist', async () => {
    const roh = '{"hooks":{"Stop":{"command":"meins"}}}';
    const f = datei('.claude/settings.json', roh);
    const r = await installAmbientHooks(dirname(dirname(f)), IID);
    expect(r.settings).toBe('skipped');
    expect(readFileSync(f, 'utf8')).toBe(roh);
  });
});

describe('Codex/Grok config.toml', () => {
  it('Tabellen mit Komma oder Klammer im Namen bleiben', () => {
    const fremd = '[projects."/home/u/Meier, Partner"]\ntrust_level = "trusted"\n\n[projects."/srv/a[1]"]\ntrust_level = "trusted"\n';
    const r = setzeCodexMcpEintrag('[mcp_servers.cachly]\ncommand = "npx"\nargs = ["-y", "@cachly-dev/mcp-server@latest"]\n\n' + fremd, { CACHLY_BRAIN_INSTANCE_ID: IID });
    expect('text' in r && r.text).toContain(fremd.trim());
  });
  it('mehrzeilige args im cachly-Block gelten weiter nicht als Tabelle', () => {
    const r = setzeCodexMcpEintrag('[mcp_servers.cachly]\ncommand = "npx"\nargs = [\n  "-y",\n  "@cachly-dev/mcp-server@latest"\n]\n', { CACHLY_BRAIN_INSTANCE_ID: IID });
    expect('text' in r && r.text.match(/@cachly-dev/g)).toHaveLength(1);
  });
});

describe('Antigravity: Pfade mit Shell-Zeichen', () => {
  it.each(['/home/u/R&D/x.mjs', 'C:\\Dev\\a(b)\\x.mjs', '/home/u/a;b/x.mjs', "/home/u/O'Neil/x.mjs"])('%s steht in Anfuehrungszeichen', (pfad) => {
    expect(antigravityBefehl(pfad, 'SessionStart')).toBe(`node "${pfad.replace(/\\/g, '/')}" SessionStart`);
  });
  it('einfache Pfade und Umlaute bleiben ohne', () => {
    expect(antigravityBefehl('/home/müller/x.mjs', 'SessionStart')).toBe('node /home/müller/x.mjs SessionStart');
  });
});

describe('Schluessel nie ins Projekt', () => {
  it('ohne HOME (cron, systemd, Container) gilt der Heimordner des Kontos, nicht der Projektordner', () => {
    for (const wert of [undefined, '']) {
      for (const k of ['HOME', 'USERPROFILE', 'APPDATA']) vi.stubEnv(k, wert);
      const heim = userInfo().homedir;
      for (const pfad of [credentialsPath(), anmeldungPfad()]) {
        expect(pfad.startsWith(resolve('.cachly'))).toBe(false);
        expect(dirname(dirname(pfad))).toBe(resolve(heim));
      }
    }
  });

  it.skipIf(process.platform === 'win32')('die Datei ist nur fuer den Besitzer lesbar', () => {
    const home = neuerOrdner();
    saveApiKey(KEY, { home });
    expect(statSync(credentialsPath({ home })).mode & 0o777).toBe(0o600);
    expect(readSavedApiKey({ home })).toBe(KEY);
  });
});

describe('Hook kennt die eigene API-Adresse (--api-url)', () => {
  it('steht im Skript, sonst gingen Prompt und Schluessel an api.cachly.dev', () => {
    vi.stubEnv('CACHLY_API_URL', 'https://cachly.firma.example');
    for (const s of [buildSessionStartHook({ instanceId: IID }), buildCursorHook({ instanceId: IID }), buildGrokHook({ instanceId: IID })]) {
      expect(s).toContain("process.env.CACHLY_API_URL ||= 'https://cachly.firma.example';");
    }
    expect(buildAmbientHookVorlage()).not.toContain('CACHLY_API_URL');
  });
  it.each(['https://api.cachly.dev', 'https://api.cachly.dev/', '', "javascript:alert('x')"])('%s: keine Zeile', (url) => {
    vi.stubEnv('CACHLY_API_URL', url);
    expect(buildSessionStartHook({ instanceId: IID })).not.toContain('CACHLY_API_URL');
  });
});

describe('Schalter', () => {
  it('--name=wert gilt wie --name wert', () => {
    expect(leseFlag(['--api-url=https://a.example/?x=1'], 'api-url')).toBe('https://a.example/?x=1');
    expect(flagsOhneWert(['--api-key=', '--editor=cursor'], ['api-key', 'editor'])).toEqual(['api-key']);
    expect(instanzAusArgumenten([`--instance-id=${IID}`])).toBe(IID);
  });
  it('der Wert eines Schalters ist nicht der Ordner', () => {
    const mitWert = ['dir', 'instance-id', 'max-files'];
    expect(ersterFreierWert(['--instance-id', IID], mitWert)).toBeUndefined();
    expect(ersterFreierWert(['--max-files', '100', './app'], mitWert)).toBe('./app');
    expect(ersterFreierWert(['--json', './app'], mitWert)).toBe('./app');
  });
  it('ein gespeicherter Schluessel gilt auch fuer die Kurzform der Brain-ID', async () => {
    const f = (async () => new Response(JSON.stringify({ data: [{ id: IID.replace('11111111', 'abcdef12') }] }))) as typeof fetch;
    for (const w of ['abcdef12', IID.replace('11111111', 'ABCDEF12')]) {
      expect(await pruefeGespeichertenSchluessel('https://x.example', KEY, w, f)).toBe('gueltig');
    }
    expect(await pruefeGespeichertenSchluessel('https://x.example', KEY, '99999999', f)).toBe('anderes-konto');
  });
});

describe('CLI-Exitcodes (echter Prozess)', () => {
  const einstieg = join(dirname(fileURLToPath(import.meta.url)), '..', 'index.ts');
  const tsxCli = createRequire(import.meta.url).resolve('tsx/cli');
  const cli = (args: string[], cwd: string) => {
    const env = { ...process.env, HOME: cwd, USERPROFILE: cwd, APPDATA: cwd, CACHLY_API_URL: 'http://127.0.0.1:1' };
    return spawnSync(process.execPath, [tsxCli, einstieg, ...args], { cwd, env, encoding: 'utf8', timeout: 60_000 });
  };

  it('ein Absturz mitten in init endet nicht mit 0', () => {
    const o = neuerOrdner();
    writeFileSync(join(o, 'datei'), 'kein Ordner');
    const r = cli(['init', `--instance-id=${IID}`, `--api-key=${KEY}`, `--project-dir=${join(o, 'datei', 'projekt')}`], o);
    expect(r.stderr).toContain('ENOTDIR');
    expect(r.status).toBe(1);
  }, 60_000);

  it('uninstall --project-dir ohne Ordner raeumt nicht den aktuellen auf', () => {
    const o = neuerOrdner();
    const inhalt = JSON.stringify({ mcpServers: { cachly: { command: 'npx' } } });
    writeFileSync(join(o, '.mcp.json'), inhalt);
    const r = cli(['uninstall', '--project-dir', '--yes'], o);
    expect(r.status).toBe(1);
    expect(readFileSync(join(o, '.mcp.json'), 'utf8')).toBe(inhalt);
  }, 60_000);

  it('export --out ohne Ordner bricht ab, statt ins aktuelle Verzeichnis zu schreiben', () => {
    const r = cli(['export', '--out'], neuerOrdner());
    expect(r.stderr).toContain('Missing value for --out');
    expect(r.status).toBe(1);
  }, 60_000);
});
