/**
 * Ersetzte Lektionen stehen nicht im Briefing — auch nicht im Team-Block.
 *
 * Anlass (Film D, 28.11.2026, MCP 0.10.283, Test-Brain mit erfundenen Lektionen):
 * alex ersetzte `staging:database-host` (priya: "STAGING DATABASE IS db-staging-1")
 * durch `staging:database-moved`. smart_recall fuehrte die alte Fassung danach als
 * "hidden — replaced by", aber das session_start-Briefing schrieb weiter
 * "👤 priya fixed 2 things: ✅ staging:database-host — STAGING DATABASE IS db-staging-1".
 *
 * Geprueft wird mit Vorbedingung: ohne die Ersetzung STUENDE die Lektion im Team-Block.
 * Und die Rueckseite: ist die Nachfolgerin geloescht, gilt die alte Fassung wieder.
 * Alle Texte sind erfunden.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import type { Redis } from 'ioredis';
import { MockRedis } from './redis-mock.js';
import { handleBrainTool } from '../handlers/brain.js';

const ALT = {
  topic: 'staging:database-host',
  outcome: 'success',
  severity: 'major',
  author: 'priya',
  ts: '2026-11-20T09:00:00Z',
  what_worked: 'STAGING DATABASE IS db-staging-1:5432 (user app_staging, read/write).',
  tags: ['staging'],
};

const NEU = {
  topic: 'staging:database-moved',
  outcome: 'success',
  severity: 'major',
  author: 'alex',
  ts: '2026-11-28T09:00:00Z',
  what_worked: 'STAGING DATABASE MOVED TO db-staging-2:5432 on Nov 12. db-staging-1 is read-only now.',
  ersetzt: 'staging:database-host',
  tags: ['staging'],
};

const ANDERE = {
  topic: 'frontend:public-env-prefix',
  outcome: 'success',
  severity: 'minor',
  author: 'priya',
  ts: '2026-11-21T09:00:00Z',
  what_worked: 'BROWSER ENV VARS NEED THE NEXT_PUBLIC_ PREFIX, otherwise they are undefined in the client.',
  tags: ['frontend'],
};

const ALT_ERSETZT = {
  ...ALT,
  ersetzt_durch: NEU.topic,
  ersetzt_am: NEU.ts,
  gilt_bis: NEU.ts,
};

describe('session_start: ersetzte Lektionen', () => {
  let redis: MockRedis;
  const getConn = async () => redis as unknown as Redis;
  const noopApiFetch = async <T>(): Promise<T> => ({ ok: false, status: 503, json: async () => ({}) }) as unknown as T;
  const briefing = async (author: string) =>
    String(await handleBrainTool('session_start', { instance_id: 'i1', author }, getConn, noopApiFetch));

  beforeEach(async () => {
    redis = new MockRedis();
    await redis.set('cachly:session:last', JSON.stringify({ summary: 'frueher', ts: new Date().toISOString(), files_changed: [] }));
    for (const l of [NEU, ANDERE]) await redis.set(`cachly:lesson:best:${l.topic}`, JSON.stringify(l));
  });

  it('Vorbedingung: ohne Ersetzung steht priyas Lektion im Team-Block', async () => {
    await redis.set(`cachly:lesson:best:${ALT.topic}`, JSON.stringify(ALT));
    const aus = await briefing('lena');
    expect(aus).toContain('**priya** fixed 2 things');
    expect(aus).toContain(ALT.topic);
  });

  it('die ersetzte Fassung steht nirgends im Briefing, die Nachfolgerin schon', async () => {
    await redis.set(`cachly:lesson:best:${ALT.topic}`, JSON.stringify(ALT_ERSETZT));
    const aus = await briefing('lena');
    expect(aus).not.toContain(`\`${ALT.topic}\``);
    expect(aus).not.toContain('STAGING DATABASE IS db-staging-1');
    expect(aus).toContain('**priya** fixed 1 thing:');
    expect(aus).toContain(NEU.topic);
  });

  it('ist die Nachfolgerin geloescht, gilt die alte Fassung wieder', async () => {
    await redis.set(`cachly:lesson:best:${ALT.topic}`, JSON.stringify(ALT_ERSETZT));
    await redis.del(`cachly:lesson:best:${NEU.topic}`);
    const aus = await briefing('lena');
    expect(aus).toContain(ALT.topic);
  });
});
