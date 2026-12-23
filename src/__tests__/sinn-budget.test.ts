/**
 * Hartes Zeitbudget der Bedeutungssuche (sinn-budget.ts, 23.12.2026).
 *
 * Gemessen vorher: haengt der Einbettungsdienst, wartete jeder smart_recall am
 * Remote-MCP 8,1 s, obwohl die Wort-Treffer nach Millisekunden da waren.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const dienst = vi.hoisted(() => ({ dauerMs: 0, aufrufe: 0 }));
vi.mock('../embeddings.js', async (original) => ({
  ...await original<typeof import('../embeddings.js')>(),
  hasEmbedProvider: () => true,
  EMBED_PROVIDER: 'cachly',
  computeEmbedding: vi.fn(async (t: string) => {
    dienst.aufrufe++;
    if (dienst.dauerMs) await new Promise((r) => setTimeout(r, dienst.dauerMs));
    const v = new Array(64).fill(0);
    v[/zebra|streifen/i.test(t) ? 0 : 1] = 1;
    return v;
  }),
}));

import type { Redis } from 'ioredis';
import { NAME_VEKTOR_PRAEFIX, VEKTOR_PRAEFIX, packe } from '../bedeutung.js';
import { bestaendeFuer, handleBrainTool } from '../handlers/brain.js';
import { setzeMehrmandant } from '../remote-zugang.js';
import { SINN_BUDGET_MS, SINN_GNADE_MS, bisFrist, sinnBudget, sinnFrist } from '../sinn-budget.js';
import { MockRedis } from './redis-mock.js';

const NUR_WOERTER = /Searched by words only/;
let redis: MockRedis;
const richtung = (i: number): string => packe(Array.from({ length: 64 }, (_, j) => (j === i ? 1 : 0)));

beforeEach(async () => {
  dienst.dauerMs = 0; dienst.aufrufe = 0;
  process.env.CACHLY_SINN_BUDGET_MS = '300';
  redis = new MockRedis();
  for (const [t, text, r] of [['tier:zebra', 'Das Zebra steht im Gehege', 0], ['ci:kabel', 'Das Kabel im Serverraum war gezogen', 1]] as const) {
    await redis.set(`cachly:lesson:best:${t}`, JSON.stringify({ topic: t, outcome: 'success', what_worked: text, ts: new Date().toISOString() }));
    await redis.set(`${VEKTOR_PRAEFIX}${t}`, richtung(r));
    await redis.set(`${NAME_VEKTOR_PRAEFIX}${t}`, richtung(r));
  }
});
afterEach(() => { delete process.env.CACHLY_SINN_BUDGET_MS; delete process.env.CACHLY_RECALL_NUR_LESEN; setzeMehrmandant(false); });

const frage = async (query: string): Promise<{ text: string; ms: number }> => {
  const t = Date.now();
  const text = (await handleBrainTool('smart_recall', { instance_id: 'b1', query },
    async () => redis as unknown as Redis, (async () => null) as never))!;
  return { text, ms: Date.now() - t };
};

describe('smart_recall mit Zeitbudget', () => {
  it('schneller Dienst: Bedeutung zaehlt mit, kein Hinweis', async () => {
    const { text } = await frage('kabel gezogen');
    expect(text).toContain('ci:kabel');
    expect(text).toContain('keyword + semantic');
    expect(text).not.toMatch(NUR_WOERTER);
  });

  it('haengender Dienst: Antwort im Budget, mit Wort-Treffer und offenem Hinweis', async () => {
    dienst.dauerMs = 3000;
    const { text, ms } = await frage('kabel gezogen');
    expect(ms).toBeLessThan(1500);
    expect(text).toContain('ci:kabel');
    expect(text).toMatch(NUR_WOERTER);
    expect(text).not.toContain('keyword + semantic');
  });

  it('haengender Dienst OHNE Wort-Treffer: die Antwort sagt, dass nur Woerter geprueft wurden', async () => {
    dienst.dauerMs = 3000;
    const { text } = await frage('gestreiftes huftier savanne');
    expect(text).toMatch(NUR_WOERTER);
  });

  it('ein zu spaeter Lauf aendert die schon gebaute Antwort nicht, waermt aber die naechste', async () => {
    dienst.dauerMs = 500;
    expect((await frage('kabel gezogen')).text).toMatch(NUR_WOERTER);
    await new Promise((r) => setTimeout(r, 600));
    dienst.dauerMs = 0;
    expect(bestaendeFuer(redis as unknown as Redis).vektor.groesse).toBe(2);
    expect((await frage('kabel gezogen')).text).not.toMatch(NUR_WOERTER);
  });

  it('Messmodus wartet immer: die Rangfolge haengt nie an der Uhr', async () => {
    process.env.CACHLY_RECALL_NUR_LESEN = '1';
    dienst.dauerMs = 500;
    const { text } = await frage('kabel gezogen');
    expect(text).toContain('keyword + semantic');
  });
});

describe('Budget und Frist', () => {
  it('Remote 1,5 s, lokal keins, Umgebung gewinnt, Unlesbares faellt auf die Vorgabe', () => {
    expect(sinnBudget({})).toBe(0);
    setzeMehrmandant(true);
    expect(sinnBudget({})).toBe(SINN_BUDGET_MS);
    expect(sinnBudget({ CACHLY_SINN_BUDGET_MS: '0' })).toBe(0);
    expect(sinnBudget({ CACHLY_SINN_BUDGET_MS: '800' })).toBe(800);
    for (const kaputt of ['', ' ', 'abc', '-5', '1.5']) expect(sinnBudget({ CACHLY_SINN_BUDGET_MS: kaputt })).toBe(SINN_BUDGET_MS);
    expect(sinnBudget({ CACHLY_RECALL_NUR_LESEN: '1' })).toBe(0);
  });

  it('zaehlt ab Aufrufbeginn, laesst der Bedeutung aber eine Mindestzeit', () => {
    expect(sinnFrist(1000, 1100, 1500)).toBe(2500);
    expect(sinnFrist(1000, 9000, 1500)).toBe(9000 + SINN_GNADE_MS);
    expect(sinnFrist(1000, 1100, 0)).toBeUndefined();
  });

  it('bisFrist: Fehler vor der Frist gehen durch, danach werden sie geschluckt', async () => {
    await expect(bisFrist(Promise.reject(new Error('weg')), Date.now() + 100)).rejects.toThrow('weg');
    const spaet = new Promise<number>((_, nein) => { setTimeout(() => nein(new Error('zu spaet')), 40); });
    expect(await bisFrist(spaet, Date.now() + 5)).toBeUndefined();
    await new Promise((r) => setTimeout(r, 60));
  });
});
