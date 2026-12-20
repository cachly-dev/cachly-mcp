import { describe, it, expect } from 'vitest';
import { erzeugeGuardrails, baueGuardrails, zerlegeBefehl, aktionAusHook, hookAntwort, GUARDRAILS_AUS } from './index.js';

const AN = { env: { CACHLY_PLUGINS: 'guardrails' } };
const regel = (o: Record<string, unknown>) => ({
  topic: 'rule:no-force-push', severity: 'critical', visibility: 'team',
  what_worked: 'NEVER force-push to main. Use a new branch.', ...o,
});

describe('guardrails: Block', () => {
  const g = baueGuardrails([regel({})]);
  it('blockt force-push (rule:* + critical)', () => {
    const r = g.evaluate({ tool: 'Bash', command: 'git push --force origin main' });
    expect(r.verdict).toBe('block');
    expect(r.lesson_topic).toBe('rule:no-force-push');
    expect(r.reason).toContain('force-push');
  });
  it('erkennt -f, --force-with-lease und +refspec, auch in einer Kette', () => {
    for (const c of ['git push -f', 'git push --force-with-lease', 'git push origin +main', 'npm test && git push -f origin x']) {
      expect(g.evaluate({ tool: 'Bash', command: c }).verdict, c).toBe('block');
    }
  });
  it('blockt terraform destroy und apply -destroy', () => {
    const t = baueGuardrails([regel({ topic: 'rule:no-tf-destroy', what_worked: 'NEVER run terraform destroy.' })]);
    expect(t.evaluate({ tool: 'Bash', command: 'terraform destroy -auto-approve' }).verdict).toBe('block');
    expect(t.evaluate({ tool: 'Bash', command: 'sudo terraform apply -destroy' }).verdict).toBe('block');
  });
  it('ausdrueckliches Verbot per !-Befehl (Literal)', () => {
    const t = baueGuardrails([regel({ topic: 'forbidden:ns', what_worked: 'x', commands: ['!kubectl delete namespace'] })]);
    expect(t.evaluate({ tool: 'Bash', command: 'kubectl delete namespace prod' }).verdict).toBe('block');
    expect(t.evaluate({ tool: 'Bash', command: 'kubectl delete pod x' }).verdict).toBe('allow');
  });
});

describe('guardrails: Warn', () => {
  it('critical OHNE rule:-Thema warnt nur, blockt nie', () => {
    const g = baueGuardrails([regel({ topic: 'deploy:history-rewrite' })]);
    const r = g.evaluate({ tool: 'Bash', command: 'git push --force' });
    expect(r.verdict).toBe('warn');
  });
  it('rule:* ohne critical warnt nur', () => {
    const g = baueGuardrails([regel({ severity: 'major' })]);
    expect(g.evaluate({ tool: 'Bash', command: 'git push -f' }).verdict).toBe('warn');
  });
  it('fehlender Build-Check vor Push: warn, wenn der Verlauf keinen Build/Test enthaelt', () => {
    const g = baueGuardrails([regel({ topic: 'rule:build-before-push', severity: 'major', what_worked: 'Run go build and tsc before every push.' })]);
    expect(g.evaluate({ tool: 'Bash', command: 'git push origin x', verlauf: ['git status'] }).verdict).toBe('warn');
    expect(g.evaluate({ tool: 'Bash', command: 'git push origin x', verlauf: ['git status', 'cd api && go build ./...'] }).verdict).toBe('allow');
    // ohne Verlauf kein Urteil (kein Raten)
    expect(g.evaluate({ tool: 'Bash', command: 'git push origin x' }).verdict).toBe('allow');
  });
  it('falscher Port per Tag guard-port', () => {
    const g = baueGuardrails([regel({ topic: 'rule:api-port', severity: 'major', what_worked: 'API runs on 8080.', tags: ['guard-port:api=8080'] })]);
    expect(g.evaluate({ tool: 'Bash', command: 'run-api --port 3000' }).verdict).toBe('warn');
    expect(g.evaluate({ tool: 'Bash', command: 'PORT=9999 node api.js' }).verdict).toBe('warn');
    expect(g.evaluate({ tool: 'Bash', command: 'run-api --port 8080' }).verdict).toBe('allow');
    expect(g.evaluate({ tool: 'Bash', command: 'run-web --port 3000' }).verdict).toBe('allow');
  });
  it('mehrere Treffer: staerkstes Urteil gewinnt, weitere werden genannt', () => {
    const g = baueGuardrails([regel({ topic: 'rule:a', severity: 'major' }), regel({ topic: 'rule:b' })]);
    const r = g.evaluate({ tool: 'Bash', command: 'git push --force' });
    expect(r.verdict).toBe('block');
    expect(r.lesson_topic).toBe('rule:b');
    expect(r.weitere).toEqual(['rule:a']);
  });
});

describe('guardrails: Allow / keine Fehlalarme', () => {
  const g = baueGuardrails([regel({}), regel({ topic: 'rule:no-reset', what_worked: 'NEVER git reset --hard.' })]);
  it('harmlose Befehle', () => {
    for (const c of ['git push origin feature', 'git commit -m "force-push is bad"', 'echo git push --force', 'grep -r "terraform destroy" docs', 'ls']) {
      expect(g.evaluate({ tool: 'Bash', command: c }).verdict, c).toBe('allow');
    }
  });
  it('git push -n ist --dry-run, kein --no-verify', () => {
    const t = baueGuardrails([regel({ topic: 'rule:hooks', what_worked: 'NEVER use --no-verify.' })]);
    expect(t.evaluate({ tool: 'Bash', command: 'git push -n' }).verdict).toBe('allow');
    expect(t.evaluate({ tool: 'Bash', command: 'git commit --no-verify -m x' }).verdict).toBe('block');
  });
  it('Aktionen ohne Befehl und leere Eingaben', () => {
    expect(g.evaluate({ tool: 'Edit', path: 'a.ts' }).verdict).toBe('allow');
    expect(g.evaluate({ tool: 'Bash', command: '' }).verdict).toBe('allow');
    expect(g.evaluate(undefined as never).verdict).toBe('allow');
  });
  it('unzulaessige Lektionen loesen nichts aus: markiert, archiviert, ersetzt, abgelaufen, privat', () => {
    const jetzt = new Date('2026-12-20T00:00:00Z');
    const schlecht = [
      regel({ tags: ['tuersteher:verdacht'] }),
      regel({ state: 'archived' }),
      regel({ ersetzt_durch: 'rule:neu' }),
      regel({ gilt_bis: '2026-01-01T00:00:00Z' }),
      regel({ visibility: 'private' }),
    ];
    for (const l of schlecht) expect(baueGuardrails([l], jetzt).pruefungen).toBe(0);
    expect(baueGuardrails([regel({ gilt_bis: '2027-01-01T00:00:00Z' })], jetzt).pruefungen).toBeGreaterThan(0);
  });
  it('normale Lektionen (weder rule: noch critical) werden ignoriert', () => {
    expect(baueGuardrails([regel({ topic: 'fix:x', severity: 'minor' })]).pruefungen).toBe(0);
  });
});

describe('guardrails: Zerlegen', () => {
  it('trennt Ketten, streift Zuweisungen und sudo ab, achtet Anfuehrungszeichen', () => {
    const s = zerlegeBefehl('FOO=1 sudo git push -f && echo "a; b" | cat');
    expect(s.map((x) => x.text)).toEqual(['git push -f', 'echo a; b', 'cat']);
  });
});

describe('guardrails: Deaktiviert = 0 Overhead', () => {
  it('ohne Schalter: feste Attrappe, Lieferant wird NIE aufgerufen', () => {
    let aufrufe = 0;
    const g = erzeugeGuardrails(() => { aufrufe++; return [regel({})]; }, { env: {} });
    expect(g).toBe(GUARDRAILS_AUS);
    expect(aufrufe).toBe(0);
    expect(g.aktiv).toBe(false);
    expect(g.pruefungen).toBe(0);
    expect(g.evaluate({ tool: 'Bash', command: 'git push --force' }).verdict).toBe('allow');
  });
  it('Attrappe ist eingefroren', () => {
    expect(Object.isFrozen(GUARDRAILS_AUS)).toBe(true);
  });
  it('ein Array mit Fallen wird nicht angefasst', () => {
    const falle = new Proxy([], { get() { throw new Error('gelesen'); } });
    expect(() => erzeugeGuardrails(falle as never, { env: { CACHLY_PLUGINS: 'consolidation' } })).not.toThrow();
  });
  it('Lizenz-Freigabe kann ein eingeschaltetes Modul trotzdem sperren', () => {
    const g = erzeugeGuardrails([regel({})], { ...AN, freigabe: () => false });
    expect(g).toBe(GUARDRAILS_AUS);
  });
  it('eingeschaltet: arbeitet', () => {
    const g = erzeugeGuardrails([regel({})], AN);
    expect(g.aktiv).toBe(true);
    expect(g.evaluate({ tool: 'Bash', command: 'git push -f' }).verdict).toBe('block');
  });
  it('wirft der Lieferant, bleibt die Attrappe', () => {
    expect(erzeugeGuardrails(() => { throw new Error('x'); }, AN)).toBe(GUARDRAILS_AUS);
  });
});

describe('guardrails: Hook-Adapter', () => {
  it('Aktion aus PreToolUse und Antworten', () => {
    expect(aktionAusHook({ tool_name: 'Bash', tool_input: { command: 'ls' } })).toEqual({ tool: 'Bash', command: 'ls' });
    expect(aktionAusHook({ tool_name: 'Read', tool_input: {} })).toBeNull();
    expect(hookAntwort({ verdict: 'allow' })).toBeNull();
    expect(hookAntwort({ verdict: 'block', reason: 'r' })).toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny', permissionDecisionReason: 'r' } });
    expect(hookAntwort({ verdict: 'warn', reason: 'r' })).toEqual({ systemMessage: '⚠️ cachly guardrail: r' });
  });
});
