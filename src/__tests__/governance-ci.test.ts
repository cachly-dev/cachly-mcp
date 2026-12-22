/*
 * `init --with-governance-ci`: Workflow und Baseline fuer die Ratsche.
 *
 * Belegt: der erzeugte Workflow, ein zweiter Lauf aendert nichts und startet den
 * Pruefer nicht, vorhandene Dateien bleiben Byte fuer Byte stehen, ohne Baseline
 * entsteht kein Workflow. Der letzte Block fuehrt den echten Pruefer aus
 * tools/agent-rules-audit aus (kein Netz) und init als echten Prozess.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
  chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import {
  AUDIT_RULES_PAKET, BASELINE_ARGUMENTE, RATSCHE_BASELINE_DATEI, RATSCHE_WORKFLOW_DATEI,
  formatiereGovernance, governanceFehlgeschlagen, ratscheWorkflow, richteGovernanceCiEin, type PrueferLauf,
} from '../governance-ci.js';
import { plane } from '../uninstall.js';

const hier = dirname(fileURLToPath(import.meta.url));
const PRUEFER = join(hier, '..', '..', '..', '..', 'tools', 'agent-rules-audit', 'bin', 'audit-rules.mjs');

const BASELINE = `${JSON.stringify({ baselineFormat: 1, total: 3, errors: 1, warnings: 2, entries: [] }, null, 2)}\n`;

let projekt = '';
let aufraeumen: string[] = [];
const ordner = (): string => {
  const p = realpathSync(mkdtempSync(join(tmpdir(), 'cachly-ratsche-')));
  aufraeumen.push(p);
  return p;
};
const baselinePfad = (w = projekt): string => join(w, RATSCHE_BASELINE_DATEI);
const workflowPfad = (w = projekt): string => join(w, RATSCHE_WORKFLOW_DATEI);
const lies = (p: string): string => readFileSync(p, 'utf-8');
const attrappe = () => vi.fn<PrueferLauf>((w) => { writeFileSync(baselinePfad(w), BASELINE); return null; });

beforeEach(() => {
  projekt = ordner();
  execFileSync('git', ['init', '-q'], { cwd: projekt });
});
afterEach(() => {
  for (const p of aufraeumen) rmSync(p, { recursive: true, force: true });
  aufraeumen = [];
});

describe('erzeugter Workflow', () => {
  it('ruft die feste Version des Pruefers mit --ratchet und der Baseline auf', () => {
    expect(AUDIT_RULES_PAKET).toMatch(/^@cachly-dev\/audit-rules@\d+\.\d+\.\d+$/);
    expect(ratscheWorkflow()).toContain(`        run: npx -y ${AUDIT_RULES_PAKET} --ratchet ${RATSCHE_BASELINE_DATEI} .\n`);
  });

  it('laeuft bei Pull Requests, darf nur lesen und braucht kein Geheimnis', () => {
    const w = ratscheWorkflow();
    expect(w).toMatch(/^on:\n {2}pull_request:\n {2}push:\n/m);
    expect(w).toMatch(/^permissions:\n {2}contents: read\n/m);
    expect(w).toContain('persist-credentials: false');
    expect(w).not.toMatch(/secrets\.|\$\{\{|pull_request_target|: write|\t|\r/);
  });

  it('kennt weder Note noch Score', () => {
    const e = richteGovernanceCiEin(projekt, { pruefer: attrappe() });
    expect(`${ratscheWorkflow()}\n${formatiereGovernance(e).join('\n')}`).not.toMatch(/score|grade|rating|\d+\s*%|\/100/i);
  });
});

describe('richteGovernanceCiEin', () => {
  it('schreibt beide Dateien und meldet die Zahlen des Pruefers', () => {
    const e = richteGovernanceCiEin(projekt, { pruefer: attrappe() });
    expect(e).toEqual({ wurzel: projekt, baseline: 'geschrieben', workflow: 'geschrieben', zahlen: { total: 3, errors: 1, warnings: 2 } });
    expect(governanceFehlgeschlagen(e)).toBe(false);
    expect(lies(workflowPfad())).toBe(ratscheWorkflow());
    const text = formatiereGovernance(e).join('\n');
    expect(text).toContain('3 existing finding(s): 1 error(s), 2 warning(s)');
    expect(text).toContain('The baseline accepts 1 existing error(s)');
  });

  it('zweiter Lauf: nichts aendert sich, der Pruefer startet nicht noch einmal', () => {
    const pruefer = attrappe();
    richteGovernanceCiEin(projekt, { pruefer });
    const vorher = [lies(baselinePfad()), lies(workflowPfad())];
    const e = richteGovernanceCiEin(projekt, { pruefer });
    expect(e).toEqual({ wurzel: projekt, baseline: 'unveraendert', workflow: 'unveraendert' });
    expect(pruefer).toHaveBeenCalledTimes(1);
    expect([lies(baselinePfad()), lies(workflowPfad())]).toEqual(vorher);
  });

  it('ein Workflow mit CRLF (Windows-Checkout) gilt als unveraendert', () => {
    richteGovernanceCiEin(projekt, { pruefer: attrappe() });
    writeFileSync(workflowPfad(), ratscheWorkflow().replace(/\n/g, '\r\n'));
    expect(richteGovernanceCiEin(projekt).workflow).toBe('unveraendert');
  });

  it('ein eigener Workflow unter diesem Namen bleibt stehen und wird gemeldet', () => {
    mkdirSync(dirname(workflowPfad()), { recursive: true });
    writeFileSync(workflowPfad(), 'name: mein eigener\n');
    const e = richteGovernanceCiEin(projekt, { pruefer: attrappe() });
    expect(e.workflow).toBe('abweichend');
    expect(lies(workflowPfad())).toBe('name: mein eigener\n');
    expect(formatiereGovernance(e).join('\n')).toContain('was left as it is');
  });

  it('eine vorhandene Baseline bleibt stehen, sonst froere der Lauf neue Verstoesse ein', () => {
    writeFileSync(baselinePfad(), 'eigene');
    const pruefer = attrappe();
    const e = richteGovernanceCiEin(projekt, { pruefer });
    expect(e).toMatchObject({ baseline: 'unveraendert', workflow: 'geschrieben' });
    expect(pruefer).not.toHaveBeenCalled();
    expect(lies(baselinePfad())).toBe('eigene');
  });

  it.skipIf(process.platform === 'win32')('schreibt nicht durch eine Verknuepfung ins Leere', () => {
    const ziel = join(ordner(), 'fremd.yml');
    mkdirSync(dirname(workflowPfad()), { recursive: true });
    symlinkSync(ziel, workflowPfad());
    expect(richteGovernanceCiEin(projekt, { pruefer: attrappe() }).workflow).toBe('abweichend');
    expect(existsSync(ziel)).toBe(false);
    expect(lstatSync(workflowPfad()).isSymbolicLink()).toBe(true);
  });

  it.each<[string, PrueferLauf, string]>([
    ['der Pruefer scheitert', () => 'npm error network', 'npm error network'],
    ['der Pruefer schreibt nichts', () => null, 'no readable baseline'],
    ['der Pruefer schreibt etwas anderes', (w) => { writeFileSync(baselinePfad(w), '{}'); return null; }, 'no readable baseline'],
  ])('%s: kein Workflow, denn er waere von Anfang an rot', (_name, pruefer, grund) => {
    const e = richteGovernanceCiEin(projekt, { pruefer });
    expect(governanceFehlgeschlagen(e)).toBe(true);
    expect(existsSync(workflowPfad())).toBe(false);
    expect(formatiereGovernance(e).join('\n')).toContain(grund);
  });

  it('dryRun nennt beide Dateien und schreibt keine', () => {
    const pruefer = attrappe();
    const e = richteGovernanceCiEin(projekt, { dryRun: true, pruefer });
    expect(e).toMatchObject({ baseline: 'geplant', workflow: 'geplant' });
    expect(pruefer).not.toHaveBeenCalled();
    expect(readdirSync(projekt)).toEqual(['.git']);
  });

  it('aus einem Unterordner: beide Dateien liegen in der Wurzel des Repos', () => {
    const unter = join(projekt, 'packages', 'app');
    mkdirSync(unter, { recursive: true });
    expect(richteGovernanceCiEin(unter, { pruefer: attrappe() }).wurzel).toBe(projekt);
    expect(existsSync(baselinePfad())).toBe(true);
    expect(existsSync(workflowPfad())).toBe(true);
    expect(readdirSync(unter)).toEqual([]);
  });

  it('uninstall laesst die Ratsche stehen und sagt, wie man sie entfernt', () => {
    const eingabe = { projekt, heim: ordner(), tmp: ordner() };
    expect(plane(eingabe).vonHand).toEqual([]);
    richteGovernanceCiEin(projekt, { pruefer: attrappe() });
    const plan = plane(eingabe);
    expect(plan.funde).toEqual([]);
    expect(plan.vonHand.map((v) => v.text).join('\n')).toContain(`${RATSCHE_WORKFLOW_DATEI} stays`);
  });
});

// Ausserhalb des Monorepos (Spiegel cachly-mcp) fehlt der Pruefer.
describe.skipIf(!existsSync(PRUEFER))('mit dem echten Pruefer', () => {
  const laufe = (w: string, args: readonly string[]) => spawnSync(process.execPath, [PRUEFER, ...args], { cwd: w, encoding: 'utf-8' });
  const echt: PrueferLauf = (w) => { const r = laufe(w, BASELINE_ARGUMENTE); return r.status === 0 ? null : r.stderr; };
  /** Genau die Argumente, die im Workflow hinter dem Paketnamen stehen. */
  const ratsche = (): string[] => {
    const zeile = ratscheWorkflow().split('\n').find((z) => z.includes('run: npx'))!;
    return zeile.split(`${AUDIT_RULES_PAKET} `)[1]!.split(' ');
  };

  it('alter Befund: gruen. Neuer Befund: rot', () => {
    writeFileSync(join(projekt, 'CLAUDE.md'), '# Regeln\n\nSiehe `src/fehlt.ts`.\n');
    const e = richteGovernanceCiEin(projekt, { pruefer: echt });
    expect(e.zahlen?.total).toBeGreaterThan(0);
    expect(laufe(projekt, ratsche()).status).toBe(0);

    writeFileSync(join(projekt, 'CLAUDE.md'), '# Regeln\n\nSiehe `src/fehlt.ts`.\nSiehe `src/fehlt-auch.ts`.\n');
    // Ein zweiter init-Lauf darf den neuen Verstoss nicht einfrieren.
    richteGovernanceCiEin(projekt, { pruefer: echt });
    const rot = laufe(projekt, ratsche());
    expect(rot.status).toBe(1);
    expect(rot.stdout).toContain('src/fehlt-auch.ts');
  });

  it.skipIf(process.platform === 'win32')('init als Prozess: nur mit der Option, und die eigenen Dateien von init sind kein neuer Befund', async () => {
    const heim = ordner();
    const bin = ordner();
    // npx-Attrappe: prueft das Paket und startet den Pruefer aus dem Monorepo.
    writeFileSync(join(bin, 'npx'), `#!/bin/sh\n[ "$1 $2" = "-y ${AUDIT_RULES_PAKET}" ] || exit 9\nshift 2\nexec "${process.execPath}" "${PRUEFER}" "$@"\n`);
    chmodSync(join(bin, 'npx'), 0o755);
    const server = createServer((_req, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{}'); });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const env: NodeJS.ProcessEnv = {};
    for (const [k, v] of Object.entries(process.env)) if (!k.startsWith('CACHLY_')) env[k] = v;
    Object.assign(env, {
      PATH: `${bin}${delimiter}${process.env.PATH ?? ''}`, HOME: heim, USERPROFILE: heim, APPDATA: heim, HERMES_HOME: join(heim, 'kein-hermes'),
      CACHLY_API_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, CACHLY_AUTO_INDEX: 'false', CACHLY_NO_TELEMETRY: '1',
    });
    const init = (...mehr: string[]) => new Promise<{ code: number | null; aus: string }>((fertig) => {
      const kind = spawn(process.execPath, [
        createRequire(import.meta.url).resolve('tsx/cli'), join(hier, '..', 'index.ts'),
        'init', '--instance-id', '33333333-4444-5555-6666-777777777777', '--api-key', 'cky_live_ratscheprozess00000000000000', ...mehr,
      ], { cwd: projekt, env, stdio: ['ignore', 'pipe', 'pipe'] });
      let aus = '';
      kind.stdout.on('data', (d: Buffer) => { aus += d; });
      kind.stderr.on('data', (d: Buffer) => { aus += d; });
      kind.on('close', (code) => fertig({ code, aus }));
    });
    try {
      const ohne = await init();
      expect(ohne.code, ohne.aus).toBe(0);
      expect(existsSync(workflowPfad())).toBe(false);
      expect(existsSync(baselinePfad())).toBe(false);

      const mit = await init('--with-governance-ci');
      expect(mit.code, mit.aus).toBe(0);
      expect(mit.aus).toContain(`Written: ${RATSCHE_WORKFLOW_DATEI}`);
      expect(lies(workflowPfad())).toBe(ratscheWorkflow());
      const r = laufe(projekt, ratsche());
      expect(r.status, r.stdout + r.stderr).toBe(0);

      rmSync(workflowPfad());
      rmSync(baselinePfad());
      writeFileSync(join(bin, 'npx'), '#!/bin/sh\necho "npm error offline" >&2\nexit 1\n');
      const offline = await init('--with-governance-ci');
      expect(offline.code).toBe(1);
      expect(offline.aus).toContain('npm error offline');
      expect(offline.aus).toContain('NOT set up');
      expect(existsSync(workflowPfad())).toBe(false);
    } finally {
      server.close();
    }
  }, 120_000);
});
