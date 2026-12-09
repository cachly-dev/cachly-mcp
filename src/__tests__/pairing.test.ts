import { describe, expect, it, vi } from 'vitest';
import { loesePairingCodeEin } from '../pairing.js';

describe('loesePairingCodeEin (--pair Einmal-Kopplungscode)', () => {
  const VALID_CODE = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';

  it('lehnt ungueltige Zeichen oder zu kurze Codes sofort lokal ab (0 Netzwerk-Aufrufe)', async () => {
    const spy = vi.fn();
    const r1 = await loesePairingCodeEin('https://api.cachly.dev', 'kurz', spy as unknown as typeof fetch);
    const r2 = await loesePairingCodeEin('https://api.cachly.dev', 'cky_live_nicht_erlaubt_hier', spy as unknown as typeof fetch);
    expect(r1.ok).toBe(false);
    expect(r2.ok).toBe(false);
    expect(spy).not.toHaveBeenCalled();
  });

  it('tauscht einen gueltigen Einmal-Code ueber POST /auth/device/token gegen cky_live_ ein', async () => {
    const spy = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toBe('https://api.cachly.dev/auth/device/token');
      expect(init?.method).toBe('POST');
      expect(JSON.parse(String(init?.body))).toEqual({ device_code: VALID_CODE });
      return new Response(
        JSON.stringify({ access_token: 'cky_live_1234567890abcdef1234567890abcdef', token_type: 'api_key' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const res = await loesePairingCodeEin('https://api.cachly.dev/', VALID_CODE, spy as unknown as typeof fetch);
    expect(res).toEqual({
      ok: true,
      apiKey: 'cky_live_1234567890abcdef1234567890abcdef',
    });
  });

  it('meldet verstaendlich, wenn der Einmal-Code schon verbraucht oder abgelaufen ist', async () => {
    const spy = vi.fn(async () =>
      new Response(JSON.stringify({ error: 'expired_token' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const res = await loesePairingCodeEin('https://api.cachly.dev', VALID_CODE, spy as unknown as typeof fetch);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.grund).toContain('already been used or expired');
    }
  });
});
