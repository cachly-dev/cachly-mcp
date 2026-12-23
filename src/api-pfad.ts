/**
 * Kennungen aus Werkzeugargumenten duerfen den API-Pfad nicht verlassen (Audit 12/2026).
 *
 * Die Argumente schreibt ein Sprachmodell, und das liest fremde Texte: eine
 * untergeschobene Share-ID `../../instances/<uuid>` machte aus
 * `DELETE /api/v1/brains/share/<id>` ein `DELETE /api/v1/instances/<uuid>` —
 * fetch loest `..` vor dem Senden auf, und der Schluessel des Nutzers gilt dort.
 */

const KENNUNG = /^[A-Za-z0-9_-]{1,128}$/;

/** Eine Kennung (UUID, Share-ID) als Pfadteil; alles andere wird abgelehnt. */
export function pfadTeil(wert: unknown, name: string): string {
  if (typeof wert !== 'string' || !KENNUNG.test(wert)) {
    // Der Wert selbst steht nicht in der Meldung: er kann fremder Text sein.
    throw new Error(`${name} is not a valid ID (letters, digits, "-" and "_" only).`);
  }
  return wert;
}

/** Zweite Sperre fuer jeden API-Aufruf: kein `.`/`..`-Abschnitt, kein Backslash, kein `#`. */
export function pruefeApiPfad(pfad: string): string {
  const weg = pfad.split('?', 1)[0];
  const teile = weg.replace(/%2e/gi, '.').split(/\/|%2f/i);
  // fetch entfernt Tab und Zeilenumbruch: `.\t.` waere danach `..`.
  if (!weg.startsWith('/') || /[\\#\u0000-\u0020]/.test(weg) || teile.some((t) => t === '.' || t === '..')) {
    throw new Error('Invalid API path (an ID contains characters that are not allowed).');
  }
  return pfad;
}
