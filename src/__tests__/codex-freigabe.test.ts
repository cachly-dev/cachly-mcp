/**
 * doctor fragt Codex, ob es cachly hier wirklich ausfuehrt (codex-freigabe.ts).
 *
 * Die Antwortformen stammen woertlich aus der Probe vom 05.12.2026 mit Codex
 * 0.163 und eigenem CODEX_HOME (`codex mcp list --json`, app-server `hooks/list`).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import {
  checkCodexFreigabe,
  codexBefragen,
  codexEinrichtung,
  findeCodex,
  frageCodex,
  type CodexAuskunft,
  type CodexFragen,
} from '../codex-freigabe.js';

const HOOK_CMD = (e: string) => `node "C:/p/.codex/hooks/cachly-ambient-codex.mjs" ${e}`;

/** hooks/list-Ergebnis wie von Codex 0.163, gekuerzt auf die gelesenen Felder. */
const hooksAntwort = (stand: Array<[string, string]>) => ({
  data: [{
    cwd: 'C:\\p',
    hooks: stand.map(([eventName, trustStatus]) => ({
      key: `C:\\p\\.codex\\hooks.json:${eventName}:0:0`,
      eventName,
      handlerType: 'command',
      command: HOOK_CMD(eventName.charAt(0).toUpperCase() + eventName.slice(1)),
      source: 'project',
      enabled: true,
      trustStatus,
    })),
    warnings: [],
    errors: [],
  }],
});

const MCP_AN = [{ name: 'cachly', enabled: true, disabled_reason: null, transport: { type: 'stdio', command: 'npx' } }];

const beides = { mcp: true, hooks: true };
const auskunft = (t: Partial<CodexAuskunft>): CodexAuskunft => ({ eingerichtet: beides, mcpAn: true, hooks: [], ...t });

/** Die vier Hooks, die init seit 0.14.18 schreibt (CODEX_HOOK_EVENTS). */
const ALLE_VIER = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'Stop'];

describe('checkCodexFreigabe', () => {
  it('Update von 0.14.17: die zwei alten Hooks frei, die zwei neuen noch nicht -> 2 von 4, die neuen genannt', () => {
    const c = checkCodexFreigabe(auskunft({
      hooks: [
        { ereignis: 'SessionStart', freigabe: 'trusted' }, { ereignis: 'UserPromptSubmit', freigabe: 'trusted' },
        { ereignis: 'PreToolUse', freigabe: 'untrusted' }, { ereignis: 'Stop', freigabe: 'untrusted' },
      ],
    }))!;
    expect(c.status).toBe('warn');
    expect(c.detail).toBe('MCP server on; Codex runs 2 of 4 cachly hooks — not approved: PreToolUse (untrusted), Stop (untrusted)');
  });

  it('ohne Codex-Einrichtung keine Zeile', () => {
    expect(checkCodexFreigabe({ eingerichtet: { mcp: false, hooks: false }, mcpAn: null, hooks: null })).toBeNull();
  });

  it('FINDE: Ordner nicht freigegeben -> Warnung statt gruen (Probe 05.12.: [] und keine Hooks)', () => {
    const c = checkCodexFreigabe(auskunft({ mcpAn: false, hooks: [] }))!;
    expect(c.status).toBe('warn');
    expect(c.detail).toMatch(/does not trust this folder/);
    expect(c.hint).toMatch(/codex exec` never asks/);
  });

  it('nur MCP eingerichtet, Ordner nicht freigegeben', () => {
    const c = checkCodexFreigabe({ eingerichtet: { mcp: true, hooks: false }, mcpAn: false, hooks: [] })!;
    expect(c.detail).toMatch(/does not trust this folder/);
  });

  it('FINDE: Ordner frei, Hooks nicht freigegeben -> 0 von 4', () => {
    const c = checkCodexFreigabe(auskunft({ hooks: ALLE_VIER.map((ereignis) => ({ ereignis, freigabe: 'untrusted' })) }))!;
    expect(c.status).toBe('warn');
    expect(c.detail).toBe('MCP server on; Codex runs 0 of 4 cachly hooks — not approved: SessionStart (untrusted), UserPromptSubmit (untrusted), PreToolUse (untrusted), Stop (untrusted)');
    expect(c.hint).toMatch(/\/hooks/);
  });

  it('geaenderter Hook zaehlt nicht als freigegeben, verwalteter schon', () => {
    const c = checkCodexFreigabe(auskunft({
      hooks: [{ ereignis: 'SessionStart', freigabe: 'modified' }, { ereignis: 'UserPromptSubmit', freigabe: 'managed' }],
    }))!;
    expect(c.detail).toMatch(/runs 1 of 2 .* SessionStart \(modified\)$/);
  });

  it('alles freigegeben -> ok', () => {
    const c = checkCodexFreigabe(auskunft({
      hooks: [{ ereignis: 'SessionStart', freigabe: 'trusted' }, { ereignis: 'UserPromptSubmit', freigabe: 'trusted' }],
    }))!;
    expect(c).toEqual({ name: 'Codex', status: 'ok', detail: 'trusted in this folder: MCP server on, 2/2 hooks approved' });
  });

  it('Ordner frei, aber cachly fehlt in codex mcp list', () => {
    const c = checkCodexFreigabe(auskunft({ mcpAn: false, hooks: [{ ereignis: 'SessionStart', freigabe: 'trusted' }] }))!;
    expect(c.detail).toMatch(/does not load the cachly MCP server/);
  });

  it('GEGENPROBE: Codex nicht befragbar -> Warnung mit Grund, nie gruen', () => {
    const c = checkCodexFreigabe(auskunft({ mcpAn: null, hooks: null, mcpFehler: 'codex CLI not found', hooksFehler: 'codex CLI not found' }))!;
    expect(c.status).toBe('warn');
    expect(c.detail).toMatch(/could not ask Codex .*codex CLI not found/);
  });

  it('aeltere Codex-Version ohne hooks/list -> Warnung, MCP-Stand bleibt sichtbar', () => {
    const c = checkCodexFreigabe(auskunft({ hooks: null, hooksFehler: 'this Codex version cannot list hooks (unknown method)' }))!;
    expect(c.status).toBe('warn');
    expect(c.detail).toMatch(/^MCP server on; could not read hook approval/);
  });
});

describe('frageCodex', () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'codex-freigabe-')); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });

  const richteEin = () => {
    mkdirSync(join(dir, '.codex'), { recursive: true });
    writeFileSync(join(dir, '.codex', 'config.toml'), '[mcp_servers.cachly]\ncommand = "npx"\n');
    writeFileSync(join(dir, '.codex', 'hooks.json'), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: HOOK_CMD('SessionStart') }] }] } }));
  };

  it('fragt Codex nicht, wenn das Projekt kein Codex nutzt', async () => {
    const nie: CodexFragen = { mcpListe: () => { throw new Error('gefragt'); }, hooksListe: () => { throw new Error('gefragt'); } };
    const a = await frageCodex(dir, nie);
    expect(a).toEqual({ eingerichtet: { mcp: false, hooks: false }, mcpAn: null, hooks: null });
  });

  it('erkennt fremde Codex-Dateien ohne cachly nicht als Einrichtung', () => {
    mkdirSync(join(dir, '.codex'));
    writeFileSync(join(dir, '.codex', 'config.toml'), '[mcp_servers.other]\ncommand = "x"\n');
    writeFileSync(join(dir, '.codex', 'hooks.json'), '{"hooks":{}}');
    expect(codexEinrichtung(dir)).toEqual({ mcp: false, hooks: false });
  });

  it('liest die echten Antwortformen und filtert fremde Hooks heraus', async () => {
    richteEin();
    const antwort = hooksAntwort([['sessionStart', 'trusted'], ['userPromptSubmit', 'untrusted']]);
    antwort.data[0].hooks.push({ ...antwort.data[0].hooks[0], command: 'node fremd.mjs', trustStatus: 'untrusted' });
    const a = await frageCodex(dir, { mcpListe: async () => MCP_AN, hooksListe: async () => antwort });
    expect(a.mcpAn).toBe(true);
    expect(a.hooks).toEqual([{ ereignis: 'SessionStart', freigabe: 'trusted' }, { ereignis: 'UserPromptSubmit', freigabe: 'untrusted' }]);
  });

  it('unbekannte Antwortform wird zum Grund, nicht zum Absturz', async () => {
    richteEin();
    const a = await frageCodex(dir, { mcpListe: async () => ({ servers: [] }), hooksListe: async () => { throw new Error('codex CLI not found'); } });
    expect(a).toMatchObject({ mcpAn: null, mcpFehler: 'unexpected answer from codex mcp list', hooks: null, hooksFehler: 'codex CLI not found' });
  });
});

describe('findeCodex: ohne Shell, wie die Windows-Suche', () => {
  const da = (...pfade: string[]) => (p: string) => pfade.some((x) => p.toLowerCase() === x.toLowerCase());
  const JS = (o: string) => join(o, 'node_modules', '@openai', 'codex', 'bin', 'codex.js');

  it('ausserhalb von Windows: codex aus dem PATH', () => {
    expect(findeCodex('/usr/bin', false, () => false)).toEqual({ befehl: 'codex', vorArgs: [] });
  });

  it('npm-Installation: node startet codex.js direkt', () => {
    const o = join(tmpdir(), 'npm');
    expect(findeCodex(`C:\\leer;${o}`, true, da(join(o, 'codex.cmd'), JS(o)))).toEqual({ befehl: process.execPath, vorArgs: [JS(o)] });
  });

  it('codex.exe im selben Ordner hat Vorrang, ein frueherer Ordner gewinnt', () => {
    const a = join(tmpdir(), 'a');
    const b = join(tmpdir(), 'b');
    expect(findeCodex(`"${a}";${b}`, true, da(join(a, 'codex.exe'), join(a, 'codex.cmd'), JS(a), join(b, 'codex.exe'))))
      .toEqual({ befehl: join(a, 'codex.exe'), vorArgs: [] });
  });

  it('GEGENPROBE: codex.cmd ohne npm-Paket daneben wird nicht per Shell gestartet', () => {
    const o = join(tmpdir(), 'fremd');
    expect(findeCodex(o, true, da(join(o, 'codex.cmd')))).toBeNull();
  });
});

describe('codexBefragen gegen ein nachgebautes codex im PATH', () => {
  let bin: string;
  let proj: string;
  let altPath: string | undefined;

  beforeEach(() => {
    bin = mkdtempSync(join(tmpdir(), 'codex-bin-'));
    proj = mkdtempSync(join(tmpdir(), 'codex-proj-'));
    // Antwortet wie Codex 0.163: mcp list als JSON (Warnung auf stderr), app-server zeilenweise JSON-RPC.
    // CommonJS, weil es unter Windows als codex.js im nachgebauten npm-Paket liegt.
    const nachbau = [
      "const { writeFileSync } = require('node:fs');",
      "const a = process.argv.slice(2);",
      "if (a[0] === 'mcp') { process.stderr.write('WARNING: proceeding\\n'); console.log(JSON.stringify(" + JSON.stringify(MCP_AN) + ")); process.exit(0); }",
      "if (a[0] === 'app-server') {",
      "  writeFileSync(" + JSON.stringify(join(bin, 'pid.txt')) + ", String(process.pid));",
      "  let p = '';",
      "  process.stdin.on('data', (d) => { p += d; let i; while ((i = p.indexOf('\\n')) >= 0) { const m = JSON.parse(p.slice(0, i)); p = p.slice(i + 1);",
      "    if (m.id === 1) console.log(JSON.stringify({ id: 1, result: { userAgent: 'fake' } }));",
      "    if (m.id === 2) console.log(JSON.stringify({ id: 2, result: " + JSON.stringify(hooksAntwort([['sessionStart', 'untrusted']])) + " }));",
      "  } });",
      "  setInterval(() => {}, 1000);", // bleibt offen wie der echte app-server
      "} else { process.exit(2); }",
    ].join('\n');
    if (process.platform === 'win32') {
      // Wie `npm i -g @openai/codex`: codex.cmd startet node_modules\@openai\codex\bin\codex.js.
      const paket = join(bin, 'node_modules', '@openai', 'codex', 'bin');
      mkdirSync(paket, { recursive: true });
      writeFileSync(join(paket, 'codex.js'), nachbau);
      writeFileSync(join(bin, 'codex.cmd'), '@echo nur Huelle, doctor startet codex.js direkt\r\n');
    } else {
      writeFileSync(join(bin, 'fake-codex.cjs'), nachbau);
      writeFileSync(join(bin, 'codex'), '#!/bin/sh\nexec node "$(dirname "$0")/fake-codex.cjs" "$@"\n');
      chmodSync(join(bin, 'codex'), 0o755);
    }
    altPath = process.env.PATH;
    process.env.PATH = bin + delimiter + (altPath ?? '');
  });

  afterEach(() => {
    process.env.PATH = altPath;
    for (const d of [bin, proj]) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  it('mcp list: JSON nach der stderr-Warnung', async () => {
    expect(await codexBefragen.mcpListe(proj)).toEqual(MCP_AN);
  }, 30_000);

  it('app-server: initialize, dann hooks/list, dann beendet', async () => {
    const r = await codexBefragen.hooksListe(proj);
    expect((r as ReturnType<typeof hooksAntwort>).data[0].hooks[0].trustStatus).toBe('untrusted');
    // Der app-server bleibt von selbst offen: doctor muss den ganzen Baum beenden,
    // sonst bleibt unter Windows hinter cmd.exe eine Waise (05.12.2026).
    const pid = Number(readFileSync(join(bin, 'pid.txt'), 'utf-8'));
    const lebt = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
    for (let i = 0; i < 20 && lebt(); i++) await new Promise((r) => setTimeout(r, 100));
    expect(lebt()).toBe(false);
  }, 30_000);
});
