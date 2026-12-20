import { describe, expect, it } from 'vitest';
import { codeErinnerung, enterHinweis, erinnerungFaellig, restZeit, ERINNERUNG_MS } from './geraete-warten.js';

describe('restZeit', () => {
  it('formats minutes and seconds', () => {
    expect(restZeit(29 * 60_000 + 5_000)).toBe('29:05');
    expect(restZeit(59_000)).toBe('0:59');
  });
  it('rounds up partial seconds and never goes negative', () => {
    expect(restZeit(1)).toBe('0:01');
    expect(restZeit(-5000)).toBe('0:00');
  });
});

describe('codeErinnerung', () => {
  it('repeats the code and the time left', () => {
    expect(codeErinnerung('ABCD-EFGH', 125_000, false)).toBe('   Still waiting. Code: ABCD-EFGH (2:05 left).');
  });
  it('mentions Enter only when Enter reopens the browser', () => {
    expect(codeErinnerung('ABCD-EFGH', 60_000, true)).toContain('Press Enter to reopen the browser.');
    expect(enterHinweis(true)).toBe('   Press Enter to reopen the browser.');
    expect(enterHinweis(false)).toBeNull();
  });
});

describe('erinnerungFaellig', () => {
  it('fires every 60 seconds', () => {
    expect(ERINNERUNG_MS).toBe(60_000);
    expect(erinnerungFaellig(0, 59_999)).toBe(false);
    expect(erinnerungFaellig(0, 60_000)).toBe(true);
  });
});
