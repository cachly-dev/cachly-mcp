import { afterEach, describe, expect, it } from 'vitest';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import {
  HERMES_SKILL_MARKE, befundHermes, hermesDa, hermesOrdner, hermesSkillText,
  installHermesMcp, installHermesSkill, ohneHermesMcpEintrag, setzeHermesMcpEintrag,
} from '../hermes.js';

/**
 * Der cachly-Eintrag in der config.yaml von Hermes Agent.
 *
 * Die Datei gehoert dem Nutzer: andere Server, andere Einstellungen und
 * Kommentare muessen Byte fuer Byte stehen bleiben. Darum vergleicht fast jeder
 * Test nicht nur die gelesenen Werte, sondern die Zeilen.
 */

const ENV = { CACHLY_BRAIN_INSTANCE_ID: 'inst-neu' };
const ordner: string[] = [];
const neuerOrdner = (): string => { const o = mkdtempSync(join(tmpdir(), 'cachly-hermes-')); ordner.push(o); return o; };
afterEach(() => { for (const o of ordner.splice(0)) rmSync(o, { recursive: true, force: true }); });

function geaendert(text: string, env: Record<string, string> = ENV, vorgaben: Record<string, string> = {}): string {
  const r = setzeHermesMcpEintrag(text, env, vorgaben);
  if (r.art !== 'geaendert') throw new Error(`erwartet geaendert, war ${JSON.stringify(r)}`);
  return r.text;
}

/** Jede alte Zeile steht in derselben Reihenfolge noch im neuen Text. Liefert die neuen Zeilen. */
function nurDazugekommen(alt: string, neu: string): string[] {
  const rest = neu.split('\n');
  const dazu: string[] = [];
  let i = 0;
  for (const zeile of alt.split('\n')) {
    while (i < rest.length && rest[i] !== zeile) dazu.push(rest[i++]!);
    expect(rest[i], `Zeile verloren: ${JSON.stringify(zeile)}`).toBe(zeile);
    i++;
  }
  return [...dazu, ...rest.slice(i)];
}

const EINTRAG = {
  command: 'npx',
  args: ['-y', '@cachly-dev/mcp-server@latest'],
  connect_timeout: 90,
  env: { CACHLY_AUTO_INDEX: 'false', CACHLY_BRAIN_INSTANCE_ID: 'inst-neu' },
};

const VOLL = `# Hermes Einstellungen (von Hand gepflegt)
model:
  default: anthropic/claude-sonnet   # mein Modell
  provider: openrouter

mcp_servers:   # alle Server
  # Dateizugriff
  filesystem:
    command: "npx"
    args: ["-y", "@modelcontextprotocol/server-filesystem", "/home/u/projekte"]
  github:
    url: 'https://api.githubcopilot.com/mcp/'
    headers:
      Authorization: "Bearer \${GITHUB_TOKEN}"  # aus .env

terminal:
  backend: local
  notes: |
    mcp_servers:
      cachly: das hier ist Text in einem Block, kein Eintrag
`;

describe('neuer Eintrag', () => {
  it('leere Datei: nur unser Block', () => {
    const neu = geaendert('');
    expect(parse(neu)).toEqual({ mcp_servers: { cachly: EINTRAG } });
    expect(neu.endsWith('\n')).toBe(true);
  });

  it('nur Kommentare: sie bleiben, der Block kommt darunter', () => {
    const alt = '# meine Datei\n# noch leer\n';
    const neu = geaendert(alt);
    expect(neu.startsWith(alt)).toBe(true);
    expect(parse(neu).mcp_servers.cachly).toEqual(EINTRAG);
  });

  it('andere Einstellungen ohne mcp_servers: am Ende angehaengt, auch ohne Zeilenumbruch am Ende', () => {
    const alt = 'model:\n  default: x  # bleibt\nagent:\n  max_turns: 60';
    const neu = geaendert(alt);
    expect(neu.startsWith(alt + '\n')).toBe(true);
    expect(parse(neu)).toEqual({ model: { default: 'x' }, agent: { max_turns: 60 }, mcp_servers: { cachly: EINTRAG } });
  });

  it('vorhandene mcp_servers: nur Zeilen kommen dazu, andere Server und Kommentare bleiben', () => {
    const neu = geaendert(VOLL);
    const dazu = nurDazugekommen(VOLL, neu);
    expect(dazu).toEqual([
      '  cachly:',
      '    command: "npx"',
      '    args: ["-y", "@cachly-dev/mcp-server@latest"]',
      '    connect_timeout: 90',
      '    env:',
      '      CACHLY_AUTO_INDEX: "false"',
      '      CACHLY_BRAIN_INSTANCE_ID: "inst-neu"',
    ]);
    const vorher = parse(VOLL);
    expect(parse(neu)).toEqual({ ...vorher, mcp_servers: { ...vorher.mcp_servers, cachly: EINTRAG } });
  });

  it('Einrueckung der vorhandenen Server wird uebernommen (4 Leerzeichen)', () => {
    const alt = 'mcp_servers:\n    fs:\n        command: a\n';
    const neu = geaendert(alt);
    expect(neu).toContain('\n    cachly:\n');
    expect(parse(neu).mcp_servers).toEqual({ fs: { command: 'a' }, cachly: EINTRAG });
  });

  it.each([
    ['leer mit {}', 'a: 1\nmcp_servers: {}  # noch keine\nb: 2\n'],
    ['ohne Wert', 'a: 1\nmcp_servers:  # noch keine\nb: 2\n'],
    ['null', 'a: 1\nmcp_servers: null  # noch keine\nb: 2\n'],
    ['Tilde', 'a: 1\nmcp_servers: ~  # noch keine\nb: 2\n'],
    ['ohne Wert am Dateiende ohne Umbruch', 'a: 1\nb: 2\nmcp_servers:  # noch keine'],
  ])('mcp_servers %s: Block darunter, Kommentar bleibt', (_name, alt) => {
    const neu = geaendert(alt);
    expect(neu).toContain('# noch keine');
    expect(parse(neu)).toEqual({ a: 1, b: 2, mcp_servers: { cachly: EINTRAG } });
  });

  it('Windows-Zeilenenden und BOM bleiben', () => {
    const alt = '\uFEFFa: 1\r\nmcp_servers:\r\n  fs:\r\n    command: x\r\n';
    const neu = geaendert(alt);
    expect(neu.startsWith('\uFEFFa: 1\r\n')).toBe(true);
    expect(neu.replace(/\r\n/g, '')).not.toContain('\n');
    expect(parse(neu.slice(1)).mcp_servers.cachly).toEqual(EINTRAG);
  });

  it('Team-Vorgaben stehen im neuen Eintrag', () => {
    const neu = geaendert('', ENV, { CACHLY_POSTFACH_WECKEN: '1' });
    expect(parse(neu).mcp_servers.cachly.env).toEqual({ CACHLY_AUTO_INDEX: 'false', CACHLY_POSTFACH_WECKEN: '1', CACHLY_BRAIN_INSTANCE_ID: 'inst-neu' });
  });

  it('zweiter Lauf: unveraendert', () => {
    const neu = geaendert(VOLL);
    expect(setzeHermesMcpEintrag(neu, ENV)).toEqual({ art: 'unveraendert', aus: false });
  });
});

describe('vorhandener cachly-Eintrag', () => {
  const ALT = `mcp_servers:
  fs:
    command: x
  cachly:
    command: npx   # mein Starter
    args:
      - -y
      - '@cachly-dev/mcp-server@0.14.1'  # festgehalten
      - --verbose
    enabled: false
    timeout: 120
    env:
      # mein eigener Schluessel
      CACHLY_JWT: cky_live_meiner
      CACHLY_BRAIN_INSTANCE_ID: inst-alt   # alt
      HTTPS_PROXY: http://proxy:8080
    tools:
      include: [smart_recall, learn_from_attempts]
`;

  it('nur Paket und Instanz werden neu (dazu der Auto-Index), alles andere bleibt Zeile fuer Zeile', () => {
    const neu = geaendert(ALT);
    const a = ALT.split('\n');
    const b = neu.split('\n').filter((z) => z !== '      CACHLY_AUTO_INDEX: "false"');
    expect(neu.split('\n').length).toBe(a.length + 1);
    expect(b.filter((z, i) => z !== a[i])).toEqual([
      '      - "@cachly-dev/mcp-server@latest"  # festgehalten',
      '      CACHLY_BRAIN_INSTANCE_ID: "inst-neu"   # alt',
    ]);
  });

  it('bleibt abgeschaltet, und der zweite Lauf meldet das', () => {
    const neu = geaendert(ALT);
    expect(setzeHermesMcpEintrag(neu, ENV)).toEqual({ art: 'unveraendert', aus: true });
  });

  it('fehlende Instanz und fehlender env-Block kommen dazu', () => {
    const alt = 'mcp_servers:\n  cachly:\n    command: cmd\n    args: ["/c", "npx", "-y", "@cachly-dev/mcp-server@latest"]\n  fs:\n    command: x\n';
    const neu = geaendert(alt);
    nurDazugekommen(alt, neu);
    expect(parse(neu).mcp_servers.cachly).toEqual({
      command: 'cmd', args: ['/c', 'npx', '-y', '@cachly-dev/mcp-server@latest'], env: { CACHLY_AUTO_INDEX: 'false', ...ENV },
    });
  });

  it('env vorhanden, Instanz fehlt: eine Zeile dazu', () => {
    const alt = 'mcp_servers:\n  cachly:\n    command: npx\n    args: [-y, "@cachly-dev/mcp-server@latest"]\n    env:\n      A: "1"\n';
    const neu = geaendert(alt);
    expect(nurDazugekommen(alt, neu)).toEqual(['      CACHLY_AUTO_INDEX: "false"', '      CACHLY_BRAIN_INSTANCE_ID: "inst-neu"']);
  });

  it('env in einer Zeile {…}: wird dort ergaenzt, Werte bleiben', () => {
    const alt = 'mcp_servers:\n  cachly:\n    command: npx\n    args: [-y, "@cachly-dev/mcp-server@latest"]\n    env: {A: "1", N: 2}  # kurz\n';
    const neu = geaendert(alt);
    expect(neu).toContain('# kurz');
    expect(parse(neu).mcp_servers.cachly.env).toEqual({ A: '1', N: 2, CACHLY_AUTO_INDEX: 'false', CACHLY_BRAIN_INSTANCE_ID: 'inst-neu' });
  });

  it('cachly: ohne Wert bekommt die Felder darunter', () => {
    const neu = geaendert('mcp_servers:\n  cachly:\n  fs:\n    command: x\n');
    expect(parse(neu).mcp_servers).toEqual({ cachly: EINTRAG, fs: { command: 'x' } });
  });

  it('Team-Vorgabe ueberschreibt keinen eigenen Wert', () => {
    const alt = 'mcp_servers:\n  cachly:\n    command: npx\n    args: [-y, "@cachly-dev/mcp-server@latest"]\n    env:\n      CACHLY_POSTFACH_NAME: marc\n      CACHLY_AUTO_INDEX: "false"\n      CACHLY_BRAIN_INSTANCE_ID: inst-neu\n';
    expect(setzeHermesMcpEintrag(alt, ENV, { CACHLY_POSTFACH_NAME: 'anders' })).toEqual({ art: 'unveraendert', aus: false });
  });

  it.each([
    ['lokale Installation', 'mcp_servers:\n  cachly:\n    command: node\n    args: [/opt/cachly/dist/index.js]\n'],
    ['entfernter Server', 'mcp_servers:\n  cachly:\n    url: https://mcp.cachly.dev/mcp\n'],
  ])('%s bleibt unberuehrt', (_name, alt) => {
    expect(setzeHermesMcpEintrag(alt, ENV).art).toBe('behalten');
  });
});

/**
 * Hermes liest config.yaml mit PyYAML (YAML 1.1), cachly prueft mit `yaml`
 * (YAML 1.2). Was beide verschieden lesen, darf nie ungeschuetzt in die Datei.
 */
describe('Werte und Namen, die PyYAML anders liest', () => {
  // PyYAML liest U+0085, U+2028, U+2029 auch in "..." als Zeilenumbruch, und
  // bricht bei U+007F bis U+009F mit "unacceptable character" die ganze Datei ab.
  it.each([
    ['NEL', 'a\u0085b'], ['LS', 'a\u2028b'], ['PS', 'a\u2029b'], ['DEL', 'a\u007fb'], ['C1', 'a\u0090b'], ['BOM', 'a\ufeffb'],
  ])('%s im Wert steht als \\u-Folge in der Datei, gelesen derselbe Wert', (_n, wert) => {
    const neu = geaendert('model: x\n', { CACHLY_JWT: wert });
    expect(neu).not.toMatch(/[\u007f-\u009f\u2028\u2029\ufeff]/);
    expect(parse(neu).mcp_servers.cachly.env.CACHLY_JWT).toBe(wert);
  });

  it('Umlaute und Emoji bleiben lesbar im Text', () => {
    const neu = geaendert('', { CACHLY_JWT: 'ü😀' });
    expect(neu).toContain('"ü😀"');
  });

  // YAML 1.1 liest ON, yes, n, Off, NULL ohne Anfuehrungszeichen als true/false/null.
  it.each(['ON', 'yes', 'n', 'Off', 'NULL', 'true', 'Y'])('Name %s steht in Anfuehrungszeichen', (name) => {
    const neu = geaendert('', { [name]: 'v' });
    expect(neu).toContain(`${JSON.stringify(name)}: "v"`);
    expect(parse(neu).mcp_servers.cachly.env[name]).toBe('v');
  });

  it('Namen wie CACHLY_JWT bleiben ohne Anfuehrungszeichen', () => {
    expect(geaendert('', { CACHLY_JWT: 'v' })).toContain('      CACHLY_JWT: "v"');
  });
});

describe('Faelle, in denen lieber nichts geschrieben wird', () => {
  it.each([
    ['kaputtes YAML', 'mcp_servers:\n  a: [1\n'],
    ['Tabulator als Einrueckung', 'mcp_servers:\n\tfs: {}\n'],
    ['doppelter Schluessel', 'a: 1\na: 2\n'],
    ['mehrere Dokumente', 'a: 1\n---\nb: 2\n'],
    ['Liste statt Zuordnung', '- a\n- b\n'],
    ['mcp_servers ist eine Liste', 'mcp_servers:\n  - a\n'],
    ['mcp_servers in einer Zeile {…}', 'mcp_servers: {fs: {command: x}}\n'],
    ['mcp_servers als Verweis', 'x: &s {fs: {command: a}}\nmcp_servers: *s\n'],
    ['Instanz als mehrzeiliger Text', 'mcp_servers:\n  cachly:\n    command: npx\n    args: [-y, "@cachly-dev/mcp-server@latest"]\n    env:\n      CACHLY_BRAIN_INSTANCE_ID: |\n        alt\n'],
    ['Ende-Marke', 'a: 1\n...\n'],
  ])('%s: Grund statt Text', (_name, alt) => {
    const r = setzeHermesMcpEintrag(alt, ENV);
    expect(r.art).toBe('unlesbar');
  });
});

describe('Schreiben auf die Platte', () => {
  it('neue Datei samt Ordner, ohne Schluessel, ohne Reste', async () => {
    const o = join(neuerOrdner(), 'hermes');
    const r = await installHermesMcp(o, ENV);
    expect(r.status).toBe('written');
    expect(r.sicherung).toBeUndefined();
    expect(readdirSync(o)).toEqual(['config.yaml']);
    expect(readFileSync(join(o, 'config.yaml'), 'utf8')).not.toContain('CACHLY_JWT');
  });

  it('Aenderung: Sicherung mit dem alten Inhalt, zweiter Lauf schreibt nichts', async () => {
    const o = neuerOrdner();
    writeFileSync(join(o, 'config.yaml'), VOLL);
    const r = await installHermesMcp(o, ENV);
    expect(r.status).toBe('updated');
    expect(readFileSync(r.sicherung!, 'utf8')).toBe(VOLL);
    const dateien = readdirSync(o).sort();
    expect(dateien).toHaveLength(2);
    const r2 = await installHermesMcp(o, ENV);
    expect(r2.status).toBe('unchanged');
    expect(r2.sicherung).toBeUndefined();
    expect(readdirSync(o).sort()).toEqual(dateien);
  });

  it('eine zweite Sicherung ueberschreibt die erste nicht', async () => {
    const o = neuerOrdner();
    writeFileSync(join(o, 'config.yaml'), VOLL);
    const r1 = await installHermesMcp(o, ENV);
    const r2 = await installHermesMcp(o, { CACHLY_BRAIN_INSTANCE_ID: 'inst-drei' });
    expect(r2.sicherung).not.toBe(r1.sicherung);
    expect(readFileSync(r1.sicherung!, 'utf8')).toBe(VOLL);
  });

  it('meldet einen eigenen Klartext-Schluessel im Eintrag und behaelt ihn', async () => {
    const o = neuerOrdner();
    writeFileSync(join(o, 'config.yaml'), 'mcp_servers:\n  cachly:\n    command: npx\n    args: [-y, "@cachly-dev/mcp-server@latest"]\n    env:\n      CACHLY_JWT: cky_live_meiner\n');
    const r = await installHermesMcp(o, ENV);
    expect(r.eigenerSchluessel).toBe(true);
    expect(readFileSync(join(o, 'config.yaml'), 'utf8')).toContain('cky_live_meiner');
  });

  it('nicht lesbar als YAML: Datei bleibt byte-gleich, keine Sicherung', async () => {
    const o = neuerOrdner();
    writeFileSync(join(o, 'config.yaml'), 'a: [1\n');
    const r = await installHermesMcp(o, ENV);
    expect(r.status).toBe('skipped');
    expect(readFileSync(join(o, 'config.yaml'), 'utf8')).toBe('a: [1\n');
    expect(readdirSync(o)).toEqual(['config.yaml']);
  });

  it('kein UTF-8 (z. B. Latin-1-Umlaut): Datei bleibt byte-gleich', async () => {
    const o = neuerOrdner();
    const roh = Buffer.concat([Buffer.from('# gr'), Buffer.from([0xfc]), Buffer.from('n\na: 1\n')]);
    writeFileSync(join(o, 'config.yaml'), roh);
    const r = await installHermesMcp(o, ENV);
    expect(r.status).toBe('skipped');
    expect(r.grund).toContain('UTF-8');
    expect(readFileSync(join(o, 'config.yaml')).equals(roh)).toBe(true);
  });

  it.skipIf(process.platform === 'win32')('Rechte 0600 fuer Datei und Sicherung, auch beim unveraenderten Lauf', async () => {
    const o = neuerOrdner();
    const datei = join(o, 'config.yaml');
    writeFileSync(datei, VOLL);
    chmodSync(datei, 0o644);
    const r = await installHermesMcp(o, ENV);
    expect(statSync(datei).mode & 0o777).toBe(0o600);
    expect(statSync(r.sicherung!).mode & 0o777).toBe(0o600);
    chmodSync(datei, 0o644);
    await installHermesMcp(o, ENV);
    expect(statSync(datei).mode & 0o777).toBe(0o600);
  });

  it.skipIf(process.platform === 'win32')('Verknuepfung bleibt eine Verknuepfung, geschrieben wird das Ziel', async () => {
    const o = neuerOrdner();
    const woanders = neuerOrdner();
    const ziel = join(woanders, 'dotfiles-config.yaml');
    writeFileSync(ziel, VOLL);
    symlinkSync(ziel, join(o, 'config.yaml'));
    await installHermesMcp(o, ENV);
    expect(lstatSync(join(o, 'config.yaml')).isSymbolicLink()).toBe(true);
    expect(readFileSync(ziel, 'utf8')).toContain('cachly-dev/mcp-server');
  });
});

describe('uninstall: nur unser Eintrag geht wieder', () => {
  it.each([
    ['volle Datei', VOLL],
    ['ohne mcp_servers', 'model:\n  default: x\n'],
    ['nur Kommentar', '# leer\n'],
    ['Windows-Zeilenenden', 'a: 1\r\nmcp_servers:\r\n  fs:\r\n    command: x\r\nb: 2\r\n'],
  ])('%s: hinzufuegen und entfernen ergibt wieder das Original', (_name, alt) => {
    const r = ohneHermesMcpEintrag(geaendert(alt));
    expect(r).toEqual({ text: alt });
  });

  it('mcp_servers mit Kommentar bleibt als leere Zuordnung stehen', () => {
    const r = ohneHermesMcpEintrag(geaendert('mcp_servers:  # meine\nb: 2\n'));
    expect(r).toEqual({ text: 'mcp_servers: {}  # meine\nb: 2\n' });
  });

  it('eine Datei nur mit unserem Block wird leer', () => {
    expect(ohneHermesMcpEintrag(geaendert(''))).toEqual({ text: '' });
  });

  it('ein fremder cachly-Eintrag und eine Datei ohne Eintrag bleiben', () => {
    expect(ohneHermesMcpEintrag('mcp_servers:\n  fs:\n    command: x\n')).toBeNull();
    const fremd = ohneHermesMcpEintrag('mcp_servers:\n  cachly:\n    command: anderes\n');
    expect(fremd && 'grund' in fremd).toBe(true);
  });
});

describe('Wo wohnt Hermes', () => {
  const da = (...pfade: string[]) => (p: string) => pfade.includes(p);
  const heim = join('/', 'home', 'u');
  const local = join(heim, 'AppData', 'Local');

  it('HERMES_HOME gewinnt', () => {
    expect(hermesOrdner({ heim, plattform: 'linux', hermesHome: join('/', 'srv', 'h') }, da())).toBe(join('/', 'srv', 'h'));
    expect(hermesOrdner({ heim, plattform: 'linux', hermesHome: '~/eigen' }, da())).toBe(join(heim, 'eigen'));
  });

  it('Linux und macOS: ~/.hermes', () => {
    expect(hermesOrdner({ heim, plattform: 'linux' }, da())).toBe(join(heim, '.hermes'));
    expect(hermesOrdner({ heim, plattform: 'darwin' }, da())).toBe(join(heim, '.hermes'));
  });

  it('Windows: %LOCALAPPDATA%\\hermes, ~/.hermes nur wenn allein vorhanden', () => {
    expect(hermesOrdner({ heim, plattform: 'win32', localAppData: local }, da())).toBe(join(local, 'hermes'));
    expect(hermesOrdner({ heim, plattform: 'win32' }, da())).toBe(join(local, 'hermes'));
    expect(hermesOrdner({ heim, plattform: 'win32', localAppData: local }, da(join(heim, '.hermes')))).toBe(join(heim, '.hermes'));
    expect(hermesOrdner({ heim, plattform: 'win32', localAppData: local }, da(join(heim, '.hermes'), join(local, 'hermes')))).toBe(join(local, 'hermes'));
  });

  it('erkannt nur, wenn ein Ordner da ist', () => {
    expect(hermesDa({ heim, plattform: 'linux' }, da())).toBe(false);
    expect(hermesDa({ heim, plattform: 'linux' }, da(join(heim, '.hermes')))).toBe(true);
    expect(hermesDa({ heim, plattform: 'linux', hermesHome: join('/', 'srv', 'h') }, da(join('/', 'srv', 'h')))).toBe(true);
    expect(hermesDa({ heim, plattform: 'win32', localAppData: local }, da(join(local, 'hermes')))).toBe(true);
  });
});

describe('Skill cachly-memory', () => {
  const pfad = (o: string) => join(o, 'skills', 'cachly-memory', 'SKILL.md');

  it('Kopf wie Hermes ihn liest, Werkzeugnamen wie in Hermes, keine langen Striche', () => {
    const text = hermesSkillText();
    const kopf = parse(text.split('---\n')[1]!);
    expect(kopf.name).toBe('cachly-memory');
    expect(kopf.description.length).toBeLessThanOrEqual(60);
    expect(kopf.license).toBe('MIT');
    for (const w of ['session_start', 'smart_recall', 'learn_from_attempts', 'session_end', 'causal_trace']) {
      expect(text).toContain(`mcp__cachly__${w}`);
    }
    expect(text).toContain('/reload mcp');
    expect(text).toContain(HERMES_SKILL_MARKE);
    expect(text).not.toMatch(/[\u2013\u2014]/);
  });

  it('schreibt, erkennt Gleiches, erneuert die eigene Fassung', async () => {
    const o = neuerOrdner();
    expect((await installHermesSkill(o)).status).toBe('written');
    expect((await installHermesSkill(o)).status).toBe('unchanged');
    writeFileSync(pfad(o), `alt\n${HERMES_SKILL_MARKE}\n`);
    expect((await installHermesSkill(o)).status).toBe('updated');
    expect(readFileSync(pfad(o), 'utf8')).toBe(hermesSkillText());
  });

  it('eine eigene Datei ohne Marke bleibt', async () => {
    const o = neuerOrdner();
    mkdirSync(join(o, 'skills', 'cachly-memory'), { recursive: true });
    writeFileSync(pfad(o), 'meins\n');
    expect((await installHermesSkill(o)).status).toBe('kept');
    expect(readFileSync(pfad(o), 'utf8')).toBe('meins\n');
  });
});

describe('doctor', () => {
  const lies = (o: string) => (p: string) => (existsSync(p) && p.startsWith(o) ? readFileSync(p, 'utf8') : null);

  it('ohne Hermes keine Zeile; mit Eintrag ok; ohne Eintrag oder abgeschaltet eine Warnung', async () => {
    const o = neuerOrdner();
    expect(befundHermes(join(o, 'nicht-da'), lies(o), existsSync)).toBeNull();
    expect(befundHermes(o, lies(o), existsSync)?.status).toBe('warn');
    await installHermesMcp(o, ENV);
    expect(befundHermes(o, lies(o), existsSync)?.status).toBe('ok');
    writeFileSync(join(o, 'config.yaml'), 'mcp_servers:\n  cachly:\n    command: npx\n    enabled: false\n');
    expect(befundHermes(o, lies(o), existsSync)?.status).toBe('warn');
  });
});
