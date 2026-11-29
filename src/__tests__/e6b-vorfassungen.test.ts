import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Redis } from 'ioredis';
import { MockRedis } from './redis-mock.js';
import { handleBrainTool } from '../handlers/brain.js';
import { handleAdvancedTool } from '../handlers/advanced.js';
import { merkeVorfassung, VORFASSUNGEN_TAGE } from '../vorfassungen.js';

class FristRedis extends MockRedis {
  aufrufe: string[] = [];
  expires: Array<{ key: string; sek: number }> = [];
  fristen = new Map<string, number>();

  async rpush(key: string, ...values: string[]): Promise<number> {
    this.aufrufe.push(`rpush ${key}`);
    return super.rpush(key, ...values);
  }
  async ltrim(key: string, start: number, stop: number): Promise<'OK'> {
    this.aufrufe.push(`ltrim ${key} ${start} ${stop}`);
    return super.ltrim(key, start, stop);
  }
  async expire(key: string, sek: number): Promise<number> {
    this.aufrufe.push(`expire ${key} ${sek}`);
    this.expires.push({ key, sek });
    this.fristen.set(key, sek);
    return 1;
  }
  async ttl(key: string): Promise<number> {
    return this.fristen.get(key) ?? -1;
  }
}

const api503 = (async () => ({ ok: false, status: 503, json: async () => ({}) })) as never;

describe('E6b-9: Vorfassungen 90 Tage an einer Stelle', () => {
  it('merkeVorfassung haengt an, kappt auf 100 und setzt 90 Tage', async () => {
    const redis = new FristRedis();
    await merkeVorfassung(redis, 'a:b', 'x');
    expect(redis.aufrufe).toEqual([
      'rpush cachly:lessons:a:b',
      'ltrim cachly:lessons:a:b -100 -1',
      'expire cachly:lessons:a:b 7776000',
    ]);
    expect(VORFASSUNGEN_TAGE).toBe(90);
  });

  it('learn_from_attempts setzt den Verlauf auf 90 Tage', async () => {
    const redis = new FristRedis();
    const verbindung = async () => redis as unknown as Redis;
    await handleBrainTool('learn_from_attempts', {
      instance_id: 'i1', topic: 'frist:probe', outcome: 'success', what_worked: 'Frist pruefen',
    }, verbindung, api503);
    const fuerVerlauf = redis.expires.filter((e) => e.key === 'cachly:lessons:frist:probe');
    expect(fuerVerlauf.length).toBeGreaterThan(0);
    for (const e of fuerVerlauf) expect(e.sek).toBe(7_776_000);
    expect(redis.expires.some((e) => e.sek === 31_536_000)).toBe(false);
  });

  it('genau vier Zeilen in src/handlers nennen den Verlaufs-Schluessel', () => {
    const ordner = join(dirname(fileURLToPath(import.meta.url)), '..', 'handlers');
    expect(existsSync(ordner), `Ordner fehlt: ${ordner}`).toBe(true);
    const text = readdirSync(ordner).filter((f) => f.endsWith('.ts'))
      .map((f) => readFileSync(join(ordner, f), 'utf8')).join('\n');
    const zeilen = text.split(/\r?\n/);
    expect(zeilen.filter((z) => z.includes('cachly:lessons:${')).length).toBe(4);
    expect(zeilen.filter((z) => z.includes('merkeVorfassung(')).length).toBeGreaterThanOrEqual(12);
  });

  async function schlafendeLektion(redis: FristRedis, topic: string): Promise<void> {
    const alt = new Date(Date.now() - 400 * 86_400_000).toISOString();
    const l = { topic, outcome: 'success', what_worked: 'alt', what_failed: '', severity: 'minor', ts: alt, recall_count: 0, tags: [], author: 'anna' };
    await redis.set(`cachly:lesson:best:${topic}`, JSON.stringify(l));
    await redis.rpush(`cachly:lessons:${topic}`, JSON.stringify(l));
    redis.aufrufe = [];
    redis.expires = [];
  }

  it('memory_consolidate kuerzt den Verlauf einer eingeschlafenen Lektion auf hoechstens 30 Tage', async () => {
    const redis = new FristRedis();
    await schlafendeLektion(redis, 'alt:lang');
    await schlafendeLektion(redis, 'alt:ohne');
    redis.fristen.set('cachly:lessons:alt:lang', 365 * 86400);
    const verbindung = async () => redis as unknown as Redis;
    await handleAdvancedTool('memory_consolidate', { instance_id: 'i1' }, verbindung, api503);
    expect(redis.fristen.get('cachly:lessons:alt:lang')).toBe(2_592_000);
    expect(redis.fristen.get('cachly:lessons:alt:ohne')).toBe(2_592_000);
  });

  it('memory_consolidate verlaengert keine kuerzere Frist und fasst im Probelauf nichts an', async () => {
    const redis = new FristRedis();
    await schlafendeLektion(redis, 'alt:kurz');
    redis.fristen.set('cachly:lessons:alt:kurz', 10 * 86400);
    const verbindung = async () => redis as unknown as Redis;
    await handleAdvancedTool('memory_consolidate', { instance_id: 'i1' }, verbindung, api503);
    expect(redis.fristen.get('cachly:lessons:alt:kurz')).toBe(10 * 86400);

    const probe = new FristRedis();
    await schlafendeLektion(probe, 'alt:probe');
    const probeVerbindung = async () => probe as unknown as Redis;
    await handleAdvancedTool('memory_consolidate', { instance_id: 'i1', dry_run: true }, probeVerbindung, api503);
    expect(probe.expires).toEqual([]);
  });
});
