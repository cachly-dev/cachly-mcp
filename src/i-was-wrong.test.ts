import { describe, expect, it } from 'vitest';
import { waehleIWasWrongKandidaten, zerlegeThema } from './i-was-wrong.js';

const k = (topic: string) => `cachly:lesson:best:${topic}`;

describe('i-was-wrong: Stoppwoerter und Projekt-Isolation', () => {
  it('filtert deutsche und englische Stoppwoerter sowie reine Zahlen heraus', () => {
    const z = zerlegeThema('bench:state-bench-v3-playbooks-und-jev-rerank-2026');
    expect(z.praefix).toBe('bench');
    expect(z.woerter).not.toContain('und');
    expect(z.woerter).not.toContain('v3');
    expect(z.woerter).not.toContain('2026');
    expect(z.woerter).toContain('playbooks');
    expect(z.woerter).toContain('rerank');
  });

  it('reproduzierter Fall 07.12.: bench:state-bench-...-und-... matched NICHT kanzlei:...-und-...', () => {
    const res = waehleIWasWrongKandidaten(
      'bench:state-bench-v3-playbooks-und-jev-rerank',
      [
        k('kanzlei:mail-abbestellen-und-erwaehnung-ziele'),
        k('tco:abmelden-und-keycloak-sitzung'),
      ],
    );
    expect(res).toEqual([]);
  });

  it('gleicher Namensraum mit starkem Fachwort trifft und rankt vor fremden Namensraeumen', () => {
    const res = waehleIWasWrongKandidaten(
      'deploy:api-migration-deadlock',
      [
        k('kanzlei:api-timeout'),
        k('deploy:migration-lock-order'),
        k('deploy:api-migration-rollback'),
        k('deploy:api-migration-deadlock'), // Selbsttreffer muss raus
      ],
    );
    expect(res.map((r) => r.topic)).toEqual([
      'deploy:api-migration-rollback',
      'deploy:migration-lock-order',
    ]);
  });

  it('fremder Namensraum matched nur bei >= 2 starken gemeinsamen Fachwoertern', () => {
    const res = waehleIWasWrongKandidaten(
      'bench:keycloak-refresh-token-expiry',
      [
        k('kanzlei:keycloak-login'), // nur 1 Wort (keycloak) -> raus
        k('auth:keycloak-refresh-loop'), // 2 starke Woerter (keycloak + refresh) -> drin
      ],
    );
    expect(res.map((r) => r.topic)).toEqual(['auth:keycloak-refresh-loop']);
  });
});
