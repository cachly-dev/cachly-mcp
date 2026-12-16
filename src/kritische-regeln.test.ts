import { describe, it, expect } from 'vitest';
import { istKritischeRegel, kritischeRegeln, kritischerBlock, KRITISCH_MAX } from './kritische-regeln.js';
import { sitzungsKontext, sitzungsKontextFuerQuelle } from './einblendung.js';

const lek = (o: Record<string, unknown>) => ({
  topic: 'deploy:plain',
  what_worked: 'Use the staged rollout.',
  what_failed: '',
  severity: 'minor',
  recall_count: 0,
  visibility: 'team',
  ...o,
});

describe('istKritischeRegel', () => {
  it('kleingeschriebenes nicht und never in gewoehnlicher Prosa zaehlt nicht', () => {
    expect(istKritischeRegel(lek({ what_worked: 'Das ist nicht schwer, never mind, works fine.' }))).toBe(false);
  });

  it('GROSSgeschriebenes NIEMALS im Text zaehlt als Verbot', () => {
    expect(istKritischeRegel(lek({ what_failed: 'NIEMALS den Schluessel ins Repo committen.' }))).toBe(true);
  });

  it('NICHTS ist kein Verbotswort (ganzes Wort, Grossschreibung)', () => {
    expect(istKritischeRegel(lek({ what_worked: 'NICHTS davon aendern.' }))).toBe(false);
  });

  it('Themen mit rule: oder forbidden: sind Regeln', () => {
    expect(istKritischeRegel(lek({ topic: 'rule:no-force-push' }))).toBe(true);
    expect(istKritischeRegel(lek({ topic: 'forbidden:rm-rf' }))).toBe(true);
  });

  it('severity critical ist eine Regel', () => {
    expect(istKritischeRegel(lek({ severity: 'critical' }))).toBe(true);
    expect(istKritischeRegel(lek({ severity: 'major' }))).toBe(false);
  });
});

describe('kritischeRegeln', () => {
  it('schliesst verdaechtige, archivierte und private Lektionen aus', () => {
    const ergebnis = kritischeRegeln([
      lek({ topic: 'rule:ok', severity: 'critical' }),
      lek({ topic: 'rule:verdacht', severity: 'critical', tags: ['tuersteher:verdacht'] }),
      lek({ topic: 'rule:archiviert', severity: 'critical', state: 'archived' }),
      lek({ topic: 'rule:privat', severity: 'critical', visibility: 'private' }),
    ]);
    expect(ergebnis.map((l) => l.topic)).toEqual(['rule:ok']);
  });

  it('sortiert severity critical vor den uebrigen, dann nach Abruf', () => {
    const ergebnis = kritischeRegeln([
      lek({ topic: 'rule:a', severity: 'major', recall_count: 99 }),
      lek({ topic: 'rule:b', severity: 'critical', recall_count: 1 }),
      lek({ topic: 'rule:c', severity: 'critical', recall_count: 7 }),
    ]);
    expect(ergebnis.map((l) => l.topic)).toEqual(['rule:c', 'rule:b', 'rule:a']);
  });

  it('nimmt hoechstens KRITISCH_MAX Regeln', () => {
    const viele = Array.from({ length: KRITISCH_MAX + 4 }, (_, i) => lek({ topic: `rule:${i}`, severity: 'critical' }));
    expect(kritischeRegeln(viele)).toHaveLength(KRITISCH_MAX);
  });
});

describe('kritischerBlock', () => {
  it('ist leer, wenn keine Regel im Bestand steht', () => {
    expect(kritischerBlock([lek({ topic: 'deploy:plain' })])).toBe('');
  });

  it('haelt die Zeichengrenze ein und schneidet keine Regel mitten durch', () => {
    const langer = 'NEVER ' + 'x'.repeat(290);
    const block = kritischerBlock(
      Array.from({ length: 5 }, (_, i) => lek({ topic: `rule:${i}`, what_worked: langer, severity: 'critical' })),
      { maxZeichen: 700 },
    );
    const regelZeilen = block.split('\n').filter((z) => z.startsWith('- '));
    expect(regelZeilen.length).toBeGreaterThan(0);
    expect(regelZeilen.length).toBeLessThan(5);
    expect(block.length).toBeLessThan(900);
  });
});

describe('sitzungsKontextFuerQuelle', () => {
  const bestand = [
    lek({ topic: 'deploy:beliebt', what_worked: 'Blue green.', recall_count: 40 }),
    lek({ topic: 'rule:never-drop-db', what_failed: 'NIEMALS die Produktionsdatenbank droppen.', severity: 'critical', recall_count: 0 }),
  ];

  it.each(['startup', 'resume', 'clear'])('Quelle %s bleibt zeichengleich mit sitzungsKontext', (source) => {
    expect(sitzungsKontextFuerQuelle(bestand, null, source)).toBe(sitzungsKontext(bestand, null));
  });

  it('nach compact steht die kritische Regel vor dem Briefing', () => {
    const ausgabe = sitzungsKontextFuerQuelle(bestand, null, 'compact');
    const regelPos = ausgabe.indexOf('critical rules, kept after compaction');
    const briefingPos = ausgabe.indexOf('Top by proven reuse');
    expect(regelPos).toBeGreaterThanOrEqual(0);
    expect(briefingPos).toBeGreaterThan(regelPos);
    expect(ausgabe).toContain('rule:never-drop-db');
  });

  it('nach compact ohne Regel ist die Ausgabe gleich dem Briefing', () => {
    const ohneRegel = [lek({ topic: 'deploy:beliebt', recall_count: 3 })];
    expect(sitzungsKontextFuerQuelle(ohneRegel, null, 'compact')).toBe(sitzungsKontext(ohneRegel, null));
  });
});
