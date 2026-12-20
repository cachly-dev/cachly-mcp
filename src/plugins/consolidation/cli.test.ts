import { describe, it, expect } from 'vitest';
import { konsolidiereKommando, formatiere } from './cli.js';
import { befehlsHilfe, BEKANNTE_BEFEHLE } from '../../cli-argumente.js';
import type { Lektion, RedisLike } from './index.js';

const AN = { CACHLY_PLUGINS: 'consolidation' };
const alt: Lektion = { topic: 'deploy:api-port', outcome: 'success', what_worked: 'The API listens on port 8080.', ts: '2026-03-01T10:00:00.000Z' };
const neu: Lektion = { topic: 'deploy:api-port-neu', outcome: 'success', what_worked: 'The API moved to port 9000 (replaced the old setup).', ts: '2026-06-01T10:00:00.000Z' };

function fake(start: Lektion[]) {
  const d = new Map(start.map((l) => [`cachly:lesson:best:${l.topic}`, JSON.stringify(l)]));
  const sets: string[] = [];
  let geoeffnet = 0;
  const r: RedisLike = {
    async get(k) { return d.get(k) ?? null; },
    async set(k, v) { sets.push(k); d.set(k, v); return 'OK'; },
    async scan() { return ['0', [...d.keys()].filter((k) => k.startsWith('cachly:lesson:best:'))]; },
  };
  return { r, d, sets, deps: (extra: object = {}) => {
    const zeilen: string[] = [];
    return { zeilen, deps: { env: AN, redis: async () => { geoeffnet++; return r; }, log: (z: string) => zeilen.push(z), jetzt: new Date('2026-12-20T00:00:00Z'), ...extra }, geoeffnet: () => geoeffnet };
  } };
}

describe('consolidate (CLI)', () => {
  it('Modul aus: Hinweis, Exit 1, Redis wird NICHT geoeffnet', async () => {
    const f = fake([alt, neu]);
    const k = f.deps({ env: {} });
    expect(await konsolidiereKommando(['--apply'], k.deps)).toBe(1);
    expect(k.zeilen.join('\n')).toContain('CACHLY_PLUGINS=consolidation');
    expect(k.geoeffnet()).toBe(0);
  });
  it('Standard = Dry-Run: zeigt den Plan, schreibt nichts', async () => {
    const f = fake([alt, neu]);
    const k = f.deps();
    expect(await konsolidiereKommando([], k.deps)).toBe(0);
    const t = k.zeilen.join('\n');
    expect(t).toContain('DRY RUN');
    expect(t).toContain('deploy:api-port → valid until 2026-06-01, replaced by deploy:api-port-neu');
    expect(t).toContain('--apply');
    expect(f.sets).toEqual([]);
  });
  it('--apply schreibt, nennt die Lauf-Kennung; --undo <lauf> stellt alles her', async () => {
    const f = fake([alt, neu]);
    const vorher = new Map(f.d);
    const a = f.deps();
    expect(await konsolidiereKommando(['--apply'], a.deps)).toBe(0);
    const lauf = /run (konsol-[a-z0-9-]+)/.exec(a.zeilen.join('\n'))![1]!;
    expect(a.zeilen.join('\n')).toContain(`--undo ${lauf}`);
    expect(JSON.parse(f.d.get('cachly:lesson:best:deploy:api-port')!).gilt_bis).toBe(neu.ts);
    const u = f.deps();
    expect(await konsolidiereKommando(['--undo', lauf], u.deps)).toBe(0);
    expect(u.zeilen.join('\n')).toContain('1 restored');
    for (const [k, v] of vorher) expect(JSON.parse(f.d.get(k)!)).toEqual(JSON.parse(v));
  });
  it('Aufruffehler: --undo ohne Kennung, --apply mit --undo, --help', async () => {
    for (const argv of [['--undo'], ['--apply', '--undo', 'x'], ['--help']]) {
      const k = fake([]).deps();
      expect(await konsolidiereKommando(argv, k.deps), argv.join(' ')).toBe(1);
      expect(k.zeilen[0]).toContain('Usage: consolidate');
      expect(k.geoeffnet()).toBe(0);
    }
  });
  it('--json gibt das Ergebnis maschinenlesbar aus', async () => {
    const k = fake([alt, neu]).deps();
    await konsolidiereKommando(['--json'], k.deps);
    const j = JSON.parse(k.zeilen.join('\n'));
    expect(j.modus).toBe('dry-run');
    expect(j.plan.schliessungen).toHaveLength(1);
  });
  it('--vectors zieht Vektor-Paare hinein; ohne Flag wird aehnlich() nicht gerufen', async () => {
    const a: Lektion = { topic: 'keycloak:hostname', outcome: 'success', what_worked: 'x', ts: '2026-02-01T10:00:00.000Z' };
    const b: Lektion = { topic: 'auth:kc-host-stillgelegt', outcome: 'success', what_worked: 'y', ts: '2026-05-01T10:00:00.000Z' };
    let aufrufe = 0;
    const aehnlich = async () => { aufrufe++; return [{ neu: b.topic, alt: a.topic, naehe: 0.82 }]; };
    const ohne = fake([a, b]).deps({ aehnlich });
    await konsolidiereKommando([], ohne.deps);
    expect(aufrufe).toBe(0);
    const mit = fake([a, b]).deps({ aehnlich });
    await konsolidiereKommando(['--vectors'], mit.deps);
    expect(aufrufe).toBe(1);
    expect(mit.zeilen.join('\n')).toContain('keycloak:hostname → valid until 2026-05-01, replaced by auth:kc-host-stillgelegt');
  });
  it('Fehler (Redis wirft) -> Exit 1 mit Meldung, kein Absturz', async () => {
    const k = fake([]).deps({ redis: async () => { throw new Error('no Brain instance'); } });
    expect(await konsolidiereKommando([], k.deps)).toBe(1);
    expect(k.zeilen[0]).toContain('consolidate failed: no Brain instance');
  });
  it('Handpruefung und Vorschlaege erscheinen in der Ausgabe', () => {
    const t = formatiere({
      aktiv: true, modus: 'dry-run',
      plan: { cluster: [['a', 'b']], schliessungen: [], handpruefung: [{ a: 'a', b: 'b', grund: 'a human decides' }], vorschlaege: [{ topic: 'b', quellen: ['a', 'b'], what_worked: 'Kurz.' }] },
      angewandt: { lauf: 'L', trocken: true, geschlossen: [], uebersprungen: [] },
    }).join('\n');
    expect(t).toContain('❓ a ↔ b: a human decides');
    expect(t).toContain('📝 b (from 2): Kurz.');
  });
  it('ist ein bekannter Befehl mit Hilfetext', () => {
    expect(BEKANNTE_BEFEHLE).toContain('consolidate');
    expect(befehlsHilfe(['consolidate', '--help'])).toContain('consolidate');
  });
});
