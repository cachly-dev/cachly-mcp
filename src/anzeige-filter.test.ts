import { describe, expect, it } from 'vitest';
import { waehleAnzeigeTreffer } from './anzeige-filter.js';

type Item = { id: string; belegt: boolean };

describe('waehleAnzeigeTreffer — kein no-evidence-Rauschen ab Platz 4', () => {
  const liste: Item[] = [
    { id: 'r1-belegt', belegt: true },
    { id: 'r2-sem-nah', belegt: false }, // bleibt im Top-3-Schutz!
    { id: 'r3-belegt', belegt: true },
    { id: 'r4-kanzlei-noise', belegt: false },
    { id: 'r5-tco-noise', belegt: false },
    { id: 'r6-belegt', belegt: true },
    { id: 'r7-kan-noise', belegt: false },
    { id: 'r8-belegt', belegt: true },
  ];

  it('haelt Plaetze 1-3 exakt unveraendert und fuellt ab Platz 4 nur mit belegten Treffern', () => {
    const out = waehleAnzeigeTreffer(liste, 6, {
      kompakt: false,
      belegteGesamt: 4,
      istBelegt: (x) => x.belegt,
    });
    expect(out.sichtbar.map((x) => x.id)).toEqual([
      'r1-belegt',
      'r2-sem-nah',
      'r3-belegt',
      'r6-belegt',
      'r8-belegt',
    ]);
    expect(out.uebersprungenOhneBeleg).toBe(3);
  });

  it('im Kompakt-Modus (Bench): Liste bleibt bitgenau unveraendert', () => {
    const out = waehleAnzeigeTreffer(liste, 6, {
      kompakt: true,
      belegteGesamt: 4,
      istBelegt: (x) => x.belegt,
    });
    expect(out.sichtbar.map((x) => x.id)).toEqual(liste.slice(0, 6).map((x) => x.id));
    expect(out.uebersprungenOhneBeleg).toBe(0);
  });

  it('GEGENPROBE: bei weniger als 3 belegten Treffern bleiben auch Plaetze 4+ erhalten', () => {
    const knapp = liste.map((x, i) => ({ ...x, belegt: i === 0 || i === 2 }));
    const out = waehleAnzeigeTreffer(knapp, 5, {
      kompakt: false,
      belegteGesamt: 2,
      istBelegt: (x) => x.belegt,
    });
    expect(out.sichtbar.map((x) => x.id)).toEqual(knapp.slice(0, 5).map((x) => x.id));
  });
});
