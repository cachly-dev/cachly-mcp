// Bruecken vom abgewiesenen Schluessel und vom Sofort-Test zum eigenen Konto (12.12.2026).
// Nur Texte und reine Entscheidungen, damit sie ohne Netz pruefbar sind (konto-bruecke.test.ts).
//
// Adressen: https://cachly.dev/instances ist die Uebersicht im Web. /dashboard gibt es
// dort nicht (404, geprueft 12.12.2026). `login` ist seit 19.12.2026 ein Alias von
// `autopilot` (index.ts); ein Test-Brain uebernimmt nur `claim` (uebernahme.ts).

import { istTrialSchluessel } from './stack-erkennung.js';

export const ANMELDE_BEFEHL = 'npx -y @cachly-dev/mcp-server@latest login';
export const UEBERNAHME_BEFEHL = 'npx -y @cachly-dev/mcp-server@latest claim';
/** Der eine Befehl, den die API bei einem unbekannten Schluessel nennt (api: middleware.ReconnectCommand). */
export const NEU_VERBINDEN_BEFEHL = ANMELDE_BEFEHL;
export const KONTO_ADRESSE = 'https://cachly.dev/instances';

const GRUND: Record<string, string> = {
  unknown_key: `cachly does not know this API key (expired or wrong). Reconnect in one command: \`${NEU_VERBINDEN_BEFEHL}\``,
  revoked: 'This API key was revoked.',
  expired: 'This API key has expired.',
  trial_claimed: 'This test key was replaced when its Brain moved into an account.',
  key_management_needs_login: 'API keys can only be managed with a browser sign-in, not with an API key.',
};

/** Die zwei Zeilen Abhilfe unter einer 401 (und unter key_management_needs_login). */
export function rettungsZeilen(reason?: string): string {
  const grund = reason ? GRUND[reason] : undefined;
  return [
    ...(grund ? [grund] : []),
    `→ Sign in again (free): remove any old CACHLY_JWT from your shell and MCP config, then run \`${ANMELDE_BEFEHL}\``,
    `→ Restart your editor. Your Brains and keys: ${KONTO_ADRESSE}`,
  ].join('\n');
}

/** Eine Zeile unter jeder gespeicherten Lektion, solange der Test-Schluessel in Gebrauch ist. */
export function uebernahmeNotiz(schluessel: string | undefined | null): string {
  if (!istTrialSchluessel(schluessel)) return '';
  return `💾 Trial Brain: keep these lessons for good in your own free account (team sharing on the Team plan): \`${UEBERNAHME_BEFEHL}\``;
}

export const SKILLS_ZEILE = 'Bookmark the 8 composable agent skills: https://github.com/cachly-dev/skills';
