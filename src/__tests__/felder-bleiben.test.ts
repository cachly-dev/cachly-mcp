// Ein Update des gleichen Schreibers behaelt die Felder aus fixtures/felder-bleiben.json.
// Dieselbe Datei liest der Go-Test api/internal/handler/lesson_felder_bleiben_test.go.
// Gegenprobe: in update-felder.ts BLEIBT_BEIM_UPDATE leeren -> dieser Test ist rot.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Redis } from 'ioredis';
import { handleBrainTool } from '../handlers/brain.js';
import { MockRedis } from './redis-mock.js';

const datei = fileURLToPath(new URL('./fixtures/felder-bleiben.json', import.meta.url));
const { vorfassung, bleiben } = JSON.parse(readFileSync(datei, 'utf8')) as { vorfassung: Record<string, unknown>; bleiben: string[] };
const IID = '11111111-2222-3333-4444-555555555555';
const topic = String(vorfassung.topic);

async function update(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const redis = new MockRedis();
  await redis.set(`cachly:lesson:best:${topic}`, JSON.stringify(vorfassung));
  await handleBrainTool('learn_from_attempts', { instance_id: IID, topic, ...args },
    async () => redis as unknown as Redis,
    async () => ({ ok: false, status: 503, json: async () => ({}) }) as unknown as Response);
  return JSON.parse(String(await redis.get(`cachly:lesson:best:${topic}`)));
}

describe('Update des gleichen Schreibers (MCP-Direktweg): die Felder aus felder-bleiben.json bleiben', () => {
  it('jedes Feld ist unveraendert da, der Text ist neu, das Protokoll waechst', async () => {
    const l = await update({ outcome: 'success', what_worked: 'KEEP pool at 20 (4 x 100 = 400 > 100), Zahl nach vorn', author: 'heinrich', grund: 'Wortlaut' });
    expect(l.what_worked).toContain('Zahl nach vorn');
    for (const k of bleiben) expect(l[k], k).toEqual(vorfassung[k]);
    const spur = l.audit_trail as Array<Record<string, unknown>>;
    expect(spur[0]).toEqual((vorfassung.audit_trail as unknown[])[0]);
    expect(spur.at(-1)).toMatchObject({ action: 'updated', prev_outcome: 'success', grund: 'Wortlaut' });
  });

  it('ein neu uebergebenes `ersetzt` und gilt_ab ersetzen die alten Werte', async () => {
    const redis = new MockRedis();
    await redis.set('cachly:lesson:best:db:anderer-pool', JSON.stringify({ topic: 'db:anderer-pool', outcome: 'success', what_worked: 'x' }));
    await redis.set(`cachly:lesson:best:${topic}`, JSON.stringify(vorfassung));
    await handleBrainTool('learn_from_attempts', {
      instance_id: IID, topic, outcome: 'success', what_worked: 'neu gemessen', author: 'heinrich', grund: 'g',
      ersetzt: 'db:anderer-pool', gilt_ab: '2026-12-01',
    }, async () => redis as unknown as Redis, async () => ({ ok: false, status: 503, json: async () => ({}) }) as unknown as Response);
    const l = JSON.parse(String(await redis.get(`cachly:lesson:best:${topic}`)));
    expect(l.ersetzt).toBe('db:anderer-pool');
    expect(l.gilt_ab).toBe('2026-12-01T00:00:00.000Z');
    expect(l.ersetzt_durch).toBe(vorfassung.ersetzt_durch);
  });
});
