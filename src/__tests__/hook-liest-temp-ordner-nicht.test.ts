/**
 * Kein Hook-Lauf durchsucht den ganzen Temp-Ordner, solange jemand wartet (27.12.2026).
 *
 * Befund aus der CI: Auf einem Rechner mit sehr vielen Dateien in /tmp dauerte jeder Sitzungsstart
 * rund 2,5 s laenger. Zwei Aufraeumer lasen bei jedem Start den ganzen Ordner (nachgestellt mit
 * 400.000 Eintraegen: 1,1 s). Aufgeraeumt wird jetzt im Nebenlauf, auf den niemand wartet.
 *
 * Der Test zaehlt statt zu messen: eine Zeitgrenze sagt auf einem kleinen /tmp nichts.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const gelesen = vi.hoisted(() => [] as string[]);
vi.mock('node:fs', async (original) => {
  const echt = await original<typeof import('node:fs')>();
  const readdirSync = ((pfad: string, ...rest: unknown[]) => {
    gelesen.push(String(pfad));
    return (echt.readdirSync as (...a: unknown[]) => unknown)(pfad, ...rest);
  }) as typeof echt.readdirSync;
  return { ...echt, readdirSync, default: { ...echt, readdirSync } };
});
vi.mock('../ambient-ledger.js', async (original) => {
  const echt = await original<typeof import('../ambient-ledger.js')>();
  return { ...echt, appendLedgerEntry: async () => {}, reportLedgerEntry: () => Promise.resolve() };
});

const { mkdtempSync, rmSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { hookAntwort } = await import('../ambient-hook.js');
const { hookUmfeld } = await import('../hook-zugang.js');
const { ANTIGRAVITY_FLAG, raeumeAblagen } = await import('../antigravity-hook.js');

// Ein eigener Temp-Ordner je Test, der danach verschwindet: Reste von Tests fuellen den des CI-Rechners.
const vorherTmp = process.env.TMPDIR;
let heim = '';
beforeEach(() => {
  heim = mkdtempSync(join(tmpdir(), 'cachly-temp-lesen-'));
  process.env.TMPDIR = heim;
  gelesen.length = 0;
});
afterEach(() => {
  if (vorherTmp === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = vorherTmp;
  rmSync(heim, { recursive: true, force: true });
});

const fetchFn = (async (url: string | URL) => (String(url).endsWith('/export')
  ? new Response(JSON.stringify({ lessons: [JSON.stringify({ topic: 'rule:a-b', tags: ['rule'], what_worked: 'Nur ueber das Skript.', ts: '2026-12-26T08:00:00Z' })] }))
  : new Response(JSON.stringify({ pool: 1, complete: true, hits: [{ id: 'w1', level: 'org', title: 'T', text: 'X', score: 1, fits: true }] })))) as unknown as typeof fetch;

describe('kein Hook-Lauf liest den ganzen Temp-Ordner', () => {
  const claude = (e: string, extra: object = {}) => [[e], { hook_event_name: e, session_id: 's', ...extra }] as const;
  const agy = (e: string, extra: object = {}) => [[e, ANTIGRAVITY_FLAG], { hookEventName: e, conversationId: 'c', ...extra }] as const;

  it.each([
    ['Claude Code, Start', claude('SessionStart', { source: 'startup' })],
    ['Claude Code, nach dem Verdichten', claude('SessionStart', { source: 'compact' })],
    ['Claude Code, Prompt', claude('UserPromptSubmit', { prompt: 'Wie starte ich den Deploy auf dem Server?' })],
    ['Antigravity, Start', agy('SessionStart')],
    ['Antigravity, Prompt', agy('PreInvocation', { lastUserInput: 'Wie starte ich den Deploy auf dem Server?' })],
  ])('%s', async (_, [args, nutzlast]) => {
    const aus = await hookAntwort({
      args: [...args], raw: JSON.stringify({ ...nutzlast, cwd: heim }), apiUrl: 'http://api.invalid', fetchFn, keineInstanzAufloesung: true,
      // Ohne Postfach: es raeumt einmal je Sitzung selbst auf (postfach.ts, raeumeAlteLeser).
      umfeld: hookUmfeld({ HOME: heim, USERPROFILE: heim, CLAUDE_PROJECT_DIR: heim, CACHLY_JWT: 'cky_x', CACHLY_BRAIN_INSTANCE_ID: 'temp-lesen', CACHLY_POSTFACH: '0' }),
    });
    expect(aus.length, 'der Lauf hat wirklich etwas geliefert').toBeGreaterThan(20);
    expect(gelesen.filter((p) => p === tmpdir())).toEqual([]);
  });

  it('Gegenprobe: der Aufraeumer selbst wird gezaehlt', () => {
    raeumeAblagen();
    expect(gelesen).toContain(tmpdir());
  });
});
