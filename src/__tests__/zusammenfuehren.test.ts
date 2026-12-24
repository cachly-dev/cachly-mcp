/**
 * Dieselbe Aussage unter zwei Namen wird eine Lektion (zusammenfuehren.ts), und nur
 * dieselbe. Die Faelle aus bench/qualitaet-faelle.json laufen durch den echten Schreibweg.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, beforeEach } from 'vitest';
import type { Redis } from 'ioredis';
import { handleBrainTool } from '../handlers/brain.js';
import { aussage, bringtNichtsNeues, themenVertraeglich } from '../zusammenfuehren.js';
import { MockRedis } from './redis-mock.js';

const { paare } = (JSON.parse(readFileSync(resolve(__dirname, '../bench/qualitaet-faelle.json'), 'utf8')) as {
  dubletten: { paare: Array<{ art: string; ta: string; tb: string; a: string; b: string }> };
}).dubletten;
const P = 'cachly:lesson:best:';
const TEXT = 'After changing the .env file, docker compose restart does not pick up new values; recreate the container.';

describe('Schreibweg', () => {
  let redis: MockRedis;
  const api = async () => ({ ok: false, status: 503, json: async () => ({}) }) as unknown as Response;
  const ruf = async (w: string, a: Record<string, unknown>) =>
    String(await handleBrainTool(w, { instance_id: 'i1', ...a }, async () => redis as unknown as Redis, api));
  const lerne = (topic: string, what_worked: string, mehr: object = {}) => ruf('learn_from_attempts', { topic, outcome: 'success', what_worked, ...mehr });
  const gespeichert = async (t: string) => JSON.parse((await redis.get(P + t)) ?? 'null') as Record<string, unknown> | null;
  beforeEach(() => { redis = new MockRedis(); });

  it.each(paare.map((p) => [p.art, p.ta, p.tb, p] as const))('%s: %s / %s', async (art, ta, tb, p) => {
    await lerne(ta, p.a);
    const antwort = await lerne(tb, p.b);
    if (art === 'gleich') {
      expect(antwort).toContain('Merged, not stored twice');
      expect(await gespeichert(tb)).toBeNull();
      expect((await gespeichert(ta))!.what_worked).toBe(p.a);
    } else {
      expect((await gespeichert(tb))!.what_worked).toBe(p.b);
      expect((await gespeichert(ta))!.what_worked).toBe(p.a);
    }
  });

  it('nichts geht verloren: Dateien, Etiketten, Wichtigkeit, zweiter Name', async () => {
    await lerne('deploy:env', TEXT, { file_paths: ['docker-compose.yml'], tags: ['docker'], severity: 'major' });
    await lerne('fix:env', TEXT, { file_paths: ['.env.example'], tags: ['env'], severity: 'critical' });
    expect(await gespeichert('deploy:env')).toMatchObject({
      file_paths: ['docker-compose.yml', '.env.example'], tags: ['docker', 'env'], severity: 'critical', auch_unter: ['fix:env'],
    });
    const out = await ruf('recall_best_solution', { topic: 'fix:env' });
    expect(out).toContain('is kept in `deploy:env`');
    expect(out).toContain('does not pick up new values');
  });

  it.each([
    ['anderes Ergebnis', { outcome: 'failure' }], ['eigener Kontext', { context: 'Only on the ARM runners.' }],
    ['eigener Befehl', { commands: ['docker compose up -d'] }], ['Frist', { laeuft_ab: '2027-01-31' }],
    ['Versionsbereich', { gilt_fuer: ['docker@<28'] }], ['private Notiz', { visibility: 'private' }],
  ])('GEGENPROBE: %s bleibt eigenstaendig', async (_n, mehr) => {
    await lerne('deploy:env', TEXT);
    expect(await lerne('fix:env', TEXT, mehr)).not.toContain('Merged');
    expect((await gespeichert('deploy:env'))!.auch_unter).toBeUndefined();
  });

  it('GEGENPROBE: in eine private oder ersetzte Lektion geht nichts auf', async () => {
    await lerne('deploy:env', TEXT, { visibility: 'private' });
    expect(await lerne('fix:env', TEXT)).not.toContain('deploy:env');
    expect(await gespeichert('fix:env')).not.toBeNull();
  });

  it('dasselbe Thema wortgleich noch einmal: Bestaetigung statt "Update rejected"', async () => {
    await lerne('deploy:env', TEXT);
    expect(await lerne('deploy:env', TEXT)).toContain('Confirmed, not replaced');
    expect(await lerne('deploy:env', TEXT.replace('restart', 'stop'))).toContain('Update rejected');
  });
});

describe('Gleichheit, nicht Aehnlichkeit', () => {
  it('Vergleichszeichen, Schalter und Cron-Sterne gehoeren zur Aussage', () => {
    expect(aussage('retry if x > 5')).not.toEqual(aussage('retry if x < 5'));
    expect(aussage('git branch -d x')).not.toEqual(aussage('git branch -D x'));
    expect(aussage('0 * * * *')).not.toEqual(aussage('* 0 * * *'));
    expect(aussage('**Größe** der Datei!')).toEqual(aussage('groesse Datei'));
  });
  it('kurze Texte tragen keine Gleichheit', () => {
    expect(bringtNichtsNeues({ what_worked: 'Fixed it.', outcome: 'success' }, { what_worked: 'Fixed it.', outcome: 'success' })).toBe(false);
  });
  it('steht der Geltungsbereich nur im Namen, bleiben die Lektionen getrennt', () => {
    const t = aussage(TEXT);
    expect(themenVertraeglich('env:staging-x', 'env:production-x', t)).toBe(false);
    expect(themenVertraeglich('db:shard-1', 'db:shard-2', t)).toBe(false);
    expect(themenVertraeglich('web:cache', 'api:cache', t)).toBe(false);
    expect(themenVertraeglich('web:cache', 'fix:cache', t)).toBe(true);
    expect(themenVertraeglich('deploy:env', 'deploy:env-2', t)).toBe(true);
  });
});
