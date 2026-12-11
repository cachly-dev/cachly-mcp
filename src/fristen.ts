/**
 * Fristen oben im Briefing (02.12.2026).
 *
 * Ein npm-Token lief am 26.11. ab (90 Tage nach dem 28.08.), und nichts
 * warnte vorher. Eine Lektion darf deshalb ein Ablaufdatum tragen
 * (`laeuft_ab`, ISO-Datum). session_start zeigt jede Lektion, deren Datum
 * in den naechsten 30 Tagen (oder dem eigenen frist_vorlauf) liegt oder schon vorbei ist, in einem kurzen
 * Block ganz oben, unabhaengig vom Fokus.
 *
 * Das ist KEIN Alterungsabzug im Ranking: das Datum gilt fuer eine Sache in
 * der Welt (Token, Zertifikat, Vertrag), nicht fuer das Alter der Lektion.
 */

export const FRIST_VORLAUF_TAGE = 30;
/** Grenzen fuer einen eigenen Vorlauf je Lektion (frist_vorlauf). */
export const FRIST_VORLAUF_MIN = 1;
export const FRIST_VORLAUF_MAX = 365;

/**
 * Eigener Vorlauf je Lektion (Karte rm_mx5qp38e_g61x, Luecke 1). Ein
 * Zertifikat mit 90 Tagen Beschaffung braucht mehr als 30 Tage Warnung, ein
 * Wochen-Token weniger. Liefert eine ganze Zahl in [1, 365] oder null.
 */
export function leseVorlauf(roh: unknown): number | null {
  if (roh === undefined || roh === null || roh === '') return null;
  const n = typeof roh === 'number' ? roh : Number(String(roh).trim());
  if (!Number.isInteger(n) || n < FRIST_VORLAUF_MIN || n > FRIST_VORLAUF_MAX) return null;
  return n;
}
const TAG_MS = 86_400_000;

/** Nimmt ein ISO-Datum (auch mit Uhrzeit) und gibt YYYY-MM-DD zurueck, sonst null. */
export function normalisiereFrist(roh: unknown): string | null {
  const s = String(roh ?? '').trim();
  if (!s) return null;
  const t = Date.parse(s);
  if (Number.isNaN(t)) return null;
  return new Date(t).toISOString().slice(0, 10);
}

export interface FristLektion {
  topic: string;
  laeuft_ab?: unknown;
  /** Der Kern der Lektion; die ersten Woerter stehen mit in der Fristzeile. */
  what_worked?: unknown;
  /** Abgeloeste Fassung (learn_from_attempts mit ersetzt): keine Frist mehr. */
  ersetzt_durch?: unknown;
  /** Die Tatsache galt nur bis hierher: vorbei heisst keine Frist mehr. */
  gilt_bis?: unknown;
  /** Eigener Vorlauf in Tagen; ohne gilt FRIST_VORLAUF_TAGE. */
  frist_vorlauf?: unknown;
}

/** Laenge des Auszugs aus what_worked in der Fristzeile. */
export const FRIST_AUSZUG_ZEICHEN = 100;

/**
 * Eine Lektion zaehlt fuer den Fristblock nur, solange sie gilt.
 *
 * Luecke vom 02.12.2026 (Karte rm_mx5qp38e_g61x): wer eine Frist-Lektion mit
 * `ersetzt` korrigiert, laesst die alte Fassung mit demselben laeuft_ab
 * stehen. Ohne diese Pruefung stand dieselbe Frist zweimal oben, einmal mit
 * dem ueberholten Text.
 */
export function fristGilt(l: FristLektion, jetzt: Date = new Date()): boolean {
  if (String(l.ersetzt_durch ?? '').trim()) return false;
  const bis = Date.parse(String(l.gilt_bis ?? ''));
  return Number.isNaN(bis) || bis > jetzt.getTime();
}

/** Die ersten Woerter von what_worked, an einer Wortgrenze gekuerzt. */
export function fristAuszug(roh: unknown, max: number = FRIST_AUSZUG_ZEICHEN): string {
  const s = String(roh ?? '').replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  const schnitt = s.slice(0, max);
  const wort = schnitt.lastIndexOf(' ');
  return `${(wort > max * 0.6 ? schnitt.slice(0, wort) : schnitt).replace(/[\s,;:.]+$/, '')} …`;
}

function wannText(tage: number): string {
  return tage < 0
    ? `${-tage} day${tage === -1 ? '' : 's'} ago`
    : tage === 0 ? 'today' : `in ${tage} day${tage === 1 ? '' : 's'}`;
}

function deutschesDatum(iso: string): string {
  const [j, m, t] = iso.split('-');
  return `${t}.${m}.${j}`;
}

function tagesStart(ms: number): number {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

/** Zeilen fuer den Briefing-Kopf; leer, wenn nichts ansteht. */
export function fristZeilen(lektionen: FristLektion[], jetzt: Date = new Date()): string[] {
  const heute = tagesStart(jetzt.getTime());
  const faellig: Array<{ topic: string; datum: string; tage: number; auszug: string }> = [];
  for (const l of lektionen) {
    if (!fristGilt(l, jetzt)) continue;
    const datum = normalisiereFrist(l.laeuft_ab);
    if (!datum) continue;
    const tage = Math.round((Date.parse(datum) - heute) / TAG_MS);
    if (tage <= (leseVorlauf(l.frist_vorlauf) ?? FRIST_VORLAUF_TAGE)) faellig.push({ topic: l.topic, datum, tage, auszug: fristAuszug(l.what_worked) });
  }
  if (!faellig.length) return [];
  faellig.sort((a, b) => a.tage - b.tage);
  const zeilen = faellig.map(({ topic, datum, tage, auszug }) =>
    `   ⏰ Deadline: \`${topic}\` expires on ${deutschesDatum(datum)} (${wannText(tage)})${tage < 0 ? ' — already past' : ''}`
    + (auszug ? `: ${auszug}` : ''));
  return [`⏰ **Deadlines (${faellig.length})**`, ...zeilen, ''];
}

/**
 * Die Frist auch dort zeigen, wo jemand die Lektion gezielt liest
 * (recall_best_solution). Leer, solange die Frist weiter als der Vorlauf weg
 * ist oder die Lektion nicht mehr gilt.
 */
export function fristHinweis(l: FristLektion, jetzt: Date = new Date()): string {
  if (!fristGilt(l, jetzt)) return '';
  const datum = normalisiereFrist(l.laeuft_ab);
  if (!datum) return '';
  const tage = Math.round((Date.parse(datum) - tagesStart(jetzt.getTime())) / TAG_MS);
  if (tage > (leseVorlauf(l.frist_vorlauf) ?? FRIST_VORLAUF_TAGE)) return '';
  return tage < 0
    ? `⏰ **DEADLINE PASSED** — this expired on ${deutschesDatum(datum)} (${wannText(tage)}). Renew it, then update laeuft_ab.`
    : `⏰ **Deadline:** expires on ${deutschesDatum(datum)} (${wannText(tage)}).`;
}
