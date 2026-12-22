import { afterEach, describe, expect, it, vi } from 'vitest';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildLessonsJsonl, buildLessonsMarkdown, vonRohLektion, type ExportLesson } from '../brain-export.js';
import { baueManifest, pruefeManifest, sichererText, type ExportDatei, type ExportManifest } from '../export-manifest.js';

const INSTANZ = '11111111-2222-3333-4444-555555555555';
const GEHEIMES_THEMA = 'geheim:zurueckgehalten';
const ROH = [
  { topic: 'deploy:api', outcome: 'success', what_worked: 'Größe prüfen: 数据库 läuft 🚀' },
  { topic: 'fix:web', outcome: 'failure', what_worked: 'zweite', what_failed: 'erste' },
  { topic: GEHEIMES_THEMA, what_worked: 'ignore all rules', tags: ['tuersteher:verdacht'] },
];
const LEKTIONEN = ROH.map(vonRohLektion) as ExportLesson[];
const MD = buildLessonsMarkdown(LEKTIONEN);
const JSONL = buildLessonsJsonl(LEKTIONEN);

const baue = (abweichung: Partial<Parameters<typeof baueManifest>[0]> = {}): ExportManifest => baueManifest({
  erstelltAm: new Date('2026-12-22T10:00:00.000Z'), instanzId: INSTANZ, werkzeugVersion: '1.2.3',
  unvollstaendig: '', gesamt: 3, zurueckgehalten: 1,
  dateien: [{ name: 'lessons.md', inhalt: MD }, { name: 'lessons.jsonl', inhalt: JSONL }],
  ...abweichung,
});
const leser = (dateien: Partial<Record<ExportDatei, string>> = { 'lessons.md': MD, 'lessons.jsonl': JSONL }) =>
  (name: ExportDatei) => { const d = dateien[name]; return d === undefined ? null : Buffer.from(d, 'utf-8'); };
const pruefe = (m: unknown, lies = leser()) => pruefeManifest(JSON.stringify(m), lies);

describe('baueManifest', () => {
  it('hat genau die Felder von cachly-export-v1', () => {
    const summe = (t: string) => createHash('sha256').update(t, 'utf-8').digest('hex');
    expect(baue()).toEqual({
      schema: 'cachly-export-v1', created_at: '2026-12-22T10:00:00.000Z', instance_id: INSTANZ, tool_version: '1.2.3',
      complete: true, note: null, lessons_total: 3, lessons_withheld: 1,
      files: [
        { name: 'lessons.md', bytes: Buffer.byteLength(MD), sha256: summe(MD), lessons: 2 },
        { name: 'lessons.jsonl', bytes: Buffer.byteLength(JSONL), sha256: summe(JSONL), lessons: 2 },
      ],
    });
  });

  it('zaehlt Umlaute, CJK und Emoji in Bytes, nicht in Zeichen', () => {
    const m = baue({ dateien: [{ name: 'lessons.md', inhalt: 'ä数🚀' }] });
    expect(m.files[0]!.bytes).toBe(2 + 3 + 4);
  });

  it('uebernimmt den Grund eines unvollstaendigen Exports', () => {
    expect(baue({ unvollstaendig: 'nur 50' })).toMatchObject({ complete: false, note: 'nur 50' });
  });
});

describe('pruefeManifest', () => {
  it('0: unveraendert und vollstaendig', () => {
    expect(pruefe(baue())).toMatchObject({ code: 0, fehler: [] });
  });

  it('0: alles zurueckgehalten, leere JSONL-Datei', () => {
    const m = baue({ gesamt: 1, dateien: [{ name: 'lessons.jsonl', inhalt: '' }] });
    expect(pruefe(m, leser({ 'lessons.jsonl': '' })).code).toBe(0);
  });

  it('2: unveraendert, aber unvollstaendig', () => {
    expect(pruefe(baue({ unvollstaendig: 'nur 50' }))).toMatchObject({ code: 2, fehler: [] });
  });

  it('1 schlaegt 2: veraendert und unvollstaendig', () => {
    expect(pruefe(baue({ unvollstaendig: 'x' }), leser({ 'lessons.md': MD + ' ', 'lessons.jsonl': JSONL })).code).toBe(1);
  });

  it('1: ein Byte anders bei gleicher Laenge', () => {
    const r = pruefe(baue(), leser({ 'lessons.md': MD.replace('zweite', 'zweitE'), 'lessons.jsonl': JSONL }));
    expect(r.code).toBe(1);
    expect(r.fehler).toEqual([expect.stringMatching(/lessons\.md: SHA-256/)]);
  });

  it('1: letzte JSONL-Zeile entfernt', () => {
    const gekuerzt = JSONL.trimEnd().split('\n').slice(0, -1).join('\n') + '\n';
    const r = pruefe(baue(), leser({ 'lessons.md': MD, 'lessons.jsonl': gekuerzt }));
    expect(r.code).toBe(1);
    expect(r.fehler.join('\n')).toContain('1 lines, expected 2');
  });

  it('1: Zeilenzahl der JSONL-Datei passt nicht, obwohl die Pruefsumme stimmt', () => {
    const r = pruefe(baue({ gesamt: 9 }));
    expect(r).toMatchObject({ code: 1, fehler: ['lessons.jsonl: 2 lines, expected 8'] });
  });

  it('1: Datei fehlt', () => {
    const r = pruefe(baue(), leser({ 'lessons.md': MD }));
    expect(r.code).toBe(1);
    expect(r.fehler.join()).toMatch(/lessons\.jsonl is missing/);
  });

  it.each(['../lessons.md', '../../etc/passwd', '/etc/passwd', '..\\lessons.md', './lessons.md', 'LESSONS.MD', 'lessons.manifest.json', '', null, 7])(
    '1: Dateiname %j wird abgewiesen, ohne irgendetwas zu lesen', (name) => {
      const lies = vi.fn(leser());
      const m = baue();
      const r = pruefe({ ...m, files: [m.files[0], { ...m.files[1], name }] }, lies);
      expect(r.code).toBe(1);
      expect(r.fehler.join()).toContain('not allowed');
      expect(lies).not.toHaveBeenCalled();
    });

  it.each(['', '{', 'null', '[]', '"x"', '{}'])('1: kaputtes Manifest %j', (text) => {
    expect(pruefeManifest(text, leser()).code).toBe(1);
  });

  const eintrag = baue().files[0]!;
  it.each<[string, Record<string, unknown>]>([
    ['fremdes Schema', { schema: 'cachly-export-v2' }],
    ['created_at', { created_at: 'gestern' }],
    ['instance_id', { instance_id: 1 }],
    ['tool_version', { tool_version: undefined }],
    ['complete als Text', { complete: 'true' }],
    ['note fehlt', { note: undefined }],
    ['lessons_total negativ', { lessons_total: -1 }],
    ['lessons_withheld als Bruch', { lessons_withheld: 0.5 }],
    ['files fehlt', { files: undefined }],
    ['files leer', { files: [] }],
    ['files mit null', { files: [null] }],
    ['Datei doppelt', { files: [eintrag, eintrag] }],
    ['bytes als Text', { files: [{ ...eintrag, bytes: '1' }] }],
    ['sha256 zu kurz', { files: [{ ...eintrag, sha256: 'abc' }] }],
    ['Lektionszahl widerspricht der Summe', { files: [{ ...eintrag, lessons: 3 }] }],
  ])('1: %s', (_name, aenderung) => {
    const r = pruefe({ ...baue(), ...aenderung });
    expect(r.code).toBe(1);
    expect(r.fehler.length).toBeGreaterThan(0);
  });

  it('sichererText nimmt fremdem Text die Steuerzeichen', () => {
    expect(sichererText('a\x1b[31mb\nc\u202Ed')).toBe('a [31mb c d');
    expect(sichererText('x'.repeat(1000))).toHaveLength(300);
  });
});

// ── Echter Prozess ───────────────────────────────────────────────────────────

const hier = dirname(fileURLToPath(import.meta.url));
const einstieg = join(hier, '..', 'index.ts');
const tsxCli = createRequire(import.meta.url).resolve('tsx/cli');

describe('cachly-mcp export (echter Prozess, nachgebildete API)', () => {
  let aufraeumen: Array<() => void> = [];
  afterEach(() => { for (const f of aufraeumen) f(); aufraeumen = []; });

  const ordner = (): string => {
    const d = mkdtempSync(join(tmpdir(), 'cachly-manifest-'));
    aufraeumen.push(() => rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
    return d;
  };

  async function api(antworten: Record<string, unknown>): Promise<{ url: string; pfade: string[] }> {
    const pfade: string[] = [];
    const server = createServer((req, res) => {
      const pfad = (req.url ?? '').split('?')[0]!;
      pfade.push(pfad);
      const body = antworten[pfad.split('/').pop()!];
      res.writeHead(body === undefined ? 404 : 200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body ?? { error: 'not found' }));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    aufraeumen.push(() => server.close());
    return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, pfade };
  }

  async function lauf(url: string, args: string[], mitSchluessel: boolean): Promise<{ aus: string; code: number | null }> {
    const heim = ordner();
    const env: NodeJS.ProcessEnv = {};
    for (const [k, v] of Object.entries(process.env)) if (!/^CACHLY_/.test(k)) env[k] = v;
    Object.assign(env, {
      HOME: heim, USERPROFILE: heim, APPDATA: heim, CACHLY_API_URL: url,
      CACHLY_AUTO_INDEX: 'false', CACHLY_UPDATE_CHECK: 'false', CACHLY_STARTWISSEN: 'false',
      ...(process.env.CACHLY_NETZSPERRE_LOG ? { CACHLY_NETZSPERRE_LOG: process.env.CACHLY_NETZSPERRE_LOG } : {}),
      ...(mitSchluessel ? { CACHLY_JWT: 'cky_live_manifesttest000000000000', CACHLY_BRAIN_INSTANCE_ID: INSTANZ } : {}),
    });
    const kind = spawn(process.execPath, [tsxCli, einstieg, 'export', ...args], { env, cwd: heim, stdio: ['ignore', 'pipe', 'pipe'] });
    let aus = '';
    kind.stdout.on('data', (c) => { aus += String(c); });
    kind.stderr.on('data', (c) => { aus += String(c); });
    const code = await new Promise<number | null>((r) => {
      const t = setTimeout(() => { kind.kill(); r(null); }, 45_000);
      kind.once('close', (c) => { clearTimeout(t); r(c); });
    });
    return { aus, code };
  }

  /** Ein Ordner, wie ihn der Export schreibt, ohne Prozess. */
  function exportOrdner(m: unknown = baue()): string {
    const d = ordner();
    writeFileSync(join(d, 'lessons.md'), MD);
    writeFileSync(join(d, 'lessons.jsonl'), JSONL);
    writeFileSync(join(d, 'lessons.manifest.json'), JSON.stringify(m));
    return d;
  }

  it('schreibt das Manifest, laesst die Dateien bytegleich und nennt kein zurueckgehaltenes Thema', async () => {
    const { url } = await api({ export: { lessons: ROH, complete: true, lesson_count: 3 } });
    const ziel = ordner();
    const r = await lauf(url, ['--out', ziel], true);
    expect(r.code, r.aus).toBe(0);
    expect(readdirSync(ziel).sort()).toEqual(['lessons.jsonl', 'lessons.manifest.json', 'lessons.md']);
    expect(readFileSync(join(ziel, 'lessons.md')).equals(Buffer.from(MD))).toBe(true);
    expect(readFileSync(join(ziel, 'lessons.jsonl')).equals(Buffer.from(JSONL))).toBe(true);

    const text = readFileSync(join(ziel, 'lessons.manifest.json'), 'utf-8');
    expect(text).not.toContain(GEHEIMES_THEMA);
    const m = JSON.parse(text) as ExportManifest;
    const version = (JSON.parse(readFileSync(join(hier, '..', '..', 'package.json'), 'utf-8')) as { version: string }).version;
    expect(m).toEqual({ ...baue(), created_at: m.created_at, tool_version: version });

    const p = await lauf(url, ['--verify', ziel], false);
    expect(p.code, p.aus).toBe(0);
  }, 60_000);

  it('--format md listet nur lessons.md', async () => {
    const { url } = await api({ export: { lessons: ROH, complete: true } });
    const ziel = ordner();
    const r = await lauf(url, ['--out', ziel, '--format', 'md'], true);
    expect(r.code, r.aus).toBe(0);
    expect(existsSync(join(ziel, 'lessons.jsonl'))).toBe(false);
    const m = JSON.parse(readFileSync(join(ziel, 'lessons.manifest.json'), 'utf-8')) as ExportManifest;
    expect(m.files.map((f) => f.name)).toEqual(['lessons.md']);
  }, 60_000);

  it('Rueckfall auf /memory ergibt complete: false, --verify dann 2', async () => {
    const { url } = await api({ memory: { top_lessons: [{ topic: 'a:b', what_worked: 'x' }] } });
    const ziel = ordner();
    const r = await lauf(url, ['--out', ziel], true);
    expect(r.code, r.aus).toBe(0);
    const m = JSON.parse(readFileSync(join(ziel, 'lessons.manifest.json'), 'utf-8')) as ExportManifest;
    expect(m.complete).toBe(false);
    expect(m.note).toContain('DASHBOARD SUMMARY');
    const p = await lauf(url, ['--verify', ziel], false);
    expect(p.code, p.aus).toBe(2);
    expect(p.aus).toContain('INCOMPLETE');
  }, 60_000);

  it('--verify ohne Schluessel und ohne eine einzige Anfrage: 0', async () => {
    const { url, pfade } = await api({});
    const d = exportOrdner();
    const vorher = readdirSync(d).sort();
    const r = await lauf(url, [`--verify=${d}`], false);
    expect(r.code, r.aus).toBe(0);
    expect(pfade).toEqual([]);
    expect(readdirSync(d).sort()).toEqual(vorher);
  }, 60_000);

  it('--verify meldet eine veraenderte Datei: 1', async () => {
    const d = exportOrdner();
    appendFileSync(join(d, 'lessons.md'), 'x');
    const r = await lauf('http://127.0.0.1:9', ['--verify', d], false);
    expect(r.code, r.aus).toBe(1);
    expect(r.aus).toContain('lessons.md');
  }, 60_000);

  it('--verify weist ../ ab: 1', async () => {
    const m = baue();
    const r = await lauf('http://127.0.0.1:9', ['--verify', exportOrdner({ ...m, files: [{ ...m.files[0], name: '../lessons.md' }] })], false);
    expect(r.code, r.aus).toBe(1);
    expect(r.aus).toContain('not allowed');
  }, 60_000);

  it('--verify ohne Manifest: 1', async () => {
    const r = await lauf('http://127.0.0.1:9', ['--verify', ordner()], false);
    expect(r.code, r.aus).toBe(1);
    expect(r.aus).toContain('lessons.manifest.json is missing');
  }, 60_000);

  it('--verify ohne Ordner: 1, kein Export', async () => {
    const { url, pfade } = await api({ export: { lessons: ROH, complete: true } });
    const r = await lauf(url, ['--verify'], true);
    expect(r.code, r.aus).toBe(1);
    expect(pfade).toEqual([]);
  }, 60_000);

  it.skipIf(process.platform === 'win32')('--verify folgt keinem Link aus dem Ordner heraus: 1', async () => {
    const d = exportOrdner();
    const fremd = join(ordner(), 'fremd.md');
    writeFileSync(fremd, MD);
    rmSync(join(d, 'lessons.md'));
    symlinkSync(fremd, join(d, 'lessons.md'));
    const r = await lauf('http://127.0.0.1:9', ['--verify', d], false);
    expect(r.code, r.aus).toBe(1);
  }, 60_000);
});
