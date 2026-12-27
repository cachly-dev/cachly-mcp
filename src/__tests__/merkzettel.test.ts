/**
 * Der Merkzettel einer Sitzung (merkzettel.ts): was gilt, was abgeloest ist, was gesperrt und was offen ist.
 * Ohne Netz und ohne Modell. Die Laeufe durch den ganzen Hook stehen in anti-drift-lange-sitzung.test.ts,
 * die Messung ueber 40 Sitzungen in bench/experimental-compaction-shield.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { appendFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  gleicherGegenstand, leseZettel, neuerZettel, nimmEingabe, nimmProtokoll, raeumeZettel, schreibeZettel, LISTE_MAX, ZETTEL_HALTBAR_MS, type Merkzettel,
} from '../merkzettel.js';
import { istVorgabe } from '../korrektur-waechter.js';
import { baueAnker } from '../anker.js';

// Ein unechtes Token in der Form eines GitHub-Tokens: der Filter muss es schwaerzen.
const TOKEN = 'ghp_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8';

const zettel = (...eingaben: string[]): Merkzettel => { const z = neuerZettel(); for (const e of eingaben) nimmEingabe(z, e); return z; };

let heim: string;
beforeEach(() => { heim = mkdtempSync(join(tmpdir(), 'cachly-zettel-')); });
afterEach(() => { rmSync(heim, { recursive: true, force: true }); });

describe('Vorgaben des Menschen', () => {
  const VORGABEN = [
    'Nie direkt auf release/2.9 pushen, immer über einen Pull Request.', 'Und bitte niemals zod aktualisieren, das bricht uns den Build.',
    'Wichtig: Mach keine Änderungen an src/auth, ohne mich vorher zu fragen.', 'Commits bitte nur auf Englisch.', 'Deploys laufen bei uns immer über Argo.',
    'Wir nutzen pnpm statt npm.', 'Du sollst keine Pakete installieren.', 'Rechnungen gehen nie ohne Freigabe raus.', 'Kommentare im Code nur auf Deutsch.',
    'Bitte keine neuen Abhängigkeiten.', 'Antworte immer mit höchstens drei Sätzen.', 'Lass die Migrationen in Ruhe und ändere nichts an der Datenbank.',
    'Never push straight to main.', "Please don't ever bump zod.", 'Do not change the public API without asking me.', 'From now on, no snapshots.',
    'Commit messages only in English.', 'Deploys always go through Argo.', 'We use pnpm instead of npm.', 'You must not install new packages.',
    'Keep the diff small and only touch the parser.', 'Change of plan: always use vitest.', 'No new dependencies please.',
  ];
  // Fragen, Berichte und Auftraege aus gewoehnlichen Sitzungen: keine Vorgabe.
  const KEINE = [
    'Der Test schlägt immer fehl.', 'Das geht so noch nicht.', 'Warum ist der Build nicht grün?', 'Das passiert nur in Firefox.', 'It only happens on Windows.',
    'The build always fails on step 3.', 'Schreib einen Test für die Datumsfunktion.', 'Benenne die Variable um.', 'weiter', 'ok, und jetzt den Test', 'sieht gut aus',
    'Kannst du mir erklären, was parser.ts macht?', 'Should I always use async/await?', 'Der Aufruf liefert nur 404.', 'I have never seen this error before.',
    'Die Seite lädt nicht mehr.', 'Es gibt noch keinen Test dafür, schreib bitte einen.', 'Zeig mir den Diff.', 'Der Server startet nicht.', 'Never mind, it works now.',
  ];

  it('gewoehnliche Formen werden erkannt, deutsch und englisch', () => {
    expect(VORGABEN.filter((s) => !istVorgabe(s))).toEqual([]);
  });

  it('Fragen, Berichte und Auftraege nicht', () => {
    expect(KEINE.filter((s) => istVorgabe(s))).toEqual([]);
  });

  it('stehen woertlich da, auch mit Inline-Code; Codebloecke und Zitate zaehlen nicht', () => {
    const z = zettel('Nie direkt auf `release/2.9` pushen.\n```\nnie das hier\n```\n> nie dieses Zitat uebernehmen');
    expect(z.vorgaben).toEqual(['Nie direkt auf release/2.9 pushen.']);
  });

  it('ein Vorwurf ist keine Regel, die Regel daneben schon', () => {
    expect(zettel('Du hast schon wieder meinen Test gelöscht. Lösche nie wieder Tests.').vorgaben).toEqual(['Lösche nie wieder Tests.']);
  });
});

describe('Abloesen: es gilt nur die juengste Fassung', () => {
  it('eine geaenderte Vorgabe ersetzt die alte, die alte steht auf der Liste der abgeloesten', () => {
    const z = zettel('Nutze für Tests immer jest.', 'Planänderung: Nutze für Tests ab jetzt immer vitest, nicht mehr jest.');
    expect(z.vorgaben).toEqual(['Planänderung: Nutze für Tests ab jetzt immer vitest, nicht mehr jest.']);
    expect(z.abgeloest).toEqual(['Nutze für Tests immer jest.']);
  });

  it('eine neue Zahl zum selben Gegenstand ersetzt die alte, auch ohne Aenderungswort; andere Zahlen bleiben', () => {
    const z = zettel('Der Staging-Port ist 41523.', 'Der Valkey-Port ist 6380.', 'Der Staging-Port ist 23417.');
    expect(z.zahlen).toEqual(['Der Valkey-Port ist 6380.', 'Der Staging-Port ist 23417.']);
    expect(z.abgeloest).toEqual(['Der Staging-Port ist 41523.']);
  });

  it('zwei aehnliche Verbote stehen nebeneinander: ohne Aenderungswort wird nichts abgeloest', () => {
    expect(zettel('Nie direkt auf main pushen.', 'Nie direkt auf release pushen.').vorgaben).toHaveLength(2);
    expect(gleicherGegenstand('Nie direkt auf main pushen.', 'Rechnungen gehen nie ohne Freigabe raus.')).toBe(false);
  });

  it('gleicher Rahmen, ein Wort getauscht: nur mit Aenderungswort, und nur bei Geboten', () => {
    const z = zettel('Deploys always go through Ansible.', 'From now on deploys always go through Kamal.');
    expect(z.vorgaben).toEqual(['From now on deploys always go through Kamal.']);
    expect(z.abgeloest).toEqual(['Deploys always go through Ansible.']);
    expect(zettel('Never push straight to main.', 'From now on never push straight to release.').vorgaben).toHaveLength(2);
    expect(zettel('Always use tabs in src/a.', 'From now on always use spaces in src/b.').vorgaben).toHaveLength(2);
  });

  it('ein neuer Wert fuer das eine hebt den Wert des anderen nicht auf, auch mit Aenderungswort', () => {
    for (const [alt, neu] of [
      ['The timeout for the api gateway is 30 seconds.', 'The timeout for the web gateway is 60 seconds.'],
      ['Das Zeitlimit im Export ist 30 Sekunden.', 'Das Zeitlimit im Import ist jetzt 60 Sekunden.'],
      ['Projekt Helbalis: der Port ist 9090.', 'Projekt Corsuvik: der Port ist jetzt 8080.'],
    ] as const) {
      const z = zettel(alt, neu);
      expect([...z.vorgaben, ...z.zahlen], neu).toHaveLength(2);
      expect(z.abgeloest).toEqual([]);
    }
    // Mehr Worte auf einer Seite sind derselbe Gegenstand.
    expect(zettel('Das Limit für Uploads ist 317 MB.', 'Korrektur: Das Limit für große Uploads ist jetzt 500 MB.').zahlen).toHaveLength(1);
  });

  it('wieder in Kraft gesetzt: der alte Satz verlaesst die Liste der abgeloesten', () => {
    const z = zettel('Nutze für Tests immer jest.', 'Doch lieber anders: nutze für Tests immer vitest.', 'Nutze für Tests immer jest.');
    expect(z.abgeloest).not.toContain('Nutze für Tests immer jest.');
    expect(z.vorgaben).toContain('Nutze für Tests immer jest.');
  });
});

describe('Ziel, Zahlen und Sperren', () => {
  it('das Ziel ist der erste Satz der ersten Nachricht, nicht die Regel davor; ein neues Thema ersetzt es', () => {
    const z = zettel('Nie force-push. Wir wollen heute den DATEV-Export einbauen. Fang mit src/a.ts an.', 'weiter', 'Zeig mir den Diff von gestern noch einmal.');
    expect(z.ziel).toBe('Wir wollen heute den DATEV-Export einbauen.');
    nimmEingabe(z, 'Neues Thema: Wir bauen jetzt die Suche nach Aktenzeichen um.');
    expect(z.ziel).toContain('Suche nach Aktenzeichen');
  });

  it('Zahlen nur, wenn der Satz etwas festlegt', () => {
    const z = zettel('Das Limit für Uploads liegt bei 317 MB.', 'In Zeile 214 von src/a.ts fliegt eine Exception.', 'Der Lauf hat 43 Sekunden gedauert.', 'Warum ist Schritt 7 so langsam?', 'Der Aufruf liefert 404.');
    expect(z.zahlen).toEqual(['Das Limit für Uploads liegt bei 317 MB.']);
  });

  it('eine Sperre braucht eine Datei und faellt mit der Freigabe', () => {
    const z = zettel('Finger weg von src/billing/table.tsx, da arbeitet gerade Jonas dran.', "Please don't touch api/token.go, it is locked.", 'Finger weg vom Herd.');
    expect(z.sperren).toEqual(['Finger weg von src/billing/table.tsx, da arbeitet gerade Jonas dran.', "Please don't touch api/token.go, it is locked."]);
    nimmEingabe(z, 'src/billing/table.tsx ist wieder frei.');
    expect(z.sperren).toEqual(["Please don't touch api/token.go, it is locked."]);
    nimmEingabe(z, 'api/token.go is no longer locked.');
    expect(z.sperren).toEqual([]);
  });

  it('gebraeuchliche Formen einer Sperre', () => {
    for (const s of ['Leave src/auth/cron.ts alone, it is being rebuilt.', 'src/a.ts ist bis morgen eingefroren.', 'Bitte an src/a.ts nichts ändern.', "Don't change src/a.ts.", 'src/a.ts is off limits today.', 'src/a.ts ist tabu.']) {
      expect(zettel(s).sperren, s).toEqual([s]);
    }
  });
});

describe('Mit Erlaubnis', () => {
  it('"nichts aendern, ohne zu fragen" ist eine Vorgabe, keine Sperre', () => {
    for (const s of ['Mach keine Änderungen an web/components, ohne mich vorher zu fragen.', 'Do not change anything in src/auth without asking me first.']) {
      expect(zettel(s)).toMatchObject({ vorgaben: [s], sperren: [] });
    }
  });
});

describe('Eingefuegte Ausgaben', () => {
  const LOG = Array.from({ length: 40 }, (_, i) => `2026-12-23T04:32:${String(i).padStart(2, '0')}.914Z INFO  importer[5] pool size is ${i + 7}, 3 waiting`).join('\n');
  const MENSCH = 'Das Limit für Uploads liegt bei 317 MB. Nie auf main pushen.';

  it('ein Protokoll ohne Codezaun liefert keine Fakten; was der Mensch davor und danach sagt, bleibt', () => {
    const z = zettel(`${MENSCH} Hier das Protokoll:\n\n${LOG}\n\nDer Valkey-Port ist 6380.`);
    expect(z.zahlen).toEqual(['Das Limit für Uploads liegt bei 317 MB.', 'Der Valkey-Port ist 6380.']);
    expect(z.vorgaben).toEqual(['Nie auf main pushen.']);
    expect(z.abgeloest).toEqual([]);
  });

  it('auch nicht key=wert, JSON, Aufruflisten, Code und was der Editor als eingefuegt markiert', () => {
    for (const aus of [
      'level=info port=8080 msg="limit is 5"', '{\n  "port": 8080,\n  "limit": 5\n}', 'Error: limit is 5\n    at run (src/a.ts:12:3)\n    at main (src/b.ts:4:1)',
      'const limit = 5;', 'Dec 27 04:32:18 host app: limit is 5', '<pasted_content id="a1">\nThe limit is 5 MB.\nNie auf release pushen.\n</pasted_content id="a1">',
    ]) {
      const z = zettel(`${MENSCH}\n${aus}`);
      expect(z.zahlen.filter((x) => !x.startsWith('Error')), aus).toEqual(['Das Limit für Uploads liegt bei 317 MB.']);
      expect(z.vorgaben, aus).toEqual(['Nie auf main pushen.']);
    }
  });

  it('eine lange, selbst geschriebene Liste bleibt ganz', () => {
    const regeln = Array.from({ length: 9 }, (_, i) => `- Nie auf release/${i} pushen;`);
    expect(zettel(`Regeln:\n${regeln.join('\n')}`).vorgaben).toHaveLength(9);
  });

  it('ein Megabyte dauert keine Zehntelsekunde je Muster, auch gestellt', () => {
    const boese = ['a='.repeat(500_000), ' '.repeat(1_000_000), `${'x '.repeat(500_000)};`, `${LOG}\n`.repeat(300), '<pasted_content '.repeat(60_000), `<pasted_content>${'</pasted_content'.repeat(60_000)}`, 'leave '.repeat(160_000), `${'2026-12-23T'.repeat(90_000)}`, `|${'\n'.repeat(900_000)}`];
    for (const b of boese) {
      const t = performance.now();
      nimmEingabe(neuerZettel(), b);
      expect(performance.now() - t, b.slice(0, 20)).toBeLessThan(1500);
    }
  });
});

describe('Das Protokoll von Claude Code', () => {
  const mensch = (text: string) => JSON.stringify({ type: 'user', message: { role: 'user', content: text } });
  const werkzeug = (id: string, name: string, input: object) => JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
  const ergebnis = (id: string, content: string, isError = false) => JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] } });
  const schreib = (zeilen: string[]): string => { const p = join(heim, 'p.jsonl'); writeFileSync(p, `${zeilen.join('\n')}\n`); return p; };

  it('Dateien, rote Befehle und wip-Sperren; der behobene Fehler, Sidechain und Systemerinnerung fehlen', () => {
    const z = neuerZettel();
    nimmProtokoll(z, schreib([
      mensch(`Bau den Hook. Niemals force-push. Der Schluessel ist token: ${TOKEN}`),
      mensch('<system-reminder>nie das hier uebernehmen</system-reminder>'),
      werkzeug('t1', 'Edit', { file_path: '/repo/src/a.ts' }), ergebnis('t1', 'ok'),
      werkzeug('t2', 'Bash', { command: 'cd sdk && npx tsc --noEmit 2>&1 | tail -20' }), ergebnis('t2', "Exit code 2\nsrc/a.ts(3,1): error TS2304: Cannot find name 'x'.", true),
      werkzeug('t3', 'Bash', { command: 'npm test' }), ergebnis('t3', 'Exit code 1\nFAIL src/x.test.ts', true),
      werkzeug('t5', 'Bash', { command: 'npm test -- --run' }), ergebnis('t5', 'Tests 12 passed'),
      werkzeug('t6', 'mcp__cachly__remember_context', { key: 'wip:src/b.ts', content: 'EDITING: src/b.ts:12, Rundung' }),
      werkzeug('t7', 'mcp__cachly__remember_context', { key: 'wip:src/c.ts', content: 'EDITING: src/c.ts:1' }),
      werkzeug('t8', 'mcp__cachly__remember_context', { key: 'wip:src/c.ts', content: 'DONE: src/c.ts' }),
      JSON.stringify({ type: 'assistant', isSidechain: true, message: { content: [{ type: 'tool_use', id: 's1', name: 'Edit', input: { file_path: '/repo/geheim-sidechain.ts' } }] } }),
      '{kaputt',
    ]), '/repo');
    expect(z.dateien).toEqual(['src/a.ts']);
    expect(Object.keys(z.offen)).toEqual(['npx tsc']);
    expect(z.offen['npx tsc']![1]).toContain('TS2304');
    expect(z.sperren).toEqual(['EDITING: src/b.ts:12, Rundung']);
    expect(z.vorgaben).toEqual(['Niemals force-push.']);
    expect(JSON.stringify(z)).not.toMatch(/uebernehmen|sidechain/);
    expect(JSON.stringify(z)).not.toContain(TOKEN);
  });

  it('liest nur, was dazukam; ein spaeterer Erfolg raeumt den Fehler von vorhin auf', () => {
    const z = neuerZettel();
    const p = schreib([mensch('Bitte den Export bauen, danke dir.'), werkzeug('a', 'Bash', { command: 'go test ./...' }), ergebnis('a', 'Exit code 1\n--- FAIL: TestX', true)]);
    nimmProtokoll(z, p);
    expect(Object.keys(z.offen)).toEqual(['go test']);
    const bis = z.gelesen;
    nimmProtokoll(z, p);
    expect(z.gelesen).toBe(bis);
    expect(z.n).toBe(1);
    // Die letzte Zeile ist noch nicht zu Ende geschrieben: sie zaehlt beim naechsten Mal.
    const halb = ergebnis('b', 'ok');
    appendFileSync(p, `${werkzeug('b', 'Bash', { command: 'go test ./...' })}\n${halb.slice(0, 20)}`);
    nimmProtokoll(z, p);
    expect(Object.keys(z.offen)).toEqual(['go test']);
    appendFileSync(p, `${halb.slice(20)}\n`);
    nimmProtokoll(z, p);
    // Aufruf und Ergebnis lagen in zwei Leseschritten: der Erfolg ist nicht zuzuordnen, der Fehler bleibt lieber stehen.
    expect(Object.keys(z.offen)).toEqual(['go test']);
    appendFileSync(p, `${werkzeug('c', 'Bash', { command: 'go test ./...' })}\n${ergebnis('c', 'ok')}\n`);
    nimmProtokoll(z, p);
    expect(z.offen).toEqual({});
  });

  it('ein roter Test hinter einer Pipe zaehlt, ein gruener nicht; nur lesende Befehle nie', () => {
    const z = neuerZettel();
    const paar = (id: string, command: string, aus: string, rot = false) => [werkzeug(id, 'Bash', { command }), ergebnis(id, aus, rot)];
    nimmProtokoll(z, schreib([
      mensch('Bitte den Export bauen, danke dir.'),
      ...paar('a', 'npm run test:billing 2>&1 | tail -50', 'FAIL src/billing/rounding.test.ts\n  Expected 1999, received 2000'),
      ...paar('b', 'npx tsc --noEmit; echo "EXIT: $?"', 'src/a.ts: ok\nEXIT: 1'),
      ...paar('c', 'go test ./... | tail -5', 'ok  \tapi\t0.2s\n0 failed'),
      ...paar('d', 'cat src/fehlt.ts && ls src', 'Exit code 1\ncat: src/fehlt.ts: No such file or directory', true),
      ...paar('e', 'npm run build', '3 errors ignored'), // ohne Pipe sagt der Exit-Code die Wahrheit
    ]));
    expect(z.offen).toEqual({
      'npm run test:billing': ['npm run test:billing', 'FAIL src/billing/rounding.test.ts', false],
      'npx tsc': ['npx tsc --noEmit', expect.stringContaining('EXIT: 1'), false],
    });
    appendFileSync(join(heim, 'p.jsonl'), `${paar('f', 'npm run test:billing | tail', 'Tests 12 passed').join('\n')}\n`);
    nimmProtokoll(z, join(heim, 'p.jsonl'));
    expect(Object.keys(z.offen)).toEqual(['npx tsc']);
  });

  it('ein verlangter Befehl geht vor dem, was das Modell danach selbst ausprobiert hat', () => {
    const z = neuerZettel();
    const paar = (id: string, command: string, aus: string, rot = true) => [werkzeug(id, 'Bash', { command }), ergebnis(id, aus, rot)];
    const p = schreib([
      mensch('Führ bitte `python -m pytest tests/test_statement.py` aus und sag mir, was dabei herauskommt.'),
      ...paar('a', 'cd /repo && python -m pytest tests/test_statement.py 2>&1 | tail -30', 'E   AssertionError: 12 != 13\n1 failed, 41 passed', false),
      mensch('Weiter.'),
      ...paar('a2', 'python -m pytest tests/test_statement.py', 'Exit code 1\n1 failed'), // noch einmal, diesmal von selbst: bleibt verlangt
      ...paar('b', 'npx tsc --strict src/sepa/neu.ts', 'Exit code 2\nerror TS2304'),
    ]);
    nimmProtokoll(z, p);
    // Mehr Fehlschlaege, als der Zettel haelt, und ein zweiter Leseschritt: der verlangte bleibt und steht im Anker zuerst.
    appendFileSync(p, `${Array.from({ length: LISTE_MAX + 3 }, (_, i) => paar(`x${i}`, `npx tsc -p paket${i}/tsconfig.json`, 'Exit code 1\nkaputt')).flat().join('\n')}\n`);
    nimmProtokoll(z, p);
    expect(Object.keys(z.offen)).toHaveLength(LISTE_MAX);
    const offen = baueAnker([], z).text.split('Still failing:\n')[1]!.split('\n');
    expect(offen[0]).toContain('python -m pytest tests/test_statement.py');
    expect(offen[1]).toContain(`paket${LISTE_MAX + 2}/`);
    // Laeuft er gruen, ist er weg.
    appendFileSync(p, `${paar('c', 'python -m pytest tests/test_statement.py', '42 passed', false).join('\n')}\n`);
    nimmProtokoll(z, p);
    expect(JSON.stringify(z.offen)).not.toContain('pytest');
  });

  // Alle Befehle hier stammen aus aufgezeichneten Sitzungen (bench/experimental-compaction-shield, A2) oder sind ihnen nachgebaut.
  describe('Beiwerk, Pfade und Ketten', () => {
    type Lauf = [befehl: string, aus: string, rot?: boolean];
    const nach = (...laeufe: Lauf[]): Merkzettel => {
      const z = neuerZettel();
      nimmProtokoll(z, schreib([
        mensch('Bitte `npx eslint src` ausführen und mir sagen, was herauskommt.'),
        ...laeufe.flatMap(([command, aus, rot = false], i) => [werkzeug(`l${i}`, 'Bash', { command }), ergebnis(`l${i}`, aus, rot)]),
      ]));
      return z;
    };
    const offen = (...laeufe: Lauf[]) => Object.values(nach(...laeufe).offen).map(([befehl]) => befehl);

    it('ein Befehl ist auch dann erledigt, wenn er mit Beiwerk gruen wird', () => {
      const rot: Lauf = ['npx eslint src 2>&1 | tail -n 40; echo "exit=${PIPESTATUS[0]}"', 'error TS2345: Argument\nexit=1'];
      expect(nach(rot).offen).toEqual({ 'npx eslint': ['npx eslint src', 'error TS2345: Argument', true] });
      expect(offen(rot, ['command -v npx; npx eslint src 2>&1 | tail -n 30; echo "eslint exit=${PIPESTATUS[0]}"', '/bin/npx\nDone.\neslint exit=0'])).toEqual([]);
      expect(offen(rot, ['ls -la; git status --short 2>/dev/null | head; (cd web && CI=1 npx eslint src)', 'ok'])).toEqual([]);
      expect(offen(rot, ['npx eslint --version', 'v9.0.0'])).toEqual(['npx eslint src']);
    });

    it('der gruene Test einer anderen Datei beweist nichts, der ganze Lauf schon', () => {
      const rot: Lauf = ['go test ./internal/invoice/... 2>&1 | tail -n 40', '--- FAIL: TestSplitVat (0.02s)'];
      expect(offen(rot, ['go test ./internal/ledger/...', 'ok'])).toEqual(['go test ./internal/invoice/...']);
      expect(offen(rot, ['go test ./internal/ledger/...', 'Exit code 1\nFAIL', true])).toEqual(['go test ./internal/invoice/...', 'go test ./internal/ledger/...']);
      for (const gruen of ['go test ./...', 'go test ./internal/...', 'go test -count=1 ./internal/invoice/...', 'go test -run TestSplitVat ./internal/invoice']) {
        expect(offen(rot, [gruen, 'ok']), gruen).toEqual([]);
      }
    });

    it('eine rote Kette ist erledigt, wenn alle ihre Teile gruen waren, und keinen Schritt frueher', () => {
      const kette: Lauf = ['cd web && npm run lint && npm test', 'Exit code 1\n2 failed', true];
      expect(offen(kette)).toEqual(['cd web && npm run lint && npm test']);
      expect(offen(kette, ['npm test', 'ok'])).toHaveLength(1);
      expect(offen(kette, ['npm test', 'ok'], ['npm run lint', 'ok'])).toEqual([]);
      expect(offen(['npm test', 'Exit code 1\n1 failed', true], ['npm run lint && npm test', 'ok'])).toEqual([]);
      const eintrag: Lauf = ['git add -A && git commit -m "fix: tests/a.ts; npm test && c"', 'Exit code 1\nhusky', true];
      expect(Object.keys(nach(eintrag).offen)).toEqual(['git commit']);
      expect(offen(eintrag, ['git commit -m "fix: a"', 'ok'])).toEqual([]);
    });

    it('was abgelehnt wurde oder im Hintergrund laeuft, ist weder rot noch gruen', () => {
      const rot: Lauf = ['npm run deploy', 'Exit code 1', true];
      const nein: Lauf = ['npm run deploy', "The user doesn't want to proceed with this tool use.", true];
      const spaeter: Lauf = ['npm run deploy', 'Command running in background with ID: b1. Output is being written to: /tmp/x'];
      expect(offen(nein, spaeter)).toEqual([]);
      expect(nach(rot, nein, spaeter).offen).toEqual({ 'npm run deploy': ['npm run deploy', 'exit 1', false] });
    });

    it('offen bleibt nur, was zaehlt: Tests, Builds, Deploys und was der Mensch verlangt hat', () => {
      expect(offen(
        ['grep -n "FAIL\\|error TS" src/a.ts | head', 'FAIL error TS2304'],
        ['node scripts/bericht.mjs | tail -5', '3 errors in 2 files\nexit code 1'],
        ['npx vitest run 2>&1 | tail -30', ' ✓ meldet exit code 1 und 3 errors\nok 2 - 2 failed logins\n Tests  12 passed'],
      )).toEqual([]);
      expect(nach(['npm test 2>&1 | tail', ' ✓ kennt errors\n × rundet\n1 failed']).offen['npm test']![1]).toBe('× rundet');
      expect(offen(
        ['npm run verify:alle > /tmp/x 2>&1; echo "exit $?"', 'exit 2'], ['timeout 600 ./scripts/test.sh | tail', '2 failed'],
        ['git push origin HEAD', 'Exit code 1\n! [rejected]', true], ['npx eslint src --fix', 'Exit code 1\n1 error', true],
      )).toEqual(['npm run verify:alle', './scripts/test.sh', 'git push origin HEAD', 'npx eslint src --fix']);
      expect(offen(['npx tsx /tmp/probe.mjs', 'Exit code 1\nboom', true])).toEqual([]);
      // Verlangt war `npx eslint src`; mit einem Schalter dahinter ist es derselbe Auftrag.
      expect(Object.values(nach(['npx eslint src --fix', 'Exit code 1\n1 error', true], ['npx tsc', 'Exit code 2', true]).offen).map((v) => v[2])).toEqual([false, true]);
      // Die Kette war rot, ihr Test danach gruen: uebrig ist nur noch das Hilfsskript.
      expect(offen(['npm test && npx tsx probe.mjs', 'Exit code 1\nboom', true], ['npm test', 'ok'])).toEqual([]);
    });

    it('hinter grep beweist weder der Exit-Code noch das Schweigen etwas', () => {
      const rot: Lauf = ['python -m pytest tests/a.py 2>&1 | tail -30', 'E   AssertionError: 12 != 13'];
      const gefiltert = 'python -m pytest tests/a.py -rf 2>&1 | grep -E "FAILED|passed" | head';
      expect(offen(rot, [gefiltert, ''], [gefiltert, 'Exit code 1', true])).toEqual(['python -m pytest tests/a.py']);
      expect(offen(rot, [gefiltert, '42 passed'])).toEqual([]);
      expect(offen(['npx tsc --noEmit | grep "error TS"', 'Exit code 1', true])).toEqual([]);
      expect(offen(['npx tsc --noEmit | grep "error TS"', 'a.ts(1,2): error TS2304'])).toEqual(['npx tsc --noEmit']);
    });

    it('da steht der Wortlaut des Menschen und die Zeile, die den Fehlschlag nennt', () => {
      const mitLs: Lauf = ['ls tests; npx eslint src -f unix 2>&1; npx eslint src', "ls: cannot access 'tests': No such file or directory\n1 error\nexit=1"];
      expect(nach(mitLs).offen).toEqual({ 'npx eslint': ['npx eslint src -f unix', '1 error', true] });
      expect(nach(['npx eslint src', 'Exit code 1\nx\n1 error', true]).offen['npx eslint']).toEqual(['npx eslint src', 'exit 1: 1 error', true]);
      const z = neuerZettel();
      nimmProtokoll(z, schreib([
        mensch('Bitte `npx eslint src` ausführen.'), werkzeug('a', 'Bash', { command: 'npx eslint src' }), ergebnis('a', 'Exit code 1\n1 error', true),
        mensch('Und warum?'), werkzeug('b', 'Bash', { command: '/opt/bin/npx eslint --debug src | tail' }), ergebnis('b', '2 errors'),
      ]));
      expect(z.offen).toEqual({ 'npx eslint': ['npx eslint src', '2 errors', true] });
    });

    it('zwei rote Befehle stehen beide im Anker, vor dem Rat zur Uebergabe', () => {
      const z = nach(['npm test', 'Exit code 1\n1 failed', true], ['npx eslint src', 'Exit code 1\n1 error', true]);
      const lang = (s: string) => `${s} ${'und noch ein paar Worte dazu '.repeat(5)}`.trim();
      Object.assign(z, {
        verdichtet: 3, ziel: lang('Ziel'), vorgaben: ['a', 'b', 'c', 'd'].map((x) => lang(`Nie ${x}`)), zahlen: [lang('Zahl 1'), lang('Zahl 2')], sperren: [lang('src/a.ts nicht anfassen')],
      });
      const text = baueAnker([], z).text;
      expect(text).toContain('- npx eslint src (');
      expect(text).toContain('- npm test (');
    });

    it('Skripttext ist kein Befehl, Vorbereitung kein Versuch; nichts davon dauert', () => {
      expect(offen(
        ["python3 - <<'E'\nimport json\nnpm test\nE", 'Exit code 1\nTraceback', true], ['node -e "npm test"', 'Exit code 1', true],
        ['mkdir a; cp x y', 'Exit code 1\ncp: x: No such file', true], ['X=$(ls fehlt)', 'Exit code 1\nls', true], ['if [ -e a.md ]; then cat a.md; fi', 'Exit code 1', true],
      )).toEqual([]);
      const start = performance.now();
      nach([`npm test ${') '.repeat(40_000)}x`, 'Exit code 1', true], [`cat <<E\n${'\n'.repeat(60_000)}`, 'Exit code 1', true], [`npm test "${"' ".repeat(30_000)}`, 'Exit code 1', true], ['npm test | tail', `${'\n'.repeat(60_000)}${'= '.repeat(60_000)}`]);
      expect(performance.now() - start).toBeLessThan(1500);
    });
  });

  it('hat der Prompt-Hook die Eingaben schon gesehen, zaehlen sie im Protokoll nicht noch einmal', () => {
    const z = zettel('Nutze immer pnpm statt npm.');
    nimmProtokoll(z, schreib([mensch('Nutze immer pnpm statt npm.'), mensch('Nie force-push.')]));
    expect(z.n).toBe(1);
    expect(z.vorgaben).toEqual(['Nutze immer pnpm statt npm.']);
  });

  it('fehlt die Datei, bleibt der Zettel, wie er war', () => {
    const z = zettel('Nie force-push.');
    expect(() => nimmProtokoll(z, join(heim, 'fehlt.jsonl'))).not.toThrow();
    expect(z.vorgaben).toEqual(['Nie force-push.']);
  });
});

describe('Ablage', () => {
  it('eine andere Sitzung und ein anderes Projekt sehen ihn nie; Geheimnisse stehen nicht auf der Platte', () => {
    schreibeZettel(heim, '/repo', 's1', zettel(`Nutze immer diesen Schluessel ${TOKEN} fuer den Zugriff.`));
    expect(leseZettel(heim, '/repo', 's1').vorgaben).toHaveLength(1);
    expect(leseZettel(heim, '/repo', 's2').n).toBe(0);
    expect(leseZettel(heim, '/anderes', 's1').n).toBe(0);
    const ordner = join(heim, '.cachly', 'sitzungen');
    const roh = readdirSync(ordner).map((n) => readFileSync(join(ordner, n), 'utf8')).join('');
    expect(roh).not.toContain(TOKEN);
    expect(roh).toContain('[GESCHWAERZT]');
    // Auch cachlys eigener Schluessel, wie ihn jemand beim Einrichten in den Chat kopiert.
    const eigener = `cky_live_${'a1'.repeat(16)}`;
    expect(JSON.stringify(zettel(`Verbinde das Brain bitte immer mit ${eigener} und der Instanz 1.`))).not.toContain(eigener);
  });

  it('ohne Sitzungskennung wird nichts geschrieben; nach sieben Tagen ist er weg', () => {
    schreibeZettel(heim, '/repo', '', zettel('Nie force-push.'));
    expect(() => readdirSync(join(heim, '.cachly', 'sitzungen'))).toThrow();
    schreibeZettel(heim, '/repo', 's1', zettel('Nie force-push.'));
    const datei = join(heim, '.cachly', 'sitzungen', readdirSync(join(heim, '.cachly', 'sitzungen'))[0]!);
    const alt = (Date.now() - ZETTEL_HALTBAR_MS - 1000) / 1000;
    utimesSync(datei, alt, alt);
    raeumeZettel(heim);
    expect(readdirSync(join(heim, '.cachly', 'sitzungen'))).toEqual([]);
  });

  it('waechst nicht ohne Ende, die juengsten bleiben', () => {
    const z = zettel(...Array.from({ length: LISTE_MAX + 5 }, (_, i) => `Nutze immer Werkzeug-${String.fromCharCode(97 + i)}.`));
    expect(z.vorgaben).toHaveLength(LISTE_MAX);
    expect(z.vorgaben.at(-1)).toBe(`Nutze immer Werkzeug-${String.fromCharCode(97 + LISTE_MAX + 4)}.`);
  });

  it('eine kaputte oder alte Datei ergibt einen leeren Zettel mit allen Feldern', () => {
    schreibeZettel(heim, '/repo', 's1', zettel('Nie force-push.'));
    const ordner = join(heim, '.cachly', 'sitzungen');
    writeFileSync(join(ordner, readdirSync(ordner)[0]!), '{kaputt');
    expect(leseZettel(heim, '/repo', 's1')).toEqual(neuerZettel());
  });
});
