import { describe, it, expect } from 'vitest';
import { kuerzeAnWortgrenze } from '../kuerzen.js';
import { normalisiereAccept } from '../http-accept.js';

describe('kuerzeAnWortgrenze (PRE-WARNING und andere Briefing-Zeilen)', () => {
  const text = '@orbit/ui 5.0: the checkout PayButton loses its loading state, so customers click twice and pay twice';
  it('kurzer Text bleibt unveraendert', () => {
    expect(kuerzeAnWortgrenze('kurz', 80)).toBe('kurz');
  });
  it('schneidet an der Wortgrenze und haengt … an (nie mitten im Wort)', () => {
    const k = kuerzeAnWortgrenze(text, 80);
    expect(k.length).toBeLessThanOrEqual(80);
    expect(k.endsWith('…')).toBe(true);
    // Das alte slice(0, 80) endete hier mitten im Wort "clic".
    expect(text.slice(0, 80)).toMatch(/clic$/);
    // Der Rumpf ist ein Anfang des Textes und endet vor einem Leerzeichen (ganzes Wort).
    const rumpf = k.slice(0, -1);
    expect(text.startsWith(rumpf)).toBe(true);
    expect(text.charAt(rumpf.length)).toBe(' ');
  });
  it('Grenze genau am Wortende: Wort bleibt ganz', () => {
    expect(kuerzeAnWortgrenze('aaa bbb ccc', 8)).toBe('aaa bbb…');
  });
  it('ein einziges langes Wort wird hart geschnitten', () => {
    expect(kuerzeAnWortgrenze('x'.repeat(50), 10)).toBe('xxxxxxxxx…');
  });
});

describe('normalisiereAccept (remote MCP: 406 wird zu JSON)', () => {
  it('nur application/json: Kopf ergaenzen und einfaches JSON antworten', () => {
    expect(normalisiereAccept('POST', 'application/json')).toMatchObject({ aendern: true, nurJson: true });
  });
  it('kein Accept-Kopf: dasselbe', () => {
    expect(normalisiereAccept('POST', undefined)).toMatchObject({ aendern: true, nurJson: true });
  });
  it('Stern/Stern gilt als "nimmt JSON"', () => {
    expect(normalisiereAccept('POST', '*/*')).toMatchObject({ aendern: true, nurJson: true });
  });
  it('beides angenommen: nichts aendert sich (Stream wie bisher)', () => {
    expect(normalisiereAccept('POST', 'application/json, text/event-stream')).toMatchObject({ aendern: false, nurJson: false });
  });
  it('nur Fremdes (text/html) und andere Methoden: nichts aendert sich', () => {
    expect(normalisiereAccept('POST', 'text/html').aendern).toBe(false);
    expect(normalisiereAccept('GET', 'application/json').aendern).toBe(false);
  });
});
