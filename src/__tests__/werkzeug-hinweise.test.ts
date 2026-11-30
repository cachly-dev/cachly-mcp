import { describe, expect, it } from 'vitest';
import { TOOLS } from '../tools.js';
import { KERNWERKZEUGE, RECALL_WERKZEUGE, SCHLANK_WERKZEUGE, VERTEILER, sichtbareWerkzeuge } from '../werkzeug-auswahl.js';
import { HINWEISE, mitHinweisen } from '../werkzeug-hinweise.js';

const ALLE = TOOLS as unknown as { name: string; description?: string }[];
const beschreibung = (n: string) => ALLE.find((w) => w.name === n)?.description ?? '';

describe('Werkzeug-Hinweise: Vollstaendigkeit (Claude-Verzeichnis: title + readOnlyHint/destructiveHint je Werkzeug)', () => {
  it('jedes sichtbare Werkzeug aller Profile hat einen Eintrag', () => {
    const sichtbar = new Set([...KERNWERKZEUGE, ...SCHLANK_WERKZEUGE, ...RECALL_WERKZEUGE, VERTEILER]);
    const ohne = [...sichtbar].filter((n) => !HINWEISE[n]);
    expect(ohne).toEqual([]);
  });

  it('jeder Eintrag: Titel 1 bis 40 Zeichen, eindeutig; schreibende Werkzeuge nennen destructiveHint', () => {
    const titel = new Set<string>();
    for (const [name, h] of Object.entries(HINWEISE)) {
      expect(h.title.length, name).toBeGreaterThan(0);
      expect(h.title.length, name).toBeLessThanOrEqual(40);
      expect(titel.has(h.title), `Titel doppelt: ${h.title}`).toBe(false);
      titel.add(h.title);
      expect(typeof h.readOnlyHint, name).toBe('boolean');
      expect(typeof h.openWorldHint, name).toBe('boolean');
      if (h.readOnlyHint) expect(h.destructiveHint, name).toBeUndefined();
      else expect(typeof h.destructiveHint, name).toBe('boolean');
    }
  });

  it('kein Eintrag fuer ein Werkzeug, das es nicht gibt', () => {
    const namen = new Set([...ALLE.map((w) => w.name), VERTEILER]);
    expect(Object.keys(HINWEISE).filter((n) => !namen.has(n))).toEqual([]);
  });
});

describe('Werkzeug-Hinweise: Einteilung passt zu dem, was die Werkzeuge ueber sich sagen', () => {
  it('wer "Read-only" in der Beschreibung traegt, ist readOnlyHint true', () => {
    const lesend = Object.keys(HINWEISE).filter((n) => /read-only/i.test(beschreibung(n)));
    expect(lesend.length).toBeGreaterThanOrEqual(4);
    for (const n of lesend) expect(HINWEISE[n].readOnlyHint, n).toBe(true);
  });

  it('wer ueberschreibt oder loescht, ist destructiveHint true', () => {
    const zerstoerend = Object.keys(HINWEISE).filter((n) => /overwrite|^delete/i.test(beschreibung(n)));
    expect(zerstoerend.sort()).toEqual(['autopilot', 'cache_set', 'forget_context', 'remember_context']);
    for (const n of zerstoerend) expect(HINWEISE[n].destructiveHint, n).toBe(true);
  });

  it('das Nur-Lese-Profil (CACHLY_PROFILE=recall) ist wirklich nur lesend', () => {
    for (const n of RECALL_WERKZEUGE) expect(HINWEISE[n].readOnlyHint, n).toBe(true);
  });

  it('der Verteiler erreicht auch loeschende Werkzeuge: nie readOnly, immer destructive', () => {
    expect(HINWEISE[VERTEILER]).toMatchObject({ readOnlyHint: false, destructiveHint: true, openWorldHint: true });
  });

  it('Lektionen schreiben gilt als hinzufuegend, weil jede Fassung im Verlauf bleibt (merkeVorfassung)', () => {
    expect(HINWEISE.learn_from_attempts).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    expect(HINWEISE.team_learn).toMatchObject({ readOnlyHint: false, destructiveHint: false });
  });
});

describe('mitHinweisen', () => {
  it('haengt annotations an, laesst Unbekanntes und die Eingabe unveraendert', () => {
    const ein = [{ name: 'smart_recall', description: 'x' }, { name: 'gibt_es_nicht' }];
    const kopie = JSON.parse(JSON.stringify(ein));
    const aus = mitHinweisen(ein);
    expect(aus[0].annotations).toEqual(HINWEISE.smart_recall);
    expect(aus[1]).not.toHaveProperty('annotations');
    expect(ein).toEqual(kopie);
  });

  // Gemessen 30.11.2026: 27 Werkzeuge, 33.253 -> 35.895 Zeichen JSON (+2.642, +7,9 %).
  // Jedes Byte geht mit JEDER Anfrage mit; wer mehr will, muss diese Grenze bewusst heben.
  it('Kosten je Anfrage: der Standardkatalog waechst um hoechstens 2.700 Byte', () => {
    const { katalog } = sichtbareWerkzeuge(ALLE, {});
    const vorher = JSON.stringify(katalog).length;
    const nachher = JSON.stringify(mitHinweisen(katalog)).length;
    expect(nachher - vorher).toBeGreaterThan(0);
    expect(nachher - vorher).toBeLessThanOrEqual(2700);
  });
});
