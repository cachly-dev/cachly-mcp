// Die Regel "ein anderer Schreiber ersetzt nie" gegen die gemeinsame Falldatei.
// Dieselbe Datei liest der Go-Test api/internal/handler/lesson_fremder_schreiber_test.go:
// TS und Go muessen jeden Fall gleich entscheiden. Wer hier eine Regel aendert,
// aendert die Falldatei und Go im selben Commit.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { updateArt } from '../bestaetigung.js';

interface Fall { name: string; alt: Record<string, unknown>; neu: Record<string, unknown>; art: string; neu_tatsachen: string[] }
const datei = fileURLToPath(new URL('./fixtures/fremder-schreiber-faelle.json', import.meta.url));
const { faelle } = JSON.parse(readFileSync(datei, 'utf8')) as { faelle: Fall[] };

describe('Falldatei fremder-schreiber-faelle.json (gemeinsam mit Go)', () => {
  it('hat Faelle fuer alle vier Arten und mindestens zwei mit Text-source', () => {
    expect(new Set(faelle.map((f) => f.art))).toEqual(new Set(['update', 'bestaetigung', 'nachtrag', 'ergebniswechsel-fremd']));
    expect(faelle.filter((f) => typeof f.neu.source === 'string').length).toBeGreaterThanOrEqual(2);
    expect(faelle.length).toBeGreaterThanOrEqual(30);
  });
  for (const f of faelle) {
    it(f.name, () => {
      const u = updateArt(f.alt, f.neu);
      expect(u.art).toBe(f.art);
      expect([...u.neu].sort()).toEqual(f.neu_tatsachen);
    });
  }
});
