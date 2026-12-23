/**
 * Personendaten-Filter: gueltige Nummern werden geschwaerzt, Gegenproben bleiben stehen.
 *
 * Die Faelle stehen in api/internal/personendaten/testdata/faelle.json und gelten
 * fuer Go UND TypeScript — eine Liste, zwei Umsetzungen, beide gepruefte.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  schwaerzePersonendaten,
  schwaerzePersonendatenFelder,
  STANDARD,
  STRENG,
  type PersonendatenArt,
} from '../personendaten-filter.js';

const DATEI = resolve(__dirname, '..', '..', '..', '..', 'api', 'internal', 'personendaten', 'testdata', 'faelle.json');
const F = JSON.parse(readFileSync(DATEI, 'utf8')) as {
  faelle: Array<{ name: string; arten: string; text: string; erwartet: string; gefunden: PersonendatenArt[] }>;
};
const wahl = (a: string) => (a === 'streng' ? STRENG : STANDARD);

describe('schwaerzePersonendaten — gemeinsame Faelle', () => {
  it('genug Faelle', () => expect(F.faelle.length).toBeGreaterThanOrEqual(60));
  it.each(F.faelle.map((c) => [c.name, c] as const))('%s', (_n, c) => {
    const r = schwaerzePersonendaten(c.text, wahl(c.arten));
    expect(r.text).toBe(c.erwartet);
    expect(r.arten).toEqual(c.gefunden);
    // Idempotent: zweimal schwaerzen == einmal.
    expect(schwaerzePersonendaten(r.text, wahl(c.arten)).text).toBe(r.text);
  });
});

describe('schwaerzePersonendatenFelder', () => {
  it('schwaerzt Text- und Listenfelder, laesst den Rest stehen', () => {
    const r = schwaerzePersonendatenFelder(
      { what_worked: 'IBAN AT611904300234573201', commands: ['ls', 'x AT611904300234573201'], severity: 'major', n: 3 },
      STANDARD,
    );
    expect(r.felder.what_worked).toBe('IBAN [GESCHWAERZT]');
    expect(r.felder.commands).toEqual(['ls', 'x [GESCHWAERZT]']);
    expect(r.felder.severity).toBe('major');
    expect(r.felder.n).toBe(3);
    expect(r.arten).toEqual(['iban']);
  });
});

describe('Audit 12/2026: feindlicher Text haelt den Prozess nicht an', () => {
  it.each([['Zeichen ohne @', 'a'], ['Punkte', '.'], ['Domain ohne Endung', 'a@1.']])('%s: 200 KB in unter einer Sekunde', (_name, einheit) => {
    const text = einheit.repeat(Math.ceil(200_000 / einheit.length));
    const start = performance.now();
    expect(schwaerzePersonendaten(text, STRENG).text).toBe(text);
    expect(performance.now() - start).toBeLessThan(1_000);
  });

  it('Adressen werden weiter ganz geschwaerzt, auch direkt nach einem Treffer', () => {
    const lang = 'a'.repeat(100);
    expect(schwaerzePersonendaten(`x ${lang}@firma.de y`, STRENG).text).toBe('x [GESCHWAERZT] y');
    expect(schwaerzePersonendaten('a.b@firma.de_c.d@firma.de', STRENG).text).not.toContain('c.d@');
  });
});
