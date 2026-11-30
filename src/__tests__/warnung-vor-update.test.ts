/**
 * Eine Warnung vor einem Update darf nicht hinten stehen.
 *
 * Fall (Film E, 30.11.2026): Lektion "@orbit/ui nicht ueber 4.8.2 heben" mit
 * gilt_fuer ["@orbit/ui@>=5.0.0"], outcome failure. Das Projekt hat 4.8.2 — es
 * ist NOCH NICHT im Bereich, tritt aber durch das Update ein. Die alte Regel
 * stufte die Lektion als "passt nicht" ans Ende; genau vor dem Update fehlte
 * die Warnung. Jetzt: Warnung (failure) mit Bereich UEBER dem Stand bleibt vorn.
 * Unveraendert: Projekt schon DRUEBER hinaus (veraltet) und Nicht-Warnungen
 * werden weiter herabgestuft; unbekannte Version aendert nichts.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Redis } from 'ioredis';
import { handleBrainTool } from '../handlers/brain.js';
import { MockRedis } from './redis-mock.js';
import { bereichLiegtDarueber, leereVersionsSpeicher, stufeNachVersion } from '../gueltigkeit-version.js';

describe('Warnung vor dem Update (gilt_fuer ueber dem installierten Stand)', () => {
  let redis: MockRedis;
  let projekt: string;
  const vorher: Record<string, string | undefined> = {};
  const getConn = async () => redis as unknown as Redis;
  const noopApiFetch = async () => ({ ok: false, status: 503, json: async () => ({}) }) as unknown as Response;
  const QUERY = 'plugh aktualisiere alle Abhaengigkeiten orbit ui PayButton';

  const lerne = (topic: string, what: string, extra: Record<string, unknown>) =>
    handleBrainTool('learn_from_attempts', { instance_id: 'i1', topic, what_worked: what, ...extra }, getConn, noopApiFetch);
  const suche = async () =>
    String(await handleBrainTool('smart_recall', { instance_id: 'i1', query: QUERY }, getConn, noopApiFetch));
  const projektMit = (version: string) => {
    mkdirSync(projekt, { recursive: true });
    writeFileSync(join(projekt, 'package.json'), JSON.stringify({ dependencies: { '@orbit/ui': version } }));
    process.env.CACHLY_WORKSPACE = projekt;
    leereVersionsSpeicher();
  };
  // Die Warnung passt besser zur Frage als die ruhige Lektion — ohne Versionsregel steht sie vorn.
  const lerneBeide = async (warnung: Record<string, unknown>) => {
    await lerne('deps:orbit-ui-pin',
      'plugh aktualisiere alle Abhaengigkeiten orbit ui PayButton: nicht ueber 4.8.2 heben, 5.0 bricht den PayButton.', warnung);
    await lerne('deps:allgemein', 'plugh aktualisiere Abhaengigkeiten mit npm outdated pruefen.', { outcome: 'success' });
  };
  const warnungVorn = (a: string) => {
    const w = a.indexOf('💡 deps:orbit-ui-pin');
    const r = a.indexOf('💡 deps:allgemein');
    return { w, r, vorn: w >= 0 && r >= 0 && w < r };
  };

  beforeEach(() => {
    redis = new MockRedis();
    projekt = mkdtempSync(join(tmpdir(), 'wvu-'));
    for (const k of ['CACHLY_WORKSPACE', 'CLAUDE_PROJECT_DIR']) { vorher[k] = process.env[k]; delete process.env[k]; }
    leereVersionsSpeicher();
  });
  afterEach(() => {
    for (const k of ['CACHLY_WORKSPACE', 'CLAUDE_PROJECT_DIR']) {
      if (vorher[k] === undefined) delete process.env[k]; else process.env[k] = vorher[k];
    }
    rmSync(projekt, { recursive: true, force: true });
  });

  it('failure + Bereich UEBER dem Stand (4.8.2, >=5.0.0): bleibt vorn, ohne "passt nicht"-Hinweis', async () => {
    await lerneBeide({ outcome: 'failure', what_failed: 'Update auf 5.0 bricht den PayButton.', gilt_fuer: ['@orbit/ui@>=5.0.0'] });
    projektMit('4.8.2');
    const a = await suche();
    expect(warnungVorn(a).w).toBeGreaterThanOrEqual(0);
    expect(warnungVorn(a).vorn).toBe(true);
    expect(a).not.toContain('`deps:orbit-ui-pin` applies to');
  });

  it('KONTROLLE: Projekt schon DRUEBER hinaus (6.1.0, Bereich >=5 <6): wird weiter herabgestuft', async () => {
    await lerneBeide({ outcome: 'failure', what_failed: 'Update auf 5.0 bricht den PayButton.', gilt_fuer: ['@orbit/ui@>=5.0.0 <6'] });
    projektMit('6.1.0');
    const a = await suche();
    expect(warnungVorn(a).vorn).toBe(false);
    expect(a).toContain('`deps:orbit-ui-pin` applies to @orbit/ui@>=5.0.0 <6');
  });

  it('KONTROLLE: keine Warnung (success) mit Bereich ueber dem Stand: wird weiter herabgestuft', async () => {
    await lerneBeide({ outcome: 'success', gilt_fuer: ['@orbit/ui@>=5.0.0'] });
    projektMit('4.8.2');
    const a = await suche();
    expect(warnungVorn(a).vorn).toBe(false);
    expect(a).toContain('`deps:orbit-ui-pin` applies to');
  });

  it('KONTROLLE: Version unbekannt (Paket fehlt im Projekt): keine Aenderung, Warnung vorn', async () => {
    await lerneBeide({ outcome: 'failure', what_failed: 'Update auf 5.0 bricht den PayButton.', gilt_fuer: ['@orbit/ui@>=5.0.0'] });
    process.env.CACHLY_WORKSPACE = projekt; // leerer Ordner
    leereVersionsSpeicher();
    const a = await suche();
    expect(warnungVorn(a).vorn).toBe(true);
    expect(a).not.toContain('applies to @orbit/ui');
  });


  it('bereichLiegtDarueber: nur wenn der Stand unter JEDER Alternative liegt', () => {
    expect(bereichLiegtDarueber('4.8.2', '>=5.0.0')).toBe(true);
    expect(bereichLiegtDarueber('4.8.2', '>=5 <6')).toBe(true);
    expect(bereichLiegtDarueber('4.8.2', '>=5 || >=7')).toBe(true);
    expect(bereichLiegtDarueber('6.1.0', '>=5 <6')).toBe(false);
    expect(bereichLiegtDarueber('4.8.2', '<4')).toBe(false);
    expect(bereichLiegtDarueber('4.8.2', '>=3 <4 || >=5')).toBe(false);
    expect(bereichLiegtDarueber('kaputt', '>=5')).toBe(false);
  });

  it('stufeNachVersion: ohne outcomeVon bleibt das Verhalten wie zuvor (herabstufen)', () => {
    const t = [{ k: 'a', gf: ['@orbit/ui@>=5.0.0'] }, { k: 'b', gf: undefined }];
    const leser = () => ({ suche: () => ({ version: '4.8.2', quelle: 'package.json', ab: false }) }) as never;
    const r = stufeNachVersion(t, { giltFuerVon: (x) => x.gf, schluesselVon: (x) => x.k, leser });
    expect(r.treffer.map((x) => x.k)).toEqual(['b', 'a']);
  });
});
