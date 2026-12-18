import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loeseInstanzAuf } from '../hook-instanz.js';

const EIGENE = '11111111-1111-4111-8111-111111111111';
const FREMD = '22222222-2222-4222-8222-222222222222';

function api(status: Record<string, number>, aufrufe: string[] = []): typeof fetch {
  return (async (url: string) => {
    const pfad = String(url).replace('https://api.test', '');
    aufrufe.push(pfad);
    if (pfad === '/api/v1/instances') {
      return new Response(JSON.stringify({ data: [{ id: 'x', status: 'stopped' }, { id: EIGENE, status: 'running' }] }), { status: status[pfad] ?? 200 });
    }
    return new Response('{}', { status: status[pfad] ?? 200 });
  }) as unknown as typeof fetch;
}
const basis = () => ({ apiUrl: 'https://api.test', jwt: 'k', ablageOrdner: mkdtempSync(join(tmpdir(), 'hi-')) });

describe('loeseInstanzAuf', () => {
  it('keine Instanz festgelegt → laufende Instanz des Schluessels', async () => {
    expect(await loeseInstanzAuf({ ...basis(), instanceId: '', fetchFn: api({}) })).toBe(EIGENE);
  });
  it('festgelegte Instanz, die der Schluessel nicht oeffnet (403/404) → die des Schluessels', async () => {
    for (const code of [403, 404]) {
      expect(await loeseInstanzAuf({ ...basis(), instanceId: FREMD, fetchFn: api({ [`/api/v1/instances/${FREMD}`]: code }) })).toBe(EIGENE);
    }
  });
  it('festgelegte Instanz ok → bleibt', async () => {
    expect(await loeseInstanzAuf({ ...basis(), instanceId: FREMD, fetchFn: api({}) })).toBe(FREMD);
  });
  it('Netzfehler, 401 und 5xx → kein stilles Umbiegen', async () => {
    for (const code of [401, 500]) {
      expect(await loeseInstanzAuf({ ...basis(), instanceId: FREMD, fetchFn: api({ [`/api/v1/instances/${FREMD}`]: code }) })).toBe(FREMD);
    }
    const tot = (async () => { throw new Error('netz'); }) as unknown as typeof fetch;
    expect(await loeseInstanzAuf({ ...basis(), instanceId: FREMD, fetchFn: tot })).toBe(FREMD);
    expect(await loeseInstanzAuf({ ...basis(), instanceId: '', fetchFn: tot })).toBe('');
  });
  it('ohne Schluessel nichts zu loesen', async () => {
    expect(await loeseInstanzAuf({ ...basis(), jwt: '', instanceId: '', fetchFn: api({}) })).toBe('');
  });
  it('Ablage: zweiter Lauf (PreInvocation je Modellaufruf) fragt die API nicht noch einmal', async () => {
    const b = basis(); const aufrufe: string[] = [];
    const f = api({}, aufrufe);
    expect(await loeseInstanzAuf({ ...b, instanceId: '', fetchFn: f })).toBe(EIGENE);
    expect(await loeseInstanzAuf({ ...b, instanceId: '', fetchFn: f })).toBe(EIGENE);
    expect(aufrufe).toHaveLength(1);
    // abgelaufen → neu fragen
    await loeseInstanzAuf({ ...b, instanceId: '', fetchFn: f, jetzt: Date.now() + 11 * 60_000 });
    expect(aufrufe).toHaveLength(2);
  });
});

describe('Remote-Ablehnung nennt die richtige Instanz', () => {
  it('Fehlertext enthaelt die Instanz des Schluessels (Selbstheilung im zweiten Aufruf)', async () => {
    const { bereinigeArgumente } = await import('../remote-zugang.js');
    const r = bereinigeArgumente({ instance_id: FREMD }, EIGENE);
    expect('fehler' in r && r.fehler).toContain('is not the one this key opens');
    expect('fehler' in r && r.fehler).toContain(EIGENE);
  });
});
