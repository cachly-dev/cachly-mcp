import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  checkNodeVersion,
  checkCredential,
  checkApiReachable,
  checkAuthAccepted,
  checkInstance,
  inspectAmbientHooks,
  inspectPluginHooks,
  checkHooks,
  checkLedger,
  renderDoctorReport,
  doctorExitCode,
  type DoctorCheck,
} from '../doctor.js';
import { checkVectorCoverage } from '../doctor.js';
import { AMBIENT_HOOK_VERSION } from '../ambient-hooks.js';

const okFetch = (status = 200) => (async () => ({ ok: status < 400, status })) as never;
const deadFetch = (async () => {
  throw new Error('ECONNREFUSED');
}) as never;

describe('runtime + credential checks', () => {
  it('accepts a current node, rejects an ancient one with a hint', () => {
    expect(checkNodeVersion('v20.11.0').status).toBe('ok');
    const old = checkNodeVersion('v16.20.0');
    expect(old.status).toBe('fail');
    expect(old.hint).toContain('Node 20+');
  });

  it('does not show a Node below the package requirement as green, and names what skills need', () => {
    // Livetest 14.12.2026: Ubuntu 24.04 bringt Node 18 mit, `npx skills add` stuerzte dort ab.
    const alt = checkNodeVersion('v18.19.1');
    expect(alt.status).toBe('warn');
    expect(alt.hint).toContain('Node 20+');
    expect(alt.hint).toContain('22.20');
    expect(checkNodeVersion('v22.16.0').detail).toContain('npx skills add` needs 22.20');
    expect(checkNodeVersion('v22.20.0').detail).toBe('v22.20.0');
  });

  it('flags a missing credential as fail with the autopilot hint', () => {
    const c = checkCredential('');
    expect(c.status).toBe('fail');
    expect(c.hint).toContain('autopilot');
  });

  it('recognises cky_ keys and JWTs; warns on garbage', () => {
    expect(checkCredential('cky_live_abc').status).toBe('ok');
    expect(checkCredential('aaa.bbb.ccc').status).toBe('ok');
    expect(checkCredential('not-a-key').status).toBe('warn');
  });
});

describe('API + auth checks', () => {
  it('ok when /health answers 200, fail when unreachable', async () => {
    expect((await checkApiReachable('https://api.x', okFetch())).status).toBe('ok');
    expect((await checkApiReachable('https://api.x', deadFetch)).status).toBe('fail');
  });

  it('fail with rotate hint on 401, ok on 200, skip without credential', async () => {
    expect((await checkAuthAccepted('https://api.x', 'cky_a', okFetch())).status).toBe('ok');
    const rejected = await checkAuthAccepted('https://api.x', 'cky_a', okFetch(401));
    expect(rejected.status).toBe('fail');
    expect(rejected.hint).toContain('expired or revoked');
    expect((await checkAuthAccepted('https://api.x', '', okFetch())).status).toBe('fail');
  });
});

describe('instance check', () => {
  it('ok on a UUID, warn on empty or junk', () => {
    expect(checkInstance('8e03addd-a2d9-406e-bcbb-d6d8c938a3d0').status).toBe('ok');
    expect(checkInstance(undefined).status).toBe('warn');
    expect(checkInstance('my-brain').status).toBe('warn');
  });
});

describe('hook inspection (real filesystem)', () => {
  const writeSettings = (dir: string, command: string) => {
    mkdirSync(join(dir, '.claude/hooks'), { recursive: true });
    writeFileSync(
      join(dir, '.claude/settings.json'),
      JSON.stringify({
        hooks: {
          SessionStart: [{ hooks: [{ type: 'command', command }] }],
          UserPromptSubmit: [{ hooks: [{ type: 'command', command }] }],
          PreToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command }] }],
          Stop: [{ hooks: [{ type: 'command', command }] }],
        },
      }),
    );
  };

  it('reports not-installed for a bare project (warn + init hint)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'doc-'));
    // Eigener, leerer Claude-Ordner: ein installiertes Plugin auf dem Rechner zaehlt hier nicht.
    const c = checkHooks(inspectAmbientHooks(dir, join(dir, 'kein-claude')));
    expect(c.status).toBe('warn');
    expect(c.hint).toContain('init');
  });

  it('all green for a current v3 install (portable $CLAUDE_PROJECT_DIR command)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'doc-'));
    const script = join(dir, '.claude/hooks/cachly-ambient-session-start.mjs');
    writeSettings(dir, `node "$CLAUDE_PROJECT_DIR/.claude/hooks/cachly-ambient-session-start.mjs"`);
    writeFileSync(script, `// cachly Ambient Recall — SessionStart ${AMBIENT_HOOK_VERSION}\n`);
    const c = checkHooks(inspectAmbientHooks(dir, join(dir, 'kein-claude')));
    expect(c.status).toBe('ok');
    expect(c.detail).toContain(AMBIENT_HOOK_VERSION);
  });

  it('all green for the ${CLAUDE_PROJECT_DIR} form that setup writes since 0.10.228', () => {
    const dir = mkdtempSync(join(tmpdir(), 'doc-'));
    const script = join(dir, '.claude/hooks/cachly-ambient-session-start.mjs');
    writeSettings(dir, 'node "${CLAUDE_PROJECT_DIR}/.claude/hooks/cachly-ambient-session-start.mjs"');
    writeFileSync(script, `// cachly Ambient Recall — SessionStart ${AMBIENT_HOOK_VERSION}\n`);
    const c = checkHooks(inspectAmbientHooks(dir, join(dir, 'kein-claude')));
    expect(c.status).toBe('ok');
  });

  it('fail when settings wire a script that does not exist on disk', () => {
    const dir = mkdtempSync(join(tmpdir(), 'doc-'));
    writeSettings(dir, `node "${join(dir, '.claude/hooks/cachly-ambient-session-start.mjs')}"`);
    const c = checkHooks(inspectAmbientHooks(dir, join(dir, 'kein-claude')));
    expect(c.status).toBe('fail');
    expect(c.hint).toContain('init');
  });

  it('warn on a stale v2 shell install (Windows-dead) with upgrade hint', () => {
    const dir = mkdtempSync(join(tmpdir(), 'doc-'));
    const script = join(dir, '.claude/hooks/cachly-ambient-session-start.sh');
    writeSettings(dir, script); // v2 wired the bare script path
    writeFileSync(script, '#!/bin/sh\n# cachly Ambient Recall — SessionStart v2\n');
    const c = checkHooks(inspectAmbientHooks(dir, join(dir, 'kein-claude')));
    expect(c.status).toBe('warn');
    expect(c.detail).toContain('older version');
  });

  it('survives corrupt settings.json (reports not installed, never throws)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'doc-'));
    mkdirSync(join(dir, '.claude'), { recursive: true });
    writeFileSync(join(dir, '.claude/settings.json'), '{not json');
    expect(checkHooks(inspectAmbientHooks(dir, join(dir, 'kein-claude'))).status).toBe('warn');
  });
});

describe('ledger check + report rendering', () => {
  it('empty ledger is ok; a net-negative ledger is reported, not treated as a pause', () => {
    expect(checkLedger([], '/x/ledger.jsonl').status).toBe('ok');
    // "prevented" is only ever credited by hand, so a real ledger is almost
    // always net-negative. Since 08.10.2026 that no longer pauses injection,
    // and the doctor must not claim it does.
    const negative = Array.from({ length: 10 }, () => ({ injected: 100, prevented: 0 }));
    const c = checkLedger(negative, '/x/ledger.jsonl');
    expect(c.status).toBe('ok');
    expect(c.detail).toContain('net -1000');
    expect(c.detail).not.toContain('backoff');
  });

  it('renders hints only for non-ok checks and summarises fails', () => {
    const checks: DoctorCheck[] = [
      { name: 'Node.js', status: 'ok', detail: 'v20' },
      { name: 'Credential', status: 'fail', detail: 'missing', hint: 'run autopilot' },
      { name: 'Hooks', status: 'warn', detail: 'stale', hint: 'run init' },
    ];
    const report = renderDoctorReport(checks);
    expect(report).toContain('✅ Node.js');
    expect(report).toContain('❌ Credential');
    expect(report).toContain('↳ run autopilot');
    expect(report).toContain('1 problem to fix, 1 warning');
    expect(doctorExitCode(checks)).toBe(1);
  });

  it('exit code stays 0 on warnings only (CI-safe)', () => {
    expect(doctorExitCode([{ name: 'Hooks', status: 'warn', detail: 'x' }])).toBe(0);
    expect(doctorExitCode([{ name: 'Hooks', status: 'ok', detail: 'x' }])).toBe(0);
  });
});


describe('checkVectorCoverage (Karte hcg8neyut0kd)', () => {
  const antwort = (body: unknown, status = 200) =>
    (async () => ({ ok: status === 200, status, json: async () => body })) as never;

  it('0 Vektoren bei vorhandenen Lektionen ist ein FAIL — der stumme Bedeutungspfad', async () => {
    const c = await checkVectorCoverage('http://api', 'jwt', 'i1',
      antwort({ lessons: 506, vectors: 0, percent: 0, status: 'aus' }));
    expect(c.status).toBe('fail');
    expect(c.detail).toContain('506');
  });

  it('eine Luecke unter 90 Prozent warnt mit den gelesenen Zahlen', async () => {
    const c = await checkVectorCoverage('http://api', 'jwt', 'i1',
      antwort({ lessons: 100, vectors: 70, percent: 70, status: 'luecke' }));
    expect(c.status).toBe('warn');
    expect(c.detail).toContain('70/100');
  });

  it('DER DRITTE AUSGANG: HTTP-Fehler heisst NICHT GEMESSEN, nie 0 Prozent', async () => {
    const c = await checkVectorCoverage('http://api', 'jwt', 'i1', antwort({}, 502));
    expect(c.status).toBe('warn');
    expect(c.detail).toContain('not measured');
    expect(c.detail).not.toContain('0%');
  });
});

describe('Plugin-Hooks (05.12.2026): doctor sah das Plugin cachly-brain nicht', () => {
  /** Ein Claude-Ordner mit installiertem Plugin. Rueckgabe: [Projekt, Claude-Ordner]. */
  const aufbau = ({ an = true, projectPath }: { an?: boolean; projectPath?: string } = {}): [string, string] => {
    const wurzel = mkdtempSync(join(tmpdir(), 'doc-plugin-'));
    const projekt = join(wurzel, 'projekt');
    const claude = join(wurzel, 'claude');
    const plugin = join(claude, 'plugins', 'cache', 'cachly', 'cachly-brain', '0.10.283');
    mkdirSync(join(plugin, 'hooks'), { recursive: true });
    mkdirSync(projekt, { recursive: true });
    const befehl = (ev: string) => [{ hooks: [{ type: 'command', command: `node "\${CLAUDE_PLUGIN_ROOT}/hooks/cachly-ambient-einblendung.mjs" ${ev} --plugin` }] }];
    writeFileSync(join(plugin, 'hooks', 'hooks.json'), JSON.stringify({
      hooks: { SessionStart: befehl('SessionStart'), UserPromptSubmit: befehl('UserPromptSubmit'), Stop: befehl('Stop') },
    }));
    writeFileSync(join(claude, 'plugins', 'installed_plugins.json'), JSON.stringify({
      version: 2,
      plugins: { 'cachly-brain@cachly': [{ scope: projectPath ? 'project' : 'user', installPath: plugin, ...(projectPath ? { projectPath } : {}) }] },
    }));
    // env mit Schluessel daneben: gelesen wird nur enabledPlugins.
    writeFileSync(join(claude, 'settings.json'), JSON.stringify({ env: { GEHEIM: 'x' }, enabledPlugins: { 'cachly-brain@cachly': an } }));
    return [projekt, claude];
  };

  it('FINDE: Plugin eingeschaltet, keine Projekt-Hooks -> ok statt "not installed"', () => {
    const [projekt, claude] = aufbau();
    expect(inspectPluginHooks(projekt, claude)).toEqual(['SessionStart', 'UserPromptSubmit', 'Stop']);
    const c = checkHooks(inspectAmbientHooks(projekt, claude));
    expect(c.status).toBe('ok');
    expect(c.detail).toContain('cachly-brain plugin');
    expect(c.detail).not.toContain('GEHEIM');
  });

  it('Plugin abgeschaltet -> weiter die Warnung mit init-Hinweis', () => {
    const [projekt, claude] = aufbau({ an: false });
    expect(inspectPluginHooks(projekt, claude)).toEqual([]);
    expect(checkHooks(inspectAmbientHooks(projekt, claude)).status).toBe('warn');
  });

  it('das Projekt schaltet das Plugin ab: settings.local.json geht vor', () => {
    const [projekt, claude] = aufbau();
    mkdirSync(join(projekt, '.claude'), { recursive: true });
    writeFileSync(join(projekt, '.claude', 'settings.local.json'), JSON.stringify({ enabledPlugins: { 'cachly-brain@cachly': false } }));
    expect(inspectPluginHooks(projekt, claude)).toEqual([]);
  });

  it('nur fuer ein anderes Projekt installiert -> zaehlt nicht', () => {
    const [projekt, claude] = aufbau({ projectPath: join(tmpdir(), 'ganz-woanders') });
    expect(inspectPluginHooks(projekt, claude)).toEqual([]);
  });

  it('eingeschaltet, aber nicht installiert -> zaehlt nicht', () => {
    const wurzel = mkdtempSync(join(tmpdir(), 'doc-plugin-'));
    mkdirSync(join(wurzel, 'claude'), { recursive: true });
    writeFileSync(join(wurzel, 'claude', 'settings.json'), JSON.stringify({ enabledPlugins: { 'cachly-brain@cachly': true } }));
    expect(inspectPluginHooks(wurzel, join(wurzel, 'claude'))).toEqual([]);
  });
});
