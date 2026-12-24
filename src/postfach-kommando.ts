/**
 * Befehlszeile: `npx -y @cachly-dev/mcp-server postfach warten --an <werkzeug>
 * --leser <id> [--hoechstens 8h]` (KI-Postfach Stufe 3, Welle C2).
 *
 * Eigene Datei, damit der gebuendelte Hook nur den Weckhinweis aus
 * postfach-warten.ts mitnimmt, nicht das Lesen der Zugangsdaten.
 * Schluessel und Brain wie im Hook: Umgebung, .mcp.json, ~/.cachly/credentials.json.
 */

import { leseFlag } from './cli-argumente.js';
import { findeInstanz, findePostfachName, findeSchluessel, hookUmfeld, type HookUmfeld } from './hook-zugang.js';
import { postfachLeser, postfachName } from './postfach.js';
import { leseDauer, wartePost, wartenBefehl, WARTEN_HOECHSTENS_MS, type WartenOptionen } from './postfach-warten.js';

const LESER_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

const HILFE = [
  'Usage: npx -y @cachly-dev/mcp-server@latest postfach warten [--an <tool>] [--leser <reader-id>] [--hoechstens <8h|30m|90s>]',
  '',
  'Waits until another AI tool writes to <tool> (default: claude) through the Brain, then prints',
  'the message and exits 0. Meant to run in the background, so an idle session is woken.',
  'Without a message it ends after --hoechstens (default 8h).',
].join('\n');

export interface KommandoAbhaengigkeiten {
  umfeld?: HookUmfeld;
  schreibe?: (text: string) => Promise<void>;
  fehler?: (zeile: string) => void;
  warten?: Partial<WartenOptionen>;
}

/** "45 s", "30 min", "8 h". Vorher stand unter einer Minute "within 0 min". */
export function dauerAnzeige(ms: number): string {
  if (ms < 60_000) return `${Math.max(1, Math.round(ms / 1000))} s`;
  if (ms % 3_600_000 === 0) return `${ms / 3_600_000} h`;
  return `${Math.round(ms / 60_000)} min`;
}

function standardSchreibe(text: string): Promise<void> {
  return new Promise((resolve) => process.stdout.write(text, () => resolve()));
}

/** Fuehrt `postfach <unterbefehl>` aus und gibt den Exit-Code zurueck. Wirft nie. */
export async function postfachKommando(argv: readonly string[], d: KommandoAbhaengigkeiten = {}): Promise<number> {
  const schreibe = d.schreibe ?? standardSchreibe;
  const fehler = d.fehler ?? ((z: string) => process.stderr.write(`${z}\n`));
  try {
    if (argv[0] !== 'warten') {
      fehler(HILFE);
      return argv[0] === '--help' || argv[0] === 'help' ? 0 : 2;
    }
    const u = d.umfeld ?? hookUmfeld();
    const jwt = findeSchluessel(u);
    const instanceId = findeInstanz(u);
    if (!jwt || !instanceId) {
      fehler('postfach warten: no cachly API key or Brain found. Run: npx -y @cachly-dev/mcp-server@latest autopilot');
      return 2;
    }
    const an = postfachName(leseFlag(argv, 'an') ?? (findePostfachName(u) || 'claude'));
    if (!an) {
      fehler("postfach warten: --an must be a tool name (a-z, 0-9, '-')");
      return 2;
    }
    const leser = (leseFlag(argv, 'leser') ?? postfachLeser(an, null)).trim().toLowerCase();
    if (!LESER_RE.test(leser)) {
      fehler("postfach warten: --leser must be a reader id (a-z, 0-9, '-', max 64)");
      return 2;
    }
    const dauerText = leseFlag(argv, 'hoechstens');
    const hoechstensMs = dauerText === undefined ? WARTEN_HOECHSTENS_MS : leseDauer(dauerText);
    if (hoechstensMs === undefined) {
      fehler('postfach warten: --hoechstens needs a duration like 8h, 30m or 90s');
      return 2;
    }
    const apiUrl = u.env.CACHLY_API_URL || 'https://api.cachly.dev';
    const r = await wartePost({ apiUrl, jwt, instanceId }, { an, leser, hoechstensMs, log: fehler, ...d.warten });
    if (r.art === 'post') {
      await schreibe(`${r.text}\n\nTo keep listening, start it again in the background:\n  ${wartenBefehl(an, leser)}\n`);
      return 0;
    }
    if (r.art === 'zeit') {
      await schreibe(`postfach warten: no message for ${an} within ${dauerAnzeige(hoechstensMs)}. Not restarted.\n`);
      return 0;
    }
    if (r.art === 'zugang') {
      // Auf stdout: die Sitzung, die geweckt wird, liest nur das.
      await schreibe(r.status === 401
        ? 'postfach warten: your cachly key is no longer accepted (HTTP 401). Sign in again: npx -y @cachly-dev/mcp-server@latest autopilot. Then start this command again.\n'
        : 'postfach warten: this key may not read the inbox of this Brain (HTTP 403). Check the Brain ID, or ask its owner for access.\n');
      return 1;
    }
    return 0; // Elternprozess weg: niemand liest mehr mit.
  } catch (e) {
    fehler(`postfach warten: ${(e as Error)?.message ?? e}`);
    return 1;
  }
}
