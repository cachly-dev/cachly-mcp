import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { guardrailHook, erfolgreicheBefehle } from './hook.js';
import { buildAmbientSettingsHooks, mergeAmbientSettings } from '../../ambient-hooks.js';
import { hookAntwort } from '../../ambient-hook.js';
import { bestandPfad } from '../../bestand-datei.js';
import { rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const AN = { CACHLY_PLUGINS: 'guardrails' };
const INST = '8e03addd-a2d9-406e-bcbb-d6d8c938a3d0';
const regel = (o: Record<string, unknown> = {}) => ({
  topic: 'rule:no-force-push', severity: 'critical', visibility: 'team', what_worked: 'NEVER force-push to main.', ...o,
});
const bash = (command: string, extra: Record<string, unknown> = {}) => ({ tool_name: 'Bash', tool_input: { command }, ...extra });

describe('guardrailHook', () => {
  it('aus: leer, Bestand wird nie gelesen', () => {
    let gelesen = 0;
    const r = guardrailHook(bash('git push -f'), { env: {}, instanzId: INST, bestand: () => { gelesen++; return [regel()]; } });
    expect(r).toBe('');
    expect(gelesen).toBe(0);
  });
  it('an + Block: deny-Antwort als JSON', () => {
    const r = JSON.parse(guardrailHook(bash('git push --force'), { env: AN, instanzId: INST, bestand: () => [regel()] }));
    expect(r.hookSpecificOutput).toMatchObject({ hookEventName: 'PreToolUse', permissionDecision: 'deny' });
    expect(r.hookSpecificOutput.permissionDecisionReason).toContain('rule:no-force-push');
  });
  it('an + Warn: systemMessage; harmloser Befehl: leer', () => {
    const b = () => [regel({ severity: 'major' })];
    expect(JSON.parse(guardrailHook(bash('git push -f'), { env: AN, instanzId: INST, bestand: b })).systemMessage).toContain('guardrail');
    expect(guardrailHook(bash('git status'), { env: AN, instanzId: INST, bestand: b })).toBe('');
  });
  it('fail-open: kein Bash, keine Instanz, wirfender Bestand, leerer Befehl', () => {
    const o = { env: AN, instanzId: INST, bestand: () => [regel()] };
    expect(guardrailHook({ tool_name: 'Edit', tool_input: { file_path: 'a' } }, o)).toBe('');
    expect(guardrailHook(bash('git push -f'), { ...o, instanzId: null })).toBe('');
    expect(guardrailHook(bash('git push -f'), { ...o, bestand: () => { throw new Error('x'); } })).toBe('');
    expect(guardrailHook(bash('  '), o)).toBe('');
    expect(guardrailHook(null, o)).toBe('');
  });
  it('Bestand ohne Regeln: leer', () => {
    expect(guardrailHook(bash('git push -f'), { env: AN, instanzId: INST, bestand: () => [{ topic: 'fix:x', severity: 'minor' }] })).toBe('');
  });
});

describe('Build-vor-Push ueber das Protokoll', () => {
  function protokoll(zeilen: unknown[]): string {
    const p = join(mkdtempSync(join(tmpdir(), 'gr-')), 't.jsonl');
    writeFileSync(p, zeilen.map((z) => JSON.stringify(z)).join('\n') + '\n');
    return p;
  }
  const nutz = (id: string, command: string) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] } });
  const erg = (id: string, fehler = false) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: fehler, content: 'x' }] } });

  it('zaehlt nur erfolgreiche Befehle', () => {
    const p = protokoll([nutz('1', 'go build ./...'), erg('1', true), nutz('2', 'git status'), erg('2')]);
    expect(erfolgreicheBefehle(p)).toEqual(['git status']);
  });
  it('fehlende Datei: undefined (kein Urteil)', () => {
    expect(erfolgreicheBefehle('/gibt/es/nicht')).toBeUndefined();
    expect(erfolgreicheBefehle(undefined)).toBeUndefined();
  });
  it('warnt bei Push ohne erfolgreichen Build, schweigt danach', () => {
    const b = () => [regel({ topic: 'rule:build-before-push', severity: 'major', what_worked: 'Run go build before every push.' })];
    const ohne = protokoll([nutz('1', 'go build ./...'), erg('1', true)]);
    const mit = protokoll([nutz('1', 'go build ./...'), erg('1')]);
    expect(guardrailHook(bash('git push origin x', { transcript_path: ohne }), { env: AN, instanzId: INST, bestand: b })).toContain('guardrail');
    expect(guardrailHook(bash('git push origin x', { transcript_path: mit }), { env: AN, instanzId: INST, bestand: b })).toBe('');
  });
});

describe('Verdrahtung in den Einstellungen (opt-in)', () => {
  const pfade = { sessionStart: 's', userPromptSubmit: 'u', preToolUse: 'p', stop: 'x' };
  it('Standard: unveraendert, nur die Datei-Gruppe', () => {
    expect(buildAmbientSettingsHooks(pfade).PreToolUse).toHaveLength(1);
  });
  it('guardrails: zweite Gruppe mit Matcher Bash, gleiches Skript', () => {
    const g = buildAmbientSettingsHooks({ ...pfade, guardrails: true }).PreToolUse!;
    expect(g.map((x) => x.matcher)).toEqual(['Edit|Write|MultiEdit|NotebookEdit', 'Bash']);
    expect(g[1]!.hooks[0]!.command).toBe(g[0]!.hooks[0]!.command);
  });
  it('Merge ist idempotent und nimmt die Gruppe beim Abschalten wieder weg', () => {
    const an = mergeAmbientSettings({}, { ...pfade, guardrails: true }).settings;
    expect(mergeAmbientSettings(an, { ...pfade, guardrails: true }).changed).toBe(false);
    expect(an.hooks!.PreToolUse).toHaveLength(2);
    const aus = mergeAmbientSettings(an, pfade).settings;
    expect(aus.hooks!.PreToolUse).toHaveLength(1);
  });
});

describe('hookAntwort (ambient-hook) mit PreToolUse Bash', () => {
  const lauf = (env: Record<string, string>) => hookAntwort({
    raw: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'git push -f' }, session_id: 's' }),
    args: ['PreToolUse'],
    editor: 'claude',
    apiUrl: 'http://127.0.0.1:9',
    umfeld: { env, heim: mkdtempSync(join(tmpdir(), 'gh-')), projekt: mkdtempSync(join(tmpdir(), 'gp-')) },
    fetchFn: (() => { throw new Error('kein Netz'); }) as never,
  } as never);
  it('aus: leere Ausgabe, kein Netz', async () => {
    expect(await lauf({ CACHLY_BRAIN_INSTANCE_ID: INST })).toBe('');
  });
  it('an, aber ohne Bestand: leer (fail-open)', async () => {
    expect(await lauf({ CACHLY_PLUGINS: 'guardrails', CACHLY_BRAIN_INSTANCE_ID: INST })).toBe('');
  });
  it('an + echte Bestandsdatei: Ende-zu-Ende deny ueber hookAntwort', async () => {
    const inst = randomUUID();
    try {
      writeFileSync(bestandPfad(inst), JSON.stringify({ at: Date.now(), seit: Date.now(), lessons: [regel()] }));
      const r = JSON.parse(await lauf({ CACHLY_PLUGINS: 'guardrails', CACHLY_BRAIN_INSTANCE_ID: inst }));
      expect(r.hookSpecificOutput.permissionDecision).toBe('deny');
    } finally {
      rmSync(bestandPfad(inst), { force: true });
    }
  });
});
