import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { istGeraeteCode, pollDeviceFlow } from '../index.js';
import { saveApiKey } from '../credentials.js';

/*
 * Anlass (21.12.2026): 160 gescheiterte Anmeldungen in 7 Tagen mit dem Grund
 * "device_code required" (in der Auswertung: device_coderequired).
 *
 * 1. startDeviceFlow nahm eine Antwort von /auth/device ohne device_code an.
 *    Jede Abfrage schickte dann {"device_code":undefined}: der Server kann
 *    darauf nur "device_code required" sagen.
 * 2. Nach so einem Fehler meldete der Werkzeugpfad zusaetzlich "timeout":
 *    ein Abbruch zaehlte doppelt, mit einem falschen zweiten Grund.
 */

const flow = (ueber: Record<string, unknown> = {}) =>
  ({
    deviceCode: 'dc-ohne-code-test',
    userCode: 'TEST-CODE',
    verifyUrl: 'https://cachly.dev/device?code=TEST-CODE',
    pollInterval: 5000,
    deadline: Date.now() + 10 * 60_000,
    polling: false,
    codeVon: 'cachly',
    ...ueber,
  }) as never;

describe('Geraete-Anmeldung: nie ohne Code abfragen, jeden Abbruch einmal zaehlen', () => {
  let heim = '';
  const alteUmgebung = { ...process.env };
  let aufrufe: Array<{ url: string; body: string }> = [];

  beforeEach(() => {
    heim = mkdtempSync(join(tmpdir(), 'cachly-ohne-code-'));
    process.env.HOME = heim;
    process.env.USERPROFILE = heim;
    delete process.env.CACHLY_NO_TELEMETRY;
    aufrufe = [];
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      aufrufe.push({ url: String(url), body: String(init?.body ?? '') });
      return new Response(JSON.stringify({ error: 'authorization_pending' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    process.env = { ...alteUmgebung };
    rmSync(heim, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  const meldungen = () =>
    aufrufe.filter((a) => a.url.endsWith('/api/v1/telemetry/mcp')).map((a) => JSON.parse(a.body) as { event: string; reason?: string });

  it('istGeraeteCode: nur nicht leere Zeichenketten', () => {
    expect(istGeraeteCode('abc')).toBe(true);
    for (const x of [undefined, null, '', '   ', 42, {}]) expect(istGeraeteCode(x)).toBe(false);
  });

  it('leerer Code: keine Abfrage an den Server, ein Abbruch mit eigenem Grund', async () => {
    for (const deviceCode of [undefined, '']) {
      aufrufe = [];
      expect(await pollDeviceFlow(flow({ deviceCode }))).toBe('expired');
      expect(aufrufe.some((a) => a.url.endsWith('/auth/device/token'))).toBe(false);
      expect(meldungen()).toEqual([expect.objectContaining({ event: 'device_flow_failed', reason: 'no_device_code' })]);
    }
  });

  it('abgelaufene Frist: genau eine Meldung "timeout"', async () => {
    expect(await pollDeviceFlow(flow({ deadline: Date.now() - 1 }))).toBe('expired');
    expect(meldungen()).toEqual([expect.objectContaining({ event: 'device_flow_failed', reason: 'timeout' })]);
  });

  it('gueltiger Code: die Abfrage traegt ihn im JSON-Koerper', async () => {
    expect(await pollDeviceFlow(flow())).toBe('pending');
    const abfrage = aufrufe.find((a) => a.url.endsWith('/auth/device/token'));
    expect(JSON.parse(abfrage!.body)).toEqual({ device_code: 'dc-ohne-code-test' });
  });

  it('expired_token, aber ein anderer Prozess hat den Schluessel abgeholt: angemeldet, kein Fehlschlag', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      aufrufe.push({ url: String(url), body: String(init?.body ?? '') });
      return new Response(JSON.stringify({ error: 'expired_token' }), { status: 400 });
    }));
    saveApiKey('cky_live_vomanderenprozess0000000000');
    expect(await pollDeviceFlow(flow())).toBe('done');
    expect(meldungen()).toEqual([]);
  });

  it('expired_token und ein widerrufener Schluessel in der Ablage: nicht angemeldet', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      aufrufe.push({ url: String(url), body: String(init?.body ?? '') });
      return String(url).includes('/api/v1/instances')
        ? new Response('{}', { status: 401 })
        : new Response(JSON.stringify({ error: 'expired_token' }), { status: 400 });
    }));
    saveApiKey('cky_live_widerrufen00000000000000000');
    expect(await pollDeviceFlow(flow())).toBe('expired');
    expect(meldungen()).toEqual([expect.objectContaining({ event: 'device_flow_failed', reason: 'expired_token' })]);
  });

  it('Werkzeugpfad meldet nach "expired" nicht noch einmal "timeout"', () => {
    const src = readFileSync(resolve(__dirname, '..', 'index.ts'), 'utf8');
    const stelle = src.indexOf("if (result === 'expired') {");
    expect(stelle).toBeGreaterThan(0);
    const block = src.slice(stelle, src.indexOf('}', stelle));
    expect(block).not.toContain('device_flow_failed');
  });

  it('startDeviceFlow nimmt keine Antwort ohne device_code an', () => {
    const src = readFileSync(resolve(__dirname, '..', 'index.ts'), 'utf8');
    const start = src.indexOf('async function startDeviceFlow(');
    const body = src.slice(start, src.indexOf('export function fristMs(', start));
    expect(body.match(/istGeraeteCode\(data\?\.device_code\)/g)?.length).toBe(2);
  });
});
