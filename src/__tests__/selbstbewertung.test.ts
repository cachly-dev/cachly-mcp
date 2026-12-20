/**
 * Selbstbewertung (selbstbewertung.ts): gruener Build nach smart_recall → +1
 * abgeleitetes Signal; roter Build → nichts; Flag aus → No-Op.
 *
 * Die Nutzlasten folgen dem, was bash-wache.ts fuer Claude Code belegt:
 * PostToolUse (Erfolg, tool_response ohne Exit-Code) und PostToolUseFailure
 * (error "Exit code N …") fuer Bash.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  entferneSelbstbewertungHook,
  installiereSelbstbewertung,
  istBauOderTest,
  mergeSelbstbewertungHook,
  recallThemen,
  schalteSelbstbewertung,
  selbstbewertungEinstellungen,
  selbstbewertungOrdner,
  selbstbewertungVerarbeite,
  uebertrageAusgang,
  SELBSTBEWERTUNG_MATCHER,
  type SbEinstellungen,
} from '../selbstbewertung.js';
import { werteAus, type Wirkungseintrag } from '../wirkungsspur.js';
import { hookAntwort } from '../ambient-hook.js';
import type { HookUmfeld } from '../hook-zugang.js';

const INSTANZ = '8e03addd-a2d9-406e-bcbb-d6d8c938a3d0';
const SITZUNG = 'sitzung-1';
const AN: SbEinstellungen = { aktiv: true, abstandMs: 10 * 60_000, maxProStunde: 6, haltbarMs: 30 * 60_000 };
const AUS: SbEinstellungen = { ...AN, aktiv: false };
const T0 = 1_800_000_000_000;

let ordner: string;
beforeEach(() => { ordner = mkdtempSync(join(tmpdir(), 'cachly-sb-')); });
afterEach(() => rmSync(ordner, { recursive: true, force: true }));

const ANTWORT = [
  '🧠 **Smart Recall** for: _"deploy bricht ab"_',
  '**💡 ci:timeout-reports-cancelled** · 2d ago _(BM25: 1.00)_',
  '> Frist anheben.',
  '**💡 deploy:rollout-reihenfolge** · 3d ago',
].join('\n');

const recall = (extra: object = {}) => ({
  hook_event_name: 'PostToolUse', session_id: SITZUNG, tool_name: 'mcp__cachly__smart_recall',
  tool_input: { query: 'warum bricht der Deploy ab' }, tool_response: [{ type: 'text', text: ANTWORT }], ...extra,
});
const aenderung = (name = 'Edit') => ({ hook_event_name: 'PostToolUse', session_id: SITZUNG, tool_name: name, tool_input: { file_path: '/p/a.ts' }, tool_response: {} });
const gruen = (befehl = 'npm test') => ({ hook_event_name: 'PostToolUse', session_id: SITZUNG, tool_name: 'Bash', tool_input: { command: befehl }, tool_response: { stdout: 'ok', interrupted: false } });
const rot = (befehl = 'npm test') => ({ hook_event_name: 'PostToolUseFailure', session_id: SITZUNG, tool_name: 'Bash', tool_input: { command: befehl }, error: 'Exit code 1\nFAIL a.test.ts' });

const lauf = (p: object, t = T0, ein: SbEinstellungen = AN) =>
  selbstbewertungVerarbeite(p as never, { instanz: INSTANZ, ordner, jetzt: t, einstellungen: ein });
const ausgang = () => {
  const d = readdirSync(ordner).find((n) => n.startsWith('ausgang-'));
  return d ? readFileSync(join(ordner, d), 'utf8').split('\n').filter(Boolean).map((z) => JSON.parse(z) as Wirkungseintrag) : [];
};

describe('gruener Build nach smart_recall → +1 Signal', () => {
  it('Recall → Aenderung → gruen: genau ein Signal fuer Platz 1, als abgeleitet gekennzeichnet', () => {
    expect(lauf(recall()).aktion).toBe('recall-gemerkt');
    expect(lauf(aenderung(), T0 + 1000).aktion).toBe('aenderung-gemerkt');
    const r = lauf(gruen(), T0 + 2000);
    expect(r.aktion).toBe('signal');
    expect(ausgang()).toHaveLength(1);
    expect(ausgang()[0]).toMatchObject({
      quelle: 'abgeleitet', thema: 'ci:timeout-reports-cancelled', geholfen: true, platz: 1,
      frage: 'warum bricht der Deploy ab', autor: 'selbstbewertung',
    });
    expect(ausgang()[0]!.notiz).toMatch(/Korrelation, kein Beleg/);
  });

  it('das Signal zaehlt in werteAus als abgeleitet — nie in die trefferquote', () => {
    lauf(recall()); lauf(aenderung(), T0 + 1); lauf(gruen(), T0 + 2);
    const z = werteAus(ausgang());
    expect(z.abgeleitet).toBe(1);
    expect(z.gemeldet).toBe(0);
    expect(z.trefferquote).toBeNull();
  });

  it('ein Signal je Recall: ein zweiter gruener Lauf danach tut nichts', () => {
    lauf(recall()); lauf(aenderung(), T0 + 1); lauf(gruen(), T0 + 2);
    expect(lauf(gruen(), T0 + 3).aktion).toBe('ignoriert');
    expect(ausgang()).toHaveLength(1);
  });

  it('gruen NACH rot (Fehler behoben) zaehlt, und die Notiz nennt die roten Laeufe', () => {
    lauf(recall()); lauf(aenderung(), T0 + 1);
    expect(lauf(rot(), T0 + 2).aktion).toBe('rot-gemerkt');
    expect(lauf(gruen(), T0 + 3).aktion).toBe('signal');
    expect(ausgang()[0]!.notiz).toMatch(/nach 1 roten Laeufen/);
  });

  it('erkennt die Werkzeugnamen der Aenderung: Write, MultiEdit, NotebookEdit', () => {
    for (const n of ['Write', 'MultiEdit', 'NotebookEdit']) {
      rmSync(ordner, { recursive: true, force: true });
      lauf(recall()); lauf(aenderung(n), T0 + 1);
      expect(lauf(gruen('go test ./...'), T0 + 2).aktion, n).toBe('signal');
    }
  });
});

describe('fehlgeschlagener Build → kein falsches Positiv', () => {
  it('roter Build erzeugt kein Signal, auch nicht nach Recall und Aenderung', () => {
    lauf(recall()); lauf(aenderung(), T0 + 1);
    expect(lauf(rot(), T0 + 2).aktion).toBe('rot-gemerkt');
    expect(ausgang()).toEqual([]);
  });
  it('PostToolUse mit Exit-Code != 0 (andere Laufzeiten) gilt als rot', () => {
    lauf(recall()); lauf(aenderung(), T0 + 1);
    const p = { ...gruen(), tool_response: { exit_code: 2 } };
    expect(lauf(p, T0 + 2).aktion).toBe('rot-gemerkt');
    expect(ausgang()).toEqual([]);
  });
  it('unterbrochener Lauf (interrupted) ist kein Gruen', () => {
    lauf(recall()); lauf(aenderung(), T0 + 1);
    expect(lauf({ ...gruen(), tool_response: { interrupted: true } }, T0 + 2).aktion).toBe('ignoriert');
    expect(ausgang()).toEqual([]);
  });
  it('gruen ohne jede Aenderung seit dem Recall zaehlt nicht', () => {
    lauf(recall());
    expect(lauf(gruen(), T0 + 1).aktion).toBe('gruen-ohne-aenderung');
    expect(ausgang()).toEqual([]);
  });
  it('gruen ohne vorherigen smart_recall zaehlt nicht', () => {
    lauf(aenderung());
    expect(lauf(gruen(), T0 + 1).aktion).toBe('ignoriert');
    expect(ausgang()).toEqual([]);
  });
  it('ein gruener Bash-Befehl, der kein Build/Test ist, zaehlt nicht', () => {
    lauf(recall()); lauf(aenderung(), T0 + 1);
    expect(lauf(gruen('ls -la'), T0 + 2).aktion).toBe('ignoriert');
    expect(ausgang()).toEqual([]);
  });
  it('ein Recall ohne Treffer oder ohne Frage wird gar nicht gemerkt', () => {
    expect(lauf(recall({ tool_response: [{ type: 'text', text: 'nichts gefunden' }] })).aktion).toBe('ignoriert');
    expect(lauf(recall({ tool_input: {} })).aktion).toBe('ignoriert');
  });
  it('ein Recall aelter als 30 Minuten ist kein Anlass mehr', () => {
    lauf(recall()); lauf(aenderung(), T0 + 1);
    expect(lauf(gruen(), T0 + 31 * 60_000).aktion).toBe('ignoriert');
    expect(ausgang()).toEqual([]);
  });
  it('ein neuer Recall ersetzt den alten: Aenderungen davor zaehlen nicht', () => {
    lauf(recall()); lauf(aenderung(), T0 + 1);
    lauf(recall(), T0 + 2);
    expect(lauf(gruen(), T0 + 3).aktion).toBe('gruen-ohne-aenderung');
  });
  it('Sitzungen sind getrennt', () => {
    lauf(recall()); lauf(aenderung(), T0 + 1);
    expect(lauf({ ...gruen(), session_id: 'andere' }, T0 + 2).aktion).toBe('ignoriert');
  });
});

describe('Flag aus → No-Op', () => {
  it('kein Signal, kein Zustand, nicht einmal der Ordner entsteht', () => {
    const leer = join(ordner, 'nie');
    const mitAus = (p: object) => selbstbewertungVerarbeite(p as never, { instanz: INSTANZ, ordner: leer, jetzt: T0, einstellungen: AUS });
    expect(mitAus(recall()).aktion).toBe('aus');
    expect(mitAus(aenderung()).aktion).toBe('aus');
    expect(mitAus(gruen()).aktion).toBe('aus');
    expect(existsSync(leer)).toBe(false);
  });
  it('Standard ist AUS (weder Variable noch Marke)', () => {
    expect(selbstbewertungEinstellungen({}, ordner).aktiv).toBe(false);
  });
  it('Variable =1 schaltet ein, =0 schaltet hart aus (auch mit Marke)', () => {
    expect(selbstbewertungEinstellungen({ CACHLY_SELBSTBEWERTUNG: '1' }, ordner).aktiv).toBe(true);
    schalteSelbstbewertung(true, ordner);
    expect(selbstbewertungEinstellungen({}, ordner).aktiv).toBe(true);
    expect(selbstbewertungEinstellungen({ CACHLY_SELBSTBEWERTUNG: '0' }, ordner).aktiv).toBe(false);
    expect(selbstbewertungEinstellungen({ CACHLY_SELBSTBEWERTUNG: 'off' }, ordner).aktiv).toBe(false);
    schalteSelbstbewertung(false, ordner);
    expect(selbstbewertungEinstellungen({}, ordner).aktiv).toBe(false);
  });
  it('die Einstellung aus der Marke gilt im echten Lauf (ohne einstellungen-Parameter)', () => {
    schalteSelbstbewertung(true, ordner);
    selbstbewertungVerarbeite(recall() as never, { instanz: INSTANZ, ordner, jetzt: T0 });
    selbstbewertungVerarbeite(aenderung() as never, { instanz: INSTANZ, ordner, jetzt: T0 + 1 });
    const r = selbstbewertungVerarbeite(gruen() as never, { instanz: INSTANZ, ordner, jetzt: T0 + 2 });
    expect(r.aktion).toBe('signal');
  });
});

describe('Rate-Limit (0 Kosten, aber kein Dauerfeuer)', () => {
  const einLauf = (t: number) => { lauf(recall(), t); lauf(aenderung(), t + 1); return lauf(gruen(), t + 2); };
  it('zwei Signale innerhalb von 10 Minuten: das zweite wird gedrosselt', () => {
    expect(einLauf(T0).aktion).toBe('signal');
    expect(einLauf(T0 + 60_000).aktion).toBe('gedrosselt');
    expect(ausgang()).toHaveLength(1);
  });
  it('nach dem Mindestabstand geht es wieder', () => {
    expect(einLauf(T0).aktion).toBe('signal');
    expect(einLauf(T0 + 11 * 60_000).aktion).toBe('signal');
  });
  it('hoechstens 6 je Stunde', () => {
    const ein = { ...AN, abstandMs: 0 };
    const n = (i: number) => { lauf(recall(), T0 + i * 1000, ein); lauf(aenderung(), T0 + i * 1000 + 1, ein); return lauf(gruen(), T0 + i * 1000 + 2, ein).aktion; };
    const r = Array.from({ length: 8 }, (_, i) => n(i));
    expect(r.filter((x) => x === 'signal')).toHaveLength(6);
    expect(r.filter((x) => x === 'gedrosselt')).toHaveLength(2);
  });
  it('das Limit gilt je Instanz, nicht ueber Instanzen', () => {
    einLauf(T0);
    const r = selbstbewertungVerarbeite(recall() as never, { instanz: 'andere-instanz', ordner, jetzt: T0 + 1, einstellungen: AN });
    expect(r.aktion).toBe('recall-gemerkt');
  });
});

describe('istBauOderTest', () => {
  it.each(['npm test', 'npm run build', 'npx vitest run', 'npx tsc --noEmit', 'go test ./...', 'go build ./... && go vet ./...',
    'cargo test', 'pytest -q', 'cd api && go build ./...', 'CI=1 npm test', 'make test', 'pnpm run typecheck', 'dotnet test'])('ja: %s', (c) => {
    expect(istBauOderTest(c)).toBe(true);
  });
  it.each(['ls', 'git status', 'echo npm test', 'npm install', 'npm test | tail -5', 'npm test || true', 'npm test; echo done',
    'npm test &', 'vitest', 'npm test --watch', 'tsc --version', 'go test -h', '', 'npm test\nrm -rf x', 'npm test $(whoami)'])('nein: %s', (c) => {
    expect(istBauOderTest(c)).toBe(false);
  });
});

describe('recallThemen', () => {
  it('liest die Themen in Trefferreihenfolge, ohne Dubletten', () => {
    expect(recallThemen(ANTWORT + '\n**💡 ci:timeout-reports-cancelled** again')).toEqual(['ci:timeout-reports-cancelled', 'deploy:rollout-reihenfolge']);
  });
  it('kein Treffer → leer', () => {
    expect(recallThemen('nichts')).toEqual([]);
  });
});

describe('uebertrageAusgang (MCP-Server → Wirkungsspur)', () => {
  const fuelle = () => { lauf(recall()); lauf(aenderung(), T0 + 1); lauf(gruen(), T0 + 2); };

  it('schreibt jedes Signal einmal und leert den Korb', async () => {
    fuelle();
    const geschrieben: Wirkungseintrag[] = [];
    expect(await uebertrageAusgang(INSTANZ, async (e) => { geschrieben.push(e); }, { ordner, einstellungen: AN })).toBe(1);
    expect(geschrieben[0]).toMatchObject({ quelle: 'abgeleitet', platz: 1 });
    expect(ausgang()).toEqual([]);
    expect(await uebertrageAusgang(INSTANZ, async () => { throw new Error('nie'); }, { ordner, einstellungen: AN })).toBe(0);
  });
  it('schlaegt das Schreiben fehl, bleibt das Signal liegen (nichts geht verloren)', async () => {
    fuelle();
    expect(await uebertrageAusgang(INSTANZ, async () => { throw new Error('redis weg'); }, { ordner, einstellungen: AN })).toBe(0);
    expect(ausgang()).toHaveLength(1);
    const g: Wirkungseintrag[] = [];
    expect(await uebertrageAusgang(INSTANZ, async (e) => { g.push(e); }, { ordner, einstellungen: AN })).toBe(1);
  });
  it('Flag aus → 0, der Korb bleibt unberuehrt', async () => {
    fuelle();
    expect(await uebertrageAusgang(INSTANZ, async () => { throw new Error('nie'); }, { ordner, einstellungen: AUS })).toBe(0);
    expect(ausgang()).toHaveLength(1);
  });
  it('verwirft kaputte und ungueltige Zeilen, besonders gemeldet-Zeilen (nichts schmuggelt sich als "gemeldet" ein)', async () => {
    mkdirSync(ordner, { recursive: true });
    const gut = JSON.stringify({ ts: 'x', quelle: 'abgeleitet', frage: 'f', thema: 't', geholfen: true, platz: 1, notiz: '', autor: '' });
    const gemeldet = JSON.stringify({ ts: 'x', quelle: 'gemeldet', frage: 'f', thema: 't', geholfen: true, platz: 1, notiz: '', autor: '' });
    const negativ = JSON.stringify({ ts: 'x', quelle: 'abgeleitet', frage: 'f', thema: 't', geholfen: false, platz: 1, notiz: '', autor: '' });
    writeFileSync(join(ordner, 'ausgang-8e03addd.jsonl'), ['{kaputt', gemeldet, negativ, gut, ''].join('\n'));
    const g: Wirkungseintrag[] = [];
    expect(await uebertrageAusgang(INSTANZ, async (e) => { g.push(e); }, { ordner, einstellungen: AN })).toBe(1);
    expect(g).toHaveLength(1);
  });
  it('hoechstens 50 je Lauf, der Rest bleibt', async () => {
    mkdirSync(ordner, { recursive: true });
    const z = JSON.stringify({ ts: 'x', quelle: 'abgeleitet', frage: 'f', thema: 't', geholfen: true, platz: 1, notiz: '', autor: '' });
    writeFileSync(join(ordner, 'ausgang-8e03addd.jsonl'), Array(60).fill(z).join('\n') + '\n');
    expect(await uebertrageAusgang(INSTANZ, async () => {}, { ordner, einstellungen: AN })).toBe(50);
    expect(ausgang()).toHaveLength(10);
  });
  it('ohne Ausgangskorb → 0', async () => {
    expect(await uebertrageAusgang(INSTANZ, async () => {}, { ordner, einstellungen: AN })).toBe(0);
  });
});

describe('im echten Hook-Lauf (hookAntwort, Claude Code PostToolUse)', () => {
  let heim: string;
  let projekt: string;
  beforeEach(() => {
    heim = mkdtempSync(join(tmpdir(), 'cachly-sb-heim-'));
    projekt = mkdtempSync(join(tmpdir(), 'cachly-sb-proj-'));
  });
  afterEach(() => { rmSync(heim, { recursive: true, force: true }); rmSync(projekt, { recursive: true, force: true }); });

  const durch = async (p: object, env: Record<string, string> = {}) => {
    const umfeld: HookUmfeld = { env: { CACHLY_BRAIN_INSTANCE_ID: INSTANZ, CACHLY_JWT: 'cky_test', ...env }, heim, projekt };
    return hookAntwort({
      args: [], raw: JSON.stringify(p), umfeld, apiUrl: 'http://127.0.0.1:1',
      fetchFn: (async () => { throw new Error('kein Netz im Test'); }) as unknown as typeof fetch,
    });
  };
  const korb = () => {
    const o = selbstbewertungOrdner(heim);
    return existsSync(o) ? readdirSync(o) : [];
  };

  it('Flag an: Recall → Edit → npm test gruen erzeugt ein Signal; der Hook gibt nichts aus', async () => {
    const env = { CACHLY_SELBSTBEWERTUNG: '1' };
    expect(await durch(recall(), env)).toBe('');
    expect(await durch(aenderung(), env)).toBe('');
    expect(await durch(gruen(), env)).toBe('');
    const datei = korb().find((n) => n.startsWith('ausgang-'));
    expect(datei).toBeTruthy();
    const e = JSON.parse(readFileSync(join(selbstbewertungOrdner(heim), datei!), 'utf8').trim());
    expect(e).toMatchObject({ quelle: 'abgeleitet', thema: 'ci:timeout-reports-cancelled' });
  });

  it('Flag an, roter Build: kein Signal', async () => {
    const env = { CACHLY_SELBSTBEWERTUNG: '1' };
    await durch(recall(), env); await durch(aenderung(), env);
    expect(await durch(rot(), env)).toBe('');
    expect(korb().some((n) => n.startsWith('ausgang-'))).toBe(false);
  });

  it('Flag aus (Standard): derselbe Ablauf schreibt NICHTS', async () => {
    await durch(recall()); await durch(aenderung()); await durch(gruen());
    expect(korb()).toEqual([]);
  });

  it('=0 ueberstimmt die Marke', async () => {
    schalteSelbstbewertung(true, selbstbewertungOrdner(heim));
    await durch(recall(), { CACHLY_SELBSTBEWERTUNG: '0' }); await durch(aenderung(), { CACHLY_SELBSTBEWERTUNG: '0' }); await durch(gruen(), { CACHLY_SELBSTBEWERTUNG: '0' });
    expect(korb().filter((n) => n !== 'an')).toEqual([]);
  });
});

describe('Verdrahtung in .claude/settings.json', () => {
  let projekt: string;
  let heim: string;
  beforeEach(() => {
    projekt = mkdtempSync(join(tmpdir(), 'cachly-sb-s-'));
    heim = mkdtempSync(join(tmpdir(), 'cachly-sb-h-'));
  });
  afterEach(() => { rmSync(projekt, { recursive: true, force: true }); rmSync(heim, { recursive: true, force: true }); });
  const datei = () => join(projekt, '.claude', 'settings.json');
  const lies = () => JSON.parse(readFileSync(datei(), 'utf8'));

  it('ein: schreibt die PostToolUse-Gruppe mit dem Matcher und setzt die Marke', () => {
    expect(installiereSelbstbewertung(projekt, true, { heim }).settings).toBe('written');
    const g = lies().hooks.PostToolUse;
    expect(g).toHaveLength(1);
    expect(g[0].matcher).toBe(SELBSTBEWERTUNG_MATCHER);
    expect(g[0].hooks[0].command).toMatch(/cachly-ambient-prompt-submit\.mjs" PostToolUse$/);
    expect(existsSync(join(selbstbewertungOrdner(heim), 'an'))).toBe(true);
  });
  it('idempotent', () => {
    installiereSelbstbewertung(projekt, true, { heim });
    const vorher = readFileSync(datei(), 'utf8');
    expect(installiereSelbstbewertung(projekt, true, { heim }).settings).toBe('unchanged');
    expect(readFileSync(datei(), 'utf8')).toBe(vorher);
  });
  it('fremde PostToolUse-Hooks und Einstellungen bleiben, ein und aus', () => {
    mkdirSync(join(projekt, '.claude'), { recursive: true });
    const fremd = { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo fremd' }] };
    writeFileSync(datei(), JSON.stringify({ permissions: { allow: ['x'] }, hooks: { PostToolUse: [fremd], Stop: [{ hooks: [] }] } }));
    expect(installiereSelbstbewertung(projekt, true, { heim }).settings).toBe('merged');
    expect(lies().hooks.PostToolUse).toHaveLength(2);
    expect(lies().hooks.PostToolUse[0]).toEqual(fremd);
    expect(installiereSelbstbewertung(projekt, false, { heim }).settings).toBe('removed');
    expect(lies().hooks.PostToolUse).toEqual([fremd]);
    expect(lies().permissions).toEqual({ allow: ['x'] });
    expect(lies().hooks.Stop).toEqual([{ hooks: [] }]);
    expect(existsSync(join(selbstbewertungOrdner(heim), 'an'))).toBe(false);
  });
  it('aus ohne vorherigen Eintrag aendert nichts und legt keine Datei an', () => {
    expect(installiereSelbstbewertung(projekt, false, { heim }).settings).toBe('unchanged');
    expect(existsSync(datei())).toBe(false);
  });
  it('kaputtes JSON bleibt unangetastet', () => {
    mkdirSync(join(projekt, '.claude'), { recursive: true });
    writeFileSync(datei(), '{ kaputt');
    const r = installiereSelbstbewertung(projekt, true, { heim });
    expect(r.settings).toBe('skipped');
    expect(readFileSync(datei(), 'utf8')).toBe('{ kaputt');
  });
  it('hooks.PostToolUse ist keine Liste → wirft in der reinen Funktion, skipped im Installer', () => {
    expect(() => mergeSelbstbewertungHook({ hooks: { PostToolUse: 'x' } }, '/s.mjs')).toThrow();
    mkdirSync(join(projekt, '.claude'), { recursive: true });
    const roh = JSON.stringify({ hooks: { PostToolUse: 'x' } });
    writeFileSync(datei(), roh);
    expect(installiereSelbstbewertung(projekt, true, { heim }).settings).toBe('skipped');
    expect(readFileSync(datei(), 'utf8')).toBe(roh);
  });
  it('entferne: ohne unsere Gruppe unveraendert', () => {
    expect(entferneSelbstbewertungHook({ hooks: { PostToolUse: [{ hooks: [{ command: 'x' }] }] } }).changed).toBe(false);
  });
});
