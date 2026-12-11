/**
 * Karte rm_mx5qp38e_g61x Teil 2: eine vom gruenen CI-Lauf vermutlich
 * widerlegte Fehler-Lektion traegt in recall_best_solution und smart_recall
 * eine Warnzeile. Ohne Marke keine Zeile.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import type { Redis } from 'ioredis';
import { MockRedis } from './redis-mock.js';
import { handleBrainTool } from '../handlers/brain.js';
import { widerlegtZeile } from '../widerlegt.js';

describe('widerlegtZeile', () => {
  it('mit Datum und Quelle', () => {
    const z = widerlegtZeile({ am: '2026-12-02T22:30:00Z', quelle: 'github_actions', grund: 'gruener_ci_lauf' });
    expect(z).toContain('PROBABLY REFUTED');
    expect(z).toContain('2026-12-02');
    expect(z).toContain('(github_actions)');
  });
  it('ohne Marke, kaputtes Datum, falscher Typ: leer', () => {
    expect(widerlegtZeile(undefined)).toBe('');
    expect(widerlegtZeile({ am: 'gestern' })).toBe('');
    expect(widerlegtZeile('ja')).toBe('');
  });
  it('Quelle unknown wird nicht genannt', () => {
    expect(widerlegtZeile({ am: '2026-12-02T22:30:00Z', quelle: 'unknown' })).not.toContain('(unknown)');
  });
});

describe('Anzeige in recall_best_solution und smart_recall', () => {
  let redis: MockRedis;
  const getConn = async () => redis as unknown as Redis;
  const api = async <T>(): Promise<T> => ({ ok: false, status: 503, json: async () => ({}) }) as unknown as T;
  const lektion = (topic: string, extra: Record<string, unknown> = {}) => JSON.stringify({
    topic, outcome: 'failure', severity: 'critical', ts: '2026-11-26T08:00:00Z',
    what_worked: '', what_failed: `Plugh-Veroeffentlichung scheitert: Token ungueltig (${topic}).`, tags: [], ...extra,
  });

  beforeEach(async () => {
    redis = new MockRedis();
    await redis.set('cachly:lesson:best:ci:plugh-publish', lektion('ci:plugh-publish', {
      vermutlich_widerlegt: { am: '2026-12-02T22:30:00Z', quelle: 'github_actions', grund: 'gruener_ci_lauf' },
    }));
    await redis.set('cachly:lesson:best:ci:plugh-deploy', lektion('ci:plugh-deploy'));
  });

  it('recall_best_solution: Zeile nur bei der markierten Lektion', async () => {
    const mit = String(await handleBrainTool('recall_best_solution', { instance_id: 'i1', topic: 'ci:plugh-publish' }, getConn, api));
    const ohne = String(await handleBrainTool('recall_best_solution', { instance_id: 'i1', topic: 'ci:plugh-deploy' }, getConn, api));
    expect(mit).toContain('PROBABLY REFUTED');
    expect(mit).toContain('Token ungueltig'); // bleibt lesbar
    expect(ohne).not.toContain('PROBABLY REFUTED');
  });

  it('smart_recall: Notiz nennt die markierte Lektion beim Namen', async () => {
    const aus = String(await handleBrainTool('smart_recall', { instance_id: 'i1', query: 'plugh veroeffentlichung token ungueltig' }, getConn, api));
    expect(aus).toContain('🟡 `ci:plugh-publish`: **PROBABLY REFUTED**');
    expect(aus).not.toContain('`ci:plugh-deploy`: **PROBABLY REFUTED**');
  });
});
