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

import { sichereKonto, type KontoErgebnis, type KontoOptionen } from './konto-anlegen.js';
import { sofortTestNochmal, sofortTestOffen } from './sofort-test.js';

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
export function brainNichtBereitText(name: string, status: string, befehl: string, bleibt = 'you stay signed in'): string {
  const nochmal = `Then run this again (${bleibt}):\n\n   ${befehl}\n`;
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

// ── Zuerst ohne Anmeldung (27.12.2026) ───────────────────────────────────────
//
// Abendbericht vom 26.12.2026, 7 Tage: Setup-Wizard 1 gestartet, 0 fertig. `setup`
// und `autopilot` verlangten ohne Schluessel immer die Anmeldung im Browser. Ein
// Werkzeugaufruf im Editor kommt seit dem 11.10.2026 ohne aus (zugang.ts): er legt
// ein Test-Brain an. Ausgerechnet wer den Befehl von der Startseite eingab, stand
// vor der Anmeldung. Jetzt nehmen beide zuerst das Test-Brain; anmelden kann man
// sich danach (`claim` behaelt das Brain, `login` nimmt das eigene).

const NPX = 'npx -y @cachly-dev/mcp-server@latest';

/** Frist je Anlauf fuer das Test-Brain. Ueblich ist eine Antwort in unter einer Sekunde. */
export const ANLAUF_FRIST_MS = 5000;

/** Pausen vor dem zweiten und dritten Anlauf. */
export const ANLAUF_PAUSEN_MS: readonly number[] = [400, 1200];

/**
 * Legt das Test-Brain an (konto-anlegen.ts). Nach einem Aussetzer gleich noch
 * einmal, hoechstens zweimal und nur innerhalb von `fristMs`. Nie nach einer klaren
 * Absage: die Gegenstelle laesst 5 Versuche je IP und Stunde zu. Und nie waehrend der
 * Abkuehlung: dann wird nur nachgesehen, ob ein anderer Prozess das Konto angelegt hat.
 */
export async function testBrainMitAusdauer(opt: KontoOptionen): Promise<KontoErgebnis> {
  const ende = Date.now() + opt.fristMs;
  const gesperrt = !sofortTestOffen();
  for (let n = 0; ; n++) {
    const konto = await sichereKonto({ ...opt, fristMs: ende - Date.now(), anfrageMs: ANLAUF_FRIST_MS });
    const pause = ANLAUF_PAUSEN_MS[n];
    const zuSpaet = pause === undefined || ende - Date.now() < pause + 500;
    // sofortTestNochmal() hebt die Abkuehlung auf, darum steht es zuletzt.
    if (konto.art !== 'gescheitert' || gesperrt || zuSpaet || !sofortTestNochmal()) return konto;
    await schlafe(pause);
  }
}

export interface SetupLage {
  /** process.argv[2] */
  befehl: string | undefined;
  /** Irgendein Schluessel ist da, auch ein abgelehnter: nie still ein zweites Konto. */
  hatSchluessel: boolean;
  /** --pair, --instance-id, CACHLY_BRAIN_INSTANCE_ID oder eine angefangene Anmeldung: es gibt schon ein Konto. */
  zeigtAufKonto: boolean;
  /** --api-url: die Ablage in ~/.cachly gehoert zur Standard-API. */
  eigenerServer: boolean;
  env: Record<string, string | undefined>;
}

/** Laeuft das hier unbeaufsichtigt auf einem Bau-Rechner? Dessen Heimordner ist danach weg, samt Schluessel. */
function istCi(env: Record<string, string | undefined>): boolean {
  return !!env.CI && !/^(0|false|no)$/i.test(env.CI.trim());
}

/** Darf die Einrichtung mit einem Test-Brain beginnen statt mit der Anmeldung? */
export function ohneAnmeldungMoeglich(l: SetupLage): boolean {
  return l.befehl !== 'login' && !l.hatSchluessel && !l.zeigtAufKonto && !l.eigenerServer && !istCi(l.env);
}

/** So lange wartet die Frage nach einem Konto. Danach geht es ohne Konto weiter. */
export const KONTO_FRAGE_S = 10;

/** Nur wer davor sitzt, weiss, ob es schon ein Konto gibt. Nie eine Huerde: Enter oder Warten genuegt. */
export const KONTO_FRAGE = 'Already have a cachly account? Type y to sign in.\n'
  + `New here? Press Enter (or wait ${KONTO_FRAGE_S} s) for a free test Brain, no account needed: `;

export function hatKonto(antwort: string | null): boolean {
  return /^\s*(y|yes|j|ja)\s*$/i.test(antwort ?? '');
}

/** Das Noetige von readline. */
export interface Fragesteller {
  question(frage: string, opt: { signal: AbortSignal }, antwort: (a: string) => void): void;
}

/** Stellt eine Frage und wartet hoechstens `fristMs`. null: niemand hat geantwortet. */
export function frageMitFrist(rl: Fragesteller, frage: string, fristMs: number): Promise<string | null> {
  return new Promise((fertig) => {
    const abbruch = new AbortController();
    const uhr = setTimeout(() => { abbruch.abort(); fertig(null); }, fristMs);
    rl.question(frage, { signal: abbruch.signal }, (a) => { clearTimeout(uhr); fertig(a); });
  });
}

/** So lange wartet eine freiwillige Frage am Ende der Einrichtung. */
export const FREIWILLIG_FRIST_S = 60;

/** readline, soweit eine freiwillige Frage es braucht. */
export interface FreiwilligerFragesteller extends Fragesteller {
  once(ereignis: 'close', hoerer: () => void): unknown;
  off(ereignis: 'close', hoerer: () => void): unknown;
}

/**
 * Eine freiwillige Frage, nachdem alles eingerichtet ist (02.01.2027). Warten
 * oder Strg+C ueberspringen sie, der Lauf geht weiter. Strg+C schliesst readline,
 * ohne je zu antworten: vorher endete setup dort mit "unsettled top-level await"
 * (Exit 13), ohne Git- und Editor-Hooks und ohne setup_completed.
 * null: uebersprungen, dann nicht weiterfragen.
 */
export function frageFreiwillig(rl: FreiwilligerFragesteller, frage: string, fristMs: number): Promise<string | null> {
  return new Promise((fertig) => {
    const abbruch = new AbortController();
    const ende = (a: string | null) => {
      clearTimeout(uhr);
      rl.off('close', zu);
      fertig(a === null ? null : a.trim());
    };
    const zu = () => ende(null);
    const uhr = setTimeout(() => { abbruch.abort(); ende(null); }, fristMs);
    rl.once('close', zu);
    rl.question(frage, { signal: abbruch.signal }, ende);
  });
}

/** Direkt nach dem Anlegen: was das ist, und der Weg fuer alle, die schon ein Konto haben. */
export function testBrainStart(neu: boolean): string {
  return `✓  ${neu ? 'Free test Brain created' : 'Using the free test Brain on this machine'}: no account, no sign-in, EU servers\n`
    + `   Already have a cachly account? Stop here (Ctrl+C) and run: ${NPX} login\n`;
}

/** Ganz am Ende: wo der Schluessel liegt, und wie das Brain bleibt. */
export function testBrainEnde(): string {
  return '   🔑 This is a test Brain without an account. Its key lives only on this machine.\n'
    + `      Keep it (dashboard, other computers):  ${NPX} claim\n`
    + `      Use the Brain of your own account:     ${NPX} login\n`;
}

/** Der nackte Startbefehl, von einem Menschen im Terminal eingegeben. */
export function startUebersicht(ordner: string): string {
  return [
    '',
    '🧠  cachly: one memory for all your AI coding tools',
    '',
    `   Folder:  ${ordner}`,
    '   Setup connects the AI editors it finds here and learns from your git history.',
    '   Takes about a minute. Free, and you can start without an account.',
    '',
    `   Same as:  ${NPX} autopilot`,
    `   Look first, change nothing:  ${NPX} demo`,
    '',
  ].join('\n');
}
