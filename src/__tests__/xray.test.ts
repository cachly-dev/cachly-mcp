/**
 * cachly xray (xray.ts) an einem echten Repo mit bekannter Wahrheit: was als wiederholter Fix zaehlt und was nicht,
 * dass nichts hinausgeht, und was --protect speichert.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { alsJson, alsLektion, alsText, befundAus, leseLog, thema, xray, xrayBefehl, type Befund, type RohCommit } from '../xray.js';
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
    const text = alsText(befundAus(roh), { sekunden: 0.1, mitBrain: true });
    expect(text).toContain('No file was fixed twice');
    expect(text).not.toContain('--protect');
    expect(text).not.toContain('Changed most often'); // einmal geaendert ist keine Auskunft
    // Ohne Brain steht der naechste Schritt da, auch wenn es nichts zu zeigen gibt.
    expect(alsText(befundAus(roh), { sekunden: 0.1, mitBrain: false })).toContain('mcp-server@latest autopilot');
  });
});

// Kaltstart-Audit 28.12.2026: In 6 von 7 ueblichen Schreibweisen sagte xray nichts ueber das eigene Repo, eine Zeile
// `git log | sort | uniq -c` aber immer. Der erste Eindruck haengt an der Datei, nicht an der Betreffzeile.
describe('Commits, deren Betreff keinen Fix verraet', () => {
  const schreibweisen: Record<string, string[]> = {
    'GitHub-Vorgabe': ['Update checkout.ts', 'Update checkout.ts', 'Update login.ts', 'Update checkout.ts'],
    Deutsch: ['Kasse', 'Doppelte Abbuchung', 'Anmeldung', 'Leerer Warenkorb'],
    Japanisch: ['決済', '二重請求', 'ログイン', '空のカート'],
    Ticketnummern: ['SHOP-1 checkout', 'SHOP-2 checkout', 'SHOP-3 login', 'SHOP-4 checkout'],
    wip: ['wip', 'wip', 'wip', 'wip'],
  };
  const roh = (betreffe: string[]): RohCommit[] => betreffe.map((betreff, i) => ({
    sha: `${i}`.repeat(40), datum: `2026-01-0${9 - i}`, bot: false, betreff, dateien: [{ pfad: i === 2 ? 'src/login.ts' : 'src/checkout.ts', zeilen: 5 }, { pfad: 'package-lock.json', zeilen: 900 }],
  }));
  it.each(Object.entries(schreibweisen))('%s: nennt die am haeufigsten geaenderte Datei mit Beleg', (_, betreffe) => {
    const b = befundAus(roh(betreffe));
    expect(b.geaendert!.map((s) => [s.datei, s.aenderungen, s.zeilen])).toEqual([['src/checkout.ts', 3, 15]]);
    const text = alsText(b, { sekunden: 0.2, mitBrain: false });
    expect(text).toContain('1. src/checkout.ts\n   3 changes, 15 changed lines, 2026-01-06 to 2026-01-09');
    expect(text).toContain(`   - ${betreffe[0]} (00000000, 2026-01-09)`);
    expect(text).toMatch(/mcp-server@latest autopilot/);
    expect(JSON.parse(alsJson(b))).toMatchObject({ spots: [], most_changed: [{ file: 'src/checkout.ts', changes: 3, lines: 15, first: '2026-01-06', last: '2026-01-09' }] });
  });
  it('gibt es eine wiederholt reparierte Datei, bleibt es bei ihr', () => {
    const b = befund();
    expect(b).not.toHaveProperty('geaendert'); // die Erweiterung kennt das Feld nicht, und sie zeigt dieselben Zahlen
    expect(alsJson(b)).not.toContain('most_changed');
    expect(alsText(b, { sekunden: 0.1, mitBrain: false })).not.toContain('Changed most often');
  });
  it('geloeschte und erzeugte Dateien stehen nicht da', () => {
    const b = befundAus(roh(schreibweisen.wip!), { gibtEs: (d) => d !== 'src/checkout.ts' });
    expect(b).not.toHaveProperty('geaendert');
  });
  it('dieselben Regeln wie bei den Fixes: ohne Bots und Formatierung, unter dem heutigen Namen, Paare auf einem Platz', () => {
    const c = (sha: string, betreff: string, dateien: RohCommit['dateien'], bot = false): RohCommit => ({ sha, datum: '2026-01-05', bot, betreff, dateien });
    const [neu, alt, paar, oft] = [{ pfad: 'src/neu.ts', zeilen: 2 }, { pfad: 'src/alt.ts', zeilen: 2 }, { pfad: 'src/neu.css', zeilen: 1 }, { pfad: 'src/oft.ts', zeilen: 1 }];
    const b = befundAus([
      c('a', 'Kasse', [neu, paar]), c('b', 'umbenannt', [{ ...neu, vorher: 'src/alt.ts' }, paar]), c('d', 'Kasse', [alt, paar]),
      c('e', 'bump', [oft], true), c('f', 'bump', [oft], true), c('g', 'prettier', [oft]), c('h', 'prettier', [oft]), c('i', 'einmal', [oft]),
    ]);
    expect(b.geaendert!.map((s) => [s.datei, s.aenderungen, s.zeilen, s.mit])).toEqual([['src/neu.ts', 3, 6, ['src/neu.css']]]);
    expect(b.ausgelassen).toEqual({ bots: 2, formatierung: 2, gross: 0 });
    expect(b.fixe).toBe(0);
    expect(alsText(b, { sekunden: 0.1, mitBrain: false })).toContain('   - Kasse (a, 2026-01-05)\n   - umbenannt (b, 2026-01-05)\n   Same changes: src/neu.css\n');
  });
});

describe('Wenn Git nicht alles hergibt, steht der Grund da und was zu tun ist', () => {
  const lauf = async (argv: string[], cwd: string) => {
    let aus = '';
    const code = await xrayBefehl({ argv, cwd, mitBrain: false, lerne: async () => '', schreib: (t) => { aus += t; }, seitStart: () => 0.3 });
    return { aus, code };
  };
  const mitPfad = async <T>(pfad: string, tun: () => Promise<T>): Promise<T> => {
    const alt = process.env.PATH;
    process.env.PATH = pfad;
    try { return await tun(); } finally { process.env.PATH = alt; }
  };
  /** Ein `git`, das genau so scheitert wie das echte. */
  const scheinGit = (skript: string): string => {
    const o = mkdtempSync(join(ordner, '.git', 'schein-'));
    writeFileSync(join(o, 'git'), `#!/bin/sh\n${skript}\n`);
    chmodSync(join(o, 'git'), 0o755);
    return `${o}:/usr/bin:/bin`;
  };

  it('Klon mit Tiefe 1: abgeschnitten, mit dem Befehl fuer die ganze Geschichte', async () => {
    const o = mkdtempSync(join(tmpdir(), 'cachly-xray-flach-'));
    try {
      git(['clone', '-q', '--depth', '1', `file://${ordner}`, join(o, 'flach')]);
      const { aus, code } = await lauf([], join(o, 'flach'));
      expect(code).toBe(0);
      expect(aus).toContain('shallow clone');
      expect(aus).toContain('git fetch --unshallow');
      expect(aus).toContain('fetch-depth: 0');
      // Wer nur einen Commit wollte, dem fehlt nichts.
      expect((await lauf(['--commits', '1'], join(o, 'flach'))).aus).not.toContain('shallow');
    } finally { rmSync(o, { recursive: true, force: true }); }
    expect((await lauf([], ordner)).aus).not.toContain('shallow');
  });

  it('Repo ohne Commit', async () => {
    const o = mkdtempSync(join(tmpdir(), 'cachly-xray-leer-'));
    try {
      execFileSync('git', ['init', '-q', o]);
      const { aus, code } = await lauf([], o);
      expect(code).toBe(1);
      expect(aus).toContain('no commits yet');
      expect(aus).toMatch(/mcp-server@latest autopilot/);
    } finally { rmSync(o, { recursive: true, force: true }); }
  });

  it('--protect ohne wiederholten Fix sagt, dass nichts gespeichert wurde', async () => {
    const { aus, code } = await lauf(['--protect', '--commits', '1'], ordner);
    expect(code).toBe(0);
    expect(aus).toContain('Nothing was stored');
  });

  it.skipIf(process.platform === 'win32')('Git fehlt: nicht "No git repository", sondern woher man Git bekommt', async () => {
    const leer = mkdtempSync(join(ordner, '.git', 'leer-'));
    const { aus, code } = await mitPfad(leer, () => lauf([], ordner));
    expect(code).toBe(1);
    expect(aus).toContain('Git is not installed');
    expect(aus).toContain('https://git-scm.com/downloads');
    expect(aus).not.toContain('No git repository');
    // Einen Ordner, den es nicht gibt, meldet Node mit demselben Code.
    expect((await lauf([], join(ordner, 'gibt-es-nicht'))).aus).toContain('No git repository');
  });

  it.skipIf(process.platform === 'win32')('Ordner eines anderen Nutzers (Container, WSL): der Befehl, der ihn freigibt', async () => {
    // Wie das echte Git: deutsch auf einem deutschen Rechner, englisch mit LC_ALL=C. Nur Englisch versteht xray.
    const pfad = scheinGit(`[ "$LC_ALL" = C ] && echo "fatal: detected dubious ownership in repository at '/work/shop'" >&2 || echo "Schwerwiegend: zweifelhafte Eigentümerschaft" >&2; exit 128`);
    const { aus, code } = await mitPfad(pfad, () => lauf([], ordner));
    expect(code).toBe(1);
    expect(aus).toContain('git config --global --add safe.directory "/work/shop"');
    expect(aus).not.toContain('No git repository');
  });

  it.skipIf(process.platform === 'win32')('Git liest den Verlauf nicht: kein "no commits yet"', async () => {
    const pfad = scheinGit(`case "$*" in *" log "*) exit 1;; *show-toplevel*) printf '%s\\nfalse\\n' "$PWD";; esac`);
    const { aus, code } = await mitPfad(pfad, () => lauf([], ordner));
    expect(code).toBe(1);
    expect(aus).toContain('xray --commits 20');
    expect(aus).not.toContain('no commits yet');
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
  // Der Waechter dazu steht in sdk/vscode/src/lib/xray.test.ts, laeuft aber nicht, wenn sich nur xray.ts hier aendert.
  const karte = readFileSync(join(REPO_ROOT, 'sdk/vscode/src/lib/xray.ts'), 'utf8').replace('istReparatur(c.betreff)', "commitArt(c.betreff) === 'fix'");
  const funktion = (quelle: string, name: string) => new RegExp(`function ${name}\\([\\s\\S]*?\\n}\\n`).exec(quelle)?.[0] ?? `${name} fehlt`;
  for (const name of ['leseLog', 'werteAus', 'istVonHand']) expect(funktion(hier, name), name).toBe(funktion(karte, name));
  expect(Object.keys(befund()).sort()).toEqual(['ausgelassen', 'commits', 'fixe', 'fixeAnStellen', 'ohneZeilen', 'stellen']);
  expect(Object.keys(xray(ordner)).sort()).toEqual(['art', 'befund', 'wurzel']);
  expect(thema('src/Über/session.ts')).toBe('trouble-spot:src-uber-session-ts');
  expect(vs).toContain('`trouble-spot:${pfadThema(s.datei)}`');
  expect(alsLektion({ datei: 'a.ts', fixe: [], aenderungen: 0, zeilen: 0, mit: [] }, 9).topic).toBe('trouble-spot:a-ts');
});
