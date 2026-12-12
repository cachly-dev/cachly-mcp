/**
 * Fehlercodes und Bezeichner treffen, egal wie die Frage sie schreibt (12.12.2026).
 *
 * ── Warum ────────────────────────────────────────────────────────────────────
 *
 * Der Zerleger trennt Bezeichner an der Grenze klein/Ziffer -> GROSS. Das galt
 * nur fuer die Schreibweise, in der der Text vorlag:
 *
 *   "40P01"      -> 40, p01           aber  "40p01"      -> 40p01
 *   "PostgreSQL" -> postgre, sql      aber  "postgresql" -> postgresql
 *   "useEffect"  -> use, effect       aber  "useeffect"  -> useeffect
 *
 * Frage und Lektion teilten dann KEIN Wort. Wer den Fehlercode klein tippt
 * (oder die Lektion ihn klein schreibt), fand sie ueber die Wortsuche nicht.
 * Jetzt steht neben den Teilen auch das ganze Wort klein im Bestand und in der
 * Frage. Beide Schreibweisen treffen.
 *
 * Gegenprobe: preprocessText in search.ts auf origin/main (5b5e14a6) zuruecksetzen.
 * Dann fallen 3 von 5 Tests (gemessen): der Zerleger-Test, "40p01" und
 * "useeffect cleanup". Bei beiden Fragen fehlt die Ziellektion ganz in der
 * Antwort. "40P01" und "postgresql deadlock" bestanden schon vorher und
 * bewachen, dass nichts schlechter wird.
 *
 * Alle Lektionen sind erfunden.
 */

import { describe, it, expect } from 'vitest';
import type { Redis } from 'ioredis';
import { MockRedis } from './redis-mock.js';
import { handleBrainTool } from '../handlers/brain.js';
import { tokenize } from '../search.js';

type ApiFetch = Parameters<typeof handleBrainTool>[3];
const apiFetch = (async () => { throw new Error('kein Netz im Test'); }) as unknown as ApiFetch;

const LEKTIONEN: Array<[string, string]> = [
  ['db:deadlock-sortierte-sperren',
    'PostgreSQL meldet 40P01 deadlock_detected, wenn zwei Transaktionen Zeilen in verschiedener Reihenfolge sperren. Fix: IDs sortieren und SELECT FOR UPDATE in fester Reihenfolge.'],
  ['db:deadlock-mysql-lueckensperre',
    'MySQL deadlock bei Lueckensperren unter REPEATABLE READ. innodb_lock_wait_timeout senken und die Transaktion kurz halten.'],
  ['db:postgres-verbindungen-aus',
    'Postgres meldet too many connections. Pool auf 20 begrenzen und Verbindungen nach jeder Anfrage freigeben.'],
  ['ci:exit-code-40-im-runner',
    'Der Runner endet mit Code 40, wenn der Cache voll ist. Cache-Ordner vor dem Lauf leeren.'],
  ['react:effect-aufraeumen',
    'useEffect braucht eine Aufraeumfunktion, sonst laufen Abos nach dem Wechsel der Seite weiter und melden setState auf entfernte Komponenten.'],
  ['react:state-batching',
    'Mehrere setState im selben Ereignis werden gebuendelt. Fuer den neuen Wert die Funktionsform nehmen.'],
  ['web:aufraeumen-cleanup-cron',
    'Der naechtliche cleanup-Job loescht alte Vorschaubilder. Er laeuft um 3 Uhr und braucht Schreibrechte auf den Ordner.'],
];

async function recall(query: string): Promise<string> {
  const redis = new MockRedis();
  const ts = new Date(Date.now() - 3_600_000).toISOString();
  for (const [topic, what_worked] of LEKTIONEN) {
    await redis.set(`cachly:lesson:best:${topic}`, JSON.stringify({
      topic, outcome: 'success', what_worked, severity: 'major', recall_count: 0, ts, verified_at: ts, confidence: 1, tags: [],
    }));
  }
  // Eigene Instanz je Frage: kein gemerkter Wortbestand aus einem anderen Test.
  const instanz = `fehlercode-${query.replace(/\W+/g, '-')}`;
  return String(await handleBrainTool('smart_recall', { instance_id: instanz, query }, async () => redis as unknown as Redis, apiFetch) ?? '');
}

/** Steht `ziel` in der Antwort, und zwar vor jedem der `ablenker`, die auch dastehen? */
function stehtVorn(antwort: string, ziel: string, ablenker: string[]): void {
  const z = antwort.indexOf(ziel);
  expect(z, `${ziel} fehlt in der Antwort`).toBeGreaterThanOrEqual(0);
  for (const a of ablenker) {
    const i = antwort.indexOf(a);
    if (i >= 0) expect(z, `${ziel} steht hinter ${a}`).toBeLessThan(i);
  }
}

describe('Fehlercodes und Bezeichner: beide Schreibweisen treffen', () => {
  it('Zerleger: Teile UND das ganze Wort, in beiden Schreibweisen', () => {
    const t = (s: string) => tokenize(s, { crossLingualExpand: false });
    expect(t('40P01')).toEqual(expect.arrayContaining(['40p01']));
    expect(t('40p01')).toEqual(expect.arrayContaining(['40p01']));
    expect(t('PostgreSQL')).toEqual(expect.arrayContaining(['postgresql', 'sql']));
    expect(t('useEffect')).toEqual(expect.arrayContaining(['useeffect', 'effect']));
    // Unveraendert: Woerter ohne Grenze, snake_case und reine Grossschreibung.
    expect(t('EPERM')).toEqual(['eperm']);
    expect(t('deadlock_detected')).toEqual(['deadlock', 'detected']);
    expect(t('postgresql')).toEqual(['postgresql']);
  });

  it('"40p01" klein findet die Lektion mit 40P01', async () => {
    const a = await recall('40p01');
    stehtVorn(a, 'db:deadlock-sortierte-sperren', ['db:deadlock-mysql-lueckensperre', 'ci:exit-code-40-im-runner']);
  });

  it('"40P01" gross bleibt Platz 1 (keine Verschlechterung)', async () => {
    const a = await recall('40P01');
    stehtVorn(a, 'db:deadlock-sortierte-sperren', ['db:deadlock-mysql-lueckensperre', 'ci:exit-code-40-im-runner']);
  });

  it('"postgresql deadlock" findet PostgreSQL vor MySQL und vor Postgres-Verbindungen', async () => {
    const a = await recall('postgresql deadlock');
    stehtVorn(a, 'db:deadlock-sortierte-sperren', ['db:deadlock-mysql-lueckensperre', 'db:postgres-verbindungen-aus']);
  });

  it('"useeffect cleanup" findet useEffect vor dem cleanup-Job', async () => {
    const a = await recall('useeffect cleanup');
    stehtVorn(a, 'react:effect-aufraeumen', ['web:aufraeumen-cleanup-cron', 'react:state-batching']);
  });
});
