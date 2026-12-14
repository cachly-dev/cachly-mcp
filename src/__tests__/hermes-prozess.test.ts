import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { parse } from 'yaml';

/*
 * `init --client hermes` als echter Prozess, dann `doctor` und `uninstall`.
 * Eigener Heim-, Temp- und Hermes-Ordner; alle Anfragen gehen an 127.0.0.1.
 */

const hier = dirname(fileURLToPath(import.meta.url));
const einstieg = join(hier, '..', 'index.ts');
const tsxCli = createRequire(import.meta.url).resolve('tsx/cli');

const SCHLUESSEL = 'cky_live_hermesprozess000000000000000';
const INSTANZ = '44444444-5555-6666-7777-888888888888';
const ORIGINAL = '# meine Hermes-Datei\nmodel:\n  default: x  # bleibt\nmcp_servers:\n  fs:\n    command: npx   # fremd\n';

describe('init --client hermes als echter Prozess', () => {
  let wurzel = '';
  let heim = '';
  let projekt = '';
  let hermes = '';
  let tmpKind = '';
  let url = '';
  let server: Server;

  async function starte(args: string[]): Promise<{ code: number | null; ausgabe: string }> {
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (v === undefined || /^path$/i.test(k) || /^CACHLY_/.test(k)) continue;
      env[k] = v;
    }
    Object.assign(env, {
      PATH: '', HOME: heim, USERPROFILE: heim, APPDATA: heim, LOCALAPPDATA: join(heim, 'AppData', 'Local'),
      HERMES_HOME: hermes, TMPDIR: tmpKind, TEMP: tmpKind, TMP: tmpKind,
      CACHLY_API_URL: url, CACHLY_AUTO_INDEX: 'false', CACHLY_NO_TELEMETRY: '1',
    });
    const kind = spawn(process.execPath, [tsxCli, einstieg, ...args], { env, cwd: projekt, stdio: ['pipe', 'pipe', 'pipe'] });
    let ausgabe = '';
    kind.stdout.on('data', (d) => { ausgabe += d; });
    kind.stderr.on('data', (d) => { ausgabe += d; });
    kind.stdin.end();
    const code = await new Promise<number | null>((r) => kind.on('close', r));
    return { code, ausgabe };
  }

  beforeAll(async () => {
    // Geraete-Anmeldung und eine laufende Instanz: genug fuer `autopilot`.
    server = createServer((req, res) => {
      req.on('data', () => { /* ohne Belang */ });
      req.on('end', () => {
        const pfad = (req.url ?? '').split('?')[0];
        const antwort = pfad === '/auth/device'
          ? { device_code: 'dc', user_code: 'CODE', verification_uri: 'http://127.0.0.1:9/device', interval: 0 }
          : pfad === '/auth/device/token'
            ? { access_token: SCHLUESSEL, token_type: 'api_key' }
            : pfad === '/api/v1/instances'
              ? { data: [{ id: INSTANZ, name: 'test', status: 'running', tier: 'free', region: 'eu' }] }
              : {};
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(antwort));
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    wurzel = mkdtempSync(join(tmpdir(), 'cachly-hermes-prozess-'));
    heim = join(wurzel, 'heim');
    projekt = join(wurzel, 'projekt');
    hermes = join(wurzel, 'hermes-home');
    tmpKind = join(wurzel, 'tmp');
    for (const d of [heim, projekt, hermes, tmpKind]) mkdirSync(d, { recursive: true });
    writeFileSync(join(hermes, 'config.yaml'), ORIGINAL);
    writeFileSync(join(projekt, '.hermes.md'), '# Projektregeln\n');
  });

  afterAll(async () => {
    await new Promise<void>((r) => server.close(() => r()));
    rmSync(wurzel, { recursive: true, force: true });
  });

  const config = () => readFileSync(join(hermes, 'config.yaml'), 'utf8');

  it('schreibt Eintrag, Skill und Regeln; die fremde Zeile bleibt', async () => {
    const r = await starte(['init', '--client', 'hermes', '--instance-id', INSTANZ, '--api-key', SCHLUESSEL]);
    expect(r.code, r.ausgabe).toBe(0);
    expect(config()).toContain('command: npx   # fremd');
    expect(config().startsWith('# meine Hermes-Datei\n')).toBe(true);
    const d = parse(config());
    expect(d.mcp_servers.cachly.env.CACHLY_BRAIN_INSTANCE_ID).toBe(INSTANZ);
    expect(d.mcp_servers.cachly.args).toEqual(['-y', '@cachly-dev/mcp-server@latest']);
    expect(config()).not.toContain(SCHLUESSEL);
    expect(existsSync(join(hermes, 'skills', 'cachly-memory', 'SKILL.md'))).toBe(true);
    expect(readFileSync(join(projekt, 'AGENTS.md'), 'utf8')).toContain(INSTANZ);
    expect(readFileSync(join(projekt, '.hermes.md'), 'utf8')).toContain(INSTANZ);
    expect(existsSync(join(projekt, '.mcp.json'))).toBe(false);
    expect(readFileSync(join(heim, '.cachly', 'credentials.json'), 'utf8')).toContain(SCHLUESSEL);
    expect(r.ausgabe).toContain('hermes mcp test cachly');
  }, 60_000);

  it('zweiter Lauf aendert nichts, --editor hermes ist dasselbe', async () => {
    const vorher = config();
    const sicherungen = readdirSync(hermes).length;
    const r = await starte(['init', '--editor', 'hermes', '--instance-id', INSTANZ, '--api-key', SCHLUESSEL]);
    expect(r.code, r.ausgabe).toBe(0);
    expect(r.ausgabe).toContain('Already configured');
    expect(config()).toBe(vorher);
    expect(readdirSync(hermes).length).toBe(sicherungen);
  }, 60_000);

  it('doctor nennt Hermes', async () => {
    const r = await starte(['doctor']);
    expect(r.ausgabe).toContain('Hermes Agent');
    expect(r.ausgabe).toContain('cachly is registered in');
  }, 60_000);

  it('uninstall ohne --global laesst Hermes stehen und sagt es', async () => {
    const r = await starte(['uninstall', '--yes']);
    expect(config()).toContain('@cachly-dev/mcp-server');
    expect(r.ausgabe).toContain('uninstall --global');
  }, 60_000);

  it('uninstall --global stellt die config.yaml Byte fuer Byte wieder her', async () => {
    const r = await starte(['uninstall', '--global', '--yes']);
    expect(config(), r.ausgabe).toBe(ORIGINAL);
    expect(existsSync(join(hermes, 'skills', 'cachly-memory', 'SKILL.md'))).toBe(false);
  }, 60_000);

  it('init --editor claude laesst Hermes in Ruhe', async () => {
    const r = await starte(['init', '--editor', 'claude', '--instance-id', INSTANZ, '--api-key', SCHLUESSEL]);
    expect(r.code, r.ausgabe).toBe(0);
    expect(config()).toBe(ORIGINAL);
  }, 60_000);

  it('init ohne --client erkennt Hermes am Ordner: Claude Code und Hermes', async () => {
    const r = await starte(['init', '--instance-id', INSTANZ, '--api-key', SCHLUESSEL]);
    expect(r.code, r.ausgabe).toBe(0);
    expect(r.ausgabe).toContain('Hermes Agent found');
    expect(existsSync(join(projekt, '.mcp.json'))).toBe(true);
    expect(parse(config()).mcp_servers.cachly.env.CACHLY_BRAIN_INSTANCE_ID).toBe(INSTANZ);
    expect(config()).toContain('command: npx   # fremd');
    const zurueck = await starte(['uninstall', '--global', '--yes']);
    expect(config(), zurueck.ausgabe).toBe(ORIGINAL);
  }, 60_000);

  it('autopilot erkennt Hermes am Ordner und richtet es mit ein; --no-skill laesst den Skill weg', async () => {
    const r = await starte(['autopilot', '--no-skill']);
    expect(r.code, r.ausgabe).toBe(0);
    expect(r.ausgabe).toContain('Hermes Agent');
    expect(config()).toContain('command: npx   # fremd');
    expect(parse(config()).mcp_servers.cachly.env.CACHLY_BRAIN_INSTANCE_ID).toBe(INSTANZ);
    expect(existsSync(join(hermes, 'skills', 'cachly-memory', 'SKILL.md'))).toBe(false);
    // Die allgemeine Schleife fuer .mcp.json darf Hermes nicht als Editor behandeln.
    expect(r.ausgabe).not.toContain('Could not write');
  }, 60_000);
});
