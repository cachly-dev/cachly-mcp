/**
 * Die CJK-Probe fuer den ausdruecklichen Abruf `smart_recall` (nicht den Hook).
 *
 * Wie `cjk-messen.ts` (dieselben Lektionen und Fragen, kein Benchmark), aber ueber den echten
 * Handler mit dem Mock-Speicher: steht die Ziel-Lektion in der Antwort, und schweigt der Abruf
 * bei Fragen ohne Lektion?
 *
 * Aufruf:  cd sdk/mcp && npx tsx src/bench/cjk-abruf-messen.ts
 */
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Redis } from 'ioredis';
import { handleBrainTool } from '../handlers/brain.js';
import { MockRedis } from '../__tests__/redis-mock.js';
import { SCHWEIGEN_MARKE } from '../abstention.js';
import { INDEX_FELDER } from '../einblendung-kern.js';
import { LEKTIONEN, FRAGEN, FRAGEN_EN, FREMD } from './cjk-probe-daten.js';

const HIER = dirname(fileURLToPath(import.meta.url));
const korpus = JSON.parse(readFileSync(resolve(HIER, 'korpus', 'korpus.json'), 'utf8'));

async function main() {
  const redis = new MockRedis();
  const alle = [
    ...korpus.lektionen,
    ...LEKTIONEN.map((l) => ({ topic: l.topic, what_worked: l.what_worked, outcome: 'success', severity: 'major', recall_count: 0, confidence: 0.8, ts: '2026-12-01T00:00:00Z' })),
  ] as Record<string, unknown>[];
  for (const l of alle) {
    const schlank: Record<string, unknown> = {};
    for (const f of INDEX_FELDER) if (l[f] !== undefined) schlank[f] = l[f];
    await redis.set(`cachly:lesson:best:${String(l.topic)}`, JSON.stringify(schlank));
  }
  const getConn = async () => redis as unknown as Redis;
  const noopApiFetch = async () => ({ ok: false, status: 503, json: async () => ({}) }) as unknown as Response;
  const frag = async (query: string) => String(await handleBrainTool('smart_recall', { instance_id: 'bench', query, limit: 3 }, getConn, noopApiFetch));
  const topicVon = (gruppe: string, sprache: string) => LEKTIONEN.find((l) => l.gruppe === gruppe && l.sprache === sprache)!.topic;
  const cjkTopics = (gruppe: string) => LEKTIONEN.filter((l) => l.gruppe === gruppe && l.sprache !== 'en').map((l) => l.topic);

  let nativ = 0, nativStumm = 0, nativTreffer = 0;
  for (const f of FRAGEN) {
    const out = await frag(f.frage);
    nativ++;
    if (out.includes(SCHWEIGEN_MARKE)) nativStumm++;
    else if (out.includes(topicVon(f.gruppe, f.sprache))) nativTreffer++;
  }
  let en = 0, enStumm = 0, enTreffer = 0;
  for (const f of FRAGEN_EN) {
    const out = await frag(f.frage);
    en++;
    if (out.includes(SCHWEIGEN_MARKE)) enStumm++;
    else if (cjkTopics(f.gruppe).some((t) => out.includes(t))) enTreffer++;
  }
  let fremdStumm = 0; const laut: string[] = [];
  for (const f of FREMD) {
    const out = await frag(f);
    if (out.includes(SCHWEIGEN_MARKE)) fremdStumm++; else laut.push(f);
  }
  console.log('\nsmart_recall mit CJK (handgeschriebene Probe, kein Benchmark)');
  console.log('─'.repeat(78));
  console.log(`  Frage in der Sprache der Lektion:  Ziel unter den 3 Treffern ${nativTreffer} von ${nativ}, verschwiegen ${nativStumm}`);
  console.log(`  Englische Frage, CJK-Lektion:      Ziel unter den 3 Treffern ${enTreffer} von ${en}, verschwiegen ${enStumm}`);
  console.log(`  Fremdfragen:                       richtig verschwiegen ${fremdStumm} von ${FREMD.length}`);
  for (const f of laut) console.log(`      NICHT verschwiegen: ${f}`);
}
main().catch((e) => { console.error(e); process.exit(2); });
