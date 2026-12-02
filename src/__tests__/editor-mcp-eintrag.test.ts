import { describe, it, expect, afterEach } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  codexMcpBlock, grokMcpBlock, installAntigravityGlobalMcp, installAntigravityMcp, installCodexMcp, installGeminiMcp, installGrokMcp, ohneCodexMcpEintrag, setzeCodexMcpEintrag,
} from '../editor-mcp-eintrag.js';
import { ANWEISUNGS_DATEIEN, antigravityDa, grokDa, sollSchreiben } from '../projektdateien.js';

/**
 * MCP-Eintrag fuer Codex (.codex/config.toml) und Gemini CLI (.gemini/settings.json),
 * GROW-018. Fremder Inhalt bleibt Zeile fuer Zeile; ein zweiter Lauf aendert nichts.
 *
 * Gegenprobe: in ohneCodexMcpEintrag die Untertabellen-Erkennung `(?:\.[^\]]*)?` aus
 * CACHLY_KOPF nehmen -> der Fall mit [mcp_servers.cachly.env] wird rot.
 */

const ENV = { CACHLY_BRAIN_INSTANCE_ID: 'inst-1' };
let ordner: string[] = [];
afterEach(() => { for (const o of ordner) rmSync(o, { recursive: true, force: true }); ordner = []; });
const projekt = () => { const p = mkdtempSync(join(tmpdir(), 'cachly-editor-mcp-')); ordner.push(p); return p; };

describe('Codex: .codex/config.toml', () => {
  it('der Block: npx, Server-Argumente, 90 s Startzeit, env als Inline-Tabelle', () => {
    expect(codexMcpBlock(ENV)).toBe(
      '[mcp_servers.cachly]\ncommand = "npx"\nargs = ["-y", "@cachly-dev/mcp-server@latest"]\nstartup_timeout_sec = 90\nenv = { CACHLY_BRAIN_INSTANCE_ID = "inst-1" }',
    );
  });

  // 02.12.2026: Codex wartet ohne Angabe 10 s; ein kalter npx-Start brauchte ~13 s.
  // `codex mcp get cachly --json` (codex-cli 0.163.0) zeigt den Wert als startup_timeout_sec: 90.0.
  it('ein Eintrag ohne Startzeit (aelteres cachly) wird beim naechsten Lauf ergaenzt', () => {
    const alt = '[mcp_servers.cachly]\ncommand = "npx"\nargs = ["-y", "@cachly-dev/mcp-server@latest"]\nenv = { CACHLY_BRAIN_INSTANCE_ID = "inst-1" }\n';
    const r = setzeCodexMcpEintrag(alt, ENV);
    if ('grund' in r) throw new Error(r.grund);
    expect(r.changed).toBe(true);
    expect(r.text).toContain('startup_timeout_sec = 90');
    expect(r.text.split('[mcp_servers.cachly]').length - 1).toBe(1);
  });

  it('fremder Inhalt bleibt, der Block kommt ans Ende; zweiter Lauf: unveraendert', () => {
    const fremd = 'model = "o3"\n\n[mcp_servers.fremd]\ncommand = "node"\n';
    const r1 = setzeCodexMcpEintrag(fremd, ENV);
    if ('grund' in r1) throw new Error(r1.grund);
    expect(r1.text.startsWith(fremd)).toBe(true);
    const r2 = setzeCodexMcpEintrag(r1.text, ENV);
    expect(r2).toEqual({ text: r1.text, changed: false });
  });

  it('ein Eintrag von `codex mcp add` (mit Untertabelle env) wird ersetzt, der Tisch danach bleibt', () => {
    const vorher = '[mcp_servers.cachly]\ncommand = "npx"\nargs = ["@cachly-dev/mcp-server"]\n\n[mcp_servers.cachly.env]\nCACHLY_JWT = "cky_live_alt"\n\n[projects.\'C:\\Users\\x\\proj\']\ntrust_level = "trusted"\n';
    const r = setzeCodexMcpEintrag(vorher, ENV);
    if ('grund' in r) throw new Error(r.grund);
    expect(r.text).not.toContain('cky_live_alt');
    expect(r.text).toContain("[projects.'C:\\Users\\x\\proj']\ntrust_level = \"trusted\"");
    expect(r.text.split('[mcp_servers.cachly]').length - 1).toBe(1);
  });

  it('Array ueber mehrere Zeilen in einer fremden Tabelle ist kein Tabellenkopf', () => {
    const vorher = '[mcp_servers.cachly]\ncommand = "x"\n\n[tools]\nliste = [\n  "a",\n  "b"]\n';
    expect(ohneCodexMcpEintrag(vorher).rest).toBe('[tools]\nliste = [\n  "a",\n  "b"]\n');
  });

  it('cachly als Inline-Tabelle: Datei bleibt, Grund wird genannt', () => {
    const r = setzeCodexMcpEintrag('[mcp_servers]\ncachly = { command = "npx" }\n', ENV);
    expect(r).toHaveProperty('grund');
  });

  it('installCodexMcp: neu, dann unveraendert; BOM ist kein Fehler', async () => {
    const p = projekt();
    expect((await installCodexMcp(p, ENV)).status).toBe('written');
    expect((await installCodexMcp(p, ENV)).status).toBe('unchanged');
    const q = projekt();
    mkdirSync(join(q, '.codex'));
    writeFileSync(join(q, '.codex', 'config.toml'), '\ufeffmodel = "o3"\n');
    expect((await installCodexMcp(q, ENV)).status).toBe('updated');
    expect(readFileSync(join(q, '.codex', 'config.toml'), 'utf8')).toMatch(/^model = "o3"\n\n\[mcp_servers\.cachly\]/);
  });
});

describe('Gemini CLI: .gemini/settings.json', () => {
  it('neben Hooks und fremden Servern; zweiter Lauf: unveraendert', async () => {
    const p = projekt();
    mkdirSync(join(p, '.gemini'));
    const fremd = { theme: 'dark', hooks: { SessionStart: [] }, mcpServers: { fremd: { command: 'node' } } };
    writeFileSync(join(p, '.gemini', 'settings.json'), JSON.stringify(fremd));
    expect((await installGeminiMcp(p, ENV)).status).toBe('updated');
    const d = JSON.parse(readFileSync(join(p, '.gemini', 'settings.json'), 'utf8'));
    expect(d.theme).toBe('dark');
    expect(d.hooks).toEqual({ SessionStart: [] });
    expect(d.mcpServers.fremd).toEqual({ command: 'node' });
    expect(d.mcpServers.cachly).toEqual({ command: 'npx', args: ['-y', '@cachly-dev/mcp-server@latest'], env: ENV });
    expect((await installGeminiMcp(p, ENV)).status).toBe('unchanged');
  });

  it('Kommentare: Datei bleibt byte-gleich, Grund nennt sie', async () => {
    const p = projekt();
    mkdirSync(join(p, '.gemini'));
    const mitKommentar = '{\n  // mein Thema\n  "theme": "dark"\n}\n';
    writeFileSync(join(p, '.gemini', 'settings.json'), mitKommentar);
    const r = await installGeminiMcp(p, ENV);
    expect(r).toMatchObject({ status: 'skipped' });
    expect(r.grund).toContain('comments');
    expect(readFileSync(join(p, '.gemini', 'settings.json'), 'utf8')).toBe(mitKommentar);
  });

  it('ohne Datei: neu geschrieben, kein Schluessel darin', async () => {
    const p = projekt();
    expect((await installGeminiMcp(p, ENV)).status).toBe('written');
    expect(readFileSync(join(p, '.gemini', 'settings.json'), 'utf8')).not.toContain('CACHLY_JWT');
  });
});

describe('Antigravity: .agents/mcp_config.json', () => {
  it('Windows: cmd /c npx; kein Schluessel in der Datei', async () => {
    const p = projekt();
    expect((await installAntigravityMcp(p, ENV, 'win32')).status).toBe('written');
    const roh = readFileSync(join(p, '.agents', 'mcp_config.json'), 'utf8');
    expect(roh).not.toContain('CACHLY_JWT');
    expect(JSON.parse(roh)).toEqual({
      mcpServers: { cachly: { command: 'cmd', args: ['/c', 'npx', '-y', '@cachly-dev/mcp-server@latest'], env: ENV } },
    });
  });

  it('macOS/Linux: npx direkt; fremde Server bleiben; zweiter Lauf: unveraendert', async () => {
    const p = projekt();
    mkdirSync(join(p, '.agents'));
    writeFileSync(join(p, '.agents', 'mcp_config.json'), JSON.stringify({ mcpServers: { fremd: { serverUrl: 'https://x' } } }));
    expect((await installAntigravityMcp(p, ENV, 'linux')).status).toBe('updated');
    const d = JSON.parse(readFileSync(join(p, '.agents', 'mcp_config.json'), 'utf8'));
    expect(d.mcpServers.fremd).toEqual({ serverUrl: 'https://x' });
    expect(d.mcpServers.cachly).toEqual({ command: 'npx', args: ['-y', '@cachly-dev/mcp-server@latest'], env: ENV });
    expect((await installAntigravityMcp(p, ENV, 'linux')).status).toBe('unchanged');
  });

  it('Kommentare: Datei bleibt byte-gleich', async () => {
    const p = projekt();
    mkdirSync(join(p, '.agents'));
    const text = '{\n  // eigene Notiz\n  "mcpServers": {}\n}\n';
    writeFileSync(join(p, '.agents', 'mcp_config.json'), text);
    expect((await installAntigravityMcp(p, ENV, 'linux')).status).toBe('skipped');
    expect(readFileSync(join(p, '.agents', 'mcp_config.json'), 'utf8')).toBe(text);
  });
});

describe('Antigravity: globale Datei ~/.gemini/config/mcp_config.json', () => {
  const datei = (h: string) => join(h, '.gemini', 'config', 'mcp_config.json');
  const lies = (h: string) => JSON.parse(readFileSync(datei(h), 'utf8'));

  it('legt Ordner und Datei an; kein Schluessel, nur die Instanz; Windows: cmd /c npx', async () => {
    const h = projekt();
    const r = await installAntigravityGlobalMcp(h, ENV, 'win32');
    expect(r).toEqual({ datei: '~/.gemini/config/mcp_config.json', status: 'written' });
    const roh = readFileSync(datei(h), 'utf8');
    expect(roh).not.toMatch(/CACHLY_JWT|CACHLY_API_KEY|cky_/);
    expect(JSON.parse(roh)).toEqual({
      mcpServers: { cachly: { command: 'cmd', args: ['/c', 'npx', '-y', '@cachly-dev/mcp-server@latest'], env: ENV } },
    });
  });

  it('andere Server und andere Felder bleiben; zweiter Lauf aendert nichts (Bytes gleich)', async () => {
    const h = projekt();
    mkdirSync(join(h, '.gemini', 'config'), { recursive: true });
    writeFileSync(datei(h), JSON.stringify({ theme: 'dunkel', mcpServers: { fremd: { url: 'https://x/mcp' } } }));
    expect((await installAntigravityGlobalMcp(h, ENV, 'linux')).status).toBe('updated');
    const d = lies(h);
    expect(d.theme).toBe('dunkel');
    expect(d.mcpServers.fremd).toEqual({ url: 'https://x/mcp' });
    expect(d.mcpServers.cachly).toEqual({ command: 'npx', args: ['-y', '@cachly-dev/mcp-server@latest'], env: ENV });
    const vorher = readFileSync(datei(h));
    expect((await installAntigravityGlobalMcp(h, ENV, 'linux')).status).toBe('unchanged');
    expect(readFileSync(datei(h)).equals(vorher)).toBe(true);
  });

  it('ein abweichender cachly-Eintrag von Hand bleibt stehen; mit ersetzen=true wird er ersetzt', async () => {
    const h = projekt();
    mkdirSync(join(h, '.gemini', 'config'), { recursive: true });
    const handeintrag = { command: 'node', args: ['C:/lokal/server.js'], env: { CACHLY_JWT: 'cky_live_hand' } };
    const text = JSON.stringify({ mcpServers: { cachly: handeintrag, fremd: { command: 'x' } } }, null, 2);
    writeFileSync(datei(h), text);
    const r = await installAntigravityGlobalMcp(h, ENV, 'linux');
    expect(r.status).toBe('kept');
    expect(readFileSync(datei(h), 'utf8')).toBe(text);
    expect((await installAntigravityGlobalMcp(h, ENV, 'linux', true)).status).toBe('updated');
    const d = lies(h);
    expect(d.mcpServers.fremd).toEqual({ command: 'x' });
    expect(JSON.stringify(d.mcpServers.cachly)).not.toContain('cky_live_hand');
  });

  it('Kommentare in der Datei: bleibt byte-gleich', async () => {
    const h = projekt();
    mkdirSync(join(h, '.gemini', 'config'), { recursive: true });
    const text = '{\n  // Notiz\n  "mcpServers": {}\n}\n';
    writeFileSync(datei(h), text);
    expect((await installAntigravityGlobalMcp(h, ENV, 'linux')).status).toBe('skipped');
    expect(readFileSync(datei(h), 'utf8')).toBe(text);
  });

  it('Erkennung: die globale Datei allein zaehlt als Antigravity', () => {
    const lin = { heim: '/h', plattform: 'linux' as const };
    expect(antigravityDa(lin, {}, (x) => x === join('/h', '.gemini', 'config', 'mcp_config.json'))).toBe(true);
    // Gemini CLI (settings.json, Ordner ohne antigravity*) bleibt eigen:
    expect(antigravityDa(lin, {}, (x) => x === join('/h', '.gemini', 'settings.json'), () => ['settings.json', 'tmp'])).toBe(false);
  });
});

describe('Antigravity: Erkennung', () => {
  const win = { heim: 'C:\Users\a', plattform: 'win32' as const };
  const lin = { heim: '/home/a', plattform: 'linux' as const };
  it('agy.exe im LOCALAPPDATA-Ordner', () => {
    const exe = join('C:\L', 'agy', 'bin', 'agy.exe');
    expect(antigravityDa(win, { localAppData: 'C:\L' }, (x) => x === exe)).toBe(true);
  });
  it('agy in einem PATH-Ordner (Linux)', () => {
    expect(antigravityDa(lin, { path: '/usr/bin:/opt/agy' }, (x) => x === join('/opt/agy', 'agy'))).toBe(true);
  });
  it('Ordner ~/.gemini/antigravity*', () => {
    expect(antigravityDa(lin, {}, () => false, () => ['settings.json', 'antigravity-browser'])).toBe(true);
  });
  it('nichts da: false', () => {
    expect(antigravityDa(lin, { path: '/usr/bin' }, () => false)).toBe(false);
  });
});

describe('Antigravity: Regeldatei und Aufraeumen', () => {
  it('init --editor antigravity bekommt AGENTS.md, nicht GEMINI.md', () => {
    const f = (d: { pfad: readonly string[] }) => d.pfad.join('/');
    const p = projekt();
    const sollen = ANWEISUNGS_DATEIEN.filter((d) => sollSchreiben(d, p, p, existsSync, join, 'antigravity')).map(f);
    expect(sollen).toContain('AGENTS.md');
    expect(sollen).not.toContain('GEMINI.md');
    expect(sollen).not.toContain('CLAUDE.md');
  });
});

describe('Grok Build: .grok/config.toml', () => {
  it('schreibt den Grok-Block in .grok/config.toml; zweiter Lauf: unveraendert', async () => {
    const p = projekt();
    const r = await installGrokMcp(p, ENV);
    expect(r).toEqual({ datei: '.grok/config.toml', status: 'written' });
    expect(readFileSync(join(p, '.grok', 'config.toml'), 'utf8')).toBe(grokMcpBlock(ENV) + '\n');
    expect((await installGrokMcp(p, ENV)).status).toBe('unchanged');
  });

  // 02.12.2026, grok 2.0.7 unter Windows: mit command = "npx" und 30 s meldete
  // `grok mcp doctor` "server timed out"; mit "npx.cmd" und 90 s kam der Handshake (27 Werkzeuge).
  it('Windows: npx.cmd und 90 s Startzeit; Linux und macOS: npx', async () => {
    expect(grokMcpBlock(ENV, 'win32')).toContain('command = "npx.cmd"');
    expect(grokMcpBlock(ENV, 'win32')).toContain('startup_timeout_sec = 90');
    for (const plattform of ['linux', 'darwin'] as const) {
      expect(grokMcpBlock(ENV, plattform)).toBe(codexMcpBlock(ENV));
    }
    const p = projekt();
    await installGrokMcp(p, ENV, 'win32');
    expect(readFileSync(join(p, '.grok', 'config.toml'), 'utf8')).toContain('command = "npx.cmd"');
    // Codex bleibt bei npx, auch unter Windows (dort nicht live geprueft).
    expect(codexMcpBlock(ENV)).toContain('command = "npx"\n');
  });

  it('fremde Server und Einstellungen bleiben; ein alter cachly-Eintrag wird ersetzt', async () => {
    const p = projekt();
    mkdirSync(join(p, '.grok'));
    const fremd = '[mcp_servers.fremd]\nurl = "https://x.example/mcp"\nheaders = { "Authorization" = "Bearer ${TOKEN}" }\n';
    writeFileSync(join(p, '.grok', 'config.toml'), fremd + '\n[mcp_servers.cachly]\ncommand = "alt"\n');
    // Plattform fest: unter Windows heisst der Befehl npx.cmd (eigener Test oben).
    const r = await installGrokMcp(p, ENV, 'linux');
    expect(r.status).toBe('updated');
    const text = readFileSync(join(p, '.grok', 'config.toml'), 'utf8');
    expect(text.startsWith(fremd)).toBe(true);
    expect(text).toContain('command = "npx"');
    expect(text).not.toContain('command = "alt"');
    expect((await installGrokMcp(p, ENV, 'linux')).status).toBe('unchanged');
  });

  it('cachly als Inline-Tabelle: Datei bleibt byte-gleich', async () => {
    const p = projekt();
    mkdirSync(join(p, '.grok'));
    const text = 'mcp_servers.cachly = { command = "x" }\n';
    writeFileSync(join(p, '.grok', 'config.toml'), text);
    expect((await installGrokMcp(p, ENV)).status).toBe('skipped');
    expect(readFileSync(join(p, '.grok', 'config.toml'), 'utf8')).toBe(text);
  });
});

describe('Grok Build: Erkennung und Regeldatei', () => {
  const lin = { heim: '/home/a', plattform: 'linux' as const };
  it('~/.grok da: erkannt', () => {
    expect(grokDa(lin, undefined, (x) => x === join('/home/a', '.grok'))).toBe(true);
  });
  it('$GROK_HOME da: erkannt', () => {
    expect(grokDa(lin, '/opt/grok', (x) => x === '/opt/grok')).toBe(true);
  });
  it('nichts da: false', () => {
    expect(grokDa(lin, '/opt/grok', () => false)).toBe(false);
    expect(grokDa(lin, undefined, () => false)).toBe(false);
  });
  it('init --editor grok bekommt AGENTS.md, nicht GEMINI.md oder CLAUDE.md', () => {
    const f = (d: { pfad: readonly string[] }) => d.pfad.join('/');
    const p = projekt();
    const sollen = ANWEISUNGS_DATEIEN.filter((d) => sollSchreiben(d, p, p, existsSync, join, 'grok')).map(f);
    expect(sollen).toContain('AGENTS.md');
    expect(sollen).not.toContain('GEMINI.md');
    expect(sollen).not.toContain('CLAUDE.md');
  });
});
