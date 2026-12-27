// Die Instanz eines Hooks — auch wenn niemand sie ihm gesagt hat oder er die falsche kennt.
//
// Anlass (18.12.2026): Lazy-Load-Clients (Antigravity CLI/IDE, Cursor, Codex, Windsurf)
// laden die MCP-Werkzeuge erst bei Bedarf. Der Hook-Prozess laeuft getrennt davon und
// findet die Instanz nur in Dateien (hook-zugang.ts). Zwei Faelle liessen ihn stumm bleiben:
//   1. Schluessel da, Instanz nirgends eingetragen → `if (!jwt || !instanceId) return ''`.
//      Der MCP-Server loest das ueber die API auf, der Hook nicht.
//   2. Eine Instanz steht fest (CLAUDE.md, .mcp.json), gehoert aber nicht zu diesem
//      Schluessel → die API antwortet 403/404, die Einblendung schweigt.
// Beides loest diese Datei ueber GET /api/v1/instances — der Schluessel kennt seine Brains.
// Ergebnis liegt 10 Minuten in tmpdir (PreInvocation feuert je Modellaufruf mehrfach).
// Wirft nie; im Zweifel bleibt der alte Wert (kein stilles Umbiegen bei Netzfehlern).

import { createHash } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const INSTANZ_ABLAGE_MS = 10 * 60_000;
/** So lange wartet ein Hook auf die Pruefung, wenn die API GENAU diese Angaben schon einmal beantwortet hat. */
export const INSTANZ_GEDULD_MS = 800;
const ABRUF_MS = 2500;

export interface InstanzAnfrage {
  apiUrl: string;
  jwt: string;
  /** Was die Dateien hergaben; '' = nichts. */
  instanceId: string;
  fetchFn?: typeof fetch;
  /** Nur Tests. */
  ablageOrdner?: string;
  jetzt?: number;
}

function ablage(a: InstanzAnfrage): string {
  const h = createHash('sha256').update(`${a.apiUrl}|${a.jwt}|${a.instanceId}`).digest('hex').slice(0, 16);
  return join(a.ablageOrdner ?? tmpdir(), `cachly-hook-instanz-${h}.json`);
}

function ausAblage(a: InstanzAnfrage, hoechstalter = INSTANZ_ABLAGE_MS): string | null {
  try {
    const j = JSON.parse(readFileSync(ablage(a), 'utf8')) as { id?: unknown; t?: unknown };
    if (typeof j.id === 'string' && typeof j.t === 'number' && (a.jetzt ?? Date.now()) - j.t < hoechstalter) return j.id;
  } catch { /* keine Ablage */ }
  return null;
}

function inAblage(a: InstanzAnfrage, id: string): void {
  try {
    const pfad = ablage(a);
    const tmp = `${pfad}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ id, t: a.jetzt ?? Date.now() }), { encoding: 'utf8', mode: 0o600 });
    renameSync(tmp, pfad);
  } catch { /* lieber ohne Ablage */ }
}

async function holeEigene(a: InstanzAnfrage): Promise<string | null> {
  const r = await (a.fetchFn ?? fetch)(`${a.apiUrl}/api/v1/instances`, {
    headers: { Authorization: `Bearer ${a.jwt}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(ABRUF_MS),
  });
  if (!r.ok) return null;
  const d = await r.json() as { data?: Array<{ id?: string; status?: string }> };
  const l = (d?.data ?? []).filter((i) => typeof i.id === 'string');
  return (l.find((i) => i.status === 'running') ?? l.find((i) => i.status === 'provisioning'))?.id ?? null;
}

/**
 * Die Instanz, die dieser Hook benutzen soll. '' = keine ermittelbar.
 *  - Keine festgelegt: die laufende Instanz des Schluessels.
 *  - Festgelegte, aber vom Schluessel nicht geoeffnet (403/404): ebenso.
 *  - Festgelegte, Netz/401/5xx: unveraendert.
 */
export async function loeseInstanzAuf(a: InstanzAnfrage): Promise<string> {
  if (!a.jwt) return a.instanceId;
  try {
    const gemerkt = ausAblage(a);
    if (gemerkt) return gemerkt;
    if (a.instanceId) {
      const r = await (a.fetchFn ?? fetch)(`${a.apiUrl}/api/v1/instances/${encodeURIComponent(a.instanceId)}`, {
        headers: { Authorization: `Bearer ${a.jwt}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(ABRUF_MS),
      });
      if (r.ok || (r.status !== 403 && r.status !== 404)) { if (r.ok) inAblage(a, a.instanceId); return a.instanceId; }
    }
    const eigene = await holeEigene(a);
    if (eigene) { inAblage(a, eigene); return eigene; }
  } catch { /* Netz weg: alter Wert */ }
  return a.instanceId;
}

/**
 * Wie loeseInstanzAuf, aber der Hook wartet nicht auf einen langsamen Server (27.12.2026): Unter
 * Last dauerte die Pruefung bis zu 5 s und frass bei Antigravity die halbe Gesamtfrist. Hat die API
 * dieselbe Frage (Adresse, Schluessel, Instanz) schon einmal beantwortet, gilt nach
 * INSTANZ_GEDULD_MS die alte Antwort, auch wenn sie aelter als zehn Minuten ist. Die Pruefung laeuft
 * weiter und gilt ab dem naechsten Hook-Lauf. Ein anderer Schluessel hat eine andere Ablage: fuer
 * ihn gibt es keine alte Antwort. Spaetestens nach `fristMs` gilt die festgelegte Instanz.
 */
export async function loeseInstanzRechtzeitig(a: InstanzAnfrage, fristMs = Infinity): Promise<string> {
  const vorher = ausAblage(a, Infinity);
  const geduld = Math.min(fristMs, vorher ? INSTANZ_GEDULD_MS : Infinity);
  const geprueft = loeseInstanzAuf(a);
  if (geduld === Infinity) return geprueft;
  return Promise.race([
    geprueft,
    new Promise<string>((r) => { setTimeout(() => r(vorher ?? a.instanceId), geduld).unref?.(); }),
  ]);
}
