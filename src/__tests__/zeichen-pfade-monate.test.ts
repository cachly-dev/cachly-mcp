/**
 * Bug-Jagd 12/2026: drei Fehler, die still falsche Daten schrieben oder Sitzungen
 * abbrachen. Jeder Fall war vor dem Fix rot.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { aenderungenSeitLektionen } from '../datei-geaendert.js';
import { hookAusgabe } from '../einblendung.js';
import { gitLogArgumente, leseCommits } from '../git-lektionen.js';
import { gitLesen } from '../git-ohne-shell.js';
import { kuerzeAnWortgrenze, wohlgeformt } from '../kuerzen.js';
import { normalisiereZeit } from '../zeit-normalisieren.js';

/** So steht ein halbes Zeichen in JSON; die Claude-API lehnt das mit 400 ab. */
const HALB_IN_JSON = /\\ud[89ab][0-9a-f]{2}(?!\\ud[c-f])|(?<!\\ud[89ab][0-9a-f]{2})\\ud[c-f]/i;

describe('halbe Emojis verlassen den Server nicht', () => {
  it('kuerzeAnWortgrenze schneidet kein Emoji durch', () => {
    for (let max = 2; max < 16; max++) {
      const k = kuerzeAnWortgrenze('xxx🧠🧠🧠🧠🧠🧠🧠', max);
      expect(JSON.stringify(k), `max=${max}`).not.toMatch(HALB_IN_JSON);
      expect(k.length).toBeLessThanOrEqual(max);
    }
  });

  it('die Hook-Ausgabe ist auch mit einem halben Emoji sauberes JSON', () => {
    const halb = 'Lektion 🧠'.slice(0, 9);
    expect(JSON.stringify(halb)).toMatch(HALB_IN_JSON); // Gegenprobe
    const aus = hookAusgabe('UserPromptSubmit', halb, halb);
    expect(aus).not.toMatch(HALB_IN_JSON);
    expect(JSON.parse(aus).hookSpecificOutput.additionalContext).toBe('Lektion \uFFFD');
  });

  it('jede Werkzeugantwort ebenso', async () => {
    const { callToolHandler } = await import('../index.js');
    const r = await callToolHandler({ params: { name: 'cachly_tool', arguments: { tool: 'gibtesnicht🧠'.slice(0, 12) } } });
    expect(JSON.stringify(r)).toContain('gibtesnicht');
    expect(JSON.stringify(r)).not.toMatch(HALB_IN_JSON);
  }, 60_000);

  it('ganze Emojis bleiben, wie sie sind', () => {
    const t = '🧠 👩\u200d💻 ü € 𝐀';
    expect(wohlgeformt(t)).toBe(t);
  });
});

describe('Pfade mit Umlauten', () => {
  const repo = mkdtempSync(join(tmpdir(), 'cachly-umlaut-'));
  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd: repo });
  git('init', '-q');
  writeFileSync(join(repo, 'über.ts'), '1');
  git('add', '.');
  git('commit', '-qm', 'fix: über');
  writeFileSync(join(repo, 'über.ts'), '2');
  afterAll(() => rmSync(repo, { recursive: true, force: true }));

  it('eine geaenderte Datei wird erkannt, im Log und im Arbeitsordner', async () => {
    const [a] = await aenderungenSeitLektionen([{ ts: '2020-01-01T00:00:00Z', file_paths: ['über.ts'] }], { ordner: repo, env: {} });
    expect(a?.commits).toBe(1);
    expect(a?.offen).toEqual(['über.ts']);
  });

  it('brain_from_git speichert den echten Namen, nicht "\\303\\274ber.ts"', () => {
    expect(leseCommits(gitLesen(repo, gitLogArgumente('HEAD', 5)))[0].files).toEqual(['über.ts']);
  });
});

describe('Zeitangaben: Monatsende und Tageszeit', () => {
  const am31 = new Date(2026, 2, 31, 12);
  it.each([
    ['last month', 'last month (2026-02)'],
    ['letzten Monat', 'letzten Monat (2026-02)'],
    ['vor einem Monat', 'vor einem Monat (2026-02)'],
    ['4 months ago', '4 months ago (2025-11)'],
    ['vor 6 Monaten', 'vor 6 Monaten (2025-09)'],
  ])('am 31. Maerz: %s', (roh, soll) => expect(normalisiereZeit(roh, am31)).toBe(soll));

  it.each([
    ['heute Morgen lief es', 'heute (2026-03-31) Morgen lief es'],
    ['gestern morgen', 'gestern (2026-03-30) morgen'],
    ['vorgestern Morgen', 'vorgestern (2026-03-29) Morgen'],
    ['Jeden Morgen um 6', 'Jeden Morgen um 6'],
    ['der Job am Morgen', 'der Job am Morgen'],
    ['Guten Morgen', 'Guten Morgen'],
    ['Montag morgen', 'Montag morgen'],
  ])('die Tageszeit bekommt kein Datum: %s', (roh, soll) => expect(normalisiereZeit(roh, am31)).toBe(soll));

  it.each([
    ['wir deployen morgen', 'wir deployen morgen (2026-04-01)'],
    ['morgen früh', 'morgen (2026-04-01) früh'],
    ['Morgen deployen wir', 'Morgen (2026-04-01) deployen wir'],
    ['Fertig. Morgen folgt der Rest', 'Fertig. Morgen (2026-04-01) folgt der Rest'],
    ['übermorgen', 'übermorgen (2026-04-02)'],
  ])('der Tag nach heute schon: %s', (roh, soll) => expect(normalisiereZeit(roh, am31)).toBe(soll));
});
