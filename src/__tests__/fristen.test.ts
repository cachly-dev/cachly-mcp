/**
 * Fristen oben im Briefing (02.12.2026): in 5 Tagen steht oben,
 * in 60 Tagen und ohne Datum nicht, ein vergangenes Datum steht oben.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import type { Redis } from 'ioredis';
import { MockRedis } from './redis-mock.js';
import { handleBrainTool } from '../handlers/brain.js';
import { fristZeilen, fristHinweis, fristAuszug, fristGilt, normalisiereFrist, FRIST_VORLAUF_TAGE } from '../fristen.js';

const tage = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const lektion = (topic: string, extra: Record<string, unknown> = {}) => ({
  topic, outcome: 'success', severity: 'major', ts: '2026-11-20T09:00:00Z',
  what_worked: `Fakt zu ${topic}.`, tags: [], ...extra,
});

describe('fristZeilen', () => {
  const jetzt = new Date('2026-11-21T10:00:00Z');
  it('5 Tage: steht drin, mit Datum und "in 5 days"', () => {
    const z = fristZeilen([{ topic: 'npm:token', laeuft_ab: '2026-11-26' }], jetzt).join('\n');
    expect(z).toContain('npm:token');
    expect(z).toContain('26.11.2026');
    expect(z).toContain('in 5 days');
  });
  it('60 Tage und ohne Datum: leer', () => {
    expect(fristZeilen([{ topic: 'a', laeuft_ab: '2027-01-20' }, { topic: 'b' }], jetzt)).toEqual([]);
  });
  it('vorbei: steht drin', () => {
    expect(fristZeilen([{ topic: 'alt', laeuft_ab: '2026-11-18' }], jetzt).join('\n')).toContain('3 days ago');
  });
  it('sortiert nach Dringlichkeit; kaputtes Datum wird ignoriert', () => {
    const z = fristZeilen([
      { topic: 'spaeter', laeuft_ab: '2026-12-10' }, { topic: 'zuerst', laeuft_ab: '2026-11-22' }, { topic: 'x', laeuft_ab: 'quatsch' },
    ], jetzt).join('\n');
    expect(z.indexOf('zuerst')).toBeLessThan(z.indexOf('spaeter'));
    expect(z).not.toContain('`x`');
  });
  it('normalisiereFrist', () => {
    expect(normalisiereFrist('2026-11-26T23:00:00Z')).toBe('2026-11-26');
    expect(normalisiereFrist('nope')).toBeNull();
  });
});

// Karte rm_mx5qp38e_g61x, Luecken 2 bis 4 (11.12.2026).
describe('Fristen: Grenze, Auszug, abgeloeste Fassungen', () => {
  const jetzt = new Date('2026-11-21T10:00:00Z');
  const am = (n: number) => new Date(Date.UTC(2026, 10, 21 + n)).toISOString().slice(0, 10);

  it(`Grenze: ${FRIST_VORLAUF_TAGE - 1} und ${FRIST_VORLAUF_TAGE} Tage stehen drin, ${FRIST_VORLAUF_TAGE + 1} nicht`, () => {
    const z = fristZeilen([
      { topic: 'neunundzwanzig', laeuft_ab: am(FRIST_VORLAUF_TAGE - 1) },
      { topic: 'dreissig', laeuft_ab: am(FRIST_VORLAUF_TAGE) },
      { topic: 'einunddreissig', laeuft_ab: am(FRIST_VORLAUF_TAGE + 1) },
    ], jetzt).join('\n');
    expect(z).toContain('`neunundzwanzig`');
    expect(z).toContain('`dreissig`');
    expect(z).not.toContain('`einunddreissig`');
    expect(z).toContain(`in ${FRIST_VORLAUF_TAGE} days`);
  });

  it('der Anfang von what_worked steht in der Zeile, lange Texte gekuerzt', () => {
    const lang = 'NPM-TOKEN ROTIEREN: neues Granular Token mit 90 Tagen anlegen und als NPM_TOKEN im Repo hinterlegen, danach den Veroeffentlichen-Lauf neu starten.';
    const z = fristZeilen([{ topic: 'npm:token', laeuft_ab: am(5), what_worked: lang }], jetzt).join('\n');
    expect(z).toContain(': NPM-TOKEN ROTIEREN: neues Granular Token');
    expect(z).not.toContain('Lauf neu starten');
    expect(z).toContain('…');
    expect(fristAuszug(lang).length).toBeLessThanOrEqual(102);
    expect(fristAuszug('Kurz.')).toBe('Kurz.');
  });

  it('abgeloeste Fassung (ersetzt_durch) und vergangenes gilt_bis zaehlen nicht', () => {
    const z = fristZeilen([
      { topic: 'npm:alt', laeuft_ab: am(5), ersetzt_durch: 'npm:neu', gilt_bis: '2026-11-20T08:00:00Z' },
      { topic: 'cert:vorbei', laeuft_ab: am(3), gilt_bis: '2026-11-01' },
      { topic: 'npm:neu', laeuft_ab: am(5) },
      { topic: 'cert:gilt-noch', laeuft_ab: am(4), gilt_bis: '2027-01-01' },
    ], jetzt).join('\n');
    expect(z).not.toContain('`npm:alt`');
    expect(z).not.toContain('`cert:vorbei`');
    expect(z).toContain('`npm:neu`');
    expect(z).toContain('`cert:gilt-noch`');
    expect(z).toContain('Deadlines (2)');
    expect(fristGilt({ topic: 'x', gilt_bis: 'kein datum' }, jetzt)).toBe(true);
  });

  it('fristHinweis: faellig, vorbei, zu weit weg, abgeloest', () => {
    expect(fristHinweis({ topic: 'a', laeuft_ab: am(5) }, jetzt)).toContain('expires on 26.11.2026 (in 5 days)');
    expect(fristHinweis({ topic: 'a', laeuft_ab: am(-2) }, jetzt)).toContain('DEADLINE PASSED');
    expect(fristHinweis({ topic: 'a', laeuft_ab: am(FRIST_VORLAUF_TAGE + 1) }, jetzt)).toBe('');
    expect(fristHinweis({ topic: 'a', laeuft_ab: am(5), ersetzt_durch: 'b' }, jetzt)).toBe('');
    expect(fristHinweis({ topic: 'a' }, jetzt)).toBe('');
  });
});

describe('session_start / learn_from_attempts mit laeuft_ab', () => {
  let redis: MockRedis;
  const getConn = async () => redis as unknown as Redis;
  const api = async <T>(): Promise<T> => ({ ok: false, status: 503, json: async () => ({}) }) as unknown as T;
  const briefing = async (focus = '') =>
    String(await handleBrainTool('session_start', { instance_id: 'i1', focus }, getConn, api));

  beforeEach(async () => {
    redis = new MockRedis();
    await redis.set('cachly:session:last', JSON.stringify({ summary: 'frueher', ts: new Date().toISOString(), files_changed: [] }));
    await redis.set('cachly:lesson:best:npm:token', JSON.stringify(lektion('npm:token', { laeuft_ab: tage(5) })));
    await redis.set('cachly:lesson:best:cert:spaet', JSON.stringify(lektion('cert:spaet', { laeuft_ab: tage(60) })));
    await redis.set('cachly:lesson:best:ohne:datum', JSON.stringify(lektion('ohne:datum')));
  });

  it('Frist in 5 Tagen steht ganz oben, unabhaengig vom Fokus', async () => {
    const aus = await briefing('etwas-ganz-anderes');
    expect(aus).toContain('Deadline: `npm:token`');
    expect(aus.indexOf('Deadlines')).toBeLessThan(80);
  });
  it('60 Tage und ohne Datum stehen nicht im Fristblock', async () => {
    const aus = await briefing();
    expect(aus).not.toContain('Deadline: `cert:spaet`');
    expect(aus).not.toContain('Deadline: `ohne:datum`');
  });
  it('learn_from_attempts speichert laeuft_ab, behaelt es beim Update und meldet ein unlesbares Datum', async () => {
    const lerne = async (a: Record<string, unknown>) =>
      String(await handleBrainTool('learn_from_attempts', { instance_id: 'i1', outcome: 'success', topic: 'npm:neu', ...a }, getConn, api as never));
    const d = tage(10);
    expect(await lerne({ what_worked: 'Token gilt 90 Tage.', laeuft_ab: d })).toContain('Deadline stored');
    expect(JSON.parse((await redis.get('cachly:lesson:best:npm:neu'))!).laeuft_ab).toBe(d);
    await lerne({ what_worked: 'Token gilt 90 Tage, Rotation per Skript.', grund: 'Rotation ergaenzt' });
    expect(JSON.parse((await redis.get('cachly:lesson:best:npm:neu'))!).laeuft_ab).toBe(d);
    expect(await lerne({ what_worked: 'Token gilt 90 Tage, Rotation per Skript v2.', grund: 'x', laeuft_ab: 'bald' })).toContain('laeuft_ab not stored');
  });
  it('recall_best_solution zeigt die faellige Frist, die ferne nicht', async () => {
    const lies = async (topic: string) =>
      String(await handleBrainTool('recall_best_solution', { instance_id: 'i1', topic }, getConn, api));
    expect(await lies('npm:token')).toContain('Deadline:** expires on');
    expect(await lies('cert:spaet')).not.toContain('Deadline');
  });
  it('smart_recall nennt die faellige Frist ueber den Treffern, die ferne nicht', async () => {
    await redis.set('cachly:lesson:best:xyzzy:token', JSON.stringify(lektion('xyzzy:token', { what_worked: 'Das xyzzy-Token rotieren.', laeuft_ab: tage(3) })));
    await redis.set('cachly:lesson:best:xyzzy:zert', JSON.stringify(lektion('xyzzy:zert', { what_worked: 'Das xyzzy-Zertifikat erneuern.', laeuft_ab: tage(90) })));
    const suche = String(await handleBrainTool('smart_recall', { instance_id: 'i1', query: 'xyzzy token zertifikat' }, getConn, api));
    expect(suche).toContain('⏰ `xyzzy:token`: **Deadline:** expires on');
    expect(suche).not.toContain('`xyzzy:zert`: **Deadline');
  });
  it('Fristblock im Briefing traegt den Anfang von what_worked', async () => {
    expect(await briefing()).toContain('Deadline: `npm:token`');
    expect(await briefing()).toContain(': Fakt zu npm:token.');
  });
});
