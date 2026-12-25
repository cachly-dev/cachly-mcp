/**
 * Warten auf die Freigabe im Terminal (Conversion-Sprint 1, 19.12.2026).
 *
 * mcp_events: 44 Geraete-Anmeldungen begonnen, 4 abgeschlossen. Wer den
 * Browser-Tab verlor oder ihn schloss, sah im Terminal nur Punkte, und der
 * Code stand weit oben ausserhalb des Bildes. Jetzt:
 *   - Enter oeffnet den Browser noch einmal (nur in einem echten Terminal),
 *   - alle 60 Sekunden stehen Code und Restzeit erneut da.
 *
 * Nur fuer den CLI-Weg (setup, autopilot). Im MCP-Werkzeugpfad gehoert stdin
 * dem Protokoll; dort darf nichts davon laufen. Ausnahme: browserSchritt ist
 * reiner Text und gilt fuer beide Wege.
 */

/**
 * Was der Mensch im Browser tun muss, in einem Satzteil (25.12.2026).
 *
 * Bis dahin stand im Werkzeugpfad "This completes automatically once you sign
 * in" und auf der Webseite dasselbe. Seit dort kein Code mehr von selbst
 * freigegeben wird (Schutz gegen untergeschobene Links), fehlt nach der
 * Anmeldung noch ein Klick. Wer dem Text glaubte, wartete vergeblich.
 *
 * Der Rueckfall ueber Keycloak zeigt dessen eigene Seite mit anderen Knoepfen.
 */
export function browserSchritt(codeVon: 'cachly' | 'keycloak' | undefined): string {
  return codeVon === 'keycloak'
    ? 'sign in and confirm the code'
    : 'sign in, then click "Connect my editor"';
}

/** Abstand zwischen zwei Erinnerungen mit Code und Restzeit. */
export const ERINNERUNG_MS = 60_000;

/** "29:05" aus Millisekunden; nie negativ. */
export function restZeit(ms: number): string {
  const sek = Math.max(0, Math.ceil(ms / 1000));
  const min = Math.floor(sek / 60);
  return `${min}:${String(sek % 60).padStart(2, '0')}`;
}

/** Hinweis direkt unter der Adresse. Nur, wenn Enter wirklich etwas tut. */
export function enterHinweis(enterMoeglich: boolean): string | null {
  return enterMoeglich ? '   Press Enter to reopen the browser.' : null;
}

/** Die Erinnerungszeile: Code, Restzeit und, wenn moeglich, der Enter-Hinweis. */
export function codeErinnerung(userCode: string, restMs: number, enterMoeglich: boolean): string {
  const satz = `   Still waiting. Code: ${userCode} (${restZeit(restMs)} left).`;
  return enterMoeglich ? `${satz} Press Enter to reopen the browser.` : satz;
}

/** Ist die naechste Erinnerung faellig? */
export function erinnerungFaellig(letzte: number, jetzt: number, abstand = ERINNERUNG_MS): boolean {
  return jetzt - letzte >= abstand;
}
