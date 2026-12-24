/**
 * QA-4 (24.12.2026): Lesen, aendern, zurueckschreiben, waehrend ein anderer loescht oder speichert.
 * Die Attrappe schiebt den anderen genau in die Luecke; es wird nie auf Glueck gewartet.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import type { Redis } from 'ioredis';
import { handleBrainTool } from '../handlers/brain.js';
import { handleTeamTool } from '../handlers/team.js';
import { aendereEintrag, tausche } from '../lektion-tauschen.js';
import { baueZugangsAufloeser } from '../remote-zugang.js';
import { gemerkteRollen, holeRolle, richteRolleEin, ROLLEN_GEMERKT_MAX, setzeRollenZustandZurueck } from '../rolle.js';
import { gemerkterTarif, gemerkteTarife, TARIFE_GEMERKT_MAX, vergissTarife } from '../kanten-vorrat.js';
import { MockRedis } from './redis-mock.js';

const BEST = 'cachly:lesson:best:deploy:x';
const INST = '11111111-1111-4111-8111-111111111111';
const keinNetz = async () => { throw new Error('kein Netz'); };

/** Wie Valkey: das Skript von lektion-tauschen.ts vergleicht und schreibt in EINEM Schritt. */
class TauschMock extends MockRedis {
  async eval(_skript: string, _n: number, k: string, da: string, alt: string, neu: string): Promise<number> {
    const store = (this as unknown as { store: Map<string, string> }).store;
    if (da === '1' ? store.get(k) !== alt : store.has(k)) return 0;
    store.set(k, neu);
    return 1;
  }
}

/** Laesst `f` einmal laufen, sobald `key` zum `n`-ten Mal gelesen wurde (GET oder MGET). */
function nachDemLesen(redis: MockRedis, key: string, f: () => Promise<unknown>, n = 1): () => boolean {
  let gelesen = 0;
  let lief = false;
  const get = redis.get.bind(redis);
  const mget = redis.mget.bind(redis);
  const dann = async () => {
    if (++gelesen === n && !lief) { lief = true; await f(); }
  };
  redis.get = async (k: string) => { const w = await get(k); if (k === key) await dann(); return w; };
  redis.mget = (async (...k: string[]) => { const w = await mget(...k); if (k.flat().includes(key)) await dann(); return w; }) as typeof redis.mget;
  return () => lief;
}

const lektion = (extra: Record<string, unknown> = {}) => JSON.stringify({
  topic: 'deploy:x', outcome: 'success', severity: 'major', what_worked: 'Der Dienst braucht das Deploy-Token.',
  recall_count: 1, confidence: 1, author: 'anna', ts: new Date().toISOString(), ...extra,
});

describe('Wettlauf an einer Lektion', () => {
  let redis: MockRedis;
  const verbindung = async () => redis as unknown as Redis;
  const ruf = (name: string, args: Record<string, unknown>) =>
    handleBrainTool(name, { instance_id: INST, ...args }, verbindung, keinNetz as never);

  beforeEach(async () => {
    redis = new TauschMock();
    await redis.set(BEST, lektion());
  });

  it('recall_best_solution belebt eine geloeschte Lektion nicht wieder', async () => {
    const lief = nachDemLesen(redis, BEST, () => redis.del(BEST));
    await ruf('recall_best_solution', { topic: 'deploy:x' });
    expect(lief()).toBe(true);
    expect(await redis.get(BEST)).toBeNull();
  });

  it('smart_recall belebt eine geloeschte Lektion nicht wieder', async () => {
    // Das letzte Lesen vor dem Zaehlen ist der MGET der besten Treffer.
    const mget = redis.mget.bind(redis);
    let lief = false;
    redis.mget = (async (...k: string[]) => {
      const w = await mget(...k);
      if (k.length === 1 && k[0] === BEST) { lief = true; await redis.del(BEST); }
      return w;
    }) as typeof redis.mget;
    await ruf('smart_recall', { query: 'deploy dienst token' });
    await new Promise((r) => setTimeout(r, 60));
    expect(lief).toBe(true);
    expect(await redis.get(BEST)).toBeNull();
  });

  it('ein Abruf zaehlt auf der neuen Fassung, statt sie zu ersetzen', async () => {
    nachDemLesen(redis, BEST, () => redis.set(BEST, lektion({ what_worked: 'neu', recall_count: 7 })));
    await ruf('recall_best_solution', { topic: 'deploy:x' });
    expect(JSON.parse((await redis.get(BEST))!)).toMatchObject({ what_worked: 'neu', recall_count: 8 });
  });

  // Zwischen Lesen und Speichern laufen mehrere Suchen. Der andere kommt darum nach JEDEM Lesen einmal dran.
  it.each([1, 2, 3, 4, 5])('zwei erste Schreiber: der zweite ersetzt den ersten nicht (nach Lesen %i)', async (n) => {
    await redis.del(BEST);
    nachDemLesen(redis, BEST, () => redis.set(BEST, lektion({ outcome: 'failure' })), n);
    const vorher = redis.set.bind(redis);
    let ueberschrieben = false;
    redis.set = (async (k: string, w: string, ...r: unknown[]) => { // ein blindes SET, wie es frueher hier stand
      const da = k === BEST ? await MockRedis.prototype.get.call(redis, k) : null;
      if (da && JSON.parse(da).author === 'anna' && JSON.parse(w).author === 'bert') ueberschrieben = true;
      return vorher(k, w, ...r);
    }) as typeof redis.set;
    await ruf('learn_from_attempts', { topic: 'deploy:x', outcome: 'success', what_worked: 'von bert', author: 'bert' });
    expect(ueberschrieben).toBe(false);
    const da = await MockRedis.prototype.get.call(redis, BEST);
    expect(['anna', 'bert']).toContain(JSON.parse(da!).author);
  });

  it('brain_hygiene schreibt Geloeschtes nicht zurueck', async () => {
    const alt = new Date(Date.now() - 400 * 86_400_000).toISOString();
    await redis.set(BEST, lektion({ outcome: 'failure', recall_count: 0, ts: alt }));
    let lief = false;
    const set = redis.set.bind(redis);
    // Zwischen Beurteilen und Schreiben liegt das Neuberechnen der gesparten Zeit.
    redis.set = (async (k: string, ...r: [string]) => {
      if (k.startsWith('cachly:stats:time_saved_mins')) { lief = true; await redis.del(BEST); }
      return set(k, ...r);
    }) as typeof redis.set;
    await handleTeamTool('brain_hygiene', { instance_id: INST, dry_run: false }, verbindung as never, keinNetz as never);
    expect(lief).toBe(true);
    expect(await redis.get(BEST)).toBeNull();
  });

  it('hundert Aenderungen zugleich: keine geht verloren', async () => {
    await redis.set('k', '{"n":0}');
    await Promise.all(Array.from({ length: 100 }, () =>
      aendereEintrag<{ n: number }>(redis, 'k', '{"n":0}', (e) => ({ n: e.n + 1 }), 1000)));
    expect(await redis.get('k')).toBe('{"n":100}');
  });

  it.each([() => new TauschMock(), () => new MockRedis()])('GEGENPROBE: tausche schreibt nur auf den gelesenen Stand (mit und ohne eval)', async (neuer) => {
    redis = neuer();
    expect(await tausche(redis, 'neu', null, 'a')).toBe(true);
    expect(await tausche(redis, 'neu', null, 'b')).toBe(false);
    expect(await tausche(redis, 'neu', 'x', 'b')).toBe(false);
    expect(await tausche(redis, 'neu', 'a', 'b')).toBe(true);
  });
});

describe('Widerruf waehrend einer laufenden Pruefung', () => {
  it('das Ja von vor dem Widerruf wird nicht gemerkt', async () => {
    let status = 200;
    let gefragt = 0;
    let weiter!: () => void;
    const haelt = new Promise<void>((r) => { weiter = r; });
    const z = baueZugangsAufloeser(async () => {
      const s = status;
      if (++gefragt === 1) await haelt;
      return { status: s, body: {} };
    });
    const alt = z.loese('cky_schluessel1', INST);
    status = 401;               // die API kennt den Schluessel nicht mehr
    z.vergiss('cky_schluessel1'); // ein Werkzeug hat die 401 schon gesehen
    // Hundert neue Anfragen haengen sich nicht an die alte Pruefung.
    const neue = Array.from({ length: 100 }, () => z.loese('cky_schluessel1', INST).then(() => 'offen', () => 'zu'));
    weiter();
    await alt;
    expect(new Set(await Promise.all(neue))).toEqual(new Set(['zu']));
    await expect(z.loese('cky_schluessel1', INST)).rejects.toMatchObject({ httpStatus: 401 });
  });
});

describe('Merker im Fernbetrieb sind begrenzt', () => {
  it('Rollen: ein neues Token je Anmeldung fuellt den Speicher nicht', async () => {
    let token = 0;
    richteRolleEin({ abruf: async () => ({ role: 'viewer' }), bereich: () => `token-${token}` });
    for (; token < ROLLEN_GEMERKT_MAX + 500; token++) await holeRolle(INST);
    expect(gemerkteRollen()).toBe(ROLLEN_GEMERKT_MAX);
    setzeRollenZustandZurueck();
  });

  it('Tarife: hoechstens TARIFE_GEMERKT_MAX', async () => {
    vergissTarife();
    for (let i = 0; i < TARIFE_GEMERKT_MAX + 500; i++) await gemerkterTarif(`i${i}`, async () => ({ tier: 'free' }));
    expect(gemerkteTarife()).toBe(TARIFE_GEMERKT_MAX);
    vergissTarife();
  });
});
