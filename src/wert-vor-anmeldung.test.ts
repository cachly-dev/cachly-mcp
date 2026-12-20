import { describe, expect, it } from 'vitest';
import { leseRepoVorschau, repoVorschau, vorschauZeilen, zerlegeGitLog, BEISPIEL_LAENGE } from './wert-vor-anmeldung.js';
import { zaehleDemoLektionen } from './commit-art.js';

describe('zerlegeGitLog', () => {
  it('reads the demo log format', () => {
    const c = zerlegeGitLog('abcdef1234567|||fix: login loop|||2026-12-01|||Ada\n1234567890ab|||feat: add export|||2026-11-30|||Bo\n');
    expect(c).toEqual([
      { sha: 'abcdef12', subject: 'fix: login loop', date: '2026-12-01', author: 'Ada' },
      { sha: '12345678', subject: 'feat: add export', date: '2026-11-30', author: 'Bo' },
    ]);
  });
  it('returns nothing for empty output', () => {
    expect(zerlegeGitLog('')).toEqual([]);
  });
});

describe('repoVorschau', () => {
  const subjects = [
    'chore: bump deps',
    'feat: add CSV export',
    'fix: login redirect loop after token refresh',
    'fix: login redirect loop after token refresh',
    'security: escape user names in the audit log',
    'perf: cache the project list',
    'init',
  ];

  it('counts the same lessons as demo', () => {
    expect(repoVorschau(subjects).lektionen).toBe(zaehleDemoLektionen(subjects));
  });

  it('picks three examples, one per topic, security and fixes first', () => {
    expect(repoVorschau(subjects).beispiele).toEqual([
      'security: escape user names in the audit log',
      'fix: login redirect loop after token refresh',
      'perf: cache the project list',
    ]);
  });

  it('never shows chore commits', () => {
    expect(repoVorschau(['chore: x', 'wip', 'init']).beispiele).toEqual([]);
  });

  it('strips control characters a foreign repo could use to repaint the terminal', () => {
    const [b] = repoVorschau(['fix: \u001b[2Jcleared screen bug']).beispiele;
    expect(b).toBe('fix: [2Jcleared screen bug');
  });

  it('shortens long subjects to one terminal line', () => {
    const [b] = repoVorschau([`fix: ${'a'.repeat(200)}`]).beispiele;
    expect(b.length).toBe(BEISPIEL_LAENGE);
    expect(b.endsWith('…')).toBe(true);
  });
});

describe('vorschauZeilen', () => {
  it('prints count, examples, then the sign-in line', () => {
    expect(vorschauZeilen({ lektionen: 12, beispiele: ['fix: a', 'feat: b'] })).toEqual([
      '   Found 12 lessons in your repo:',
      '     • fix: a',
      '     • feat: b',
      '   Sign in to save them to your Brain.',
    ]);
  });
  it('uses the singular for one lesson', () => {
    expect(vorschauZeilen({ lektionen: 1, beispiele: ['fix: a'] })[0]).toBe('   Found 1 lesson in your repo:');
  });
  it('prints nothing without lessons or without a scan', () => {
    expect(vorschauZeilen(null)).toEqual([]);
    expect(vorschauZeilen({ lektionen: 0, beispiele: [] })).toEqual([]);
  });
});

describe('leseRepoVorschau', () => {
  it('asks git for at most n non-merge commits with a time limit', () => {
    let gefragt: readonly string[] = [];
    let frist: number | undefined;
    const v = leseRepoVorschau('/repo', (_o, args, opt) => {
      gefragt = args;
      frist = opt?.timeoutMs;
      return 'a|||fix: one|||2026-12-01|||A';
    }, 50);
    expect(gefragt).toContain('--no-merges');
    expect(gefragt).toContain('50');
    expect(frist).toBe(5000);
    expect(v).toEqual({ lektionen: 1, beispiele: ['fix: one'] });
  });
  it('returns null when git fails or the repo has no commits', () => {
    expect(leseRepoVorschau('/x', () => { throw new Error('not a git repo'); })).toBeNull();
    expect(leseRepoVorschau('/x', () => '')).toBeNull();
  });
});
