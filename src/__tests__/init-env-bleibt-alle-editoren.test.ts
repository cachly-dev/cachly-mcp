import { describe, it, expect, afterEach } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  behalteEnv, codexEnvAus, installAntigravityGlobalMcp, installAntigravityMcp, installCodexMcp, installGeminiMcp, installGrokMcp, setzeCodexMcpEintrag,
} from '../editor-mcp-eintrag.js';
import { behalteEnv as behalteEnvAusIndex } from '../index.js';

/**
 * init behaelt den env-Block auch bei Codex, Grok, Gemini CLI und Antigravity.
 *
 * Warum (06.12.2026): Seit 0.14.13 behielt init den env-Block nur in .mcp.json,
 * .cursor/mcp.json und Co. (index.ts mergeMcpConfig). In .codex/config.toml,
 * .grok/config.toml, .gemini/settings.json und .agents/mcp_config.json schrieb
 * init nur seinen eigenen env: "CACHLY_JWT": "${env:CACHLY_JWT}", eine
 * selbst gehostete CACHLY_API_URL oder ein Proxy des Nutzers verschwanden.
 *
 * Gegenprobe 06.12.2026: in behalteEnv `return { ...neu }` statt
 * `{ ...bleibt, ...neu }` -> 7 von 10 rot (gruen bleiben: Weiterreichung,
 * unlesbar, ohne Eintrag), dazu 5 von 8 in init-verweise-bleiben.test.ts.
 */

const NEU = { CACHLY_BRAIN_INSTANCE_ID: 'inst-neu' };
let ordner: string[] = [];
afterEach(() => { for (const o of ordner) rmSync(o, { recursive: true, force: true }); ordner = []; });
const projekt = () => { const p = mkdtempSync(join(tmpdir(), 'cachly-init-env-')); ordner.push(p); return p; };
const json = (p: string, datei: string) => JSON.parse(readFileSync(join(p, datei), 'utf8'));

describe('behalteEnv: eine Regel fuer alle Wege', () => {
  it('index.ts reicht dieselbe Funktion weiter', () => {
    expect(behalteEnvAusIndex).toBe(behalteEnv);
  });

  it('Verweis bleibt, Klartext-Schluessel faellt, neue Instanz gewinnt', () => {
    expect(behalteEnv(
      { CACHLY_JWT: '${env:CACHLY_JWT}', CACHLY_API_KEY: 'cky_live_x', HTTPS_PROXY: 'http://proxy:8080', CACHLY_BRAIN_INSTANCE_ID: 'alt' },
      NEU,
    )).toEqual({ CACHLY_JWT: '${env:CACHLY_JWT}', HTTPS_PROXY: 'http://proxy:8080', CACHLY_BRAIN_INSTANCE_ID: 'inst-neu' });
  });
});

describe('Codex und Grok: TOML', () => {
  const alt = [
    'model = "o3"',
    '',
    '[mcp_servers.cachly]',
    'command = "npx"',
    'args = ["-y", "@cachly-dev/mcp-server@latest"]',
    'startup_timeout_sec = 90',
    'env = { CACHLY_BRAIN_INSTANCE_ID = "alt", CACHLY_JWT = "${CACHLY_JWT}", HTTPS_PROXY = "http://proxy:8080", "MY.VAR" = \'a, b\' }',
    '',
  ].join('\n');

  it('Inline-Tabelle: alle Werte bleiben, die Instanz wird neu; zweiter Lauf: unveraendert', () => {
    const r = setzeCodexMcpEintrag(alt, NEU);
    if ('grund' in r) throw new Error(r.grund);
    expect(r.text).toContain('env = { CACHLY_BRAIN_INSTANCE_ID = "inst-neu", CACHLY_JWT = "${CACHLY_JWT}", HTTPS_PROXY = "http://proxy:8080", "MY.VAR" = "a, b" }');
    expect(r.text.startsWith('model = "o3"\n')).toBe(true);
    const r2 = setzeCodexMcpEintrag(r.text, NEU);
    expect(r2).toEqual({ text: r.text, changed: false });
  });

  it('Untertabelle von `codex mcp add`: Adresse bleibt, Klartext-Schluessel faellt, nur eine cachly-Tabelle', () => {
    const vorher = '[mcp_servers.cachly]\ncommand = "npx"\nargs = ["@cachly-dev/mcp-server"]\n\n[mcp_servers.cachly.env]\nCACHLY_JWT = "cky_live_alt"\nCACHLY_API_URL = "https://brain.self.example" # eigener Server\n\n[projects.\'C:\\x\']\ntrust_level = "trusted"\n';
    const r = setzeCodexMcpEintrag(vorher, NEU);
    if ('grund' in r) throw new Error(r.grund);
    expect(r.text).toContain('env = { CACHLY_API_URL = "https://brain.self.example", CACHLY_BRAIN_INSTANCE_ID = "inst-neu" }');
    expect(r.text).not.toContain('cky_live_alt');
    expect(r.text).not.toContain('[mcp_servers.cachly.env]');
    expect(r.text.split('[mcp_servers.cachly]').length - 1).toBe(1);
  });

  it('env, das sich nicht verlustfrei lesen laesst: Datei bleibt byte-gleich, Grund wird genannt', async () => {
    const p = projekt();
    mkdirSync(join(p, '.codex'));
    const text = '[mcp_servers.cachly]\ncommand = "npx"\nargs = ["-y", "@cachly-dev/mcp-server@latest"]\nenv = { CACHLY_BRAIN_INSTANCE_ID = "alt", PORT = 8080 }\n';
    writeFileSync(join(p, '.codex', 'config.toml'), text);
    expect('grund' in codexEnvAus(text)).toBe(true);
    const r = await installCodexMcp(p, NEU);
    expect(r.status).toBe('skipped');
    expect(r.grund).toContain('env');
    expect(readFileSync(join(p, '.codex', 'config.toml'), 'utf8')).toBe(text);
  });

  it('Grok: gleicher Weg, env bleibt', async () => {
    const p = projekt();
    mkdirSync(join(p, '.grok'));
    writeFileSync(join(p, '.grok', 'config.toml'), alt);
    expect((await installGrokMcp(p, NEU, 'linux')).status).toBe('updated');
    const text = readFileSync(join(p, '.grok', 'config.toml'), 'utf8');
    expect(text).toContain('HTTPS_PROXY = "http://proxy:8080"');
    expect(text).toContain('CACHLY_JWT = "${CACHLY_JWT}"');
    expect((await installGrokMcp(p, NEU, 'linux')).status).toBe('unchanged');
  });

  it('ohne vorhandenen Eintrag: nur der eigene env (wie bisher)', () => {
    const r = setzeCodexMcpEintrag('', NEU);
    if ('grund' in r) throw new Error(r.grund);
    expect(r.text).toContain('env = { CACHLY_BRAIN_INSTANCE_ID = "inst-neu" }');
  });
});

describe('Gemini CLI und Antigravity: JSON', () => {
  const altEnv = { CACHLY_JWT: '${env:CACHLY_JWT}', CACHLY_API_URL: 'https://brain.self.example', CACHLY_BRAIN_INSTANCE_ID: 'alt' };

  it('Gemini: env bleibt, Instanz neu; zweiter Lauf: unveraendert', async () => {
    const p = projekt();
    mkdirSync(join(p, '.gemini'));
    writeFileSync(join(p, '.gemini', 'settings.json'), JSON.stringify({ mcpServers: { cachly: { command: 'npx', args: ['-y', '@cachly-dev/mcp-server@latest'], env: altEnv } } }));
    expect((await installGeminiMcp(p, NEU)).status).toBe('updated');
    expect(json(p, '.gemini/settings.json').mcpServers.cachly.env).toEqual({ ...altEnv, CACHLY_BRAIN_INSTANCE_ID: 'inst-neu' });
    expect((await installGeminiMcp(p, NEU)).status).toBe('unchanged');
  });

  it('Antigravity im Projekt: env bleibt', async () => {
    const p = projekt();
    mkdirSync(join(p, '.agents'));
    writeFileSync(join(p, '.agents', 'mcp_config.json'), JSON.stringify({ mcpServers: { cachly: { command: 'npx', args: ['-y', '@cachly-dev/mcp-server@latest'], env: altEnv } } }));
    await installAntigravityMcp(p, NEU, 'linux');
    expect(json(p, '.agents/mcp_config.json').mcpServers.cachly.env).toEqual({ ...altEnv, CACHLY_BRAIN_INSTANCE_ID: 'inst-neu' });
  });

  it('Antigravity global mit ersetzen=true: env ohne Klartext-Schluessel bleibt', async () => {
    const h = projekt();
    mkdirSync(join(h, '.gemini', 'config'), { recursive: true });
    writeFileSync(join(h, '.gemini', 'config', 'mcp_config.json'), JSON.stringify({ mcpServers: { cachly: { command: 'node', args: ['C:/lokal/server.js'], env: { CACHLY_JWT: 'cky_live_hand', CACHLY_API_URL: 'http://localhost:3000' } } } }));
    expect((await installAntigravityGlobalMcp(h, NEU, 'linux', true)).status).toBe('updated');
    expect(json(h, '.gemini/config/mcp_config.json').mcpServers.cachly.env).toEqual({ CACHLY_API_URL: 'http://localhost:3000', CACHLY_BRAIN_INSTANCE_ID: 'inst-neu' });
  });
});
