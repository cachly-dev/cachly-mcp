/**
 * Titel gegen Text (02.12.2026): zwei echte Faelle muessen warnen,
 * gewoehnliche Lektionen nicht. Alle Texte sind nachgestellt.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import type { Redis } from 'ioredis';
import { MockRedis } from './redis-mock.js';
import { handleBrainTool } from '../handlers/brain.js';
import { pruefeTitelGegenText } from '../titel-widerspruch.js';

const NPM_TITEL = 'npm:publish-401-npm-token-ungueltig';
const NPM_TEXT = 'NPM_TOKEN ist wieder gueltig (erneuert am 02.12., laeuft bis 26.02.). Publish geht durch.';
const SEO_TITEL = 'seo:cachly-dev-kaum-im-index-anmeldung-fehlt';
const SEO_TEXT = 'Search Console ist eingerichtet, die Domain ist bestaetigt und die Sitemap eingereicht.';

describe('pruefeTitelGegenText', () => {
  it('echter Fall 1: Titel "ungueltig", Text "gueltig"', () => {
    const x = pruefeTitelGegenText(NPM_TITEL, NPM_TEXT);
    expect(x?.paar).toBe('ungueltig / gueltig');
    expect(x?.vorschlag).toBe('npm:publish-401-npm-token-gueltig');
  });
  it('echter Fall 2: Titel "fehlt", Text "eingerichtet"', () => {
    const x = pruefeTitelGegenText(SEO_TITEL, SEO_TEXT);
    expect(x?.paar).toBe('fehlt / eingerichtet');
    expect(x?.vorschlag).toBe('seo:cachly-dev-kaum-im-index-anmeldung-eingerichtet');
  });
  it('englisch und die Gegenrichtung', () => {
    expect(pruefeTitelGegenText('ci:token-expired', 'The token was renewed on Monday.')?.paar).toBe('abgelaufen / erneuert');
    expect(pruefeTitelGegenText('deploy:build-works', 'The build is broken since the Node bump.')?.paar).toBe('kaputt / geht');
    expect(pruefeTitelGegenText('ci:cache-off', 'The cache is now on for all jobs.')?.paar).toBe('aus / an');
    expect(pruefeTitelGegenText('ci:cache-an', 'Der Cache ist jetzt aus.')?.paar).toBe('aus / an');
  });
  it('nur ganze Segmente: "ungueltig" im Titel und im Text ist kein Widerspruch', () => {
    expect(pruefeTitelGegenText('npm:token-ungueltig', 'Der Token ist ungueltig. Neu erzeugen unter Access Tokens.')).toBeNull();
  });
  it('gewoehnliche Lektionen warnen nicht', () => {
    expect(pruefeTitelGegenText('deploy:port-8080', 'Der Deploy laeuft ueber Port 8080. Er geht an den Proxy.')).toBeNull();
    expect(pruefeTitelGegenText('db:migration-fehlt', 'Die Migration 0042 fehlt auf node-2; mit migrate up nachziehen.')).toBeNull();
    expect(pruefeTitelGegenText('auth:aus-dem-header-lesen', 'Der Benutzer kommt an im Header X-User an.')).toBeNull();
    expect(pruefeTitelGegenText('css:fonts-on-demand', 'Fonts werden erst beim Scrollen geladen.')).toBeNull();
  });
  it('Text nach den ersten 150 Zeichen zaehlt nicht', () => {
    const lang = 'x '.repeat(100) + 'gueltig';
    expect(pruefeTitelGegenText('npm:token-ungueltig', lang)).toBeNull();
  });
});

describe('learn_from_attempts: Warnung in der Antwort', () => {
  let redis: MockRedis;
  const getConn = async () => redis as unknown as Redis;
  const api = async () => ({ ok: false, status: 503, json: async () => ({}) }) as unknown as Response;
  const lerne = async (a: Record<string, unknown>) =>
    String(await handleBrainTool('learn_from_attempts', { instance_id: 'i1', outcome: 'success', ...a }, getConn, api));

  beforeEach(() => { redis = new MockRedis(); });

  it('Anlegen: beide echten Faelle warnen, Lektion ist gespeichert', async () => {
    for (const [topic, text] of [[NPM_TITEL, NPM_TEXT], [SEO_TITEL, SEO_TEXT]]) {
      const aus = await lerne({ topic, what_worked: text });
      expect(aus).toContain('Title contradicts the text');
      expect(await redis.get(`cachly:lesson:best:${topic}`)).toBeTruthy();
    }
  });

  it('die Warnung nennt das Paar und einen neuen Themennamen', async () => {
    const aus = await lerne({ topic: NPM_TITEL, what_worked: NPM_TEXT });
    expect(aus).toContain('ungueltig / gueltig');
    expect(aus).toContain('npm:publish-401-npm-token-gueltig');
  });

  it('Update: warnt ebenfalls', async () => {
    await lerne({ topic: NPM_TITEL, what_worked: 'Der Token ist ungueltig, 401 beim Publish.' });
    const aus = await lerne({ topic: NPM_TITEL, what_worked: NPM_TEXT, grund: 'Token wurde erneuert' });
    expect(aus).toContain('Title contradicts the text');
  });

  it('gewoehnliche Lektion: keine Warnung', async () => {
    const aus = await lerne({ topic: 'deploy:probe', what_worked: 'Der Deploy laeuft ueber das eigene Registry-Image.' });
    expect(aus).not.toContain('Title contradicts');
  });
});
