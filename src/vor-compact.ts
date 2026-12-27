// PreCompact (Claude Code): den Merkzettel aus dem Protokoll fortschreiben und der Zusammenfassung sagen,
// was sie behalten soll.
//
// Der Weg eines Verdichtens:
//   1. PreCompact liest, was seit dem letzten Mal im Protokoll dazukam (merkzettel.ts), und legt den Zettel
//      ab: lokal, geschwaerzt, je Sitzung. Fehlt der Hook (aeltere `init`-Einrichtung), holt SessionStart
//      das nach (ambient-hook.ts): dort steht derselbe Pfad zum Protokoll.
//   2. Die Ausgabe ist der Hinweis fuer die Zusammenfassung (laut Hook-Doku). Wird er nicht genutzt, schadet
//      er nicht.
//   3. Mit Schluessel geht derselbe Text an POST /api/v1/instances/:id/context (dieselbe Ablage wie
//      remember_context), hoechstens 1 s lang.
//   4. SessionStart mit source "compact" stellt den Anker (anker.ts) vor alles andere.
//
// Belegt am 16.12.2026: Nach dem Verdichten bleibt die session_id gleich (ein echtes Protokoll mit
// compact_boundary: 6631 Eintraege, eine einzige ID).

import { baueAnker } from './anker.js';
import { bestandPfad, leseBestand } from './bestand-datei.js';
import { schwaerze } from './geheimnis-filter.js';
import { leseZettel, nimmProtokoll, schreibeZettel } from './merkzettel.js';
import { projektKontext, trenne } from './projekt-bereich.js';
import { meldeKopf } from './melde-weg.js';

/** So lange darf der Aufruf an /context dauern. Die Gesamtfrist von PreCompact liegt bei 1,5 s. */
export const VOR_COMPACT_ABRUF_MS = 1000;

export interface VorCompactNutzlast {
  session_id?: string;
  transcript_path?: string;
  cwd?: string;
  trigger?: string;
  custom_instructions?: string | null;
}

export interface VorCompactAufruf {
  payload: VorCompactNutzlast;
  heim: string;
  projekt: string;
  /** Ohne Schluessel und Instanz bleibt es beim lokalen Zettel. */
  cfg?: { apiUrl: string; jwt: string; instanceId: string } | null;
  kopf?: Record<string, string>;
  env?: Record<string, string | undefined>;
  fetchFn?: typeof fetch;
}

/** Schreibt den Zettel fort. Gibt den Hinweis fuer die Zusammenfassung zurueck oder '' (nichts zu sagen). Wirft nie. */
export async function vorCompactSichern(a: VorCompactAufruf): Promise<string> {
  try {
    const p = a.payload;
    const sitzung = typeof p.session_id === 'string' ? p.session_id : '';
    const zettel = leseZettel(a.heim, a.projekt, sitzung);
    nimmProtokoll(zettel, p.transcript_path, p.cwd ?? a.projekt);
    schreibeZettel(a.heim, a.projekt, sitzung, zettel);
    const lektionen = (a.cfg?.instanceId && leseBestand(bestandPfad(a.cfg.instanceId))?.lessons) || [];
    const { hier } = trenne(lektionen, projektKontext(a.projekt, { heim: a.heim, lektionen, env: a.env }));
    const anweisung = typeof p.custom_instructions === 'string' ? schwaerze(p.custom_instructions.trim().slice(0, 300)).text : '';
    const text = [anweisung && `/compact: ${anweisung}`, baueAnker(hier, zettel).text].filter(Boolean).join('\n');
    if (!text) return '';
    if (a.cfg?.jwt && a.cfg.instanceId) {
      const schluessel = `vor-compact_${(sitzung || 'ohne-sitzung').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80)}`;
      await (a.fetchFn ?? fetch)(`${a.cfg.apiUrl}/api/v1/instances/${a.cfg.instanceId}/context`, {
        method: 'POST',
        headers: { ...meldeKopf(a.cfg.jwt), ...a.kopf },
        body: JSON.stringify({ key: schluessel, content: text, ttl: 2 * 86400 }),
        signal: AbortSignal.timeout(VOR_COMPACT_ABRUF_MS),
      }).catch(() => undefined);
    }
    return `Keep these facts in the summary (cachly). Leave out what is listed as no longer valid:\n${text}`;
  } catch {
    return '';
  }
}
