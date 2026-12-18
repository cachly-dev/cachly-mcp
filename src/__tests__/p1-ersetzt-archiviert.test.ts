/**
 * Regression (Read-Only-Audit): ersetzte Lektionen werden nicht eingeblendet,
 * archivierte stehen nicht im session_start-Briefing. Alle Texte sind erfunden.
 */
import { describe, it, expect } from 'vitest';
import type { Redis } from 'ioredis';
import { MockRedis } from './redis-mock.js';
import { handleBrainTool } from '../handlers/brain.js';
import { darfEingeblendetWerden, istErsetzt } from '../einblendung-zulassung.js';

const BASIS = {
  topic: 'ops:sicherungsjob-nachtlauf',
  outcome: 'success',
  severity: 'major',
  author: 'priya',
  ts: '2026-11-20T09:00:00Z',
  what_worked: 'Den Nachtlauf des Sicherungsjobs bei Platzmangel auf vier Uhr verschieben.',
  tags: ['ops'],
};

describe('darfEingeblendetWerden: ersetzt', () => {
  it('Vorbedingung: ohne ersetzt_durch darf die Lektion rein', () => {
    expect(darfEingeblendetWerden({ ...BASIS })).toBe(true);
  });
  it('ersetzt_durch sperrt die Einblendung', () => {
    const l = { ...BASIS, ersetzt_durch: 'ops:sicherungsjob-neu' };
    expect(istErsetzt(l)).toBe(true);
    expect(darfEingeblendetWerden(l)).toBe(false);
  });
  it('leeres ersetzt_durch zaehlt nicht', () => {
    expect(darfEingeblendetWerden({ ...BASIS, ersetzt_durch: '' })).toBe(true);
  });
});

describe('session_start: archivierte Lektionen', () => {
  const getConn = async () => new MockRedis() as unknown as Redis;
  const briefing = async (redis: MockRedis) =>
    String(await handleBrainTool('session_start', { instance_id: 'i1', author: 'lena' },
      async () => redis as unknown as Redis,
      async <T>(): Promise<T> => ({ ok: false, status: 503, json: async () => ({}) }) as unknown as T));
  void getConn;

  const setup = async (state?: string) => {
    const redis = new MockRedis();
    await redis.set('cachly:session:last', JSON.stringify({ summary: 'frueher', ts: new Date().toISOString(), files_changed: [] }));
    await redis.set(`cachly:lesson:best:${BASIS.topic}`, JSON.stringify(state ? { ...BASIS, state } : BASIS));
    return redis;
  };

  it('Vorbedingung: aktive Lektion steht im Briefing', async () => {
    expect(await briefing(await setup('active'))).toContain(BASIS.topic);
  });
  it('archivierte Lektion steht nicht im Briefing', async () => {
    expect(await briefing(await setup('archived'))).not.toContain(BASIS.topic);
  });
});
