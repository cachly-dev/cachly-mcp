import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import {
  EINWAND_SATZ, FREE_LEKTIONEN_GRENZE, INFO_AB_LEKTIONEN, SICHERUNGS_STAENDE, gratisInfoHinweis, grenzeErreicht, grenzeText, istBegrenzterTarif,
  sicherungsHinweis, zaehleAktiveLektionen, type ZaehlRedis,
} from '../gratis-grenze.js';
import { rettungsZeilen, NEU_VERBINDEN_BEFEHL } from '../konto-bruecke.js';
import { lerneUeberApi } from '../rolle.js';

function fakeRedis(werte: Record<string, string>): ZaehlRedis {
  return {
    scanStream: () => {
      const e = new EventEmitter();
      setImmediate(() => { e.emit('data', Object.keys(werte)); e.emit('end'); });
      return e;
    },
    mget: async (...keys: string[]) => keys.map((k) => werte[k] ?? null),
  };
}
function bestand(aktiv: number, archiviert = 0): Record<string, string> {
  const o: Record<string, string> = {};
  for (let i = 0; i < aktiv; i++) o[`cachly:lesson:best:a${i}`] = JSON.stringify({ topic: `a${i}`, state: 'active' });
  for (let i = 0; i < archiviert; i++) o[`cachly:lesson:best:z${i}`] = JSON.stringify({ topic: `z${i}`, state: 'archived' });
  return o;
}

describe('Free-Grenze: 50 aktive Lektionen', () => {
  it('die Zahl ist 50 und gleich der in der API', () => {
    expect(FREE_LEKTIONEN_GRENZE).toBe(50);
    const go = readFileSync(new URL('../../../../api/internal/handler/gratis_grenze.go', import.meta.url), 'utf8');
    expect(go).toMatch(/const FreeLektionenGrenze = 50\b/);
  });

  it('nur free ist begrenzt; bezahlte, unbekannte und leere Stufen nie', () => {
    expect(istBegrenzterTarif('free')).toBe(true);
    expect(istBegrenzterTarif('Free')).toBe(true);
    for (const t of ['dev', 'pro', 'speed', 'business', 'enterprise', '', undefined, null]) {
      expect(istBegrenzterTarif(t as string | undefined)).toBe(false);
    }
  });

  it('Lektion #50 geht, Lektion #51 wird abgewiesen', () => {
    expect(grenzeErreicht('free', 49, true)).toBe(false);
    expect(grenzeErreicht('free', 50, true)).toBe(true);
  });

  it('ein Update einer vorhandenen Lektion wird nie abgewiesen, auch ueber der Grenze', () => {
    expect(grenzeErreicht('free', 80, false)).toBe(false);
  });

  it('bezahlte Stufen mit 400 Lektionen bleiben frei', () => {
    for (const t of ['dev', 'pro', 'business']) expect(grenzeErreicht(t, 400, true)).toBe(false);
  });

  it('archivierte Lektionen zaehlen nicht', async () => {
    expect(await zaehleAktiveLektionen(fakeRedis(bestand(49, 30)))).toBe(49);
    expect(await zaehleAktiveLektionen(fakeRedis(bestand(50, 0)))).toBe(50);
  });

  it('die Antwort nennt Solo 9,90, den Link, das Archivieren und dass nichts geloescht wurde', () => {
    const t = grenzeText('deploy:x', 50);
    expect(t).toContain('50 of 50');
    expect(t).toContain('Solo');
    expect(t).toContain('9.90');
    expect(t).toContain('https://cachly.dev/pricing?utm_source=upgrade');
    expect(t).toMatch(/archive/i);
    expect(t).toMatch(/nothing is lost|readable/i);
  });

  it('die API-Antwort 402 free_lesson_limit wird zur selben Meldung (Mitglieder-Weg)', async () => {
    const api = (async () => { throw Object.assign(new Error('402'), { apiStatus: 402, apiCode: 'free_lesson_limit' }); }) as never;
    const text = await lerneUeberApi(api, 'i1', { topic: 'x:y', outcome: 'success', what_worked: 'w' } as never, 'admin');
    expect(text).toContain('Free limit reached');
    expect(text).toContain('Solo');
  });
});

describe('Sofort-Test: Konto-Sicherungs-Hinweis', () => {
  it('genau bei 10, 25 und 45, sonst nichts', () => {
    expect(SICHERUNGS_STAENDE).toEqual([10, 25, 45]);
    for (let n = 0; n <= 60; n++) {
      const text = sicherungsHinweis('cky_trial_abcdefgh1234', n);
      if ([10, 25, 45].includes(n)) expect(text).not.toBe('');
      else expect(text).toBe('');
    }
  });

  it('ein Satz in einer Zeile mit dem Befehl', () => {
    const t = sicherungsHinweis('cky_trial_abcdefgh1234', 25);
    expect(t.split('\n')).toHaveLength(1);
    expect(t).toContain('npx -y @cachly-dev/mcp-server@latest claim');
    expect(t).toContain('email');
  });

  it('nie fuer bestehende Konten', () => {
    for (const n of [10, 25, 45]) {
      expect(sicherungsHinweis('cky_live_abcdefgh1234', n)).toBe('');
      expect(sicherungsHinweis(undefined, n)).toBe('');
    }
  });
});

describe('unknown_key: hilfreiche Meldung im Client', () => {
  it('nennt den Ein-Befehl-Reconnect', () => {
    expect(NEU_VERBINDEN_BEFEHL).toBe('npx -y @cachly-dev/mcp-server@latest login');
    expect(rettungsZeilen('unknown_key')).toContain('npx -y @cachly-dev/mcp-server@latest login');
  });
});

describe('Upgrade-Momente der Free-Stufe (Sprint 2B)', () => {
  it('die Info kommt genau bei 80 Prozent (40 von 50) und sonst nie', () => {
    expect(INFO_AB_LEKTIONEN).toBe(40);
    const t = gratisInfoHinweis(40);
    expect(t).toContain('40 of 50');
    expect(t).toMatch(/nothing is blocked/i);
    for (const n of [1, 10, 39, 41, 50]) expect(gratisInfoHinweis(n)).toBe('');
  });

  it('die Grenzmeldung nennt Solo (3 Projekte, Lektionen bleiben), Team ab 30 und den Einwand-Satz', () => {
    const t = grenzeText('deploy:x', 50);
    expect(t).toContain('3 projects');
    expect(t).toContain('all existing lessons stay');
    expect(t).toMatch(/Team \(from €30\/month, 2 seats, 10 projects\)/);
    expect(t).toContain(EINWAND_SATZ);
  });
});
