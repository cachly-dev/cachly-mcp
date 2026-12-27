/**
 * cachly xray (xray.ts) an einem echten Repo mit bekannter Wahrheit: was als wiederholter Fix zaehlt und was nicht,
 * dass nichts hinausgeht, und was --protect speichert.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { alsJson, alsLektion, alsText, leseLog, thema, werteAus, xray, xrayBefehl, type Befund, type RohCommit } from '../xray.js';
import { befehlsHilfe, BEKANNTE_BEFEHLE } from '../cli-argumente.js';
import { IM_MONOREPO } from './im-monorepo.js';
import { REPO_ROOT } from './openclaw-brain.js';

let ordner = '';
let tag = 1;
const MENSCH = ['Mina Muster', 'mina@example.com'];
const git = (args: string[], autor = MENSCH) => execFileSync('git', args, {
  cwd: ordner, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  env: {
    PATH: process.env.PATH, HOME: ordner, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: autor[0], GIT_AUTHOR_EMAIL: autor[1], GIT_COMMITTER_NAME: autor[0], GIT_COMMITTER_EMAIL: autor[1],
    GIT_AUTHOR_DATE: `2026-11-${String(tag).padStart(2, '0')}T10:00:00Z`, GIT_COMMITTER_DATE: `2026-11-${String(tag).padStart(2, '0')}T10:00:00Z`,
  },
});
const schreib = (datei: string, zeilen: string[]) => { mkdirSync(dirname(join(ordner, datei)), { recursive: true }); writeFileSync(join(ordner, datei), `${zeilen.join('\n')}\n`); };
/** Eine Datei mit `n` Zeilen, deren Zeile `i` sagt, welche Fassung es ist: jede Fassung aendert genau `anders` Zeilen. */
const inhalt = (n: number, fassung: number, anders: number) => Array.from({ length: n }, (_, i) => (i < anders ? `zeile ${i} fassung ${fassung}` : `zeile ${i}`));
const commit = (betreff: string, autor = MENSCH) => { git(['add', '-A'], autor); git(['commit', '-q', '--allow-empty', '-m', betreff], autor); tag++; };

beforeAll(() => {
  ordner = mkdtempSync(join(tmpdir(), 'cachly-xray-'));
  git(['init', '-q', '-b', 'main']);
  // So viele Zeilen, wie jeder Fix unten aendert: dann zaehlt ein Fix genau doppelt so viele (weg und dazu).
  for (const [d, n] of [['src/a.ts', 5], ['src/b.ts', 4], ['src/b.css', 2], ['src/alt-c.ts', 3], ['src/einmal.ts', 1], ['src/a.test.ts', 5]] as const) schreib(d, inhalt(20, 0, n));
  schreib('src/erzeugt.ts', ['// @generated', ...inhalt(20, 0, 5)]);
  schreib('package-lock.json', ['{}']);
  commit('feat: start');
  // a: drei Fixes, 3 x 10 geaenderte Zeilen. Der Test und das Lockfile begleiten sie nur.
  for (let i = 1; i <= 3; i++) { schreib('src/a.ts', inhalt(20, i, 5)); schreib('src/a.test.ts', inhalt(20, i, 5)); schreib('package-lock.json', [`{"n":${i}}`]); commit(`fix(login): redirect loop, attempt ${i}`); }
  // b und sein Zwilling: zwei Fixes in denselben Commits.
  for (let i = 1; i <= 2; i++) { schreib('src/b.ts', inhalt(20, i, 4)); schreib('src/b.css', inhalt(20, i, 2)); commit(`fix(cart): rounding ${i}`); }
  // c: einmal unter altem, einmal unter neuem Namen repariert.
  schreib('src/alt-c.ts', inhalt(20, 1, 3)); commit('fix(mail): sender');
  mkdirSync(join(ordner, 'src/neu')); git(['mv', 'src/alt-c.ts', 'src/neu/c.ts']); commit('refactor: move mail');
  schreib('src/neu/c.ts', inhalt(20, 2, 3)); commit('fix(mail): sender again');
  // Kein wiederholter Fix: einmal, Bot, Formatierung, Erzeugtes, Merge, grosser Commit, geloeschte Datei.
  schreib('src/einmal.ts', inhalt(20, 1, 1)); commit('fix: one off');
  for (let i = 1; i <= 3; i++) { schreib('src/einmal.ts', inhalt(20, 10 + i, 1)); commit(`fix(deps): bump x to ${i}`, ['dependabot[bot]', '49699333+dependabot[bot]@users.noreply.github.com']); }
  for (let i = 1; i <= 2; i++) { schreib('src/einmal.ts', inhalt(20, 20 + i, 1)); commit('fix: prettier'); }
  for (let i = 1; i <= 2; i++) { schreib('src/erzeugt.ts', ['// @generated', ...inhalt(20, i, 5)]); commit(`fix: regenerate ${i}`); }
  for (let i = 1; i <= 2; i++) { for (let k = 0; k < 41; k++) schreib(`src/viele/${k}.ts`, inhalt(3, i, 1)); commit(`fix: mass change ${i}`); }
  for (let i = 1; i <= 2; i++) { schreib('src/weg.ts', inhalt(20, i, 5)); commit(`fix: gone file ${i}`); }
  git(['rm', '-q', 'src/weg.ts']); commit('chore: remove');
  git(['checkout', '-q', '-b', 'seite']); schreib('src/seite.ts', inhalt(3, 1, 1)); commit('feat: side'); git(['checkout', '-q', 'main']);
  git(['merge', '-q', '--no-ff', '-m', 'fix: merge side', 'seite']); tag++;
});
afterAll(() => { rmSync(ordner, { recursive: true, force: true }); });

const befund = (): Befund => { const x = xray(ordner); if (x.art !== 'befund') throw new Error(x.art); return x.befund; };

describe('Was als wiederholter Fix zaehlt', () => {
  it('genau die drei eingebauten Stellen, in der Reihenfolge der Fixes und Zeilen', () => {
    const b = befund();
    expect(b.stellen.map((s) => [s.datei, s.fixe.length, s.aenderungen, s.zeilen, s.mit])).toEqual([
      ['src/a.ts', 3, 4, 30, []],
      ['src/b.ts', 2, 3, 16, ['src/b.css']],
      ['src/neu/c.ts', 2, 4, 12, []], // umbenannt: beide Namen zusammen
    ]);
    expect(b.stellen[0]!.fixe.map((f) => f.betreff)).toEqual([3, 2, 1].map((i) => `fix(login): redirect loop, attempt ${i}`));
    expect(b.fixeAnStellen).toBe(7);
  });

  it('nennt, was es ausgelassen hat, und zaehlt Merges gar nicht', () => {
    expect(befund().ausgelassen).toEqual({ bots: 3, formatierung: 2, gross: 2 });
    expect(befund().commits).toBe(Number(git(['rev-list', '--count', '--no-merges', 'HEAD']).trim()));
  });

  it('aus einem Unterordner dasselbe; --commits begrenzt; .git-blame-ignore-revs zaehlt nicht', () => {
    const x = xray(join(ordner, 'src'));
    expect(x.art === 'befund' && x.befund.stellen[0]!.datei).toBe('src/a.ts');
    const kurz = xray(ordner, 5);
    expect(kurz.art === 'befund' && kurz.befund.commits).toBe(5);
    const sha = befund().stellen[0]!.fixe.map((f) => f.sha);
    writeFileSync(join(ordner, '.git-blame-ignore-revs'), `# Formatierung\n${sha[0]}\n${sha[1]}\n`);
    try { expect(befund().stellen.map((s) => s.datei)).not.toContain('src/a.ts'); } finally { rmSync(join(ordner, '.git-blame-ignore-revs')); }
  });

  it('liest auch Namen mit Leerzeichen, Umlaut und Zeilenumbruch', () => {
    const satz = (sha: string, rest: string) => `\x1e${sha}\x1f2026-01-01\x1fM\x1fm@x\x1ffix: y\n${rest}`;
    const l = leseLog(`${satz('a', '1\t2\tsrc/ein tag.ts\0' + '3\t0\tsrc/\u00fcber\nzwei.ts\0')}\0${satz('b', '4\t5\t\0alt.ts\0neu.ts\0' + '-\t-\tbild.png\0')}`);
    expect(l[0]!.dateien).toEqual([{ pfad: 'src/ein tag.ts', zeilen: 3 }, { pfad: 'src/\u00fcber\nzwei.ts', zeilen: 3 }]);
    expect(l[1]!.dateien).toEqual([{ vorher: 'alt.ts', pfad: 'neu.ts', zeilen: 9 }, { pfad: 'bild.png', zeilen: 0 }]);
  });
});

describe('Ausgabe', () => {
  it('steht in Text und JSON gleich da und nennt keinen Autor', () => {
    const b = befund();
    const text = alsText(b, { sekunden: 0.4, mitBrain: false });
    expect(text).toContain('1. src/a.ts');
    expect(text).toContain('3 fixes in 4 changes, 30 changed lines, 2026-11-02 to 2026-11-04');
    expect(text).toContain('Not counted: 3 bot commits, 2 formatting, 2 with more than 40 code files.');
    expect(text).toContain('Together: 7 fix commits, 58 changed lines in 3 files.');
    expect(text).toContain('nothing was sent');
    const j = JSON.parse(alsJson(b)) as { spots: Array<{ file: string; fixes: number; lines: number }> };
    expect(j.spots.map((s) => [s.file, s.fixes, s.lines])).toEqual([['src/a.ts', 3, 30], ['src/b.ts', 2, 16], ['src/neu/c.ts', 2, 12]]);
    expect(text + alsJson(b)).not.toMatch(/Mina|example\.com|dependabot/);
  });

  it('ein Betreff kann das Terminal nicht umfaerben', () => {
    const [c] = leseLog('\x1ea\x1f2026-01-01\x1fM\x1fm@x\x1ffix: \x1b[31mrot\x07 \u202eabc\n1\t1\tx.ts\0');
    expect(c!.betreff).toBe('fix: [31mrot abc');
  });

  it('ohne wiederholten Fix sagt es das und bietet nichts an', () => {
    const roh: RohCommit[] = [{ sha: 'a', datum: '2026-01-01', bot: false, betreff: 'fix: x', dateien: [{ pfad: 'x.ts', zeilen: 1 }] }];
    const text = alsText(werteAus(roh), { sekunden: 0.1, mitBrain: true });
    expect(text).toContain('No file was fixed twice');
    expect(text).not.toContain('--protect');
  });
});

describe('Der Befehl', () => {
  const lauf = async (argv: string[], mitBrain: boolean, lerne = async () => '✅ stored') => {
    let aus = '';
    const gelernt: Array<Record<string, unknown>> = [];
    const code = await xrayBefehl({ argv, cwd: ordner, mitBrain, lerne: async (l) => { gelernt.push(l); return lerne(); }, schreib: (t) => { aus += t; }, seitStart: () => 0.3 });
    return { aus, code, gelernt };
  };

  it('speichert ohne --protect nie, auch nicht mit Brain', async () => {
    const { code, gelernt } = await lauf([], true);
    expect([code, gelernt.length]).toEqual([0, 0]);
  });

  it('--protect speichert genau die gezeigten Stellen, mit der Datei als Pfad', async () => {
    const { aus, code, gelernt } = await lauf(['--protect'], true);
    expect(code).toBe(0);
    expect(gelernt.map((l) => l.topic)).toEqual(['trouble-spot:src-a-ts', 'trouble-spot:src-b-ts', 'trouble-spot:src-neu-c-ts']);
    expect(gelernt[1]!.file_paths).toEqual(['src/b.ts', 'src/b.css']);
    expect(gelernt[0]).toMatchObject({ severity: 'major', outcome: 'success' });
    expect(String(gelernt[0]!.what_worked)).toMatch(/^src\/a\.ts was fixed 3 times in the last \d+ commits\. Before you change it, read: "fix\(login\)/);
    expect(aus).toContain('Stored 3 of 3');
  });

  it('--protect ohne Brain speichert nichts und nennt die eine Zeile, die beides tut', async () => {
    const { aus, code, gelernt } = await lauf(['--protect'], false);
    expect([code, gelernt.length]).toEqual([1, 0]);
    expect(aus).toMatch(/setup && .* xray --protect/);
    expect(aus).toContain('Not stored');
  });

  it('eine Ablehnung zaehlt nicht als gespeichert', async () => {
    const { aus, code } = await lauf(['--protect'], true, async () => '✋ **Update rejected:** x');
    expect(code).toBe(1);
    expect(aus).toContain('Stored 0 of 3');
  });

  it('kein Repo, falsche Zahl, Hilfe', async () => {
    expect((await lauf(['--repo', tmpdir()], false)).aus).toContain('No git repository');
    expect((await lauf(['--commits', 'viele'], false)).code).toBe(1);
    expect(BEKANNTE_BEFEHLE).toContain('xray');
    expect(befehlsHilfe(['xray', '--help'])).toContain('--protect');
  });
});

it.runIf(IM_MONOREPO)('dieselben Regeln und Themen wie die Karte in VS Code (repoInsights.ts)', () => {
  const vs = readFileSync(join(REPO_ROOT, 'sdk/vscode/src/lib/repoInsights.ts'), 'utf8');
  const hier = readFileSync(join(REPO_ROOT, 'sdk/mcp/src/xray.ts'), 'utf8');
  const muster = (quelle: string, name: string) => new RegExp(`const ${name} = ([\\s\\S]*?);\\n`).exec(quelle)?.[1];
  for (const name of ['BEGLEITER', 'TEST']) expect(muster(hier, name), name).toBe(muster(vs, name));
  expect(thema('src/Über/session.ts')).toBe('trouble-spot:src-uber-session-ts');
  expect(vs).toContain('`trouble-spot:${pfadThema(s.datei)}`');
  expect(alsLektion({ datei: 'a.ts', fixe: [], aenderungen: 0, zeilen: 0, mit: [] }, 9).topic).toBe('trouble-spot:a-ts');
});
