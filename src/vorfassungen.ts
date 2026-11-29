export const VORFASSUNGEN_TAGE = 90;
export const VORFASSUNGEN_HOECHSTENS = 100;
export const VORFASSUNG_PRAEFIX = 'cachly:lessons:';

/**
 * Haengt eine Vorfassung an den Verlauf eines Themas, kappt auf die letzten
 * VORFASSUNGEN_HOECHSTENS Eintraege und setzt VORFASSUNGEN_TAGE Tage Frist.
 *
 * Wie lange die Vorfassungen einer Lektion aufgehoben werden (Karte
 * aboul7puomq7, aufgeworfen von pm25coder: bei Git ist "was stand hier
 * vorher" ein git log entfernt).
 *
 * Verlauf der Entscheidung: Am 31.08.2026 wurde die Frist auf ein Jahr
 * gesetzt (#555), weil 49 % der Lektionen mindestens einmal ueberschrieben
 * sind. Am 29.11.2026 zurueck auf 90 Tage, weil das Datenschutzkonzept 90
 * Tage nennt und die Frist an einer einzigen Stelle stehen soll.
 *
 * Die Groesse ist doppelt gedeckelt (100 Eintraege je Thema, Frist). Die
 * ehrliche Grenze: die Kundeninstanzen laufen mit allkeys-lru; unter
 * Speicherdruck faellt die Historie VOR den Lektionen, egal welche Frist hier
 * steht.
 */
export async function merkeVorfassung(
  redis: {
    rpush(k: string, v: string): Promise<unknown>;
    ltrim(k: string, a: number, b: number): Promise<unknown>;
    expire(k: string, s: number): Promise<unknown>;
  },
  topic: string,
  eintrag: string,
): Promise<void> {
  const schluessel = `${VORFASSUNG_PRAEFIX}${topic}`;
  await redis.rpush(schluessel, eintrag);
  await redis.ltrim(schluessel, -VORFASSUNGEN_HOECHSTENS, -1);
  await redis.expire(schluessel, VORFASSUNGEN_TAGE * 86400);
}
