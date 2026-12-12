import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { baueBuendel, baueDokument, leseKopf, parseDokument, okfKommando, type OkfDeps } from '../okf.js';
import { BEKANNTE_BEFEHLE, klassiereArgument } from '../cli-argumente.js';
import { GESCHWAERZT } from '../geheimnis-filter.js';

const GEHEIM = `ghp_${'a1B2'.repeat(10)}`;
const LEKTION = {
  topic: 'deploy:api',
  outcome: 'success',
  severity: 'critical',
  what_worked: 'RUN MIGRATIONS BEFORE ROLLING PODS\n\n## Not a section of ours\nsecond line: "quoted"',
  what_failed: 'restart only',
  context: 'deploy stuck',
  tags: ['deploy'],
  commands: ['npm run migrate'],
  file_paths: ['infra/deploy.sh'],
  depends_on: ['node:>=20'],
  ersetzt: 'deploy:api-old',
  gilt_ab: '2026-12-01T00:00:00.000Z',
  verified_at: '2026-12-02T00:00:00.000Z',
  ts: '2026-12-02T00:00:00.000Z',
};

function ordner(): string {
  return mkdtempSync(join(tmpdir(), 'okf-'));
}

function deps(lektionen: unknown[], mehr: Partial<OkfDeps> = {}) {
  const gespeichert: Array<Record<string, unknown>> = [];
  const zeilen: string[] = [];
  return {
    gespeichert,
    zeilen,
    deps: {
      holeLektionen: async () => ({ lektionen }),
      speichere: async (a: Record<string, unknown>) => { gespeichert.push(a); return '✅ stored'; },
      log: (z: string) => { zeilen.push(z); },
      ...mehr,
    } satisfies OkfDeps,
  };
}

describe('okf: Format', () => {
  it('Kopf traegt das Pflichtfeld type und die Felder der Lektion', () => {
    const k = leseKopf(baueDokument(LEKTION))!.kopf;
    expect(k.type).toBe('lesson');
    expect(k.topic).toBe('deploy:api');
    expect(k.severity).toBe('critical');
    expect(k.gilt_ab).toBe(LEKTION.gilt_ab);
    expect(k.verified_at).toBe(LEKTION.verified_at);
    expect(k.depends_on).toEqual(['node:>=20']);
    expect(k.supersedes).toBe('deploy:api-old');
  });

  it('Rundlauf: schreiben und lesen ergibt dieselbe Lektion', () => {
    const l = parseDokument(baueDokument(LEKTION), 'deploy-api.md')!;
    for (const feld of ['topic', 'outcome', 'severity', 'what_worked', 'what_failed', 'context', 'tags', 'commands', 'file_paths', 'depends_on', 'ersetzt', 'gilt_ab'] as const) {
      expect(l[feld], feld).toEqual(LEKTION[feld]);
    }
  });

  it('liest fremdes OKF mit YAML-Blocklisten; ohne type wird nichts gelesen', () => {
    const l = parseDokument("---\ntype: Playbook\ntitle: 'Rollback'\ntags:\n  - ops\n  - deploy\n---\n\n# Rollback\n\nRun the rollback script.\n", 'runbooks/rollback.md')!;
    expect(l.topic).toBe('okf:rollback');
    expect(l.what_worked).toBe('Run the rollback script.');
    expect(l.tags).toEqual(['ops', 'deploy']);
    expect(parseDokument('# nur Text\n', 'a.md')).toBeNull();
    expect(parseDokument('---\ntitle: x\n---\ny\n', 'a.md')).toBeNull();
  });

  it('schwaerzt Schluessel beim Schreiben und beim Lesen', () => {
    const b = baueBuendel([{ ...LEKTION, what_worked: `use ${GEHEIM}`, commands: [`export T=${GEHEIM}`] }]);
    const alles = [...b.dateien.values()].join('\n');
    expect(alles).not.toContain(GEHEIM);
    expect(alles).toContain(GESCHWAERZT);
    expect(b.geschwaerzt).toBeGreaterThan(0);
    const l = parseDokument(`---\ntype: lesson\ntopic: x:y\n---\n## What worked\n\n${GEHEIM}\n`, 'x.md')!;
    expect(l.what_worked).not.toContain(GEHEIM);
  });

  it('laesst abgeloeste, private und markierte Lektionen weg', () => {
    const alle = [
      LEKTION,
      { topic: 'a:old', what_worked: 'x', ersetzt_durch: 'deploy:api' },
      { topic: 'a:old2', what_worked: 'x', superseded_by: 'deploy:api' },
      { topic: 'a:priv', what_worked: 'x', visibility: 'private' },
      { topic: 'a:flag', what_worked: 'x', tags: ['tuersteher:verdacht'] },
    ];
    const b = baueBuendel(alle);
    expect([...b.dateien.keys()].sort()).toEqual(['deploy-api.md', 'index.md']);
    expect([b.abgeloest, b.privat, b.verdacht]).toEqual([2, 1, 1]);
    expect(baueBuendel(alle, { mitAbgeloesten: true }).anzahl).toBe(3);
  });

  it('verlinkt Bezuege und ueberschreibt nie die Uebersicht', () => {
    const b = baueBuendel([
      { topic: 'index', what_worked: 'x' },
      { topic: 'a:b', what_worked: 'x', depends_on: ['index'] },
    ]);
    expect([...b.dateien.keys()].sort()).toEqual(['a-b.md', 'index.md', 'lesson-index.md']);
    expect(b.dateien.get('a-b.md')).toContain('[[lesson-index]]');
    expect(b.dateien.get('index.md')).toContain('(./a-b.md)');
  });
});

describe('okf: Befehl', () => {
  it('ist als CLI-Befehl registriert', () => {
    expect(BEKANNTE_BEFEHLE).toContain('okf');
    expect(klassiereArgument('okf', true)).toBe('server');
  });

  it('export schreibt das Buendel und entfernt nur eigene veraltete Dateien', async () => {
    const d = ordner();
    try {
      writeFileSync(join(d, 'notes.md'), '# mine\n');
      await okfKommando(['export', '--dir', d], deps([LEKTION, { topic: 'a:b', what_worked: 'x' }]).deps);
      expect(existsSync(join(d, 'a-b.md'))).toBe(true);
      expect(await okfKommando(['export', '--dir', d], deps([LEKTION]).deps)).toBe(0);
      expect(readdirSync(d).sort()).toEqual(['deploy-api.md', 'index.md', 'notes.md']);
      expect(readFileSync(join(d, 'deploy-api.md'), 'utf8')).toMatch(/^---\ntype: "lesson"\n/);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it('import speichert neue Themen und laesst vorhandene ohne --update stehen', async () => {
    const d = ordner();
    try {
      await okfKommando(['export', '--dir', d], deps([LEKTION]).deps);
      const leer = deps([]);
      expect(await okfKommando(['import', '--dir', d], leer.deps)).toBe(0);
      expect(leer.gespeichert.map((g) => g.topic)).toEqual(['deploy:api']);

      const da = deps([{ topic: 'deploy:api' }]);
      await okfKommando(['import', '--dir', d], da.deps);
      expect(da.gespeichert).toEqual([]);

      const upd = deps([{ topic: 'deploy:api' }]);
      await okfKommando(['import', '--dir', d, '--update'], upd.deps);
      expect(upd.gespeichert[0]!.grund).toBeTruthy();

      const nein = deps([], { speichere: async () => '✋ **Update rejected:** x' });
      expect(await okfKommando(['import', '--dir', d], nein.deps)).toBe(1);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it('ohne Unterbefehl gibt es die Hilfe und Fehlercode 1', async () => {
    const x = deps([]);
    expect(await okfKommando([], x.deps)).toBe(1);
    expect(x.zeilen.join('\n')).toContain('okf export');
  });
});
