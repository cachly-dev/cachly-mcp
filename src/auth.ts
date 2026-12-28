import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import { cachlyUrl } from './cachly-url.js';
import { KONTO_ADRESSE, rettungsZeilen } from './konto-bruecke.js';

export function jwtExpiryMs(token: string): number | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const payload = JSON.parse(
      Buffer.from(parts[1], 'base64url').toString('utf-8'),
    ) as { exp?: number };
    return payload.exp ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

// ── Self-healing auth ─────────────────────────────────────────────────────────
// The silent-failure mode we guard against: a token that is missing, expired, or
// about to expire degrades the brain into "0 recalls" without the user ever being
// told why. Instead of failing silently (or only at the moment a network call
// finally 401s), we diagnose the credential up front and either heal it
// automatically (mint a fresh long-lived key while the current one is still valid)
// or surface a single, actionable instruction.

/** Long-lived API keys cannot expire silently; raw access tokens can. */
export const API_KEY_PREFIX = 'cky_';

export type AuthState = 'healthy' | 'no_jwt' | 'expired' | 'near_expiry' | 'long_lived';

export interface AuthDiagnosis {
  state: AuthState;
  /** Safe to make API calls right now? (healthy, near_expiry and long_lived all are.) */
  usable: boolean;
  /** ms until expiry, or null for tokens with no exp claim (long-lived keys). */
  expiresInMs: number | null;
  /** Human-facing message with the single fix, when action is needed. */
  message: string;
}

/** A long-lived API key (cky_live_… / cky_…) has no exp and never expires silently. */
export function isLongLivedApiKey(token: string): boolean {
  return token.startsWith(API_KEY_PREFIX);
}

// Refresh a token this close to expiry (or already expired) the moment we touch it.
export const NEAR_EXPIRY_MS = 10 * 60 * 1000; // 10 minutes

const SETUP_URL = cachlyUrl('/setup-ai', 'auth-diagnosis');

/**
 * Diagnose the current credential without making any network call. Pure +
 * deterministic (pass `now` in tests).
 */
export function diagnoseAuth(jwt: string, now: number = Date.now()): AuthDiagnosis {
  if (!jwt) {
    return {
      state: 'no_jwt',
      usable: false,
      expiresInMs: null,
      message: `No CACHLY_JWT set — the brain can't persist or recall anything (you'd silently get 0 recalls).\n\nGet your token at ${SETUP_URL} and add it to your MCP config, or just call any tool to start the one-time device-flow sign-in.`,
    };
  }

  const expMs = jwtExpiryMs(jwt);

  // No exp claim → long-lived API key. These are the healthy steady state.
  if (expMs === null) {
    return {
      state: isLongLivedApiKey(jwt) ? 'long_lived' : 'healthy',
      usable: true,
      expiresInMs: null,
      message: '',
    };
  }

  const remaining = expMs - now;
  if (remaining <= 0) {
    return {
      state: 'expired',
      usable: false,
      expiresInMs: remaining,
      message: `CACHLY_JWT expired at ${new Date(expMs).toISOString()} — recalls will silently return nothing until you re-authenticate.\n\nGet a fresh token at ${SETUP_URL}, or call any tool to re-run the device-flow sign-in.`,
    };
  }
  if (remaining <= NEAR_EXPIRY_MS) {
    const mins = Math.max(1, Math.round(remaining / 60_000));
    return {
      state: 'near_expiry',
      usable: true,
      expiresInMs: remaining,
      message: `CACHLY_JWT expires in ~${mins} min. cachly will refresh it automatically into a long-lived key while it's still valid.`,
    };
  }
  return { state: 'healthy', usable: true, expiresInMs: remaining, message: '' };
}

export type AuthHealAction =
  | 'none'      // credential is fine, nothing to do
  | 'refresh'   // still valid but should be exchanged for a fresh long-lived key now
  | 'reauth';   // unusable — needs the device flow / a new token

/**
 * Decide what self-healing step (if any) to take for a diagnosis. Pure so the
 * decision is unit-testable independently of the network-bound executor.
 */
export function planAuthHeal(d: AuthDiagnosis): AuthHealAction {
  switch (d.state) {
    case 'no_jwt':
    case 'expired':
      return 'reauth';
    case 'near_expiry':
      return 'refresh';
    case 'healthy':
    case 'long_lived':
      return 'none';
  }
}

export function checkJwt(jwt: string): void {
  const d = diagnoseAuth(jwt);
  if (!d.usable) {
    throw new McpError(ErrorCode.InvalidRequest, d.message);
  }
}

// ── M2M / headless auth (OAuth2 client_credentials) ──────────────────────────
// For machine-to-machine callers — CI runners, agent orchestrators, AI-to-AI
// pipelines — there is no human to complete a device flow. When CACHLY_CLIENT_ID
// and CACHLY_CLIENT_SECRET are present we run the standard OAuth2
// client_credentials grant against Keycloak and use the resulting access token
// exactly like a CACHLY_JWT. Fully non-interactive.

export const DEFAULT_AUTH_BASE = 'https://auth.cachly.dev/realms/cachly/protocol/openid-connect';

export interface ClientCredentials {
  clientId: string;
  clientSecret: string;
  scope?: string;
  /** Override the Keycloak realm token base (self-host). */
  authBase?: string;
}

/** Read M2M client credentials from the environment, if both are present. */
export function readClientCredentialsFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): ClientCredentials | null {
  const clientId = env.CACHLY_CLIENT_ID;
  const clientSecret = env.CACHLY_CLIENT_SECRET;
  if (!clientId || !clientSecret) return null;
  return {
    clientId,
    clientSecret,
    scope: env.CACHLY_CLIENT_SCOPE || 'openid',
    authBase: env.CACHLY_AUTH_URL || DEFAULT_AUTH_BASE,
  };
}

/** Build the application/x-www-form-urlencoded body for a client_credentials grant. */
export function buildClientCredentialsBody(c: ClientCredentials): string {
  const params = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: c.clientId,
    client_secret: c.clientSecret,
  });
  if (c.scope) params.set('scope', c.scope);
  return params.toString();
}

/** Token endpoint URL for a given credentials/realm config. */
export function clientCredentialsTokenUrl(c: ClientCredentials): string {
  return `${c.authBase ?? DEFAULT_AUTH_BASE}/token`;
}

export function handleApiError(status: number, detail: string, reason?: string, gehostet = false, retryAfter?: string | null): never {
  // Lokal: zwei Zeilen zum Kopieren (konto-bruecke.ts). Im gehosteten Server (HTTP)
  // hilft ein npx-Befehl nicht, dort bleibt der Web-Text.
  const abgewiesen = status === 401 || (status === 403 && reason === 'key_management_needs_login');
  if (abgewiesen && !gehostet) {
    throw new McpError(
      ErrorCode.InvalidRequest,
      `${status === 401 ? 'Authentication failed (401)' : 'Access denied (403)'}: ${detail}\n\n${rettungsZeilen(reason)}`,
    );
  }
  if (status === 401 && gehostet) {
    // Im gehosteten Server gibt es beim Nutzer kein CACHLY_JWT: er hat sich im Client
    // angemeldet oder einen Schluessel in den Kopf gesetzt.
    throw new McpError(
      ErrorCode.InvalidRequest,
      `Authentication failed (401): ${detail}\n\nYour cachly sign-in or API key expired or was revoked. Reconnect cachly in your AI client to sign in again, or put a new key in the Authorization header: ${SETUP_URL}`,
    );
  }
  if (status === 401) {
    throw new McpError(
      ErrorCode.InvalidRequest,
      `Authentication failed (401): ${detail}\n\nYour CACHLY_JWT may be expired or invalid. Get a fresh token at ${SETUP_URL}`,
    );
  }
  if (status === 403) {
    // Der Schluessel ist gueltig, nur nicht hierfuer: eine neue Anmeldung aendert nichts, ein anderer Schluessel schon.
    const warum = reason === 'scope_read_only' ? 'This key can only read. Create one with write access'
      : reason === 'instance_mismatch' ? 'This key belongs to a different Brain. Check the instance id, or take the key of this Brain'
        : 'This key has no access to this resource. Your Brains and their keys';
    throw new McpError(ErrorCode.InvalidRequest, `Access denied (403): ${detail}\n\n${warum}: ${KONTO_ADRESSE}`);
  }
  // Der Fehlertext ist die halbe Reparatur: ein Agent, der eine instance_id
  // GERATEN hat (Bench-Fund 02.09.2026 — 400er mitten in echten Sitzungen),
  // liest hier den Ausweg, statt weiterzuraten.
  if (status === 400 && /invalid instance id/i.test(detail)) {
    throw new McpError(
      ErrorCode.InvalidRequest,
      `cachly API error 400: ${detail}\n\nTip: omit the instance_id parameter entirely — the configured instance of this session is used automatically. Never guess an id.`,
    );
  }
  // Diese 429 gilt dem Schluessel, nicht der Menge: zu viele Versuche mit einem falschen.
  if (status === 429 && reason === 'too_many_failures') {
    const weiter = gehostet
      ? `Reconnect cachly in your AI client to sign in again, or put a new key in the Authorization header: ${SETUP_URL}`
      : rettungsZeilen(reason);
    throw new McpError(ErrorCode.InvalidRequest, `cachly API error 429: ${detail}\n\n${weiter}`);
  }
  if (status === 429) {
    const s = Number(retryAfter);
    const warten = Number.isFinite(s) && s > 0 ? `Wait ${Math.ceil(s)} s` : 'Wait about a minute';
    throw new McpError(
      ErrorCode.InternalError,
      `cachly API error 429: ${detail}\n\nRate limit reached. ${warten}, then send the same call again. Your key is fine, no new sign-in is needed.`,
    );
  }
  if (status === 502 || status === 503 || status === 504) {
    throw new McpError(
      ErrorCode.InternalError,
      `cachly API error ${status}: ${detail}\n\nThe cachly API is briefly unavailable (for example during an update). Please try again in a moment. Your key is fine.`,
    );
  }
  throw new McpError(ErrorCode.InternalError, `cachly API error ${status}: ${detail}${status >= 500 ? `\n\nThe cachly API had a problem. Your key is fine. Please try again in a few minutes. Status: ${cachlyUrl('/status', 'auth-diagnosis')}` : ''}`);
}
