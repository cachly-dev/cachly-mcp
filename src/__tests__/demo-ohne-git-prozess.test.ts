import { spawnSync, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findeDemoQuelle, leseRepoArgument, BEISPIEL_GIT_LOG } from '../demo-quelle.js';
import { zerlegeGitLog } from '../wert-vor-anmeldung.js';

/**
 * Mystery-Shopper 12/2026: `npx @cachly-dev/mcp-server demo` ausserhalb eines
 * Git-Ordners endete mit "No git repository found here." und zeigte nichts.
 * In einem Unterordner eines Repositorys kam dieselbe falsche Meldung, ein
 * Repository ohne Commit brach mit "Could not read git log" ab.
 *
 * Echter Prozess gegen src/index.ts: gegen den alten Stand ist diese Datei rot.
 */
const tsx = fileURLToPath(new URL('../../node_modules/tsx/dist/cli.mjs', import.meta.url));
const einstieg = fileURLToPath(new URL('../index.ts', import.meta.url));

let wurzel = '';
const git = (ordner: string, ...args: string[]) =>
  execFileSync('git', args, { cwd: ordner, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] });

function demo(ordner: string, ...extra: string[]) {
  const r = spawnSync(process.execPath, [tsx, einstieg, 'demo', ...extra], {
    cwd: ordner,
    encoding: 'utf8',
    timeout: 60_000,
    env: {
      ...process.env,
      CACHLY_UPDATE_CHECK: 'false',
      CACHLY_NO_TELEMETRY: '1',
      CACHLY_JWT: '',
      CACHLY_BRAIN_INSTANCE_ID: '',
      GIT_CEILING_DIRECTORIES: wurzel,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_AUTHOR_NAME: 'Test Person', GIT_AUTHOR_EMAIL: 't@example.test',
      GIT_COMMITTER_NAME: 'Test Person', GIT_COMMITTER_EMAIL: 't@example.test',
    },
  });
  return { code: r.status, out: r.stdout ?? '', err: r.stderr ?? '' };
}

beforeAll(() => {
  wurzel = mkdtempSync(join(tmpdir(), 'cachly-demo-'));
  mkdirSync(join(wurzel, 'leer'));
  mkdirSync(join(wurzel, 'repo', 'src', 'tief'), { recursive: true });
  mkdirSync(join(wurzel, 'ohne-commit'));
  const r = join(wurzel, 'repo');
  const umg = { GIT_AUTHOR_NAME: 'Test Person', GIT_AUTHOR_EMAIL: 't@example.test', GIT_COMMITTER_NAME: 'Test Person', GIT_COMMITTER_EMAIL: 't@example.test' };
  execFileSync('git', ['init', '-q'], { cwd: r });
  execFileSync('git', ['commit', '-q', '--allow-empty', '-m', 'fix(api): echter Commit im Test-Repository'], { cwd: r, env: { ...process.env, ...umg } });
  execFileSync('git', ['init', '-q'], { cwd: join(wurzel, 'ohne-commit') });
});

afterAll(() => { if (wurzel) rmSync(wurzel, { recursive: true, force: true }); });

describe('demo ohne Git: Beispiel statt Sackgasse', () => {
  it('ausserhalb eines Repositorys: Exit 0, markiertes Beispiel, Hinweis auf --repo', () => {
    const a = demo(join(wurzel, 'leer'));
    expect(a.code, a.err.slice(0, 400)).toBe(0);
    expect(a.out).toContain('No git repository found');
    expect(a.out).toContain('EXAMPLE');
    expect(a.out).toContain('--repo');
    expect(a.out).toMatch(/Apprentice|Explorer|Expert|Architect|Oracle/);
    expect(a.out).not.toContain('Shareable preview'); // Beispielzahlen nicht teilen
  }, 70_000);

  it('Repository ohne Commit: kein Abbruch, Beispiel mit passendem Grund', () => {
    const a = demo(join(wurzel, 'ohne-commit'));
    expect(a.code, a.err.slice(0, 400)).toBe(0);
    expect(a.out).toContain('has no commits yet');
    expect(a.out).toContain('EXAMPLE');
  }, 70_000);

  it('Unterordner eines Repositorys: liest das echte Repository', () => {
    const a = demo(join(wurzel, 'repo', 'src', 'tief'));
    expect(a.code, a.err.slice(0, 400)).toBe(0);
    expect(a.out).not.toContain('EXAMPLE');
    expect(a.out).toContain('echter Commit im Test-Repository');
  }, 70_000);

  it('--repo <pfad> von ausserhalb: liest dieses Repository', () => {
    const a = demo(join(wurzel, 'leer'), '--repo', join(wurzel, 'repo'));
    expect(a.code, a.err.slice(0, 400)).toBe(0);
    expect(a.out).toContain('echter Commit im Test-Repository');
  }, 70_000);

  it('--repo auf einen fehlenden Pfad: klare Meldung, Exit 1, kein Stapel', () => {
    const a = demo(join(wurzel, 'leer'), '--repo', join(wurzel, 'gibt-es-nicht'));
    expect(a.code).toBe(1);
    expect(a.out).toContain('not a directory');
    expect(a.err).not.toMatch(/\bat .*\.ts:\d+/);
  }, 70_000);
});

describe('demo-quelle: Bausteine', () => {
  it('leseRepoArgument: beide Schreibweisen, leerer Wert zaehlt nicht', () => {
    expect(leseRepoArgument(['--repo', '/a'])).toBe('/a');
    expect(leseRepoArgument(['--repo=/b'])).toBe('/b');
    expect(leseRepoArgument(['--repo'])).toBeUndefined();
    expect(leseRepoArgument(['--repo', '--x'])).toBeUndefined();
    expect(leseRepoArgument(['--repo='])).toBeUndefined();
    expect(leseRepoArgument([])).toBeUndefined();
  });

  it('findeDemoQuelle wirft nie, auch wenn git wirft', () => {
    const q = findeDemoQuelle('/', [], () => { throw new Error('git fehlt'); });
    expect(q).toEqual({ art: 'kein-repo', ordner: '/' });
  });

  it('findeDemoQuelle nimmt die Wurzel aus rev-parse', () => {
    expect(findeDemoQuelle(wurzel, [], () => '/x/y\n')).toEqual({ art: 'repo', wurzel: '/x/y' });
    expect(git(join(wurzel, 'repo', 'src'), 'rev-parse', '--show-toplevel').trim()).toBeTruthy();
  });

  it('das Beispiel zerlegt sich sauber', () => {
    const c = zerlegeGitLog(BEISPIEL_GIT_LOG);
    expect(c.length).toBeGreaterThanOrEqual(5);
    for (const x of c) { expect(x.subject).not.toBe(''); expect(x.date).toMatch(/^\d{4}-\d{2}-\d{2}$/); }
  });
});
