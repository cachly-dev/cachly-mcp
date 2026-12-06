// 0.14.17: drei Funde aus einem Windows-Lauf (Cursor-Demo, MCP 0.14.12 bis 0.14.15).
//   (a) init machte aus `cmd /c npx -y ...` ein nacktes `npx`. Claude Code unter Windows
//       verlangt `cmd /c npx`, Codex und Gemini CLI verbinden nur mit `npx`; init darf den
//       Starter eines vorhandenen Eintrags nicht aendern.
//   (b) Die Dateien, die init schreibt, endeten ohne Zeilenende.
//   (c) `.codex/hooks.json` schreibt init nur mit `--editor codex`; bei vorhandenem
//       `.codex/` sagt es jetzt, wie man sie bekommt.
//
// Gegenprobe (a): in behalteStarter (editor-mcp-eintrag.ts) die Zeile `if (stelle < 0 || !paket) return standard;`
// durch `return standard;` ersetzen -> die Starter-Tests in diesem Block werden rot.
import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mergeMcpConfig } from '../index.js';
import { behalteStarter, installCodexMcp, installGeminiMcp, installGrokMcp, installAntigravityMcp, setzeCodexMcpEintrag, codexStarterAus } from '../editor-mcp-eintrag.js';
import { fehlendeEditorHooks } from '../ambient-hooks.js';
import { mitZeilenende } from '../zeilenende.js';
import { saveApiKey } from '../credentials.js';

const IID = '11111111-2222-3333-4444-555555555555';
const PAKET = '@cachly-dev/mcp-server@latest';
const CMD_ARGS = ['/c', 'npx', '-y', '@cachly-dev/mcp-server@0.14.12'];
const STANDARD = { command: 'npx', args: ['-y', PAKET] };
const ENV = { CACHLY_BRAIN_INSTANCE_ID: IID };

const ops = (files: Record<string, string>) => ({
  existsSync: (p: string) => p in files,
  readFile: (p: string) => Promise.resolve(files[p] ?? ''),
});

let ordner: string[] = [];
afterEach(() => { for (const o of ordner) rmSync(o, { recursive: true, force: true }); ordner = []; });
const tmp = () => { const p = mkdtempSync(join(tmpdir(), 'cachly-starter-')); ordner.push(p); return p; };

describe('(a) behalteStarter', () => {
  it('cmd /c npx bleibt, nur die Paketangabe kommt aus dem Standard', () => {
    expect(behalteStarter({ command: 'cmd', args: CMD_ARGS }, STANDARD)).toEqual({ command: 'cmd', args: ['/c', 'npx', '-y', PAKET] });
  });
  it('nacktes npx bleibt npx, npx.cmd bleibt npx.cmd', () => {
    expect(behalteStarter({ command: 'npx', args: ['-y', '@cachly-dev/mcp-server@1'] }, STANDARD)).toEqual(STANDARD);
    expect(behalteStarter({ command: 'npx.cmd', args: ['-y', '@cachly-dev/mcp-server'] }, STANDARD)).toEqual({ command: 'npx.cmd', args: ['-y', PAKET] });
  });
  it('ein anderes Programm (lokale Installation) oder Unbrauchbares wird wie bisher ersetzt', () => {
    expect(behalteStarter({ command: 'node', args: ['C:/x/dist/index.js'] }, STANDARD)).toEqual(STANDARD);
    expect(behalteStarter({ command: 'cmd', args: [1, 2] }, STANDARD)).toEqual(STANDARD);
    expect(behalteStarter(undefined, STANDARD)).toEqual(STANDARD);
    expect(behalteStarter({ command: '', args: CMD_ARGS }, STANDARD)).toEqual(STANDARD);
  });
});

describe('(a) mergeMcpConfig behaelt den Starter in jedem Format', () => {
  const alt = { command: 'cmd', args: CMD_ARGS, env: { CACHLY_BRAIN_INSTANCE_ID: 'alt', CACHLY_JWT: '${env:CACHLY_JWT}' } };
  const erwartet = ['/c', 'npx', '-y', PAKET];

  it('Cursor/Claude (mcpServers)', async () => {
    const p = '/p/.cursor/mcp.json';
    const out = JSON.parse(await mergeMcpConfig(p, 'k', IID, 'cursor', ops({ [p]: JSON.stringify({ mcpServers: { cachly: alt } }) })));
    expect(out.mcpServers.cachly.command).toBe('cmd');
    expect(out.mcpServers.cachly.args).toEqual(erwartet);
    expect(out.mcpServers.cachly.env.CACHLY_JWT).toBe('${env:CACHLY_JWT}');
  });
  it('VS Code (servers)', async () => {
    const p = '/p/.vscode/mcp.json';
    const out = JSON.parse(await mergeMcpConfig(p, 'k', IID, 'copilot', ops({ [p]: JSON.stringify({ servers: { cachly: { type: 'stdio', ...alt } } }) })));
    expect(out.servers.cachly.command).toBe('cmd');
    expect(out.servers.cachly.args).toEqual(erwartet);
  });
  it('Zed (command.path)', async () => {
    const p = '/p/.zed/settings.json';
    const out = JSON.parse(await mergeMcpConfig(p, 'k', IID, 'zed', ops({ [p]: JSON.stringify({ context_servers: { cachly: { command: { path: 'cmd', args: CMD_ARGS, env: {} }, settings: {} } } }) })));
    expect(out.context_servers.cachly.command.path).toBe('cmd');
    expect(out.context_servers.cachly.command.args).toEqual(erwartet);
  });
  it('Continue (transport)', async () => {
    const p = '/p/.continue/config.json';
    const vorher = { experimental: { modelContextProtocolServers: [{ transport: { type: 'stdio', command: 'cmd', args: CMD_ARGS }, env: { CACHLY_BRAIN_INSTANCE_ID: 'alt' } }] } };
    const out = JSON.parse(await mergeMcpConfig(p, 'k', IID, 'continue', ops({ [p]: JSON.stringify(vorher) })));
    expect(out.experimental.modelContextProtocolServers[0].transport).toEqual({ type: 'stdio', command: 'cmd', args: erwartet });
  });
  it('ein neuer Eintrag bekommt den Standard', async () => {
    const out = JSON.parse(await mergeMcpConfig('/p/.mcp.json', 'k', IID, 'claude', ops({})));
    expect(out.mcpServers.cachly).toMatchObject({ command: 'npx', args: ['-y', PAKET] });
  });
});

describe('(a) Codex, Grok, Gemini, Antigravity behalten den Starter', () => {
  it('TOML: command und args vor dem Paketnamen bleiben, der Rest wird neu geschrieben', () => {
    const vorher = '[mcp_servers.cachly]\ncommand = "cmd"\nargs = ["/c", "npx", "-y", "@cachly-dev/mcp-server@0.14.12"]\nenv = { CACHLY_BRAIN_INSTANCE_ID = "alt" }\n';
    const r = setzeCodexMcpEintrag(vorher, ENV);
    if ('grund' in r) throw new Error(r.grund);
    expect(codexStarterAus(r.text)).toEqual({ command: 'cmd', args: ['/c', 'npx', '-y', PAKET] });
    expect(r.text).toContain('startup_timeout_sec = 90');
    expect(r.text).toContain('CACHLY_BRAIN_INSTANCE_ID = "' + IID + '"');
  });
  it('TOML: ohne vorhandenen Eintrag der Standard, Grok unter Windows npx.cmd', async () => {
    const p = tmp();
    await installCodexMcp(p, ENV);
    expect(codexStarterAus(readFileSync(join(p, '.codex/config.toml'), 'utf-8'))).toEqual(STANDARD);
    await installGrokMcp(p, ENV, 'win32');
    expect(codexStarterAus(readFileSync(join(p, '.grok/config.toml'), 'utf-8')).command).toBe('npx.cmd');
  });
  it('TOML: Grok behaelt ein vorhandenes npx, auch unter Windows', async () => {
    const p = tmp();
    mkdirSync(join(p, '.grok'));
    writeFileSync(join(p, '.grok/config.toml'), '[mcp_servers.cachly]\ncommand = "npx"\nargs = ["-y", "@cachly-dev/mcp-server@latest"]\n');
    await installGrokMcp(p, ENV, 'win32');
    expect(codexStarterAus(readFileSync(join(p, '.grok/config.toml'), 'utf-8')).command).toBe('npx');
  });
  it('Gemini: cmd /c bleibt; Antigravity: ein vorhandenes npx bleibt npx (Standard waere cmd /c)', async () => {
    const p = tmp();
    mkdirSync(join(p, '.gemini'));
    writeFileSync(join(p, '.gemini/settings.json'), JSON.stringify({ mcpServers: { cachly: { command: 'cmd', args: CMD_ARGS } } }));
    await installGeminiMcp(p, ENV);
    expect(JSON.parse(readFileSync(join(p, '.gemini/settings.json'), 'utf-8')).mcpServers.cachly.command).toBe('cmd');
    mkdirSync(join(p, '.agents'));
    writeFileSync(join(p, '.agents/mcp_config.json'), JSON.stringify({ mcpServers: { cachly: { command: 'npx', args: ['-y', '@cachly-dev/mcp-server@latest'] } } }));
    await installAntigravityMcp(p, ENV, 'win32');
    expect(JSON.parse(readFileSync(join(p, '.agents/mcp_config.json'), 'utf-8')).mcpServers.cachly).toMatchObject({ command: 'npx', args: ['-y', PAKET] });
  });
});

describe('(b) Dateien enden mit genau einem Zeilenende', () => {
  it('mitZeilenende', () => {
    expect(mitZeilenende('{}')).toBe('{}\n');
    expect(mitZeilenende('{}\n\n')).toBe('{}\n');
  });
  it.each(['claude', 'cursor', 'copilot', 'zed', 'continue', 'windsurf'])('mergeMcpConfig %s: neu und aktualisiert', async (editor) => {
    const neu = await mergeMcpConfig('/p/x.json', 'k', IID, editor, ops({}));
    expect(neu.endsWith('}\n')).toBe(true);
    const aktualisiert = await mergeMcpConfig('/p/x.json', 'k', IID, editor, ops({ '/p/x.json': neu.trimEnd() }));
    expect(aktualisiert.endsWith('}\n') && !aktualisiert.endsWith('\n\n')).toBe(true);
  });
  it('credentials.json', () => {
    const heim = tmp();
    saveApiKey('cky_live_zeilenende00000000000000000000', { home: heim });
    const t = readFileSync(join(heim, '.cachly', 'credentials.json'), 'utf-8');
    expect(t.endsWith('}\n')).toBe(true);
  });
  it('TOML und Gemini-JSON', async () => {
    const p = tmp();
    await installCodexMcp(p, ENV);
    await installGeminiMcp(p, ENV);
    for (const f of ['.codex/config.toml', '.gemini/settings.json']) {
      const t = readFileSync(join(p, f), 'utf-8');
      expect(t.endsWith('\n') && !t.endsWith('\n\n')).toBe(true);
    }
  });
});

describe('(c) Hinweis auf fehlende Editor-Hooks', () => {
  it('.codex/ da, hooks.json fehlt: Hinweis auf --editor codex', () => {
    const p = tmp();
    mkdirSync(join(p, '.codex'));
    expect(fehlendeEditorHooks(p, 'claude')).toEqual([{ editor: 'codex', ordner: '.codex' }]);
  });
  it('kein Hinweis fuer den gewaehlten Editor, ohne Ordner und mit vorhandenen Hooks', () => {
    const p = tmp();
    expect(fehlendeEditorHooks(p, 'claude')).toEqual([]);
    mkdirSync(join(p, '.codex'));
    expect(fehlendeEditorHooks(p, 'codex')).toEqual([]);
    writeFileSync(join(p, '.codex/hooks.json'), '{"hooks":{"x":"cachly-ambient-codex.mjs"}}');
    expect(fehlendeEditorHooks(p, 'claude')).toEqual([]);
  });
});
