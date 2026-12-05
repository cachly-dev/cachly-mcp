// Ein Update ohne neue Tatsache von jemand anderem ist eine Bestaetigung.
//
// ── Warum es das gibt (Cursor-Messung 05.12.2026, Befund E) ─────────────────
//
// Im Demo-Brain stand die Vorfall-Lektion `db:checkout-pool-size` (@heinrich via
// claude-code): Pool bei 20 lassen, 4 Repliken x 100 = 400 > max_connections=100,
// Dateien, Commit. Cursor (@lena) rief in jedem Lauf learn_from_attempts mit
// demselben Thema auf, um sie zu "bestaetigen". Die Grund-Pflicht hielt das
// nicht auf: erst "Update rejected", beim naechsten Aufruf kam ein Grund
// ("Same request again; verified still valid against pool.ts ..."). In 5 Laeufen
// wurde die Lektion 4-mal ueberschrieben; am Ende stand dort eine kurze
// Ablehnungsnotiz von @lena statt der Vorfall-Lektion.
//
// ── Die Regel ───────────────────────────────────────────────────────────────
//
//   Gleicher Schreiber (Autor, sonst     Update wie bisher. Umformulieren der
//   Agent; gleicherSchreiber)
//                                        eigenen Lektion bleibt erlaubt (die
//                                        entscheidende Zahl nach vorn holen).
//   Anderer Schreiber, neue Tatsache     Update wie bisher (mit grund).
//   Anderer Schreiber, keine neue        Bestaetigung: Text, Ergebnis und
//   Tatsache, gleiches Ergebnis          Urheber bleiben; nur verified_at und
//                                        das Pruefprotokoll aendern sich.
//   Anderer Schreiber, keine neue        Abgewiesen: ein Ergebniswechsel braucht
//   Tatsache, anderes Ergebnis           eine Tatsache, nicht nur einen Grund.
//   Schreiber unbekannt (alte Lektion)   Update wie bisher.
//
// "Tatsache" heisst: eine Zahl, ein Pfad oder Dateiname, ein Bezeichner mit _
// oder Binnenmajuskel. Woerter zaehlen nicht: eine Umformulierung bringt
// Woerter, eine Korrektur bringt (fast immer) eine Zahl, eine Datei oder einen
// Befehl. Datumsangaben zaehlen nicht ("geprueft am 05.12." ist keine neue
// Tatsache ueber die Sache).

/** Die Felder einer Lektion, die Tatsachen tragen. */
export interface TatsachenFelder {
  what_worked?: unknown;
  what_failed?: unknown;
  context?: unknown;
  file_paths?: unknown;
  commands?: unknown;
}

const DATUM = /^(\d{1,2}\.\d{1,2}\.(\d{2,4})?|\d{4}-\d{2}-\d{2}(t[\d:.]+z?)?)$/;
const ZAHL_MIT_EINHEIT = /^(\d+(?:[.,]\d+)?)([a-z%]{1,3})$/;

function alsText(x: unknown): string {
  if (typeof x === 'string') return x;
  if (Array.isArray(x)) return x.filter((e) => typeof e === 'string').join(' ');
  return '';
}

/** Fuegt einen Pfad und seinen Dateinamen hinzu ("src/db/pool.ts" und "pool.ts"). */
function pfadDazu(menge: Set<string>, pfad: string): void {
  const p = pfad.replace(/\\/g, '/').replace(/\/+$/, '');
  if (!p) return;
  menge.add(p);
  const name = p.split('/').pop();
  if (name) menge.add(name);
}

/** Die Tatsachen eines Textes, kleingeschrieben. */
export function tatsachenAus(text: string): Set<string> {
  const menge = new Set<string>();
  const roh = String(text ?? '').toLowerCase();
  for (const stueck of roh.split(/[\s()[\]{}<>,;"'`|*=]+/)) {
    // "replicas:4" und "max_connections=100" in ihre Teile; ":" in Adressen (http://) bleibt im Pfad.
    const teile = /^[a-z][a-z0-9+.-]*:\/\//.test(stueck) ? [stueck] : stueck.split(':');
    for (const t0 of teile) {
      const t = t0.replace(/^[.!?…-]+|[.!?…]+$/g, '');
      if (!t || DATUM.test(t)) continue;
      if (t.includes('/') || t.includes('\\')) { pfadDazu(menge, t); continue; }
      if (/[a-z0-9]\.[a-z][a-z0-9]{0,5}$/.test(t) && !/^\d/.test(t)) { menge.add(t); continue; }
      if (/\d/.test(t)) {
        const m = ZAHL_MIT_EINHEIT.exec(t);
        menge.add(m ? m[1]! : t);
        continue;
      }
      if (t.includes('_')) { menge.add(t); continue; }
    }
  }
  // Binnenmajuskel steht nur im Original (vor dem Kleinschreiben).
  for (const m of String(text ?? '').matchAll(/\b[a-z]+[A-Z][A-Za-z0-9]*\b/g)) menge.add(m[0].toLowerCase());
  return menge;
}

/** Alle Tatsachen einer Lektion (Text, Kontext, Dateien, Befehle). */
export function tatsachenDerLektion(l: TatsachenFelder): Set<string> {
  const menge = tatsachenAus([alsText(l.what_worked), alsText(l.what_failed), alsText(l.context), alsText(l.commands)].join(' '));
  if (Array.isArray(l.file_paths)) for (const p of l.file_paths) if (typeof p === 'string') pfadDazu(menge, p.toLowerCase());
  return menge;
}

/** Tatsachen der neuen Fassung, die in der alten fehlen. */
export function neueTatsachen(alt: TatsachenFelder, neu: TatsachenFelder): string[] {
  const vorher = tatsachenDerLektion(alt);
  return [...tatsachenDerLektion(neu)].filter((t) => !vorher.has(t));
}

function autorVon(author: unknown): string {
  return typeof author === 'string' ? author.trim().toLowerCase() : '';
}

function agentVon(source: unknown): string {
  const roh = source && typeof source === 'object' ? (source as { agent?: unknown }).agent : undefined;
  return typeof roh === 'string' && roh !== 'unbekannt' ? roh.split('/')[0]!.trim().toLowerCase() : '';
}

/**
 * Derselbe Schreiber? Tragen beide einen Autor, zaehlt nur der Autor (ein
 * Mensch mit zwei KIs bleibt ein Schreiber). Sonst der Agent ohne Version.
 * undefined: nicht zu sagen (alte Lektion ohne Herkunft) — dann gilt das
 * Update wie bisher.
 *
 * Gemessen am Haus-Brain (05.12.2026, 2506 Fassungspaare der letzten 90 Tage):
 * Fassungen ohne Agent neben solchen mit Agent sind haeufig; ein Vergleich
 * "Autor UND Agent" hielt dort 1290 Paare desselben Menschen fuer fremde
 * Schreiber. Mit dieser Regel: 475 Paare mit geaendertem Text, davon 348
 * gleicher Schreiber (61 ohne neue Tatsache, also Umformulierungen), 124 nicht
 * zu sagen, 3 fremd mit neuer Tatsache, 0 Bestaetigungen. Die Regel trifft
 * den Alltag dort also nicht. Messwerkzeug:
 * .agent/cachly/messungen/bestaetigung-messen.mts.
 */
export function gleicherSchreiber(
  a: { author?: unknown; source?: unknown },
  b: { author?: unknown; source?: unknown },
): boolean | undefined {
  const autorA = autorVon(a.author), autorB = autorVon(b.author);
  if (autorA && autorB) return autorA === autorB;
  const agentA = agentVon(a.source), agentB = agentVon(b.source);
  if (agentA && agentB) return agentA === agentB;
  return undefined;
}

export type UpdateArt = 'update' | 'bestaetigung' | 'ergebniswechsel-ohne-tatsache';

/**
 * Was ist dieses Update? Siehe die Regel oben. `alt` und `neu` tragen die
 * Tatsachen-Felder, `outcome`, `author` und `source`.
 */
export function updateArt(
  alt: TatsachenFelder & { outcome?: unknown; author?: unknown; source?: unknown },
  neu: TatsachenFelder & { outcome?: unknown; author?: unknown; source?: unknown },
): { art: UpdateArt; neu: string[] } {
  if (gleicherSchreiber(alt, neu) !== false) return { art: 'update', neu: [] };
  const dazu = neueTatsachen(alt, neu);
  if (dazu.length > 0) return { art: 'update', neu: dazu };
  return { art: alt.outcome === neu.outcome ? 'bestaetigung' : 'ergebniswechsel-ohne-tatsache', neu: [] };
}
