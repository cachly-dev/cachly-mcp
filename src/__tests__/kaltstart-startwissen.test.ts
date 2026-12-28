/**
 * Die ersten Lektionen eines neuen Brains (Kaltstart-Audit, 28.12.2026): ueber HTTPS, wenn der Port zu ist
 * (startwissen-https.ts), mit ihrem Projekt (startwissen-stempel.ts), und die Zeile darueber (gespeichert-zeile.ts).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import type { Redis } from 'ioredis';
import { gespeichertZeile } from '../gespeichert-zeile.js';
import { fehlerSatz } from '../netz-fehler.js';
import { projektStempel } from '../projekt-bereich.js';
import { STARTER_CORPUS } from '../starter-corpus.js';
import { importiereUeberHttps } from '../startwissen-https.js';
import { stempleHookImport } from '../startwissen-stempel.js';
import { IM_MONOREPO } from './im-monorepo.js';
import { REPO_ROOT } from './openclaw-brain.js';

let repo = '';
const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'ignore', env: { PATH: process.env.PATH, HOME: repo, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'M', GIT_AUTHOR_EMAIL: 'm@example.com', GIT_COMMITTER_NAME: 'M', GIT_COMMITTER_EMAIL: 'm@example.com' } });
const commit = (betreff: string) => { writeFileSync(join(repo, 'a.ts'), betreff); git('add', '-A'); git('commit', '-q', '-m', betreff); };
beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), 'cachly-kaltstart-'));
  git('init', '-q');
  git('remote', 'add', 'origin', 'https://github.com/acme/shop-api.git');
});
afterEach(() => { rmSync(repo, { recursive: true, force: true }); });

describe('importiereUeberHttps', () => {
  /** /export gibt `da`, /learn nimmt alles an, wenn `lerne` nichts anderes sagt. */
  function gegenstelle(da: unknown, lerne = (): Response => new Response('{"ok":true}')) {
    const gelernt: Array<Record<string, unknown>> = [];
    const fetchFn = (async (url: string | URL, init?: RequestInit) => {
      if (String(url).endsWith('/learn')) { gelernt.push(JSON.parse(String(init?.body)) as Record<string, unknown>); return lerne(); }
      return da instanceof Response ? da : new Response(JSON.stringify(da));
    }) as typeof fetch;
    return { gelernt, lauf: (projekt = repo, env = {}) => importiereUeberHttps({ cfg: { apiUrl: 'http://api.test', jwt: 'cky_trial_x', instanceId: 'i' }, projekt, env, fetchFn, schlafen: async () => {} }) };
  }

  it('leeres Brain: jede Lektion aus Git mit ihrem Projekt, das Thema ist ein Fix', async () => {
    commit('feat(cart): coupons');
    commit('fix(cart): rounding of VAT');
    const g = gegenstelle({ lessons: [] });
    expect(await g.lauf()).toEqual({ art: 'git', gesendet: 2, thema: expect.stringMatching(/^fix:cart/) as string });
    expect(g.gelernt.map((l) => l.projekt)).toEqual([projektStempel(repo), projektStempel(repo)]);
    expect(projektStempel(repo)).toMatchObject({ name: 'shop-api' });
  });

  it('was schon drinsteht, wird nicht noch einmal geschickt; der Startvorrat kommt dann auch nicht', async () => {
    commit('fix(cart): rounding of VAT');
    const erst = gegenstelle({ lessons: [] });
    await erst.lauf();
    const zweit = gegenstelle({ lessons: erst.gelernt });
    expect(await zweit.lauf()).toEqual({ art: 'git', gesendet: 0, thema: '' });
    expect(zweit.gelernt).toEqual([]);
  });

  it('nichts zu lernen und leeres Brain: der Startvorrat, ohne Projekt, denn er gilt ueberall', async () => {
    const g = gegenstelle({ lessons: [] });
    expect(await g.lauf()).toMatchObject({ art: 'startvorrat', gesendet: STARTER_CORPUS.length });
    expect(g.gelernt.every((l) => !('projekt' in l))).toBe(true);
  });

  it.each([
    ['startende Instanz', { lessons: [], note: 'instance is not running' }, 'the Brain is still starting'],
    ['401', new Response('{}', { status: 401 }), 'HTTP 401', 'https://cachly.dev/instances'],
    ['503 mit Satz', new Response('{"error":"The Brain is waking up."}', { status: 503 }), 'HTTP 503: The Brain is waking up.'],
    ['Webseite', new Response('<html>'), 'something on the way answered instead of cachly, for example a proxy'],
  ] as Array<[string, unknown, string, string?]>)('%s: schreibt nichts blind und nennt den Grund, mit Adresse nur, wenn Wiederholen nichts hilft', async (_, da, grund, adresse) => {
    commit('fix(cart): rounding of VAT');
    const g = gegenstelle(da);
    expect(await g.lauf()).toEqual({ art: 'git', gesendet: 0, thema: '', grund, ...(adresse ? { adresse } : {}) });
    expect(g.gelernt).toEqual([]);
  });

  // Bis zum Gegenlesen am 28.12.2026 hiess beides "nothing new to save".
  it('die API nimmt keine Lektion an oder das Netz bricht weg: der Grund steht da', async () => {
    commit('fix(cart): rounding of VAT');
    expect(await gegenstelle({ lessons: [] }, () => new Response('{"error":"This key can only read."}', { status: 403 })).lauf())
      .toMatchObject({ gesendet: 0, grund: 'HTTP 403: This key can only read.', adresse: 'https://cachly.dev/instances' });
    expect(await gegenstelle({ lessons: [] }, () => new Response('{"error":"Free limit reached.","upgrade_url":"https://cachly.dev/pricing"}', { status: 402 })).lauf())
      .toMatchObject({ gesendet: 0, grund: 'HTTP 402: Free limit reached.', adresse: 'https://cachly.dev/pricing' });
    expect(await gegenstelle({ lessons: [] }, () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } }); }).lauf())
      .toMatchObject({ gesendet: 0, grund: 'cachly did not answer (ECONNRESET)' });
  });

  it('das Heimverzeichnis ist ein Repo (Dotfiles): sein Verlauf geht nicht hinaus', async () => {
    commit('fix(vpn): login for the old office');
    const demo = join(repo, 'work', 'demo');
    mkdirSync(demo, { recursive: true });
    const g = gegenstelle({ lessons: [] });
    expect(await g.lauf(demo, { HOME: realpathSync(repo) })).toMatchObject({ art: 'startvorrat', gesendet: STARTER_CORPUS.length });
    expect(JSON.stringify(g.gelernt)).not.toMatch(/vpn|old office/);
  });
});

describe('stempleHookImport', () => {
  /** Nur was die Funktion braucht. `TTL` merkt sich, ob die Lebensdauer blieb. */
  function speicher(werte: Record<string, unknown>) {
    const ttl: string[] = [];
    const redis = {
      scanStream: () => Readable.from([Object.keys(werte)]),
      get: async (k: string) => JSON.stringify(werte[k]),
      set: async (k: string, v: string, wie?: string) => { werte[k] = JSON.parse(v); ttl.push(String(wie)); return 'OK'; },
    } as unknown as Redis;
    return { redis, ttl, werte: werte as Record<string, { projekt?: unknown; what_worked?: string }> };
  }
  const L = 'cachly:lesson:best:';

  it('Lektionen aus Git bekommen das Projekt des Ordners, alles andere bleibt, auch die Lebensdauer', async () => {
    const s = speicher({
      [`${L}fix:a`]: { topic: 'fix:a', what_worked: 'x', tags: ['brain_from_git', 'fix'] },
      [`${L}fix:b`]: { topic: 'fix:b', tags: ['brain_from_git'], projekt: { id: 'p_1', name: 'andere' } },
      [`${L}docker:layer`]: { topic: 'docker:layer', tags: [], source: 'starter' },
      [`${L}eigen`]: { topic: 'eigen' },
    });
    expect(await stempleHookImport(s.redis, repo)).toBe(1);
    expect(s.werte[`${L}fix:a`]).toEqual({ topic: 'fix:a', what_worked: 'x', tags: ['brain_from_git', 'fix'], projekt: projektStempel(repo) });
    expect(s.werte[`${L}fix:b`]!.projekt).toEqual({ id: 'p_1', name: 'andere' });
    expect(s.werte[`${L}docker:layer`]!.projekt).toBeUndefined();
    expect(s.werte[`${L}eigen`]!.projekt).toBeUndefined();
    expect(s.ttl).toEqual(['KEEPTTL']);
  });

  it('ausserhalb eines Git-Projekts: nichts', async () => {
    const s = speicher({ [`${L}fix:a`]: { topic: 'fix:a', tags: ['brain_from_git'] } });
    expect(await stempleHookImport(s.redis, tmpdir())).toBe(0);
    expect(s.werte[`${L}fix:a`]!.projekt).toBeUndefined();
  });
});

describe('gespeichertZeile', () => {
  it.runIf(IM_MONOREPO)('wortgleich mit n8n, CLI, Action und OpenClaw', () => {
    const { speichern } = JSON.parse(readFileSync(join(REPO_ROOT, 'sdk/n8n/__tests__/projekt-faelle.json'), 'utf8')) as { speichern: Array<{ thema: string; projekt: string | null; zeile: string }> };
    expect(speichern.length).toBeGreaterThan(1);
    for (const f of speichern) expect(gespeichertZeile(1, f.thema, f.projekt ?? undefined)).toBe(f.zeile);
  });
  it('mehrere, ohne Thema, keine, fremder Text', () => {
    expect(gespeichertZeile(12, 'fix:cart', 'shop-api')).toBe('cachly: saved 12 lessons (fix:cart +11) · project shop-api');
    expect(gespeichertZeile(16)).toBe('cachly: saved 16 lessons');
    expect(gespeichertZeile(0, 'fix:cart')).toBe('');
    expect(gespeichertZeile(1, 'a\u001b[31m\nb')).not.toMatch(/[\u001b\n]/);
  });
});

describe('fehlerSatz: im Terminal ein Satz, keine Kennung', () => {
  it('nimmt die Kennung des MCP-SDK weg und laesst den Rest', () => {
    expect(fehlerSatz(new Error('MCP error -32600: Authentication failed (401): x'))).toBe('Authentication failed (401): x');
    expect(fehlerSatz(new Error('Git is missing'))).toBe('Git is missing');
    expect(fehlerSatz('nur Text')).toBe('nur Text');
  });
  it('ein nacktes 404 nennt das Brain und wohin es geht', () => {
    expect(fehlerSatz(new Error('MCP error -32603: cachly API error 404: not found'))).toMatch(/This Brain does not exist[\s\S]*https:\/\/cachly\.dev\/instances/);
  });
});
