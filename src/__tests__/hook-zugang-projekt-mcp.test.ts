import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { findeInstanz, findePostfachName, findePostfachWecken, findeSchluessel } from '../hook-zugang.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('hook-zugang: Projekt-.mcp.json hat Vorrang vor globalem Brain & unterstuetzt alle KI-Editoren', () => {
  it('Projekt-.mcp.json (Team-Brain) gewinnt ueber ~/.cachly/credentials.json fuer Instanz UND Schluessel', () => {
    const heim = makeTempDir('hz-heim-');
    const projekt = makeTempDir('hz-proj-');

    mkdirSync(join(heim, '.cachly'), { recursive: true });
    writeFileSync(
      join(heim, '.cachly', 'credentials.json'),
      JSON.stringify({ apiKey: 'cky_live_global_personal_key', instanceId: 'global-brain-1111' }),
    );
    writeFileSync(
      join(projekt, '.mcp.json'),
      JSON.stringify({
        mcpServers: {
          cachly: {
            env: {
              CACHLY_JWT: 'cky_live_team_project_key',
              CACHLY_BRAIN_INSTANCE_ID: 'team-brain-8888',
            },
          },
        },
      }),
    );

    const u = { env: {}, heim, projekt };
    expect(findeInstanz(u)).toBe('team-brain-8888');
    expect(findeSchluessel(u)).toBe('cky_live_team_project_key');
  });

  it('Projekt-.mcp.json mit NUR Instanz (GROW-015) behaelt den Schluessel aus ~/.cachly/credentials.json', () => {
    const heim = makeTempDir('hz-heim-');
    const projekt = makeTempDir('hz-proj-');

    mkdirSync(join(heim, '.cachly'), { recursive: true });
    writeFileSync(
      join(heim, '.cachly', 'credentials.json'),
      JSON.stringify({ apiKey: 'cky_live_home_only_key', instanceId: 'global-brain-1111' }),
    );
    writeFileSync(
      join(projekt, '.mcp.json'),
      JSON.stringify({
        mcpServers: { cachly: { env: { CACHLY_BRAIN_INSTANCE_ID: 'team-brain-9999' } } },
      }),
    );

    const u = { env: {}, heim, projekt };
    expect(findeInstanz(u)).toBe('team-brain-9999');
    expect(findeSchluessel(u)).toBe('cky_live_home_only_key');
  });

  it('findet .mcp.json auch aus einem Unterordner des Projekts (z. B. Monorepo-Unterordner)', () => {
    const heim = makeTempDir('hz-heim-');
    const projektRoot = makeTempDir('hz-root-');
    const unter = join(projektRoot, 'cachly', 'web');
    mkdirSync(unter, { recursive: true });

    writeFileSync(
      join(projektRoot, '.mcp.json'),
      JSON.stringify({
        mcpServers: {
          cachly: {
            env: { CACHLY_JWT: 'cky_live_root_key', CACHLY_BRAIN_INSTANCE_ID: 'root-brain-7777' },
          },
        },
      }),
    );

    const u = { env: {}, heim, projekt: unter };
    expect(findeInstanz(u)).toBe('root-brain-7777');
    expect(findeSchluessel(u)).toBe('cky_live_root_key');
  });

  it('liest globale Konfiguration von Antigravity, Gemini CLI und Codex CLI (~/.codex/config.toml)', () => {
    // Antigravity CLI
    const heimAg = makeTempDir('hz-ag-');
    mkdirSync(join(heimAg, '.gemini', 'antigravity-cli'), { recursive: true });
    writeFileSync(
      join(heimAg, '.gemini', 'antigravity-cli', 'mcp_config.json'),
      JSON.stringify({
        mcpServers: {
          cachly: {
            env: { CACHLY_JWT: 'cky_live_ag_key', CACHLY_BRAIN_INSTANCE_ID: 'ag-brain-1' },
          },
        },
      }),
    );
    expect(findeInstanz({ env: {}, heim: heimAg, projekt: makeTempDir('hz-p-') })).toBe('ag-brain-1');
    expect(findeSchluessel({ env: {}, heim: heimAg, projekt: makeTempDir('hz-p-') })).toBe('cky_live_ag_key');

    // Codex CLI TOML
    const heimCodex = makeTempDir('hz-codex-');
    mkdirSync(join(heimCodex, '.codex'), { recursive: true });
    writeFileSync(
      join(heimCodex, '.codex', 'config.toml'),
      [
        '[mcp_servers.cachly]',
        'command = "npx"',
        '',
        '[mcp_servers.cachly.env]',
        'CACHLY_JWT = "cky_live_codex_key"',
        'CACHLY_BRAIN_INSTANCE_ID = "codex-brain-2"',
      ].join('\n'),
    );
    expect(findeInstanz({ env: {}, heim: heimCodex, projekt: makeTempDir('hz-p-') })).toBe('codex-brain-2');
    expect(findeSchluessel({ env: {}, heim: heimCodex, projekt: makeTempDir('hz-p-') })).toBe('cky_live_codex_key');
  });

  it('explizite Umgebungsvariablen haben weiter Vorrang vor .mcp.json', () => {
    const heim = makeTempDir('hz-heim-');
    const projekt = makeTempDir('hz-proj-');
    writeFileSync(
      join(projekt, '.mcp.json'),
      JSON.stringify({
        mcpServers: {
          cachly: {
            env: { CACHLY_JWT: 'cky_live_proj', CACHLY_BRAIN_INSTANCE_ID: 'proj-brain' },
          },
        },
      }),
    );
    const u = {
      env: { CACHLY_JWT: 'cky_live_env', CACHLY_BRAIN_INSTANCE_ID: 'env-brain' },
      heim,
      projekt,
    };
    expect(findeInstanz(u)).toBe('env-brain');
    expect(findeSchluessel(u)).toBe('cky_live_env');
  });

  it('liest CACHLY_POSTFACH_NAME und CACHLY_POSTFACH_WECKEN aus Projekt-.mcp.json fuer nackte Hook-Prozesse', () => {
    const heim = makeTempDir('hz-heim-');
    const projekt = makeTempDir('hz-proj-');
    writeFileSync(
      join(projekt, '.mcp.json'),
      JSON.stringify({
        mcpServers: {
          cachly: {
            env: {
              CACHLY_BRAIN_INSTANCE_ID: 'team-brain-ad81',
              CACHLY_POSTFACH_NAME: 'marc',
              CACHLY_POSTFACH_WECKEN: '1',
            },
          },
        },
      }),
    );
    expect(findePostfachName({ env: {}, heim, projekt })).toBe('marc');
    expect(findePostfachWecken({ env: {}, heim, projekt })).toBe('1');
    expect(findePostfachName({ env: { CACHLY_POSTFACH_NAME: 'vitali' }, heim, projekt })).toBe('vitali');
  });
});
