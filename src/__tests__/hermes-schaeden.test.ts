import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { parse } from 'yaml';
import { installHermesMcp, ohneHermesMcpEintrag, setzeHermesMcpEintrag } from '../hermes.js';
import { fuehreAus, plane } from '../uninstall.js';

/*
 * Schaeden aus den Livetests vom 14.12.2026 (MCP 0.14.53, echtes Hermes):
 * jeder Test hier war vor der Reparatur rot.
 */

const ENV = { CACHLY_BRAIN_INSTANCE_ID: 'inst-neu' };
const ordner: string[] = [];
const neuerOrdner = (): string => { const o = mkdtempSync(join(tmpdir(), 'cachly-hschaden-')); ordner.push(o); return o; };
afterEach(() => { for (const o of ordner.splice(0)) rmSync(o, { recursive: true, force: true }); });

const EIGENE = 'model:\n  default: x  # bleibt\nmcp_servers:\n  fs:\n    command: npx\n';

/** uninstall --global, nur ueber den Hermes-Ordner `h`. */
function baueAb(h: string) {
  const leer = neuerOrdner();
  const plan = plane({ projekt: leer, heim: leer, tmp: leer, hermesHome: h });
  return { plan, zeilen: fuehreAus(plan.funde) };
}

describe('Besitzer und Rechte der config.yaml bleiben', () => {
  it.skipIf(process.platform === 'win32')('0640 bleibt 0640: beim Schreiben, beim zweiten Lauf und beim Entfernen', async () => {
    const h = neuerOrdner();
    const datei = join(h, 'config.yaml');
    writeFileSync(datei, EIGENE);
    chmodSync(datei, 0o640);
    await installHermesMcp(h, ENV);
    expect(statSync(datei).mode & 0o777).toBe(0o640);
    await installHermesMcp(h, ENV);
    expect(statSync(datei).mode & 0o777).toBe(0o640);
    baueAb(h);
    expect(statSync(datei).mode & 0o777).toBe(0o640);
  });
});

describe('uninstall sichert die alte Datei', () => {
  it('Sicherung mit dem Inhalt von vorher, Zeile nennt sie', async () => {
    const h = neuerOrdner();
    writeFileSync(join(h, 'config.yaml'), EIGENE);
    await installHermesMcp(h, ENV);
    const vorher = readFileSync(join(h, 'config.yaml'), 'utf8');
    const { zeilen } = baueAb(h);
    const z = zeilen.find((x) => x.fund.pfad.endsWith('config.yaml') && x.status === 'entfernt')!;
    expect(z.sicherung, 'keine Sicherung gemeldet').toBeTruthy();
    expect(readFileSync(z.sicherung!, 'utf8')).toBe(vorher);
    expect(readdirSync(h).filter((n) => n.includes('cachly-tmp'))).toEqual([]);
  });
});

describe('uninstall behaelt Kommentare', () => {
  const PARK = [
    '    # geparkter Server, nicht loeschen:',
    '      # parked:',
    '      #   command: npx',
    '',
    '      #   args: [x]',
    '',
  ].join('\n');

  it.each([
    ['am Dateiende', `mcp_servers:\n  fs:\n    command: x\n`, PARK],
    ['direkt unter mcp_servers', 'mcp_servers:\n', `${PARK}  fs:\n    command: x\n`],
  ])('tiefer eingerueckte Kommentare %s: Byte fuer Byte wie vorher', (_n, kopf, rest) => {
    const original = kopf + rest;
    const r = setzeHermesMcpEintrag(original, ENV);
    if (r.art !== 'geaendert') throw new Error(r.art);
    expect(ohneHermesMcpEintrag(r.text)).toEqual({ text: original });
  });

  it('Kommentare zwischen und hinter den Zeilen des cachly-Blocks bleiben', () => {
    const alt = [
      'mcp_servers:',
      '  cachly:',
      '    command: npx',
      '    # warum -y',
      '    args: [-y, "@cachly-dev/mcp-server@latest"]',
      '# ganz links',
      '    env:',
      '      CACHLY_BRAIN_INSTANCE_ID: x',
      '      # HTTPS_PROXY: spaeter',
      '  fs:',
      '    command: x',
      '',
    ].join('\n');
    const r = ohneHermesMcpEintrag(alt);
    expect(r).toEqual({ text: 'mcp_servers:\n    # warum -y\n# ganz links\n      # HTTPS_PROXY: spaeter\n  fs:\n    command: x\n' });
  });
});

describe('uninstall laesst Dateien ohne UTF-8 in Ruhe', () => {
  it('Latin-1-Umlaut: Bytes unveraendert, als Handarbeit gemeldet', async () => {
    const h = neuerOrdner();
    const datei = join(h, 'config.yaml');
    writeFileSync(datei, EIGENE);
    await installHermesMcp(h, ENV);
    const latin1 = Buffer.concat([readFileSync(datei), Buffer.from('# gr'), Buffer.from([0xfc]), Buffer.from('n\n')]);
    writeFileSync(datei, latin1);
    const { plan } = baueAb(h);
    expect(readFileSync(datei).equals(latin1), 'Datei wurde umgeschrieben').toBe(true);
    expect(plan.vonHand.map((v) => v.text).join(' ')).toContain('UTF-8');
  });

  it('dasselbe fuer eine Anweisungsdatei im Projekt', () => {
    const projekt = neuerOrdner();
    const datei = join(projekt, 'AGENTS.md');
    const roh = Buffer.concat([
      Buffer.from('gr'), Buffer.from([0xfc]), Buffer.from('n\n\n<!-- cachly-brain-start -->\nx\n<!-- cachly-brain-end -->\n'),
    ]);
    writeFileSync(datei, roh);
    const leer = neuerOrdner();
    const zeilen = fuehreAus(plane({ projekt, heim: leer, tmp: leer }).funde);
    expect(readFileSync(datei).equals(roh)).toBe(true);
    expect(zeilen.find((z) => z.fund.pfad === datei)?.grund ?? '').toContain('UTF-8');
  });
});

describe('Zeilenenden nur CR (Hermes liest sie, das Paket yaml nicht)', () => {
  const CR = '# meine Datei\rmcp_servers:\r  fs:\r    command: x\r';

  it('init schreibt nichts, statt ein zweites mcp_servers anzuhaengen', async () => {
    const h = neuerOrdner();
    writeFileSync(join(h, 'config.yaml'), CR);
    const r = await installHermesMcp(h, ENV);
    expect(r.status).toBe('skipped');
    expect(r.grund).toContain('CR');
    expect(readFileSync(join(h, 'config.yaml'), 'utf8')).toBe(CR);
  });

  it('uninstall meldet sie, wenn cachly darin steht', () => {
    const r = ohneHermesMcpEintrag('mcp_servers:\r  cachly:\r    command: npx\r');
    expect(r && 'grund' in r && r.grund).toContain('CR');
  });
});

describe('config.yaml als Verknuepfung', () => {
  // Unter Windows brauchen Datei-Verknuepfungen Sonderrechte; die CI laeuft unter Linux.
  it.skipIf(process.platform === 'win32')('uninstall findet den Eintrag, die Verknuepfung bleibt', async () => {
    const h = neuerOrdner();
    const ziel = join(neuerOrdner(), 'echte.yaml');
    writeFileSync(ziel, EIGENE);
    symlinkSync(ziel, join(h, 'config.yaml'));
    await installHermesMcp(h, ENV);
    const { zeilen } = baueAb(h);
    expect(zeilen.filter((z) => z.status === 'uebersprungen' && z.fund.aktion !== 'melden')).toEqual([]);
    expect(lstatSync(join(h, 'config.yaml')).isSymbolicLink()).toBe(true);
    expect(readFileSync(ziel, 'utf8')).toBe(EIGENE);
  });
});

describe('connect_timeout ist in Hermes abgekuendigt', () => {
  it('ein neuer Eintrag setzt es nicht', () => {
    const r = setzeHermesMcpEintrag('', ENV);
    expect(r.art === 'geaendert' && r.text).not.toContain('connect_timeout');
  });

  const ALT = (zeile: string, env = '      CACHLY_AUTO_INDEX: "false"\n') => `mcp_servers:\n  cachly:\n    command: "npx"\n    args: ["-y", "@cachly-dev/mcp-server@latest"]\n${zeile}\n    env:\n${env}      CACHLY_BRAIN_INSTANCE_ID: "inst-neu"\n`;

  it('die von 0.14.53 geschriebene Zeile geht beim naechsten init weg', () => {
    const r = setzeHermesMcpEintrag(ALT('    connect_timeout: 90'), ENV);
    if (r.art !== 'geaendert') throw new Error(r.art);
    expect(r.text).toBe(ALT('    connect_timeout: 90').replace('    connect_timeout: 90\n', ''));
  });

  it('ein Eintrag aus 0.14.53 bekommt beim naechsten init auch den abgeschalteten Auto-Index', () => {
    const r = setzeHermesMcpEintrag(ALT('    connect_timeout: 90', ''), ENV);
    if (r.art !== 'geaendert') throw new Error(r.art);
    expect(r.text).toContain('CACHLY_AUTO_INDEX: "false"');
    expect(r.text).not.toContain('connect_timeout');
  });

  it.each(['    connect_timeout: 120', '    connect_timeout: 90  # mein Wert'])('ein eigener Wert bleibt: %s', (zeile) => {
    expect(setzeHermesMcpEintrag(ALT(zeile), ENV)).toEqual({ art: 'unveraendert', aus: false });
  });
});

/* ── Als echter Prozess ───────────────────────────────────────────────────── */

const hier = dirname(fileURLToPath(import.meta.url));
const einstieg = join(hier, '..', 'index.ts');
const tsxCli = createRequire(import.meta.url).resolve('tsx/cli');
const SCHLUESSEL = 'cky_live_hermesschaden0000000000000000';
const INSTANZ = '44444444-5555-6666-7777-888888888888';

describe('Hermes: Meldungen und Ziel als echter Prozess', () => {
  let url = '';
  let server: Server;
  let heim = '';
  let projekt = '';
  let hermes = '';
  let tmpKind = '';
  let wurzel = '';

  beforeAll(async () => {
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
  });
  afterAll(async () => { await new Promise<void>((r) => server.close(() => r())); });

  beforeEach(() => {
    wurzel = mkdtempSync(join(tmpdir(), 'cachly-hschaden-prozess-'));
    ordner.push(wurzel);
    [heim, projekt, hermes, tmpKind] = ['heim', 'projekt', 'hermes-home', 'tmp'].map((n) => {
      const d = join(wurzel, n);
      mkdirSync(d, { recursive: true });
      return d;
    }) as [string, string, string, string];
  });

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

  const init = () => starte(['init', '--client', 'hermes', '--instance-id', INSTANZ, '--api-key', SCHLUESSEL]);

  it('kaputte config.yaml: Exit 1, kein "configured", Datei unveraendert', async () => {
    writeFileSync(join(hermes, 'config.yaml'), 'mcp_servers:\n  a: [1\n');
    const r = await init();
    expect(r.code, r.ausgabe).toBe(1);
    expect(r.ausgabe).not.toContain('Brain configured');
    expect(r.ausgabe).toContain('NOT configured');
    expect(readFileSync(join(hermes, 'config.yaml'), 'utf8')).toBe('mcp_servers:\n  a: [1\n');
  }, 60_000);

  it.each([
    ['in Klammern', 'mcp_servers: {fs: {command: x}}\n'],
    ['als Anker und Verweis', 'x: &s {fs: {command: a}}\nmcp_servers: *s\n'],
    ['per <<: eingemischt', 'base: &b\n  mcp_servers:\n    fs: {command: x}\n<<: *b\n'],
  ])('mcp_servers %s: kein Block mit zweitem mcp_servers zum Einfuegen', async (_n, inhalt) => {
    writeFileSync(join(hermes, 'config.yaml'), inhalt);
    const r = await init();
    expect(r.ausgabe).not.toMatch(/^\s*mcp_servers:\s*$/m);
    expect(r.ausgabe).toContain('hermes mcp add cachly');
    expect(r.code, r.ausgabe).toBe(1);
  }, 60_000);

  it('aktives Profil: dorthin wird geschrieben, nicht ins Standardprofil', async () => {
    mkdirSync(join(hermes, 'profiles', 'work'), { recursive: true });
    writeFileSync(join(hermes, 'active_profile'), 'work\n');
    writeFileSync(join(hermes, 'config.yaml'), EIGENE);
    const r = await init();
    expect(r.code, r.ausgabe).toBe(0);
    const imProfil = join(hermes, 'profiles', 'work', 'config.yaml');
    expect(existsSync(imProfil), r.ausgabe).toBe(true);
    expect(parse(readFileSync(imProfil, 'utf8')).mcp_servers.cachly).toBeDefined();
    expect(existsSync(join(hermes, 'profiles', 'work', 'skills', 'cachly-memory', 'SKILL.md'))).toBe(true);
    expect(readFileSync(join(hermes, 'config.yaml'), 'utf8')).toBe(EIGENE);
    expect(r.ausgabe).toContain('profile "work"');
    const d = await starte(['doctor']);
    expect(d.ausgabe).toContain(imProfil);
  }, 120_000);

  it('doctor nach init --client hermes: keine Warnung wegen Hooks, die es dafuer nicht gibt', async () => {
    writeFileSync(join(hermes, 'config.yaml'), EIGENE);
    await init();
    const r = await starte(['doctor']);
    expect(r.ausgabe).toContain('cachly is registered in');
    expect(r.ausgabe).not.toContain('hooks are not installed');
  }, 120_000);

  it('uninstall sagt, dass nur der Eintrag geht, nicht die Datei', async () => {
    writeFileSync(join(hermes, 'config.yaml'), EIGENE);
    await init();
    const r = await starte(['uninstall', '--global', '--yes']);
    const zeile = r.ausgabe.split('\n').find((z) => z.includes('config.yaml') && /^\s*(removed|deleted|cleaned)/.test(z)) ?? '';
    expect(zeile, r.ausgabe).toContain('cachly entry');
    expect(r.ausgabe).toContain('Backup');
  }, 120_000);

  it('autopilot --client hermes legt keine Dateien fuer andere Editoren an', async () => {
    // Ein Rechner, auf dem zusaetzlich Codex und Gemini liegen: nur Hermes wurde verlangt.
    mkdirSync(join(heim, '.codex'));
    mkdirSync(join(heim, '.gemini'));
    writeFileSync(join(hermes, 'config.yaml'), EIGENE);
    const r = await starte(['autopilot', '--client', 'hermes']);
    expect(r.code, r.ausgabe).toBe(0);
    expect(readdirSync(projekt).sort()).toEqual(['AGENTS.md']);
    expect(parse(readFileSync(join(hermes, 'config.yaml'), 'utf8')).mcp_servers.cachly).toBeDefined();
  }, 120_000);

  it('autopilot --client hermes mit kaputter Datei: kein "ready", Exit 1', async () => {
    writeFileSync(join(hermes, 'config.yaml'), 'a: [1\n');
    const r = await starte(['autopilot', '--client', 'hermes']);
    expect(r.code, r.ausgabe).toBe(1);
    expect(r.ausgabe).not.toContain('Brain is ready');
  }, 120_000);
});
