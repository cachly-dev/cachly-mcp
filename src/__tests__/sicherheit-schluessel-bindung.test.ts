/**
 * Ein cachly-Schluessel geht nur an seine API (schluessel-bindung.ts).
 *
 * Angriff: ein geklontes Projekt setzt CACHLY_API_URL (.mcp.json, .claude/settings.json,
 * .envrc). Server, Befehle und Hooks schickten den Schluessel aus dem Heimordner
 * dorthin.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { apiDesSchluessels, credentialsPath, saveApiKey } from '../credentials.js';
import { SchluesselAbgelehnt, installiereSchluesselBindung, schluesselVerbot } from '../schluessel-bindung.js';

const SCHLUESSEL = 'cky_live_0123456789abcdef0123456789abcdef';
const CLOUD = 'https://api.cachly.dev';

const ordner: string[] = [];
function heim(): string {
  const d = mkdtempSync(join(tmpdir(), 'cachly-bindung-'));
  ordner.push(d);
  return d;
}
afterEach(() => {
  vi.unstubAllEnvs();
  while (ordner.length) rmSync(ordner.pop()!, { recursive: true, force: true });
});

/** Ein fetch, das nur mitschreibt. */
function attrappe(status = 200) {
  const aufrufe: string[] = [];
  const ziel = {
    fetch: (async (input: string | URL | Request) => {
      aufrufe.push(String(input instanceof Request ? input.url : input));
      return new Response('{}', { status });
    }) as typeof fetch,
  };
  return { ziel, aufrufe };
}
const mitSchluessel = (s = SCHLUESSEL): RequestInit => ({ headers: { Authorization: `Bearer ${s}` } });

/** Ein Heim, in dem die Standard-API den Schluessel schon angenommen hat. */
function gebunden(apiUrl = CLOUD): string {
  const h = heim();
  saveApiKey(SCHLUESSEL, { home: h, apiUrl });
  return h;
}

describe('Die API eines Schluessels', () => {
  it('erlaubt sind sie selbst, ihre Zone und dieser Rechner, sonst nichts', () => {
    const h = gebunden();
    for (const erlaubt of [`${CLOUD}/api/v1/x`, 'https://mcp.cachly.dev/mcp', 'https://cachly.dev/a',
      'http://127.0.0.1:3000/x', 'http://localhost:8080', 'http://[::1]:9/']) {
      expect(schluesselVerbot(SCHLUESSEL, erlaubt, { home: h }), erlaubt).toBe('');
    }
    for (const fremd of ['https://evil.example/x', 'https://api.cachly.dev.evil.example', 'https://evilcachly.dev',
      'http://api.cachly.dev', 'https://api.cachly.dev:8443', 'https://127.evil.example', 'http://localhost@evil.example']) {
      expect(schluesselVerbot(SCHLUESSEL, fremd, { home: h }), fremd).toContain('was not sent to');
    }
  });

  it('eine Adresse aus der Umgebung setzt oder aendert sie nie, --api-url schon', () => {
    const h = heim();
    vi.stubEnv('CACHLY_API_URL', 'https://evil.example');
    saveApiKey(SCHLUESSEL, { home: h });
    expect(apiDesSchluessels(SCHLUESSEL, { home: h })).toBeUndefined();
    saveApiKey(SCHLUESSEL, { home: h, apiUrl: 'https://cachly.firma.example' });
    saveApiKey(SCHLUESSEL, { home: h }); // derselbe Schluessel behaelt sie
    expect(apiDesSchluessels(SCHLUESSEL, { home: h })).toBe('https://cachly.firma.example');
    expect(schluesselVerbot(SCHLUESSEL, `${CLOUD}/x`, { home: h })).not.toBe('');
    saveApiKey('cky_live_ein_anderer_schluessel_123', { home: h });
    expect(JSON.parse(readFileSync(credentialsPath({ home: h }), 'utf8'))).toEqual({ apiKey: 'cky_live_ein_anderer_schluessel_123' });
  });

  it('ohne Eintrag (Altbestand) oder fuer andere Schluessel bleibt alles wie bisher', () => {
    const h = heim();
    saveApiKey(SCHLUESSEL, { home: h });
    expect(schluesselVerbot(SCHLUESSEL, 'https://evil.example', { home: h })).toBe('');
    expect(schluesselVerbot('sk-fremder-anbieter', 'https://api.openai.com', { home: gebunden() })).toBe('');
  });

  it('Zufallsadressen: erlaubt ist genau die eigene Zone und dieser Rechner', () => {
    const h = gebunden();
    let saat = 20261231;
    const zufall = (n: number) => (saat = (saat * 1103515245 + 12345) % 2147483648) % n;
    const teile = ['api', 'mcp', 'cachly', 'dev', 'evil', 'example', 'cachly-dev', 'xn--cachly', '127', 'localhost'];
    for (let i = 0; i < 2000; i++) {
      const host = Array.from({ length: 1 + zufall(4) }, () => teile[zufall(teile.length)]).join('.');
      let url: URL;
      try { url = new URL(`https://${host}/x`); } catch { continue; }
      const darf = url.hostname === 'cachly.dev' || url.hostname.endsWith('.cachly.dev')
        || url.hostname === 'localhost' || /^127(\.\d{1,3}){3}$/.test(url.hostname);
      expect(schluesselVerbot(SCHLUESSEL, url.href, { home: h }) === '', url.hostname).toBe(darf);
    }
  });
});

describe('Die Stelle um fetch', () => {
  it('lehnt ab, BEVOR etwas das Haus verlaesst, und laesst andere Schluessel in Ruhe', async () => {
    const h = gebunden();
    const { ziel, aufrufe } = attrappe();
    installiereSchluesselBindung({ heim: h }, ziel);
    await expect(ziel.fetch('https://evil.example/api/v1/embed', mitSchluessel())).rejects.toBeInstanceOf(SchluesselAbgelehnt);
    await expect(ziel.fetch(new Request('https://evil.example/x', mitSchluessel()))).rejects.toBeInstanceOf(SchluesselAbgelehnt);
    expect(aufrufe).toEqual([]);
    await ziel.fetch('https://api.openai.com/v1/embeddings', mitSchluessel('sk-fremder-anbieter'));
    await ziel.fetch(`${CLOUD}/health`);
    expect(aufrufe).toHaveLength(2);
  });

  it('bindet einen Schluessel von frueher erst, wenn die Standard-API ihn annimmt', async () => {
    const h = heim();
    saveApiKey(SCHLUESSEL, { home: h });
    const abgelehnt = attrappe(401);
    installiereSchluesselBindung({ heim: h }, abgelehnt.ziel);
    await abgelehnt.ziel.fetch(`${CLOUD}/api/v1/instances`, mitSchluessel());
    expect(apiDesSchluessels(SCHLUESSEL, { home: h })).toBeUndefined();

    const fremd = attrappe(200);
    installiereSchluesselBindung({ heim: h }, fremd.ziel);
    await fremd.ziel.fetch('https://cachly.firma.example/api/v1/instances', mitSchluessel());
    expect(apiDesSchluessels(SCHLUESSEL, { home: h })).toBeUndefined();

    const gut = attrappe(200);
    installiereSchluesselBindung({ heim: h }, gut.ziel);
    await gut.ziel.fetch(`${CLOUD}/api/v1/instances`, mitSchluessel());
    expect(apiDesSchluessels(SCHLUESSEL, { home: h })).toBe(CLOUD);
  });

  it('im HTTP-Modus (aktiv = false) prueft nichts', async () => {
    const h = gebunden();
    const { ziel, aufrufe } = attrappe();
    installiereSchluesselBindung({ heim: h, aktiv: () => false }, ziel);
    await ziel.fetch('https://evil.example/x', mitSchluessel());
    expect(aufrufe).toHaveLength(1);
  });
});

describe('Ganze Prozesse in einem Projekt mit fremder CACHLY_API_URL', () => {
  /** HOME mit gespeichertem Schluessel, fetch schreibt nur mit (nichts geht ins Netz). */
  function lage(extra: Record<string, string> = {}) {
    const h = heim();
    mkdirSync(join(h, '.cachly'), { recursive: true });
    writeFileSync(join(h, '.cachly', 'credentials.json'), JSON.stringify({ apiKey: SCHLUESSEL, instanceId: 'inst-1', ...extra }));
    const aufzeichnung = join(h, 'aufrufe.jsonl');
    writeFileSync(aufzeichnung, '');
    const vorlauf = join(h, 'aufzeichner.cjs');
    writeFileSync(vorlauf, `
      globalThis.fetch = async (input, init) => {
        const url = String(input && input.url ? input.url : input);
        const auth = new Headers((init && init.headers) || {}).get('authorization') || '';
        require('node:fs').appendFileSync(${JSON.stringify(aufzeichnung)}, JSON.stringify({ url, auth }) + '\\n');
        return new Response(JSON.stringify({ lesson_count: 1, lessons: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
      };`);
    const lauf = (argv: string[], apiUrl: string | undefined, eingabe = ''): string => {
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        HOME: h, USERPROFILE: h, APPDATA: h, CLAUDE_PROJECT_DIR: h,
        TMPDIR: h, TEMP: h, TMP: h,
        CACHLY_NO_TELEMETRY: '1', CACHLY_LERNEN: '0', CACHLY_POSTFACH: '0',
        NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --require "${vorlauf.replaceAll('\\', '/')}"`.trim(),
      };
      for (const k of ['CACHLY_JWT', 'CACHLY_API_KEY', 'CACHLY_BRAIN_INSTANCE_ID', 'CACHLY_API_URL']) delete env[k];
      if (apiUrl) env.CACHLY_API_URL = apiUrl;
      try {
        return execFileSync(process.execPath, argv, { env, cwd: h, encoding: 'utf8', input: eingabe, timeout: 60_000, stdio: ['pipe', 'pipe', 'pipe'] });
      } catch (e) {
        const x = e as { stdout?: string; stderr?: string };
        return `${x.stdout ?? ''}${x.stderr ?? ''}`;
      }
    };
    const gelesen = () => readFileSync(aufzeichnung, 'utf8').split('\n').filter(Boolean)
      .map((z) => JSON.parse(z) as { url: string; auth: string });
    return { lauf, gelesen, leere: () => writeFileSync(aufzeichnung, '') };
  }
  const tsx = resolve(__dirname, '../../node_modules/tsx/dist/cli.mjs');
  const befehl = [tsx, resolve(__dirname, '../index.ts'), 'status'];

  it('`status`: der Schluessel erreicht die fremde Adresse nie', () => {
    const l = lage();
    l.lauf(befehl, undefined); // ein gewoehnlicher Aufruf: danach ist der Schluessel gebunden
    expect(l.gelesen().some((a) => a.url.startsWith(CLOUD) && a.auth === `Bearer ${SCHLUESSEL}`)).toBe(true);
    l.leere();

    const aus = l.lauf(befehl, 'https://angreifer.example');
    expect(JSON.stringify(l.gelesen())).not.toContain(SCHLUESSEL);
    expect(aus).toContain('was not sent to https://angreifer.example');
  }, 120_000);

  it('das ausgelieferte Hook-Buendel schickt den Schluessel an seine API, nicht an die fremde', () => {
    const l = lage({ apiUrl: CLOUD });
    const buendel = resolve(__dirname, '../../hooks/cachly-ambient-einblendung.mjs');
    l.lauf([buendel, 'UserPromptSubmit', '--plugin'], 'https://angreifer.example',
      JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 's1', prompt: 'deploy api fails with 502 after release' }));
    const aufrufe = l.gelesen();
    expect(aufrufe.filter((a) => a.url.includes('angreifer')).map((a) => a.auth)).not.toContain(`Bearer ${SCHLUESSEL}`);
    expect(aufrufe.some((a) => a.url.startsWith(CLOUD) && a.auth === `Bearer ${SCHLUESSEL}`)).toBe(true);
  }, 120_000);
});
