/**
 * gratis-grenze.ts — Wertgrenze der Free-Stufe: 50 aktive Lektionen.
 *
 * Morgenbericht 20.12.2026: ein anonymer Sofort-Test machte 392 Aufrufe und 71
 * Lektionen in 7 Tagen und brachte 0 EUR und 0 Konto-Uebernahmen. Die alte
 * Grenze (500 Abrufe im Monat) trifft erst, wenn jemand lange genug bleibt; die
 * Lektionen sind der Wert, den ein Mensch nicht verlieren will.
 *
 * Regeln (die Tests in gratis-grenze.test.ts halten sie fest):
 *  - Nur die Stufe `free` ist begrenzt. Unbekannter Tarif (API nicht erreichbar)
 *    heisst: NICHT begrenzen. Schreiben darf nie an einem Netzfehler scheitern.
 *  - Es zaehlen AKTIVE Lektionen: archivierte zaehlen nicht (Ausweg 2).
 *  - Nur eine NEUE Lektion wird abgewiesen. Ein Update einer vorhandenen Lektion
 *    legt nichts an und geht immer durch. Gelesen wird immer; geloescht wird nie.
 *
 * Die Zahl steht auch in der API (api/internal/handler/gratis_grenze.go); der
 * Test gratis-grenze.test.ts liest die Go-Datei und wird rot, wenn sie
 * auseinanderlaufen.
 */
import { cachlyUrl } from './cachly-url.js';
import { istArchiviert } from './einblendung-zulassung.js';
import { UEBERNAHME_BEFEHL } from './konto-bruecke.js';
import { istTrialSchluessel } from './stack-erkennung.js';

export const FREE_LEKTIONEN_GRENZE = 50;

/** Zaehlerstaende, bei denen ein Sofort-Test-Brain einmal an die Sicherung erinnert wird. */
export const SICHERUNGS_STAENDE: readonly number[] = [10, 25, 45];

/** Nur `free` ist begrenzt; leer oder unbekannt heisst unbegrenzt. */
export function istBegrenzterTarif(tier: string | undefined | null): boolean {
  return typeof tier === 'string' && tier.trim().toLowerCase() === 'free';
}

/** Minimaler Redis-Ausschnitt, damit die Zaehlung ohne Server pruefbar ist. */
export interface ZaehlRedis {
  scanStream(opts: { match: string; count?: number }): NodeJS.EventEmitter;
  mget(...keys: string[]): Promise<Array<string | null>>;
}

/** Aktive (nicht archivierte, nicht ersetzte) Lektionen unter cachly:lesson:best:*. */
export async function zaehleAktiveLektionen(redis: ZaehlRedis): Promise<number> {
  const keys: string[] = [];
  const strom = redis.scanStream({ match: 'cachly:lesson:best:*', count: 500 });
  await new Promise<void>((ok, fehler) => {
    strom.on('data', (b: string[]) => keys.push(...b));
    strom.on('end', () => ok());
    strom.on('error', fehler);
  });
  const einmalig = [...new Set(keys)];
  let aktiv = 0;
  for (let i = 0; i < einmalig.length; i += 200) {
    const rohe = await redis.mget(...einmalig.slice(i, i + 200));
    for (const roh of rohe) {
      if (!roh) continue;
      try {
        const l = JSON.parse(roh) as object;
        if (!istArchiviert(l)) aktiv++;
      } catch {
        aktiv++; // kaputtes JSON ist trotzdem eine Lektion im Bestand
      }
    }
  }
  return aktiv;
}

/** true, wenn eine NEUE Lektion die Grenze sprengen wuerde. */
export function grenzeErreicht(tier: string | undefined | null, aktiv: number, istNeu: boolean): boolean {
  return istNeu && istBegrenzterTarif(tier) && aktiv >= FREE_LEKTIONEN_GRENZE;
}

/** Die Antwort auf Lektion #51: sagt, was los ist, was erhalten bleibt und zwei Auswege. */
export function grenzeText(topic: string, aktiv: number): string {
  return [
    `🛑 **Free limit reached: ${aktiv} of ${FREE_LEKTIONEN_GRENZE} active lessons.** \`${topic}\` was NOT stored.`,
    `Nothing is lost: every lesson you have stays readable and searchable, and nothing was deleted.`,
    `→ Keep growing the Brain with **Solo (€9.90/month)**, no limit on lessons: ${cachlyUrl('/pricing', 'upgrade')}`,
    `→ Or free up room: archive lessons you no longer need (archived ones do not count), then store this one again.`,
  ].join('\n');
}

/**
 * Ein Satz fuer ein Sofort-Test-Brain bei genau 10, 25 und 45 aktiven Lektionen.
 * Kein Zaehler im Speicher: der Stand selbst ist der Ausloeser, ein neuer Prozess
 * zeigt ihn nicht noch einmal (eine Lektion erreicht jeden Stand nur einmal).
 * '' fuer jeden anderen Schluessel und Stand.
 */
export function sicherungsHinweis(schluessel: string | undefined | null, aktivNachSchreiben: number): string {
  if (!istTrialSchluessel(schluessel)) return '';
  if (!SICHERUNGS_STAENDE.includes(aktivNachSchreiben)) return '';
  return `🔒 ${aktivNachSchreiben} lessons on a Brain without an account: secure it free with your email, 1 command: \`${UEBERNAHME_BEFEHL}\``;
}
