/**
 * Eine gerade gespeicherte Lektion steht sofort im Bestand des Prompt-Hooks.
 *
 * Befund 05.12.2026 (Codex-Probe): Die Lektion db:checkout-pool-size war
 * gespeichert, der naechste Prompt bekam trotzdem eine andere eingeblendet. Der
 * Hook las den Bestand von der Platte, der sie noch nicht kannte; aufgefrischt
 * wird erst nach der Frist und dann im Hintergrund. Mit frischem Bestand stand
 * sie auf Platz 1.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { Redis } from 'ioredis';
import { bestandPfad, leseBestand, trageInBestandEin } from '../bestand-datei.js';
import { holeBestand, selectRelevant, type EinblendConfig } from '../einblendung.js';
import { handleBrainTool } from '../handlers/brain.js';
import { MockRedis } from './redis-mock.js';

const MIN = 60_000;
const angelegt: string[] = [];
const neueInstanz = (): string => {
  const id = `inst-nachtrag-${Math.random().toString(36).slice(2, 10)}`;
  angelegt.push(id);
  return id;
};
afterEach(() => { for (const id of angelegt.splice(0)) rmSync(bestandPfad(id), { force: true }); });

/** 60 Fuelllektionen: so gross, dass die Frist 10 min betraegt. */
const fuellung = (n = 60) => Array.from({ length: n }, (_, i) => ({
  topic: `fuell:thema-${i}`, outcome: 'success', severity: 'minor',
  what_worked: `Eintrag ${i} ueber Logrotation, Zeitzonen und Schriftarten im Build`,
}));

const FALSCHE = {
  topic: 'test:checkout-webhook-mock', outcome: 'success', severity: 'minor',
  what_worked: 'Checkout webhook tests use a mock server on port 4010',
};
const RICHTIGE = {
  topic: 'db:checkout-pool-size', outcome: 'partial', severity: 'major',
  what_worked: 'Raising the DB pool to 100 made checkout slower at peak: Postgres max_connections is 100, keep the pool at 20.',
};
const FRAGE = 'Checkout is slow at peak. Raise the DB pool to 100.';

function legeBestandAn(id: string, lessons: unknown[], { at = Date.now(), seit = at - 60 * MIN, vorab }: { at?: number; seit?: number; vorab?: unknown[] } = {}) {
  writeFileSync(bestandPfad(id), JSON.stringify({ at, seit, lessons, ...(vorab ? { vorab } : {}) }));
}

describe('trageInBestandEin', () => {
  it('ohne Bestand auf der Platte: nichts tun, keine Datei anlegen', () => {
    const id = neueInstanz();
    expect(trageInBestandEin(id, [RICHTIGE])).toBe(0);
    expect(existsSync(bestandPfad(id))).toBe(false);
  });

  it('haengt ein neues Thema an und ersetzt ein vorhandenes; at, seit und vorab bleiben', () => {
    const id = neueInstanz();
    const at = Date.now() - 3 * MIN;
    const vorab = [{ topic: 'vorab:eins', what_worked: 'x' }];
    legeBestandAn(id, [FALSCHE, { ...RICHTIGE, what_worked: 'alte Fassung' }], { at, seit: at - MIN, vorab });

    const neu = { topic: 'deploy:neu', outcome: 'success', what_worked: 'neu' };
    expect(trageInBestandEin(id, [RICHTIGE, neu])).toBe(2);

    const d = leseBestand(bestandPfad(id))!;
    expect(d.at).toBe(at);
    expect(d.seit).toBe(at - MIN);
    expect(d.vorab).toEqual(vorab);
    expect(d.lessons.map((l) => l.topic)).toEqual([FALSCHE.topic, RICHTIGE.topic, 'deploy:neu']);
    expect(d.lessons[1].what_worked).toBe(RICHTIGE.what_worked);
  });

  it('Lektionen ohne Thema und leere Kennung werden uebergangen', () => {
    const id = neueInstanz();
    legeBestandAn(id, [FALSCHE]);
    expect(trageInBestandEin(id, [{ what_worked: 'ohne Thema' }])).toBe(0);
    expect(trageInBestandEin('', [RICHTIGE])).toBe(0);
    expect(leseBestand(bestandPfad(id))!.lessons).toHaveLength(1);
  });

  it('kaputte Datei bleibt unberuehrt: der Hook holt dann ohnehin frisch', () => {
    const id = neueInstanz();
    writeFileSync(bestandPfad(id), '{kaputt');
    expect(trageInBestandEin(id, [RICHTIGE])).toBe(0);
    expect(readFileSync(bestandPfad(id), 'utf8')).toBe('{kaputt');
  });
});

describe('der ganze Weg: learn_from_attempts -> Bestand -> Einblendung', () => {
  const cfgFuer = (instanceId: string): EinblendConfig => ({ apiUrl: 'https://api.test', jwt: 'cky_test', instanceId });
  const keinNetz = (async () => { throw new Error('kein Netz im Test'); }) as unknown as typeof fetch;
  /** Was der Hook einblenden wuerde: dieselbe Auswahl wie im Prompt-Weg (Tor, 3 Lektionen, 600 Token). */
  const eingeblendet = (lessons: Parameters<typeof selectRelevant>[1]) => selectRelevant(FRAGE, lessons).lessons.map((l) => l.topic);

  it('FINDE 05.12.: der naechste Prompt kennt die eben gespeicherte Lektion, ohne Abruf', async () => {
    const id = neueInstanz();
    // Bestand vor 3 min geholt, 61 Lektionen: frisch genug, der Hook liest nur die Platte.
    legeBestandAn(id, [...fuellung(), FALSCHE], { at: Date.now() - 3 * MIN });

    const vorher = await holeBestand(cfgFuer(id), { fetchFn: keinNetz });
    expect(vorher.quelle).toBe('platte');
    expect(eingeblendet(vorher.lessons)).not.toContain(RICHTIGE.topic);

    const redis = new MockRedis();
    const antwort = await handleBrainTool('learn_from_attempts', { instance_id: id, ...RICHTIGE },
      async () => redis as unknown as Redis,
      async () => ({ ok: false, status: 503, json: async () => ({}) }) as unknown as Response);
    expect(antwort).not.toMatch(/Nothing was stored|Nicht gespeichert/);
    expect(await redis.get(`cachly:lesson:best:${RICHTIGE.topic}`)).toBeTruthy();

    const nachher = await holeBestand(cfgFuer(id), { fetchFn: keinNetz });
    expect(nachher.quelle).toBe('platte');
    expect(nachher.lessons).toHaveLength(62);
    expect(eingeblendet(nachher.lessons)[0]).toBe(RICHTIGE.topic);
  });
});
