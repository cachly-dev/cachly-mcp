/**
 * Mehrere Editor-Fenster teilen sich die Zustandsdateien: niemand liest eine halbe.
 *
 * Fund (24.12.2026): `writeFileSync` leert die Datei zuerst. Zwei Dauer-Schreiber
 * mit 2 MB, ein Leser: 207.815 von 208.605 Lesevorgaengen kaputt.
 *
 * Der Nachweis ohne Zufall: ein harter Verweis auf die alte Datei. Wird an Ort
 * und Stelle geschrieben, aendert er sich mit; wird ersetzt, behaelt er den
 * alten Stand. Genau den sieht ein Leser, der die Datei gerade offen hat.
 */
import { existsSync, linkSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { bestandPfad, trageInBestandEin } from '../bestand-datei.js';
import { markMilestoneSent } from '../funnel-milestones.js';
import { kostprobeVerbrauchen } from '../kostprobe.js';
import { ablegen } from '../cursor-hook.js';
import { appendLedgerEntry } from '../ambient-ledger.js';
import { schreibeGanz } from '../platten-ablage.js';

// Pfad, wie ihn Windows-Nutzer haben.
const wurzel = mkdtempSync(join(tmpdir(), 'cachly-fenster-'));
const ordner = join(wurzel, 'Müller', 'Projekt (1) 🧠');
mkdirSync(ordner, { recursive: true });
const instanz = `fenster-probe-${process.pid}`;
afterAll(() => {
  rmSync(wurzel, { recursive: true, force: true });
  rmSync(bestandPfad(instanz), { force: true });
});

const lektion = { topic: 'a:b', what_worked: 'x' };
const FAELLE: [string, string, string, (p: string) => unknown][] = [
  ['Bestand', bestandPfad(instanz), JSON.stringify({ at: 1, seit: 1, lessons: [lektion] }), () => trageInBestandEin(instanz, [{ ...lektion, what_worked: 'neu' } as never])],
  ['Meilensteine', join(ordner, 'm.json'), '{"alt":"x"}', (p) => markMilestoneSent('neu', p)],
  ['Kostproben', join(ordner, 'k.json'), '{"alt":1}', (p) => kostprobeVerbrauchen('neu', p)],
  ['Cursor-Ablage', join(ordner, 'c.json'), '{"kontext":"alt"}', (p) => ablegen(p, 'g', 'neu')],
  ['Ledger-Rotation', join(ordner, 'l.jsonl'), `${JSON.stringify({ ts: '', event: 'x', injected: 1, prevented: 0, note: 'y'.repeat(180) })}\n`.repeat(1500), (p) => appendLedgerEntry({ ts: '', event: 'neu', injected: 1, prevented: 0 }, p)],
];

describe('ersetzt in einem Zug', () => {
  it.each(FAELLE)('%s: ein offener Leser behaelt den alten Stand ganz', async (name, pfad, alt, schreibe) => {
    writeFileSync(pfad, alt);
    const leser = `${pfad}.leser`;
    linkSync(pfad, leser);
    try {
      await schreibe(pfad);
      expect(readFileSync(pfad, 'utf8')).toContain('neu');
      // Die Ledger-Zeile wird angehaengt, bevor rotiert wird: der alte Stand steht vollstaendig davor.
      if (name === 'Ledger-Rotation') expect(readFileSync(leser, 'utf8').startsWith(alt)).toBe(true);
      else expect(readFileSync(leser, 'utf8')).toBe(alt);
      expect(readdirSync(dirname(pfad)).filter((f) => f.endsWith('.tmp') && pfad.endsWith(f.split('.')[0]!))).toEqual([]);
    } finally {
      rmSync(leser, { force: true });
    }
  });

  it('scheitert das Schreiben, bleibt der alte Stand und kein Rest', () => {
    const belegt = join(ordner, 'belegt');
    mkdirSync(join(belegt, 'x'), { recursive: true }); // ein Ordner laesst sich nicht ersetzen
    expect(() => schreibeGanz(belegt, 'neu')).toThrow();
    expect(existsSync(join(belegt, 'x'))).toBe(true);
    expect(readdirSync(ordner).filter((f) => f.startsWith('belegt.'))).toEqual([]);
  });
});
