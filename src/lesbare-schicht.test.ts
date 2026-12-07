import { describe, it, expect } from 'vitest';
import { altersMarke, humanHash, leseKlartextSchicht, leseKlartextSchichtenBatch, loescheKlartextSchicht, schichtPasst } from './lesbare-schicht.js';

function fakeRedis(daten: Record<string, string>) {
  return {
    get: async (k: string) => daten[k] ?? null,
    del: async (...ks: string[]) => { for (const k of ks) delete daten[k]; return ks.length; },
  };
}
const KEY = 'cachly:lesson:best:preis:stand';
const lektion = (w: string) => JSON.stringify({ topic: 'preis:stand', what_worked: w });

describe('Klartext-Schicht: nur zeigen, wenn sie zum Text passt', () => {
  it('zeigt eine Schicht mit passendem Hash (API-Form ohne Namensraum)', async () => {
    const r = fakeRedis({ 'lesson:human:preis:stand': JSON.stringify({ title: 'Preise', summary: '15 und 29', hash: humanHash('15 EUR') }) });
    expect((await leseKlartextSchicht(r, KEY, lektion('15 EUR')))?.title).toBe('Preise');
  });
  it('blendet eine Schicht mit altem Hash aus', async () => {
    const r = fakeRedis({ 'lesson:human:preis:stand': JSON.stringify({ title: 'Preise', summary: '9 bzw. 19', hash: humanHash('9 EUR') }) });
    expect(await leseKlartextSchicht(r, KEY, lektion('15 EUR'))).toBeNull();
  });
  it('Rueckfall: findet die Form mit Namensraum, wenn die andere fehlt', async () => {
    const r = fakeRedis({ 'cachly:lesson:human:preis:stand': JSON.stringify({ title: 'Alt-Form', summary: '' }) });
    expect((await leseKlartextSchicht(r, KEY, lektion('x')))?.title).toBe('Alt-Form');
  });
  it('Schicht ohne Hash (Altbestand) bleibt sichtbar', () => {
    expect(schichtPasst({ title: 'x' }, lektion('irgendwas'))).toBe(true);
  });
  it('loescht beide Schluesselformen', async () => {
    const d = { 'lesson:human:t': '{}', 'cachly:lesson:human:t': '{}', 'cachly:lesson:best:t': '{}' };
    await loescheKlartextSchicht(fakeRedis(d), 't');
    expect(Object.keys(d)).toEqual(['cachly:lesson:best:t']);
  });
  it('leseKlartextSchichtenBatch laedt alle Schichten in EINEM mget-Aufruf', async () => {
    let mgetAufrufe = 0;
    const daten: Record<string, string> = {
      'lesson:human:a': JSON.stringify({ title: 'A', summary: 'sa', hash: humanHash('wa') }),
      'cachly:lesson:human:b': JSON.stringify({ title: 'B', summary: 'sb' }),
      'lesson:human:c': JSON.stringify({ title: 'Veraltet', summary: 'alt', hash: humanHash('alt') }),
    };
    const r = {
      get: async () => { throw new Error('darf nicht seriell get() rufen'); },
      mget: async (...ks: string[]) => { mgetAufrufe++; return ks.map((k) => daten[k] ?? null); },
    };
    const map = await leseKlartextSchichtenBatch(r, [
      { key: 'cachly:lesson:best:a', content: JSON.stringify({ what_worked: 'wa' }) },
      { key: 'cachly:lesson:best:b', content: JSON.stringify({ what_worked: 'wb' }) },
      { key: 'cachly:lesson:best:c', content: JSON.stringify({ what_worked: 'neu' }) },
    ]);
    expect(mgetAufrufe).toBe(1);
    expect(map.get('cachly:lesson:best:a')?.title).toBe('A');
    expect(map.get('cachly:lesson:best:b')?.title).toBe('B');
    expect(map.has('cachly:lesson:best:c')).toBe(false);
  });
});

describe('Altersangabe im Treffer', () => {
  const jetzt = Date.parse('2026-12-02T12:00:00Z');
  it('heute, gestern, Tage', () => {
    expect(altersMarke(JSON.stringify({ ts: '2026-12-02T08:00:00Z' }), jetzt)).toBe(' · today');
    expect(altersMarke(JSON.stringify({ ts: '2026-12-01T12:00:00Z' }), jetzt)).toBe(' · yesterday');
    expect(altersMarke(JSON.stringify({ ts: '2026-11-20T12:00:00Z' }), jetzt)).toBe(' · 12d ago');
  });
  it('nimmt timestamp bzw. updated, wenn ts fehlt', () => {
    expect(altersMarke(JSON.stringify({ timestamp: '2026-11-20T12:00:00Z' }), jetzt)).toBe(' · 12d ago');
    expect(altersMarke(JSON.stringify({ updated: '2026-11-20T12:00:00Z' }), jetzt)).toBe(' · 12d ago');
  });
  it('ohne lesbare Zeit: nichts, nie NaN', () => {
    expect(altersMarke(JSON.stringify({ ts: 'kaputt' }), jetzt)).toBe('');
    expect(altersMarke('kein json', jetzt)).toBe('');
    expect(altersMarke(undefined, jetzt)).toBe('');
  });
});
