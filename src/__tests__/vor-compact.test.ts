/**
 * PreCompact (vor-compact.ts), die Bausteine zum Lesen des Protokolls (protokoll-lesen.ts) und die
 * Bash-Wache (bash-wache.ts). Ohne Netz: Jedes Geheimnis ist geschwaerzt, bevor es auf die Platte oder ins Netz
 * geht, und nur "rot, dann gruen" desselben Befehls ergibt eine Lektion. Was aus dem Protokoll herausgelesen wird,
 * steht in merkzettel.test.ts, der Block nach dem Verdichten in anker.test.ts, die Laeufe mit dem echten Buendel
 * in plugin-hooks.test.ts.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { befehlsKern, fehlerZeile, leseSchwanz } from '../protokoll-lesen.js';
import { vorCompactSichern } from '../vor-compact.js';
import { leseZettel } from '../merkzettel.js';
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

describe('leseSchwanz', () => {
  it('liest nur das Ende und verwirft die abgeschnittene erste Zeile', () => {
    const datei = join(heim, 'p.jsonl');
    writeFileSync(datei, ['a'.repeat(100), 'zeile-2', 'zeile-3'].join('\n'));
    expect(leseSchwanz(datei, 20)).toEqual(['zeile-2', 'zeile-3']);
    expect(leseSchwanz(datei)).toEqual(['a'.repeat(100), 'zeile-2', 'zeile-3']);
  });
});

describe('vorCompactSichern', () => {
  const lauf = (mehr: Partial<Parameters<typeof vorCompactSichern>[0]> = {}, payload: object = {}) => {
    const datei = join(heim, 't.jsonl');
    writeFileSync(datei, `${protokoll().join('\n')}\n`);
    return vorCompactSichern({ payload: { session_id: 's1', transcript_path: datei, cwd: '/repo', trigger: 'auto', custom_instructions: null, ...payload }, heim, projekt: '/repo', ...mehr });
  };

  it('ohne Schluessel: der Zettel liegt lokal, der Hinweis fuer die Zusammenfassung nennt Regel, offenen Fehler und Ziel', async () => {
    const aus = await lauf();
    expect(aus).toMatch(/^Keep these facts in the summary \(cachly\)\. Leave out what is listed as no longer valid:/);
    expect(aus).toContain('Niemals force-push, keine langen Striche.');
    expect(aus).toContain('npx tsc --noEmit');
    expect(aus, 'npm test lief danach gruen').not.toContain('npm test');
    expect(aus).toContain('Goal: Bau den PreCompact-Hook.');
    expect(aus).not.toMatch(/uebernehmen|geheim-sidechain/);
    const ordner = join(heim, '.cachly', 'sitzungen');
    const roh = readFileSync(join(ordner, readdirSync(ordner)[0]!), 'utf-8');
    expect(roh).not.toContain(TOKEN);
    expect(leseZettel(heim, '/repo', 's1').vorgaben).toEqual(['Niemals force-push, keine langen Striche.']);
    expect(leseZettel(heim, '/repo', 's2').vorgaben, 'eine andere Sitzung bekommt nichts').toEqual([]);
  });

  it('mit Schluessel geht derselbe Text an /context, ohne ein Geheimnis im Klartext', async () => {
    const gesendet: Array<{ url: string; body: { key: string; content: string } }> = [];
    const fetchFn = (async (url: string, init?: RequestInit) => { gesendet.push({ url, body: JSON.parse(String(init?.body)) }); return new Response('{}'); }) as unknown as typeof fetch;
    const aus = await lauf({ cfg: { apiUrl: 'http://127.0.0.1:9', jwt: 'k', instanceId: 'i' }, fetchFn }, { custom_instructions: `Fokus auf den Hook, token: ${TOKEN}` });
    expect(gesendet).toHaveLength(1);
    expect(gesendet[0]!.url).toBe('http://127.0.0.1:9/api/v1/instances/i/context');
    expect(gesendet[0]!.body.key).toBe('vor-compact_s1');
    expect(gesendet[0]!.body.content).toContain('/compact: Fokus auf den Hook');
    expect(aus).toContain(gesendet[0]!.body.content);
    expect(JSON.stringify(gesendet)).not.toContain(TOKEN);
  });

  it('haengt der Server, haelt die Frist von 1 s; fehlt das Protokoll, gilt die Anweisung an /compact', async () => {
    const start = Date.now();
    const aus = await Promise.race([
      vorCompactSichern({
        payload: { session_id: 's1', transcript_path: join(heim, 'fehlt.jsonl'), custom_instructions: 'nur das' },
        heim, projekt: '/repo', cfg: { apiUrl: 'http://127.0.0.1:9', jwt: 'k', instanceId: 'i' },
        fetchFn: ((_url, init) => new Promise((_, nein) => { init?.signal?.addEventListener('abort', () => nein(new Error('abort'))); })) as typeof fetch,
      }),
      new Promise<string>((r) => setTimeout(() => r('ZU-SPAET'), 2500)),
    ]);
    expect(aus).toContain('/compact: nur das');
    expect(Date.now() - start).toBeLessThan(2000);
  });

  it('nichts zu sichern: keine Ausgabe, kein Aufruf', async () => {
    let rufe = 0;
    const aus = await vorCompactSichern({ payload: { session_id: 's9' }, heim, projekt: '/repo', cfg: { apiUrl: 'x', jwt: 'k', instanceId: 'i' }, fetchFn: (async () => { rufe++; return new Response('{}'); }) as unknown as typeof fetch });
    expect([aus, rufe]).toEqual(['', 0]);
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
