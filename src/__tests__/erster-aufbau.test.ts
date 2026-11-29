import { describe, it, expect } from 'vitest';

import {
  verbindeErstmals,
  ErsterAufbauGescheitert,
  ERSTER_AUFBAU_VERSUCHE,
  type AufbauClient,
} from '../erster-aufbau.js';

// Film D, 28.11.2026: der erste session_start in einem frischen Prozess
// scheiterte nach 8,55 s mit "Connection is closed", der zweite Aufruf klappte.
// Nachgebaut wird hier, was ioredis dabei tut: erst ein "error"-Ereignis mit der
// echten Ursache, dann verwirft connect() mit "Connection is closed".

class FalscherClient implements AufbauClient {
  getrennt = false;
  private fehlerHoerer: Array<(e: unknown) => void> = [];
  constructor(private readonly ausgang: 'klappt' | Error) {}
  on(_ereignis: 'error', fn: (e: unknown) => void): this {
    this.fehlerHoerer.push(fn);
    return this;
  }
  async connect(): Promise<void> {
    if (this.ausgang === 'klappt') return;
    for (const fn of this.fehlerHoerer) fn(this.ausgang);
    throw new Error('Connection is closed.');
  }
  disconnect(): void {
    this.getrennt = true;
  }
}

const ohnePause = async () => {};

function reihe(...ausgaenge: Array<'klappt' | Error>) {
  const gebaut: FalscherClient[] = [];
  const neu = () => {
    const roh = new FalscherClient(ausgaenge[gebaut.length] ?? 'klappt');
    gebaut.push(roh);
    return { roh, nutzbar: roh };
  };
  return { neu, gebaut };
}

describe('verbindeErstmals', () => {
  it('nimmt beim ersten Erfolg genau einen Client', async () => {
    const { neu, gebaut } = reihe('klappt');
    const paket = await verbindeErstmals(neu, { warte: ohnePause });
    expect(gebaut).toHaveLength(1);
    expect(paket.roh.getrennt).toBe(false);
  });

  it('heilt einen Aussetzer beim allerersten Kontakt mit einem frischen zweiten Client', async () => {
    const { neu, gebaut } = reihe(new Error('connect ETIMEDOUT'), 'klappt');
    const paket = await verbindeErstmals(neu, { warte: ohnePause });
    expect(gebaut).toHaveLength(2);
    expect(gebaut[0].getrennt).toBe(true);
    expect(paket.roh).toBe(gebaut[1]);
    expect(paket.roh.getrennt).toBe(false);
  });

  it('nennt den echten Grund statt "Connection is closed"', async () => {
    const { neu } = reihe(new Error('connect ETIMEDOUT'), new Error('read ECONNRESET'));
    const fehler = await verbindeErstmals(neu, { warte: ohnePause }).catch((e: unknown) => e);
    expect(fehler).toBeInstanceOf(ErsterAufbauGescheitert);
    expect((fehler as Error).message).toBe('read ECONNRESET');
    expect((fehler as Error).message).not.toMatch(/Connection is closed/);
    expect((fehler as ErsterAufbauGescheitert).versuche).toBe(ERSTER_AUFBAU_VERSUCHE);
  });

  it('versucht höchstens zweimal — eine tote Instanz kostet einen Versuch mehr, keine Schleife', async () => {
    const { neu, gebaut } = reihe(new Error('a'), new Error('b'), new Error('c'), new Error('d'));
    await expect(verbindeErstmals(neu, { warte: ohnePause })).rejects.toBeInstanceOf(ErsterAufbauGescheitert);
    expect(gebaut).toHaveLength(2);
    expect(gebaut.every((c) => c.getrennt)).toBe(true);
  });

  it('meldet jeden gescheiterten Versuch mit Grund an die Zeitmessung', async () => {
    const { neu } = reihe(new Error('connect ETIMEDOUT'), 'klappt');
    const marken: string[] = [];
    await verbindeErstmals(neu, { warte: ohnePause, melde: (m) => marken.push(m) });
    expect(marken).toEqual(['verbindung: Versuch 1/2 gescheitert: connect ETIMEDOUT']);
  });

  it('nimmt den Fehler aus connect(), wenn kein error-Ereignis kam', async () => {
    const neu = () => {
      const roh: AufbauClient = {
        on: () => roh,
        connect: async () => { throw new Error('Redis is already connecting/connected'); },
        disconnect: () => {},
      };
      return { roh };
    };
    const fehler = await verbindeErstmals(neu, { warte: ohnePause, versuche: 1 }).catch((e: unknown) => e);
    expect((fehler as Error).message).toBe('Redis is already connecting/connected');
  });
});
