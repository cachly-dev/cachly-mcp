/**
 * KI-Postfach Stufe 3, Welle B: Post ist Post (postfach-thema.ts, BAUPLAN E7).
 *
 * Ausgangslage, gemessen am 03.12.2026 am Haus-Brain (scripts/postfach-ist-messung.mjs):
 * 8 Postfach-Lektionen im session_start-Briefing bei neutralem Fokus, 4 davon an
 * ein anderes Werkzeug. Abnahme B2: 0 Lektionen, genau 1 Postfach-Zeile.
 * Abnahme B5: 0 Postfach-Lektionen im Lektionsblock des Hooks.
 * Ausnahme E7: wer selbst nach inbox: fragt, bekommt die Post (Gegenprobe:
 * ohne Filter stuende sie da). Alle Texte sind erfunden.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Redis } from 'ioredis';
import { MockRedis } from './redis-mock.js';
import { handleBrainTool } from '../handlers/brain.js';
import { setzeClientKennung } from '../herkunft.js';
import { Einblendbestand } from '../einblendung-kern.js';
import { BRIEFING_POST_FENSTER_MS, fragtNachPost, istPostfachThema, postfachZeile } from '../postfach-thema.js';

const vor = (min: number) => new Date(Date.now() - min * 60_000).toISOString();

const FACH = [
  { topic: 'deploy:api-node-1', outcome: 'success', severity: 'major', author: 'priya', ts: vor(300), what_worked: 'DEPLOY THE API WITH docker compose up -d api api-2 ON node-1, then curl /health.', tags: ['deploy'] },
  { topic: 'ci:drift-guard', outcome: 'success', severity: 'minor', author: 'alex', ts: vor(400), what_worked: 'RUN npm run docs-atlas:write AFTER EVERY tools.ts CHANGE, the drift guard compares the atlas.', tags: ['ci'] },
];
const POST = [
  { topic: 'inbox:claude:2026-12-03-deploy-pruefen', outcome: 'success', severity: 'minor', author: 'antigravity', ts: vor(30), what_worked: 'BITTE deploy der api auf node-1 pruefen, deploy pipeline haengt.', tags: ['for-claude', 'from-antigravity'] },
  { topic: 'inbox:claude:2026-12-03-tests-rot', outcome: 'success', severity: 'minor', author: 'cursor', ts: vor(90), what_worked: 'BITTE Tests fuer den deploy ansehen.', tags: ['for-claude', 'from-cursor'] },
  { topic: 'inbox:antigravity:2026-12-03-antwort', outcome: 'success', severity: 'minor', author: 'claude', ts: vor(60), what_worked: 'Antwort: deploy laeuft wieder.', tags: ['for-antigravity', 'from-claude'] },
];

describe('postfach-thema', () => {
  it('erkennt Post am Topic, nicht am Text', () => {
    expect(istPostfachThema('inbox:claude:2026-12-03-x')).toBe(true);
    expect(istPostfachThema(' INBOX:cursor:x')).toBe(true);
    expect(istPostfachThema('regel:ki-postfach-inbox-empfaenger')).toBe(false);
    expect(istPostfachThema(undefined)).toBe(false);
  });

  it('ausdruecklicher Zugriff: nur wer inbox: selbst schreibt', () => {
    expect(fragtNachPost('inbox:claude')).toBe(true);
    expect(fragtNachPost('lies inbox:claude bitte')).toBe(true);
    expect(fragtNachPost('wie funktioniert die inbox')).toBe(false);
    expect(fragtNachPost('myinbox:x')).toBe(false);
  });

  it('genau eine Zeile, nur Post an den Namen aus 24 h; ohne Post keine', () => {
    const jetzt = Date.now();
    const alt = { topic: 'inbox:claude:2026-11-30-alt', ts: new Date(jetzt - BRIEFING_POST_FENSTER_MS - 60_000).toISOString() };
    expect(postfachZeile([...POST, alt], 'claude', jetzt)).toEqual([
      '📬 2 inbox messages for claude in the last 24 h · read: agent_inbox(action="read")', '',
    ]);
    expect(postfachZeile(POST, '', jetzt)[0]).toContain('3 inbox messages in the last 24 h');
    expect(postfachZeile(POST, 'grok', jetzt)).toEqual([]);
  });
});

describe('session_start: Post steht nicht im Briefing (B2)', () => {
  let redis: MockRedis;
  const getConn = async () => redis as unknown as Redis;
  const noopApiFetch = async <T>(): Promise<T> => ({ ok: false, status: 503, json: async () => ({}) }) as unknown as T;
  const briefing = async (focus = '') =>
    String(await handleBrainTool('session_start', { instance_id: 'i1', author: 'lena', focus }, getConn, noopApiFetch));

  beforeEach(async () => {
    redis = new MockRedis();
    await redis.set('cachly:session:last', JSON.stringify({ summary: 'frueher', ts: new Date().toISOString(), files_changed: [] }));
    for (const l of [...FACH, ...POST]) await redis.set(`cachly:lesson:best:${l.topic}`, JSON.stringify(l));
    setzeClientKennung('claude-code', '2.1.0');
  });
  afterEach(() => setzeClientKennung('', ''));

  it('neutraler Fokus: 0 Postfach-Lektionen, genau 1 Postfach-Zeile, Fachwissen bleibt', async () => {
    const aus = await briefing('deploy the api');
    expect(aus.match(/inbox:/g)).toBeNull();
    expect(aus.split('\n').filter((z) => z.startsWith('📬'))).toEqual([
      '📬 2 inbox messages for claude in the last 24 h · read: agent_inbox(action="read")',
    ]);
    expect(aus).toContain('deploy:api-node-1');
    expect(aus).not.toContain('BITTE');
  });

  it('GEGENPROBE: fragt der Fokus nach inbox:, steht die Post da (E7)', async () => {
    const aus = await briefing('inbox:claude');
    expect(aus).toContain('inbox:claude:2026-12-03-deploy-pruefen');
    expect(aus.split('\n').filter((z) => z.startsWith('📬'))).toEqual([]);
  });

  it('ohne Post an mich: keine Zeile, auch wenn andere Post da ist', async () => {
    for (const l of POST.slice(0, 2)) await redis.del(`cachly:lesson:best:${l.topic}`);
    const aus = await briefing('deploy');
    expect(aus).not.toContain('📬');
    expect(aus.match(/inbox:/g)).toBeNull();
  });

  it('session_start_summary: Post nur mit Fokus auf inbox:', async () => {
    const fach = String(await handleBrainTool('session_start_summary', { instance_id: 'i1', focus: 'deploy' }, getConn, noopApiFetch));
    expect(fach.match(/inbox:/g)).toBeNull();
    const post = String(await handleBrainTool('session_start_summary', { instance_id: 'i1', focus: 'inbox:claude deploy' }, getConn, noopApiFetch));
    expect(post).toContain('inbox:claude:');
  });
});

describe('smart_recall: Post nur bei ausdruecklicher Frage (B1, B3)', () => {
  let redis: MockRedis;
  const getConn = async () => redis as unknown as Redis;
  const noopApiFetch = async <T>(): Promise<T> => ({ ok: false, status: 503, json: async () => ({}) }) as unknown as T;
  const recall = async (query: string) =>
    String(await handleBrainTool('smart_recall', { instance_id: 'i1', query }, getConn, noopApiFetch));

  beforeEach(async () => {
    redis = new MockRedis();
    for (const l of [...FACH, ...POST]) await redis.set(`cachly:lesson:best:${l.topic}`, JSON.stringify(l));
  });

  it('Fachfrage: keine Post unter den Treffern, Fachwissen da', async () => {
    const aus = await recall('deploy pipeline haengt api node-1');
    expect(aus).toContain('deploy:api-node-1');
    expect(aus.match(/inbox:/g)).toBeNull();
  });

  it('GEGENPROBE: Frage mit inbox: liefert die Post wie vorher (E7)', async () => {
    const aus = await recall('inbox:claude deploy pipeline');
    expect(aus).toContain('inbox:claude:2026-12-03-deploy-pruefen');
  });
});

describe('Einblendung: Post nie im Lektionsblock (B5)', () => {
  it('der Bestand des Hooks enthaelt keine Post, auch wenn sie am besten passt', () => {
    const bestand = new Einblendbestand([...FACH, ...POST]);
    expect(bestand.groesse).toBe(2);
    const topics = bestand.sortiere('deploy pipeline haengt, bitte pruefen').map((b) => String(b.lektion.topic));
    expect(topics.some((t) => t.startsWith('inbox:'))).toBe(false);
  });
});
