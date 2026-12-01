/**
 * E6b-2: learn_from_attempts nimmt search_questions an (Vertrag E6b, V1 und V2).
 * Das Einbetten ist eine Attrappe: jeder Text bekommt einen Vektor aus seiner Laenge.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../embeddings.js', async (original) => {
  const echt = await original<typeof import('../embeddings.js')>();
  return {
    ...echt,
    hasEmbedProvider: () => true,
    EMBED_PROVIDER: 'cachly',
    computeEmbedding: vi.fn(async (t: string, opts?: { modell?: string }) => {
      if (opts?.modell) throw new Error('kein Zweitmodell in dieser Probe');
      const v = new Array<number>(16).fill(0);
      v[0] = 1;
      v[1] = (t.length % 13) / 13;
      return v;
    }),
  };
});

import { handleBrainTool } from '../handlers/brain.js';
import { alsMitgliedsSpeicher } from '../rolle.js';
import { REVIEW_MODE_KEY, PROPOSED_LESSON_PREFIX } from '../handlers/team.js';
import { EINGANG_PRAEFIX } from '../eingaenge.js';
import type { Redis } from 'ioredis';
import { MockRedis } from './redis-mock.js';

const FRAGEN = [
  'Warum haengt der Deploy beim Ausrollen?',
  'kurz',
  'Warum haengt der Deploy beim Ausrollen?',
  'Wieso kommt nach dem Update eine weisse Seite?',
  'Was tun, wenn die Anmeldung im Browser nichts macht?',
];
const DREI = [
  'Warum haengt der Deploy beim Ausrollen?',
  'Wieso kommt nach dem Update eine weisse Seite?',
  'Was tun, wenn die Anmeldung im Browser nichts macht?',
];

describe('E6b-2: search_questions beim Lernen', () => {
  let redis: MockRedis;
  const getConn = async () => redis as unknown as Redis;
  const noopApiFetch = async <T>(): Promise<T> => ({ ok: false, status: 503, json: async () => ({}) }) as unknown as T;

  const lerne = (topic: string, extra: Record<string, unknown> = {}) =>
    handleBrainTool('learn_from_attempts', {
      instance_id: 'i1', topic, outcome: 'success', what_worked: 'plugh Der Rollout wird mit dem Neustart der Pods beendet.', ...extra,
    }, getConn, noopApiFetch);
  const lektion = async (topic: string) =>
    JSON.parse((await redis.get(`cachly:lesson:best:${topic}`))!) as Record<string, unknown>;
  const tueren = (topic: string) =>
    vi.waitFor(async () => { expect(Object.keys(await redis.hgetall(`${EINGANG_PRAEFIX}${topic}`)).length).toBeGreaterThan(0); }, { timeout: 3000 });

  beforeEach(() => { redis = new MockRedis(); });

  it('speichert search_questions gesaeubert in der Lektion', async () => {
    const antwort = String(await lerne('deploy:haengt', { search_questions: FRAGEN }));
    expect((await lektion('deploy:haengt')).search_questions).toEqual(DREI);
    expect(antwort).toContain('Search questions: 3 stored.');
  });

  it('Update ohne Feld behaelt die Fragen, leere Liste loescht sie', async () => {
    await lerne('deploy:u', { search_questions: FRAGEN });
    await lerne('deploy:u', { grund: 'Text praezisiert' });
    expect((await lektion('deploy:u')).search_questions).toEqual(DREI);
    const antwort = String(await lerne('deploy:u', { grund: 'Fragen waren falsch', search_questions: [] }));
    expect(await lektion('deploy:u')).not.toHaveProperty('search_questions');
    expect(antwort).not.toContain('Search questions');
  });

  it('schreibt die Fragen als Tueren neben die Fehlertexte', async () => {
    await lerne('deploy:tueren', { search_questions: FRAGEN });
    await tueren('deploy:tueren');
    await vi.waitFor(async () => {
      const felder = Object.keys(await redis.hgetall(`${EINGANG_PRAEFIX}deploy:tueren`));
      for (const f of DREI) expect(felder).toContain(f);
    }, { timeout: 3000 });
  });

  it('Geheimnis in einer Frage wird geschwaerzt', async () => {
    const schluessel = 'sk-ant-abcdefghijklmnopqrstuvwxyz0123456789';
    await lerne('deploy:geheim', { search_questions: [`Warum scheitert der Aufruf mit ${schluessel} im Header?`, DREI[0]] });
    expect(JSON.stringify(await lektion('deploy:geheim'))).not.toContain(schluessel);
    await tueren('deploy:geheim');
    const felder = Object.keys(await redis.hgetall(`${EINGANG_PRAEFIX}deploy:geheim`));
    expect(felder.length).toBeGreaterThan(0);
    for (const f of felder) expect(f).not.toContain(schluessel);
  });

  it('Vorschlag bei Freigabepflicht traegt die Fragen, aber keine Tueren', async () => {
    await redis.set(REVIEW_MODE_KEY, '1');
    const antwort = String(await lerne('deploy:vorschlag', { search_questions: FRAGEN }));
    expect(antwort).toContain('submitted for review');
    const vorschlag = JSON.parse((await redis.get(`${PROPOSED_LESSON_PREFIX}deploy:vorschlag`))!) as Record<string, unknown>;
    expect(vorschlag.search_questions).toEqual(DREI);
    await new Promise((r) => setTimeout(r, 100));
    expect(await redis.exists(`${EINGANG_PRAEFIX}deploy:vorschlag`)).toBe(0);
  });

  it('der Weg ueber die API schickt search_questions mit', async () => {
    const koerper: Record<string, unknown>[] = [];
    const api = async <T>(pfad: string, opts?: { body?: string }): Promise<T> => {
      // Die Abfrage der Personendaten-Stufe (GET .../personendaten-schutz) ist kein Lernen.
      if (!pfad.endsWith('/learn')) return {} as T;
      koerper.push(JSON.parse(opts?.body ?? '{}') as Record<string, unknown>);
      return { ok: true, topic: 'deploy:api' } as unknown as T;
    };
    const mitglied = alsMitgliedsSpeicher(new MockRedis(), { role: 'contributor', instanceId: 'i1' }) as unknown as Redis;
    const lerneApi = (extra: Record<string, unknown>) => handleBrainTool('learn_from_attempts', {
      instance_id: 'i1', topic: 'deploy:api', outcome: 'success', what_worked: 'plugh Text.', ...extra,
    }, async () => mitglied, api as never);
    await lerneApi({ search_questions: FRAGEN });
    await lerneApi({ search_questions: [] });
    await lerneApi({});
    expect(koerper).toHaveLength(3);
    expect(koerper[0]!.search_questions).toEqual(DREI);
    expect(koerper[1]!.search_questions).toEqual([]);
    expect(koerper[2]).not.toHaveProperty('search_questions');
  });
});
