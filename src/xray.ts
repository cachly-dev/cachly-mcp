/**
 * `cachly xray`: welche Dateien dieses Repos immer wieder repariert wurden. Ohne Konto, ohne Netz, in Sekunden.
 *
 * ── Warum (27.12.2026) ──────────────────────────────────────────────────────
 *
 * Wer cachly ausprobiert, sah bis zur Anmeldung nichts ueber sein eigenes Projekt. Der teuerste Teil der Vergangenheit
 * steht aber schon in Git: dieselbe Datei, dreimal gefixt. Die Karte in VS Code zeigt das seit Dezember fuer 30 Commits
 * (sdk/vscode/src/lib/repoInsights.ts); hier gibt es dieselbe Auskunft fuer jedes Terminal und die letzten 100 Commits.
 *
 * ── Was zaehlt ──────────────────────────────────────────────────────────────
 *
 *   - Ein Fix ist, was commit-art.ts so einteilt. Eine Stelle ist eine Datei mit mindestens zwei Fixes.
 *   - Rang: zuerst die Zahl der Fixes, dann die in ihnen geaenderten Zeilen. Nur Gezaehltes, keine geschaetzte Zeit.
 *   - Umbenannte Dateien zaehlen unter ihrem heutigen Namen weiter.
 *   - Es zaehlen nicht: Tests, Texte, Lockfiles und Erzeugtes (sie begleiten einen Fix nur), Merges, Bots, Formatierung,
 *     was in .git-blame-ignore-revs steht, und Commits mit mehr als GROSSER_COMMIT der uebrigen Dateien.
 *   - Wiederholt sich kein Fix, stehen die am haeufigsten geaenderten Dateien da (28.12.2026). commit-art.ts liest vor
 *     allem Conventional Commits: Bei "Update x.ts", "wip", Ticketnummern oder einem anderen Betreff als Englisch kam
 *     sonst gar nichts ueber das eigene Repo, und `git log | sort | uniq -c` sagte mehr.
 *
 * ── Was hinausgeht ──────────────────────────────────────────────────────────
 *
 * Nichts. `git log` laeuft ohne Netz (auch ein Teil-Klon laedt nichts nach), Namen von Autoren dienen nur dazu, Bots zu
 * erkennen, und stehen in keiner Ausgabe. Erst `--protect` legt genau die gezeigten Stellen im Brain ab.
 */

import { closeSync, existsSync, openSync, readFileSync, readSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { leseFlag, ersterFreierWert } from './cli-argumente.js';
import { commitArt } from './commit-art.js';

export const COMMITS = 100;
const COMMITS_MAX = 2000;
/** So viele Stellen stehen in der Antwort. */
export const STELLEN = 5;
/** Ab so vielen Code-Dateien sagt ein Commit nichts ueber eine Stelle: Umzug, Import, Massenaenderung. */
export const GROSSER_COMMIT = 40;
const FRIST_MS = 10_000;
const AUFRUF = 'npx -y @cachly-dev/mcp-server@latest';

export interface Fix { sha: string; datum: string; betreff: string; zeilen: number }
export interface Stelle {
  /** Relativ zur Wurzel des Repos, mit dem heutigen Namen. */
  datei: string;
  /** Neueste zuerst. */
  fixe: Fix[];
  /** Alle gezaehlten Commits, die sie anfassen. */
  aenderungen: number;
  /** In den Fixes geaenderte Zeilen dieser Datei (dazu und weg). */
  zeilen: number;
  /** Andere Dateien mit genau denselben Fixes: Kopien und Paare stehen zusammen, nicht je auf einem Platz. */
  mit: string[];
}
export interface Befund {
  /** Gelesene Commits ohne Merges. */
  commits: number;
  /** Davon ausgelassen. */
  ausgelassen: { bots: number; formatierung: number; gross: number };
  fixe: number;
  stellen: Stelle[];
  /** Verschiedene Fix-Commits an den gezeigten Stellen. */
  fixeAnStellen: number;
  /** Nur bei einem Teil-Klon ohne Dateiinhalte: Zeilen sind dann nicht zaehlbar. */
  ohneZeilen: boolean;
  /** Nur wenn es keine Stelle gibt: mindestens zweimal geaendert, die haeufigsten zuerst. `fixe` sind hier alle Aenderungen. */
  geaendert?: Stelle[];
}

// ── Git lesen ────────────────────────────────────────────────────────────────

const SATZ = '\x1e';
const FELD = '\x1f';

/**
 * Ohne GIT_DIR und Verwandte: aus einem Git-Hook gestartet, zeigten sie auf ein anderes Repo. Kein Nachladen, keine
 * Rueckfrage. Englisch (LC_ALL), weil xray() eine Meldung von Git liest.
 */
export function gitUmgebung(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const rest = Object.fromEntries(Object.entries(env).filter(([k]) => !/^GIT_/i.test(k)));
  return { ...rest, LC_ALL: 'C', GIT_NO_LAZY_FETCH: '1', GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' };
}
const git = (ordner: string, args: string[]): string => execFileSync('git', [
  '-c', 'core.quotePath=false', '-c', 'core.fsmonitor=false', '-c', 'log.showSignature=false', '-c', 'protocol.allow=never', '-c', 'diff.renameLimit=400',
  '--no-pager', ...args,
], { cwd: ordner, env: gitUmgebung(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: FRIST_MS, maxBuffer: 256 * 1024 * 1024, windowsHide: true });

const FORMAT = `--pretty=format:%x1e%H%x1f%ad%x1f%an%x1f%ae%x1f%s`;

export interface RohCommit {
  sha: string;
  datum: string;
  bot: boolean;
  betreff: string;
  dateien: Array<{ pfad: string; vorher?: string; zeilen: number }>;
}

const BOT = /\[bot\]|\b(?:dependabot|renovate|greenkeeper|snyk-bot|github-actions|pre-commit-ci|semantic-release|allcontributors)\b/i;
/** Ein Betreff kann von jedem stammen: keine Steuerzeichen ins Terminal. */
// eslint-disable-next-line no-control-regex
const ohneSteuerzeichen = (s: string): string => s.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim();

/** Zerlegt `git log -z --numstat` (oder --name-only: dann ohne Zeilen). */
export function leseLog(ausgabe: string): RohCommit[] {
  return ausgabe.split(SATZ).slice(1).map((satz) => {
    const ende = satz.search(/[\n\0]/);
    const kopf = (ende < 0 ? satz : satz.slice(0, ende)).split(FELD);
    const [sha = '', datum = '', name = '', mail = ''] = kopf;
    const teile = ende < 0 ? [] : satz.slice(ende + 1).split('\0');
    const dateien: RohCommit['dateien'] = [];
    for (let i = 0; i < teile.length; i++) {
      const t = teile[i]!.replace(/^\n/, '');
      if (!t) continue;
      const m = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(t);
      if (!m) { dateien.push({ pfad: t, zeilen: 0 }); continue; }
      const zeilen = (Number(m[1]) || 0) + (Number(m[2]) || 0);
      // Umbenannt: der Pfad ist leer, alter und neuer Name folgen einzeln.
      if (m[3]) dateien.push({ pfad: m[3], zeilen });
      else { dateien.push({ vorher: teile[i + 1] ?? '', pfad: teile[i + 2] ?? '', zeilen }); i += 2; }
    }
    return { sha, datum, bot: BOT.test(name) || BOT.test(mail), betreff: ohneSteuerzeichen(kopf.slice(4).join(' ')), dateien };
  });
}

// ── Auswerten ────────────────────────────────────────────────────────────────

/** Dateien, die ein Fix nur begleitet. Dieselben Muster wie in VS Code (xray.test.ts haelt beide gleich). */
const BEGLEITER = [
  /(^|\/)(node_modules|vendor|dist|build|out|coverage|generated|__snapshots__|__generated__)\//i,
  /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|composer\.lock|go\.sum|package\.json)$/i,
  /\.(lock|md|mdx|rst|txt|snap|map|svg|png|jpe?g|gif|ico|webp|pdf|woff2?|min\.js|min\.css)$/i,
];
const TEST = /(^|\/)(tests?|__tests__|specs?|e2e|testdata|fixtures|__fixtures__)\/|[._-](test|spec)\.[^/]+$|(^|\/)test_[^/]+$|_test\.[^/]+$|(Test|Tests|Spec)\.(java|kt|cs|swift|scala|php)$/;
/** Dazu, was in diesem Umfang auffiel: erzeugte Dateien mit der Endung im Namen. */
const ERZEUGT = /\.(gen|generated|pb)\.[^/.]+$/i;
const zaehlt = (datei: string): boolean => !TEST.test(datei) && !ERZEUGT.test(datei) && !BEGLEITER.some((m) => m.test(datei));

/** Aufraeumen ist keine Reparatur, auch wenn "fix" davorsteht ("fix lint", "fix: formatting"). */
const FORMATIERUNG = /\b(?:prettier|eslint|gofmt|rustfmt|format(?:ting|ted)?|lint(?:s|ing|er)?|whitespace|typos?|spelling|code ?style)\b/i;

export function werteAus(alle: RohCommit[], { gibtEs = () => true, ignoriert = new Set<string>(), hoechstens = STELLEN }: {
  gibtEs?: (datei: string) => boolean; ignoriert?: ReadonlySet<string>; hoechstens?: number;
} = {}): Befund {
  const ausgelassen = { bots: 0, formatierung: 0, gross: 0 };
  const stellen = new Map<string, Stelle>();
  /** Alter Name -> heutiger Name. Der Verlauf kommt vom Neuesten zum Aeltesten. */
  const heute = new Map<string, string>();
  let fixe = 0;
  let zeilenGesehen = false;
  for (const c of alle) {
    const dateien = c.dateien.map((d) => {
      const name = heute.get(d.pfad) ?? d.pfad;
      if (d.vorher) heute.set(d.vorher, name);
      zeilenGesehen ||= d.zeilen > 0;
      return { name, zeilen: d.zeilen };
    });
    if (c.bot) { ausgelassen.bots++; continue; }
    if (FORMATIERUNG.test(c.betreff) || ignoriert.has(c.sha)) { ausgelassen.formatierung++; continue; }
    const istFix = commitArt(c.betreff) === 'fix';
    if (istFix) fixe++;
    const code = dateien.filter((d) => zaehlt(d.name));
    if (code.length > GROSSER_COMMIT) { ausgelassen.gross++; continue; }
    for (const d of code) {
      const s = stellen.get(d.name) ?? { datei: d.name, fixe: [], aenderungen: 0, zeilen: 0, mit: [] };
      s.aenderungen++;
      if (istFix) { s.fixe.push({ sha: c.sha, datum: c.datum, betreff: c.betreff, zeilen: d.zeilen }); s.zeilen += d.zeilen; }
      stellen.set(d.name, s);
    }
  }
  const beste: Stelle[] = [];
  const jeFixe = new Map<string, Stelle>();
  for (const s of [...stellen.values()].filter((x) => x.fixe.length >= 2)
    .sort((a, b) => b.fixe.length - a.fixe.length || b.zeilen - a.zeilen || (a.datei < b.datei ? -1 : 1))) {
    const schluessel = s.fixe.map((f) => f.sha).join();
    const schon = jeFixe.get(schluessel);
    if ((!schon && beste.length >= hoechstens) || !gibtEs(s.datei)) continue;
    if (schon) { schon.mit.push(s.datei); continue; }
    jeFixe.set(schluessel, s);
    beste.push(s);
  }
  return {
    commits: alle.length, ausgelassen, fixe, stellen: beste,
    fixeAnStellen: new Set(beste.flatMap((s) => s.fixe.map((f) => f.sha))).size,
    ohneZeilen: !zeilenGesehen && alle.some((c) => c.dateien.length > 0),
  };
}

/**
 * werteAus(), und wenn sich kein Fix wiederholt, dazu die am haeufigsten geaenderten Dateien. Dafuer rechnet
 * werteAus() ein zweites Mal, als waere jeder Commit ein Fix: So gelten dieselben Regeln fuer Bots, Umbenanntes und
 * Erzeugtes. In werteAus() selbst gehoert das nicht, sie steht wortgleich in sdk/vscode/src/lib/xray.ts.
 */
export function befundAus(alle: RohCommit[], wie: Parameters<typeof werteAus>[1] = {}): Befund {
  const b = werteAus(alle, wie);
  if (b.stellen.length) return b;
  const betreff = new Map(alle.map((c) => [c.sha, c.betreff]));
  const alsFix = alle.map((c) => (FORMATIERUNG.test(c.betreff) ? c : { ...c, betreff: 'fix: x' }));
  const geaendert = werteAus(alsFix, wie).stellen.map((s) => ({ ...s, fixe: s.fixe.map((f) => ({ ...f, betreff: betreff.get(f.sha)! })) }));
  return geaendert.length ? { ...b, geaendert } : b;
}

export type Xray =
  /** `flach`: Der Klon ist abgeschnitten, und es fehlen Commits, nach denen gefragt war. */
  | { art: 'befund'; wurzel: string; befund: Befund; flach?: true }
  | { art: 'kein-repo'; ordner: string }
  | { art: 'kein-git' }
  /** Git liest einen Ordner nicht, der einem anderen Nutzer gehoert: Container, WSL, sudo. */
  | { art: 'fremder-ordner'; ordner: string }
  | { art: 'keine-commits'; wurzel: string }
  | { art: 'unlesbar'; wurzel: string };

/** Liest und wertet aus. Wirft nie. */
export function xray(ordner: string, commits = COMMITS): Xray {
  let wurzel: string;
  let abgeschnitten: boolean;
  try {
    const [oben = '', flach] = git(ordner, ['rev-parse', '--show-toplevel', '--is-shallow-repository']).split('\n');
    wurzel = oben.trim();
    abgeschnitten = flach?.trim() === 'true';
  } catch (e) {
    const fehler = e as { code?: unknown; stderr?: unknown };
    // ENOENT kommt auch, wenn es den Ordner nicht gibt.
    if (fehler.code === 'ENOENT' && existsSync(ordner)) return { art: 'kein-git' };
    const fremd = /dubious ownership in repository at '([^']+)'/i.exec(String(fehler.stderr));
    if (fremd) return { art: 'fremder-ordner', ordner: fremd[1]! };
    return { art: 'kein-repo', ordner };
  }
  const lies = (...wie: string[]) => leseLog(git(wurzel, ['log', '-n', String(commits), '--no-merges', '--date=short', '-z', ...wie, FORMAT]));
  let alle: RohCommit[];
  try { alle = lies('--numstat', '-M'); } catch {
    // Teil-Klon ohne Dateiinhalte: Namen genuegen fuer die Rangfolge, Zeilen gibt es dann nicht.
    try { alle = lies('--name-only', '--no-renames'); } catch {
      try { git(wurzel, ['rev-parse', '--verify', '-q', 'HEAD']); return { art: 'unlesbar', wurzel }; } catch { return { art: 'keine-commits', wurzel }; }
    }
  }
  if (!alle.length) return { art: 'keine-commits', wurzel };
  let ignoriert = new Set<string>();
  try { ignoriert = new Set(readFileSync(join(wurzel, '.git-blame-ignore-revs'), 'utf8').match(/^[0-9a-f]{40}\b/gm) ?? []); } catch { /* gibt es selten */ }
  const befund = befundAus(alle, { gibtEs: (d) => istVonHand(join(wurzel, d)), ignoriert });
  return { art: 'befund', wurzel, befund, ...(abgeschnitten && alle.length < commits ? { flach: true } : {}) };
}

/** Gibt es die Datei noch, und ist sie von Hand geschrieben? Erzeugte sagen es in den ersten Zeilen. */
function istVonHand(pfad: string): boolean {
  try {
    const fd = openSync(pfad, 'r');
    try {
      const puffer = Buffer.alloc(600);
      const n = readSync(fd, puffer, 0, puffer.length, 0);
      return !/@generated|do not edit|auto-?generated|code generated|nicht von hand/i.test(puffer.toString('utf8', 0, n));
    } finally { closeSync(fd); }
  } catch { return false; }
}

// ── Ausgabe ──────────────────────────────────────────────────────────────────

const zahl = (n: number, wort: string): string => `${n.toLocaleString('en-US')} ${wort}${n === 1 ? '' : wort.endsWith('x') ? 'es' : 's'}`;
const beleg = (f: Fix): string => `${f.betreff} (${f.sha.slice(0, 8)}, ${f.datum})`;
const zwillinge = (was: string, { mit }: Stelle): string[] =>
  (mit.length ? [`   Same ${was}: ${mit.slice(0, 2).join(', ')}${mit.length > 2 ? ` and ${zahl(mit.length - 2, 'more file')}` : ''}`] : []);

/** Warum es nichts zu zeigen gibt, und was als Naechstes geht. */
const absage = (x: Exclude<Xray, { art: 'befund' }>): string => {
  switch (x.art) {
    case 'kein-git': return `Git is not installed on this computer, or not on your PATH. xray reads your git history.\nInstall it from https://git-scm.com/downloads, open a new terminal and run: ${AUFRUF} xray\n`;
    case 'fremder-ordner': return `Git does not read ${x.ordner}: the folder belongs to another user (common in containers, WSL and with sudo).\nIf you trust it, run this once: git config --global --add safe.directory "${x.ordner}"\nThen again: ${AUFRUF} xray\n`;
    case 'kein-repo': return `No git repository at ${x.ordner}. Run this in your project: ${AUFRUF} xray\n`;
    case 'keine-commits': return `The git repository at ${x.wurzel} has no commits yet. Run xray again after your first commits.\nTo let your AI remember from the first commit on: ${AUFRUF} autopilot\n`;
    case 'unlesbar': return `Git could not read the history of ${x.wurzel} within ${FRIST_MS / 1000} s. Ask for less: ${AUFRUF} xray --commits 20\n`;
  }
};

export function alsText(b: Befund, { sekunden, mitBrain, flach = false }: { sekunden: number; mitBrain: boolean; flach?: boolean }): string {
  const weg = [
    b.ausgelassen.bots ? zahl(b.ausgelassen.bots, 'bot commit') : '',
    b.ausgelassen.formatierung ? `${b.ausgelassen.formatierung} formatting` : '',
    b.ausgelassen.gross ? `${b.ausgelassen.gross} with more than ${GROSSER_COMMIT} code files` : '',
  ].filter(Boolean);
  const kopf = [
    `cachly xray: last ${zahl(b.commits, 'commit')} (merges left out), ${zahl(b.fixe, 'fix')}. Read on this computer in ${sekunden.toFixed(1)} s, nothing was sent.`,
    ...(weg.length ? [`Not counted: ${weg.join(', ')}.`] : []),
    ...(flach ? ['This is a shallow clone: Git has only a part of the history here. For all of it: git fetch --unshallow', '(in GitHub Actions: fetch-depth: 0 for actions/checkout)'] : []),
    '',
  ];
  const spanne = (juengste: Fix, aelteste: Fix): string => (juengste.datum === aelteste.datum ? juengste.datum : `${aelteste.datum} to ${juengste.datum}`);
  if (!b.stellen.length) {
    const oft = b.geaendert ?? [];
    return [
      ...kopf,
      b.fixe ? 'No file was fixed twice in these commits.' : 'No file was fixed twice: none of these commit messages reads like a fix.',
      ...(oft.length ? ['', 'Changed most often:'] : []),
      '',
      ...oft.flatMap((s, i) => [
        `${i + 1}. ${s.datei}`,
        `   ${zahl(s.aenderungen, 'change')}${b.ohneZeilen ? '' : `, ${zahl(s.zeilen, 'changed line')}`}, ${spanne(s.fixe[0]!, s.fixe.at(-1)!)}`,
        ...s.fixe.slice(0, 2).map((f) => `   - ${beleg(f)}`),
        ...zwillinge('changes', s),
        '',
      ]),
      ...(mitBrain
        ? ['Your AI keeps what a change taught you: after your next fix, ask it to save a cachly lesson.']
        : ['Let your AI remember what these changes taught you:', `  ${AUFRUF} autopilot`, '  (connects a free Brain and your editor, and starts with this history)']),
      `More history: ${AUFRUF} xray --commits 500`,
      '',
    ].join('\n');
  }
  const stellen = b.stellen.flatMap((s, i) => [
    `${i + 1}. ${s.datei}`,
    `   ${zahl(s.fixe.length, 'fix')} in ${zahl(s.aenderungen, 'change')}${b.ohneZeilen ? '' : `, ${zahl(s.zeilen, 'changed line')}`}, ${spanne(s.fixe[0]!, s.fixe.at(-1)!)}`,
    ...s.fixe.slice(0, 3).map((f) => `   - ${beleg(f)}`),
    ...(s.fixe.length > 3 ? [`   - … and ${s.fixe.length - 3} more`] : []),
    ...zwillinge('fixes', s),
    '',
  ]);
  const zeilen = b.stellen.reduce((n, s) => n + s.zeilen, 0);
  return [
    ...kopf,
    'Fixed again and again:',
    '',
    ...stellen,
    `Together: ${zahl(b.fixeAnStellen, 'fix commit')}${b.ohneZeilen ? '' : `, ${zahl(zeilen, 'changed line')}`} in ${zahl(b.stellen.length, 'file')}.`,
    '',
    'Let your AI read these fixes before it edits one of these files:',
    mitBrain ? `  ${AUFRUF} xray --protect` : `  ${AUFRUF} setup && ${AUFRUF} xray --protect`,
    mitBrain ? '  (stores the list above in your Brain)' : '  (setup connects a Brain and your editor; then the list above is stored there)',
    '',
  ].join('\n');
}

/** Dieselbe Auskunft fuer Programme. Ohne Autoren. */
export const alsJson = (b: Befund): string => JSON.stringify({
  commits: b.commits, fixes: b.fixe, skipped: { bots: b.ausgelassen.bots, formatting: b.ausgelassen.formatierung, large: b.ausgelassen.gross },
  spots: b.stellen.map((s) => ({
    file: s.datei, fixes: s.fixe.length, changes: s.aenderungen, ...(b.ohneZeilen ? {} : { lines: s.zeilen }),
    ...(s.mit.length ? { same_fixes: s.mit } : {}), first: s.fixe.at(-1)!.datum, last: s.fixe[0]!.datum, commits: s.fixe.map((f) => ({ sha: f.sha, date: f.datum, subject: f.betreff })),
  })),
  // Nur ohne Stelle, wie im Text.
  ...(b.geaendert ? { most_changed: b.geaendert.map((s) => ({
    file: s.datei, changes: s.aenderungen, ...(b.ohneZeilen ? {} : { lines: s.zeilen }), ...(s.mit.length ? { same_changes: s.mit } : {}), first: s.fixe.at(-1)!.datum, last: s.fixe[0]!.datum,
  })) } : {}),
}, null, 2);

/** Thema wie bei der Karte in VS Code: dieselbe Datei ergibt dieselbe Lektion, nicht zwei. */
export const thema = (datei: string): string => `trouble-spot:${datei.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss')
  .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(-60).replace(/^-+/, '')}`;

/** Was `--protect` je Stelle speichert: der Text der Ausgabe, mit der Datei als Pfad. Der Editor-Hook zeigt ihn vor dem Aendern. */
export const alsLektion = (s: Stelle, commits: number): Record<string, unknown> => ({
  topic: thema(s.datei), outcome: 'success', severity: s.fixe.length >= 3 ? 'major' : 'minor', file_paths: [s.datei, ...s.mit.slice(0, 4)], tags: ['git-history', 'xray'],
  what_worked: `${s.datei} was fixed ${s.fixe.length} times in the last ${commits} commits. Before you change it, read: ${s.fixe.slice(0, 3).map((f) => `"${f.betreff}" (${f.sha.slice(0, 8)}, ${f.datum})`).join('; ')}.`,
  context: `Counted by cachly xray from git, last ${commits} commits`,
  grund: `Counted again by xray: ${s.fixe.length} fixes in ${s.aenderungen} changes`,
});

export interface XrayAufruf {
  argv: readonly string[];
  cwd: string;
  /** Gibt es Schluessel und Brain auf diesem Rechner? */
  mitBrain: boolean;
  /** Speichert eine Lektion; der Text ist die Antwort von learn_from_attempts. */
  lerne: (lektion: Record<string, unknown>) => Promise<string>;
  schreib: (text: string) => void;
  /** Seit dem Start des Prozesses, in Sekunden. */
  seitStart: () => number;
}

/** Der Befehl. Gibt den Exit-Code zurueck. */
export async function xrayBefehl(a: XrayAufruf): Promise<number> {
  const roh = leseFlag(a.argv, 'commits');
  const commits = roh === undefined ? COMMITS : Number(roh);
  if (!Number.isInteger(commits) || commits < 1 || commits > COMMITS_MAX) {
    a.schreib(`--commits must be a number from 1 to ${COMMITS_MAX}.\n`);
    return 1;
  }
  const ordner = resolve(a.cwd, leseFlag(a.argv, 'repo') ?? ersterFreierWert(a.argv, ['commits', 'repo']) ?? '.');
  const x = xray(ordner, commits);
  if (x.art !== 'befund') { a.schreib(absage(x)); return 1; }
  const { befund } = x;
  const alsProgramm = a.argv.includes('--json');
  if (alsProgramm) a.schreib(`${alsJson(befund)}\n`);
  else a.schreib(alsText(befund, { sekunden: a.seitStart(), mitBrain: a.mitBrain, flach: x.flach }));
  if (!a.argv.includes('--protect')) return 0;
  if (!befund.stellen.length) {
    if (!alsProgramm) a.schreib('Nothing was stored: --protect keeps files that were fixed at least twice.\n');
    return 0;
  }
  if (!a.mitBrain) {
    a.schreib('Not stored: there is no Brain on this computer yet. The line above sets one up first.\n');
    return 1;
  }
  let gut = 0;
  for (const s of befund.stellen) {
    const antwort = await a.lerne(alsLektion(s, befund.commits)).catch((e: unknown) => `❌ ${(e as Error).message}`);
    if (/^\s*(?:❌|✋|⚠️)/.test(antwort)) a.schreib(`Not stored: ${s.datei}. ${antwort.split('\n')[0]}\n`);
    else gut++;
  }
  a.schreib(`Stored ${gut} of ${befund.stellen.length} in your Brain. With the editor hooks from \`setup\`, your AI sees the note before it edits one of these files.\n`);
  return gut === befund.stellen.length ? 0 : 1;
}
