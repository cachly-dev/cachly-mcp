/**
 * Das Hook-Buendel: eine Datei, kein npx — fuer das Plugin und die Projekt-Hooks.
 *
 * ── Warum (11.10.2026) ──────────────────────────────────────────────────────
 *
 * Bis heute rief jeder Hook `npx @cachly-dev/mcp-server@latest ambient-recall`.
 * Gemessen: 7,7 s je Prompt warm, 17,1 s kalt, bei einer Grenze von 10 s. Jetzt
 * liegt unter sdk/mcp/hooks/ ein Buendel (esbuild aus src/ambient-hook-start.ts)
 * und die hooks.json des Plugins. Dieser Waechter prueft:
 *
 *   1. Die eingecheckten Dateien sind byte-gleich mit dem, was die Quelle heute
 *      erzeugt. Abhilfe bei Rot: cd sdk/mcp && npm run plugin-hooks:write
 *   2. hooks.json zeigt auf das Buendel, das Buendel landet im Spiegel und im
 *      npm-Paket.
 *   3. Das echte Buendel laeuft: ohne Schluessel still und schnell, mit
 *      Schluessel gegen einen Testserver mit Einblendung, Stop lernt ueber
 *      REST, und das Plugin tritt zurueck, wenn das Projekt die Hooks hat.
 *   4. installAmbientHooks kopiert das Buendel, und der Projekt-Hook laeuft
 *      damit ohne npx.
 */

import { describe, it, expect, beforeEach, afterEach, beforeAll, afterAll } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { erzeugeDateien, jetbrainsDateien, verdichteListen, vscodeDateien } from '../../scripts/plugin-hooks-schreiben.mjs';
import {
  HOOK_BUENDEL,
  HOOK_VORLAGE,
  PLUGIN_HOOK_DIR,
  PLUGIN_HOOK_EVENTS,
  SETTINGS_VORLAGE,
  VORLAGE_EREIGNIS,
  VORLAGE_INSTANZ,
  installAmbientHooks,
} from '../ambient-hooks.js';
import { bestandPfad } from '../einblendung.js';
import { stopLernanfrage, stopObservation } from '../ambient-cli.js';
import { ckgSlug, extractProblemConcept } from '../ckg.js';
import { grenzeNachLeerlauf } from './helfer/startgrenze.js';

const SDK = resolve(__dirname, '..', '..');
const REPO = resolve(SDK, '..', '..');
const BUENDEL = join(SDK, PLUGIN_HOOK_DIR, HOOK_BUENDEL);

describe('Hook-Buendel — Erzeugnis und Quelle', () => {
  it('jede erzeugte Datei liegt eingecheckt und ist byte-gleich mit der Quelle', async () => {
    const soll = await erzeugeDateien();
    for (const [pfad, inhalt] of Object.entries(soll)) {
      const ziel = join(SDK, pfad);
      expect(existsSync(ziel), `${pfad} fehlt — cd sdk/mcp && npm run plugin-hooks:write`).toBe(true);
      // Nicht nur die Laenge: eine geaenderte Zahl bei gleicher Laenge waere sonst unsichtbar.
      expect(readFileSync(ziel, 'utf8') === inhalt, `${pfad} veraltet — cd sdk/mcp && npm run plugin-hooks:write`).toBe(true);
    }
    const vorhanden = readdirSync(join(SDK, PLUGIN_HOOK_DIR)).map((n) => `${PLUGIN_HOOK_DIR}/${n}`).sort();
    expect(vorhanden).toEqual(Object.keys(soll).sort());
  });

  // 27.12.2026: Ab 256 KiB je Datei bricht der Spiegel nach cachly-dev/skills ab
  // (.github/workflows/mirror-skills.yml), und zwar erst nach dem Merge. Hier faellt es vorher auf.
  it('jede Datei in hooks/ bleibt unter 256 KiB', () => {
    for (const name of readdirSync(join(SDK, PLUGIN_HOOK_DIR))) {
      expect(statSync(join(SDK, PLUGIN_HOOK_DIR, name)).size, name).toBeLessThan(256 * 1024);
    }
  });

  // 04.11.2026: Das JetBrains-Plugin schrieb bis 0.9.7 eine eigene Abschrift der Skripte und blieb
  // bei v3 stehen (npx je Prompt, 7,7 s warm gegen 10 s Grenze). Jetzt tragen JetBrains und VS Code
  // Buendel und Vorlagen; ihre eigenen Tests vergleichen ihre Abschriften damit. Der oeffentliche
  // Spiegel cachly-mcp hat die beiden Ordner nicht.
  describe.each([
    ['JetBrains', 'intellij', ['src', 'main', 'resources', 'hooks'], jetbrainsDateien],
    ['VS Code', 'vscode', ['hooks'], vscodeDateien],
  ] as const)('%s traegt dasselbe Buendel und die Vorlagen', (_name, sdkOrdner, teil, dateien) => {
    const da = existsSync(resolve(SDK, '..', sdkOrdner));
    const ordner = join(SDK, '..', sdkOrdner, ...teil);

    it.skipIf(!da)('byte-gleich mit dem Erzeuger', () => {
      for (const [pfad, inhalt] of Object.entries(dateien(readFileSync(BUENDEL, 'utf8')))) {
        const ziel = join(SDK, pfad);
        expect(existsSync(ziel) && readFileSync(ziel, 'utf8') === inhalt, `${pfad} veraltet — cd sdk/mcp && npm run plugin-hooks:write`).toBe(true);
      }
    });

    it.skipIf(!da)('die Vorlagen ergeben genau, was installAmbientHooks schreibt', async () => {
      const vorlage = readFileSync(join(ordner, HOOK_VORLAGE), 'utf8');
      const instanz = "a1b2c3d4-0000-4000-8000-00000000'\\x";
      const js = (s: string) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
      const projekt = mkdtempSync(join(tmpdir(), 'cachly-vorlage-'));
      try {
        const r = await installAmbientHooks(projekt, instanz);
        for (const [ereignis, datei] of [
          ['SessionStart', r.sessionStartPath], ['UserPromptSubmit', r.promptSubmitPath],
          ['PreToolUse', r.preToolUsePath!], ['Stop', r.stopPath!],
        ] as const) {
          const ausgefuellt = vorlage.split(VORLAGE_EREIGNIS).join(js(ereignis)).split(VORLAGE_INSTANZ).join(js(instanz));
          expect(ausgefuellt, ereignis).toBe(readFileSync(datei, 'utf8'));
        }
        const settings = JSON.parse(readFileSync(join(projekt, '.claude', 'settings.json'), 'utf8'));
        // `init` verdrahtet zusaetzlich PreCompact, mit dem Skript des Sitzungsstarts. Die Vorlage der IDEs bleibt.
        const { PreCompact, ...rest } = settings.hooks;
        expect(rest).toEqual(JSON.parse(readFileSync(join(ordner, SETTINGS_VORLAGE), 'utf8')));
        expect(PreCompact).toEqual([{ hooks: [{ ...rest.SessionStart[0].hooks[0], timeout: 5 }] }]);
      } finally {
        rmSync(projekt, { recursive: true, force: true });
      }
    });
  });

  it('lange Wortlisten werden zu einer Zeichenkette, mit genau denselben Eintraegen', () => {
    const werte = (js: string, name: string): unknown => new Function(`${js.replace(/export /g, '')}; return ${name};`)();
    const viele = (f: (i: number) => string) => Array.from({ length: 60 }, (_, i) => f(i)).join(', ');
    for (const quelle of [
      `const L = [${viele((i) => `'wort-${i}'`)}];`,
      `const L = [${viele((i) => `'w${i}|deploy|art-${i % 3}'`)}];`, // wiederkehrende Schwaenze
      `const L = [${viele((i) => `['ä${i}', 'b${i}']`)}];`,
      `const L = [${viele((i) => `['k${i}', ['x', 'y${i}']]`)}];`,
      // Wiederkehrende Woerter werden zu Nummern, auch neben kurzen, die ausgeschrieben bleiben, und neben Schwaenzen.
      `const L = [${viele((i) => `['datenbank-${i % 7}', ['js', 'verbindung-${i % 11}', 'a${i}', 'datenbank-${(i + 3) % 7}']]`)}];`,
      `const L = [${viele((i) => `'wort-${i}|verbindung-${i % 5}|verbindung-${i % 3}'`)}];`,
      `const L = [${viele((i) => `['#${i % 4}', 'verbindung-${i % 3}']`)}];`, // das Zeichen der Verweise kommt selbst vor
    ]) {
      const kurz = verdichteListen(quelle);
      expect(kurz.length, quelle.slice(0, 40)).toBeLessThan(quelle.length);
      expect(werte(kurz, 'L')).toEqual(werte(quelle, 'L'));
    }
    for (const bleibt of ["const L = ['a', 'b'];", `const L = [${viele((i) => String(i))}];`]) expect(verdichteListen(bleibt)).toBe(bleibt);
    // Nur Aufrufe auf oberster Ebene bekommen die Notiz, die esbuild ungenutzte Konstanten streichen laesst.
    expect(verdichteListen("const A = ['x'].join('');\nfunction f() { return g(); }")).toBe("const A = /* @__PURE__ */ ['x'].join('');\nfunction f() { return g(); }");
  });

  it('das Buendel braucht kein node_modules — nur Node-Bordmittel', () => {
    const inhalt = readFileSync(BUENDEL, 'utf8');
    const importe = [...inhalt.matchAll(/(?:^|[;\s])import\s*(?:[^"';]*?from\s*)?["']([^"']+)["']/g)].map((m) => m[1]);
    expect(importe.length).toBeGreaterThan(0);
    for (const i of importe) expect(i, i).toMatch(/^node:/);
    expect(inhalt).not.toMatch(/\brequire\(/);
  });

  it('das Buendel ist kleiner als 1 MB', () => {
    expect(statSync(BUENDEL).size).toBeLessThan(1024 * 1024);
  });

  it('keine Spiegel-Datei ist groesser als die Grenze des Laufs "Mirror skills" (256 KiB)', () => {
    // Der Lauf .github/workflows/mirror-skills.yml bricht ab, sobald EINE Datei des
    // oeffentlichen Pakets 256 KiB erreicht. Er laeuft aber erst NACH dem Merge auf
    // main und ist keine Pflichtpruefung: vom 20.12.2026 an war er rot (Hook-Buendel
    // 267.781 Byte), und das oeffentliche Repo cachly-dev/skills bekam keine Updates,
    // ohne dass ein PR rot wurde. Dieser Test holt die Pruefung in den PR.
    // Die Grenze wird aus dem Lauf gelesen, damit es nur EINE Zahl gibt.
    const lauf = readFileSync(join(SDK, '..', '..', '.github', 'workflows', 'mirror-skills.yml'), 'utf8');
    const treffer = /-size \+(\d+)c/.exec(lauf);
    expect(treffer, 'mirror-skills.yml: die Grenze "-size +<n>c" fehlt').not.toBeNull();
    const hoechstens = Number(treffer![1]); // `find -size +Nc` meldet Dateien mit MEHR als N Byte
    const alle = (ordner: string): string[] =>
      readdirSync(ordner, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? alle(join(ordner, e.name)) : [join(ordner, e.name)],
      );
    const zuGross: string[] = [];
    // Dieselben Ordner, die der Lauf in den Spiegel kopiert (siehe "Build bundle").
    for (const ordner of [PLUGIN_HOOK_DIR, 'skills', 'directory', '.claude-plugin']) {
      for (const datei of alle(join(SDK, ordner))) {
        const groesse = statSync(datei).size;
        if (groesse > hoechstens) zuGross.push(`${datei.slice(SDK.length + 1)}: ${groesse} Byte`);
      }
    }
    expect(
      zuGross,
      `Groesser als ${hoechstens} Byte — der Lauf "Mirror skills" wuerde nach dem Merge rot. `
      + 'Das Hook-Buendel verkleinern (scripts/plugin-hooks-schreiben.mjs) oder die Grenze in '
      + 'mirror-skills.yml mit Begruendung anheben.',
    ).toEqual([]);
  });

  it('das Buendel kommt ins npm-Paket — sonst findet installAmbientHooks es nicht', () => {
    const paket = JSON.parse(readFileSync(join(SDK, 'package.json'), 'utf8')) as { files: string[] };
    expect(paket.files).toContain(`${PLUGIN_HOOK_DIR}/${HOOK_BUENDEL}`);
  });

  it('Sofort-Test, Browser-Anmeldung und Auto-Provision legen die Instanz neben den Schluessel', () => {
    // Alle drei laufen durch persistInstanceIdToConfig (zugang.ts-Ablage, Geraetefluss, autoProvision).
    const quelle = readFileSync(join(SDK, 'src', 'index.ts'), 'utf8');
    const anfang = quelle.indexOf('async function persistInstanceIdToConfig(');
    expect(anfang).toBeGreaterThan(0);
    expect(quelle.slice(anfang, anfang + 400)).toContain('saveInstanceId(instanceId, { apiKey: JWT })');
  });

  it('der Spiegel nach cachly-mcp nimmt hooks/ mit', () => {
    const spiegel = readFileSync(join(REPO, '.github', 'workflows', 'mirror-mcp.yml'), 'utf8');
    expect(spiegel).toMatch(/rsync[\s\S]*sdk\/mcp\/ "\$\{RUNNER_TEMP\}\/mirror"\//);
    expect(spiegel).not.toMatch(/--exclude='?hooks/);
  });
});

describe('Plugin — hooks.json', () => {
  const hooksJson = JSON.parse(readFileSync(join(SDK, PLUGIN_HOOK_DIR, 'hooks.json'), 'utf8')) as {
    hooks: Record<string, Array<{ hooks: Array<{ type: string; command: string; timeout?: number }> }>>;
  };

  it('liefert genau PLUGIN_HOOK_EVENTS: SessionStart, UserPromptSubmit, Stop, PreCompact und die Bash-Wache', () => {
    expect(Object.keys(hooksJson.hooks).sort()).toEqual([...PLUGIN_HOOK_EVENTS].sort());
    expect([...PLUGIN_HOOK_EVENTS].sort()).toEqual(['PostToolUse', 'PostToolUseFailure', 'PreCompact', 'SessionStart', 'Stop', 'UserPromptSubmit']);
  });

  it('die Bash-Wache laeuft nur nach Bash, PreCompact hoechstens 5 s', () => {
    const matcher = (e: string) => (hooksJson.hooks[e] as Array<{ matcher?: string }>).map((g) => g.matcher);
    expect(matcher('PostToolUse')).toEqual(['Bash']);
    expect(matcher('PostToolUseFailure')).toEqual(['Bash']);
    expect(matcher('PreCompact')).toEqual([undefined]);
    expect(hooksJson.hooks.PreCompact[0].hooks[0].timeout).toBeLessThanOrEqual(5);
  });

  it('jeder Befehl ruft das Buendel direkt mit node, dem Ereignis und --plugin — kein npx', () => {
    for (const [ereignis, gruppen] of Object.entries(hooksJson.hooks)) {
      for (const h of gruppen.flatMap((g) => g.hooks)) {
        const m = /^node "\$\{CLAUDE_PLUGIN_ROOT\}\/([^"]+)" (\w+) --plugin$/.exec(h.command);
        expect(m, h.command).not.toBeNull();
        expect(existsSync(join(SDK, m![1])), m![1]).toBe(true);
        expect(m![2]).toBe(ereignis);
        expect(h.command).not.toContain('npx');
      }
    }
  });

  it('jeder Hook hat ein Zeitlimit; vor dem Prompt hoechstens 10 s', () => {
    for (const [ereignis, gruppen] of Object.entries(hooksJson.hooks)) {
      for (const h of gruppen.flatMap((g) => g.hooks)) {
        expect(h.timeout, ereignis).toBeGreaterThan(0);
        if (ereignis === 'UserPromptSubmit') expect(h.timeout).toBeLessThanOrEqual(10);
      }
    }
  });

  it('kein ${user_config...} im Befehl — sonst laeuft der Hook bei leerer Option still nie (siehe .claude-plugin/README.md)', () => {
    expect(JSON.stringify(hooksJson)).not.toContain('user_config');
  });

  it('plugin.json nennt hooks nicht noch einmal — hooks/hooks.json laedt Claude Code von selbst', () => {
    const manifest = JSON.parse(readFileSync(join(SDK, '.claude-plugin', 'plugin.json'), 'utf8'));
    expect(manifest.hooks).toBeUndefined();
  });
});

// ── Laufzeit: das echte Buendel gegen einen Testserver ───────────────────────

interface Anfrage { methode: string; pfad: string; body: string; auth: string }

let server: Server;
let apiUrl: string;
let anfragen: Anfrage[] = [];

const LEKTION = {
  topic: 'betrieb:fail2ban-bannt-deploy-kanal',
  what_worked: 'fail2ban auf node-1 bannte 10.8.0.6 und der Deploy meldete connection refused. '
    + 'Abhilfe: ignoreip 10.8.0.0/24 in jail.local eintragen und fail2ban neu starten.',
  outcome: 'success',
  severity: 'critical',
  recall_count: 3,
};
const FRAGE = 'Warum meldet der Deploy auf node-1 connection refused, obwohl fail2ban laeuft?';
const STOP_NACHRICHT = 'Fixed the deploy failure on node-1: fail2ban had banned the runner address, '
  + 'added ignoreip 10.8.0.0/24 and restarted fail2ban, the deploy is green again.';

describe('Stop-Lektion: dieselbe fixes-Kante wie auto_learn_session', () => {
  // v4 lernte ueber auto_learn_session (handlers/brain.ts) und legte dort die
  // fixes-Kante an. Das Buendel lernt ueber POST /learn; die Go-API legt die
  // Kante jetzt nach derselben Regel an (api/internal/handler/lesson_write.go,
  // schreibeKausalKante). Gegenstueck mit DEMSELBEN Literal:
  // api/internal/handler/lesson_kausal_test.go.
  it('Thema, Problem und Kante stimmen mit der MCP-Regel ueberein', () => {
    const obs = stopObservation({ hook_event_name: 'Stop', last_assistant_message: STOP_NACHRICHT })!;
    const req = stopLernanfrage(obs);
    // auto_learn_session: Knoten aus dem Thema, Problem aus obs.details.
    const kante = `cachly:ckg:edge:${ckgSlug(req.topic)}:fixes:${ckgSlug(`problem:${extractProblemConcept(obs.details)}`)}`;
    expect(kante).toBe('cachly:ckg:edge:auto:fixed-the-deploy-failure:fixes:problem:fixed-deploy');
    // Die Go-Regel greift ueber den Tag und liest das Problem aus context.
    expect(req.tags).toContain('auto-learned');
    expect(req.context).toBe(obs.details);
  });
});

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      anfragen.push({ methode: req.method ?? '', pfad: req.url ?? '', body, auth: String(req.headers.authorization ?? '') });
      if (req.url?.endsWith('/export')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ lessons: [JSON.stringify(LEKTION)] }));
        return;
      }
      if (req.url?.endsWith('/knowledge/search')) {
        // Ein Brain ohne Firmenwissen. Ohne diese Antwort startete jeder Prompt einen Nebenlauf, der
        // den Vorrat holt (wissenssuche.ts), und dessen Anfragen fielen in den naechsten Test.
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"hits":[],"pool":0}');
        return;
      }
      if (req.url?.endsWith('/learn') || req.url?.endsWith('/ambient-events') || req.url?.endsWith('/context')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"ok":true}');
        return;
      }
      res.writeHead(503); // Leser aus: lokale Reihenfolge
      res.end('{}');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  apiUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});

let tmp: string;
let heim: string;
let projekt: string;
let instanz: string;

beforeEach(() => {
  anfragen = [];
  tmp = mkdtempSync(join(tmpdir(), 'cachly-hook-buendel-'));
  heim = join(tmp, 'heim');
  projekt = join(tmp, 'projekt');
  mkdirSync(heim, { recursive: true });
  mkdirSync(projekt, { recursive: true });
  // Eigene Instanz je Test: der Bestand liegt je Instanz im Temp-Ordner.
  instanz = `inst-test-${Math.random().toString(36).slice(2, 10)}`;
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
  rmSync(bestandPfad(instanz), { force: true });
});

function umfeld(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  // Nur was das Betriebssystem zum Starten braucht — NICHT die echte Umgebung
  // mit einem echten CACHLY_JWT.
  for (const k of ['PATH', 'PATHEXT', 'SystemRoot', 'ComSpec', 'WINDIR', 'TEMP', 'TMP']) {
    const v = process.env[k];
    if (v) env[k] = v;
  }
  // CACHLY_LERNEN=0: ohne Kontrollgruppe und Erkundung (vitest.config.ts), sonst fiele die Ausgabe je Lauf anders aus.
  return { ...env, HOME: heim, USERPROFILE: heim, CLAUDE_PROJECT_DIR: projekt, CACHLY_API_URL: apiUrl, CACHLY_LERNEN: '0', CACHLY_POSTFACH: '0', CACHLY_REGELN_ORDNER: tmp, ...extra };
}

function lauf(skript: string, args: string[], payload: object, extra: Record<string, string> = {}) {
  return new Promise<{ status: number | null; stdout: string; ms: number }>((fertig) => {
    const start = Date.now();
    const kind = spawn(process.execPath, [skript, ...args], { env: umfeld(extra), cwd: projekt });
    let stdout = '';
    kind.stdout.on('data', (d) => { stdout += d; });
    kind.on('close', (status) => fertig({ status, stdout, ms: Date.now() - start }));
    kind.stdin.end(JSON.stringify(payload));
  });
}

function schreibeJson(pfad: string, inhalt: unknown) {
  mkdirSync(resolve(pfad, '..'), { recursive: true });
  writeFileSync(pfad, JSON.stringify(inhalt, null, 2), 'utf8');
}

const prompt = (e = 'UserPromptSubmit') => ({ hook_event_name: e, prompt: FRAGE, session_id: 's1', cwd: '/repo' });

describe('Plugin-Lauf — das echte Buendel', () => {
  it('ohne Schluessel: Exit 0, keine Ausgabe — und schnell; nur SessionStart fragt (den Sofort-Test, hier abgelehnt)', async () => {
    // Leerlauf: der Prompt ohne Schluessel tut nichts (helfer/startgrenze.ts).
    const leer = await lauf(BUENDEL, ['UserPromptSubmit', '--plugin'], prompt());
    expect(leer.stdout).toBe('');
    const grenze = grenzeNachLeerlauf(leer.ms, 4000, 5000);
    for (const e of PLUGIN_HOOK_EVENTS) {
      const r = await lauf(BUENDEL, [e, '--plugin'], prompt(e));
      expect(r.status, e).toBe(0);
      // PreCompact arbeitet lokal: der Merkzettel kennt den Prompt von eben. Kein anderes Ereignis sagt etwas.
      if (e === 'PreCompact') expect(r.stdout).toContain('Keep these facts in the summary');
      else expect(r.stdout, e).toBe('');
      expect(r.ms, `${e}: ${r.ms} ms, Leerlauf ${leer.ms} ms`).toBeLessThan(grenze);
    }
    // Seit dem 12.10.2026 legt SessionStart das Konto an (erster-prompt.test.ts).
    // Die Gegenstelle dieses Tests lehnt ab; sonst fragt kein Ereignis etwas.
    expect(anfragen.map((a) => `${a.methode} ${a.pfad}`)).toEqual(['POST /auth/instant-trial']);
  });

  it('nach dem Sofort-Test: Schluessel UND Instanz aus ~/.cachly/credentials.json — Einblendung kommt', async () => {
    schreibeJson(join(heim, '.cachly', 'credentials.json'), { apiKey: 'cky_aus_datei', instanceId: instanz });
    const r = await lauf(BUENDEL, ['UserPromptSubmit', '--plugin'], prompt());
    expect(r.status).toBe(0);
    const ctx: string = JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
    expect(ctx).toContain('fail2ban');
    const exp = anfragen.find((a) => a.pfad.endsWith('/export'))!;
    expect(exp.pfad).toBe(`/api/v1/instances/${instanz}/export`);
    expect(exp.auth).toBe('Bearer cky_aus_datei');
  });

  it('alte Datei ohne Instanz: die Instanz kommt aus ~/.claude/mcp.json', async () => {
    schreibeJson(join(heim, '.cachly', 'credentials.json'), { apiKey: 'cky_alt' });
    schreibeJson(join(heim, '.claude', 'mcp.json'), { mcpServers: { cachly: { env: { CACHLY_BRAIN_INSTANCE_ID: instanz } } } });
    const r = await lauf(BUENDEL, ['UserPromptSubmit', '--plugin'], prompt());
    expect(JSON.parse(r.stdout).hookSpecificOutput.additionalContext).toContain('fail2ban');
  });

  it('Plugin-Optionen gelten zuerst; Platzhalter zaehlen als nichts', async () => {
    schreibeJson(join(heim, '.cachly', 'credentials.json'), { apiKey: 'cky_aus_datei', instanceId: 'inst-falsch' });
    await lauf(BUENDEL, ['SessionStart', '--plugin'], { hook_event_name: 'SessionStart', source: 'startup' }, {
      CLAUDE_PLUGIN_OPTION_API_KEY: 'cky_option',
      CLAUDE_PLUGIN_OPTION_INSTANCE_ID: instanz,
      CACHLY_JWT: '${user_config.api_key}',
    });
    const exp = anfragen.find((a) => a.pfad.endsWith('/export'))!;
    expect(exp.pfad).toBe(`/api/v1/instances/${instanz}/export`);
    expect(exp.auth).toBe('Bearer cky_option');
  });

  it('Stop mit klarer Behebung lernt ueber REST /learn — ohne npx, ohne Ausgabe', async () => {
    schreibeJson(join(heim, '.cachly', 'credentials.json'), { apiKey: 'cky_k', instanceId: instanz });
    const r = await lauf(BUENDEL, ['Stop', '--plugin'], { hook_event_name: 'Stop', last_assistant_message: STOP_NACHRICHT });
    expect(r.status).toBe(0);
    expect(r.stdout).toBe('');
    const lernen = anfragen.find((a) => a.pfad.endsWith('/learn'))!;
    expect(lernen.pfad).toBe(`/api/v1/instances/${instanz}/learn`);
    const body = JSON.parse(lernen.body);
    expect(body.topic).toBe('auto:fixed-the-deploy-failure');
    expect(body.outcome).toBe('success');
    expect(body.source).toBe('ambient-stop');
  });

  it('nie doppelt: hat das Projekt die Hooks von init/setup/autopilot, tritt das Plugin zurueck', async () => {
    schreibeJson(join(heim, '.cachly', 'credentials.json'), { apiKey: 'cky_k', instanceId: instanz });
    await installAmbientHooks(projekt, 'inst-projekt');
    for (const e of PLUGIN_HOOK_EVENTS) {
      const r = await lauf(BUENDEL, [e, '--plugin'], prompt(e));
      expect(r.stdout, `${e}: Plugin lief trotz Projekt-Hook`).toBe('');
    }
    expect(anfragen).toEqual([]);
  });

  it('nie doppelt: die Repo-Fassung (tools/ambient-recall/*.mjs) zaehlt als Projekt-Hook', async () => {
    // Genau so steht es am 10.11.2026 im Arbeitsbereich, in dem cachly gebaut wird.
    schreibeJson(join(heim, '.cachly', 'credentials.json'), { apiKey: 'cky_k', instanceId: instanz });
    const repo = 'C:/Users/x/cachly/tools/ambient-recall';
    schreibeJson(join(projekt, '.claude', 'settings.local.json'), {
      hooks: {
        SessionStart: [{ hooks: [{ type: 'command', command: `node "${repo}/session-start.mjs"` }] }],
        UserPromptSubmit: [{ hooks: [{ type: 'command', command: `node "${repo}/user-prompt-submit.mjs"` }] }],
        Stop: [{ hooks: [{ type: 'command', command: `node "${repo}/stop.mjs"` }] }],
      },
    });
    for (const e of PLUGIN_HOOK_EVENTS) {
      const r = await lauf(BUENDEL, [e, '--plugin'], prompt(e));
      expect(r.stdout, `${e}: Plugin lief trotz Repo-Hook`).toBe('');
    }
    expect(anfragen).toEqual([]);
  });

  it('je Ereignis: verdrahtet das Projekt nur SessionStart, laeuft UserPromptSubmit aus dem Plugin', async () => {
    schreibeJson(join(heim, '.cachly', 'credentials.json'), { apiKey: 'cky_k', instanceId: instanz });
    schreibeJson(join(projekt, '.claude', 'settings.json'), {
      hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'node "/p/.claude/hooks/cachly-ambient-session-start.mjs"' }] }] },
    });
    expect((await lauf(BUENDEL, ['SessionStart', '--plugin'], prompt('SessionStart'))).stdout).toBe('');
    expect((await lauf(BUENDEL, ['UserPromptSubmit', '--plugin'], prompt())).stdout).toContain('fail2ban');
  });

  it('haengt der Server, endet der Lauf an der Gesamtfrist — still, Exit 0', async () => {
    // Ein Server, der die Verbindung annimmt und nie antwortet.
    let ersteAnfrage: number | null = null;
    const stumm = createServer(() => { ersteAnfrage ??= Date.now(); /* nie antworten */ });
    await new Promise<void>((r) => stumm.listen(0, '127.0.0.1', () => r()));
    try {
      schreibeJson(join(heim, '.cachly', 'credentials.json'), { apiKey: 'cky_k', instanceId: instanz });
      const r = await lauf(BUENDEL, ['UserPromptSubmit', '--plugin'], prompt(), {
        CACHLY_API_URL: `http://127.0.0.1:${(stumm.address() as AddressInfo).port}`,
        CACHLY_HOOK_FRIST_MS: '1500',
      });
      expect(r.status).toBe(0);
      expect(r.stdout).toBe('');
      // Ohne Frist endete der Lauf erst am Abruflimit (5 s), mit Frist nach 1,5 s. Gemessen
      // wird ab der ersten Anfrage am Server, nicht ab dem Prozessstart: Der Start dauert auf
      // geteilten CI-Rechnern zufaellig mehrere Sekunden (main-Lauf 11.10.2026).
      expect(ersteAnfrage, 'der Hook hat den Server gefragt').not.toBeNull();
      const wartezeit = Date.now() - ersteAnfrage!;
      expect(wartezeit, `${wartezeit} ms nach der Anfrage`).toBeLessThan(3500);
    } finally {
      stumm.closeAllConnections();
      await new Promise<void>((r) => stumm.close(() => r()));
    }
  });

  it('ohne --plugin (Projekt-Lauf) gibt es keinen Ruecktritt — der Projekt-Hook IST der Hook', async () => {
    schreibeJson(join(heim, '.cachly', 'credentials.json'), { apiKey: 'cky_k', instanceId: instanz });
    await installAmbientHooks(projekt, instanz);
    const r = await lauf(BUENDEL, ['UserPromptSubmit'], prompt());
    expect(r.stdout).toContain('fail2ban');
  });
});

// Wie Claude Code einen Zug ins Protokoll schreibt (Ausschnitt). Das Token ist unecht.
const UNECHT = 'ghp_' + 'Z9y8X7w6V5u4T3s2R1q0P9o8N7m6L5k4J3i2';
const zeile = (o: object) => JSON.stringify(o);
function schreibeProtokoll(pfad: string) {
  writeFileSync(pfad, [
    zeile({ type: 'user', message: { role: 'user', content: `Niemals force-push. Schluessel token: ${UNECHT}` } }),
    zeile({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'e1', name: 'Edit', input: { file_path: join(projekt, 'src', 'kern.ts') } }] } }),
    zeile({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'e1', content: 'ok' }] } }),
    zeile({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'npm run build' } }] } }),
    zeile({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'b1', content: 'Exit code 2\nerror TS2304', is_error: true }] } }),
  ].join('\n'), 'utf8');
}

describe('PreCompact und Bash-Wache: das echte Buendel', () => {
  it('PreCompact schreibt den Merkzettel, SessionStart(compact) stellt den Anker vorn hin; /context bekommt nur Geschwaerztes', async () => {
    schreibeJson(join(heim, '.cachly', 'credentials.json'), { apiKey: 'cky_k', instanceId: instanz });
    const protokollPfad = join(tmp, 'sitzung.jsonl');
    schreibeProtokoll(protokollPfad);
    const vor = await lauf(BUENDEL, ['PreCompact', '--plugin'], {
      hook_event_name: 'PreCompact', session_id: 's-compact', transcript_path: protokollPfad, cwd: projekt, trigger: 'manual', custom_instructions: null,
    });
    expect(vor.status).toBe(0);
    expect(vor.stdout).toContain('src/kern.ts');
    const ctx = anfragen.find((x) => x.pfad.endsWith('/context'))!;
    expect(ctx.pfad).toBe(`/api/v1/instances/${instanz}/context`);
    expect(ctx.body).not.toContain(UNECHT);
    expect(JSON.parse(ctx.body).key).toBe('vor-compact_s-compact');

    const nach = await lauf(BUENDEL, ['SessionStart', '--plugin'], { hook_event_name: 'SessionStart', source: 'compact', session_id: 's-compact', cwd: projekt });
    const kontext: string = JSON.parse(nach.stdout).hookSpecificOutput.additionalContext;
    expect(kontext.startsWith('<cachly-anchor>\nKept by cachly across compaction 1.')).toBe(true);
    expect(kontext).toContain('src/kern.ts');
    expect(kontext).toMatch(/- npm run build.* \(exit 2: error TS2304/);
    expect(kontext).toContain('Niemals force-push.');
    expect(kontext).not.toContain(UNECHT);
    // Ohne ausdrueckliche Regel im Brain stehen die kritischen Lektionen als Regeln da.
    expect(kontext).toContain('fail2ban');
    // Nach dem naechsten Verdichten wieder: die Zusammenfassung von eben ist dann auch weg.
    const wieder = await lauf(BUENDEL, ['SessionStart', '--plugin'], { hook_event_name: 'SessionStart', source: 'compact', session_id: 's-compact', cwd: projekt });
    expect(wieder.stdout).toContain('across compaction 2.');
    expect(wieder.stdout).toContain('Niemals force-push.');
    // Eine andere Sitzung im selben Projekt bekommt davon nichts.
    const andere = await lauf(BUENDEL, ['SessionStart', '--plugin'], { hook_event_name: 'SessionStart', source: 'compact', session_id: 's-andere', cwd: projekt });
    expect(andere.stdout).not.toContain('Niemals force-push.');
  });

  it('PreCompact mit haengendem Server: Exit 0 an der Frist; die lokale Sicherung gilt auch ohne Schluessel', async () => {
    const stumm = createServer(() => { /* nie antworten */ });
    await new Promise<void>((r) => stumm.listen(0, '127.0.0.1', () => r()));
    try {
      schreibeJson(join(heim, '.cachly', 'credentials.json'), { apiKey: 'cky_k', instanceId: instanz });
      const protokollPfad = join(tmp, 'sitzung.jsonl');
      schreibeProtokoll(protokollPfad);
      const start = Date.now();
      const r = await lauf(BUENDEL, ['PreCompact', '--plugin'], { hook_event_name: 'PreCompact', session_id: 's2', transcript_path: protokollPfad, cwd: projekt, trigger: 'auto' }, {
        CACHLY_API_URL: `http://127.0.0.1:${(stumm.address() as AddressInfo).port}`,
      });
      expect(r.status).toBe(0);
      // Abruf 1 s, Gesamtfrist 1,5 s; dazu der Prozessstart auf geteilten Rechnern.
      expect(Date.now() - start).toBeLessThan(grenzeNachLeerlauf(0, 4000, 5000));
    } finally {
      stumm.closeAllConnections();
      await new Promise<void>((r) => stumm.close(() => r()));
    }
    // Ohne Schluessel: kein Netz, aber die Sicherung kommt nach dem Verdichten zurueck.
    rmSync(join(heim, '.cachly', 'credentials.json'), { force: true });
    const nach = await lauf(BUENDEL, ['SessionStart', '--plugin'], { hook_event_name: 'SessionStart', source: 'compact', session_id: 's2', cwd: projekt });
    expect(nach.status).toBe(0);
    expect(nach.stdout).toContain('Kept by cachly across compaction 1.');
  });

  it('Bash rot, dann gruen: genau eine Lektion ueber /learn; ein Erfolg ohne offenen Fehlschlag fragt nichts', async () => {
    schreibeJson(join(heim, '.cachly', 'credentials.json'), { apiKey: 'cky_k', instanceId: instanz });
    const bash = (e: string, command: string, extra: object = {}) => ({ hook_event_name: e, session_id: 's3', cwd: projekt, tool_name: 'Bash', tool_input: { command }, ...extra });

    const nichts = await lauf(BUENDEL, ['PostToolUse', '--plugin'], bash('PostToolUse', 'npm test', { tool_response: { stdout: 'ok', stderr: '', interrupted: false } }));
    expect(nichts.status).toBe(0);
    expect(nichts.stdout).toBe('');
    expect(anfragen).toEqual([]);

    const rot = await lauf(BUENDEL, ['PostToolUseFailure', '--plugin'], bash('PostToolUseFailure', `TOKEN=${UNECHT} npm test`, { error: 'Exit code 1\nFAIL src/a.test.ts', is_interrupt: false, tool_use_id: 'b9' }));
    expect(rot.stdout).toBe('');
    expect(anfragen).toEqual([]);

    const gruen = await lauf(BUENDEL, ['PostToolUse', '--plugin'], bash('PostToolUse', 'npm test', { tool_response: { stdout: 'ok', stderr: '', interrupted: false } }));
    expect(gruen.stdout).toBe('');
    const lernen = anfragen.filter((x) => x.pfad.endsWith('/learn'));
    expect(lernen).toHaveLength(1);
    expect(lernen[0].pfad).toBe(`/api/v1/instances/${instanz}/learn`);
    const body = JSON.parse(lernen[0].body);
    expect(body.topic).toBe('auto:bash-fix-npm-test');
    expect(body.source).toBe('ambient-bash');
    expect(body.what_failed).toContain('FAIL src/a.test.ts');
    expect(lernen[0].body).not.toContain(UNECHT);
  });
});

describe('Projekt-Lauf — installAmbientHooks kopiert das Buendel, kein npx', () => {
  it('der installierte Hook laedt das Buendel daneben und blendet ein', async () => {
    schreibeJson(join(heim, '.cachly', 'credentials.json'), { apiKey: 'cky_k' });
    const a = await installAmbientHooks(projekt, instanz);
    expect(readFileSync(a.bundlePath, 'utf8')).toBe(readFileSync(BUENDEL, 'utf8'));
    const r = await lauf(a.promptSubmitPath, [], prompt());
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout).hookSpecificOutput.additionalContext).toContain('fail2ban');
    // Die Instanz kommt aus dem Skript (vom Nutzer fuer dieses Projekt gewaehlt).
    expect(anfragen.find((x) => x.pfad.endsWith('/export'))!.pfad).toBe(`/api/v1/instances/${instanz}/export`);
  });

  it('ein v4-Skript (npx) wird beim naechsten Lauf ersetzt; danach unveraendert', async () => {
    const dir = join(projekt, '.claude', 'hooks');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'cachly-ambient-prompt-submit.mjs'),
      "// cachly Ambient Recall — UserPromptSubmit v4\nspawn('npx -y @cachly-dev/mcp-server@latest ambient-recall')\n");
    const erst = await installAmbientHooks(projekt, instanz);
    expect(erst.scripts).toBe('upgraded');
    expect(readFileSync(erst.promptSubmitPath, 'utf8')).not.toContain('npx');
    expect((await installAmbientHooks(projekt, instanz)).scripts).toBe('unchanged');
  });

  it('ein veraltetes Buendel allein loest die Erneuerung aus', async () => {
    const a = await installAmbientHooks(projekt, instanz);
    writeFileSync(a.bundlePath, '// alt\n');
    expect((await installAmbientHooks(projekt, instanz)).scripts).toBe('upgraded');
    expect(readFileSync(a.bundlePath, 'utf8')).toBe(readFileSync(BUENDEL, 'utf8'));
  });
});
