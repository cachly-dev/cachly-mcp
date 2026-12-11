/**
 * `digest` und `share` zeigen die GEMESSENE Summe aus dem Brain, nicht mehr
 * "Abrufe mal 1.200 (est.)". Ist die Summe nicht lesbar, steht das da — es
 * wird nicht ersatzweise geschaetzt.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lieferZeileKurz } from '../geliefert.js';

const hier = dirname(fileURLToPath(import.meta.url));

describe('lieferZeileKurz', () => {
  it('zeigt die gemessene Summe mit Einheit', () => {
    expect(lieferZeileKurz(0)).toBe('0 tokens (measured)');
    expect(lieferZeileKurz(840)).toBe('840 tokens (measured)');
    expect(lieferZeileKurz(12_499)).toBe('12K tokens (measured)');
    expect(lieferZeileKurz(2_340_000)).toBe('2.3M tokens (measured)');
  });

  it('schaetzt nicht, wenn die Zahl fehlt', () => {
    expect(lieferZeileKurz(null)).toBe('not available');
  });

  it('macht aus Unsinn keine Zahl', () => {
    expect(lieferZeileKurz(-5)).toBe('0 tokens (measured)');
    expect(lieferZeileKurz(Number.NaN)).toBe('0 tokens (measured)');
  });
});

describe('index.ts: keine geratene Ersparnis mehr', () => {
  const quelle = readFileSync(join(hier, '..', 'index.ts'), 'utf8');
  it('rechnet nirgends mehr Abrufe mal 1200', () => {
    expect(quelle).not.toMatch(/recalls \* 1200/);
    expect(quelle).not.toMatch(/Tokens saved\s*:/);
  });
  it('digest und share lesen die gemessene Summe', () => {
    expect(quelle.match(/lieferZeileKurz\(await leseGelieferteToken\(instanceId\)\)/g)?.length).toBe(2);
  });
});
