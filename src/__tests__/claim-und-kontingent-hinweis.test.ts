// Zwei Reibungen aus der Pruefung vom 13.12.2026: Der Hinweis zum Uebernehmen
// eines Test-Brains kam nur in session_start, und der 80-Prozent-Hinweis hatte
// keinen klickbaren Link.
import { describe, it, expect } from 'vitest';
import { upgradeNudge } from '../upgrade-nudge.js';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { claimErinnerung } from '../claim-erinnerung.js';

const TEST_KEY = 'cky_trial_abc';

describe('Kontingent-Hinweis', () => {
  it('traegt eine klickbare Adresse mit Quellenkennzeichen', () => {
    const text = upgradeNudge({ used: 450, limit: 500 }) as string;
    expect(text).toContain('https://cachly.dev/pricing?utm_source=upgrade');
  });
});

describe('Claim-Erinnerung in smart_recall', () => {
  const neu = () => new Set<string>();
  const ablage = () => join(mkdtempSync(join(tmpdir(), 'claim-')), 'stand.json');

  it('je Meilenstein einmal, auch wenn jeder Aufruf ein neuer Prozess ist und Zahlen fehlen', () => {
    const pfad = ablage();
    const staende = [3, 14, 18, 19, 44, 69, 131, 168, 390, 738, 739];
    expect(staende.filter((n) => claimErinnerung(TEST_KEY, n, 'i1', neu(), pfad) !== '')).toEqual([18, 69, 168, 738]);
    expect(JSON.parse(readFileSync(pfad, 'utf-8'))).toEqual({ i1: 400 });
  });

  it('je Brain getrennt', () => {
    const pfad = ablage();
    expect(claimErinnerung(TEST_KEY, 15, 'i1', neu(), pfad)).not.toBe('');
    expect(claimErinnerung(TEST_KEY, 15, 'i2', neu(), pfad)).not.toBe('');
  });

  it('laesst sich nichts speichern, bleibt es bei einmal je Prozess', () => {
    const gezeigt = neu();
    const kaputt = join(ablage(), '\0');
    expect(claimErinnerung(TEST_KEY, 15, 'i1', gezeigt, kaputt)).not.toBe('');
    expect(claimErinnerung(TEST_KEY, 16, 'i1', gezeigt, kaputt)).toBe('');
  });

  it('nur fuer Test-Schluessel, nie fuer bestehende Konten', () => {
    for (const key of ['cky_live_abc', undefined]) expect(claimErinnerung(key, 400, 'i1', neu(), ablage())).toBe('');
  });
});
