// snapshot: speichert nur Freigegebenes, sucht ohne Netz, und jede Ausgabe nennt den Stand.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { vonRohLektion, type ExportLesson } from '../brain-export.js';
import { VERDACHT_TAG } from '../tuersteher.js';
import { schnappschussKommando, schnappschussPfad, type Schnappschuss, type SchnappschussDeps } from '../offline-schnappschuss.js';

const ID = '11111111-1111-4111-8111-111111111111';
const GEHEIM = `ghp_${'a1B2'.repeat(10)}`;
const STAND = 'Offline snapshot (as of 2026-12-22) — not live';
const ROH: Array<Record<string, unknown>> = [
  { topic: 'deploy:migrations', outcome: 'success', severity: 'critical', what_worked: 'Run migrations before rolling the pods', commands: ['npm run migrate'], author: 'alice', ts: '2026-12-01T00:00:00Z' },
  { topic: 'redis:tls', outcome: 'failure', what_worked: '', what_failed: `Certificate rejected, token ${GEHEIM}` },
  { topic: 'cert:bald', outcome: 'success', what_worked: 'Wildcard certificate renewed', laeuft_ab: '2026-12-31' },
  { topic: 'secret:privat', outcome: 'success', what_worked: 'migrations private', visibility: 'private' },
  { topic: 'secret:gruppe', outcome: 'success', what_worked: 'migrations group', group: 'backend' },
  { topic: 'alt:abgelaufen', outcome: 'success', what_worked: 'migrations expired', laeuft_ab: '2026-01-01' },
  { topic: 'alt:ersetzt', outcome: 'success', what_worked: 'migrations replaced', ersetzt_durch: 'deploy:migrations' },
  { topic: 'alt:verdacht', outcome: 'success', what_worked: 'migrations flagged', tags: [VERDACHT_TAG] },
];

let ordner: string;
let zeilen: string[];
const deps = (mehr: Partial<SchnappschussDeps> = {}): SchnappschussDeps => ({
  instanz: ID, ordner, jetzt: () => new Date('2026-12-22T10:00:00Z'),
  holeLektionen: async () => ROH.map(vonRohLektion).filter((l): l is ExportLesson => l !== null),
  log: (z) => { zeilen.push(z); },
  ...mehr,
});
const ohneNetz = { holeLektionen: async (): Promise<never> => { throw new Error('network used'); } };
async function lauf(args: string[], mehr: Partial<SchnappschussDeps> = {}): Promise<{ code: number; text: string }> {
  zeilen = [];
  const code = await schnappschussKommando(args, deps(mehr));
  return { code, text: zeilen.join('\n') };
}

beforeEach(() => { ordner = mkdtempSync(join(tmpdir(), 'schnappschuss-')); });
afterEach(() => { rmSync(ordner, { recursive: true, force: true }); });

describe('snapshot save', () => {
  it('speichert nur Freigegebenes, geschwaerzt, ohne Autor, nur fuer den Besitzer lesbar', async () => {
    const { code, text } = await lauf([]);
    expect(code).toBe(0);
    expect(text).toContain('3 lessons');
    expect(text).toContain('Left out 5');
    const pfad = schnappschussPfad(ordner, ID);
    const roh = readFileSync(pfad, 'utf8');
    expect((JSON.parse(roh) as Schnappschuss).lessons.map((l) => l.topic)).toEqual(['cert:bald', 'deploy:migrations', 'redis:tls']);
    expect(roh).not.toContain(GEHEIM);
    expect(roh).not.toContain('alice');
    if (process.platform !== 'win32') expect(statSync(pfad).mode & 0o777).toBe(0o600);
  });
  it('faellt der Abruf aus, bleibt der alte Schnappschuss', async () => {
    await lauf(['save']);
    const vorher = readFileSync(schnappschussPfad(ordner, ID), 'utf8');
    expect((await lauf(['save'], ohneNetz)).code).toBe(1);
    expect(readFileSync(schnappschussPfad(ordner, ID), 'utf8')).toBe(vorher);
  });
});

describe('snapshot search', () => {
  it('findet die Lektion ohne Netz, der Stand steht zuerst', async () => {
    await lauf(['save']);
    const { code, text } = await lauf(['search', 'migrations pods'], { ...ohneNetz, jetzt: () => new Date('2026-12-24T00:00:00Z') });
    expect(code).toBe(0);
    expect(text.trim().split('\n')[0]).toContain(STAND); // Datum des Speicherns, nicht von heute
    expect(text).toContain('1. deploy:migrations');
    expect(text).toContain('$ npm run migrate');
  });
  it('der Stand steht auch bei null Treffern und in --json', async () => {
    await lauf(['save']);
    const leer = await lauf(['search', 'zzqqxx'], ohneNetz);
    expect(leer.code).toBe(0);
    expect(leer.text).toContain(STAND);
    expect(leer.text).toContain('No match');
    const j = JSON.parse((await lauf(['search', 'certificate', '--json', '--limit', '1'], ohneNetz)).text);
    expect(j).toMatchObject({ notice: STAND, live: false, query: 'certificate' });
    expect(j.results).toHaveLength(1);
  });
  it('was seit dem Speichern abgelaufen ist, kommt nicht mehr', async () => {
    await lauf(['save']);
    expect((await lauf(['search', 'wildcard'], ohneNetz)).text).toContain('cert:bald');
    expect((await lauf(['search', 'wildcard'], { ...ohneNetz, jetzt: () => new Date('2027-01-02T00:00:00Z') })).text).not.toContain('cert:bald');
  });
  it('ohne Instanz: einziger Schnappschuss ja, bei mehreren wird nicht geraten', async () => {
    await lauf(['save']);
    expect((await lauf(['search', 'migrations'], { ...ohneNetz, instanz: '' })).code).toBe(0);
    await lauf(['save'], { instanz: 'zweite' });
    const { code, text } = await lauf(['search', 'migrations'], { ...ohneNetz, instanz: '' });
    expect(code).toBe(1);
    expect(text).toContain('several snapshots');
  });
  it('fehlender oder kaputter Schnappschuss, falsche Eingabe: Exit 1', async () => {
    expect((await lauf(['search', 'x'], ohneNetz)).text).toContain('no snapshot');
    writeFileSync(schnappschussPfad(ordner, ID), JSON.stringify({ schema: 'cachly-snapshot-v1', lessons: [] }));
    expect((await lauf(['search', 'x'], ohneNetz)).code).toBe(1); // ohne Datum keine Ausgabe
    for (const args of [['search'], ['serach', 'x'], ['search', 'x', '--limit', '0'], ['save', 'x']]) expect((await lauf(args)).code).toBe(1);
  });
});

describe('beide Befehle als echter Prozess', () => {
  const tsx = fileURLToPath(new URL('../../node_modules/tsx/dist/cli.mjs', import.meta.url));
  const einstieg = fileURLToPath(new URL('../index.ts', import.meta.url));
  const starte = (args: string[], env: Record<string, string>, cwd: string): Promise<{ code: number | null; aus: string }> =>
    new Promise((ok) => {
      const k = spawn(process.execPath, [tsx, einstieg, ...args], {
        cwd, stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, HOME: ordner, USERPROFILE: ordner, CACHLY_NO_TELEMETRY: '1', CACHLY_JWT: 'cky_live_test', CACHLY_BRAIN_INSTANCE_ID: ID, ...env },
      });
      let aus = '';
      k.stdout.on('data', (d: Buffer) => { aus += d; });
      k.stderr.on('data', (d: Buffer) => { aus += d; });
      k.on('close', (code) => ok({ code, aus }));
    });

  it('speichert ueber die API und sucht ohne eine einzige Anfrage; team-pack --check liefert 0 und 1', async () => {
    let anfragen = 0;
    let regeln = [{ id: 'r1', category: 'code', title: 'Tests first', text: 'x' }];
    const api = createServer((req, res) => {
      anfragen++;
      res.setHeader('Content-Type', 'application/json');
      if (req.url === `/api/v1/instances/${ID}/export`) res.end(JSON.stringify({ complete: true, lesson_count: ROH.length, lessons: ROH }));
      else if (req.url === `/api/v1/instances/${ID}/rules`) res.end(JSON.stringify({ rules: regeln, count: 1 }));
      else if (req.url === `/api/v1/instances/${ID}/prompts`) res.end(JSON.stringify({ prompts: [] }));
      else { res.statusCode = 404; res.end('{}'); }
    });
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    const env = { CACHLY_API_URL: `http://127.0.0.1:${(api.address() as AddressInfo).port}` };
    const projekt = join(ordner, 'projekt');
    mkdirSync(projekt);
    try {
      expect(await starte(['snapshot', 'save'], env, projekt)).toMatchObject({ code: 0 });
      const vorher = anfragen;
      expect(vorher).toBeGreaterThan(0);
      const suche = await starte(['snapshot', 'search', 'migrations'], env, projekt);
      expect(suche.aus).toMatch(/Offline snapshot \(as of \d{4}-\d{2}-\d{2}\) — not live/);
      expect(suche.aus).toContain('deploy:migrations');
      expect(suche.code).toBe(0);
      expect(anfragen).toBe(vorher);

      expect(await starte(['team-pack'], env, projekt)).toMatchObject({ code: 0 });
      expect(await starte(['team-pack', '--check'], env, projekt)).toMatchObject({ code: 0 });
      regeln = [];
      const drift = await starte(['team-pack', '--check'], env, projekt);
      expect(drift.aus).toContain('[rules] "Tests first" is no longer in the Brain');
      expect(drift.code).toBe(1);
    } finally {
      await new Promise<void>((r) => api.close(() => r()));
    }
  }, 120_000);
});
