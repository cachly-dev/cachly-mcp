import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  EDITOR_FILES,
  buildServerEnv,
  buildMcpConfig,
  mergeMcpConfig,
  buildClaudeMdBlock,
  CLAUDE_MD_MARKER_START,
  CLAUDE_MD_MARKER_END,
  mcpAddBefehl,
} from '../index.js';
import { writeInstructions, anweisungsZeile } from '../index';
import { credentialsPath } from '../credentials.js';
import { existsSync, mkdirSync, readFileSync, rmSync, mkdtempSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';

/**
 * Regression tests for the one-step `setup` / `autopilot` config writer.
 *
 * These functions decide what lands in the user's editor config files — the
 * single most important correctness surface for activation. A bug here means a
 * user runs setup, sees "Brain is ready", and their editor silently never loads
 * the MCP server (or — worse — their other MCP servers get clobbered).
 *
 * Pure / fs-injected functions only: no real network, Redis, or disk required.
 */

const KEY = 'cky_live_testkey123';
const IID = '11111111-2222-3333-4444-555555555555';

// mergeMcpConfig takes an injected fsOps so we can simulate any on-disk config
// without touching the real filesystem.
function fsOpsFrom(files: Record<string, string>) {
  return {
    existsSync: (p: string) => p in files,
    readFile: (p: string) => Promise.resolve(files[p] ?? ''),
  };
}

describe('EDITOR_FILES', () => {
  it('maps every supported editor to its canonical config path', () => {
    expect(EDITOR_FILES.claude).toBe('.mcp.json');
    expect(EDITOR_FILES.cursor).toBe('.cursor/mcp.json');
    expect(EDITOR_FILES.windsurf).toBe('.windsurf/mcp.json');
    expect(EDITOR_FILES.copilot).toBe('.vscode/mcp.json');
    expect(EDITOR_FILES.continue).toBe('.continue/config.json');
    expect(EDITOR_FILES.cline).toBe('.vscode/mcp.json');
    expect(EDITOR_FILES.zed).toBe('.zed/settings.json');
  });

  it('covers all editors the setup wizard can detect', () => {
    // If setup detects an editor not in this map it falls back to .mcp.json,
    // which would land in the wrong place. Keep this list in sync with detection.
    for (const e of ['claude', 'cursor', 'windsurf', 'copilot', 'continue', 'cline', 'zed']) {
      expect(EDITOR_FILES[e], `missing mapping for ${e}`).toBeTruthy();
    }
  });
});

describe('buildServerEnv', () => {
  it('GROW-033: omits the JWT by default — always writes the instance id', () => {
    const env = buildServerEnv(KEY, IID);
    expect(env.CACHLY_JWT).toBeUndefined();
    expect(env.CACHLY_BRAIN_INSTANCE_ID).toBe(IID);
  });

  it('GROW-033: includes the JWT only when explicitly opted in (the global ~/.claude/mcp.json write)', () => {
    const env = buildServerEnv(KEY, IID, { includeApiKey: true });
    expect(env.CACHLY_JWT).toBe(KEY);
    expect(env.CACHLY_BRAIN_INSTANCE_ID).toBe(IID);
  });

  it('omits CACHLY_API_URL for the default cloud backend (clean configs)', () => {
    // API_URL defaults to https://api.cachly.dev in a fresh process — the env
    // should not bake in a redundant URL.
    const env = buildServerEnv(KEY, IID);
    expect(env.CACHLY_API_URL).toBeUndefined();
  });
});

describe('buildMcpConfig', () => {
  it('produces standard mcpServers shape for Claude/Cursor/etc.', () => {
    const cfg = JSON.parse(buildMcpConfig(KEY, IID, 'claude'));
    expect(cfg.mcpServers.cachly.command).toBe('npx');
    expect(cfg.mcpServers.cachly.args).toEqual(['-y', '@cachly-dev/mcp-server@latest']);
    expect(cfg.mcpServers.cachly.env.CACHLY_JWT).toBeUndefined();
    expect(cfg.mcpServers.cachly.env.CACHLY_BRAIN_INSTANCE_ID).toBe(IID);
  });

  it('produces Continue.dev experimental shape', () => {
    const cfg = JSON.parse(buildMcpConfig(KEY, IID, 'continue'));
    const servers = cfg.experimental.modelContextProtocolServers;
    expect(Array.isArray(servers)).toBe(true);
    expect(servers[0].transport.type).toBe('stdio');
    expect(servers[0].env.CACHLY_JWT).toBeUndefined();
    expect(servers[0].env.CACHLY_BRAIN_INSTANCE_ID).toBe(IID);
  });

  it('produces Zed context_servers shape', () => {
    const cfg = JSON.parse(buildMcpConfig(KEY, IID, 'zed'));
    expect(cfg.context_servers.cachly.command.path).toBe('npx');
    expect(cfg.context_servers.cachly.command.env.CACHLY_BRAIN_INSTANCE_ID).toBe(IID);
  });

  it('always emits valid JSON', () => {
    for (const e of ['claude', 'cursor', 'windsurf', 'copilot', 'continue', 'cline', 'zed']) {
      expect(() => JSON.parse(buildMcpConfig(KEY, IID, e)), `invalid JSON for ${e}`).not.toThrow();
    }
  });
});

describe('mergeMcpConfig', () => {
  const path = '/proj/.mcp.json';

  it('creates a fresh config when none exists — without the JWT (GROW-033)', async () => {
    const out = await mergeMcpConfig(path, KEY, IID, 'claude', fsOpsFrom({}));
    const cfg = JSON.parse(out);
    expect(cfg.mcpServers.cachly.env.CACHLY_JWT).toBeUndefined();
    expect(cfg.mcpServers.cachly.env.CACHLY_BRAIN_INSTANCE_ID).toBe(IID);
  });

  it('preserves OTHER MCP servers when adding cachly (the critical guarantee)', async () => {
    const existing = JSON.stringify({
      mcpServers: {
        filesystem: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem'] },
        github: { command: 'docker', args: ['run', 'ghcr.io/github/github-mcp-server'] },
      },
    });
    const out = await mergeMcpConfig(path, KEY, IID, 'claude', fsOpsFrom({ [path]: existing }));
    const cfg = JSON.parse(out);
    // cachly added…
    expect(cfg.mcpServers.cachly.env.CACHLY_BRAIN_INSTANCE_ID).toBe(IID);
    // …and the user's existing servers untouched.
    expect(cfg.mcpServers.filesystem).toBeTruthy();
    expect(cfg.mcpServers.github.command).toBe('docker');
  });

  it('replaces a stale cachly entry instead of duplicating it', async () => {
    const existing = JSON.stringify({
      mcpServers: { cachly: { command: 'npx', args: ['old'], env: { CACHLY_BRAIN_INSTANCE_ID: 'old_iid' } } },
    });
    const out = await mergeMcpConfig(path, KEY, IID, 'claude', fsOpsFrom({ [path]: existing }));
    const cfg = JSON.parse(out);
    expect(cfg.mcpServers.cachly.env.CACHLY_JWT).toBeUndefined();
    expect(cfg.mcpServers.cachly.env.CACHLY_BRAIN_INSTANCE_ID).toBe(IID);
    expect(Object.keys(cfg.mcpServers)).toEqual(['cachly']);
  });

  // GROW-033 BESTANDSSCHUTZ: a project file written before GROW-033 may still
  // carry the key in plaintext. Merging it must not just drop that key — it
  // has to land in the home credentials store first (resolveApiKey reads
  // that store), so nobody loses access when the project file goes secret-free.
  it('migrates a legacy plaintext key from an existing cachly entry to the home store, and drops it from the file', async () => {
    const heim = mkdtempSync(join(tmpdir(), 'cachly-setup-config-heim-'));
    try {
      const existing = JSON.stringify({
        mcpServers: { cachly: { command: 'npx', args: ['old'], env: { CACHLY_JWT: 'old_key', CACHLY_BRAIN_INSTANCE_ID: 'old_iid' } } },
      });
      const out = await mergeMcpConfig(path, KEY, IID, 'claude', fsOpsFrom({ [path]: existing }), { home: heim });
      const cfg = JSON.parse(out);
      expect(cfg.mcpServers.cachly.env.CACHLY_JWT).toBeUndefined();
      expect(JSON.stringify(cfg)).not.toContain('old_key');
      expect(readFileSync(credentialsPath({ home: heim }), 'utf-8')).toContain('old_key');
    } finally {
      rmSync(heim, { recursive: true, force: true });
    }
  });

  it('preserves unrelated top-level keys (e.g. editor settings)', async () => {
    const existing = JSON.stringify({ theme: 'dark', mcpServers: { other: { command: 'x' } } });
    const out = await mergeMcpConfig(path, KEY, IID, 'cursor', fsOpsFrom({ [path]: existing }));
    const cfg = JSON.parse(out);
    expect(cfg.theme).toBe('dark');
    expect(cfg.mcpServers.other).toBeTruthy();
  });

  it('falls back to a clean config when existing JSON is corrupt', async () => {
    const out = await mergeMcpConfig(path, KEY, IID, 'claude', fsOpsFrom({ [path]: '{ not valid json ::: ' }));
    // Must still yield a usable cachly config rather than throwing.
    const cfg = JSON.parse(out);
    expect(cfg.mcpServers.cachly.env.CACHLY_JWT).toBeUndefined();
    expect(cfg.mcpServers.cachly.env.CACHLY_BRAIN_INSTANCE_ID).toBe(IID);
  });

  it('merges Continue.dev configs without dropping other MCP servers', async () => {
    const existing = JSON.stringify({
      models: [{ title: 'gpt' }],
      experimental: {
        modelContextProtocolServers: [
          { transport: { type: 'stdio', command: 'other' }, env: { SOMETHING: '1' } },
        ],
      },
    });
    const out = await mergeMcpConfig('/proj/.continue/config.json', KEY, IID, 'continue', fsOpsFrom({ '/proj/.continue/config.json': existing }));
    const cfg = JSON.parse(out);
    expect(cfg.models).toEqual([{ title: 'gpt' }]); // unrelated config preserved
    const servers = cfg.experimental.modelContextProtocolServers;
    // the non-cachly server stays, cachly is appended, and nobody carries a JWT (GROW-033)
    expect(servers.some((s: { env?: Record<string, string> }) => s.env?.SOMETHING === '1')).toBe(true);
    expect(servers.some((s: { env?: Record<string, string> }) => s.env?.CACHLY_BRAIN_INSTANCE_ID === IID)).toBe(true);
    expect(servers.every((s: { env?: Record<string, string> }) => !s.env?.CACHLY_JWT)).toBe(true);
  });

  it('replaces an existing cachly entry in Continue.dev (no duplicates), and migrates its legacy key (GROW-033)', async () => {
    const heim = mkdtempSync(join(tmpdir(), 'cachly-setup-config-heim-'));
    try {
      const existing = JSON.stringify({
        experimental: {
          modelContextProtocolServers: [
            { transport: { type: 'stdio', command: 'npx' }, env: { CACHLY_JWT: 'old', CACHLY_BRAIN_INSTANCE_ID: 'old' } },
          ],
        },
      });
      const out = await mergeMcpConfig('/p/config.json', KEY, IID, 'continue', fsOpsFrom({ '/p/config.json': existing }), { home: heim });
      const servers = JSON.parse(out).experimental.modelContextProtocolServers;
      const cachlyServers = servers.filter((s: { env?: Record<string, string> }) => s.env?.CACHLY_BRAIN_INSTANCE_ID === IID);
      expect(cachlyServers).toHaveLength(1);
      expect(cachlyServers[0].env.CACHLY_JWT).toBeUndefined();
      expect(readFileSync(credentialsPath({ home: heim }), 'utf-8')).toContain('old');
    } finally {
      rmSync(heim, { recursive: true, force: true });
    }
  });

  it('merges Zed context_servers without touching other settings', async () => {
    const existing = JSON.stringify({ theme: 'One Dark', context_servers: { someOther: { command: { path: 'x' } } } });
    const out = await mergeMcpConfig('/p/.zed/settings.json', KEY, IID, 'zed', fsOpsFrom({ '/p/.zed/settings.json': existing }));
    const cfg = JSON.parse(out);
    expect(cfg.theme).toBe('One Dark');
    expect(cfg.context_servers.someOther).toBeTruthy();
    expect(cfg.context_servers.cachly.command.env.CACHLY_JWT).toBeUndefined();
    expect(cfg.context_servers.cachly.command.env.CACHLY_BRAIN_INSTANCE_ID).toBe(IID);
  });

  it('always emits valid JSON for every editor with a pre-existing config', async () => {
    const existing = JSON.stringify({ mcpServers: { a: { command: 'a' } } });
    for (const e of ['claude', 'cursor', 'windsurf', 'copilot', 'cline']) {
      const out = await mergeMcpConfig(path, KEY, IID, e, fsOpsFrom({ [path]: existing }));
      expect(() => JSON.parse(out), `invalid JSON for ${e}`).not.toThrow();
    }
  });
});

describe('buildClaudeMdBlock', () => {
  it('embeds the instance id and is wrapped in idempotency markers', () => {
    const block = buildClaudeMdBlock(IID);
    expect(block).toContain(IID);
    expect(block).toContain(CLAUDE_MD_MARKER_START);
    expect(block).toContain(CLAUDE_MD_MARKER_END);
  });

  it('documents the mandatory session lifecycle tools', () => {
    const block = buildClaudeMdBlock(IID);
    for (const tool of ['session_start', 'smart_recall', 'learn_from_attempts', 'session_end', 'causal_trace', 'brain_predict']) {
      expect(block, `CLAUDE.md should instruct the AI to use ${tool}`).toContain(tool);
    }
  });

  it('is stable across calls with the same instance (idempotent replacement)', () => {
    expect(buildClaudeMdBlock(IID)).toBe(buildClaudeMdBlock(IID));
  });
});

describe('writeInstructions', () => {
  const tmp = resolve(__dirname, '../../../tmp-test-instructions');
  const files = [
    'CLAUDE.md',
    'AGENTS.md',
    '.github/copilot-instructions.md',
  ];
  const instanceId = 'test-instance-123';

  beforeAll(() => {
    rmSync(tmp, { recursive: true, force: true });
  });
  afterAll(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it('writes the brain protocol block to all instruction files', async () => {
    const result = await writeInstructions(tmp, instanceId);
    for (const file of files) {
      const path = resolve(tmp, file);
      expect(existsSync(path)).toBe(true);
      const content = readFileSync(path, 'utf-8');
      expect(content).toContain('Cachly AI Brain');
      expect(content).toContain(instanceId);
      expect(result[path]).toMatch(/written|appended|updated/);
    }
  });

  // JetBrains AI Assistant: Projektregel nur in JetBrains-Projekten (.idea/).
  it('writes .aiassistant/rules/cachly.md only when the project has .idea/', async () => {
    const ohne = resolve(tmp, 'ohne-idea');
    await writeInstructions(ohne, instanceId);
    expect(existsSync(resolve(ohne, '.aiassistant'))).toBe(false);

    const mit = resolve(tmp, 'mit-idea');
    mkdirSync(resolve(mit, '.idea'), { recursive: true });
    const result = await writeInstructions(mit, instanceId);
    const regel = resolve(mit, '.aiassistant', 'rules', 'cachly.md');
    expect(result[regel]).toBe('written');
    expect(readFileSync(regel, 'utf-8')).toContain(instanceId);
    // Zweiter Lauf: Marker ersetzt, nicht doppelt angehaengt.
    expect((await writeInstructions(mit, instanceId))[regel]).toBe('unchanged');
    expect(readFileSync(regel, 'utf-8').split(CLAUDE_MD_MARKER_START).length).toBe(2);
  });

  // Kundenweg-Test 12.11.2026: der erste init-Lauf legte rund 10 Dateien an.
  // Mit Editor entsteht nur dessen Anweisungsdatei.
  const sechs = [
    'CLAUDE.md', 'AGENTS.md', '.github/copilot-instructions.md',
    '.cursor/rules/cachly.mdc', '.windsurfrules', '.clinerules',
  ];
  const leerHeim = resolve(tmp, 'leer-heim');
  const neueDateien = (p: string) => sechs.filter((f) => existsSync(resolve(p, f)));

  it('init --editor claude: in einem leeren Projekt nur CLAUDE.md', async () => {
    mkdirSync(leerHeim, { recursive: true });
    const p = resolve(tmp, 'nur-claude');
    await writeInstructions(p, instanceId, leerHeim, 'claude');
    expect(neueDateien(p)).toEqual(['CLAUDE.md']);
  });

  it('init --editor cursor: nur die Cursor-Regel', async () => {
    const p = resolve(tmp, 'nur-cursor');
    await writeInstructions(p, instanceId, leerHeim, 'cursor');
    expect(neueDateien(p)).toEqual(['.cursor/rules/cachly.mdc']);
  });

  it('init haelt vorhandene Dateien anderer Editoren aktuell und folgt deren Ordnern', async () => {
    const p = resolve(tmp, 'gemischt');
    mkdirSync(resolve(p, '.cursor'), { recursive: true });
    writeFileSync(resolve(p, 'AGENTS.md'), '# Eigene Regeln\n');
    const r = await writeInstructions(p, instanceId, leerHeim, 'claude');
    expect(neueDateien(p).sort()).toEqual(['.cursor/rules/cachly.mdc', 'AGENTS.md', 'CLAUDE.md']);
    expect(r[resolve(p, 'AGENTS.md')]).toBe('appended');
    expect(readFileSync(resolve(p, 'AGENTS.md'), 'utf-8')).toContain('# Eigene Regeln');
  });

  it('ohne Editor (setup, autopilot, --all-editors) bleibt es bei allen sechs', async () => {
    const p = resolve(tmp, 'alle');
    await writeInstructions(p, instanceId, leerHeim);
    expect(neueDateien(p)).toEqual(sechs);
  });
});

// Befund 19.10.2026: kein fremdes Konto rief je smart_recall. Die Regel muss dort
// liegen, wo der Client sie liest: Gemini CLI liest GEMINI.md, Junie .junie/guidelines.md.
describe('writeInstructions — Gemini CLI und Junie', () => {
  const wurzel = resolve(__dirname, '../../../tmp-test-instructions-gj');
  const id = 'test-instance-456';
  const leer = resolve(wurzel, 'leer-heim');
  beforeAll(() => { rmSync(wurzel, { recursive: true, force: true }); mkdirSync(leer, { recursive: true }); });
  afterAll(() => { rmSync(wurzel, { recursive: true, force: true }); });

  it('schreibt weder GEMINI.md noch .junie, wo beides nicht benutzt wird', async () => {
    const p = resolve(wurzel, 'nichts');
    await writeInstructions(p, id, leer);
    expect(existsSync(resolve(p, 'GEMINI.md'))).toBe(false);
    expect(existsSync(resolve(p, '.junie'))).toBe(false);
  });

  it('schreibt GEMINI.md mit smart_recall, wenn das Projekt .gemini/ hat', async () => {
    const p = resolve(wurzel, 'mit-gemini');
    mkdirSync(resolve(p, '.gemini'), { recursive: true });
    const r = await writeInstructions(p, id, leer);
    const datei = resolve(p, 'GEMINI.md');
    expect(r[datei]).toBe('written');
    expect(readFileSync(datei, 'utf-8')).toContain('smart_recall(instance_id="' + id + '"');
  });

  it('schreibt .continue/rules/cachly.md mit alwaysApply, wenn Continue benutzt wird — sonst nicht', async () => {
    const ohne = resolve(wurzel, 'ohne-continue');
    await writeInstructions(ohne, id, leer);
    expect(existsSync(resolve(ohne, '.continue'))).toBe(false);

    const heim = resolve(wurzel, 'heim-mit-continue');
    mkdirSync(resolve(heim, '.continue'), { recursive: true });
    const p = resolve(wurzel, 'mit-continue');
    const r = await writeInstructions(p, id, heim);
    const datei = resolve(p, '.continue', 'rules', 'cachly.md');
    expect(r[datei]).toBe('written');
    const text = readFileSync(datei, 'utf-8');
    expect(text.startsWith('---\nname: cachly AI Brain\n')).toBe(true);
    expect(text).toContain('alwaysApply: true');
    expect(text).toContain('smart_recall(instance_id="' + id + '"');
  });

  it('Zed: eine vorhandene .rules oder .cursorrules bekommt den Block, eine neue entsteht nicht (03.11.2026)', async () => {
    // Zed liest nur die ERSTE Datei: .rules vor .cursorrules vor .windsurfrules.
    const ohne = resolve(wurzel, 'zed-ohne');
    await writeInstructions(ohne, id, leer);
    expect(existsSync(resolve(ohne, '.rules'))).toBe(false);
    expect(existsSync(resolve(ohne, '.cursorrules'))).toBe(false);

    const p = resolve(wurzel, 'zed-mit');
    mkdirSync(p, { recursive: true });
    writeFileSync(resolve(p, '.rules'), 'Always use tabs.\n');
    writeFileSync(resolve(p, '.cursorrules'), 'Prefer small functions.\n');
    const r = await writeInstructions(p, id, leer);
    for (const name of ['.rules', '.cursorrules']) {
      const datei = resolve(p, name);
      expect(r[datei], name).toBe('appended');
      const text = readFileSync(datei, 'utf-8');
      expect(text, name).toContain(name === '.rules' ? 'Always use tabs.' : 'Prefer small functions.');
      expect(text, name).toContain('smart_recall(instance_id="' + id + '"');
    }
  });

  it('schreibt GEMINI.md auch, wenn nur der Heimordner .gemini/ hat', async () => {
    const heim = resolve(wurzel, 'heim-mit-gemini');
    mkdirSync(resolve(heim, '.gemini'), { recursive: true });
    const p = resolve(wurzel, 'heim-projekt');
    await writeInstructions(p, id, heim);
    expect(existsSync(resolve(p, 'GEMINI.md'))).toBe(true);
  });

  it('schreibt .junie/guidelines.md, wenn das Projekt .junie/ hat', async () => {
    const p = resolve(wurzel, 'mit-junie');
    mkdirSync(resolve(p, '.junie'), { recursive: true });
    const r = await writeInstructions(p, id, leer);
    const datei = resolve(p, '.junie', 'guidelines.md');
    expect(r[datei]).toBe('written');
    expect(readFileSync(datei, 'utf-8')).toContain('smart_recall');
  });

  it('fremder Text in GEMINI.md bleibt, unser Block wird nur angehaengt und dann ersetzt', async () => {
    const p = resolve(wurzel, 'fremd');
    mkdirSync(resolve(p, '.gemini'), { recursive: true });
    writeFileSync(resolve(p, "GEMINI.md"), '# Meine Regeln\nNiemals Tabs.\n');
    const datei = resolve(p, 'GEMINI.md');
    expect((await writeInstructions(p, id, leer))[datei]).toBe('appended');
    expect((await writeInstructions(p, id, leer))[datei]).toBe('unchanged');
    const text = readFileSync(datei, 'utf-8');
    expect(text.startsWith('# Meine Regeln\nNiemals Tabs.')).toBe(true);
    expect(text.split(CLAUDE_MD_MARKER_START).length).toBe(2);
  });

  it('ein Schreibfehler bricht nicht ab: er wird gemeldet, die uebrigen Dateien entstehen', async () => {
    const p = resolve(wurzel, 'kaputt');
    // CLAUDE.md ist ein Ordner: Schreiben scheitert.
    mkdirSync(resolve(p, 'CLAUDE.md'), { recursive: true });
    const r = await writeInstructions(p, id, leer);
    expect(r[resolve(p, 'CLAUDE.md')]).toMatch(/^failed:/);
    expect(r[resolve(p, 'AGENTS.md')]).toBe('written');
    expect(anweisungsZeile('CLAUDE.md', r[resolve(p, 'CLAUDE.md')])).toContain('Could not write CLAUDE.md');
  });
});

// Codex und Gemini lesen .mcp.json nie. `init --editor codex|gemini` nennt
// deshalb deren eigene `mcp add`-Zeile (Quellen am Kopf von mcpAddBefehl).
describe('mcpAddBefehl — Codex and Gemini register the server themselves', () => {
  const env = { CACHLY_BRAIN_INSTANCE_ID: '8e03addd-a2d9-406e-bcbb-d6d8c938a3d0' };

  it('codex: --env per pair, the server command after --', () => {
    expect(mcpAddBefehl('codex', env)?.befehl).toBe(
      'codex mcp add cachly --env CACHLY_BRAIN_INSTANCE_ID=8e03addd-a2d9-406e-bcbb-d6d8c938a3d0 -- npx -y @cachly-dev/mcp-server@latest',
    );
  });

  it('gemini: project scope, npx keeps -y because it comes after --', () => {
    expect(mcpAddBefehl('gemini', env)?.befehl).toBe(
      'gemini mcp add -s project -e CACHLY_BRAIN_INSTANCE_ID=8e03addd-a2d9-406e-bcbb-d6d8c938a3d0 cachly npx -- -y @cachly-dev/mcp-server@latest',
    );
  });

  it('grok: npx.cmd on Windows, because plain npx hung in grok mcp doctor (02.12.2026)', () => {
    // editor-mcp-eintrag.ts schreibt unter Windows schon npx.cmd in .grok/config.toml.
    // Die Ausweichzeile fuer eine nicht umschreibbare Datei muss dasselbe nennen.
    expect(mcpAddBefehl('grok', env, 'win32')?.befehl).toBe(
      'grok mcp add --scope project -e CACHLY_BRAIN_INSTANCE_ID=8e03addd-a2d9-406e-bcbb-d6d8c938a3d0 cachly -- npx.cmd -y @cachly-dev/mcp-server@latest',
    );
    expect(mcpAddBefehl('grok', env, 'linux')?.befehl).toBe(
      'grok mcp add --scope project -e CACHLY_BRAIN_INSTANCE_ID=8e03addd-a2d9-406e-bcbb-d6d8c938a3d0 cachly -- npx -y @cachly-dev/mcp-server@latest',
    );
  });

  it('no key in either line, and every other editor keeps its config file', () => {
    const serverEnv = buildServerEnv('cky_live_geheim', 'iid-1');
    for (const editor of ['codex', 'gemini']) {
      expect(mcpAddBefehl(editor, serverEnv)?.befehl).not.toContain('cky_live_geheim');
    }
    for (const editor of Object.keys(EDITOR_FILES)) expect(mcpAddBefehl(editor, env)).toBeNull();
  });
});
