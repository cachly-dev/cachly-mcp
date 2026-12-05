// Fehler B (Cursor-Messung 05.12.2026): `init --editor cursor` (0.14.12) entfernte
// "CACHLY_JWT": "${env:CACHLY_JWT}" und "CACHLY_API_URL": "${env:CACHLY_API_URL}" aus
// einer vorhandenen .cursor/mcp.json und meldete "Updated". Ohne CACHLY_JWT nahm der
// Server den Schluessel aus ~/.cachly/credentials.json, den eines anderen Kontos.
//
// Dieser Test friert ein:
//   1. Verweise auf Umgebungsvariablen bleiben im cachly-Eintrag stehen, in jedem Format.
//   2. Ein Verweis wird nie als Schluessel in credentials.json gespeichert.
//   3. GROW-033 gilt weiter: ein Schluessel im Klartext verschwindet aus der Projektdatei.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { mergeMcpConfig, istVariablenVerweis } from '../index.js';
import { credentialsPath } from '../credentials.js';

const IID = '11111111-2222-3333-4444-555555555555';
const ECHT = 'cky_live_echterSchluesselImHeimordner0001';

function fsOpsFrom(files: Record<string, string>) {
  return {
    existsSync: (p: string) => p in files,
    readFile: (p: string) => Promise.resolve(files[p] ?? ''),
  };
}

describe('init behaelt Verweise auf Umgebungsvariablen (Fehler B)', () => {
  let heim: string;
  let credPfad: string;

  beforeEach(() => {
    heim = mkdtempSync(join(tmpdir(), 'cachly-verweis-heim-'));
    credPfad = credentialsPath({ home: heim });
    mkdirSync(dirname(credPfad), { recursive: true });
    writeFileSync(credPfad, JSON.stringify({ apiKey: ECHT, instanceId: 'eigene-instanz' }, null, 2));
  });
  afterEach(() => {
    rmSync(heim, { recursive: true, force: true });
  });

  it('Cursor: ${env:CACHLY_JWT} und ${env:CACHLY_API_URL} bleiben, die Instanz wird gesetzt, fremde Server bleiben', async () => {
    const pfad = '/proj/.cursor/mcp.json';
    const vorher = JSON.stringify({
      mcpServers: {
        cachly: { command: 'npx', args: ['-y', '@cachly-dev/mcp-server@latest'], env: {
          CACHLY_BRAIN_INSTANCE_ID: 'alte-instanz',
          CACHLY_JWT: '${env:CACHLY_JWT}',
          CACHLY_API_URL: '${env:CACHLY_API_URL}',
        } },
        filesystem: { command: 'npx', args: ['fs'] },
      },
    });
    const out = JSON.parse(await mergeMcpConfig(pfad, ECHT, IID, 'cursor', fsOpsFrom({ [pfad]: vorher }), { home: heim }));
    expect(out.mcpServers.cachly.env).toEqual({
      CACHLY_BRAIN_INSTANCE_ID: IID,
      CACHLY_JWT: '${env:CACHLY_JWT}',
      CACHLY_API_URL: '${env:CACHLY_API_URL}',
    });
    expect(out.mcpServers.filesystem).toEqual({ command: 'npx', args: ['fs'] });
  });

  it('ein Verweis landet NIE als Schluessel in credentials.json', async () => {
    const pfad = '/proj/.cursor/mcp.json';
    const vorher = JSON.stringify({ mcpServers: { cachly: { env: { CACHLY_JWT: '${env:CACHLY_JWT}' } } } });
    const credVorher = readFileSync(credPfad, 'utf-8');
    await mergeMcpConfig(pfad, ECHT, IID, 'cursor', fsOpsFrom({ [pfad]: vorher }), { home: heim });
    expect(readFileSync(credPfad, 'utf-8')).toBe(credVorher);
  });

  it('Claude Code (.mcp.json): ${CACHLY_JWT} und ${CACHLY_API_URL:-...} bleiben', async () => {
    const pfad = '/proj/.mcp.json';
    const vorher = JSON.stringify({ mcpServers: { cachly: { command: 'npx', env: {
      CACHLY_JWT: '${CACHLY_JWT}', CACHLY_API_URL: '${CACHLY_API_URL:-https://api.cachly.dev}',
    } } } });
    const out = JSON.parse(await mergeMcpConfig(pfad, ECHT, IID, 'claude', fsOpsFrom({ [pfad]: vorher }), { home: heim }));
    expect(out.mcpServers.cachly.env.CACHLY_JWT).toBe('${CACHLY_JWT}');
    expect(out.mcpServers.cachly.env.CACHLY_API_URL).toBe('${CACHLY_API_URL:-https://api.cachly.dev}');
    expect(out.mcpServers.cachly.env.CACHLY_BRAIN_INSTANCE_ID).toBe(IID);
  });

  it('VS Code (servers): ${env:...} und ${input:...} bleiben', async () => {
    const pfad = '/proj/.vscode/mcp.json';
    const vorher = JSON.stringify({ servers: { cachly: { type: 'stdio', command: 'npx', env: {
      CACHLY_JWT: '${input:cachly-key}', CACHLY_API_URL: '${env:CACHLY_API_URL}',
    } } } });
    const out = JSON.parse(await mergeMcpConfig(pfad, ECHT, IID, 'copilot', fsOpsFrom({ [pfad]: vorher }), { home: heim }));
    expect(out.servers.cachly.env.CACHLY_JWT).toBe('${input:cachly-key}');
    expect(out.servers.cachly.env.CACHLY_API_URL).toBe('${env:CACHLY_API_URL}');
    expect(out.servers.cachly.env.CACHLY_BRAIN_INSTANCE_ID).toBe(IID);
  });

  it('Zed und Continue: der Verweis bleibt', async () => {
    const zedPfad = '/proj/.zed/settings.json';
    const zedVorher = JSON.stringify({ context_servers: { cachly: { command: { path: 'npx', env: { CACHLY_JWT: '${env:CACHLY_JWT}' } } } } });
    const zed = JSON.parse(await mergeMcpConfig(zedPfad, ECHT, IID, 'zed', fsOpsFrom({ [zedPfad]: zedVorher }), { home: heim }));
    expect(zed.context_servers.cachly.command.env.CACHLY_JWT).toBe('${env:CACHLY_JWT}');

    const contPfad = '/proj/.continue/config.json';
    const contVorher = JSON.stringify({ experimental: { modelContextProtocolServers: [
      { transport: { type: 'stdio', command: 'npx' }, env: { CACHLY_JWT: '${env:CACHLY_JWT}', CACHLY_BRAIN_INSTANCE_ID: 'alt' } },
    ] } });
    const cont = JSON.parse(await mergeMcpConfig(contPfad, ECHT, IID, 'continue', fsOpsFrom({ [contPfad]: contVorher }), { home: heim }));
    const eintraege = cont.experimental.modelContextProtocolServers;
    expect(eintraege).toHaveLength(1);
    expect(eintraege[0].env).toEqual({ CACHLY_JWT: '${env:CACHLY_JWT}', CACHLY_BRAIN_INSTANCE_ID: IID });
  });

  it('GROW-033 bleibt: ein Schluessel im Klartext verschwindet, andere Schalter bleiben', async () => {
    const pfad = '/proj/.cursor/mcp.json';
    const klartext = 'cky_live_KLARTEXT_im_projekt_000000000';
    const vorher = JSON.stringify({ mcpServers: { cachly: { env: {
      CACHLY_JWT: klartext, CACHLY_POSTFACH_WECKEN: '1',
    } } } });
    const text = await mergeMcpConfig(pfad, ECHT, IID, 'cursor', fsOpsFrom({ [pfad]: vorher }), { home: heim });
    expect(text).not.toContain(klartext);
    expect(JSON.parse(text).mcpServers.cachly.env).toEqual({ CACHLY_POSTFACH_WECKEN: '1', CACHLY_BRAIN_INSTANCE_ID: IID });
  });
});

describe('istVariablenVerweis', () => {
  it('erkennt die Schreibweisen der Editoren', () => {
    for (const w of ['${env:CACHLY_JWT}', '${CACHLY_JWT}', '${CACHLY_JWT:-x}', '${input:cachly-key}', '$CACHLY_JWT', ' $CACHLY_JWT ']) {
      expect(istVariablenVerweis(w), w).toBe(true);
    }
  });
  it('ein Schluessel ist kein Verweis', () => {
    for (const w of ['cky_live_abc123', 'cky_trial_abc12345', '', 'abc$', 'eyJhbGciOi.x.y']) {
      expect(istVariablenVerweis(w), w).toBe(false);
    }
    expect(istVariablenVerweis(undefined)).toBe(false);
  });
});
