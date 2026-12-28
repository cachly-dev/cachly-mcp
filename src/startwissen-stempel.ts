/**
 * Traegt den Lektionen aus dem Start-Import des Plugins ihr Projekt nach.
 *
 * ── Warum (Kaltstart-Audit, 28.12.2026) ─────────────────────────────────────
 *
 * Legt der SessionStart-Hook ein Konto an, schickt er die Lektionen aus Git selbst (startwissen-hook.ts), und zwar ohne
 * das Feld `projekt`. Eine Lektion ohne Projekt gilt ueberall: Der Verlauf des ersten Projekts stand dann in jedem
 * anderen. Das Hook-Buendel liegt in Kopie auch in den IDE-Erweiterungen; bis es dort neu gebaut wird, holt der
 * Server es nach, sobald er den Auftrag des Hooks uebernimmt. Das Brain war vor diesem Import leer (der Hook schreibt
 * nur in ein leeres), also stammt jede Git-Lektion ohne Projekt aus genau diesem Ordner.
 */
import type { Redis } from 'ioredis';
import { projektStempel } from './projekt-bereich.js';
import { safeJsonParse, scanKeys } from './utils.js';

export async function stempleHookImport(redis: Redis, ordner: string): Promise<number> {
  const projekt = projektStempel(ordner);
  if (!projekt) return 0;
  let gestempelt = 0;
  for (const schluessel of await scanKeys(redis, 'cachly:lesson:best:*', { max: 1000 })) {
    const l = safeJsonParse<Record<string, unknown> | null>(await redis.get(schluessel), null);
    if (!l || l.projekt || !Array.isArray(l.tags) || !l.tags.includes('brain_from_git')) continue;
    await redis.set(schluessel, JSON.stringify({ ...l, projekt }), 'KEEPTTL');
    gestempelt++;
  }
  return gestempelt;
}
