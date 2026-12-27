// Sofort-Test — ein neuer Nutzer ist nach der Installation fertig, ohne einen
// einzigen weiteren Schritt.
//
// ── Warum es das gibt (28.08.2026) ──────────────────────────────────────────
//
// Wer das Claude-Code-Plugin installiert, hat danach: kein Konto, keine
// Brain-Kennung, keinen Schluessel. Der Server lief zwar, konnte aber nichts —
// und die Aufloesung in index.ts stieg an genau einer Zeile aus:
//
//     if (!JWT) return '';
//
// Wer schon angemeldet war und nur keine Instanz hatte, bekam automatisch
// eine. Wer NICHTS hatte, bekam nichts. Also genau der neue Nutzer, dem das
// Plugin die Einrichtung abnehmen sollte.
//
// Das Gegenstueck gibt es seit Monaten: POST /auth/instant-trial legt ein
// anonymes Konto samt Schluessel und Instanz an, ohne Anmeldung, in unter
// einer Sekunde. Die VS-Code-Erweiterung benutzt es seit Juli. Hier wird
// derselbe Weg gegangen.
//
// ── Was der Nutzer davon merkt ──────────────────────────────────────────────
//
// Nichts. Er ruft ein Werkzeug auf, es antwortet. Kein Formular, kein
// Schluessel, kein Kopieren. Nach 14 Tagen endet der Dev-Tarif, nicht der
// Zugang; wer bleiben will, verknuepft sein Konto.
//
// ── Was ausdruecklich NICHT passiert ────────────────────────────────────────
//
// Es wird KEIN Test geholt, wenn schon ein Schluessel da ist — auch kein
// abgelaufener oder falscher. Ein stiller zweiter Account waere schlimmer als
// eine Fehlermeldung: der Nutzer suchte seine Daten im falschen Brain.
//
// Und nach einer klaren Antwort (Test bekommen, abgelehnt, Grenze erreicht) wird
// in diesem Prozess nicht weiter gefragt. Die Gegenstelle laesst 5 Versuche je
// IP und Stunde zu; ein Werkzeugaufruf im Sekundentakt haette die Grenze in
// einer Minute gerissen und danach fuer eine Stunde jeden echten Nutzer hinter
// derselben Adresse mitgesperrt.
//
// ── Ein Aussetzer ist keine Absage (27.12.2026) ─────────────────────────────
//
// Bis 0.14.82 gab es genau EINE Anfrage je Prozess. Ein Funkloch oder ein 502
// waehrend eines Deploys genuegte, und der neue Nutzer stand fuer die ganze
// Lebenszeit des Editors vor der Browser-Anmeldung, obwohl der Test eine
// Sekunde spaeter da gewesen waere. Jetzt sperrt ein Aussetzer nur kurz: der
// Server fragt gleich noch zweimal (testBrainMitAusdauer in setup-ausdauer.ts),
// und nach ABKUEHLUNG_MS darf es ein spaeterer Aufruf wieder versuchen.
//
// Die Wiederholung steht bewusst nicht hier: diese Datei steckt auch im Hook-
// Buendel, und das muss unter 256 KiB bleiben (.github/workflows/mirror-skills.yml).
// Der Hook hat ohnehin kaum Zeit; nach ihm versucht es der Server.

import { saveApiKey } from './credentials.js';

/** Was die Gegenstelle zurueckgibt. Stand 28.08.2026, siehe instant_trial_handler.go. */
export interface SofortTest {
  apiKey: string;
  instanzId: string;
  /** Wann der Dev-Tarif endet. Der Schluessel selbst laeuft nicht ab. */
  tarifEndetAm?: string;
}

/**
 * Die Herkunft steht im User-Agent, und zwar im ERSTEN Feld.
 *
 * Die Gegenstelle nimmt genau das: `model.ClientAusUserAgent` schneidet das
 * erste Feld heraus und legt es als `tenants.signup_client` ab.
 * `IstEigenerClient` erkennt alles mit dem Vorsatz `cachly-` als eigenes
 * Werkzeug. Deshalb steht die Herkunft vorne und nicht in einem Klammerzusatz
 * — dort waere sie unsichtbar.
 *
 * Woher wir wissen, dass wir als Plugin laufen: das Plugin-Manifest setzt
 * CACHLY_QUELLE. Geraten wird nichts.
 */
export function userAgent(version: string, env: Record<string, string | undefined> = process.env): string {
  const quelle = env.CACHLY_QUELLE?.trim();
  const werkzeug = quelle && /^[a-z0-9-]{1,40}$/.test(quelle) ? `cachly-${quelle}` : 'cachly-mcp';
  return `${werkzeug}/${version}`;
}

/** Die Adresse der Gegenstelle. */
export function sofortTestUrl(apiUrl: string): string {
  return `${apiUrl.replace(/\/+$/, '')}/auth/instant-trial`;
}

/**
 * Liest die Antwort. Gibt null zurueck, wenn ein Pflichtfeld fehlt — eine
 * halbe Antwort ist kein Zugang, und ein leerer String als Kennung waere
 * genau die stille Null, gegen die dieser ganze Weg gebaut ist.
 */
export function leseAntwort(roh: unknown): SofortTest | null {
  if (!roh || typeof roh !== 'object') return null;
  const o = roh as Record<string, unknown>;
  const apiKey = typeof o.api_key === 'string' ? o.api_key : '';
  const instanzId = typeof o.instance_id === 'string' ? o.instance_id : '';
  if (!apiKey || !instanzId) return null;
  return {
    apiKey,
    instanzId,
    tarifEndetAm: typeof o.trial_ends_at === 'string' ? o.trial_ends_at : undefined,
  };
}

/** Wie lange die Anfrage hoechstens dauern darf, wenn niemand eine andere Frist nennt. */
export const SOFORT_TEST_FRIST_MS = 8000;

/** Nach einem Aussetzer: so lange fragt dieser Prozess nicht von selbst wieder. */
export const ABKUEHLUNG_MS = 60_000;

/** Nach 429: die Gegenstelle zaehlt je Stunde. */
export const GRENZE_SPERRE_MS = 3_600_000;

/** Bis dahin wird nicht gefragt. Infinity: in diesem Prozess gar nicht mehr. */
let gesperrtBis = 0;
/** Der letzte Fehlschlag sagte nichts ueber den Test: kein Netz, Zeitgrenze, 408, 5xx. */
let aussetzer = false;

/** Nur fuer Tests: setzt die Sperre zurueck. */
export function _sperreZuruecksetzen(): void {
  gesperrtBis = 0;
  aussetzer = false;
}

/**
 * Wuerde ein Versuch jetzt wirklich fragen? false waehrend eines Versuchs, nach
 * einem Erfolg, nach einer Absage und waehrend der Abkuehlung.
 */
export function sofortTestOffen(): boolean {
  return Date.now() >= gesperrtBis;
}

/** War der letzte Fehlschlag ein Aussetzer? Dann hebt das die Abkuehlung auf: gleich noch einmal. */
export function sofortTestNochmal(): boolean {
  if (aussetzer) gesperrtBis = 0;
  return aussetzer;
}

export interface SofortTestOptionen {
  apiUrl: string;
  version: string;
  /** Zum Einspeisen in Tests. */
  holen?: typeof fetch;
  /** Zum Einspeisen in Tests. */
  speichern?: (key: string) => void;
  /** Wird gerufen, wenn die Gegenstelle 403 sign_in_required meldet (Sofort-Test aus). */
  onAnmeldungNoetig?: () => void;
  env?: Record<string, string | undefined>;
  /**
   * Frist der Anfrage in Millisekunden. Der MCP-Server wartet bis zu 8 s
   * (Standard); der SessionStart-Hook hat ein Zeitbudget und nimmt weniger
   * (konto-anlegen.ts).
   */
  fristMs?: number;
}

/**
 * Holt einen Sofort-Test. Gibt null zurueck, wenn es nicht geklappt hat —
 * der Aufrufer arbeitet dann ohne Brain weiter und sagt das auch.
 *
 * Wirft NIE. Ein Server, der beim Start an der Einrichtung stirbt, ist
 * schlimmer als einer ohne Brain.
 */
export async function holeSofortTest(opt: SofortTestOptionen): Promise<SofortTest | null> {
  if (!sofortTestOffen()) return null;
  // Gilt waehrend des Versuchs und bleibt nach einem Erfolg und nach einer Absage.
  gesperrtBis = Infinity;
  aussetzer = true;
  try {
    const antwort = await (opt.holen ?? fetch)(sofortTestUrl(opt.apiUrl), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': userAgent(opt.version, opt.env ?? process.env),
      },
      body: '{}',
      signal: AbortSignal.timeout(opt.fristMs ?? SOFORT_TEST_FRIST_MS),
    });
    const status = antwort.status;
    if (!antwort.ok) {
      aussetzer = status === 408 || status >= 500;
      if (status === 429) gesperrtBis = Date.now() + GRENZE_SPERRE_MS;
      if (status === 403 && (await antwort.json() as { error?: unknown })?.error === 'sign_in_required') opt.onAnmeldungNoetig?.();
    } else {
      const test = leseAntwort(await antwort.json());
      // Ab hier gibt es das Konto. Auch wenn etwas fehlt oder die Ablage scheitert: kein zweites.
      aussetzer = false;
      if (test) (opt.speichern ?? saveApiKey)(test.apiKey);
      return test;
    }
  } catch { /* Offline, Zeitueberschreitung, eine Seite statt JSON. Der Aufrufer meldet es. */ }
  if (aussetzer) gesperrtBis = Date.now() + ABKUEHLUNG_MS;
  return null;
}
