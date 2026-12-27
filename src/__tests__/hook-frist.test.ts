import { describe, it, expect } from 'vitest';
import { ANTIGRAVITY_START_FRIST_MS, fruehFristMs, gesamtFristMs, HOOK_FRIST_MS } from '../ambient-hook.js';
import { ANTIGRAVITY_FLAG } from '../antigravity-hook.js';
import { ANTIGRAVITY_TIMEOUTS_S } from '../ambient-hooks.js';

const GRENZE_ANTIGRAVITY_MS = ANTIGRAVITY_TIMEOUTS_S.SessionStart * 1000;

describe('fruehFristMs: Obergrenze fuer das Lesen von stdin', () => {
  it('Antigravity: die laengste seiner Fristen, solange das Ereignis unbekannt ist', () => {
    expect(fruehFristMs([ANTIGRAVITY_FLAG], {})).toBe(ANTIGRAVITY_START_FRIST_MS);
    expect(fruehFristMs([ANTIGRAVITY_FLAG], {})).toBeLessThan(GRENZE_ANTIGRAVITY_MS);
  });

  it('andere Editoren: hoechstens die laengste Ereignisfrist, nie unbegrenzt', () => {
    expect(fruehFristMs([], {})).toBe(Math.max(...Object.values(HOOK_FRIST_MS)));
  });
});

describe('gesamtFristMs: so lange darf ein Lauf dauern', () => {
  it('Antigravity SessionStart ist nicht mehr auf 8 s gekappt und endet trotzdem vor den 10 s des Editors', () => {
    expect(gesamtFristMs([ANTIGRAVITY_FLAG], 'SessionStart', {})).toBe(9_000);
    // Der Waechter in hookHauptlauf beendet den Prozess 500 ms nach der Frist.
    expect(gesamtFristMs([ANTIGRAVITY_FLAG], 'SessionStart', {}) + 500).toBeLessThan(GRENZE_ANTIGRAVITY_MS);
    expect(gesamtFristMs([ANTIGRAVITY_FLAG], 'PreInvocation', {})).toBe(8_000);
  });

  it('die anderen Editoren behalten ihre Fristen', () => {
    expect(gesamtFristMs([], 'SessionStart', {})).toBe(25_000);
    expect(gesamtFristMs([], 'UserPromptSubmit', {})).toBe(8_000);
    expect(gesamtFristMs([], 'unbekannt', {})).toBe(8_000);
  });

  it('CACHLY_HOOK_FRIST_MS gilt fuer jeden Editor, kuerzer wie laenger', () => {
    // Bis 27.12.2026 wurde der Wert bei Antigravity still auf 8 s gekappt: wer seinem Hook in
    // .agents/hooks.json 30 s gab, bekam trotzdem 8.
    for (const args of [[], [ANTIGRAVITY_FLAG]]) {
      expect(gesamtFristMs(args, 'SessionStart', { CACHLY_HOOK_FRIST_MS: '500' })).toBe(500);
      expect(gesamtFristMs(args, 'SessionStart', { CACHLY_HOOK_FRIST_MS: '28000' })).toBe(28_000);
      expect(fruehFristMs(args, { CACHLY_HOOK_FRIST_MS: '28000' })).toBe(28_000);
    }
  });

  it('nie unbegrenzt; Unsinn zaehlt als nicht gesetzt', () => {
    expect(gesamtFristMs([ANTIGRAVITY_FLAG], 'SessionStart', { CACHLY_HOOK_FRIST_MS: '9999999' })).toBe(50_000);
    for (const wert of ['', 'abc', '-5', '0']) {
      expect(gesamtFristMs([ANTIGRAVITY_FLAG], 'SessionStart', { CACHLY_HOOK_FRIST_MS: wert }), wert).toBe(9_000);
    }
  });
});
