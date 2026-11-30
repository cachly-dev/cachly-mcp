import { describe, expect, it } from 'vitest';
import {
  MAX_HERKUNFT,
  STANDARD_HERKUENFTE,
  istLokaleHerkunft,
  leseErlaubteHerkuenfte,
  normiereHerkunft,
  pruefeHerkunft,
} from '../origin-pruefung.js';

const ERLAUBT = leseErlaubteHerkuenfte('https://werkzeug.example.test');

describe('Origin normieren', () => {
  it('schreibt Schema und Host klein und laesst den Standard-Port weg', () => {
    expect(normiereHerkunft('HTTPS://Claude.AI')).toBe('https://claude.ai');
    expect(normiereHerkunft('https://claude.ai:443')).toBe('https://claude.ai');
    expect(normiereHerkunft('http://localhost:80')).toBe('http://localhost');
    expect(normiereHerkunft('http://localhost:6274')).toBe('http://localhost:6274');
  });

  it('ein Schraegstrich am Ende ist erlaubt (Eintraege in MCP_ALLOWED_ORIGINS)', () => {
    expect(normiereHerkunft('https://werkzeug.example.test/')).toBe('https://werkzeug.example.test');
  });

  it('lehnt alles ab, was kein Origin ist', () => {
    for (const w of [
      '', '   ', 'null', 'claude.ai', 'file:///etc/passwd', 'ftp://example.com', 'chrome-extension://abc',
      'https://example.com/pfad', 'https://example.com/?a=1', 'https://example.com/#x', 'https://nutzer:pw@example.com',
      `https://${'a'.repeat(MAX_HERKUNFT)}.example`,
    ]) {
      expect(normiereHerkunft(w), w).toBeUndefined();
    }
  });
});

describe('localhost', () => {
  it('localhost, 127.0.0.1, [::1] und *.localhost auf jedem Port', () => {
    for (const w of ['http://localhost:6274', 'https://localhost', 'http://127.0.0.1:3000', 'http://[::1]:8080', 'http://app.localhost:5173']) {
      expect(istLokaleHerkunft(normiereHerkunft(w)!), w).toBe(true);
    }
  });

  it('Namen, die nur so aussehen, sind fremd', () => {
    for (const w of ['http://localhost.boese.example', 'http://127.0.0.1.nip.io', 'http://boese-localhost.example', 'http://10.0.0.5:3000', 'http://0.0.0.0:3000']) {
      expect(istLokaleHerkunft(normiereHerkunft(w)!), w).toBe(false);
    }
  });
});

describe('Erlaubte Herkuenfte lesen', () => {
  it('ohne Einstellung: genau die Standardliste', () => {
    expect([...leseErlaubteHerkuenfte(undefined)].sort()).toEqual([...STANDARD_HERKUENFTE].sort());
    expect([...leseErlaubteHerkuenfte('')].sort()).toEqual([...STANDARD_HERKUENFTE].sort());
  });

  it('Komma-Liste mit Leerzeichen wird normiert und ergaenzt die Standardliste', () => {
    const e = leseErlaubteHerkuenfte(' https://A.example.test , https://b.example.test:8443/ ,');
    expect(e.has('https://a.example.test')).toBe(true);
    expect(e.has('https://b.example.test:8443')).toBe(true);
    expect(e.has('https://claude.ai')).toBe(true);
  });

  it('ein kaputter Eintrag bricht den Start ab und nennt ihn', () => {
    expect(() => leseErlaubteHerkuenfte('https://ok.example.test,*')).toThrow(/MCP_ALLOWED_ORIGINS: "\*"/);
    expect(() => leseErlaubteHerkuenfte('example.com')).toThrow(/kein Origin/);
    expect(() => leseErlaubteHerkuenfte('https://example.com/pfad')).toThrow(/kein Origin/);
  });
});

describe('Urteil ueber den Origin-Kopf', () => {
  it('kein Kopf: ohne (Clients ausserhalb des Browsers)', () => {
    expect(pruefeHerkunft(undefined, ERLAUBT)).toEqual({ art: 'ohne' });
    expect(pruefeHerkunft([], ERLAUBT)).toEqual({ art: 'ohne' });
  });

  it('localhost, Standardliste und eingestellte Herkunft: erlaubt', () => {
    expect(pruefeHerkunft('http://localhost:6274', ERLAUBT)).toEqual({ art: 'erlaubt', herkunft: 'http://localhost:6274' });
    expect(pruefeHerkunft(['https://claude.ai'], ERLAUBT)).toEqual({ art: 'erlaubt', herkunft: 'https://claude.ai' });
    expect(pruefeHerkunft('https://werkzeug.example.test', ERLAUBT).art).toBe('erlaubt');
  });

  it('fremde Herkunft, wie sie ein DNS-Rebinding-Angriff mitbringt: abgelehnt', () => {
    expect(pruefeHerkunft('http://boese.example:3000', ERLAUBT)).toEqual({ art: 'abgelehnt', grund: 'fremd', herkunft: 'http://boese.example:3000' });
    // Eine Unterseite einer erlaubten Herkunft ist eine andere Herkunft.
    expect(pruefeHerkunft('https://evil.claude.ai', ERLAUBT).art).toBe('abgelehnt');
    expect(pruefeHerkunft('http://claude.ai', ERLAUBT).art).toBe('abgelehnt');
  });

  it('"null", kaputte Form und mehrere Koepfe: abgelehnt', () => {
    expect(pruefeHerkunft('null', ERLAUBT)).toMatchObject({ art: 'abgelehnt', grund: 'form' });
    expect(pruefeHerkunft('https://claude.ai/pfad', ERLAUBT)).toMatchObject({ art: 'abgelehnt', grund: 'form' });
    expect(pruefeHerkunft(['https://claude.ai', 'http://boese.example'], ERLAUBT)).toMatchObject({ art: 'abgelehnt', grund: 'mehrfach' });
    // Zwei Koepfe, die Node zu einem Text zusammenfuegt, sind keine gueltige Form.
    expect(pruefeHerkunft('https://claude.ai, http://boese.example', ERLAUBT).art).toBe('abgelehnt');
  });

  it('die Angabe fuers Log ist kurz und druckbar', () => {
    const u = pruefeHerkunft(`x\u0000\n${'y'.repeat(300)}`, ERLAUBT);
    expect(u.art).toBe('abgelehnt');
    if (u.art !== 'abgelehnt') return;
    expect(u.herkunft.length).toBeLessThanOrEqual(100);
    expect(u.herkunft).toMatch(/^[\x20-\x7e]*$/);
  });
});
