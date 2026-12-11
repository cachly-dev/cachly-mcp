/**
 * Karte rm_mx5qp38e_g61x, Luecke 1 (11.12.2026): eigener Vorlauf je Lektion.
 * Ein Zertifikat mit 90 Tagen Vorlauf steht 60 Tage vorher oben, eines ohne
 * eigenen Vorlauf nicht. Ein 7-Tage-Vorlauf schweigt 10 Tage vorher.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import type { Redis } from 'ioredis';
import { MockRedis } from './redis-mock.js';
import { handleBrainTool } from '../handlers/brain.js';
import { fristZeilen, fristHinweis, leseVorlauf } from '../fristen.js';

const tage = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

describe('leseVorlauf', () => {
  it('ganze Tage von 1 bis 365, sonst null', () => {
    expect(leseVorlauf(90)).toBe(90);
    expect(leseVorlauf('7')).toBe(7);
    expect(leseVorlauf(1)).toBe(1);
    expect(leseVorlauf(365)).toBe(365);
    for (const x of [0, 366, -3, 2.5, 'bald', '', undefined, null]) expect(leseVorlauf(x)).toBeNull();
  });
});

describe('fristZeilen und fristHinweis mit eigenem Vorlauf', () => {
  const jetzt = new Date('2026-11-21T10:00:00Z');
  const am = (n: number) => new Date(Date.UTC(2026, 10, 21 + n)).toISOString().slice(0, 10);
  it('90 Tage Vorlauf: 60 Tage vorher steht drin, ohne Vorlauf nicht', () => {
    const z = fristZeilen([
      { topic: 'cert:lang', laeuft_ab: am(60), frist_vorlauf: 90 },
      { topic: 'cert:normal', laeuft_ab: am(60) },
    ], jetzt).join('\n');
    expect(z).toContain('`cert:lang`');
    expect(z).not.toContain('`cert:normal`');
  });
  it('7 Tage Vorlauf: 10 Tage vorher still, 7 Tage vorher da', () => {
    expect(fristZeilen([{ topic: 'woche', laeuft_ab: am(10), frist_vorlauf: 7 }], jetzt)).toEqual([]);
    expect(fristZeilen([{ topic: 'woche', laeuft_ab: am(7), frist_vorlauf: 7 }], jetzt).join('\n')).toContain('`woche`');
  });
  it('fristHinweis folgt dem eigenen Vorlauf; ein kaputter Vorlauf faellt auf 30 zurueck', () => {
    expect(fristHinweis({ topic: 'a', laeuft_ab: am(60), frist_vorlauf: 90 }, jetzt)).toContain('in 60 days');
    expect(fristHinweis({ topic: 'a', laeuft_ab: am(20), frist_vorlauf: 'quatsch' }, jetzt)).toContain('in 20 days');
    expect(fristHinweis({ topic: 'a', laeuft_ab: am(40), frist_vorlauf: 'quatsch' }, jetzt)).toBe('');
  });
});

describe('learn_from_attempts mit frist_vorlauf', () => {
  let redis: MockRedis;
  const getConn = async () => redis as unknown as Redis;
  const api = async <T>(): Promise<T> => ({ ok: false, status: 503, json: async () => ({}) }) as unknown as T;
  const lerne = async (a: Record<string, unknown>) =>
    String(await handleBrainTool('learn_from_attempts', { instance_id: 'i1', outcome: 'success', topic: 'cert:wildcard', ...a }, getConn, api as never));
  const gespeichert = async () => JSON.parse((await redis.get('cachly:lesson:best:cert:wildcard'))!) as Record<string, unknown>;
  const briefing = async () => String(await handleBrainTool('session_start', { instance_id: 'i1', focus: 'nichts' }, getConn, api));

  beforeEach(async () => {
    redis = new MockRedis();
    await redis.set('cachly:session:last', JSON.stringify({ summary: 'frueher', ts: new Date().toISOString(), files_changed: [] }));
  });

  it('speichert den Vorlauf, nennt ihn in der Quittung und zeigt die Frist 60 Tage vorher', async () => {
    const aus = await lerne({ what_worked: 'Wildcard-Zertifikat bei der CA neu beantragen.', laeuft_ab: tage(60), frist_vorlauf: 90 });
    expect(aus).toContain('during the last 90 days');
    expect((await gespeichert()).frist_vorlauf).toBe(90);
    expect(await briefing()).toContain('Deadline: `cert:wildcard`');
  });

  it('behaelt den Vorlauf beim Update ohne Angabe', async () => {
    await lerne({ what_worked: 'Wildcard-Zertifikat bei der CA neu beantragen.', laeuft_ab: tage(60), frist_vorlauf: 90 });
    await lerne({ what_worked: 'Wildcard-Zertifikat bei der CA neu beantragen, Freigabe dauert 6 Wochen.', grund: 'Dauer ergaenzt' });
    expect((await gespeichert()).frist_vorlauf).toBe(90);
  });

  it('meldet einen ungueltigen Vorlauf und einen Vorlauf ohne Frist, speichert beides nicht', async () => {
    expect(await lerne({ what_worked: 'Zertifikat erneuern.', laeuft_ab: tage(60), frist_vorlauf: 999 })).toContain('frist_vorlauf not stored');
    expect((await gespeichert()).frist_vorlauf).toBeUndefined();
    await redis.del('cachly:lesson:best:cert:wildcard');
    expect(await lerne({ what_worked: 'Zertifikat erneuern.', frist_vorlauf: 90 })).toContain('it needs laeuft_ab');
    expect((await gespeichert()).frist_vorlauf).toBeUndefined();
  });
});
