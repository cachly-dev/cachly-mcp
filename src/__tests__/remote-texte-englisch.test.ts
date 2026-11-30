import { describe, expect, it } from 'vitest';
import { ANLEITUNG_OHNE_KOPF, nurLokalText } from '../remote-zugang.js';
import { KEIN_BRAIN_TEXT, tokenFehlerText } from '../remote-oauth.js';

/**
 * Die Texte des Remote-Servers (mcp.cachly.dev) lesen Clients in aller Welt.
 * Bis 30.11.2026 begannen sie deutsch ("Dieser Remote-MCP-Server ...").
 */
const DEUTSCH = /\b(Dieser|Schluessel|Bitte|nicht|gerade|Anmeldung|Konto|deine?n?|Kopf|zum Beispiel|Lieber|Zugangstoken|Unterschrift|ungueltig)\b/;

describe('Texte des Remote-Servers sind englisch', () => {
  it('Anleitung ohne Kopf, kein Brain, nur lokal und alle Token-Fehler', () => {
    const texte = [
      ANLEITUNG_OHNE_KOPF, KEIN_BRAIN_TEXT, nurLokalText('autopilot'),
      ...(['aussteller', 'abgelaufen', 'noch-nicht-gueltig', 'zielgruppe', 'typ', 'inhaber', 'algorithmus', 'schluessel-unbekannt', 'unterschrift', 'jwks-fehlt', 'form'] as const)
        .map((f) => tokenFehlerText(f as never)),
    ];
    for (const t of texte) expect(t, t.slice(0, 60)).not.toMatch(DEUTSCH);
    expect(ANLEITUNG_OHNE_KOPF.startsWith('This remote MCP server')).toBe(true);
  });
});
