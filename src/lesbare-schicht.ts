/**
 * Klartext-Schicht ("📖") und Altersangabe im Abruf.
 *
 * Die API schreibt die Zusammenfassung unter `lesson:human:<topic>` (ohne
 * Namensraum); aeltere Staende kennen auch `cachly:lesson:human:<topic>`.
 * Wird die Lektion ueberschrieben, muss die Zusammenfassung des alten Textes
 * weg: Beim Schreiben loeschen wir beide Formen, beim Lesen zeigen wir sie
 * nur, wenn ihr Hash zum aktuellen what_worked passt. Nur Anzeige — die
 * Rangfolge bleibt unberuehrt (Lektion cachly-recall-decay-regresses-bench).
 */
import { createHash } from 'node:crypto';
import { safeJsonParse } from './utils.js';

interface RedisLesend {
  get(k: string): Promise<string | null>;
  mget?(...ks: string[]): Promise<Array<string | null>>;
}
interface RedisLoeschend { del(...k: string[]): Promise<unknown>; }

/** Fingerabdruck wie api/internal/brainsearch/humanlayer.go HumanHash. */
export function humanHash(whatWorked: string): string {
  return createHash('sha256').update(whatWorked.trim(), 'utf8').digest('hex').slice(0, 16);
}

export interface KlartextSchicht { title?: string; summary?: string; hash?: string }

/** Passt die Schicht zum aktuellen Lektionstext? Ohne Hash (Altbestand): ja. */
export function schichtPasst(schicht: KlartextSchicht, lektionJson: string | undefined): boolean {
  if (!schicht.hash) return true;
  const l = safeJsonParse<{ what_worked?: string }>(lektionJson ?? '', {});
  if (typeof l.what_worked !== 'string') return true;
  return schicht.hash === humanHash(l.what_worked);
}

/**
 * Liest die Schicht einer Lektion. Erst die Form, die die API schreibt
 * (`lesson:human:`), dann die mit Namensraum. Eine veraltete Schicht gibt es
 * nicht zurueck.
 */
export async function leseKlartextSchicht(
  redis: RedisLesend, lektionsKey: string, lektionJson: string | undefined,
): Promise<KlartextSchicht | null> {
  const topic = lektionsKey.slice(lektionsKey.indexOf('lesson:best:') + 'lesson:best:'.length);
  const raw = (await redis.get(`lesson:human:${topic}`).catch(() => null))
    ?? (await redis.get(`cachly:lesson:human:${topic}`).catch(() => null));
  if (!raw) return null;
  const h = safeJsonParse<KlartextSchicht>(raw, {});
  if (!h.title || !schichtPasst(h, lektionJson)) return null;
  return h;
}

/**
 * Laedt die Klartext-Schicht fuer mehrere Lektionen in EINEM Redis-Abruf
 * (`mget`), statt bis zu 2*N serielle GETs ueber das Netz zu schicken.
 */
export async function leseKlartextSchichtenBatch(
  redis: RedisLesend,
  eintraege: readonly { key: string; content?: string }[],
): Promise<Map<string, KlartextSchicht>> {
  const ergebnis = new Map<string, KlartextSchicht>();
  const lektionen = eintraege.filter((e) => e.key.includes('lesson:best:'));
  if (lektionen.length === 0) return ergebnis;

  const schluessel: string[] = [];
  for (const e of lektionen) {
    const topic = e.key.slice(e.key.indexOf('lesson:best:') + 'lesson:best:'.length);
    schluessel.push(`lesson:human:${topic}`, `cachly:lesson:human:${topic}`);
  }

  let werte: Array<string | null>;
  if (typeof redis.mget === 'function') {
    werte = await redis.mget(...schluessel).catch(() => new Array<string | null>(schluessel.length).fill(null));
  } else {
    werte = await Promise.all(schluessel.map((k) => redis.get(k).catch(() => null)));
  }

  for (let i = 0; i < lektionen.length; i++) {
    const raw = werte[i * 2] ?? werte[i * 2 + 1] ?? null;
    if (!raw) continue;
    const h = safeJsonParse<KlartextSchicht>(raw, {});
    if (!h.title || !schichtPasst(h, lektionen[i].content)) continue;
    ergebnis.set(lektionen[i].key, h);
  }
  return ergebnis;
}

/** Loescht die Schicht eines Themas unter beiden Schluesselformen. */
export async function loescheKlartextSchicht(redis: RedisLoeschend, topic: string): Promise<void> {
  try {
    await redis.del(`lesson:human:${topic}`, `cachly:lesson:human:${topic}`);
  } catch {
    // Best effort: die Lektion selbst ist schon gespeichert; der Hash blendet Altes beim Lesen aus.
  }
}

/**
 * Kurze Altersangabe fuer die Trefferkopfzeile: " · today", " · yesterday",
 * " · 12d ago". Ohne lesbare Zeit: leer (nie "NaN").
 */
export function altersMarke(lektionJson: string | undefined, jetztMs: number = Date.now()): string {
  const l = safeJsonParse<{ ts?: string; timestamp?: string; updated?: string }>(lektionJson ?? '', {});
  const zeitMs = new Date(l.ts ?? l.timestamp ?? l.updated ?? '').getTime();
  if (!Number.isFinite(zeitMs)) return '';
  const tage = Math.max(0, Math.round((jetztMs - zeitMs) / 86_400_000));
  return tage === 0 ? ' · today' : tage === 1 ? ' · yesterday' : ` · ${tage}d ago`;
}
