// Zwei Reibungen aus der Pruefung vom 13.12.2026: Der Hinweis zum Uebernehmen
// eines Test-Brains kam nur in session_start, und der 80-Prozent-Hinweis hatte
// keinen klickbaren Link.
import { describe, it, expect } from 'vitest';
import { upgradeNudge } from '../upgrade-nudge.js';
import { claimErinnerung, CLAIM_AB_ABRUFEN, CLAIM_ALLE_ABRUFE } from '../claim-erinnerung.js';

const TEST_KEY = 'cky_trial_abc';

describe('Kontingent-Hinweis', () => {
  it('traegt eine klickbare Adresse mit Quellenkennzeichen', () => {
    const text = upgradeNudge({ used: 450, limit: 500 }) as string;
    expect(text).toContain('https://cachly.dev/pricing?utm_source=upgrade');
  });
});

describe('Claim-Erinnerung in smart_recall', () => {
  const neu = () => new Set<string>();

  it('erst ab 20 Abrufen, danach nur alle 25', () => {
    expect(CLAIM_AB_ABRUFEN).toBe(20);
    expect(CLAIM_ALLE_ABRUFE).toBe(25);
    expect(claimErinnerung(TEST_KEY, 19, 'i1', neu())).toBe('');
    expect(claimErinnerung(TEST_KEY, 20, 'i1', neu())).not.toBe('');
    for (const n of [21, 30, 44, 46, 69]) expect(claimErinnerung(TEST_KEY, n, 'i1', neu())).toBe('');
    for (const n of [45, 70, 395]) expect(claimErinnerung(TEST_KEY, n, 'i1', neu())).not.toBe('');
  });

  it('nur fuer Test-Schluessel, nie fuer bestehende Konten', () => {
    expect(claimErinnerung('cky_live_abc', 45, 'i1', neu())).toBe('');
    expect(claimErinnerung(undefined, 45, 'i1', neu())).toBe('');
  });

  it('je Prozess, Brain und Zaehlerstand hoechstens einmal', () => {
    const gezeigt = neu();
    expect(claimErinnerung(TEST_KEY, 20, 'i1', gezeigt)).not.toBe('');
    expect(claimErinnerung(TEST_KEY, 20, 'i1', gezeigt)).toBe('');
    expect(claimErinnerung(TEST_KEY, 20, 'i2', gezeigt)).not.toBe('');
    expect(claimErinnerung(TEST_KEY, 45, 'i1', gezeigt)).not.toBe('');
  });

  it('nennt Befehl, Nutzen und klickbaren Link, ohne Preiszahl und Gedankenstrich', () => {
    const text = claimErinnerung(TEST_KEY, 20, 'i1', neu());
    expect(text).toContain('npx -y @cachly-dev/mcp-server@latest claim');
    expect(text).toContain('https://cachly.dev/pricing?utm_source=upgrade');
    expect(text).toContain('20 recalls');
    expect(text).not.toMatch(/€|EUR|[\u2014\u2013]/);
  });
});
