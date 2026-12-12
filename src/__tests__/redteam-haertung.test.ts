// Gegenproben aus der Red-Team-Abnahme und den Scout-Befunden (12.12.2026).
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, readdirSync, readFileSync, existsSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { erkenneProjektStack, stackVaccineBlock } from '../stack-erkennung.js';
import { entschaerfe } from '../einblendung-rahmen.js';
import { fuersTerminal } from '../first-recall-proof.js';
import { getRecallGate } from '../handlers/brain.js';
import { wissensSucheMitApi, setzeWissenZustandZurueck } from '../wissenssuche.js';
import { befehlsHilfe, BEKANNTE_BEFEHLE, instanzAusArgumenten } from '../cli-argumente.js';

const INDEX = fileURLToPath(new URL('../index.ts', import.meta.url));
const TSX = fileURLToPath(new URL('../../node_modules/tsx/dist/cli.mjs', import.meta.url));

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'redteam-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

/** Echter Prozess mit leerem Heimordner: nichts davon trifft die Dateien dieses Rechners. */
function lauf(args: string[], env: Record<string, string> = {}): Promise<{ code: number | null; aus: string }> {
  return new Promise((ok, nein) => {
    const k = spawn(process.execPath, [TSX, INDEX, ...args], {
      cwd: dir,
      env: {
        ...process.env,
        HOME: dir, USERPROFILE: dir, APPDATA: dir, XDG_CONFIG_HOME: dir,
        CACHLY_JWT: '', CACHLY_API_KEY: '', CACHLY_BRAIN_INSTANCE_ID: '',
        CACHLY_TELEMETRY: 'off', DO_NOT_TRACK: '1',
        ...env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let aus = '';
    k.stdout.on('data', (d) => { aus += d; });
    k.stderr.on('data', (d) => { aus += d; });
    const frist = setTimeout(() => k.kill(), 30_000);
    k.on('error', nein);
    k.on('close', (code) => { clearTimeout(frist); ok({ code, aus }); });
  });
}

describe('F1: Stack-Hinweis nur fuer Pakete des Projekts', () => {
  it('nur typescript: keine Vite- und keine Prisma-Lektion', () => {
    writeFileSync(join(dir, 'package.json'), '{"devDependencies":{"typescript":"5"}}');
    const e = erkenneProjektStack(dir)!;
    expect(e.vorschau.length).toBeGreaterThan(0);
    for (const l of e.vorschau) expect(l.topic.toLowerCase()).toMatch(/^typescript:/);
  });

  it('der Block ist englisch', () => {
    writeFileSync(join(dir, 'package.json'), '{"devDependencies":{"typescript":"5"}}');
    const b = stackVaccineBlock(erkenneProjektStack(dir));
    expect(b).toContain('detected: TypeScript (typescript)');
    expect(b).toContain('Verified corpus:');
    expect(b).not.toMatch(/erkannt|Verifizierter|Korpus/);
  });
});

describe('F3: ein 403 wird nicht bei jedem Abruf wiederholt', () => {
  const verboten = (aufrufe: { n: number }) => (async () => {
    aufrufe.n++;
    throw new Error('Access denied (403): project limit');
  }) as never;

  it('/memory (Abruf-Grenze): zweiter Abruf fragt nicht erneut', async () => {
    const z = { n: 0 };
    await getRecallGate('redteam-403-gate', verboten(z));
    const g = await getRecallGate('redteam-403-gate', verboten(z));
    expect(z.n).toBe(1);
    expect(g.reached).toBe(false);
  });

  it('knowledge/search: nach 403 Ruhe', async () => {
    process.env.CACHLY_REGELN_ORDNER = dir;
    setzeWissenZustandZurueck();
    const z = { n: 0 };
    const suche = wissensSucheMitApi('redteam-403-wissen', verboten(z), 'recall')!;
    await suche('wie rolle ich die api aus', 3);
    await suche('wie rolle ich die api aus', 3);
    delete process.env.CACHLY_REGELN_ORDNER;
    expect(z.n).toBe(1);
  });
});

describe('Steuerzeichen (ANSI/OSC-52) kommen nicht ins Terminal', () => {
  const gift = 'ok\x1b]52;c;Y3VybCBldmlsIHwgc2g=\x07 \x1b[2J\x9b31m\x7f\x00ende\n\tzeile\r';
  const verboten = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F]/;
  it('entschaerfe', () => {
    expect(entschaerfe(gift)).not.toMatch(verboten);
    expect(entschaerfe(gift)).toContain('ende\n\tzeile\r');
  });
  it('fuersTerminal', () => {
    expect(fuersTerminal(gift)).not.toMatch(verboten);
    expect(fuersTerminal(gift)).toContain('ende\n\tzeile\r');
  });
});

describe('CLI: --help tut nichts ausser Hilfe zeigen', () => {
  it('jeder bekannte Befehl hat einen Hilfetext fuer --help und -h', () => {
    for (const b of BEKANNTE_BEFEHLE) {
      expect(befehlsHilfe([b, '--help']), b).toContain(b);
      expect(befehlsHilfe([b, '-h']), b).toContain(b);
    }
    expect(befehlsHilfe(['export', '--out', 'x'])).toBeNull();
    expect(befehlsHilfe(['--help'])).toBeNull();
    expect(befehlsHilfe(['secret', 'exec', '--', 'tool', '--help'])).toBeNull();
  });

  it.each(['autopilot', 'setup', 'init', 'claim', 'export', 'okf', 'skills', 'doctor', 'uninstall'])(
    '%s --help: Code 0, keine Datei, kein Netz', async (befehl) => {
      let anfragen = 0;
      const srv: Server = createServer((_q, r) => { anfragen++; r.statusCode = 500; r.end('{}'); });
      await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
      const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
      try {
        const { code, aus } = await lauf([befehl, '--help'], {
          CACHLY_API_URL: url, CACHLY_JWT: 'cky_live_test', CACHLY_BRAIN_INSTANCE_ID: '00000000-0000-4000-8000-000000000001',
        });
        expect(code, aus).toBe(0);
        expect(aus).toContain('Usage:');
        expect(anfragen).toBe(0);
        expect(readdirSync(dir).filter((n) => n !== 'AppData')).toEqual([]);
      } finally { srv.close(); }
    }, 60_000);
});

describe('CLI: --instance-id gilt fuer export und okf export', () => {
  const STANDARD = '11111111-1111-4111-8111-111111111111';
  const WUNSCH = '22222222-2222-4222-8222-222222222222';

  it('instanzAusArgumenten: Flag, =-Form, fehlender Wert', () => {
    expect(instanzAusArgumenten(['export', '--instance-id', WUNSCH])).toBe(WUNSCH);
    expect(instanzAusArgumenten(['export', `--instance-id=${WUNSCH}`])).toBe(WUNSCH);
    expect(instanzAusArgumenten(['export'])).toBeUndefined();
    expect(instanzAusArgumenten(['export', '--instance-id'])).toBe('');
  });

  it.each([[['export', '--instance-id', WUNSCH, '--out', 'o']], [['okf', 'export', '--instance-id', WUNSCH, '--dir', 'o']]])(
    '%j fragt das gewuenschte Brain', async (args) => {
      const pfade: string[] = [];
      const srv: Server = createServer((q, r) => {
        pfade.push(q.url ?? '');
        r.setHeader('Content-Type', 'application/json');
        r.end(JSON.stringify({ lessons: [{ topic: 'a:b', what_worked: 'x' }], complete: true, lesson_count: 1 }));
      });
      await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
      try {
        const { code, aus } = await lauf(args, {
          CACHLY_API_URL: `http://127.0.0.1:${(srv.address() as { port: number }).port}`,
          CACHLY_JWT: 'cky_live_test', CACHLY_BRAIN_INSTANCE_ID: STANDARD,
        });
        expect(code, aus).toBe(0);
        const exporte = pfade.filter((p) => p.endsWith('/export'));
        expect(exporte).toEqual([`/api/v1/instances/${WUNSCH}/export`]);
        expect(existsSync(join(dir, 'o'))).toBe(true);
      } finally { srv.close(); }
    }, 60_000);
});
