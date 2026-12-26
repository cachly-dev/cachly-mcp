/**
 * Dateipfade in der Einblendung (einblendung-pfad.ts, E2, 01.12.2026).
 *
 * Anlass (Feldtest 01.12., Brain n8n-test): Dieselbe deutsche Frage traf die
 * englische Lektion ohne Pfad (Naehe 0,57) und mit Pfad nicht mehr (unter 0,55).
 * Die Faelle unten sind die vier Formulierungen des Feldtests und jede Grenze der Messung
 * (bench/VORREGISTRIERUNG-einblendung-pfad.md).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { rmSync } from 'node:fs';
import { packe } from '../bedeutung.js';
import { ohnePfade, pfadeAusFrage, pfadGuete, pfadTreffer } from '../einblendung-pfad.js';
import {
  bestandPfad,
  promptEinblendung,
  sicherungsPfad,
  vektorPfad,
  type EinblendLektion,
} from '../einblendung.js';

function mitNaehe(c: number, achse = 1): number[] {
  const v = new Array(8).fill(0);
  v[0] = c;
  v[achse] = Math.sqrt(1 - c * c);
  return v;
}

describe('pfadeAusFrage und ohnePfade', () => {
  it('findet Pfade, Dateinamen, Code-Spans und laesst "und/oder" in Ruhe', () => {
    expect(pfadeAusFrage('Fehler in src/mail/confirmation.ts, oder?')).toEqual(['src/mail/confirmation.ts']);
    expect(pfadeAusFrage('schau in package.json und .gitattributes')).toEqual(['package.json', '.gitattributes']);
    expect(pfadeAusFrage('app/(marketing)/blog/page.tsx')).toEqual(['app/(marketing)/blog/page.tsx']);
    expect(pfadeAusFrage('Entweder und/oder, z.B. 3.5 Mal')).toEqual([]);
  });

  it('entfernt Pfad, Span und Link samt Resten wie "()" und "In :"', () => {
    expect(ohnePfade('Worauf achten (src/mail/confirmation.ts)?')).toBe('Worauf achten?');
    expect(ohnePfade('In src/mail/confirmation.ts: Worauf achten')).toBe('In: Worauf achten');
    expect(ohnePfade('siehe https://example.org/a/b.ts und `foo()` bitte')).toBe('siehe und bitte');
  });

  it('Windows-Pfade: ganzer Pfad nur mit `windows`, sonst wie bisher der Dateiname', () => {
    const t = 'In C:\\work\\api\\docs\\README.md:17: warum?';
    expect(pfadeAusFrage(t)).toEqual(['README.md']);
    expect(pfadeAusFrage(t, { windows: true })).toEqual(['/work/api/docs/README.md']);
    expect(pfadeAusFrage('src\\a\\b.ts:3:4에서', { windows: true })).toEqual(['src/a/b.ts']);
    expect(pfadeAusFrage('regex \\d+\\w+ und E:\\', { windows: true })).toEqual([]);
    expect(ohnePfade(t)).toBe('In: warum?');
    expect(ohnePfade('C:\\a\\b.md:17について。何ですか？')).toBe('について。何ですか？');
  });

  it('ein eingefuegtes `git status` mit 5.000 Dateien und lange Luecken halten den Prompt nicht auf', () => {
    // Vorher: 5,5 s fuer den Abgleich mit 1.000 Lektionen und 42 s fuer 200.000 Leerzeichen vor einem Pfad.
    const status = Array.from({ length: 5000 }, (_, i) => `\tmodified:   packages/app${i % 50}/src/file${i}.ts`).join('\n');
    const lektionen = Array.from({ length: 1000 }, (_, i) => ({
      topic: `fix:t${i}`, what_worked: `modified ${i}`, outcome: 'success', severity: 'minor', file_paths: [`src/file${i}.ts`, `web/app/p${i}/page.tsx`],
    }));
    const t0 = performance.now();
    const pfade = pfadeAusFrage(status);
    expect(pfade).toHaveLength(5000);
    expect(pfadTreffer(pfade, status, lektionen)).toHaveLength(1000);
    expect(ohnePfade(status).replace(/modified|\s/g, '')).toBe(':'.repeat(5000));
    for (const t of [`${' '.repeat(200_000)}a.ts`, `( ${'() '.repeat(50_000)}a.ts`]) ohnePfade(t);
    expect(performance.now() - t0).toBeLessThan(2000);
  });

  it('GEGENPROBE: eine Frage ohne Pfad bleibt Zeichen fuer Zeichen gleich', () => {
    const t = '  Wie  ist das  Wetter?  ';
    expect(ohnePfade(t)).toBe(t);
  });
});

describe('pfadGuete', () => {
  it('zaehlt gleiche Pfadteile vom Ende her', () => {
    expect(pfadGuete(['src/mail/confirmation.ts'], ['lib/mail/confirmation.ts'])).toBe(2);
    expect(pfadGuete(['confirmation.ts'], ['lib/mail/confirmation.ts'])).toBe(1);
    expect(pfadGuete(['mail/other.ts'], ['lib/mail/confirmation.ts'])).toBe(0);
    expect(pfadGuete(['a.ts'], undefined)).toBe(0);
  });
});

describe('pfadTreffer', () => {
  const l = (topic: string, text: string, file_paths?: string[]): EinblendLektion => ({ topic, what_worked: text, file_paths });
  it('Pfad allein genuegt nicht: ohne ein gemeinsames Frage-Wort bleibt die Lektion draussen', () => {
    const ls = [l('a:mail', 'Render the invoice date in Berlin time.', ['lib/mail/confirmation.ts'])];
    expect(pfadTreffer(['src/mail/confirmation.ts'], 'Wetter heute?', ls)).toEqual([]);
    expect(pfadTreffer(['src/mail/confirmation.ts'], 'invoice?', ls).map((t) => t.lektion.topic)).toEqual(['a:mail']);
  });
});

const ID = '00000000-0000-4000-8000-0000000e2e20';
const CFG = { apiUrl: 'https://api.test', jwt: 'cky_test', instanceId: ID };
const ZIEL: EinblendLektion = {
  topic: 'invoice:date-timezone-berlin',
  what_worked: 'Render the invoice date in Europe/Berlin, not UTC: the customer message showed the previous day after 23:00.',
  file_paths: ['lib/mail/confirmation.ts'],
};
const ABLENKER: EinblendLektion[] = [
  { topic: 'deploy:caddy-reload', what_worked: 'Reload Caddy after changing the Caddyfile, do not restart the container.' },
  { topic: 'db:index-auf-trip-id', what_worked: 'Ein Index auf trip_id behebt den 500er beim Anlegen.' },
];
const FRAGE = 'Ich baue das invoice Datum in die Bestellbestaetigung ein';

/** Der Fragevektor: ohne Pfad im Text 0,57 zur Lektion (ueber der Schwelle 0,55), mit Pfad 0,40.
 *  `gesehen` sammelt die Texte, die an den Fragevektor gehen (E2c: unveraendert, mit Pfad). */
function netz(naeheOhnePfad: number, naeheMitPfad: number, gesehen: string[] = []): typeof fetch {
  return (async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith('/export')) {
      return new Response(JSON.stringify({
        lessons: [ZIEL, ...ABLENKER].map((x) => JSON.stringify(x)),
        vectors: {
          [ZIEL.topic!]: { v: packe(mitNaehe(1)) },
          [ABLENKER[0].topic!]: { v: packe(mitNaehe(0.1, 2)) },
          [ABLENKER[1].topic!]: { v: packe(mitNaehe(0.1, 3)) },
        },
      }), { status: 200 });
    }
    if (u.endsWith('/api/v1/embed')) {
      const text = String((JSON.parse(String(init?.body)) as { text: string }).text);
      gesehen.push(text);
      const hatPfad = /\.ts|\//.test(text);
      return new Response(JSON.stringify({ embedding: mitNaehe(hatPfad ? naeheMitPfad : naeheOhnePfad) }), { status: 200 });
    }
    return new Response('{}', { status: 503 });
  }) as typeof fetch;
}

async function frage(prompt: string, fetchFn: typeof fetch) {
  const e = await promptEinblendung(prompt, CFG, { fetchFn, protokoll: false, lernen: false });
  return e.auswahl.lessons.map((x) => x.topic);
}

describe('promptEinblendung mit Dateipfad im Prompt', () => {
  afterEach(() => {
    for (const p of [bestandPfad(ID), sicherungsPfad(ID), vektorPfad(ID)]) rmSync(p, { force: true });
  });

  const FELDTEST = [
    `${FRAGE} (src/mail/confirmation.ts). Worauf muss ich achten?`,
    `In src/mail/confirmation.ts: ${FRAGE}. Worauf muss ich achten?`,
    `${FRAGE} in \`confirmation.ts\`. Worauf muss ich achten?`,
    // Link-Fall bewusst nicht mehr dabei: Links werden seit E2c nicht mehr aus dem Text entfernt.
  ];
  for (const prompt of FELDTEST) {
    it(`Feldtest ${FELDTEST.indexOf(prompt) + 1}: blendet die Lektion ein`, async () => {
      expect(await frage(prompt, netz(0.57, 0.40))).toContain(ZIEL.topic);
    });
  }

  it('E2c: der Fragevektor bekommt den unveraenderten Prompt MIT Pfad (keine Bereinigung)', async () => {
    const gesehen: string[] = [];
    const prompt = `${FRAGE} (src/mail/confirmation.ts). Worauf muss ich achten?`;
    await frage(prompt, netz(0.57, 0.40, gesehen));
    expect(gesehen).toContain(prompt);
    expect(gesehen.some((t) => t.includes('src/mail/confirmation.ts'))).toBe(true);
  });

  it('E2c: ohne Pfad und ohne Feld bleibt der Vektorweg wie roh (Nahe 0,57 trifft)', async () => {
    expect(await frage(`${FRAGE}. Worauf muss ich achten?`, netz(0.57, 0.40))).toContain(ZIEL.topic);
  });

  it('eine unpassende Frage zur selben Datei bleibt draussen', async () => {
    expect(await frage('Wie wird das Wetter morgen? (lib/mail/confirmation.ts)', netz(0.2, 0.2))).not.toContain(ZIEL.topic);
  });

  it('Pfad plus ein gemeinsames Wort nominiert; derselbe Satz mit fremdem Pfad nicht', async () => {
    const n = netz(0.2, 0.2);
    expect(await frage('Invoice? (src/mail/confirmation.ts)', n)).toContain(ZIEL.topic);
    expect(await frage('Invoice? (src/other/thing.ts)', n)).not.toContain(ZIEL.topic);
  });

  it('E2c Live-Frage: der Wortweg sieht die Woerter invoice/pdf aus dem Pfad', async () => {
    const lektion: EinblendLektion = {
      topic: 'invoice:pdf-date-timezone-berlin',
      what_worked: 'Der invoice pdf Renderer zeigt abends das falsche Datum: Zeitzone Europe/Berlin statt UTC setzen.',
    };
    const netzOhneVektor = (async (url: string | URL) => {
      if (String(url).endsWith('/export')) return new Response(JSON.stringify({ lessons: [JSON.stringify(lektion)] }), { status: 200 });
      return new Response('{}', { status: 503 });
    }) as typeof fetch;
    const live = 'in C:/work/n8n/src/invoice/pdf-render.ts:142 steht abends das falsche datum auf der rechnung, einen tag zu frueh';
    expect(await frage(live, netzOhneVektor)).toContain(lektion.topic);
  });

  describe('ein Pfad stoert die Frage nicht (26.12.2026)', () => {
    afterEach(() => vi.unstubAllEnvs());
    // Kein gemeinsames Wort mit der englischen Lektion, der Ordner haengt am Rueckstrich.
    const JA = 'D:\\shop\\lib\\mail\\confirmation.ts:12について。日付が一日早く表示されるのはなぜですか？';

    it('Naehe ab 0,5 genuegt fuer den passenden Pfad, gemessen auch an der Frage ohne Pfad', async () => {
      const gesehen: string[] = [];
      expect(await frage(JA, netz(0.52, 0.40, gesehen))).toContain(ZIEL.topic);
      expect(gesehen).toEqual([JA, 'について。日付が一日早く表示されるのはなぜですか？']);
    });

    it('darunter bleibt die Lektion draussen, ebenso mit fremdem Pfad', async () => {
      expect(await frage(JA, netz(0.45, 0.40))).not.toContain(ZIEL.topic);
      expect(await frage(JA.replace('confirmation', 'other'), netz(0.52, 0.40))).not.toContain(ZIEL.topic);
    });

    it('ohne Pfad im Prompt bleibt es bei einem Fragevektor', async () => {
      const gesehen: string[] = [];
      await frage(FRAGE, netz(0.57, 0.40, gesehen));
      expect(gesehen).toEqual([FRAGE]);
    });

    it('CACHLY_EINBLENDUNG_PFAD=0: wie vorher, ein Fragevektor und kein Treffer ohne gemeinsames Wort', async () => {
      vi.stubEnv('CACHLY_EINBLENDUNG_PFAD', '0');
      const gesehen: string[] = [];
      expect(await frage(JA, netz(0.52, 0.40, gesehen))).not.toContain(ZIEL.topic);
      expect(gesehen).toEqual([JA]);
    });

    describe('die Frage nennt eine Datei und meint etwas anderes', () => {
      const mail = (n: number): EinblendLektion => ({ topic: `mail:${n}`, what_worked: `invoice mail template ${n}`, file_paths: ['lib/mail/confirmation.ts'] });
      const antwort: EinblendLektion = { topic: 'db:pool-voll', what_worked: 'Der Pool war voll, weil Verbindungen offen blieben.', file_paths: ['lib/db/pool.ts'] };
      const worte: EinblendLektion = { topic: 'deploy:worte', what_worked: 'Warum bricht invoice confirmation nachts ab: Zeitplan geprueft.' };
      const PROMPT = 'In lib/mail/confirmation.ts: warum bricht die invoice nachts ab?';
      const holen = (naehen: Record<string, number>) => (async (url: string | URL) => {
        const alle = [mail(1), mail(2), mail(3), antwort, worte];
        if (String(url).endsWith('/export')) {
          return new Response(JSON.stringify({
            lessons: alle.map((x) => JSON.stringify(x)),
            vectors: Object.fromEntries(alle.map((l, i) => [l.topic, { v: packe(mitNaehe(naehen[l.topic!] ?? 0.1, 1 + i)) }])),
          }), { status: 200 });
        }
        if (String(url).endsWith('/api/v1/embed')) return new Response(JSON.stringify({ embedding: mitNaehe(1) }), { status: 200 });
        return new Response('{}', { status: 503 });
      }) as typeof fetch;

      it('die naehere Lektion steht vorn, die Datei behaelt ihre zwei Plaetze', async () => {
        const naehen = { 'mail:1': 0.5, 'mail:2': 0.45, 'mail:3': 0.4, 'db:pool-voll': 0.7 };
        expect(await frage(PROMPT, holen(naehen))).toEqual(['db:pool-voll', 'mail:1', 'mail:2']);
        vi.stubEnv('CACHLY_EINBLENDUNG_PFAD', 'aus');
        expect(await frage(PROMPT, holen(naehen))).not.toContain('db:pool-voll');
      });

      it('liegt eine Lektion der Datei naeher, bleibt alles wie vorher', async () => {
        const naehen = { 'mail:1': 0.75, 'mail:2': 0.45, 'db:pool-voll': 0.7 };
        const neu = await frage(PROMPT, holen(naehen));
        expect(neu.slice(0, 2)).toEqual(['mail:1', 'mail:2']);
        vi.stubEnv('CACHLY_EINBLENDUNG_PFAD', '0');
        expect(await frage(PROMPT, holen(naehen))).toEqual(neu);
      });
    });
  });
});
