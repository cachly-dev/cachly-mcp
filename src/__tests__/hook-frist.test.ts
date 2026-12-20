import { describe, it, expect } from 'vitest';
import { fruehFristMs, HOOK_FRIST_MS } from '../ambient-hook.js';
import { ANTIGRAVITY_FLAG } from '../antigravity-hook.js';

describe('fruehFristMs: Obergrenze fuer das Lesen von stdin', () => {
  it('Antigravity gibt jedem Ereignis 10 s: die Kappe liegt bei 8 s, auch fuer SessionStart', () => {
    expect(fruehFristMs([ANTIGRAVITY_FLAG], {})).toBe(8_000);
    expect(fruehFristMs([ANTIGRAVITY_FLAG], {})).toBeLessThan(10_000);
  });

  it('andere Editoren: hoechstens die laengste Ereignisfrist, nie unbegrenzt', () => {
    expect(fruehFristMs([], {})).toBe(Math.max(...Object.values(HOOK_FRIST_MS)));
  });

  it('CACHLY_HOOK_FRIST_MS verkuerzt, verlaengert aber nie ueber die Kappe', () => {
    expect(fruehFristMs([ANTIGRAVITY_FLAG], { CACHLY_HOOK_FRIST_MS: '500' })).toBe(500);
    expect(fruehFristMs([ANTIGRAVITY_FLAG], { CACHLY_HOOK_FRIST_MS: '60000' })).toBe(8_000);
  });
});
