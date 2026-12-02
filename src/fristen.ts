/**
 * Fristen oben im Briefing (02.12.2026).
 *
 * Ein npm-Token lief am 26.11. ab (90 Tage nach dem 28.08.), und nichts
 * warnte vorher. Eine Lektion darf deshalb ein Ablaufdatum tragen
 * (`laeuft_ab`, ISO-Datum). session_start zeigt jede Lektion, deren Datum
 * in den naechsten 30 Tagen liegt oder schon vorbei ist, in einem kurzen
 * Block ganz oben, unabhaengig vom Fokus.
 *
 * Das ist KEIN Alterungsabzug im Ranking: das Datum gilt fuer eine Sache in
 * der Welt (Token, Zertifikat, Vertrag), nicht fuer das Alter der Lektion.
 */

export const FRIST_VORLAUF_TAGE = 30;
const TAG_MS = 86_400_000;

/** Nimmt ein ISO-Datum (auch mit Uhrzeit) und gibt YYYY-MM-DD zurueck, sonst null. */
export function normalisiereFrist(roh: unknown): string | null {
  const s = String(roh ?? '').trim();
  if (!s) return null;
  const t = Date.parse(s);
  if (Number.isNaN(t)) return null;
  return new Date(t).toISOString().slice(0, 10);
}

export interface FristLektion { topic: string; laeuft_ab?: unknown }

function tagesStart(ms: number): number {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

/** Zeilen fuer den Briefing-Kopf; leer, wenn nichts ansteht. */
export function fristZeilen(lektionen: FristLektion[], jetzt: Date = new Date()): string[] {
  const heute = tagesStart(jetzt.getTime());
  const faellig: Array<{ topic: string; datum: string; tage: number }> = [];
  for (const l of lektionen) {
    const datum = normalisiereFrist(l.laeuft_ab);
    if (!datum) continue;
    const tage = Math.round((Date.parse(datum) - heute) / TAG_MS);
    if (tage <= FRIST_VORLAUF_TAGE) faellig.push({ topic: l.topic, datum, tage });
  }
  if (!faellig.length) return [];
  faellig.sort((a, b) => a.tage - b.tage);
  const zeilen = faellig.map(({ topic, datum, tage }) => {
    const [j, m, t] = datum.split('-');
    const wann = tage < 0
      ? `${-tage} day${tage === -1 ? '' : 's'} ago`
      : tage === 0 ? 'today' : `in ${tage} day${tage === 1 ? '' : 's'}`;
    return `   ⏰ Deadline: \`${topic}\` expires on ${t}.${m}.${j} (${wann})${tage < 0 ? ' — already past' : ''}`;
  });
  return [`⏰ **Deadlines (${faellig.length})**`, ...zeilen, ''];
}
