/**
 * „Ich habe nachgeprüft" — die Gegenrichtung zu „Lesen ist kein Prüfen".
 *
 * ── Warum es das gibt ─────────────────────────────────────────────────────
 *
 * Bis 0.10.165 setzte JEDER Abruf `verified_at` auf jetzt. Das Feld heisst
 * „geprueft" und wurde von einer Handlung gesetzt, die nichts nachprueft.
 * Das wurde behoben — und damit entstand ein zweites Problem, das wir am
 * 05.09.2026 beim Messen von Stufe 6 gefunden haben:
 *
 *   `verified_at` laesst sich seither NUR NOCH beim Schreiben setzen.
 *
 * Jede Lektion verfaellt also unaufhaltsam, und der einzige Ausweg ist, sie
 * vollstaendig neu zu schreiben — was `grund` verlangt, also eine Begruendung
 * fuer eine Aenderung, die gar keine ist. Die ehrliche Haelfte war gebaut,
 * die brauchbare fehlte.
 *
 * ── Was hier NICHT passiert ───────────────────────────────────────────────
 *
 * Der Server fuehrt den gespeicherten Befehl NIEMALS selbst aus. Ein Befehl,
 * den ein Server aus einem GETEILTEN Speicher heraus ausfuehrt, ist eine
 * Hintertuer: wer schreiben darf, fuehrt dann auf fremder Maschine aus.
 *
 * Hier wird nur das ERGEBNIS entgegengenommen, das ein Mensch oder ein Agent
 * mitbringt, der ohnehin Rechte auf dieser Maschine hat.
 *
 * ── Und was ein Fehlschlag NICHT tut ──────────────────────────────────────
 *
 * Er loescht nichts. Eine Lektion, deren Pruefung fehlschlaegt, ist nicht
 * automatisch falsch — vielleicht war der Dienst nur gerade aus. Sie wird
 * MARKIERT, der Abruf warnt, und ein Mensch entscheidet, was sie ersetzt.
 *
 * ── Woran sie gescheitert ist (`ursache`, 11.11.2026) ─────────────────────
 *
 * Reid Marlow auf dev.to: eine Pruefung, die an der Umgebung scheitert
 * (Staging laeuft in die Zeitgrenze, das Lockfile hinkt), stellt eine
 * gueltige Regel unter Verdacht. Wer "FEHLGESCHLAGEN" liest, ueberspringt sie.
 * Heinrichs Antwort: "'Assertion failed' is news about the note. 'Staging
 * timed out' is news about the day."
 *
 * Darum die Fehlerart:
 *   - `aussage` (oder keine Angabe): die Pruefung lief und die Behauptung
 *     haelt nicht. Markiert wie bisher.
 *   - `umgebung`: die Pruefung kam gar nicht bis zur Behauptung. Die Lektion
 *     wird NICHT markiert; der Abruf zeigt nur einen leisen Hinweis.
 * Eine bestandene Pruefung hebt beides auf.
 */

/** Woran eine Pruefung gescheitert ist. */
export type Ursache = 'aussage' | 'umgebung';

/** Wie die Meldung hereinkommt. */
export interface Pruefmeldung {
  topic?: unknown;
  /** Hat die Pruefung die Behauptung bestaetigt? */
  haelt?: unknown;
  /** Womit geprueft wurde — der Befehl, der wirklich lief. */
  geprueft_mit?: unknown;
  /** Was stattdessen gefunden wurde, wenn es nicht haelt. */
  befund?: unknown;
  /** Nur bei haelt=false: lag es an der Aussage oder an der Umgebung? */
  ursache?: unknown;
}

/** Was in der Lektion landet. */
export interface Pruefeintrag {
  topic: string;
  haelt: boolean;
  ts: string;
  geprueft_mit?: string;
  befund?: string;
  ursache?: Ursache;
}

export interface Geprueft {
  ok: true;
  eintrag: Pruefeintrag;
}
export interface Abgelehnt {
  ok: false;
  grund: string;
}

/**
 * Wie lang ein mitgeschickter Befehl hoechstens sein darf.
 *
 * Nicht Willkuer: der Befehl wird spaeter im Abruf ANGEZEIGT, und der Abruf
 * hat ein Zeichenbudget. Dieselbe Grenze wie beim Pruefhinweis im Badge.
 */
export const BEFEHL_GRENZE = 200;
/** Ein Befund ist eine Zeile Klartext, kein Protokoll. */
export const BEFUND_GRENZE = 400;

function text(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

/**
 * Prueft die Meldung, bevor sie irgendetwas veraendert.
 *
 * Streng bei `haelt`: ein fehlendes Feld wird NICHT als `false` gelesen und
 * auch nicht als `true`. Beides waere geraten, und geraten wird hier nicht —
 * die eine Richtung setzt eine Lektion faelschlich auf frisch, die andere
 * markiert sie faelschlich als gefallen.
 */
export function pruefeMeldung(
  eingabe: Pruefmeldung,
  jetzt: string,
): Geprueft | Abgelehnt {
  const topic = text(eingabe.topic);
  if (!topic) {
    return { ok: false, grund: '`topic` is missing: which lesson was checked?' };
  }

  if (typeof eingabe.haelt !== 'boolean') {
    return {
      ok: false,
      grund: '`haelt` must be true or false. Without it the report is a guess: '
        + 'one way it marks the lesson fresh, the other way it marks a correct '
        + 'lesson as failed.',
    };
  }
  const haelt = eingabe.haelt;

  const befehl = text(eingabe.geprueft_mit);
  if (befehl.length > BEFEHL_GRENZE) {
    return {
      ok: false,
      grund: `\`geprueft_mit\` is ${befehl.length} characters long, the limit is `
        + `${BEFEHL_GRENZE}. The command is shown in recalls and has a budget there.`,
    };
  }
  if (befehl.includes('\n')) {
    return { ok: false, grund: '`geprueft_mit` must be ONE command on one line.' };
  }

  const befund = text(eingabe.befund);
  if (befund.length > BEFUND_GRENZE) {
    return {
      ok: false,
      grund: `\`befund\` is ${befund.length} characters long, the limit is `
        + `${BEFUND_GRENZE}. One plain line, not a log.`,
    };
  }

  // Ein Fehlschlag ohne Befund ist eine Behauptung ohne Inhalt. Wer meldet,
  // dass etwas nicht mehr stimmt, muss sagen, was er stattdessen gesehen hat
  // — sonst kann die naechste Sitzung damit nichts anfangen und die Warnung
  // ist nur Laerm.
  if (!haelt && !befund) {
    return {
      ok: false,
      grund: 'A failed check needs `befund`: what did you see instead? '
        + 'A warning without content is noise, and the next session cannot '
        + 'use it.',
    };
  }

  // Auch die Fehlerart wird nicht geraten. Ein unbekannter Wert ist eine
  // Absage, kein stilles `aussage`: wer "env" schreibt, meint `umgebung`,
  // und ihn trotzdem als gefallen zu markieren waere genau der Fehler, gegen
  // den das Feld angetreten ist.
  const rohUrsache = eingabe.ursache;
  let ursache: Ursache | undefined;
  if (rohUrsache !== undefined && rohUrsache !== null && rohUrsache !== '') {
    if (rohUrsache !== 'aussage' && rohUrsache !== 'umgebung') {
      return {
        ok: false,
        grund: '`ursache` is "aussage" (the check ran, the claim does not hold) '
          + 'or "umgebung" (the check never reached the claim: timeout, '
          + 'service down, stale lockfile).',
      };
    }
    // Bei einer bestandenen Pruefung gibt es keine Fehlerart.
    if (!haelt) ursache = rohUrsache;
  }

  const eintrag: Pruefeintrag = { topic, haelt, ts: jetzt };
  if (befehl) eintrag.geprueft_mit = befehl;
  if (befund) eintrag.befund = befund;
  if (ursache) eintrag.ursache = ursache;
  return { ok: true, eintrag };
}

/**
 * Was die Meldung an der gespeicherten Lektion aendert.
 *
 * Getrennt von der Pruefung, damit sich beides einzeln testen laesst — und
 * damit sichtbar bleibt, wie WENIG hier passiert. Der Fehlschlag setzt eine
 * Markierung; er loescht nichts, ueberschreibt nichts und aendert den Text
 * der Lektion nicht.
 */
export function wendeAn(
  lektion: Record<string, unknown>,
  eintrag: Pruefeintrag,
): Record<string, unknown> {
  const neu = { ...lektion };
  if (eintrag.haelt) {
    neu.verified_at = eintrag.ts;
    neu.confidence = 1.0;
    // Eine bestandene Pruefung hebt eine fruehere gefallene auf. Sonst
    // warnte der Abruf ewig weiter, obwohl jemand nachgesehen hat. Dasselbe
    // gilt fuer den Hinweis auf eine gestoerte Umgebung.
    delete neu.pruefung_gefallen_am;
    delete neu.pruefung_befund;
    delete neu.pruefung_umgebung_am;
    delete neu.pruefung_umgebung_befund;
  } else if (eintrag.ursache === 'umgebung') {
    // Nachricht ueber den Tag, nicht ueber die Lektion. Nichts wird markiert,
    // und eine fruehere gefallene Pruefung bleibt, wie sie war: die gestoerte
    // Umgebung hat sie weder bestaetigt noch widerlegt.
    neu.pruefung_umgebung_am = eintrag.ts;
    neu.pruefung_umgebung_befund = eintrag.befund;
  } else {
    neu.pruefung_gefallen_am = eintrag.ts;
    neu.pruefung_befund = eintrag.befund;
    // Diese Pruefung kam bis zur Behauptung; der Hinweis auf eine gestoerte
    // Umgebung ist damit ueberholt.
    delete neu.pruefung_umgebung_am;
    delete neu.pruefung_umgebung_befund;
    // `verified_at` bleibt, wie es war. Ein Fehlschlag macht die Lektion
    // nicht juenger und nicht aelter — er macht sie fraglich.
  }
  const spur = Array.isArray(neu.pruefspur) ? [...neu.pruefspur] : [];
  spur.push(eintrag);
  // Die letzten zwanzig genuegen: wer oefter prueft, will die Entwicklung
  // sehen, nicht das Archiv.
  neu.pruefspur = spur.slice(-20);
  return neu;
}
