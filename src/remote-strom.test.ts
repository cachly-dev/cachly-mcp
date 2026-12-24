import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Abgang, NEUSTART_TEXT, abgangFristMs, halteStromWach, starteSelbstheilung, stromHerzMs, werkzeugFristMs } from './remote-strom.js';
import { apiNetzfehlerText, leseMitZweitemVersuch, netzHinweis, ursachenCodes } from './netz-fehler.js';
import { baueZugangsAufloeser } from './remote-zugang.js';

afterEach(() => { vi.useRealTimers(); });

describe('Fristen aus der Umgebung', () => {
  it('Vorgaben: Frist vor dem Client (60 s), Abgang vor SIGKILL (30 s)', () => {
    expect([stromHerzMs({}), werkzeugFristMs({}), abgangFristMs({})]).toEqual([15_000, 55_000, 20_000]);
  });
  it('Unsinn faellt auf die Vorgabe zurueck', () => {
    for (const w of ['', 'abc', '-5', '1e99', '3.5']) expect(stromHerzMs({ CACHLY_STROM_HERZ_MS: w }), w).toBe(15_000);
    expect(stromHerzMs({ CACHLY_STROM_HERZ_MS: '5000' })).toBe(5000);
  });
});

describe('halteStromWach', () => {
  const antwort = async (typ: string): Promise<string> => {
    const s = createServer((_q, res) => {
      halteStromWach(res, 20);
      res.writeHead(200, { 'content-type': typ });
      setTimeout(() => res.end('data: fertig\n\n'), 130);
    });
    await new Promise<void>((r) => { s.listen(0, '127.0.0.1', r); });
    try { return await (await fetch(`http://127.0.0.1:${(s.address() as AddressInfo).port}`)).text(); } finally { s.close(); }
  };
  it('schreibt nur auf Ereignisstroeme', async () => {
    expect((await antwort('text/event-stream')).split(': ping\n\n').length).toBeGreaterThan(3);
    expect(await antwort('application/json')).toBe('data: fertig\n\n');
  });
});

describe('Abgang', () => {
  it('ohne offene Anfragen sofort; zweites Signal teilt sich denselben Abgang', async () => {
    const a = new Abgang(); const close = vi.fn();
    await Promise.all([a.gehe({ close } as never, 5000), a.gehe({ close } as never, 5000)]);
    expect(close).toHaveBeenCalledTimes(1);
    expect(NEUSTART_TEXT).toMatch(/Send the request again/);
  });
});

describe('Selbstheilung', () => {
  it('erst nach drei Pruefungen IN FOLGE, und nur einmal', () => {
    vi.useFakeTimers();
    const lage = [true, true, false, true, true, true, true, true, true];
    const heile = vi.fn();
    starteSelbstheilung({ knapp: () => lage.shift() ?? false, heile, taktMs: 10 });
    vi.advanceTimersByTime(50); expect(heile).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100); expect(heile).toHaveBeenCalledTimes(1);
  });
});

describe('Netzfehler', () => {
  const mit = (cause: unknown): Error => new TypeError('fetch failed', { cause });
  const zeit = new DOMException('The operation was aborted due to timeout', 'TimeoutError');

  it('findet den echten Grund, auch hinter IPv4 und IPv6', () => {
    expect(ursachenCodes(mit({ code: 'ECONNREFUSED' }))).toEqual(['ECONNREFUSED']);
    expect(ursachenCodes(mit({ errors: [{ code: 'ENETUNREACH' }, { code: 'ETIMEDOUT' }] }))).toEqual(['ENETUNREACH', 'ETIMEDOUT']);
  });
  it('sagt, wer nicht antwortete; fremde Fehler bleiben unberuehrt', () => {
    expect(apiNetzfehlerText(zeit, 15_000, {})).toMatch(/cachly API did not answer within 15 s/);
    expect(apiNetzfehlerText(mit({ code: 'ENOTFOUND' }), 1, {})).toMatch(/could not be reached \(ENOTFOUND\)/);
    expect(apiNetzfehlerText(new Error('invalid path'), 1, {})).toBeUndefined();
  });
  it('Firmennetz: Proxy und eigenes Zertifikat bekommen den naechsten Schritt', () => {
    expect(netzHinweis(mit({ code: 'ENOTFOUND' }), { HTTPS_PROXY: 'http://p:8080' })).toContain('NODE_USE_ENV_PROXY=1');
    expect(netzHinweis(mit({ code: 'ENOTFOUND' }), { HTTPS_PROXY: 'http://p:8080', NODE_USE_ENV_PROXY: '1' })).toBe('');
    expect(netzHinweis(mit({ code: 'SELF_SIGNED_CERT_IN_CHAIN' }), {})).toContain('NODE_EXTRA_CA_CERTS');
    expect(netzHinweis(mit({ code: 'ENOTFOUND' }), {})).toBe('');
  });
  it('ein Aussetzer wird einmal wiederholt, eine Zeitgrenze und eine Absage nie', async () => {
    const lauf = async (...a: (Response | Error)[]): Promise<{ n: number; status?: number }> => {
      let n = 0;
      const status = await leseMitZweitemVersuch(async () => { const x = a[n++]; if (x instanceof Response) return x; throw x; }, 0)
        .then((r) => r.status, () => undefined);
      return { n, status };
    };
    const r = (s: number): Response => new Response('', { status: s });
    expect(await lauf(r(503), r(200))).toEqual({ n: 2, status: 200 });
    expect(await lauf(mit({ code: 'ECONNRESET' }), r(200))).toEqual({ n: 2, status: 200 });
    expect(await lauf(r(502), r(502), r(200))).toEqual({ n: 2, status: 502 });
    expect(await lauf(r(429))).toEqual({ n: 1, status: 429 });
    expect((await lauf(zeit as never)).n).toBe(1);
  });
});

describe('Zugang vergessen', () => {
  it('nur der eine Schluessel wird neu geprueft', async () => {
    const A = 'cky_' + 'a'.repeat(20); const B = 'cky_' + 'b'.repeat(20); const I = '11111111-1111-4111-8111-111111111111';
    const abruf = vi.fn(async () => ({ status: 200, body: { data: [{ id: I }] } }));
    const z = baueZugangsAufloeser(abruf);
    for (const k of [A, B, A, B]) await z.loese(k, undefined);
    expect(abruf).toHaveBeenCalledTimes(2);
    z.vergiss(A);
    for (const k of [A, B]) await z.loese(k, undefined);
    expect(abruf).toHaveBeenCalledTimes(3);
  });
});
