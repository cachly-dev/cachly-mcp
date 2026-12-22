/**
 * Ausdauer fuer `setup`, `autopilot` und `join` nach der Anmeldung (22.12.2026).
 *
 * Der Mensch hat sich angemeldet und im Browser bestaetigt; danach darf ein
 * einzelner Aussetzer den Lauf nicht mehr beenden. Vorher:
 *
 * 1. Instanzliste und Anlegen hatten genau einen Versuch und keine Frist. Ein
 *    502 waehrend eines Deploys war das Ende der Einrichtung.
 * 2. Nur ein laufendes Brain zaehlte. Ein Brain, das gerade startete oder
 *    schlief, hiess "this account has no running Brain".
 * 3. Die Meldung an den Trichter wurde abgeschickt und der Prozess in derselben
 *    Zeile beendet. Der Grund eines Abbruchs kam so nie an.
 */

const schlafe = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Pausen vor dem zweiten und dritten Versuch. */
export const PAUSEN_MS: readonly number[] = [1000, 3000];

/** Lohnt ein weiterer Versuch? Nur bei Aussetzern, nie bei einer klaren Absage (4xx). */
export function istAussetzer(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

/**
 * Ruft `anfrage` auf und wiederholt sie bei Netzfehler, 408, 429 und 5xx.
 * Gibt die letzte Antwort zurueck; wirft nur, wenn auch der letzte Versuch wirft.
 */
export async function mitAusdauer(
  anfrage: () => Promise<Response>,
  opts: { pausen?: readonly number[]; schlafen?: (ms: number) => Promise<void> } = {},
): Promise<Response> {
  const pausen = opts.pausen ?? PAUSEN_MS;
  const schlafen = opts.schlafen ?? schlafe;
  for (let versuch = 0; ; versuch++) {
    const letzter = versuch >= pausen.length;
    try {
      const res = await anfrage();
      if (letzter || !istAussetzer(res.status)) return res;
    } catch (e) {
      if (letzter) throw e;
    }
    await schlafen(pausen[versuch]!);
  }
}

/** Kommt dieses Brain von selbst (oder nach dem Wecken) auf `running`? */
export function brainKommtNoch(status: string | undefined): boolean {
  return status === undefined || ['provisioning', 'sleeping', 'waking', 'failed'].includes(status);
}

/** Satz fuer ein Brain, auf das Warten nichts nuetzt oder nichts genuetzt hat. */
export function brainNichtBereitText(name: string, status: string, befehl: string): string {
  const nochmal = `Then run this again (you stay signed in):\n\n   ${befehl}\n`;
  if (status === 'suspended') return `Your Brain "${name}" is suspended because of billing. Update the payment method: https://cachly.dev/billing\n${nochmal}`;
  if (status === 'pending_payment') return `Your Brain "${name}" is waiting for payment. Finish the checkout: https://cachly.dev/instances\n${nochmal}`;
  if (status === 'failed') return `Your Brain "${name}" did not start. We retry automatically; check it here: https://cachly.dev/instances\n${nochmal}`;
  if (brainKommtNoch(status)) return `Your Brain "${name}" is still starting (status: ${status}). Give it a minute. ${nochmal}`;
  return `Your Brain "${name}" cannot be used right now (status: ${status}). Check it here: https://cachly.dev/instances\n${nochmal}`;
}

/** Haelt abgeschickte Meldungen fest, damit ein Prozess vor dem Ende kurz auf sie warten kann. */
export class OffeneMeldungen {
  private readonly offen = new Set<Promise<unknown>>();

  merke(p: Promise<unknown>): void {
    const fertig: Promise<unknown> = p.catch(() => undefined).finally(() => { this.offen.delete(fertig); });
    this.offen.add(fertig);
  }

  /** Wartet auf alles Offene, hoechstens `fristMs`. Wirft nie. */
  async abwarten(fristMs = 1500): Promise<void> {
    if (this.offen.size === 0) return;
    let uhr: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      Promise.all([...this.offen]),
      new Promise<void>((r) => { uhr = setTimeout(r, fristMs); }),
    ]);
    clearTimeout(uhr);
  }
}
