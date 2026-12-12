/**
 * Konto-Bruecken (0.14.43): Abhilfe bei abgewiesenem Schluessel, Uebernahme-Zeile
 * beim Lernen auf einem Test-Schluessel, Skills-Zeile am Ende von autopilot.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import type { Redis } from 'ioredis';

vi.mock('../embeddings.js', async (original) => ({
  ...await original<typeof import('../embeddings.js')>(),
  hasEmbedProvider: () => false,
}));

import { handleApiError } from '../auth.js';
import { handleBrainTool } from '../handlers/brain.js';
import { holeVerbindungsAuskunft } from '../speicher-zugang.js';
import { markiereApiFehler } from '../rolle.js';
import { ANMELDE_BEFEHL, UEBERNAHME_BEFEHL, KONTO_ADRESSE, SKILLS_ZEILE } from '../konto-bruecke.js';
import { MockRedis } from './redis-mock.js';

const fehlerVon = (status: number, reason?: string, gehostet = false): string => {
  try { handleApiError(status, 'server sentence', reason, gehostet); } catch (e) { return (e as Error).message; }
};

describe('abgewiesener Schluessel: Abhilfe zum Kopieren', () => {
  it.each(['unknown_key', 'revoked', 'expired', 'trial_claimed', undefined])('401 %s nennt autopilot und die Web-Uebersicht', (reason) => {
    const text = fehlerVon(401, reason);
    expect(text).toContain('Authentication failed (401): server sentence');
    expect(text).toContain(ANMELDE_BEFEHL);
    expect(text).toContain(KONTO_ADRESSE);
    expect(text.split('\n').filter(z => z.startsWith('→'))).toHaveLength(2);
  });

  it('403 key_management_needs_login bekommt dieselbe Abhilfe, andere 403 nicht', () => {
    expect(fehlerVon(403, 'key_management_needs_login')).toContain(ANMELDE_BEFEHL);
    expect(fehlerVon(403, 'instance_mismatch')).not.toContain(ANMELDE_BEFEHL);
  });

  it('der gehostete Server nennt keinen npx-Befehl', () => {
    expect(fehlerVon(401, 'revoked', true)).not.toContain('npx');
  });

  it('der Verbindungsaufbau ueberschreibt die Abhilfe nicht', async () => {
    const abgewiesen = markiereApiFehler(new Error(fehlerVon(401, 'revoked')), 401, { reason: 'revoked' });
    await expect(holeVerbindungsAuskunft(async () => { throw abgewiesen; }, 'brain')).rejects.toThrow(ANMELDE_BEFEHL);
  });
});

describe('learn_from_attempts auf einem Test-Schluessel', () => {
  afterEach(() => { vi.unstubAllEnvs(); });

  const lerne = async (schluessel: string) => {
    vi.stubEnv('CACHLY_JWT', schluessel);
    const redis = new MockRedis();
    const apiFetch = async <T>(): Promise<T> => ({}) as T;
    return String(await handleBrainTool('learn_from_attempts', {
      instance_id: 'i1', topic: 'deploy:probe', outcome: 'success', what_worked: 'Pods neu gestartet, Rollout fertig.',
    }, async () => redis as unknown as Redis, apiFetch));
  };

  it('haengt genau eine Zeile mit dem claim-Befehl an', async () => {
    const antwort = await lerne('cky_trial_abcdefgh12345678');
    expect(antwort.split('\n').filter(z => z.includes(UEBERNAHME_BEFEHL))).toHaveLength(1);
    expect(antwort).toContain('deploy:probe');
  });

  it('schweigt bei einem Konto-Schluessel', async () => {
    expect(await lerne('cky_live_abcdefgh12345678')).not.toContain(UEBERNAHME_BEFEHL);
  });
});

describe('autopilot', () => {
  it('druckt die Skills-Zeile am Ende, nur bei autopilot', () => {
    expect(SKILLS_ZEILE).toBe('Bookmark the 7 composable agent skills: https://github.com/cachly-dev/skills');
    const quelle = readFileSync(new URL('../index.ts', import.meta.url), 'utf8');
    expect(quelle).toContain('if (_isAutopilotCli) console.log(`${SKILLS_ZEILE}');
  });
});
