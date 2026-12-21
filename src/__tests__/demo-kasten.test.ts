import { describe, it, expect } from 'vitest';

import { demoKasten, sichtbareBreite, passe, KASTEN_INNEN, type DemoDaten } from '../demo-kasten.js';

// Film D, 28.11.2026: im echten Lauf von `npx -y @cachly-dev/mcp-server@latest demo`
// (0.10.283, Repo orbit-shop) franzten die rechten Raender aus — die
// Datumszeile war 66 Spalten breit, die Kategoriezeilen 42, der Kopf 63.

const ORBIT_SHOP: DemoDaten = {
  kopf: "Hey Alex — here's what your AI would know about orbit-shop",
  commits: 35,
  zeitraum: '2023-02-06 → 2026-11-25',
  lektionen: 33,
  mitwirkende: 4,
  stufe: 'Explorer',
  rueckbauten: 1,
  kategorien: [['fix', 13], ['feat', 11], ['perf', 4], ['security', 3], ['deploy', 2], ['refactor', 1], ['docs', 1]],
  sicherheit: ['security: rate limit login attempts', 'security: rotate session secret on password change'],
  fixes: [
    'fix(deploy): run migrations before rollout, new pods crashed on the missing column',
    'fix: checkout test flaky, wait for webhook mock before first request',
    '🐛 fix: tracking emails sent twice after retry',
    'fix: staging seed script dropped the wrong schema',
  ],
  features: ['feat: returns portal', '✨ feat: order tracking emails', 'feat: saved carts'],
};

const breiten = (zeilen: string[]) => zeilen.map(sichtbareBreite);

describe('sichtbareBreite', () => {
  it('zaehlt Spalten, nicht UTF-16-Einheiten', () => {
    expect(sichtbareBreite('abc')).toBe(3);
    expect(sichtbareBreite('🔧')).toBe(2);
    expect(sichtbareBreite('✨ x')).toBe(4);
    expect(sichtbareBreite('⚠️')).toBe(2);
    expect(sichtbareBreite('→ — • █')).toBe(7);
  });

  it('ignoriert ANSI-Farbcodes', () => {
    expect(sichtbareBreite('\x1b[33m35\x1b[0m')).toBe(2);
  });
});

describe('passe', () => {
  it('fuellt auf und kuerzt mit …, immer auf genau die Breite', () => {
    expect(passe('ab', 5)).toBe('ab   ');
    expect(sichtbareBreite(passe('x'.repeat(80), 57))).toBe(57);
    expect(passe('x'.repeat(80), 10)).toBe('xxxxxxxxx…');
    expect(sichtbareBreite(passe('🔧🔧🔧🔧🔧🔧', 7))).toBe(7);
  });
});

describe('demoKasten', () => {
  it('jede Zeile ist gleich breit — der Lauf aus Film D', () => {
    const zeilen = demoKasten(ORBIT_SHOP);
    expect(new Set(breiten(zeilen))).toEqual(new Set([KASTEN_INNEN + 2]));
  });

  it('bleibt gerade bei langen Namen, grossen Zahlen und unbekannten Kategorien', () => {
    const zeilen = demoKasten({
      ...ORBIT_SHOP,
      kopf: `Hey Maximiliane — here's what your AI would know about ${'sehr-langer-projektname-'.repeat(3)}`,
      commits: 123456,
      lektionen: 98765,
      mitwirkende: 1234,
      stufe: 'Architect',
      rueckbauten: 77,
      kategorien: [['chores-and-other-long-names', 900], ['fix', 1]],
      sicherheit: ['🔒'.repeat(40)],
    });
    expect(new Set(breiten(zeilen))).toEqual(new Set([KASTEN_INNEN + 2]));
  });

  it('zeigt die Zahlen und den Zeitraum ungekuerzt', () => {
    const text = demoKasten(ORBIT_SHOP).join('\n');
    expect(text).toContain('2023-02-06 → 2026-11-25');
    expect(text).toContain('Explorer');
    expect(text).toContain('Category breakdown:');
  });
});
