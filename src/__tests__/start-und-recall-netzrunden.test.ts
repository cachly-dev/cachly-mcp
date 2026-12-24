/**
 * session_start und smart_recall: wie viele Netzrunden liegen NACHEINANDER auf dem Weg?
 *
 * ── Warum (12.12.2026) ───────────────────────────────────────────────────────
 *
 * Live-Messung der Demo (Take 1, warmer npx-Cache): session_start 927 bis 1073 ms,
 * smart_recall 1078 bis 1213 ms, 34 API-Anfragen in 9 s ueber 5 Aufrufe. Im Code
 * stellte session_start rund 20 Abfragen nacheinander, obwohl die meisten nicht
 * aufeinander warten: drei SCANs ueber den ganzen Speicher (Lektionen, ctx, Konflikte),
 * dazu letzte Sitzung, Serie, Raum, Abrufgrenze (API), Fassung, Handoff, Checkpoint,
 * Wirkungsspur, Kristall, Roadmap, Kalibrierung und Changelog-Schalter.
 *
 * Dieser Test gibt jedem Speicherbefehl eine feste Laufzeit (RUNDE ms, ein SCAN
 * kostet SCAN_SEITEN Runden) und jeder API-Anfrage API_MS. Die vergangene Zeit geteilt
 * durch RUNDE ist dann die Zahl der Runden, die nacheinander liegen. Ohne echtes Netz,
 * wiederholbar, in jeder CI.
 *
 * Die Zeit ist eine gestellte Uhr (vi.useFakeTimers), nicht die Wanduhr. Mit der Wanduhr
 * zaehlte die Rechenzeit eines vollen Runners als Netzrunde.
 * Ohne Aufschlag sind es genau 9,0 / 10,0 / 5,0 Runden; die Grenzen liegen darum bei 12 / 12 / 6
 * statt 16 / 14 / 7,5. Mit der Wanduhr war der Test vom 20. bis 22.12.2026 viermal rot
 * (14,9 / 15,6 / 20,3 gegen 14 und 16,0 gegen 7,5), ohne Aenderung am Code.
 *
 * Gemessen am 12.12.2026, je 2 Laeufe, RUNDE 40 ms, API 100 ms:
 *
 *   Aufruf                 vorher (origin/main)      nachher
 *   session_start          1.526-1.537 ms (38,3 R.)  423-434 ms (10,8 R.)
 *   smart_recall kalt        656-671 ms (16,6 R.)    458-472 ms (11,6 R.)
 *   smart_recall warm        327-329 ms  (8,2 R.)    233-236 ms  (5,9 R.)
 *
 * Gleiche Zahl an Befehlen (31 / 39-40 / 27-28): es wird nicht weniger gefragt,
 * nur nicht mehr nacheinander.
 *
 * Gegenprobe: handlers/brain.ts und handlers/team.ts von origin/main (5b5e14a6)
 * einsetzen. Dann fallen alle drei Tests (Wanduhr: 38,3 / 16,6 / 8,2 Runden).
 *
 * Alle Lektionen sind erfunden.
 */

import { describe, it, expect, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import type { Redis } from 'ioredis';
import { MockRedis } from './redis-mock.js';
import { handleBrainTool } from '../handlers/brain.js';

type ApiFetch = Parameters<typeof handleBrainTool>[3];

const RUNDE = 40;
const SCAN_SEITEN = 3;
const API_MS = 100;

const schlafe = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** MockRedis mit fester Laufzeit je Befehl. Gleichzeitige Befehle ueberlappen, wie auf einer echten Verbindung. */
function mitLaufzeit(inner: MockRedis): { redis: Redis; befehle: () => number } {
  let befehle = 0;
  const proxy = new Proxy(inner, {
    get(target, prop, recv) {
      const wert = Reflect.get(target, prop, recv) as unknown;
      if (typeof wert !== 'function' || typeof prop !== 'string' || prop.startsWith('_')) return wert;
      const fn = wert as (...a: unknown[]) => unknown;
      if (prop === 'scanStream') {
        return (opts: { match: string; count?: number }) => {
          befehle += SCAN_SEITEN;
          const aus = new EventEmitter();
          setTimeout(() => {
            const innen = fn.call(target, opts) as EventEmitter;
            innen.on('data', (d) => aus.emit('data', d));
            innen.on('end', () => aus.emit('end'));
            innen.on('error', (e) => aus.emit('error', e));
          }, RUNDE * SCAN_SEITEN);
          return aus;
        };
      }
      if (prop === 'pipeline') {
        return () => {
          const p = fn.call(target) as { exec: () => Promise<unknown> };
          const exec = p.exec.bind(p);
          p.exec = async () => { befehle++; await schlafe(RUNDE); return exec(); };
          return p;
        };
      }
      return async (...a: unknown[]) => {
        befehle++;
        await schlafe(RUNDE);
        return fn.apply(target, a);
      };
    },
  });
  return { redis: proxy as unknown as Redis, befehle: () => befehle };
}

const apiFetch = (async (pfad: string) => {
  await schlafe(API_MS);
  if (pfad.endsWith('/memory')) return { total_recall_count: 3, recall_limit: -1 };
  throw new Error('kein Netz im Test');
}) as unknown as ApiFetch;

const jetzt = Date.now();
const vor = (stunden: number) => new Date(jetzt - stunden * 3_600_000).toISOString();

async function befuelle(m: MockRedis): Promise<void> {
  const themen = [
    'db:deadlock-40p01-sortiert-sperren', 'deploy:migration-vor-rollout', 'auth:token-im-kopf',
    'ci:vitest-timeout', 'docker:arg-bricht-cache', 'api:limit-120-je-ip', 'web:hydration-418',
    'redis:scan-count-5000', 'mcp:start-ohne-browser', 'go:context-abbruch',
  ];
  for (const [i, t] of themen.entries()) {
    await m.set(`cachly:lesson:best:${t}`, JSON.stringify({
      topic: t, outcome: i % 4 === 3 ? 'failure' : 'success',
      what_worked: `Loesung fuer ${t}: konkreter Schritt mit Befehl und Datei.`,
      severity: 'major', recall_count: i, ts: vor(i + 1), verified_at: vor(i + 1), confidence: 1, tags: [t.split(':')[0]],
    }));
  }
  await m.set('cachly:ctx:notiz:eins', 'eine Notiz');
  await m.set('cachly:session:last', JSON.stringify({ summary: 'Zahlungen gebaut', ts: vor(3) }));
  await m.set('cachly:session:handoff', JSON.stringify({ ts: vor(1), completed_tasks: ['a'], remaining_tasks: ['b'] }));
  await m.set('cachly:ckg:conflict:db', JSON.stringify({ topic: 'db:deadlock-40p01-sortiert-sperren', fix_confidence: 0.9, fix_trials: 4 }));
}

/** Misst einen Aufruf. `warm`: derselbe Aufruf lief vorher schon einmal (Bestaende gebaut, Grenze gemerkt). */
async function miss(werkzeug: string, args: Record<string, unknown>, warm = false): Promise<{ runden: number; ms: number; befehle: number; antwort: string }> {
  const m = new MockRedis();
  await befuelle(m);
  const { redis, befehle } = mitLaufzeit(m);
  if (warm) await handleBrainTool(werkzeug, args, async () => redis, apiFetch);
  const vorher = befehle();
  let ms = 0;
  let antwort: unknown;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    let fertig = false;
    const lauf = handleBrainTool(werkzeug, args, async () => redis, apiFetch).finally(() => { fertig = true; });
    lauf.catch(() => { /* kommt unten beim await */ });
    for (;;) {
      // Erst alles abarbeiten, was ohne Uhr weiterlaeuft (auch Dateizugriffe), dann die Uhr stellen.
      for (let i = 0; i < 20 && !fertig; i++) await new Promise<void>((r) => setImmediate(r));
      if (fertig) break;
      await vi.advanceTimersByTimeAsync(1);
      ms++;
    }
    antwort = await lauf;
  } finally {
    vi.useRealTimers();
  }
  return { runden: ms / RUNDE, ms, befehle: befehle() - vorher, antwort: String(antwort ?? '') };
}

describe('Netzrunden nacheinander (feste Laufzeit je Befehl)', () => {
  it('session_start: unabhaengige Abfragen laufen gleichzeitig, das Briefing bleibt gleich', async () => {
    const r = await miss('session_start', { instance_id: 'netz-runden-start-1', author: 'alice' });
    console.log(`[netzrunden] session_start ${r.ms.toFixed(0)} ms = ${r.runden.toFixed(1)} Runden, ${r.befehle} Befehle`);
    expect(r.antwort).toContain('Session Briefing');
    expect(r.antwort).toContain('Handoff from previous window');
    expect(r.antwort).toContain('Active belief conflicts (1)');
    expect(r.runden).toBeLessThanOrEqual(12);
  });

  it('smart_recall: Gruppen, Rolle und Wortbestand warten nicht aufeinander', async () => {
    const r = await miss('smart_recall', { instance_id: 'netz-runden-recall-1', query: 'deadlock 40P01 beim Sperren', author: 'alice' });
    console.log(`[netzrunden] smart_recall ${r.ms.toFixed(0)} ms = ${r.runden.toFixed(1)} Runden, ${r.befehle} Befehle`);
    expect(r.antwort).toContain('db:deadlock-40p01-sortiert-sperren');
    expect(r.runden).toBeLessThanOrEqual(12);
  });

  it('smart_recall warm (zweiter Aufruf): der Wortbestand wird nur einmal geprueft', async () => {
    const r = await miss('smart_recall', { instance_id: 'netz-runden-recall-2', query: 'deadlock 40P01 beim Sperren', author: 'alice' }, true);
    console.log(`[netzrunden] smart_recall warm ${r.ms.toFixed(0)} ms = ${r.runden.toFixed(1)} Runden, ${r.befehle} Befehle`);
    expect(r.antwort).toContain('db:deadlock-40p01-sortiert-sperren');
    expect(r.runden).toBeLessThanOrEqual(6);
  });
});
