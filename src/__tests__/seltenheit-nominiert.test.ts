/**
 * ══ Die Seltenheit nominiert selbst (21.12.2026) ═══════════════════════════
 *
 * Brain: sortierer:seltenheit-nominiert-nicht-obwohl-hoechstes-gewicht.
 *
 * `bewerteTopf` gibt der Seltenheitsdeckung das hoechste Gewicht (1,3). Bis
 * heute durfte sie aber nur ueber Themen urteilen, die Wortsuche (Top 25)
 * und Bedeutung (Top SINN_TOPF) schon gebracht hatten. Diese Probe baut genau
 * den Fall nach, der dabei verloren ging: eine Lektion mit den seltensten
 * Fragewoertern, die in BEIDEN Listen fehlt.
 *
 *   vorher:  Topf = Wort ∪ Sinn          -> die Lektion fehlt, Platz: keiner
 *   nachher: Topf = Wort ∪ Sinn ∪ Selten -> nominiert, und bewerteTopf setzt
 *            sie auf Platz 1
 */
import { describe, expect, it } from 'vitest';
import type { Redis } from 'ioredis';

import { MockRedis } from './redis-mock.js';
import { Seltenheitsbestand, bildeTopf, seltenTopfGroesse } from '../seltenheitsbestand.js';
import { bewerteTopf, inhaltsWoerter, grobStamm, GEWICHTE } from '../rangfolge.js';
import { SELTEN_TOPF, SINN_TOPF } from '../rangfolge-stellschrauben.js';

const ZIEL = 'zoo:okapi-geburt';

async function bestand(): Promise<{ b: Seltenheitsbestand; rauschen: string[] }> {
  const redis = new MockRedis();
  const rauschen: string[] = [];
  // 120 Lektionen, die alle das Alltagswort der Frage tragen ("Wasserloch").
  for (let i = 0; i < 120; i++) {
    const topic = `zoo:futterplan-${String(i).padStart(3, '0')}`;
    rauschen.push(topic);
    await redis.set(`cachly:lesson:best:${topic}`, JSON.stringify({
      topic, what_worked: `Futterplan ${i}: Heu und Wasser am Wasserloch, Gehege ${i % 7} sauber.`,
    }));
  }
  await redis.set(`cachly:lesson:best:${ZIEL}`, JSON.stringify({
    topic: ZIEL, what_worked: 'Das Okapi-Kalb wog bei der Geburt 25 kg; Tierarzt Brandauer war dabei.',
  }));
  const b = new Seltenheitsbestand();
  await b.aktualisiere(redis as unknown as Redis);
  return { b, rauschen };
}

const FRAGE = 'Wie viel wog das Okapi Kalb bei der Geburt am Wasserloch?';

describe('Seltenheitsdeckung als Nominierer', () => {
  it('REGRESSION: die seltene Lektion fehlte im alten Topf und ist jetzt drin — und gewinnt', async () => {
    const { b, rauschen } = await bestand();
    // Die beiden alten Quellen, so wie sie im schlimmen Fall ausfallen:
    // Wortsuche und Bedeutung bringen nur Rauschen (25 + SINN_TOPF Themen).
    const wortThemen = rauschen.slice(0, 25);
    const sinnThemen = rauschen.slice(25, 25 + SINN_TOPF);

    const vorher = bildeTopf(wortThemen, sinnThemen);
    expect(vorher).not.toContain(ZIEL);

    const frageWoerter = inhaltsWoerter(FRAGE);
    const selten = b.nominiere(frageWoerter, SELTEN_TOPF);
    expect(selten[0]).toBe(ZIEL);

    const nachher = bildeTopf(wortThemen, sinnThemen, selten);
    expect(nachher).toContain(ZIEL);
    // Die bisherigen Mitglieder behalten Reihenfolge und Platz im Topf.
    expect(nachher.slice(0, vorher.length)).toEqual(vorher);
    expect(nachher.length).toBeLessThanOrEqual(vorher.length + SELTEN_TOPF);

    // Mit ihrem Gewicht 1,3 setzt die Deckung die Lektion auf Platz 1, auch
    // wenn kein Vektor etwas ueber sie weiss (Luecke = neutral, -2).
    const st = b.statistik!;
    const punkte = bewerteTopf(nachher.map((t) => {
      const w = b.wortmengeVon(t);
      return {
        naeheText: -2, naeheThema: -2, naeheRueckkopplung: -2,
        seltenheitsDeckung: st.deckung(frageWoerter, w),
        besterZeuge: st.besterZeuge(frageWoerter, w),
      };
    }), GEWICHTE);
    const sieger = nachher[punkte.indexOf(Math.max(...punkte))];
    expect(sieger).toBe(ZIEL);
  });

  it('ein Alltagswort allein oeffnet keine Kandidaten (Kosten bleiben klein)', async () => {
    const { b } = await bestand();
    expect(b.nominiere(inhaltsWoerter('Wasserloch'), SELTEN_TOPF)).toEqual([]);
  });

  it('ist bestimmt, haelt die Obergrenze und ist mit 0 aus', async () => {
    const { b } = await bestand();
    const fw = inhaltsWoerter('Gehege Okapi Brandauer');
    expect(b.nominiere(fw, 3)).toEqual(b.nominiere(fw, 3));
    expect(b.nominiere(fw, 3).length).toBeLessThanOrEqual(3);
    expect(b.nominiere(fw, 0)).toEqual([]);
  });

  it('wortmengeVon ist dieselbe Zerlegung, die der Sortierer frueher je Frage baute', async () => {
    const { b } = await bestand();
    const handgemacht = new Set([...inhaltsWoerter(b.textVon(ZIEL))].map(grobStamm));
    expect([...b.wortmengeVon(ZIEL)].sort()).toEqual([...handgemacht].sort());
    expect(b.wortmengeVon('gibt:es-nicht').size).toBe(0);
  });

  it('CACHLY_SELTEN_TOPF: 0 schaltet ab, Unsinn faellt auf die Stellschraube zurueck', () => {
    expect(seltenTopfGroesse({})).toBe(SELTEN_TOPF);
    expect(seltenTopfGroesse({ CACHLY_SELTEN_TOPF: '0' })).toBe(0);
    expect(seltenTopfGroesse({ CACHLY_SELTEN_TOPF: '25' })).toBe(25);
    expect(seltenTopfGroesse({ CACHLY_SELTEN_TOPF: 'viele' })).toBe(SELTEN_TOPF);
    expect(seltenTopfGroesse({ CACHLY_SELTEN_TOPF: '99' })).toBe(SELTEN_TOPF);
  });
});
