import { describe, expect, it, vi } from 'vitest';
import { zaehleAbruf } from './prompts-ausliefern.js';

describe('zaehleAbruf', () => {
  it('ruft genau einmal den abruf-Pfad auf', async () => {
    const senden = vi.fn().mockResolvedValue(undefined);
    await zaehleAbruf('k', 'inst 1', 'mein-skill', senden);
    expect(senden).toHaveBeenCalledTimes(1);
    expect(senden.mock.calls[0][0]).toBe('/api/v1/instances/inst%201/prompts/mein-skill/abruf');
  });

  it('ohne Schluessel, Instanz oder Name: kein Aufruf', async () => {
    const senden = vi.fn();
    await zaehleAbruf('', 'i', 'n', senden);
    await zaehleAbruf('k', '', 'n', senden);
    await zaehleAbruf('k', 'i', '', senden);
    expect(senden).not.toHaveBeenCalled();
  });

  it('wirft nie: Ablehnung (404), synchroner Fehler', async () => {
    await expect(zaehleAbruf('k', 'i', 'n', () => Promise.reject(new Error('404')))).resolves.toBeUndefined();
    await expect(zaehleAbruf('k', 'i', 'n', () => { throw new Error('boom'); })).resolves.toBeUndefined();
  });

  it('Zeitgrenze: Signal wird abgebrochen, kein Wurf', async () => {
    let sig: AbortSignal | undefined;
    const senden = (_p: string, s: AbortSignal) => new Promise((_, nein) => { sig = s; s.addEventListener('abort', () => nein(new Error('abort'))); });
    await expect(zaehleAbruf('k', 'i', 'n', senden, 20)).resolves.toBeUndefined();
    expect(sig?.aborted).toBe(true);
  });

  it('gibt sofort zurueck, ohne auf die Antwort zu warten (Aufrufer blockiert nicht)', () => {
    const senden = vi.fn(() => new Promise(() => {}));
    const t0 = Date.now();
    void zaehleAbruf('k', 'i', 'n', senden, 50);
    expect(Date.now() - t0).toBeLessThan(40);
    expect(senden).toHaveBeenCalledTimes(1);
  });
});
