import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { PassThrough } from 'node:stream';
import {
  ANLAUF_FRIST_MS, ANLAUF_PAUSEN_MS, brainNichtBereitText, frageFreiwillig, frageMitFrist, hatKonto, KONTO_FRAGE, KONTO_FRAGE_S,
  ohneAnmeldungMoeglich, startUebersicht, testBrainEnde, testBrainMitAusdauer, testBrainStart, type SetupLage,
} from './setup-ausdauer.js';
import { _sperreZuruecksetzen, sofortTestOffen } from './sofort-test.js';

/*
 * Wer bekommt zuerst ein Test-Brain, und wer die Anmeldung? Der Ablauf selbst
 * laeuft als Prozess in __tests__/ohne-anmeldung-prozess.test.ts.
 */

const NEU: SetupLage = { befehl: 'autopilot', hatSchluessel: false, zeigtAufKonto: false, eigenerServer: false, env: {} };

describe('ohneAnmeldungMoeglich', () => {
  it.each(['autopilot', 'setup', 'autosetup'])('%s auf einem frischen Rechner: ja', (befehl) => {
    expect(ohneAnmeldungMoeglich({ ...NEU, befehl })).toBe(true);
  });

  it.each<[string, Partial<SetupLage>]>([
    ['login heisst: mein Konto', { befehl: 'login' }],
    ['ein Schluessel ist da, auch ein abgelehnter', { hatSchluessel: true }],
    ['Brain oder Code zeigen auf ein Konto', { zeigtAufKonto: true }],
    ['eigener Server', { eigenerServer: true }],
    ['Bau-Rechner', { env: { CI: 'true' } }],
    ['Bau-Rechner mit CI=1', { env: { CI: '1' } }],
  ])('%s: nein', (_, lage) => {
    expect(ohneAnmeldungMoeglich({ ...NEU, ...lage })).toBe(false);
  });

  it.each(['', 'false', '0'])('CI=%j ist kein Bau-Rechner', (CI) => {
    expect(ohneAnmeldungMoeglich({ ...NEU, env: { CI } })).toBe(true);
  });
});

describe('testBrainMitAusdauer', () => {
  let heim: string;
  beforeEach(() => { _sperreZuruecksetzen(); heim = mkdtempSync(join(tmpdir(), 'cachly-ausdauer-')); });
  afterEach(() => { rmSync(heim, { recursive: true, force: true }); });

  const ja = () => new Response('{"api_key":"cky_trial_a","instance_id":"11111111-2222-3333-4444-555555555555"}', { status: 201 });
  const aus = (n: number) => () => new Response('{"error":"x"}', { status: n });
  const keinNetz = (): Response => { throw new TypeError('fetch failed'); };

  async function hole(fristMs: number, ...folge: Array<() => Response>) {
    let rufe = 0;
    const anfang = Date.now();
    const konto = await testBrainMitAusdauer({
      apiUrl: 'https://api.test', version: '1.0.0', fristMs, home: heim,
      holen: (async () => (folge[rufe++] ?? folge.at(-1)!)()) as unknown as typeof fetch,
    });
    return { konto, rufe, dauer: Date.now() - anfang };
  }

  it('zwei Aussetzer, dann klappt es: Schluessel und Brain liegen danach in der Ablage', async () => {
    const { konto, rufe } = await hole(12_000, keinNetz, aus(502), ja);
    expect(konto.art).toBe('angelegt');
    expect(rufe).toBe(3);
    const ablage = JSON.parse(readFileSync(join(heim, '.cachly', 'credentials.json'), 'utf8'));
    expect(ablage).toMatchObject({ apiKey: 'cky_trial_a', instanceId: '11111111-2222-3333-4444-555555555555' });
  });

  it('nach drei Aussetzern ist Schluss, und dieser Prozess ruht erst einmal', async () => {
    const { konto, rufe } = await hole(12_000, keinNetz);
    expect(konto).toEqual({ art: 'gescheitert', grund: 'kein-test' });
    expect(rufe).toBe(3);
    expect(sofortTestOffen()).toBe(false);
  });

  it('waehrend der Abkuehlung fragt niemand, aber das Konto eines anderen Prozesses zaehlt', async () => {
    await hole(300, keinNetz);
    const { konto, rufe } = await hole(12_000, ja);
    expect(konto.art).toBe('gescheitert');
    expect(rufe).toBe(0);

    const kennung = '99999999-2222-3333-4444-555555555555';
    mkdirSync(join(heim, '.cachly'), { recursive: true });
    writeFileSync(join(heim, '.cachly', 'credentials.json'), JSON.stringify({ apiKey: 'cky_trial_b', instanceId: kennung }));
    const danach = await hole(12_000, ja);
    expect(danach.konto).toMatchObject({ art: 'vorhanden', apiKey: 'cky_trial_b', instanzId: kennung });
    expect(danach.rufe).toBe(0);
  });

  it.each([403, 404, 429])('%s ist eine klare Antwort: kein zweiter Anlauf', async (status) => {
    const { konto, rufe } = await hole(12_000, aus(status), ja);
    expect(konto.art).toBe('gescheitert');
    expect(rufe).toBe(1);
  });

  it('bleibt in der Frist des Aufrufers', async () => {
    const { rufe, dauer } = await hole(1000, keinNetz);
    expect(rufe).toBe(2); // der dritte Anlauf passte nicht mehr hinein
    expect(dauer).toBeLessThan(1000);
  });

  it('eine Anfrage, die haengt, laesst Zeit fuer eine zweite (Server: 12 s)', () => {
    expect(2 * ANLAUF_FRIST_MS + ANLAUF_PAUSEN_MS[0]! + 500).toBeLessThan(12_000);
  });
});

describe('Die Frage nach einem Konto ist nie eine Huerde', () => {
  function terminal() {
    const tasten = new PassThrough();
    const bild = new PassThrough();
    let text = '';
    bild.on('data', (c) => { text += String(c); });
    const rl = createInterface({ input: tasten, output: bild });
    return { rl, tippe: (t: string) => tasten.write(t), text: () => text };
  }

  it('Enter: weiter ohne Konto', async () => {
    const t = terminal();
    const antwort = frageMitFrist(t.rl, KONTO_FRAGE, 5000);
    t.tippe('\n');
    expect(await antwort).toBe('');
    expect(hatKonto(await antwort)).toBe(false);
    expect(t.text()).toContain('no account needed');
    t.rl.close();
  });

  it('y: anmelden', async () => {
    const t = terminal();
    const antwort = frageMitFrist(t.rl, KONTO_FRAGE, 5000);
    t.tippe('y\n');
    expect(hatKonto(await antwort)).toBe(true);
    t.rl.close();
  });

  it('niemand antwortet: nach der Frist geht es von selbst weiter, und die naechste Frage klappt', async () => {
    const t = terminal();
    expect(await frageMitFrist(t.rl, KONTO_FRAGE, 20)).toBeNull();
    expect(hatKonto(null)).toBe(false);
    const naechste = frageMitFrist(t.rl, 'weiter? ', 5000);
    t.tippe('gut\n');
    expect(await naechste).toBe('gut');
    t.rl.close();
  });

  it.each([['y', true], ['Yes', true], [' ja ', true], ['n', false], ['', false], ['yolo', false]])('%j -> %s', (a, soll) => {
    expect(hatKonto(a)).toBe(soll);
  });

  it('nennt die Wartezeit, die wirklich gilt', () => {
    expect(KONTO_FRAGE).toContain(`wait ${KONTO_FRAGE_S} s`);
  });
});

describe('Freiwillige Fragen am Ende halten nichts auf', () => {
  function terminal() {
    const tasten = new PassThrough();
    const rl = createInterface({ input: tasten, output: new PassThrough() });
    return { rl, tippe: (t: string) => tasten.write(t) };
  }

  it('Antwort ohne Leerraum, und die naechste Frage klappt', async () => {
    const t = terminal();
    const hoerer = t.rl.listenerCount('close');
    const antwort = frageFreiwillig(t.rl, 'Admin? ', 5000);
    t.tippe(' y \n');
    expect(await antwort).toBe('y');
    // Kein Hoerer bleibt liegen.
    expect(t.rl.listenerCount('close')).toBe(hoerer);
    t.rl.close();
  });

  it('niemand antwortet: null nach der Frist', async () => {
    const t = terminal();
    expect(await frageFreiwillig(t.rl, 'Admin? ', 20)).toBeNull();
    t.rl.close();
  });

  // Strg+C ohne SIGINT-Hoerer schliesst readline: frueher kam nie eine Antwort,
  // setup endete mit "unsettled top-level await".
  it('Strg+C (readline schliesst): sofort null', async () => {
    const t = terminal();
    const antwort = frageFreiwillig(t.rl, 'Admin? ', 60_000);
    t.rl.close();
    expect(await antwort).toBeNull();
  });

  // Reihenfolge in setup: die Fragen duerfen weder die Hooks noch das Ende aufhalten.
  it('setup fragt erst nach den Hooks und nach setup_completed', () => {
    const quelle = readFileSync(new URL('./index.ts', import.meta.url), 'utf-8');
    const frage = quelle.indexOf('Set yourself as the first admin?');
    expect(frage).toBeGreaterThan(0);
    for (const davor of ["sendFunnelEvent('setup_completed'", 'await installAmbientHooks(process.cwd(), instance.id)', 'CLS git hook installed']) {
      expect(quelle.indexOf(davor), davor).toBeGreaterThan(0);
      expect(quelle.indexOf(davor), davor).toBeLessThan(frage);
    }
    // Strg+C bricht bis dahin ab (auch bei der Konto-Frage), danach ueberspringt es nur.
    const an = quelle.indexOf("rl.on('SIGINT', abbrechen)");
    expect(an).toBeGreaterThan(0);
    expect(an).toBeLessThan(quelle.indexOf('await frageMitFrist(rl, KONTO_FRAGE'));
    const ab = quelle.indexOf("rl.off('SIGINT', abbrechen)");
    expect(ab).toBeGreaterThan(quelle.indexOf("sendFunnelEvent('setup_completed'"));
    expect(ab).toBeLessThan(frage);
  });
});

describe('Texte', () => {
  it('jeder Text zum Test-Brain nennt den Weg fuer Menschen mit Konto', () => {
    for (const t of [testBrainStart(true), testBrainStart(false), testBrainEnde()]) {
      expect(t).toContain('npx -y @cachly-dev/mcp-server@latest login');
    }
    expect(testBrainEnde()).toContain('npx -y @cachly-dev/mcp-server@latest claim');
  });

  it('die Startuebersicht nennt den Ordner und behauptet keine Anmeldung', () => {
    const t = startUebersicht('/home/a/projekt');
    expect(t).toContain('/home/a/projekt');
    expect(t).toContain('without an account');
    expect(t).not.toMatch(/CACHLY_JWT|credentials at|Setup required/);
  });

  it('brainNichtBereitText: ohne Anmeldung steht da nicht "signed in"', () => {
    expect(brainNichtBereitText('b', 'provisioning', 'npx X')).toContain('you stay signed in');
    expect(brainNichtBereitText('b', 'provisioning', 'npx X', 'your test Brain is saved')).not.toContain('signed in');
  });
});
