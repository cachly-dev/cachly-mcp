import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  abrufFrage, abrufZeilen, ersterAbruf, istUnbeaufsichtigt, lektionAusKandidat, starkeKandidaten,
  zerlegeAbrufLog, type AbrufCommit, type ErsterAbrufAbhaengigkeiten,
} from '../erster-abruf.js';

/*
 * Minute 0 (Sprint 1A): autopilot speichert EINE echte Lektion aus einem
 * Fix- oder Entscheidungs-Commit und ruft sie sofort ueber den Werkzeugweg
 * wieder ab. Nie erfunden, nie blockierend.
 */

const satz = (sha: string, subject: string, body = '') => `${sha}\x1f${sha.slice(0, 7)}\x1f${subject}\x1f${body}\x1e`;
const LOG = [
  satz('a'.repeat(40), 'chore: bump version to 1.2.3'),
  satz('b'.repeat(40), 'fix(auth): token refresh loop on expired session', 'Root cause: the refresh handler retried with the old token because the cache was read before the write finished.'),
  satz('c'.repeat(40), 'docs: update readme'),
  satz('d'.repeat(40), 'Revert "fix: something broke"'),
  satz('e'.repeat(40), 'Switch to pgbouncer instead of direct connections', 'Decided after the outage.'),
  satz('f'.repeat(40), 'fix typo'),
  satz('1'.repeat(40), 'fix: retry upload on 503 from storage'),
].join('\n');

function deps(ueber: Partial<ErsterAbrufAbhaengigkeiten> = {}, antworten: Record<string, string> = {}) {
  const aufrufe: Array<{ name: string; args: Record<string, unknown> }> = [];
  const d: ErsterAbrufAbhaengigkeiten = {
    ordner: '/repo',
    instanceId: 'inst-1',
    env: {},
    istGitRepo: () => true,
    leseLog: () => LOG,
    werkzeug: async (name, args) => {
      aufrufe.push({ name, args });
      if (name === 'smart_recall') return antworten.smart_recall ?? `**💡 fix:commit-bbbbbbb** (success)\n> token refresh loop`;
      return antworten[name] ?? '✅ Lesson saved';
    },
    ...ueber,
  };
  return { d, aufrufe };
}

describe('starkeKandidaten', () => {
  it('nimmt hoechstens 3 echte Fix- oder Entscheidungs-Commits, den begruendeten zuerst', () => {
    const k = starkeKandidaten(zerlegeAbrufLog(LOG));
    expect(k.length).toBeLessThanOrEqual(3);
    expect(k[0]!.kurz).toBe('bbbbbbb');
    expect(k.map((x) => x.subject)).not.toContain('chore: bump version to 1.2.3');
    expect(k.map((x) => x.subject)).not.toContain('fix typo');
    expect(k.some((x) => x.subject.startsWith('Revert'))).toBe(false);
    expect(k.some((x) => x.art === 'decision')).toBe(true);
  });

  it('erfindet nichts: ohne passende Commits eine leere Liste', () => {
    const nur = [satz('a'.repeat(40), 'docs: update readme'), satz('c'.repeat(40), 'chore: bump deps')].join('\n');
    expect(starkeKandidaten(zerlegeAbrufLog(nur))).toEqual([]);
    expect(starkeKandidaten([])).toEqual([]);
  });

  it('zerlegt kaputte Zeilen nicht zu Commits', () => {
    expect(zerlegeAbrufLog('garbage\nmore')).toEqual([]);
  });
});

describe('Lektion und Frage', () => {
  const k = starkeKandidaten(zerlegeAbrufLog(LOG))[0]!;
  it('nennt den Commit als Quelle und traegt die Begruendung mit', () => {
    const l = lektionAusKandidat(k, 'inst-1');
    expect(l.topic).toBe('fix:commit-bbbbbbb');
    expect(String(l.what_worked)).toContain('source: commit bbbbbbb');
    expect(String(l.what_worked)).toContain('Root cause');
    expect(l.instance_id).toBe('inst-1');
  });
  it('fragt ohne Praefix', () => {
    expect(abrufFrage(k)).toBe('token refresh loop on expired session');
  });
});

describe('ersterAbruf', () => {
  it('speichert genau eine Lektion und ruft sie ueber smart_recall ab', async () => {
    const { d, aufrufe } = deps();
    const e = await ersterAbruf(d);
    expect(aufrufe.map((a) => a.name)).toEqual(['learn_from_attempts', 'smart_recall']);
    expect(e).toMatchObject({ status: 'ok', quelle: 'bbbbbbb', treffer: 1 });
    const zeilen = abrufZeilen(e).join('\n');
    expect(zeilen).toContain('Your project has a memory now.');
    expect(zeilen).toContain('Source:   commit bbbbbbb');
    expect(zeilen).toContain('Recalled: 1 matching lesson');
    expect(zeilen).not.toContain('\u2014');
  });

  it('behauptet keinen Treffer, den der Abruf nicht hatte', async () => {
    const { d } = deps({}, { smart_recall: 'No matching lessons.' });
    const e = await ersterAbruf(d);
    expect(e).toMatchObject({ status: 'ok', treffer: 0 });
    expect(abrufZeilen(e).join('\n')).not.toContain('Recalled: 1');
  });

  it('ohne Git-Repo: still uebersprungen, kein Werkzeugaufruf', async () => {
    const { d, aufrufe } = deps({ istGitRepo: () => false });
    const e = await ersterAbruf(d);
    expect(e).toEqual({ status: 'uebersprungen', grund: 'kein_git' });
    expect(aufrufe).toEqual([]);
    expect(abrufZeilen(e)).toEqual([]);
  });

  it('in CI: nichts gespeichert', async () => {
    const { d, aufrufe } = deps({ env: { CI: 'true' } });
    expect(await ersterAbruf(d)).toEqual({ status: 'uebersprungen', grund: 'ci' });
    expect(aufrufe).toEqual([]);
    expect(istUnbeaufsichtigt({ CI: 'false' })).toBe(false);
    expect(istUnbeaufsichtigt({ GITHUB_ACTIONS: 'true' })).toBe(true);
  });

  it('git wirft oder Werkzeug wirft: nie eine Ausnahme nach aussen', async () => {
    const a = deps({ leseLog: () => { throw new Error('fatal: bad HEAD'); } });
    expect(await ersterAbruf(a.d)).toEqual({ status: 'uebersprungen', grund: 'kein_git' });
    const b = deps({ werkzeug: async () => { throw new Error('offline'); } });
    expect(await ersterAbruf(b.d)).toMatchObject({ status: 'uebersprungen', grund: 'fehler' });
  });

  it('abgelehntes Speichern: kein Abruf, keine Erfolgsmeldung', async () => {
    const { d, aufrufe } = deps({}, { learn_from_attempts: '❌ Brain not reachable' });
    const e = await ersterAbruf(d);
    expect(e).toMatchObject({ status: 'uebersprungen', grund: 'nicht_gespeichert' });
    expect(aufrufe.map((a) => a.name)).toEqual(['learn_from_attempts']);
  });

  it('zweiter Lauf: die eigene Lektion von gestern zaehlt als Gedaechtnis', async () => {
    const { d } = deps({}, { learn_from_attempts: '✋ **Update rejected:** `fix:commit-bbbbbbb` already exists' });
    expect(await ersterAbruf(d)).toMatchObject({ status: 'ok', schonDa: true, treffer: 1 });
  });

  it('haelt die Frist: ein haengender Aufruf blockiert die Einrichtung nicht', async () => {
    const { d } = deps({ werkzeug: () => new Promise<string>(() => {}), fristMs: 30 });
    const t0 = Date.now();
    expect(await ersterAbruf(d)).toEqual({ status: 'uebersprungen', grund: 'frist' });
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it('nach der Frist kein zweiter Aufruf, und der Text behauptet nicht "nicht gespeichert"', async () => {
    const aufrufe: string[] = [];
    const { d } = deps({
      fristMs: 20,
      werkzeug: async (name) => {
        aufrufe.push(name);
        if (name === 'learn_from_attempts') await new Promise((r) => setTimeout(r, 80));
        return name === 'smart_recall' ? '' : '✅ Lesson saved';
      },
    });
    const e = await ersterAbruf(d);
    expect(e).toEqual({ status: 'uebersprungen', grund: 'frist' });
    await new Promise((r) => setTimeout(r, 150)); // der langsame Schreibvorgang ist jetzt durch
    expect(aufrufe).toEqual(['learn_from_attempts']);
    const text = abrufZeilen(e).join('\n');
    expect(text).not.toMatch(/could not be saved/);
    expect(text).toMatch(/not confirmed in time/);
  });

  it('ohne Kandidaten: ein ehrlicher Satz statt einer Demo-Lektion', async () => {
    const { d, aufrufe } = deps({ leseLog: () => satz('a'.repeat(40), 'docs: readme') });
    const e = await ersterAbruf(d);
    expect(e).toMatchObject({ status: 'uebersprungen', grund: 'keine_kandidaten' });
    expect(aufrufe).toEqual([]);
    expect(abrufZeilen(e).join(' ')).toContain('next fix');
  });
});

describe('echtes git', () => {
  it('ABRUF_LOG_FORMAT laesst sich aus diesem Repo lesen', async () => {
    const { gitLesen } = await import('../git-ohne-shell.js');
    const { ABRUF_LOG_FORMAT } = await import('../erster-abruf.js');
    let roh = '';
    try { roh = gitLesen(process.cwd(), ['log', 'HEAD', `--pretty=format:${ABRUF_LOG_FORMAT}`, '--no-merges', '-n', '20']); } catch { return; }
    const commits: AbrufCommit[] = zerlegeAbrufLog(roh);
    expect(commits.length).toBeGreaterThan(0);
    expect(commits[0]!.sha).toMatch(/^[0-9a-f]{40}$/);
  });
});

describe('Einrichtung: Schritt 5d nur ohne Beweis aus brain_from_git', () => {
  // Bug-Hunt Welle 5: 5b importierte den Fix-Commit schon und zeigte den Abruf, 5d legte ihn
  // ein zweites Mal an (fix:commit-<sha7>) und druckte einen zweiten Block.
  it('der erste Abruf haengt an gitBeweisGezeigt, gesetzt nur bei gedrucktem Beweis', () => {
    const src = readFileSync(new URL('../index.ts', import.meta.url), 'utf8');
    const s5b = src.indexOf('Step 5b: Bootstrap Brain from git history');
    const s5d = src.indexOf('Step 5d: Minute 0');
    expect(s5b).toBeGreaterThan(0);
    expect(s5d).toBeGreaterThan(s5b);
    const zwischen = src.slice(s5b, s5d);
    expect(zwischen).toMatch(/if \(gitProofBlock\) \{[\s\S]*?gitBeweisGezeigt = gitLessonCount > 0;/);
    const nach = src.slice(s5d, src.indexOf('Step 6:', s5d));
    expect(nach).toMatch(/if \(!gitBeweisGezeigt\) try \{\s*const ergebnis = await ersterAbruf\(/);
  });
});
