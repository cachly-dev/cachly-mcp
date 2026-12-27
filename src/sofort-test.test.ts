import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  userAgent,
  sofortTestUrl,
  leseAntwort,
  holeSofortTest,
  sofortTestNochmal,
  sofortTestOffen,
  _sperreZuruecksetzen,
  ABKUEHLUNG_MS,
  GRENZE_SPERRE_MS,
} from './sofort-test.js';

describe('Sofort-Test: der neue Nutzer hat nach der Installation keinen Schritt mehr', () => {
  beforeEach(() => _sperreZuruecksetzen());

  describe('Herkunft im User-Agent', () => {
    // Die Gegenstelle nimmt das ERSTE Feld des User-Agent und legt es als
    // tenants.signup_client ab (model.ClientAusUserAgent). Steht die Herkunft
    // in einem Klammerzusatz, ist sie fuer die Auswertung unsichtbar.
    it('das erste Feld traegt die Herkunft, nicht ein Zusatz', () => {
      const ua = userAgent('0.10.138', { CACHLY_QUELLE: 'claude-code-plugin' });
      expect(ua.split(' ')[0]).toBe('cachly-claude-plugin/0.10.138'.replace('claude-plugin', 'claude-code-plugin'));
    });

    it('ohne gesetzte Quelle bleibt es der nackte MCP-Server', () => {
      expect(userAgent('1.2.3', {})).toBe('cachly-mcp/1.2.3');
    });

    // IstEigenerClient im API erkennt eigene Werkzeuge am Vorsatz "cachly-".
    // Faellt der weg, zaehlt jede Selbsteinrichtung als fremde Anmeldung —
    // und die Anmeldezahl im Bericht waere ploetzlich ein Verkaufssignal,
    // das keines ist.
    it('der Vorsatz cachly- steht immer davor', () => {
      for (const q of [undefined, 'claude-code-plugin', 'vscode', 'intellij']) {
        expect(userAgent('9.9.9', { CACHLY_QUELLE: q })).toMatch(/^cachly-/);
      }
    });

    it('eine erfundene Quelle mit Sonderzeichen wird nicht uebernommen', () => {
      // Sonst stuende fremder Text im signup_client und damit in einer
      // Telegram-Meldung.
      expect(userAgent('1.0.0', { CACHLY_QUELLE: 'boese quelle; DROP' })).toBe('cachly-mcp/1.0.0');
      expect(userAgent('1.0.0', { CACHLY_QUELLE: 'x'.repeat(80) })).toBe('cachly-mcp/1.0.0');
    });
  });

  describe('Adresse', () => {
    it('haengt den Pfad an, ohne doppelten Schraegstrich', () => {
      expect(sofortTestUrl('https://api.cachly.dev')).toBe('https://api.cachly.dev/auth/instant-trial');
      expect(sofortTestUrl('https://api.cachly.dev/')).toBe('https://api.cachly.dev/auth/instant-trial');
    });
  });

  describe('Antwort lesen', () => {
    it('nimmt eine vollstaendige Antwort an', () => {
      const t = leseAntwort({ api_key: 'cky_trial_x', instance_id: 'uuid-1', trial_ends_at: '2026-09-11T00:00:00Z' });
      expect(t).toEqual({ apiKey: 'cky_trial_x', instanzId: 'uuid-1', tarifEndetAm: '2026-09-11T00:00:00Z' });
    });

    // Eine halbe Antwort ist kein Zugang. Ein leerer String als Kennung waere
    // genau die stille Null, gegen die der ganze Weg gebaut ist: der Server
    // liefe, jeder Aufruf ginge ins Leere, und niemand saehe einen Fehler.
    it('eine Antwort ohne Kennung ist KEIN Zugang', () => {
      expect(leseAntwort({ api_key: 'cky_trial_x' })).toBeNull();
      expect(leseAntwort({ api_key: 'cky_trial_x', instance_id: '' })).toBeNull();
    });

    it('eine Antwort ohne Schluessel ist KEIN Zugang', () => {
      expect(leseAntwort({ instance_id: 'uuid-1' })).toBeNull();
    });

    it('Unsinn faellt durch', () => {
      for (const x of [null, undefined, 'text', 42, []]) expect(leseAntwort(x)).toBeNull();
    });
  });

  describe('Holen', () => {
    const antwortMit = (koerper: unknown, ok = true) =>
      (async () => ({ ok, json: async () => koerper })) as unknown as typeof fetch;

    it('speichert den Schluessel und gibt die Kennung zurueck', async () => {
      const gespeichert: string[] = [];
      const t = await holeSofortTest({
        apiUrl: 'https://api.test',
        version: '1.0.0',
        holen: antwortMit({ api_key: 'cky_trial_a', instance_id: 'uuid-a' }),
        speichern: (k) => gespeichert.push(k),
      });
      expect(t?.instanzId).toBe('uuid-a');
      expect(gespeichert).toEqual(['cky_trial_a']);
    });

    it('speichert NICHTS, wenn die Antwort unvollstaendig ist', async () => {
      const gespeichert: string[] = [];
      const t = await holeSofortTest({
        apiUrl: 'https://api.test',
        version: '1.0.0',
        holen: antwortMit({ api_key: 'cky_trial_a' }),
        speichern: (k) => gespeichert.push(k),
      });
      expect(t).toBeNull();
      expect(gespeichert).toEqual([]);
    });

    it('HTTP 429 gibt null, nicht eine halbe Einrichtung', async () => {
      const t = await holeSofortTest({
        apiUrl: 'https://api.test',
        version: '1.0.0',
        holen: antwortMit({ error: 'rate limited' }, false),
        speichern: () => {},
      });
      expect(t).toBeNull();
    });

    it('die Herkunft steht wirklich im abgeschickten Kopf', async () => {
      let gesehen = '';
      const holen = (async (_u: string, init: RequestInit) => {
        gesehen = String((init.headers as Record<string, string>)['User-Agent']);
        return { ok: true, json: async () => ({ api_key: 'k', instance_id: 'i' }) };
      }) as unknown as typeof fetch;
      await holeSofortTest({
        apiUrl: 'https://api.test',
        version: '0.10.138',
        holen,
        speichern: () => {},
        env: { CACHLY_QUELLE: 'claude-code-plugin' },
      });
      expect(gesehen).toBe('cachly-claude-code-plugin/0.10.138');
    });
  });

  /*
   * Ein Aussetzer ist keine Absage (27.12.2026). Bis 0.14.82 gab es genau eine
   * Anfrage je Prozess: ein 502 waehrend eines Deploys, und der neue Nutzer stand
   * bis zum Neustart des Editors vor der Browser-Anmeldung. Die sofortige
   * Wiederholung steht in setup-ausdauer.test.ts.
   */
  describe('Aussetzer und Absage', () => {
    beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); });
    afterEach(() => { vi.useRealTimers(); });

    const ja = () => new Response('{"api_key":"cky_trial_a","instance_id":"uuid-a"}', { status: 201 });
    const status = (n: number, koerper = '{"error":"x"}') => () => new Response(koerper, { status: n });
    const keinNetz = (): Response => { throw new TypeError('fetch failed'); };

    /** Gegenstelle mit fester Antwortfolge. */
    function probe(...folge: Array<() => Response>) {
      const lauf = { rufe: 0, gespeichert: [] as string[] };
      const hole = (speichern = (k: string) => { lauf.gespeichert.push(k); }) => holeSofortTest({
        apiUrl: 'https://api.test',
        version: '1.0.0',
        holen: (async () => (folge[lauf.rufe++] ?? folge.at(-1)!)()) as unknown as typeof fetch,
        speichern,
      });
      return { lauf, hole };
    }
    const spaeter = (ms: number) => vi.setSystemTime(Date.now() + ms);

    it.each([
      ['kein Netz', keinNetz],
      ['502 waehrend eines Deploys', status(502, 'bad gateway')],
      ['500', status(500)],
      ['408', status(408)],
      ['eine Anmeldeseite statt JSON (Hotel-WLAN)', status(200, '<html>')],
    ])('%s: wirft nie, sperrt nur kurz', async (_, aussetzer) => {
      const { lauf, hole } = probe(aussetzer, ja);
      expect(await hole()).toBeNull();
      // Sonst risse ein Werkzeugaufruf im Sekundentakt die Grenze der Gegenstelle.
      for (let i = 0; i < 5; i++) expect(await hole()).toBeNull();
      expect(lauf.rufe).toBe(1);
      expect(lauf.gespeichert).toEqual([]);

      spaeter(ABKUEHLUNG_MS - 1);
      expect(sofortTestOffen()).toBe(false);
      spaeter(1);
      expect(sofortTestOffen()).toBe(true);
      expect((await hole())?.instanzId).toBe('uuid-a');
      expect(lauf.gespeichert).toEqual(['cky_trial_a']);
    });

    it('nach einem Aussetzer darf der Aufrufer sofort noch einmal', async () => {
      const { lauf, hole } = probe(status(502), ja);
      await hole();
      expect(sofortTestNochmal()).toBe(true);
      expect((await hole())?.apiKey).toBe('cky_trial_a');
      expect(lauf.rufe).toBe(2);
    });

    it.each([
      ['400', status(400)],
      ['403', status(403)],
      ['404', status(404)],
      ['unvollstaendige Zusage: das Konto gibt es schon', status(201, '{"api_key":"cky_trial_a"}')],
      ['ein Test: mehr als einen gibt es nicht', ja],
    ])('%s: dieser Prozess fragt nie wieder', async (_, antwort) => {
      const { lauf, hole } = probe(antwort, ja);
      await hole();
      expect(sofortTestNochmal()).toBe(false);
      spaeter(24 * GRENZE_SPERRE_MS);
      expect(sofortTestOffen()).toBe(false);
      expect(await hole()).toBeNull();
      expect(lauf.rufe).toBe(1);
    });

    it('auch nicht, wenn der Schluessel sich nicht ablegen laesst: das Konto gibt es schon', async () => {
      const { lauf, hole } = probe(ja);
      expect(await hole(() => { throw new Error('EROFS'); })).toBeNull();
      expect(sofortTestNochmal()).toBe(false);
      expect(await hole()).toBeNull();
      expect(lauf.rufe).toBe(1);
    });

    /*
     * Die Gegenstelle laesst 5 Versuche je IP und Stunde zu. Wer trotzdem weiter
     * fragt, sperrt fuer eine Stunde JEDEN echten Nutzer hinter derselben Adresse
     * mit. Ein Firmennetz hat eine Adresse.
     */
    it('nach 429 ist eine Stunde Ruhe', async () => {
      const { lauf, hole } = probe(status(429), ja);
      expect(await hole()).toBeNull();
      expect(sofortTestNochmal()).toBe(false);
      spaeter(GRENZE_SPERRE_MS - 1);
      expect(await hole()).toBeNull();
      expect(lauf.rufe).toBe(1);
      spaeter(1);
      expect(await hole()).not.toBeNull();
    });

    it('zwei gleichzeitige Aufrufe: nur einer fragt', async () => {
      const { lauf, hole } = probe(ja);
      const beide = await Promise.all([hole(), hole()]);
      expect(lauf.rufe).toBe(1);
      expect(beide.filter(Boolean)).toHaveLength(1);
    });

    it('403 sign_in_required sagt dem Aufrufer, dass der Test abgeschaltet ist', async () => {
      let gemeldet = 0;
      await holeSofortTest({
        apiUrl: 'https://api.test',
        version: '1.0.0',
        holen: (async () => new Response('{"error":"sign_in_required"}', { status: 403 })) as unknown as typeof fetch,
        speichern: () => {},
        onAnmeldungNoetig: () => { gemeldet++; },
      });
      expect(gemeldet).toBe(1);
    });
  });
});
