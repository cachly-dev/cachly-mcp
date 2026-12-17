/**
 * Arbeitsstand vor dem Verdichten (vor-compact.ts) und Bash-Wache (bash-wache.ts).
 *
 * Geprueft wird ohne Netz: was aus dem Protokollende gelesen wird, dass jedes
 * Geheimnis geschwaerzt ist, bevor es auf die Platte geht, dass die Sicherung
 * genau einmal zurueckkommt, und dass nur "rot, dann gruen" desselben Befehls
 * eine Lektion ergibt. Die Laeufe mit dem echten Buendel stehen in plugin-hooks.test.ts.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  arbeitsstandAus,
  befehlsKern,
  fehlerZeile,
  holeSicherung,
  leseSchwanz,
  schreibeSicherung,
  vorCompactSichern,
  wiederherstellungsText,
  arbeitsstandText,
  istLeer,
  FREMDE_SITZUNG_MS,
  KONTEXT_ZEICHEN,
  MAX_REGELN,
  MENSCH_NACHRICHTEN,
  SICHERUNG_HALTBAR_MS,
  type Sicherung,
} from '../vor-compact.js';
import { bashErfolg, bashFehlschlag, bashWache, WACHE_HALTBAR_MS } from '../bash-wache.js';

// Ein unechtes Token in der Form eines GitHub-Tokens: der Filter muss es schwaerzen.
const TOKEN = 'ghp_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8';

const mensch = (text: string) => JSON.stringify({ type: 'user', message: { role: 'user', content: text } });
const werkzeug = (id: string, name: string, input: object) =>
  JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
const ergebnis = (id: string, content: string, isError = false) =>
  JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] } });

function protokoll(): string[] {
  return [
    mensch(`Bau den PreCompact-Hook. Niemals force-push, keine langen Striche. Der Schluessel ist token: ${TOKEN}`),
    mensch('<system-reminder>nie das hier uebernehmen</system-reminder>'),
    werkzeug('t1', 'Edit', { file_path: '/repo/sdk/mcp/src/vor-compact.ts' }),
    ergebnis('t1', 'ok'),
    werkzeug('t2', 'Bash', { command: 'cd sdk/mcp && npx tsc --noEmit 2>&1 | tail -20' }),
    ergebnis('t2', "Exit code 2\nsrc/a.ts(3,1): error TS2304: Cannot find name 'x'.", true),
    werkzeug('t3', 'Bash', { command: 'npm test' }),
    ergebnis('t3', 'Exit code 1\nFAIL src/x.test.ts', true),
    werkzeug('t4', 'Write', { file_path: '/repo/sdk/mcp/src/bash-wache.ts' }),
    ergebnis('t4', 'ok'),
    werkzeug('t5', 'Bash', { command: 'npm test' }),
    ergebnis('t5', 'Tests 12 passed'),
    JSON.stringify({ type: 'assistant', isSidechain: true, message: { content: [{ type: 'tool_use', id: 's1', name: 'Edit', input: { file_path: '/repo/geheim-sidechain.ts' } }] } }),
    '{kaputt',
  ];
}

let heim: string;
beforeEach(() => {
  heim = mkdtempSync(join(tmpdir(), 'cachly-vor-compact-'));
});
afterEach(() => {
  rmSync(heim, { recursive: true, force: true });
});

describe('befehlsKern und fehlerZeile', () => {
  it('Ortswechsel, Schalter, Pfade, Umleitungen und Pipes fallen weg', () => {
    expect(befehlsKern('cd sdk/mcp && npx tsc --noEmit 2>&1 | tail -20')).toBe('npx tsc');
    expect(befehlsKern('npx tsc --noEmit')).toBe('npx tsc');
    expect(befehlsKern('npm run build')).toBe('npm run build');
    expect(befehlsKern('npm run lint')).not.toBe(befehlsKern('npm run build'));
    expect(befehlsKern('go build ./... && go vet ./...')).toBe('go build && go vet');
    expect(befehlsKern('CI=1 npm test -- src/x.test.ts')).toBe('npm test');
  });

  it('die Fehlerzeile nennt Exit-Code und die erste Zeile mit einem Fehlerwort', () => {
    expect(fehlerZeile("Exit code 2\nsrc/a.ts(3,1): error TS2304: Cannot find name 'x'."))
      .toBe("exit 2: src/a.ts(3,1): error TS2304: Cannot find name 'x'.");
    expect(fehlerZeile('Exit code 1\nalles normal\nletzte Zeile')).toBe('exit 1: letzte Zeile');
  });
});

describe('arbeitsstandAus', () => {
  it('Dateien, offene Fehler, Auftrag und Vorgaben; der behobene Fehler und die Sidechain fehlen', () => {
    const s = arbeitsstandAus(protokoll(), { cwd: '/repo', anweisungen: 'Fokus auf den Hook' });
    expect(s.dateien).toEqual(['sdk/mcp/src/bash-wache.ts', 'sdk/mcp/src/vor-compact.ts']);
    // npm test lief danach gruen: nur tsc bleibt offen.
    expect(s.fehler).toHaveLength(1);
    expect(s.fehler[0].befehl).toContain('npx tsc --noEmit');
    expect(s.fehler[0].meldung).toContain('TS2304');
    expect(s.auftrag).toContain('Bau den PreCompact-Hook');
    expect(s.vorgaben[0]).toBe('/compact: Fokus auf den Hook');
    expect(s.vorgaben.some((v) => v.includes('Niemals force-push'))).toBe(true);
    // Die Systemerinnerung ist keine Nachricht des Menschen.
    expect(JSON.stringify(s)).not.toContain('nie das hier uebernehmen');
    expect(JSON.stringify(s)).not.toContain('geheim-sidechain');
  });

  it('jedes Geheimnis ist geschwaerzt, bevor es die Funktion verlaesst', () => {
    const s = arbeitsstandAus(protokoll(), { cwd: '/repo' });
    expect(JSON.stringify(s)).not.toContain(TOKEN);
    expect(s.auftrag).toContain('[GESCHWAERZT]');
  });

  it('leeres oder unlesbares Protokoll: leerer Stand, kein Wurf', () => {
    const s = arbeitsstandAus(['', 'kein json', '{"type":"summary"}']);
    expect(s).toEqual({ auftrag: '', dateien: [], fehler: [], vorgaben: [], regeln: [] });
  });
});

describe('leseSchwanz', () => {
  it('liest nur das Ende und verwirft die abgeschnittene erste Zeile', () => {
    const datei = join(heim, 'p.jsonl');
    writeFileSync(datei, ['a'.repeat(100), 'zeile-2', 'zeile-3'].join('\n'));
    expect(leseSchwanz(datei, 20)).toEqual(['zeile-2', 'zeile-3']);
    expect(leseSchwanz(datei)).toEqual(['a'.repeat(100), 'zeile-2', 'zeile-3']);
  });
});

describe('Sicherung: ablegen und einmal zurueckholen', () => {
  const sicherung = (ts: number, sitzung = 's1'): Sicherung => ({
    v: 1, ts, sitzung, ausloeser: 'manual', auftrag: 'weiter', dateien: ['a.ts'], fehler: [], vorgaben: [], regeln: [],
  });

  it('gleiche Sitzung: genau einmal, danach weg', () => {
    expect(schreibeSicherung(heim, '/repo', sicherung(1000))).toBe(true);
    expect(holeSicherung(heim, '/repo', 's1', 2000)?.dateien).toEqual(['a.ts']);
    expect(holeSicherung(heim, '/repo', 's1', 2000)).toBeNull();
  });

  it('anderes Projekt: nichts', () => {
    schreibeSicherung(heim, '/repo', sicherung(1000));
    expect(holeSicherung(heim, '/anderes', 's1', 2000)).toBeNull();
  });

  it('fremde Sitzung nur, solange die Sicherung jung ist; zu alt: nie', () => {
    schreibeSicherung(heim, '/repo', sicherung(0));
    expect(holeSicherung(heim, '/repo', 's2', FREMDE_SITZUNG_MS + 1)).toBeNull();
    expect(holeSicherung(heim, '/repo', 's1', FREMDE_SITZUNG_MS + 1)).not.toBeNull();
    schreibeSicherung(heim, '/repo', sicherung(0));
    expect(holeSicherung(heim, '/repo', 's1', SICHERUNG_HALTBAR_MS + 1)).toBeNull();
  });

  it('vorCompactSichern: lokal ohne Schluessel, Text fuer die Zusammenfassung, nichts im Klartext', async () => {
    const datei = join(heim, 't.jsonl');
    writeFileSync(datei, protokoll().join('\n'));
    const aus = await vorCompactSichern({
      payload: { session_id: 's1', transcript_path: datei, cwd: '/repo', trigger: 'auto', custom_instructions: null },
      heim,
      projekt: '/repo',
    });
    expect(aus).toContain('Keep these facts in the summary');
    expect(aus).toContain('sdk/mcp/src/bash-wache.ts');
    const ordner = join(heim, '.cachly', 'vor-compact');
    const roh = readFileSync(join(ordner, readdirSync(ordner)[0]), 'utf-8');
    expect(roh).not.toContain(TOKEN);
    const s = holeSicherung(heim, '/repo', 's1')!;
    expect(s.ausloeser).toBe('auto');
    expect(wiederherstellungsText(s)).toMatch(/^\[cachly\] In-flight work saved right before compaction \(auto\)/);
  });

  it('vorCompactSichern: Server haengt, die Frist von 1 s haelt; Protokoll fehlt: kein Wurf', async () => {
    const haengt = (() => new Promise(() => {})) as unknown as typeof fetch;
    const start = Date.now();
    const aus = await Promise.race([
      vorCompactSichern({
        payload: { session_id: 's1', transcript_path: join(heim, 'fehlt.jsonl'), custom_instructions: 'nur das' },
        heim,
        projekt: '/repo',
        cfg: { apiUrl: 'http://127.0.0.1:9', jwt: 'k', instanceId: 'i' },
        fetchFn: (url, init) => Promise.race([haengt(url, init), new Promise((_, nein) => init?.signal?.addEventListener('abort', () => nein(new Error('abort'))))]) as Promise<Response>,
      }),
      new Promise<string>((r) => setTimeout(() => r('ZU-SPAET'), 2500)),
    ]);
    expect(aus).toContain('/compact: nur das');
    expect(Date.now() - start).toBeLessThan(2000);
  });
});

describe('Korrekturen und Dauerregeln des Menschen werden vor dem Verdichten mitgesichert (17.12.2026)', () => {
  const KORREKTUR_ALT = 'Nutze immer pnpm statt npm.';
  const fueller = (n: number) => Array.from({ length: n }, (_, i) => mensch(`Bitte pruefe Schritt ${i} des Plans und sag mir, was noch fehlt.`));

  it('eine Regel, die weiter als die letzten ' + MENSCH_NACHRICHTEN + ' Nachrichten zurueckliegt, bleibt erhalten', () => {
    const zeilen = [mensch(KORREKTUR_ALT), ...fueller(MENSCH_NACHRICHTEN + 6), werkzeug('t1', 'Edit', { file_path: '/repo/a.ts' }), ergebnis('t1', 'ok')];
    const s = arbeitsstandAus(zeilen, { cwd: '/repo' });
    expect(s.regeln).toEqual([KORREKTUR_ALT]);
    // Die alte Vorgaben-Suche (nur die letzten Nachrichten) haette sie verloren: das ist die Luecke.
    expect(s.vorgaben.some((v) => v.includes('pnpm'))).toBe(false);
  });

  it('englische und deutsche Korrekturen, alte zuerst; Fragen und Werkzeugergebnisse zaehlen nicht', () => {
    const zeilen = [
      mensch('Mach das nie wieder!'),
      mensch('Should I always use async/await?'),
      JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Never do that again, noted.' }] } }),
      ergebnis('t9', 'Never do that again.'),
      mensch('You did it again. Stop using var, always use const.'),
    ];
    const s = arbeitsstandAus(zeilen);
    expect(s.regeln).toEqual(['Mach das nie wieder!', 'You did it again.', 'Stop using var, always use const.']);
  });

  it('normale Gespraeche liefern keine Regeln', () => {
    const s = arbeitsstandAus([mensch('Wie funktioniert der Hook?'), mensch('Erkläre mir, warum der Test schon wieder fehlschlägt.'), mensch('Schreibe einen Test fuer die Funktion.')]);
    expect(s.regeln).toEqual([]);
  });

  it('hoechstens ' + MAX_REGELN + ': die neuesten bleiben, in zeitlicher Reihenfolge', () => {
    const zeilen = Array.from({ length: MAX_REGELN + 3 }, (_, i) => mensch(`Nutze immer Werkzeug${i} statt Werkzeug${i + 100}.`));
    const s = arbeitsstandAus(zeilen);
    expect(s.regeln).toHaveLength(MAX_REGELN);
    expect(s.regeln[0]).toContain('Werkzeug3 ');
    expect(s.regeln[MAX_REGELN - 1]).toContain(`Werkzeug${MAX_REGELN + 2} `);
  });

  it('ein Geheimnis in der Regel ist geschwaerzt, bevor es die Funktion verlaesst', () => {
    const s = arbeitsstandAus([mensch(`Nutze immer diesen Schluessel ${TOKEN} fuer den Zugriff.`)]);
    expect(s.regeln).toHaveLength(1);
    expect(JSON.stringify(s)).not.toContain(TOKEN);
    expect(s.regeln[0]).toContain('[GESCHWAERZT]');
  });

  it('dieselbe Regel steht im Text nicht zusaetzlich unter den Vorgaben', () => {
    const s = arbeitsstandAus([mensch('Niemals force-push. Bitte nur kleine Commits machen.')]);
    expect(s.regeln).toEqual(['Niemals force-push.']);
    const text = arbeitsstandText(s);
    const vorgabenTeil = text.slice(text.indexOf('User constraints and decisions'));
    expect(vorgabenTeil).not.toContain('force-push'); // schon unter den Regeln
    expect(vorgabenTeil).toContain('Bitte nur kleine Commits machen.'); // die uebrige Vorgabe bleibt
  });

  it('die Regeln stehen ganz vorn im Text und ueberleben das Kuerzen auf ' + 'KONTEXT_ZEICHEN', () => {
    const lang = 'x'.repeat(200);
    const s = arbeitsstandAus([
      mensch('Mach das nie wieder!'),
      mensch(`Auftrag: ${lang}`),
      ...Array.from({ length: 8 }, (_, i) => werkzeug(`w${i}`, 'Edit', { file_path: `/repo/${'d'.repeat(120)}${i}.ts` })),
    ]);
    const text = arbeitsstandText(s);
    expect(text.length).toBeLessThanOrEqual(KONTEXT_ZEICHEN);
    expect(text.startsWith('User corrections and standing rules from this session')).toBe(true);
    expect(text).toContain('- Mach das nie wieder!');
    expect(text).toContain('learn_from_attempts(topic="rule:<keyword>"');
  });

  it('nur eine Regel, sonst nichts: der Stand ist nicht leer', () => {
    expect(istLeer({ auftrag: '', dateien: [], fehler: [], vorgaben: [], regeln: ['Mach das nie wieder!'] })).toBe(false);
    expect(istLeer({ auftrag: '', dateien: [], fehler: [], vorgaben: [], regeln: [] })).toBe(true);
  });

  it('eine Sicherung aus der Zeit vor diesem Feld kommt mit leeren Regeln zurueck', () => {
    schreibeSicherung(heim, '/repo', { v: 1, ts: 1000, sitzung: 's1', ausloeser: 'manual', auftrag: 'weiter', dateien: [], fehler: [], vorgaben: ['x'] } as unknown as Sicherung);
    const s = holeSicherung(heim, '/repo', 's1', 2000)!;
    expect(s.regeln).toEqual([]);
    expect(() => wiederherstellungsText(s)).not.toThrow();
  });

  it('vorCompactSichern: die Regel steht im Hinweis fuer die Zusammenfassung, lokal und im /context-Eintrag', async () => {
    const datei = join(heim, 'regel.jsonl');
    writeFileSync(datei, [mensch(KORREKTUR_ALT), ...fueller(10)].join('\n'));
    const gesendet: string[] = [];
    const fetchFn = (async (_u: string, init?: RequestInit) => { gesendet.push(String(init?.body)); return new Response('{}', { status: 200 }); }) as unknown as typeof fetch;
    const hinweis = await vorCompactSichern({
      payload: { session_id: 's1', transcript_path: datei, cwd: '/repo', trigger: 'manual' },
      heim, projekt: '/repo', cfg: { apiUrl: 'http://127.0.0.1:9', jwt: 'k', instanceId: 'i' }, fetchFn,
    });
    expect(hinweis).toContain('Keep these facts in the summary');
    expect(hinweis).toContain(KORREKTUR_ALT);
    expect(JSON.parse(gesendet[0]!).content).toContain(KORREKTUR_ALT);
    const s = holeSicherung(heim, '/repo', 's1')!;
    expect(s.regeln).toEqual([KORREKTUR_ALT]);
    expect(wiederherstellungsText(s)).toContain(KORREKTUR_ALT);
  });
});

describe('Bash-Wache', () => {
  const fehlschlag = (command: string, error = 'Exit code 1\nError: Cannot find module x', extra: object = {}) => ({
    hook_event_name: 'PostToolUseFailure', session_id: 's1', tool_name: 'Bash', tool_input: { command }, tool_use_id: 'f1', error, is_interrupt: false, ...extra,
  });
  const erfolg = (command: string, extra: object = {}) => ({
    hook_event_name: 'PostToolUse', session_id: 's1', tool_name: 'Bash', tool_input: { command },
    tool_response: { stdout: 'ok', stderr: 'npm warn something', interrupted: false, isImage: false }, ...extra,
  });

  it('erkennt Fehlschlag und Erfolg; stderr allein ist kein Fehler, ein Abbruch auch nicht', () => {
    expect(bashFehlschlag(fehlschlag('npm test'))?.meldung).toBe('exit 1: Error: Cannot find module x');
    expect(bashFehlschlag(fehlschlag('npm test', 'Exit code 1', { is_interrupt: true }))).toBeNull();
    expect(bashFehlschlag(fehlschlag('npm test', 'Permission denied by classifier'))).toBeNull();
    expect(bashFehlschlag(erfolg('npm test'))).toBeNull();
    expect(bashErfolg(erfolg('npm test'))).toBe('npm test');
    expect(bashErfolg({ ...erfolg('npm test'), tool_name: 'Edit' })).toBe('');
  });

  it('rot, dann gruen: genau ein Lernvorschlag mit den Dateien dazwischen, geschwaerzt', () => {
    const datei = join(heim, 't.jsonl');
    writeFileSync(datei, [
      werkzeug('f1', 'Bash', { command: `API_KEY=${TOKEN} npm test` }),
      ergebnis('f1', 'Exit code 1\nFAIL', true),
      werkzeug('e1', 'Edit', { file_path: '/repo/src/x.ts' }),
      ergebnis('e1', 'ok'),
    ].join('\n'));
    expect(bashWache(fehlschlag(`API_KEY=${TOKEN} npm test`), heim, 1000)).toBeNull();
    const lern = bashWache(erfolg('npm test', { transcript_path: datei, cwd: '/repo' }), heim, 61_000)!;
    expect(lern.topic).toBe('auto:bash-fix-npm-test');
    expect(lern.what_worked).toBe('Fixed `npm test` by changing src/x.ts; `npm test` passes again.');
    expect(lern.file_paths).toEqual(['src/x.ts']);
    expect(lern.tags).toEqual(['auto-learned', 'bash-fix']);
    expect(lern.source).toBe('ambient-bash');
    expect(JSON.stringify(lern)).not.toContain(TOKEN);
    // Danach ist der Puffer leer: der naechste Erfolg lernt nichts mehr.
    expect(bashWache(erfolg('npm test'), heim, 62_000)).toBeNull();
    expect(existsSync(join(heim, '.cachly', 'bash-wache', 's1.json'))).toBe(false);
  });

  it('nur lesende Befehle, andere Befehle und abgelaufene Fehlschlaege lernen nichts', () => {
    expect(bashWache(fehlschlag('grep -r foo src'), heim, 0)).toBeNull();
    expect(bashWache(erfolg('grep -r foo src'), heim, 1)).toBeNull();
    expect(bashWache(fehlschlag('npm run build'), heim, 0)).toBeNull();
    expect(bashWache(erfolg('npm run lint'), heim, 1)).toBeNull();
    expect(bashWache(erfolg('npm run build'), heim, WACHE_HALTBAR_MS + 1)).toBeNull();
  });

  it('ohne offenen Fehlschlag legt ein Erfolg keine Datei an', () => {
    expect(bashWache(erfolg('npm test'), heim)).toBeNull();
    expect(existsSync(join(heim, '.cachly', 'bash-wache'))).toBe(false);
  });

  it('der Ringpuffer haelt hoechstens 5 Fehlschlaege', () => {
    for (let i = 0; i < 8; i++) bashWache(fehlschlag(`make ziel${i}`), heim, 1000 + i);
    const puffer = JSON.parse(readFileSync(join(heim, '.cachly', 'bash-wache', 's1.json'), 'utf-8')) as Array<{ kern: string }>;
    expect(puffer.map((f) => f.kern)).toEqual(['make ziel3', 'make ziel4', 'make ziel5', 'make ziel6', 'make ziel7']);
  });
});
