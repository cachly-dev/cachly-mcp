/**
 * Dateipfade in der Einblendung (einblendung-pfad.ts, E2, 01.12.2026).
 *
 * Anlass (Feldtest 01.12., Brain n8n-test): Dieselbe deutsche Frage traf die
 * englische Lektion ohne Pfad (Naehe 0,57) und mit Pfad nicht mehr (unter 0,55).
 * Die Faelle unten sind die vier Formulierungen des Feldtests und jede Grenze der Messung
 * (bench/VORREGISTRIERUNG-einblendung-pfad.md).
 */
import { afterEach, describe, expect, it } from 'vitest';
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
});
