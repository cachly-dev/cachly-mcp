import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pollDeviceFlow } from '../index.js';

/*
 * Die Abfrage der Geraete-Anmeldung bei "zu viele Anfragen" (18.12.2026).
 *
 * pollDeviceFlow wertete JEDE Antwort mit einem `error`-Feld ausser
 * authorization_pending und slow_down als endgueltiges Aus: Anmeldung
 * vergessen, `device_flow_failed` gemeldet, "Authentication timed out".
 * Die globale Bremse der API (120 Anfragen je Minute und IP) antwortet aber
 * mit 429 und {"error":"too many requests – please slow down"} — dieselbe Form.
 * Wer hinter einer gemeinsamen Adresse sitzt (Buero, Hochschule, VPN), verlor
 * so einen Code, den er Sekunden spaeter noch freigegeben haette.
 *
 * 429 heisst "langsamer", nicht "vorbei" — RFC 8628 Abschnitt 3.5 (slow_down).
 */

const flow = () =>
  ({
    deviceCode: 'dc-bremse-test',
    userCode: 'TEST-CODE',
    verifyUrl: 'https://cachly.dev/device?code=TEST-CODE',
    pollInterval: 5000,
    deadline: Date.now() + 10 * 60_000,
    polling: false,
    codeVon: 'cachly',
  }) as { pollInterval: number } & never;

function antwort(status: number, koerper: unknown, json = true): Response {
  const text = json ? JSON.stringify(koerper) : String(koerper);
  return new Response(text, {
    status,
    headers: { 'Content-Type': json ? 'application/json' : 'text/html' },
  });
}

describe('pollDeviceFlow: Antworten der API', () => {
  let heim = '';
  const alteUmgebung = { ...process.env };

  beforeEach(() => {
    // Weder Meldungen an die API noch das echte Heimverzeichnis anfassen.
    heim = mkdtempSync(join(tmpdir(), 'cachly-poll-'));
    process.env.CACHLY_NO_TELEMETRY = '1';
    process.env.HOME = heim;
    process.env.USERPROFILE = heim;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    process.env = { ...alteUmgebung };
    rmSync(heim, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  const stub = (...antworten: Response[]) => {
    const aufrufe: string[] = [];
    let i = 0;
    vi.stubGlobal('fetch', async (url: string) => {
      aufrufe.push(String(url));
      return antworten[Math.min(i++, antworten.length - 1)]!;
    });
    return aufrufe;
  };

  it('429 mit JSON-Fehlertext: weiter warten, langsamer abfragen, Anmeldung bleibt', async () => {
    const aufrufe = stub(antwort(429, { error: 'too many requests – please slow down' }));
    const f = flow();

    const ergebnis = await pollDeviceFlow(f as never);

    expect(aufrufe[0]).toMatch(/\/auth\/device\/token$/);
    expect(ergebnis).toBe('pending');
    expect(f.pollInterval).toBe(7000);
  });

  it('wiederholte 429 verlangsamen bis 15 s und nicht weiter', async () => {
    stub(antwort(429, { error: 'too many requests – please slow down' }));
    const f = flow();

    for (let i = 0; i < 10; i++) expect(await pollDeviceFlow(f as never)).toBe('pending');

    expect(f.pollInterval).toBe(15000);
  });

  it('429 ohne JSON (Seite eines Vorschalt-Dienstes): weiter warten', async () => {
    stub(antwort(429, '<html>Too Many Requests</html>', false));
    expect(await pollDeviceFlow(flow() as never)).toBe('pending');
  });

  it('5xx und authorization_pending: weiter warten, Abstand unveraendert', async () => {
    stub(antwort(502, { error: 'bad gateway' }));
    const f = flow();
    expect(await pollDeviceFlow(f as never)).toBe('pending');
    stub(antwort(200, { error: 'authorization_pending' }));
    expect(await pollDeviceFlow(f as never)).toBe('pending');
    expect(f.pollInterval).toBe(5000);
  });

  it('abgelaufener oder abgelehnter Code bleibt ein endgueltiges Aus', async () => {
    stub(antwort(400, { error: 'expired_token' }));
    expect(await pollDeviceFlow(flow() as never)).toBe('expired');
    stub(antwort(403, { error: 'access_denied' }));
    expect(await pollDeviceFlow(flow() as never)).toBe('expired');
  });
});
