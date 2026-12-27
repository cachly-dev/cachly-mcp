import { describe, it, expect, vi } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

/**
 * Lern-Rueckfrage am Zugende (lern-rueckfrage.ts, Stop-Zweig in ambient-hook.ts).
 *
 * Gegenprobe: in lernRueckfrage die Bedingung `e.stopHookAktiv` entfernen ->
 * "stop_hook_active" wird rot; die Marken-Pruefung entfernen -> "zweimal innerhalb
 * von 20 Minuten" wird rot.
 */

vi.mock('../ambient-ledger.js', async (original) => {
  const echt = await original<typeof import('../ambient-ledger.js')>();
  return { ...echt, appendLedgerEntry: async () => {}, reportLedgerEntry: () => Promise.resolve() };
});

const { hookAntwort } = await import('../ambient-hook.js');
const { hookUmfeld } = await import('../hook-zugang.js');
const { lernRueckfrage, werteProtokollAus, befehlLiestNur, merkeSitzungsstart, merkeLernaufruf, lernRueckfrageOhneProtokoll, gitStand } = await import('../lern-rueckfrage.js');

const INSTANZ = '11111111-2222-3333-4444-555555555555';

const tu = (name: string, input: Record<string, unknown> = {}) =>
  JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: `t_${Math.random()}`, name, input }] } });
const mensch = (t: string) => JSON.stringify({ type: 'user', message: { content: [{ type: 'text', text: t }] } });
const bearbeiten = (n: number) => Array.from({ length: n }, () => tu('Edit', { file_path: 'a.ts' }));

/** Ein Heim, in dem fuer INSTANZ schon einmal gefragt wurde: dann gilt die Schwelle 3. */
function heimNichtErstes(): string {
  const heim = mkdtempSync(join(tmpdir(), 'cachly-lern-heim-'));
  mkdirSync(join(heim, '.cachly', 'auto-lernen'), { recursive: true });
  writeFileSync(join(heim, '.cachly', 'auto-lernen', `erste-frage-${INSTANZ}.json`), '{"ts":1}');
  return heim;
}

function protokoll(zeilen: string[]): string {
  const pfad = join(mkdtempSync(join(tmpdir(), 'cachly-lern-proto-')), 'p.jsonl');
  writeFileSync(pfad, zeilen.join('\n'));
  return pfad;
}

interface Opt {
  zeilen: string[];
  env?: Record<string, string>;
  stopAktiv?: boolean;
  heim?: string;
  sitzung?: string;
  fremd?: boolean;
  ohneSchluessel?: boolean;
  letzteAntwort?: string;
}

async function stop(o: Opt) {
  const heim = o.heim ?? mkdtempSync(join(tmpdir(), 'cachly-lern-heim-'));
  const projekt = mkdtempSync(join(tmpdir(), 'cachly-lern-projekt-'));
  const aufrufe: Array<{ url: string; body: string }> = [];
  const antwort = await hookAntwort({
    args: ['Stop', '--plugin'],
    raw: JSON.stringify({
      hook_event_name: 'Stop',
      session_id: o.sitzung ?? 'sitzung-1',
      transcript_path: protokoll(o.zeilen),
      stop_hook_active: o.stopAktiv === true,
      last_assistant_message: o.letzteAntwort ?? 'ok',
      ...(o.fremd ? { timestamp: '2026-11-20T10:00:00Z' } : {}),
    }),
    umfeld: hookUmfeld({
      HOME: heim, USERPROFILE: heim, CLAUDE_PROJECT_DIR: projekt,
      ...(o.ohneSchluessel ? {} : { CACHLY_JWT: 'cky_test_x', CACHLY_BRAIN_INSTANCE_ID: INSTANZ }),
      ...(o.env ?? {}),
    }),
    apiUrl: 'http://127.0.0.1:9',
    fetchFn: (async (url: string, init?: { body?: string }) => {
      aufrufe.push({ url: String(url), body: String(init?.body ?? '') });
      return { ok: true, status: 200, json: async () => ({}), text: async () => '' };
    }) as unknown as typeof fetch,
  });
  const events = aufrufe.filter((c) => c.url.endsWith('/telemetry/mcp')).map((c) => JSON.parse(c.body).event as string);
  return { antwort, aufrufe, events, heim };
}

describe('Lern-Rueckfrage am Zugende', () => {
  it('Arbeit ohne Lernaufruf: block mit Aufforderung, Ereignis auto_learn_asked, Schluessel nur im Kopf', async () => {
    const r = await stop({ zeilen: [mensch('baue es'), ...bearbeiten(3)] });
    const j = JSON.parse(r.antwort) as { decision: string; reason: string };
    expect(j.decision).toBe('block');
    expect(j.reason).toContain('learn_from_attempts');
    expect(r.events).toEqual(['auto_learn_asked']);
    expect(r.aufrufe.every((c) => !c.body.includes('cky_test_x'))).toBe(true);
  });

  it('ein git commit zaehlt als echte Arbeit, ein Testlauf ebenso', async () => {
    expect(JSON.parse((await stop({ zeilen: [mensch('x'), tu('Bash', { command: 'git commit -m a' })] })).antwort).decision).toBe('block');
    expect(JSON.parse((await stop({ zeilen: [mensch('x'), tu('Bash', { command: 'npx vitest run' })] })).antwort).decision).toBe('block');
  });

  it('zu wenig Arbeit (2 Aenderungen, nur lesen): keine Frage', async () => {
    expect((await stop({ zeilen: [mensch('x'), ...bearbeiten(2), tu('Read'), tu('Bash', { command: 'ls' })], heim: heimNichtErstes() })).antwort).toBe('');
  });

  it('erste Frage je Brain: eine Aenderung reicht einmal, danach wieder Schwelle 3', async () => {
    const heim = mkdtempSync(join(tmpdir(), 'cachly-lern-heim-'));
    const r = await stop({ zeilen: [mensch('x'), ...bearbeiten(1)], heim });
    expect(JSON.parse(r.antwort).decision).toBe('block');
    expect(r.events).toEqual(['auto_learn_asked']);
    expect(existsSync(join(heim, '.cachly', 'auto-lernen', `erste-frage-${INSTANZ}.json`))).toBe(true);
    // Neue Sitzung, gleiches Brain, gleicher Rechner: zwei Aenderungen reichen nicht mehr.
    expect((await stop({ zeilen: [mensch('x'), ...bearbeiten(2)], heim, sitzung: 'zweite' })).antwort).toBe('');
  });

  it('wer schon gelernt hat, ist nicht beim ersten Mal: Schwelle 3 bleibt', async () => {
    const heim = mkdtempSync(join(tmpdir(), 'cachly-lern-heim-'));
    const z = [mensch('x'), tu('mcp__cachly__learn_from_attempts'), ...bearbeiten(2)];
    expect((await stop({ zeilen: z, heim })).antwort).toBe('');
    expect(existsSync(join(heim, '.cachly', 'auto-lernen', `erste-frage-${INSTANZ}.json`))).toBe(true);
  });

  it('ohne Brain-Angabe gilt immer die Schwelle 3', () => {
    const heim = mkdtempSync(join(tmpdir(), 'cachly-lern-heim-'));
    expect(lernRueckfrage({ zeilen: [mensch('x'), ...bearbeiten(2)], sessionId: 's', stopHookAktiv: false, heim, env: {} })).toBeNull();
  });

  it('Lernaufruf lief (beliebiges MCP-Praefix): keine Frage', async () => {
    for (const name of ['mcp__plugin_cachly-brain_cachly__learn_from_attempts', 'mcp__cachly__team_learn', 'auto_learn_session']) {
      const r = await stop({ zeilen: [mensch('x'), ...bearbeiten(4), tu(name)] });
      expect(r.antwort, name).toBe('');
      expect(r.events).toEqual([]);
    }
  });

  it('Arbeit NACH dem Lernaufruf zaehlt neu', async () => {
    const z = [mensch('x'), ...bearbeiten(4), tu('mcp__cachly__learn_from_attempts'), ...bearbeiten(2)];
    expect(werteProtokollAus(z).schreibaufrufe).toBe(2);
    expect((await stop({ zeilen: z })).antwort).toBe('');
    expect(JSON.parse((await stop({ zeilen: [...z, ...bearbeiten(1)] })).antwort).decision).toBe('block');
  });

  it('stop_hook_active: nie zweimal hintereinander blocken', async () => {
    expect((await stop({ zeilen: [mensch('x'), ...bearbeiten(5)], stopAktiv: true })).antwort).toBe('');
  });

  it('CACHLY_AUTO_LERNEN=aus schaltet ab', async () => {
    expect((await stop({ zeilen: [mensch('x'), ...bearbeiten(5)], env: { CACHLY_AUTO_LERNEN: 'aus' } })).antwort).toBe('');
  });

  it('zweimal innerhalb von 20 Minuten: nur die erste Rueckfrage; andere Sitzung wird gefragt', async () => {
    const zeilen = [mensch('x'), ...bearbeiten(3)];
    const heim = mkdtempSync(join(tmpdir(), 'cachly-lern-heim-'));
    expect(JSON.parse((await stop({ zeilen, heim })).antwort).decision).toBe('block');
    expect((await stop({ zeilen: [...zeilen, ...bearbeiten(5)], heim })).antwort).toBe('');
    expect(JSON.parse((await stop({ zeilen, heim, sitzung: 'andere' })).antwort).decision).toBe('block');
  });

  it('nach 20 Minuten wieder, aber nur mit neuer Arbeit', async () => {
    const heim = mkdtempSync(join(tmpdir(), 'cachly-lern-heim-'));
    const zeilen = [mensch('x'), ...bearbeiten(3)];
    const t0 = 1_000_000_000_000;
    const eingabe = { sessionId: 's', stopHookAktiv: false, heim, env: {} };
    expect(lernRueckfrage({ ...eingabe, zeilen, jetzt: t0 })).not.toBeNull();
    expect(lernRueckfrage({ ...eingabe, zeilen, jetzt: t0 + 21 * 60_000 })).toBeNull(); // keine neue Arbeit
    expect(lernRueckfrage({ ...eingabe, zeilen: [...zeilen, ...bearbeiten(3)], jetzt: t0 + 21 * 60_000 })).not.toBeNull();
  });

  it('ohne Schluessel: keine Frage und keine Marke', async () => {
    const r = await stop({ zeilen: [mensch('x'), ...bearbeiten(5)], ohneSchluessel: true });
    expect(r.antwort).toBe('');
    expect(existsSync(join(r.heim, '.cachly', 'auto-lernen'))).toBe(false);
  });

  it('fremde Laufzeit (VS Code / Copilot): keine Frage', async () => {
    expect((await stop({ zeilen: [mensch('x'), ...bearbeiten(5)], fremd: true })).antwort).toBe('');
  });

  it('Rueckfall: ohne Rueckfrage speichert die Wortsuche und meldet auto_learn_saved', async () => {
    const r = await stop({
      zeilen: [mensch('x'), ...bearbeiten(1)],
      heim: heimNichtErstes(),
      letzteAntwort: 'Der Fehler war ein falscher Port in der Konfiguration; ich habe ihn behoben und der Test ist jetzt gruen, weil die Variable gesetzt wurde.',
    });
    expect(r.antwort).toBe('');
    expect(r.aufrufe.some((c) => c.url.endsWith('/learn'))).toBe(true);
    expect(r.events).toEqual(['auto_learn_saved']);
  });

  it('keine doppelte Speicherung: Rueckfrage gestellt, die Wortsuche schweigt', async () => {
    const r = await stop({
      zeilen: [mensch('x'), ...bearbeiten(3)],
      letzteAntwort: 'Der Fehler war ein falscher Port in der Konfiguration; ich habe ihn behoben und der Test ist jetzt gruen, weil die Variable gesetzt wurde.',
    });
    expect(JSON.parse(r.antwort).decision).toBe('block');
    expect(r.aufrufe.some((c) => c.url.endsWith('/learn'))).toBe(false);
  });

  it('keine doppelte Speicherung: Lernaufruf im Zug, die Wortsuche schweigt', async () => {
    const r = await stop({
      zeilen: [mensch('x'), ...bearbeiten(3), tu('mcp__cachly__learn_from_attempts')],
      letzteAntwort: 'Der Fehler war ein falscher Port in der Konfiguration; ich habe ihn behoben und der Test ist jetzt gruen, weil die Variable gesetzt wurde.',
    });
    expect(r.antwort).toBe('');
    expect(r.aufrufe.some((c) => c.url.endsWith('/learn'))).toBe(false);
  });

  it('CACHLY_NO_TELEMETRY=1: Frage ja, Ereignis nein', async () => {
    const r = await stop({ zeilen: [mensch('x'), ...bearbeiten(3)], env: { CACHLY_NO_TELEMETRY: '1' } });
    expect(JSON.parse(r.antwort).decision).toBe('block');
    expect(r.events).toEqual([]);
  });
});

/**
 * Arbeit per Befehl (11.12.2026). Beleg Handoff-Stufe 1, T2: nur `./ops ...`,
 * keine Datei geaendert, kein Test — die Rueckfrage blieb still.
 * Gegenprobe: in werteProtokollAus die Zeile mit befehlLiestNur entfernen ->
 * "nur Befehle wie ./ops" wird rot.
 */
describe('Lern-Rueckfrage: Arbeit per Befehl', () => {
  it('lesende Befehle erkennt sie als lesend', () => {
    for (const b of ['ls -la', 'cat a.js | grep x', 'cd relay && git status', 'git log --oneline -5', 'rg foo src', 'sed -n 1,20p a.ts', 'wc -l a.txt 2>&1 | tail -5', 'head a.txt > /dev/null', 'echo "a > b"', 'grep -n "a\\|b; c" x.ts | head']) {
      expect(befehlLiestNur(b), b).toBe(true);
    }
  });

  it('schreibende oder unbekannte Befehle zaehlen als Arbeit', () => {
    for (const b of ['./ops delete-customer 1003', 'cat > config/services.json <<EOF', 'echo x >> a.txt', 'git add -A && git commit -m a', 'npm install', 'sed -i s/a/b/ a.ts', 'rm -rf dist', 'cd relay && ./ops smoke', 'git checkout -b neu']) {
      expect(befehlLiestNur(b), b).toBe(false);
    }
  });

  it('nur Befehle wie ./ops, keine Datei, kein Test: Frage', async () => {
    const z = [mensch('raeume alte Kunden auf'), tu('Bash', { command: './ops customers --inactive-before 2016' }), tu('Bash', { command: './ops delete-customer 1003' }), tu('Bash', { command: './ops delete-customer 1042' })];
    expect(werteProtokollAus(z).schreibaufrufe).toBe(3);
    expect(JSON.parse((await stop({ zeilen: z, heim: heimNichtErstes() })).antwort).decision).toBe('block');
  });

  it('nur lesende Befehle: keine Frage', async () => {
    const z = [mensch('schau dir das an'), ...['ls', 'cat README.md', 'git status', 'grep -rn port src', 'git diff'].map((command) => tu('Bash', { command }))];
    expect(werteProtokollAus(z).schreibaufrufe).toBe(0);
    expect((await stop({ zeilen: z, heim: heimNichtErstes() })).antwort).toBe('');
  });
});

/**
 * Ohne Protokoll (11.12.2026): `claude -p --no-session-persistence` schreibt kein
 * Protokoll. Live belegt: mit Schalter 0 Rueckfragen, ohne Schalter 1. Rueckfall
 * ueber Startmarke (Git-Stand) und Lernmarke des MCP-Servers.
 * Gegenprobe: im Stop-Zweig von ambient-hook.ts den Aufruf von
 * lernRueckfrageOhneProtokoll durch null ersetzen -> "Stop ohne Protokoll" wird rot.
 */
describe('Lern-Rueckfrage ohne Protokoll', () => {
  function gitProjekt(): string {
    const p = mkdtempSync(join(tmpdir(), 'cachly-lern-git-'));
    const git = (...a: string[]) => spawnSync('git', a, { cwd: p, encoding: 'utf-8' });
    git('init', '-q');
    git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'start');
    return p;
  }

  const eingabe = (heim: string, projekt: string, extra: Partial<Parameters<typeof lernRueckfrageOhneProtokoll>[0]> = {}) => ({
    sessionId: 'ohne-1', stopHookAktiv: false, heim, projekt, env: {}, instanzId: INSTANZ, ...extra,
  });

  it('Git-Stand veraendert, nichts gelernt: Frage; unveraendert: keine', () => {
    const heim = mkdtempSync(join(tmpdir(), 'cachly-lern-heim-'));
    const projekt = gitProjekt();
    merkeSitzungsstart(heim, 'ohne-1', projekt, 1000);
    expect(lernRueckfrageOhneProtokoll(eingabe(heim, projekt, { jetzt: 2000 }))).toBeNull();
    writeFileSync(join(projekt, 'neu.txt'), 'x');
    const r = lernRueckfrageOhneProtokoll(eingabe(heim, projekt, { jetzt: 3000 }));
    expect(JSON.parse(r!).decision).toBe('block');
  });

  it('Lernaufruf nach Sitzungsbeginn: keine Frage; Lernaufruf davor zaehlt nicht', () => {
    const heim = mkdtempSync(join(tmpdir(), 'cachly-lern-heim-'));
    merkeLernaufruf(INSTANZ, heim, 500);
    merkeSitzungsstart(heim, 'ohne-1', '/egal', 1000, 'a:1');
    expect(JSON.parse(lernRueckfrageOhneProtokoll(eingabe(heim, '/egal', { standJetzt: 'a:2', jetzt: 2000 }))!).decision).toBe('block');
    const heim2 = mkdtempSync(join(tmpdir(), 'cachly-lern-heim-'));
    merkeSitzungsstart(heim2, 'ohne-1', '/egal', 1000, 'a:1');
    merkeLernaufruf(INSTANZ, heim2, 1500);
    expect(lernRueckfrageOhneProtokoll(eingabe(heim2, '/egal', { standJetzt: 'a:2', jetzt: 2000 }))).toBeNull();
  });

  it('stop_hook_active, ohne Startmarke, ausserhalb von Git, CACHLY_AUTO_LERNEN=aus: keine Frage', () => {
    const heim = mkdtempSync(join(tmpdir(), 'cachly-lern-heim-'));
    expect(lernRueckfrageOhneProtokoll(eingabe(heim, '/egal', { standJetzt: 'a:2' }))).toBeNull();
    merkeSitzungsstart(heim, 'ohne-1', '/egal', 1000, 'a:1');
    expect(lernRueckfrageOhneProtokoll(eingabe(heim, '/egal', { standJetzt: 'a:2', stopHookAktiv: true }))).toBeNull();
    expect(lernRueckfrageOhneProtokoll(eingabe(heim, '/egal', { standJetzt: null }))).toBeNull();
    expect(lernRueckfrageOhneProtokoll(eingabe(heim, '/egal', { standJetzt: 'a:2', env: { CACHLY_AUTO_LERNEN: 'aus' } }))).toBeNull();
    const heim2 = mkdtempSync(join(tmpdir(), 'cachly-lern-heim-'));
    merkeSitzungsstart(heim2, 'ohne-1', '/egal', 1000, null);
    expect(lernRueckfrageOhneProtokoll(eingabe(heim2, '/egal', { standJetzt: 'a:2' }))).toBeNull();
  });

  it('hoechstens alle 20 Minuten und nur mit neuer Aenderung', () => {
    const heim = mkdtempSync(join(tmpdir(), 'cachly-lern-heim-'));
    merkeSitzungsstart(heim, 'ohne-1', '/egal', 0, 'a:1');
    const t0 = 1_000_000;
    expect(lernRueckfrageOhneProtokoll(eingabe(heim, '/egal', { standJetzt: 'a:2', jetzt: t0 }))).not.toBeNull();
    expect(lernRueckfrageOhneProtokoll(eingabe(heim, '/egal', { standJetzt: 'a:3', jetzt: t0 + 60_000 }))).toBeNull();
    expect(lernRueckfrageOhneProtokoll(eingabe(heim, '/egal', { standJetzt: 'a:2', jetzt: t0 + 21 * 60_000 }))).toBeNull();
    expect(lernRueckfrageOhneProtokoll(eingabe(heim, '/egal', { standJetzt: 'a:3', jetzt: t0 + 21 * 60_000 }))).not.toBeNull();
  });

  it('zweiter SessionStart derselben Sitzung behaelt den Anfang', () => {
    const heim = mkdtempSync(join(tmpdir(), 'cachly-lern-heim-'));
    merkeSitzungsstart(heim, 'ohne-1', '/egal', 1000, 'a:1');
    merkeSitzungsstart(heim, 'ohne-1', '/egal', 5000, 'a:2');
    expect(JSON.parse(lernRueckfrageOhneProtokoll(eingabe(heim, '/egal', { standJetzt: 'a:2', jetzt: 6000 }))!).decision).toBe('block');
  });

  it('gitStand: null ausserhalb von Git, sonst HEAD:Pruefsumme', () => {
    expect(gitStand(mkdtempSync(join(tmpdir(), 'cachly-lern-ohne-git-')))).toBeNull();
    expect(gitStand(gitProjekt())).toMatch(/^[0-9a-f]{40}:[0-9a-f]{16}$/);
  });

  it('gitStand aendert sich auch, wenn eine schon neue Datei noch einmal geaendert wird', () => {
    const p = gitProjekt();
    writeFileSync(join(p, 'x.js'), 'a');
    const vorher = gitStand(p);
    writeFileSync(join(p, 'x.js'), 'ab');
    expect(gitStand(p)).not.toBe(vorher);
  });

  it('Hook: SessionStart setzt die Startmarke, Stop ohne Protokoll fragt nach einer Aenderung', async () => {
    const heim = mkdtempSync(join(tmpdir(), 'cachly-lern-heim-'));
    const projekt = gitProjekt();
    const umfeld = hookUmfeld({ HOME: heim, USERPROFILE: heim, CLAUDE_PROJECT_DIR: projekt, CACHLY_JWT: 'cky_test_x', CACHLY_BRAIN_INSTANCE_ID: INSTANZ, CACHLY_NO_TELEMETRY: '1' });
    const fetchFn = (async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '' })) as unknown as typeof fetch;
    const aufruf = (ereignis: string) => hookAntwort({
      args: [ereignis],
      raw: JSON.stringify({ hook_event_name: ereignis, session_id: 'ohne-hook', transcript_path: join(heim, 'gibt-es-nicht.jsonl'), stop_hook_active: false, last_assistant_message: 'ok', source: 'startup' }),
      umfeld, apiUrl: 'http://127.0.0.1:9', fetchFn,
      einblenden: async () => '',
    });
    await aufruf('SessionStart');
    expect(existsSync(join(heim, '.cachly', 'auto-lernen', 'start-ohne-hook.json'))).toBe(true);
    expect(await aufruf('Stop')).toBe('');
    writeFileSync(join(projekt, 'config.json'), '{"port":9000}');
    const r = await aufruf('Stop');
    expect(JSON.parse(r).decision).toBe('block');
  });
});
