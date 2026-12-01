import { describe, it, expect, afterAll } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { teamEinladungFuerRepo, teamEinladungsZeile, zaehleAndereAutoren } from '../team-einladung.js';

describe('zaehleAndereAutoren', () => {
  it('0 weitere Autoren: nur der eigene', () => {
    expect(zaehleAndereAutoren(['ich@x.de', 'ich@x.de'], 'ich@x.de')).toBe(0);
    expect(teamEinladungsZeile(0)).toBe('');
  });
  it('1 weiterer Autor', () => {
    expect(zaehleAndereAutoren(['ich@x.de', 'anna@x.de'], 'ich@x.de')).toBe(1);
  });
  it('3 weitere Autoren, E-Mail wird normalisiert', () => {
    const mails = ['ich@x.de', 'A@x.de', 'a@x.de ', 'b@x.de', 'c@x.de'];
    expect(zaehleAndereAutoren(mails, 'ich@x.de')).toBe(3);
  });
  it('Bots zaehlen nicht', () => {
    const mails = ['ich@x.de', '49699333+dependabot[bot]@users.noreply.github.com', 'renovate@whitesource.io',
      'github-actions[bot]@users.noreply.github.com', 'noreply@github.com'];
    expect(zaehleAndereAutoren(mails, 'ich@x.de')).toBe(0);
  });
  it('ohne bekannte eigene Adresse zaehlt der haeufigste Autor nicht mit', () => {
    expect(zaehleAndereAutoren(['a@x.de', 'a@x.de', 'a@x.de', 'b@x.de'])).toBe(1);
  });
  it('leere Liste: 0', () => {
    expect(zaehleAndereAutoren([], 'ich@x.de')).toBe(0);
  });
});

describe('teamEinladungsZeile', () => {
  it('nennt die Zahl und den Team-Link mit utm_source', () => {
    const zeile = teamEinladungsZeile(3);
    expect(zeile).toContain('3 other people committed here in the last 90 days.');
    expect(zeile).toContain('https://cachly.dev/team?utm_source=brain_from_git');
  });
  it('Einzahl bei 1', () => {
    expect(teamEinladungsZeile(1)).toMatch(/^1 other person committed/);
  });
});

describe('teamEinladungFuerRepo mit echtem Git-Repo', () => {
  const dir = mkdtempSync(join(tmpdir(), 'team-einl-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...a: string[]) => execFileSync('git', a, { cwd: dir, stdio: 'ignore' });
  const commit = (name: string, mail: string, n: number) => {
    writeFileSync(join(dir, `f${n}.txt`), String(n));
    git('add', '.');
    execFileSync('git', ['-c', `user.name=${name}`, '-c', `user.email=${mail}`, 'commit', '-m', `c${n}`], { cwd: dir, stdio: 'ignore' });
  };
  git('init', '-q');
  git('config', 'user.email', 'ich@geheim.example');
  commit('Ich Selbst', 'ich@geheim.example', 1);
  commit('Anna Fremd', 'anna@geheim.example', 2);
  commit('Bernd Fremd', 'bernd@geheim.example', 3);
  commit('dependabot', '1+dependabot[bot]@users.noreply.github.com', 4);

  it('zaehlt 2 andere, ohne Bot und ohne den eigenen Autor', () => {
    const zeile = teamEinladungFuerRepo(dir, 'HEAD', 100);
    expect(zeile).toContain('2 other people committed');
  });
  it('gibt weder Namen noch E-Mail aus', () => {
    const zeile = teamEinladungFuerRepo(dir, 'HEAD', 100);
    for (const verboten of ['anna', 'bernd', 'geheim', 'Fremd', 'Selbst', '@', 'dependabot']) {
      expect(zeile).not.toContain(verboten);
    }
  });
});
