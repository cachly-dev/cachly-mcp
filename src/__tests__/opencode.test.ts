import { describe, it, expect, afterEach } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installOpencodeMcp, ohneOpencodeMcpEintrag, opencodeDa } from '../opencode.js';
import { behalteEnv } from '../editor-mcp-eintrag.js';
import { ANWEISUNGS_DATEIEN, sollSchreiben } from '../projektdateien.js';
import { doppelteSkillOrdner, planeSkills, wendeSkillsAn, ZIEL_ORDNER } from '../skills-sync.js';
import { detectEditor } from '../editor.js';
import { checkOpencode } from '../doctor.js';
import type { ExportLesson } from '../brain-export.js';

/**
 * OpenCode (opencode.ai): MCP-Eintrag in opencode.json und `skills sync --target opencode`.
 *
 * Format V1 (`mcp.<name>`, stabil: 1.19.6); V2 liest es weiter. Wer schon die
 * V2-Form `mcp.servers` nutzt, bekommt den Eintrag dort.
 *
 * Gegenprobe (12.12.2026): in installOpencodeMcp `...d` beim Schreiben weglassen
 * -> "fremde Felder und Server bleiben" wird rot.
 */

const ENV = { CACHLY_BRAIN_INSTANCE_ID: 'inst-1' };
const PAKET = ['npx', '-y', '@cachly-dev/mcp-server@latest'];
let ordner: string[] = [];
afterEach(() => { for (const o of ordner) rmSync(o, { recursive: true, force: true }); ordner = []; });
const projekt = () => { const p = mkdtempSync(join(tmpdir(), 'cachly-opencode-')); ordner.push(p); return p; };
const lies = (p: string, d = 'opencode.json') => JSON.parse(readFileSync(join(p, d), 'utf-8'));

describe('OpenCode: opencode.json', () => {
  it('neue Datei: Schema, mcp.cachly als local, ohne Schluessel', async () => {
    const p = projekt();
    const r = await installOpencodeMcp(p, ENV);
    expect(r).toMatchObject({ datei: 'opencode.json', status: 'written' });
    expect(lies(p)).toEqual({
      $schema: 'https://opencode.ai/config.json',
      mcp: { cachly: { type: 'local', command: PAKET, enabled: true, environment: ENV, timeout: 90000 } },
    });
  });

  it('fremde Felder und Server bleiben', async () => {
    const p = projekt();
    writeFileSync(join(p, 'opencode.json'), JSON.stringify({
      model: 'anthropic/claude', permission: { edit: 'ask' },
      mcp: { github: { type: 'remote', url: 'https://example.com/mcp' } },
    }));
    expect((await installOpencodeMcp(p, ENV)).status).toBe('updated');
    const d = lies(p);
    expect(d.model).toBe('anthropic/claude');
    expect(d.permission).toEqual({ edit: 'ask' });
    expect(d.mcp.github).toEqual({ type: 'remote', url: 'https://example.com/mcp' });
    expect(d.mcp.cachly.command).toEqual(PAKET);
  });

  it('zweiter Lauf aendert nichts', async () => {
    const p = projekt();
    await installOpencodeMcp(p, ENV);
    const vorher = readFileSync(join(p, 'opencode.json'), 'utf-8');
    expect((await installOpencodeMcp(p, ENV)).status).toBe('unchanged');
    expect(readFileSync(join(p, 'opencode.json'), 'utf-8')).toBe(vorher);
  });

  it('eigener Startbefehl, eigene Variablen, timeout und enabled:false bleiben; Klartext-Schluessel zieht um', async () => {
    const p = projekt();
    writeFileSync(join(p, 'opencode.json'), JSON.stringify({ mcp: { cachly: {
      type: 'local', command: ['cmd', '/c', 'npx', '-y', '@cachly-dev/mcp-server@0.14.1'], enabled: false, timeout: 1234,
      environment: { CACHLY_API_KEY: 'cky_live_geheim', CACHLY_API_URL: '{env:CACHLY_API_URL}' },
    } } }));
    const umgezogen: string[] = [];
    const r = await installOpencodeMcp(p, ENV, (k) => umgezogen.push(k));
    const c = lies(p).mcp.cachly;
    expect(c.command).toEqual(['cmd', '/c', 'npx', '-y', '@cachly-dev/mcp-server@latest']);
    expect(c.enabled).toBe(false);
    expect(c.timeout).toBe(1234);
    expect(c.environment).toEqual({ CACHLY_API_URL: '{env:CACHLY_API_URL}', CACHLY_BRAIN_INSTANCE_ID: 'inst-1' });
    expect(umgezogen).toEqual(['cky_live_geheim']);
    expect(r.aus).toBe(true);
  });

  it('{env:…} und {file:…} sind Verweise, kein Klartext', () => {
    expect(behalteEnv({ CACHLY_JWT: '{env:CACHLY_JWT}' }, ENV).CACHLY_JWT).toBe('{env:CACHLY_JWT}');
    expect(behalteEnv({ CACHLY_API_KEY: '{file:~/.k}' }, ENV).CACHLY_API_KEY).toBe('{file:~/.k}');
  });

  it('V2-Form mcp.servers: Eintrag kommt dorthin, ohne "enabled"', async () => {
    const p = projekt();
    writeFileSync(join(p, 'opencode.json'), JSON.stringify({ mcp: { servers: { a: { type: 'local', command: ['a'] } } } }));
    await installOpencodeMcp(p, ENV);
    const d = lies(p);
    expect(d.mcp.cachly).toBeUndefined();
    expect(d.mcp.servers.a).toEqual({ type: 'local', command: ['a'] });
    expect(d.mcp.servers.cachly).toEqual({ type: 'local', command: PAKET, environment: ENV, timeout: { startup: 90000 } });
  });

  it('vorhandene opencode.jsonc ohne Kommentare wird benutzt, keine zweite Datei', async () => {
    const p = projekt();
    writeFileSync(join(p, 'opencode.jsonc'), '{ "model": "x" }');
    expect((await installOpencodeMcp(p, ENV)).datei).toBe('opencode.jsonc');
    expect(existsSync(join(p, 'opencode.json'))).toBe(false);
  });

  it('eine Datei mit Kommentaren bleibt unberuehrt', async () => {
    const p = projekt();
    const text = '{\n  // mein Kommentar\n  "model": "x",\n}\n';
    writeFileSync(join(p, 'opencode.jsonc'), text);
    const r = await installOpencodeMcp(p, ENV);
    expect(r.status).toBe('skipped');
    expect(readFileSync(join(p, 'opencode.jsonc'), 'utf-8')).toBe(text);
    expect(existsSync(join(p, 'opencode.json'))).toBe(false);
  });

  it('ein vorhandener Eintrag in .opencode/opencode.json wird dort aktualisiert', async () => {
    const p = projekt();
    writeFileSync(join(p, 'opencode.json'), '{}');
    mkdirSync(join(p, '.opencode'));
    writeFileSync(join(p, '.opencode', 'opencode.json'), JSON.stringify({ mcp: { cachly: { type: 'local', command: PAKET } } }));
    expect((await installOpencodeMcp(p, ENV)).datei).toBe('.opencode/opencode.json');
    expect(lies(p)).toEqual({});
  });

  it('ein eigener remote-Eintrag cachly bleibt', async () => {
    const p = projekt();
    writeFileSync(join(p, 'opencode.json'), JSON.stringify({ mcp: { cachly: { type: 'remote', url: 'https://mcp.cachly.dev/mcp' } } }));
    expect((await installOpencodeMcp(p, ENV)).status).toBe('kept');
    expect(lies(p).mcp.cachly.type).toBe('remote');
  });

  it('Rueckbau nimmt nur cachly heraus; was danach leer ist, ergibt ""', () => {
    const r = ohneOpencodeMcpEintrag(JSON.stringify({ model: 'x', mcp: { cachly: {}, other: {} } }));
    expect(r && JSON.parse(r)).toEqual({ model: 'x', mcp: { other: {} } });
    expect(ohneOpencodeMcpEintrag(JSON.stringify({ $schema: 's', mcp: { cachly: {} } }))).toBe('');
    expect(ohneOpencodeMcpEintrag(JSON.stringify({ $schema: 's', mcp: { servers: { cachly: {} } } }))).toBe('');
    expect(ohneOpencodeMcpEintrag('{"mcp":{}}')).toBeNull();
    expect(ohneOpencodeMcpEintrag('kaputt')).toBeNull();
  });
});

describe('OpenCode: Erkennung', () => {
  const heim = { heim: '/h', plattform: 'linux' as const };
  const nur = (...da: string[]) => (p: string) => da.includes(p.replace(/\\/g, '/'));

  it.each([
    ['~/.config/opencode', {}, '/h/.config/opencode'],
    ['XDG_CONFIG_HOME', { xdg: '/x' }, '/x/opencode'],
    ['Programm im PATH', { path: '/usr/bin:/opt/bin' }, '/opt/bin/opencode'],
    ['curl-Installer', {}, '/h/.opencode/bin/opencode'],
    ['opencode.json im Projekt', {}, '/p/opencode.json'],
    ['opencode.jsonc im Projekt', {}, '/p/opencode.jsonc'],
    ['.opencode im Projekt', {}, '/p/.opencode'],
  ])('%s', (_n, umgebung, datei) => {
    expect(opencodeDa(heim, umgebung, '/p', nur(datei))).toBe(true);
  });

  it('nichts davon: nein', () => {
    expect(opencodeDa(heim, { path: '/usr/bin' }, '/p', nur())).toBe(false);
  });

  it('OPENCODE=1 nennt den Editor', () => {
    expect(detectEditor({ OPENCODE: '1' })).toBe('opencode');
    expect(detectEditor({ OPENCODE: '1', TERM_PROGRAM: 'vscode' })).toBe('opencode');
  });

  it('init --editor opencode schreibt AGENTS.md, keine CLAUDE.md', () => {
    const soll = ANWEISUNGS_DATEIEN.filter((d) => sollSchreiben(d, '/p', '/h', () => false, join, 'opencode')).map((d) => d.pfad.join('/'));
    expect(soll).toEqual(['AGENTS.md']);
  });
});

describe('OpenCode: skills sync', () => {
  const lektion = (topic: string): ExportLesson => ({ topic, outcome: 'success', whatWorked: 'w', ts: '2026-12-01T00:00:00Z', raw: {} });

  it('--target opencode schreibt nach .opencode/skills/, Name = Ordner', async () => {
    const p = projekt();
    expect(ZIEL_ORDNER.opencode).toBe('.opencode/skills');
    const plan = planeSkills([lektion('billing:a'), lektion('billing:b')], { heute: '2026-12-12' });
    await wendeSkillsAn(p, 'opencode', plan, true);
    const text = readFileSync(join(p, '.opencode', 'skills', 'cachly-billing', 'SKILL.md'), 'utf-8');
    expect(text).toContain('name: cachly-billing');
  });
});

describe('OpenCode: doctor', () => {
  const nur = (dateien: Record<string, unknown>) => (p: string): string | null => {
    const rel = Object.keys(dateien).find((d) => p.replace(/\\/g, '/').endsWith(`/p/${d}`));
    if (rel === undefined) return null;
    const v = dateien[rel];
    return typeof v === 'string' ? v : JSON.stringify(v);
  };
  const befund = (dateien: Record<string, unknown>) => checkOpencode('/p', nur(dateien));

  it('kein OpenCode im Projekt: keine Zeile', () => {
    expect(befund({})).toBeNull();
  });

  it('was init schreibt: ok', async () => {
    const p = projekt();
    await installOpencodeMcp(p, ENV);
    const c = checkOpencode(p);
    expect(c).toMatchObject({ name: 'OpenCode', status: 'ok' });
    expect(c?.detail).toContain('opencode.json: mcp.cachly (local)');
  });

  it('opencode.json ohne cachly: Hinweis auf init --editor opencode', () => {
    expect(befund({ 'opencode.json': { model: 'x' } })).toMatchObject({ status: 'warn', hint: expect.stringContaining('init --editor opencode') });
  });

  it('meldet jede gemessene Falle: fremdes Feld, ${VAR}, Klartext-Schluessel, fehlender timeout', () => {
    const c = befund({ 'opencode.json': { mcp: { cachly: { type: 'local', command: PAKET, foo: 1, environment: { CACHLY_API_URL: '${CACHLY_API_URL}', CACHLY_JWT: 'cky_live_geheim' } } } } });
    expect(c?.status).toBe('warn');
    expect(c?.detail).toContain('fields OpenCode does not know: foo');
    expect(c?.detail).toContain('use {env:NAME}: CACHLY_API_URL');
    expect(c?.detail).toContain('a key in the project file (CACHLY_JWT)');
    expect(c?.detail).toContain('no "timeout"');
  });

  it('kaputter Eintrag (command als Text): fail', () => {
    expect(befund({ 'opencode.json': { mcp: { cachly: { type: 'local', command: 'npx -y @cachly-dev/mcp-server' } } } })?.status).toBe('fail');
  });

  it('abgeschaltet (V1 und V2): warn mit passendem Hinweis', () => {
    expect(befund({ 'opencode.json': { mcp: { cachly: { type: 'local', command: PAKET, enabled: false, timeout: 90000 } } } })).toMatchObject({ status: 'warn', hint: expect.stringContaining('"enabled": true') });
    expect(befund({ 'opencode.json': { mcp: { servers: { cachly: { type: 'local', command: PAKET, disabled: true } } } } })).toMatchObject({ status: 'warn', hint: expect.stringContaining('"disabled"') });
  });

  it('V2-Eintrag unter mcp.servers: ok', () => {
    expect(befund({ 'opencode.json': { mcp: { servers: { cachly: { type: 'local', command: PAKET, timeout: { startup: 90000 } } } } } })?.status).toBe('ok');
  });

  it('Datei mit Kommentaren und cachly: warn, nicht still ok', () => {
    expect(befund({ 'opencode.jsonc': '{\n  // x\n  "mcp": { "cachly": { "type": "local" } }\n}' })?.detail).toContain('has comments');
  });
});

describe('OpenCode: dieselben Skills in zwei Ordnern', () => {
  const lektion = (topic: string): ExportLesson => ({ topic, outcome: 'success', whatWorked: 'w', ts: '2026-12-01T00:00:00Z', raw: {} });

  it('nennt den Namen und den anderen Ordner; nichts doppelt: leer', async () => {
    const p = projekt();
    const plan = planeSkills([lektion('billing:a'), lektion('billing:b')], { heute: '2026-12-12' });
    await wendeSkillsAn(p, 'opencode', plan, true);
    expect(doppelteSkillOrdner(p, 'opencode', ['cachly-billing'])).toEqual([]);
    await wendeSkillsAn(p, 'claude', plan, true);
    expect(doppelteSkillOrdner(p, 'opencode', ['cachly-billing'])).toEqual([{ name: 'cachly-billing', auchIn: ['.claude/skills'] }]);
  });
});
