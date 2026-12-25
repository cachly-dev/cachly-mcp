import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { browserSchritt, codeErinnerung, enterHinweis, erinnerungFaellig, restZeit, ERINNERUNG_MS } from './geraete-warten.js';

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

describe('browserSchritt: signing in is not the last step', () => {
  it('names the button on cachly.dev/device, and the generic step on the Keycloak page', () => {
    expect(browserSchritt('cachly')).toBe('sign in, then click "Connect my editor"');
    expect(browserSchritt(undefined)).toBe('sign in, then click "Connect my editor"');
    expect(browserSchritt('keycloak')).toBe('sign in and confirm the code');
  });

  it('no text promises that signing in alone is enough', () => {
    // Both sentences were in the answer to the AI assistant until 25.12.2026. The
    // page needs one more click after signing in, so people waited in vain.
    const quelle = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');
    expect(quelle).not.toMatch(/completes automatically once you sign in/i);
    expect(quelle).not.toMatch(/Once signed in, the Brain activates on its own/i);
    expect(quelle.match(/browserSchritt\(/g)?.length).toBeGreaterThanOrEqual(4);
  });
});
