import { describe, expect, it } from 'vitest';
import {
  STARTER_CORPUS,
  STARTER_CORPUS_SIZE,
  STARTER_STACK_NAMES,
  STARTER_STACKS,
  getStarterCorpus,
} from '../starter-corpus.js';

describe('getStarterCorpus & curated OSS starter stacks', () => {
  it('keeps default universal STARTER_CORPUS 100% backward-compatible', () => {
    expect(getStarterCorpus()).toBe(STARTER_CORPUS);
    expect(getStarterCorpus('universal')).toBe(STARTER_CORPUS);
    expect(STARTER_CORPUS.length).toBe(STARTER_CORPUS_SIZE);
  });

  it('exposes 6 curated stacks with 20 summarized PR lessons each', () => {
    expect(STARTER_STACK_NAMES).toEqual([
      'typescript',
      'python',
      'go',
      'rust',
      'ai-data',
      'devops',
    ]);
    for (const name of STARTER_STACK_NAMES) {
      const lessons = getStarterCorpus(name);
      expect(lessons, name).not.toBeNull();
      expect(lessons!.length, name).toBe(20);
      expect(lessons).toBe(STARTER_STACKS[name]);
      for (const l of lessons!) {
        expect(l.outcome).toBe('success');
        expect(l.what_worked.length).toBeGreaterThanOrEqual(60);
        expect(l.what_failed.length).toBeGreaterThanOrEqual(30);
        expect(l.ctx).toContain('https://github.com/');
        expect(l.ctx).not.toMatch(/verified/i);
        expect(l.what_worked, l.topic).toMatch(/^Cause: .+ Fix: .+/);
        expect(l.confidence).toBeGreaterThan(0.5);
      }
    }
  });

  it('returns null for unknown stack names', () => {
    expect(getStarterCorpus('cobol-1968')).toBeNull();
  });
});
