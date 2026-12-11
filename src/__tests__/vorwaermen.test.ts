/**
 * Vorwaermen nach session_start (handlers/brain.ts waermeRecallVor):
 *   - danach baut die erste Frage den Wortbestand nicht ein zweites Mal,
 *   - eine Frage, die mitten ins Vorwaermen faellt, wartet auf denselben Bau,
 *   - Vorwaermen und Suche benutzen dieselben Muster (sonst zwei Bestaende).
 */
import { describe, it, expect, vi } from 'vitest';
import type { Redis } from 'ioredis';
import { MockRedis } from './redis-mock.js';
import { merkeVollenZugang } from '../rolle.js';
import { bestandHolen } from '../search.js';
import { waermeRecallVor, recallSuchMuster } from '../handlers/brain.js';

let zaehler = 0;
function verbindungMitLektionen(): MockRedis {
  const r = new MockRedis();
  merkeVollenZugang(r, { instanceId: `vorwaerm-${process.pid}-${++zaehler}`, username: 'besitzer' });
  const lektion = (topic: string, text: string) =>
    JSON.stringify({ topic, outcome: 'success', what_worked: text, ts: new Date().toISOString() });
  void r.set('cachly:lesson:best:a', lektion('a', 'Pinguine brueten im Winter'));
  void r.set('cachly:lesson:best:b', lektion('b', 'Robben jagen Fische'));
  return r;
}

describe('waermeRecallVor', () => {
  it('nach dem Vorwaermen liest die erste Frage keinen Schluessel mehr', async () => {
    const r = verbindungMitLektionen();
    await waermeRecallVor(r as unknown as Redis);
    // Der Bau liest per scanStream und pipeline (search.ts bestandNeuBauen).
    const scanStream = vi.spyOn(r, 'scanStream');
    const pipeline = vi.spyOn(r, 'pipeline');
    const bestand = await bestandHolen(r as unknown as Redis, recallSuchMuster(r as unknown as Redis));
    expect(bestand?.docs.map((d) => d.key).sort()).toEqual(['cachly:lesson:best:a', 'cachly:lesson:best:b']);
    expect(scanStream).not.toHaveBeenCalled();
    expect(pipeline).not.toHaveBeenCalled();
  });

  it('eine Frage waehrend des Vorwaermens wartet auf denselben Bau', async () => {
    const r = verbindungMitLektionen();
    const vorwaermen = waermeRecallVor(r as unknown as Redis);
    const frage = await bestandHolen(r as unknown as Redis, recallSuchMuster(r as unknown as Redis));
    await vorwaermen;
    const nachher = await bestandHolen(r as unknown as Redis, recallSuchMuster(r as unknown as Redis));
    // Ein Bau, ein Bestand. Gegenprobe 11.12.2026: mit abweichendem Muster
    // entstehen zwei Bestaende, und dieser Vergleich wird rot.
    expect(frage).toBe(nachher);
  });
});
