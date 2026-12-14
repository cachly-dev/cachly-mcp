import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { autoIndexErlaubt, indexSperre } from '../index-ordner.js';
import { setzeHermesMcpEintrag } from '../hermes.js';

/* Welche Ordner der Code-Index lesen darf (index-ordner.ts). */

const ordner: string[] = [];
const verknuepfungen: string[] = [];
afterEach(() => {
  // Erst die Verknuepfungen loesen: nie durch sie hindurch loeschen.
  for (const v of verknuepfungen.splice(0)) unlinkSync(v);
  for (const o of ordner.splice(0)) rmSync(o, { recursive: true, force: true });
});

function welt() {
  const wurzel = mkdtempSync(join(tmpdir(), 'cachly-ordner-'));
  ordner.push(wurzel);
  const heim = join(wurzel, 'benutzer', 'ich');
  const projekt = join(heim, 'code', 'app');
  mkdirSync(projekt, { recursive: true });
  return { wurzel, heim, projekt, env: { HOME: heim, USERPROFILE: heim } };
}

describe('indexSperre', () => {
  it('Heimverzeichnis und alles darueber sind gesperrt, ein Projekt darin nicht', () => {
    const w = welt();
    expect(indexSperre(w.heim, w.env)).toBe('your home folder');
    expect(indexSperre(`${w.heim}/`, w.env)).toBe('your home folder');
    expect(indexSperre(join(w.projekt, '..', '..'), w.env)).toBe('your home folder');
    expect(indexSperre(dirname(w.heim), w.env)).toBe('a folder above your home folder');
    expect(indexSperre(w.wurzel, w.env)).toBe('a folder above your home folder');
    expect(indexSperre(w.projekt, w.env)).toBe('');
  });

  it('Laufwerks- und Dateisystemwurzel', () => {
    const w = welt();
    const wurzel = process.platform === 'win32' ? `${w.wurzel.slice(0, 2)}\\` : '/';
    expect(indexSperre(wurzel, w.env)).not.toBe('');
  });

  it('eine Verknuepfung auf das Heimverzeichnis zaehlt als Heimverzeichnis', () => {
    const w = welt();
    const link = join(w.wurzel, 'abkuerzung');
    // Unter Windows eine Junction: die braucht keine Adminrechte.
    symlinkSync(w.heim, link, process.platform === 'win32' ? 'junction' : 'dir');
    verknuepfungen.push(link);
    expect(indexSperre(link, w.env)).toBe('your home folder');
  });

  it.skipIf(process.platform !== 'win32' && process.platform !== 'darwin')('Gross und Klein sind derselbe Ordner', () => {
    const w = welt();
    expect(indexSperre(w.heim.toUpperCase(), w.env)).toBe('your home folder');
  });

  it('gilt auch, wenn HOME auf etwas anderes zeigt: das Benutzerverzeichnis des Systems bleibt gesperrt', async () => {
    const { userInfo } = await import('node:os');
    const w = welt();
    expect(indexSperre(userInfo().homedir, w.env)).toBe('your home folder');
  });
});

describe('autoIndexErlaubt', () => {
  it.each(['.git', 'package.json', 'go.mod', 'pyproject.toml', 'Cargo.toml', 'pom.xml', 'App.sln', 'App.csproj'])('Merkmal %s macht einen Ordner zum Projekt', (merkmal) => {
    const w = welt();
    expect(autoIndexErlaubt(w.projekt, w.env)).toBe(false);
    writeFileSync(join(w.projekt, merkmal), '');
    expect(autoIndexErlaubt(w.projekt, w.env)).toBe(true);
  });

  it('nie in Paket- und Plugin-Ordnern, auch mit package.json', () => {
    const w = welt();
    const paket = join(w.heim, '.npm', '_npx', 'abc', 'node_modules', 'x');
    const plugin = join(w.wurzel, 'plugin');
    for (const d of [paket, plugin]) {
      mkdirSync(d, { recursive: true });
      writeFileSync(join(d, 'package.json'), '{}');
    }
    expect(autoIndexErlaubt(paket, w.env)).toBe(false);
    expect(autoIndexErlaubt(plugin, { ...w.env, CLAUDE_PLUGIN_ROOT: plugin })).toBe(false);
  });
});

describe('Hermes: der Eintrag schaltet den Auto-Index aus', () => {
  const env = { CACHLY_BRAIN_INSTANCE_ID: 'inst' };
  const text = (r: ReturnType<typeof setzeHermesMcpEintrag>): string => (r.art === 'geaendert' ? r.text : JSON.stringify(r));
  const alt = (zusatz: string): string => [
    'mcp_servers:',
    '  cachly:',
    '    command: npx',
    '    args: ["-y", "@cachly-dev/mcp-server@latest"]',
    '    env:',
    '      CACHLY_BRAIN_INSTANCE_ID: "inst"',
    ...(zusatz ? [zusatz] : []),
    '',
  ].join('\n');

  it('neuer Eintrag', () => {
    expect(text(setzeHermesMcpEintrag('', env))).toContain('CACHLY_AUTO_INDEX: "false"');
  });

  it('vorhandener Eintrag ohne den Wert bekommt ihn beim naechsten init', () => {
    expect(text(setzeHermesMcpEintrag(alt(''), env))).toContain('CACHLY_AUTO_INDEX: "false"');
  });

  it('wer ihn selbst eingeschaltet hat, behaelt das', () => {
    expect(setzeHermesMcpEintrag(alt('      CACHLY_AUTO_INDEX: "true"'), env).art).toBe('unveraendert');
  });
});
