/**
 * Der Bedeutungsweg der Einblendung (einblendung-sinn.ts, 01.12.2026).
 *
 * Anlass: Eine deutsche Frage fand die passende englische Lektion nicht, weil
 * der Hook nur ueber gemeinsame Woerter suchte (Brain
 * `einblendung:hook-findet-nicht-ueber-sprachgrenzen`). Die Faelle hier sind
 * genau dieser Fall, plus jede Grenze, die die Messung festgelegt hat.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { rmSync } from 'node:fs';
import { packe } from '../bedeutung.js';
import { sinnTreffer, type ExportVektor } from '../einblendung-sinn.js';
import {
  bestandPfad,
  leseVektoren,
  promptEinblendung,
  sicherungsPfad,
  vektorPfad,
  type EinblendLektion,
} from '../einblendung.js';

/** Ein Vektor mit gewuenschtem Kosinus zur Achse e0 (8 Dimensionen). */
function mitNaehe(c: number, achse = 1): number[] {
  const v = new Array(8).fill(0);
  v[0] = c;
  v[achse] = Math.sqrt(1 - c * c);
  return v;
}
const FRAGE = mitNaehe(1);

function lektion(topic: string, extra: Partial<EinblendLektion> = {}): EinblendLektion {
  return { topic, what_worked: `worked ${topic}`, outcome: 'success', ...extra };
}

describe('sinnTreffer — wer nach Bedeutung nahe genug ist', () => {
  it('nimmt eine nahe Lektion, laesst eine ferne liegen, beste zuerst', () => {
    const ls = [lektion('a:fern'), lektion('b:nah'), lektion('c:naeher')];
    const vek: Record<string, ExportVektor> = {
      'a:fern': { v: packe(mitNaehe(0.2)) },
      'b:nah': { v: packe(mitNaehe(0.7)) },
      'c:naeher': { v: packe(mitNaehe(0.9)) },
    };
    expect(sinnTreffer([FRAGE], ls, vek).map((t) => t.lektion.topic)).toEqual(['c:naeher', 'b:nah']);
  });

  it('Schwelle 0,55: knapp darunter kommt nichts', () => {
    const ls = [lektion('a:knapp')];
    expect(sinnTreffer([FRAGE], ls, { 'a:knapp': { v: packe(mitNaehe(0.53)) } })).toEqual([]);
  });

  it('der groessere Wert aus Volltext- und Namensvektor zaehlt', () => {
    const ls = [lektion('a:name-traegt')];
    const vek = { 'a:name-traegt': { v: packe(mitNaehe(0.2)), n: packe(mitNaehe(0.8)) } };
    const [t] = sinnTreffer([FRAGE], ls, vek);
    expect(t.naehe).toBeGreaterThan(0.75);
  });

  it('hoechstens 2 Plaetze', () => {
    const ls = ['a', 'b', 'c', 'd'].map((x) => lektion(`${x}:t`));
    const vek = Object.fromEntries(ls.map((l, i) => [l.topic!, { v: packe(mitNaehe(0.9 - i * 0.01)) }]));
    expect(sinnTreffer([FRAGE], ls, vek)).toHaveLength(2);
  });

  it('Abstand zum 10. Platz: liegt die Frage allen gleich nahe, kommt nichts', () => {
    // Zwoelf Lektionen, alle bei 0,60: ueber der Schwelle, aber ohne Abstand zum Hintergrund.
    const ls = Array.from({ length: 12 }, (_, i) => lektion(`t:${i}`));
    const vek = Object.fromEntries(ls.map((l, i) => [l.topic!, { v: packe(mitNaehe(0.6, 1 + (i % 7))) }]));
    expect(sinnTreffer([FRAGE], ls, vek)).toEqual([]);
    // Gegenprobe: eine hebt sich ab — die kommt.
    vek['t:0'] = { v: packe(mitNaehe(0.8)) };
    expect(sinnTreffer([FRAGE], ls, vek).map((t) => t.lektion.topic)).toEqual(['t:0']);
  });

  it('dieselben Filter wie der Wortweg: nichts Markiertes, nichts Privates, nichts aus einer Gruppe', () => {
    const ls = [
      lektion('a:markiert', { tags: ['tuersteher:verdacht'] }),
      lektion('b:privat', { visibility: 'private' }),
      lektion('c:gruppe', { group: 'backend' }),
      lektion('d:team'),
    ];
    const vek = Object.fromEntries(ls.map((l) => [l.topic!, { v: packe(mitNaehe(0.9)) }]));
    expect(sinnTreffer([FRAGE], ls, vek).map((t) => t.lektion.topic)).toEqual(['d:team']);
  });

  it('ohne Vektor, mit kaputtem Vektor oder falscher Laenge: die Lektion nimmt nicht teil', () => {
    const ls = [lektion('a:ohne'), lektion('b:kaputt'), lektion('c:laenge')];
    const vek = { 'b:kaputt': { v: '###' }, 'c:laenge': { v: packe([1, 0, 0]) } };
    expect(sinnTreffer([FRAGE], ls, vek)).toEqual([]);
  });
});

// ── Der ganze Weg je Prompt ──────────────────────────────────────────────────

const ID = '00000000-0000-4000-8000-00000000517e';
const CFG = { apiUrl: 'https://api.test', jwt: 'cky_test', instanceId: ID };

// Die englische Lektion aus dem Anlass: kein Wort gemeinsam mit der deutschen Frage.
const ZIEL = lektion('invoice:pdf-date-timezone-berlin', {
  what_worked: 'Render the invoice PDF date in Europe/Berlin, not UTC: INV-77 showed the previous day after 23:00.',
});
const ABLENKER = [
  lektion('deploy:caddy-reload', { what_worked: 'Reload Caddy after changing the Caddyfile, do not restart the container.' }),
  lektion('db:index-auf-trip-id', { what_worked: 'Ein Index auf trip_id behebt den 500er beim Anlegen.' }),
];
const DEUTSCHE_FRAGE = 'auf der rechnung steht abends das falsche datum, einen tag zu frueh';

function netz({ embed }: { embed: 'ok' | 'aus' }): { fetchFn: typeof fetch; kopf: () => string | null } {
  let vektorKopf: string | null = null;
  const fetchFn = (async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith('/export')) {
      vektorKopf = new Headers(init?.headers).get('X-Cachly-Vektoren');
      return new Response(JSON.stringify({
        lessons: [ZIEL, ...ABLENKER].map((l) => JSON.stringify(l)),
        vectors: {
          [ZIEL.topic!]: { v: packe(mitNaehe(0.72)) },
          [ABLENKER[0].topic!]: { v: packe(mitNaehe(0.2, 2)) },
          [ABLENKER[1].topic!]: { v: packe(mitNaehe(0.1, 3)) },
        },
      }), { status: 200 });
    }
    if (u.endsWith('/api/v1/embed')) {
      if (embed === 'aus') return new Response('{}', { status: 503 });
      return new Response(JSON.stringify({ embedding: FRAGE }), { status: 200 });
    }
    return new Response('{}', { status: 503 }); // /rerank: Leser aus
  }) as typeof fetch;
  return { fetchFn, kopf: () => vektorKopf };
}

describe('promptEinblendung mit Bedeutungsweg', () => {
  const sinnVorher = process.env.CACHLY_EINBLENDUNG_SINN;
  afterEach(() => {
    for (const p of [bestandPfad(ID), sicherungsPfad(ID), vektorPfad(ID)]) rmSync(p, { force: true });
    if (sinnVorher === undefined) delete process.env.CACHLY_EINBLENDUNG_SINN;
    else process.env.CACHLY_EINBLENDUNG_SINN = sinnVorher;
  });

  it('deutsche Frage findet die englische Lektion — ueber die Bedeutung, auf Platz 1', async () => {
    const n = netz({ embed: 'ok' });
    const e = await promptEinblendung(DEUTSCHE_FRAGE, CFG, { fetchFn: n.fetchFn, protokoll: false, lernen: false });
    expect(n.kopf()).toBe('1');
    expect(leseVektoren(ID)).not.toBeNull();
    expect(e.auswahl.lessons[0]?.topic).toBe(ZIEL.topic);
    expect(e.kontext).toContain('INV-77');
  });

  it('GEGENPROBE: ohne Fragevektor (Server antwortet nicht) bleibt es beim Wortweg — die Lektion fehlt', async () => {
    const n = netz({ embed: 'aus' });
    const e = await promptEinblendung(DEUTSCHE_FRAGE, CFG, { fetchFn: n.fetchFn, protokoll: false, lernen: false });
    expect(e.auswahl.lessons.map((l) => l.topic)).not.toContain(ZIEL.topic);
  });

  it('GEGENPROBE: abgeschaltet mit CACHLY_EINBLENDUNG_SINN=0 — kein Bedeutungsweg', async () => {
    process.env.CACHLY_EINBLENDUNG_SINN = '0';
    const n = netz({ embed: 'ok' });
    const e = await promptEinblendung(DEUTSCHE_FRAGE, CFG, { fetchFn: n.fetchFn, protokoll: false, lernen: false });
    expect(e.auswahl.lessons.map((l) => l.topic)).not.toContain(ZIEL.topic);
  });

  it('vor einem Edit (leser: false) kein Bedeutungsweg: dort zaehlt jede Sekunde', async () => {
    const n = netz({ embed: 'ok' });
    const e = await promptEinblendung(DEUTSCHE_FRAGE, CFG, {
      fetchFn: n.fetchFn, protokoll: false, lernen: false, leser: false, ereignis: 'PreToolUse',
    });
    expect(e.auswahl.lessons.map((l) => l.topic)).not.toContain(ZIEL.topic);
  });
});
