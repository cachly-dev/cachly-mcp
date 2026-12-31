// Meilensteine fuer Test-Brains ohne Konto (31.12.2026): 15, 50, 150, 400 Abrufe.
//
// Anlass: ein Test-Brain mit 738 Aufrufen und keinem Hinweis. Bis dahin musste der
// Monatszaehler GENAU auf 20, 45, 70 ... stehen. Er wird eine Minute gemerkt, und
// Hooks zaehlen mit: Wer viel abruft, springt darueber.
import { describe, it, expect } from 'vitest';
import { CLAIM_MILESTONES, claimMilestone, claimNudge } from '../upgrade-nudge.js';

const TEST = 'cky_trial_0123456789abcdef';

/** Zeigt den Hinweis wie ein Aufrufer, der sich den letzten Meilenstein merkt. */
function gezeigtBei(staende: number[], key = TEST): number[] {
  let shown = 0;
  return staende.filter((calls) => {
    const zeile = claimNudge({ key, calls, shown });
    if (zeile) shown = claimMilestone(calls);
    return zeile !== null;
  });
}

describe('claimNudge', () => {
  it('spricht bei 15, 50, 150 und 400 Abrufen, sonst nie', () => {
    expect([...CLAIM_MILESTONES]).toEqual([15, 50, 150, 400]);
    expect(gezeigtBei(Array.from({ length: 1000 }, (_, i) => i + 1))).toEqual([15, 50, 150, 400]);
  });

  it('uebersprungene Zahlen verlieren keinen Hinweis', () => {
    // So sieht der Server den Zaehler bei jemandem, der in Schueben abruft.
    const staende = [3, 18, 44, 69, 131, 168, 390, 738];
    expect(gezeigtBei(staende)).toEqual([18, 69, 168, 738]);
  });

  it('mehrere Meilensteine auf einmal ergeben einen Hinweis, nicht drei', () => {
    expect(gezeigtBei([200, 201, 399, 400])).toEqual([200, 400]);
  });

  it('nur fuer Test-Schluessel, nie fuer bestehende Konten', () => {
    for (const key of ['cky_live_abc', '', undefined, null]) {
      expect(claimNudge({ key, calls: 400, shown: 0 })).toBeNull();
    }
  });

  it('kaputte Zahlen ergeben keinen Hinweis', () => {
    for (const calls of [Number.NaN, -1, 0]) expect(claimNudge({ key: TEST, calls, shown: 0 })).toBeNull();
  });

  it('eine Zeile: echte Zahl, der Befehl, kein Preis, kein Druck, kein Schluessel', () => {
    const zeile = claimNudge({ key: TEST, calls: 53, shown: 15 }) as string;
    expect(zeile).toContain('53 recalls this month');
    expect(zeile).toContain('`npx -y @cachly-dev/mcp-server@latest claim`');
    expect(zeile).toMatch(/GitHub, Google or email/);
    expect(zeile).not.toContain('\n');
    expect(zeile).not.toContain(TEST);
    expect(zeile).not.toMatch(/€|EUR|\$\d|%|[\u2014\u2013]/);
  });
});
