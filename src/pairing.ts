/**
 * Einmal-Kopplungscode (--pair <code>) fuer Web-Dashboard -> Terminal.
 *
 * Wer im Browser auf cachly.dev bereits angemeldet ist, bekommt einen
 * 15 Minuten gueltigen Einmal-Code (POST /auth/pair). Im Terminal tauscht
 * `autopilot --pair <code>` oder `init --pair <code>` diesen Code ueber
 * POST /auth/device/token genau einmal gegen einen echten API-Schluessel ein.
 *
 * Vorteil:
 * 1. Keine zweite Browser-Anmeldung im Terminal noetig.
 * 2. Kein dauerhafter `cky_live_...`-Schluessel landet in der Shell-Chronik.
 * 3. Auf dem Server entsteht erst dann ein API-Schluessel, wenn der Befehl
 *    wirklich ausgefuehrt wird.
 */

export type PairingErgebnis =
  | { ok: true; apiKey: string }
  | { ok: false; grund: string };

const PAIR_CODE_RE = /^[a-fA-F0-9]{16,64}$/;

export async function loesePairingCodeEin(
  apiUrl: string,
  pairCode: string,
  fetchFn: typeof fetch = fetch,
): Promise<PairingErgebnis> {
  const code = pairCode.trim();
  if (!PAIR_CODE_RE.test(code)) {
    return {
      ok: false,
      grund:
        'Invalid pairing code format. Copy a fresh setup command from https://cachly.dev/setup-ai or run without --pair.',
    };
  }

  try {
    const res = await fetchFn(`${apiUrl.replace(/\/+$/, '')}/auth/device/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device_code: code }),
      signal: AbortSignal.timeout(8000),
    });

    const data = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      error?: string;
    };

    if (res.ok && typeof data.access_token === 'string' && data.access_token.startsWith('cky_')) {
      return { ok: true, apiKey: data.access_token };
    }

    if (data.error === 'expired_token') {
      return {
        ok: false,
        grund:
          'This one-time pairing code has already been used or expired (valid for 15 minutes). Copy a fresh command from https://cachly.dev/setup-ai or run `npx -y @cachly-dev/mcp-server@latest autopilot` without --pair.',
      };
    }

    return {
      ok: false,
      grund: `Could not redeem pairing code (${data.error ?? `HTTP ${res.status}`}). Run \`npx -y @cachly-dev/mcp-server@latest autopilot\` without --pair to sign in.`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      grund: `Could not reach ${apiUrl} to redeem pairing code (${msg}). Check your network connection and try again.`,
    };
  }
}
