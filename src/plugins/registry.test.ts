import { describe, it, expect } from 'vitest';
import { eingeschalteteModule, istPluginAktiv } from './registry.js';

describe('Plugin-Schalter', () => {
  it('Standard: alles aus', () => {
    expect(eingeschalteteModule({}).size).toBe(0);
    expect(istPluginAktiv('guardrails', { env: {} })).toBe(false);
  });
  it('Komma-Liste, Gross/Klein, Leerzeichen, Unbekanntes wird ignoriert', () => {
    const e = { CACHLY_PLUGINS: ' Guardrails , nix,consolidation ' };
    expect([...eingeschalteteModule(e)].sort()).toEqual(['consolidation', 'guardrails']);
  });
  it('Freigabe muss zusaetzlich ja sagen; wirft sie, ist es aus', () => {
    const env = { CACHLY_PLUGINS: 'guardrails' };
    expect(istPluginAktiv('guardrails', { env, freigabe: () => true })).toBe(true);
    expect(istPluginAktiv('guardrails', { env, freigabe: () => false })).toBe(false);
    expect(istPluginAktiv('guardrails', { env, freigabe: () => { throw new Error('x'); } })).toBe(false);
    expect(istPluginAktiv('consolidation', { env, freigabe: () => true })).toBe(false);
  });
});
