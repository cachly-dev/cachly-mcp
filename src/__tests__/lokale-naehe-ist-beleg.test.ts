/**
 * Eine Lektion, die NUR ueber ihren Vektor gefunden wird, belegt die Antwort.
 *
 * Anlass (01.12.2026, Prod): Brain mit 25 Lektionen, deutsche Frage
 * "Rechnungsdatum in der Bestaetigungs-Mail anzeigen, worauf muss ich achten",
 * passende englische Lektion invoice:pdf-date-timezone-berlin MIT Vektor —
 * Antwort trotzdem "No matches found ... highest semantic similarity 0.00".
 *
 * Ursache: der Sinnpfad nahm die Lektion in die Liste (Wortbelege 0), aber
 * `semScore` setzt nur die Server-Suche ueber Notizen, und die laeuft im
 * Tarif Free nicht. Die Zurueckhaltung sah keinen belegten Treffer.
 *
 * Jetzt traegt die Lektion `lokalNaehe` (Kosinus aus dem Vektorbestand), mit
 * eigener Schwelle SINN_LOKAL_BELEG_SCHWELLE.
 *
 * GEGENPROBE (von Hand, 01.12.2026): ohne die Zuweisung
 * `lokalNaehe: lokaleNaehe.get(m.key)` in brain.ts ist Probe 1 rot.
 */

import { describe, it, expect, vi } from 'vitest';

const DIM = 16;
function einheit(i: number): number[] {
  const v = new Array<number>(DIM).fill(0);
  v[i] = 1;
  return v;
}

const { frage } = vi.hoisted(() => ({ frage: { richtung: 0, vektor: null as number[] | null } }));

vi.mock('../embeddings.js', async (original) => {
  const echt = await original<typeof import('../embeddings.js')>();
  return {
    ...echt,
    hasEmbedProvider: () => true,
    EMBED_PROVIDER: 'cachly',
    computeEmbedding: vi.fn(async (_t: string, opts?: { modell?: string }) => {
      if (opts?.modell) throw new Error('kein Zweitmodell in dieser Probe');
      if (frage.vektor) return frage.vektor;
      const v = new Array<number>(16).fill(0);
      v[frage.richtung] = 1;
      return v;
    }),
  };
});

import { handleBrainTool } from '../handlers/brain.js';
import { packe, VEKTOR_PRAEFIX, NAME_VEKTOR_PRAEFIX } from '../bedeutung.js';
import { SCHWEIGEN_MARKE } from '../abstention.js';
import type { Redis } from 'ioredis';
import { MockRedis } from './redis-mock.js';

const FRAGE = 'Rechnungsdatum in der Bestaetigungs-Mail anzeigen, worauf muss ich achten';
const ZIEL = 'invoice:pdf-date-timezone-berlin';

const LEKTIONEN: Array<{ topic: string; what_worked: string; richtung: number }> = [
  {
    topic: ZIEL,
    what_worked: 'Format PDF dates with the Europe/Berlin zone, otherwise midnight shifts the day.',
    richtung: 0,
  },
  { topic: 'deploy:caddy-reload', what_worked: 'Reload the proxy after editing the site block.', richtung: 1 },
  { topic: 'db:index-fehlt', what_worked: 'Add the missing index before the migration runs.', richtung: 2 },
];

async function fragen(richtung: number): Promise<string> {
  frage.richtung = richtung;
  const redis = new MockRedis();
  for (const l of LEKTIONEN) {
    await redis.set(`cachly:lesson:best:${l.topic}`, JSON.stringify({
      topic: l.topic, outcome: 'success', what_worked: l.what_worked, ts: '2026-11-01T00:00:00Z',
    }));
    await redis.set(`${VEKTOR_PRAEFIX}${l.topic}`, packe(einheit(l.richtung)));
    await redis.set(`${NAME_VEKTOR_PRAEFIX}${l.topic}`, packe(einheit(l.richtung)));
  }
  const getConn = async () => redis as unknown as Redis;
  const noopApiFetch = async <T>(): Promise<T> =>
    ({ ok: false, status: 503, json: async () => ({}) }) as unknown as T;
  return String(await handleBrainTool('smart_recall', { instance_id: `ln-${richtung}`, query: FRAGE }, getConn, noopApiFetch));
}

describe('smart_recall: lokale Naehe zaehlt als Beleg', () => {
  it('Probe 1: Lektion nur ueber den Vektor erreichbar, Frage nah dran -> Treffer, kein Schweigen', async () => {
    const text = await fragen(0);
    expect(text).not.toContain(SCHWEIGEN_MARKE);
    expect(text).toContain(ZIEL);
  });

  it('Gegenprobe: Frage-Vektor weit weg -> die Zurueckhaltung schweigt weiter, mit lokaler Zahl', async () => {
    const text = await fragen(9);
    expect(text).toContain(SCHWEIGEN_MARKE);
    expect(text).not.toContain(ZIEL);
    expect(text).toContain('local vector similarity 0.00');
    expect(text).not.toContain('Closest by meaning');
  });

  // Der echte Fall vom 01.12.2026: deutsche Frage, englische Lektion, Naehe
  // 0,572 -- unter dem Beleg (0,60), ueber dem Hinweis (0,50). Vorher stand da
  // nur "No matches found". Jetzt: Schweigen bleibt, aber die Lektion steht
  // darunter als unbestaetigter Hinweis.
  it('Zwischenstufe: Naehe 0,57 -> kein Beleg, aber unbestaetigter Hinweis mit der Lektion', async () => {
    const v = new Array<number>(DIM).fill(0);
    v[0] = 0.572;
    v[15] = Math.sqrt(1 - 0.572 * 0.572);
    frage.vektor = v;
    try {
      const text = await fragen(0);
      expect(text).toContain(SCHWEIGEN_MARKE);
      expect(text).toContain('Closest by meaning — unconfirmed');
      expect(text).toContain(ZIEL);
      expect(text).toContain('meaning similarity 0.57');
      // Nur die nahe Lektion, nicht die beiden fremden (Naehe 0).
      expect(text).not.toContain('deploy:caddy-reload');
    } finally {
      frage.vektor = null;
    }
  });
});
