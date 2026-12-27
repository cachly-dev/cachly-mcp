// team-pack: Paket erzeugen, --check meldet genau die Abweichung (Exit 0 synchron, 1 Abweichung, 2 nicht pruefbar).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { vonRohLektion, type ExportLesson } from '../brain-export.js';
import type { PromptEintrag } from '../prompts-ausliefern.js';
import { PAKET_DATEI, teamPaketKommando, type TeamPaket, type TeamPaketDeps } from '../team-paket.js';

const ID = '11111111-1111-4111-8111-111111111111';
const GEHEIM = `ghp_${'a1B2'.repeat(10)}`;

const lektion = (topic: string, mehr: Record<string, unknown> = {}): ExportLesson =>
  vonRohLektion({ topic, outcome: 'success', what_worked: `fix for ${topic}`, ts: '2026-12-01T00:00:00Z', ...mehr })!;
const skill = (name: string, ebene: string, inhalt = 'Do it.'): PromptEintrag =>
  ({ name, titel: name, beschreibung: name, art: 'skill', ebene, version: 1, inhalt });

let dir: string;
let brain: { lektionen: ExportLesson[]; regeln: Array<Record<string, string>>; skills: PromptEintrag[] };
let zeilen: string[];

function deps(mehr: Partial<TeamPaketDeps> = {}): TeamPaketDeps {
  return {
    instanz: ID, heute: '2026-12-22',
    holeLektionen: async () => brain.lektionen,
    holeRegeln: async () => ({ rules: brain.regeln }),
    holeSkills: async () => brain.skills,
    mcpEnv: (id) => ({ CACHLY_BRAIN_INSTANCE_ID: id }),
    log: (z) => { zeilen.push(z); },
    ...mehr,
  };
}
async function lauf(args: string[] = [], mehr: Partial<TeamPaketDeps> = {}): Promise<{ code: number; text: string }> {
  zeilen = [];
  const code = await teamPaketKommando(['--out', dir, ...args], deps(mehr));
  return { code, text: zeilen.join('\n') };
}
const pfad = (...t: string[]): string => join(dir, ...t);
const lies = (...t: string[]): string => readFileSync(pfad(...t), 'utf8');
const abweichungen = (text: string): string[] => text.split('\n').filter((z) => /^ {5}\[/.test(z)).map((z) => z.trim());

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'team-paket-'));
  brain = {
    lektionen: [lektion('billing:a'), lektion('billing:b')],
    regeln: [{ id: 'r2', category: 'code', title: 'Tests first', text: 'Write a test.' }, { id: 'r1', category: 'security', title: 'No keys', text: `Never commit ${GEHEIM}` }],
    skills: [skill('release', 'org'), skill('my-notes', 'person')],
  };
});
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

describe('team-pack: erzeugen', () => {
  it('schreibt Paket, Skills, Hooks und MCP-Eintrag; danach ist --check gruen', async () => {
    expect((await lauf()).code).toBe(0);
    const p = JSON.parse(lies(PAKET_DATEI)) as TeamPaket;
    expect(p.rules.map((r) => r.id)).toEqual(['r1', 'r2']);
    expect(p.skills.items.map((s) => `${s.source}:${s.name}`)).toEqual(['lessons:cachly-billing', 'dashboard:cachly-skill-release']);
    expect(Object.keys(p.hooks.settings).sort()).toEqual(['PreCompact', 'PreToolUse', 'SessionStart', 'Stop', 'UserPromptSubmit']);
    expect(Object.keys(p.hooks.files)).toHaveLength(5);
    expect(JSON.parse(lies('.mcp.json')).mcpServers.cachly.env).toEqual({ CACHLY_BRAIN_INSTANCE_ID: ID });
    const { code, text } = await lauf(['--check']);
    expect(text).toContain('in sync');
    expect(code).toBe(0);
  });
  it('gleicher Stand ergibt dieselbe Datei; kein Geheimnis und kein persoenlicher Skill darin', async () => {
    await lauf();
    const erst = lies(PAKET_DATEI);
    const { text } = await lauf();
    expect(text).toContain('unchanged');
    expect(lies(PAKET_DATEI)).toBe(erst);
    expect(erst).not.toContain(GEHEIM);
    expect(erst).not.toContain('my-notes');
  });
  it('fremde Hooks, fremde MCP-Server und persoenliche Skills bleiben und sind keine Abweichung', async () => {
    mkdirSync(pfad('.claude', 'skills', 'cachly-skill-my-notes'), { recursive: true });
    const eigener = '<!-- generated-by: cachly prompts sync | source: dashboard | level: person | version: 1 -->\nmine\n';
    writeFileSync(pfad('.claude', 'skills', 'cachly-skill-my-notes', 'SKILL.md'), eigener);
    const fremd = { hooks: [{ type: 'command', command: 'echo hi' }] };
    writeFileSync(pfad('.claude', 'settings.json'), JSON.stringify({ hooks: { Stop: [fremd] } }));
    writeFileSync(pfad('.mcp.json'), JSON.stringify({ mcpServers: { andere: { command: 'x' } } }));
    expect((await lauf()).code).toBe(0);
    expect(lies('.claude', 'skills', 'cachly-skill-my-notes', 'SKILL.md')).toBe(eigener);
    const s = JSON.parse(lies('.claude', 'settings.json'));
    expect(s.hooks.Stop[0]).toEqual(fremd);
    expect(JSON.parse(lies('.mcp.json')).mcpServers.andere).toEqual({ command: 'x' });
    // Reihenfolge der Gruppen ist egal.
    s.hooks.Stop.reverse();
    writeFileSync(pfad('.claude', 'settings.json'), JSON.stringify(s));
    expect((await lauf(['--check'])).code).toBe(0);
  });
  it('faellt ein Abruf aus, wird nichts geschrieben', async () => {
    const { code, text } = await lauf([], { holeSkills: async () => { throw new Error('prompts HTTP 500'); } });
    expect(code).toBe(1);
    expect(text).toContain('prompts HTTP 500');
    expect(existsSync(pfad(PAKET_DATEI))).toBe(false);
    expect(existsSync(pfad('.claude'))).toBe(false);
  });
  it('unlesbare settings.json bleibt, wie sie ist, und es entsteht kein Paket', async () => {
    mkdirSync(pfad('.claude'));
    writeFileSync(pfad('.claude', 'settings.json'), '{ // mine\n}');
    expect((await lauf()).code).toBe(1);
    expect(lies('.claude', 'settings.json')).toBe('{ // mine\n}');
    expect(existsSync(pfad(PAKET_DATEI))).toBe(false);
  });
  it('eine handgeschriebene SKILL.md wird nicht ueberschrieben, aber gemeldet', async () => {
    mkdirSync(pfad('.claude', 'skills', 'cachly-billing'), { recursive: true });
    writeFileSync(pfad('.claude', 'skills', 'cachly-billing', 'SKILL.md'), 'by hand');
    const { code, text } = await lauf();
    expect(code).toBe(1);
    expect(text).toContain('hand-written');
    expect(lies('.claude', 'skills', 'cachly-billing', 'SKILL.md')).toBe('by hand');
  });
});

describe('team-pack --check: Abweichung zum Brain', () => {
  it('nennt neue, geaenderte und entfallene Regeln und Skills einzeln', async () => {
    await lauf();
    brain.regeln = [{ id: 'r2', category: 'code', title: 'Tests first', text: 'Write two tests.' }, { id: 'r3', category: 'code', title: 'Small PRs', text: 'x' }];
    brain.lektionen = [lektion('billing:a'), lektion('billing:b', { what_worked: 'new way' }), lektion('deploy:a'), lektion('deploy:b')];
    brain.skills = [];
    const { code, text } = await lauf(['--check']);
    expect(code).toBe(1);
    expect(abweichungen(text)).toEqual([
      '[rules] "Tests first" changed in the Brain (text)',
      '[rules] "Small PRs" is new in the Brain',
      '[rules] "No keys" is no longer in the Brain',
      '[skills] cachly-billing changed in the Brain',
      '[skills] cachly-deploy is new in the Brain',
      '[skills] cachly-skill-release is no longer in the Brain',
    ]);
  });
});

describe('team-pack --check: Abweichung der Dateien', () => {
  const aendereJson = (teile: string[], f: (d: any) => void): void => { // eslint-disable-line @typescript-eslint/no-explicit-any
    const d = JSON.parse(lies(...teile)); f(d); writeFileSync(pfad(...teile), JSON.stringify(d));
  };
  const SKILL = ['.claude', 'skills', 'cachly-billing', 'SKILL.md'];
  const faelle: Array<[string, () => void, string]> = [
    ['Skill geaendert', () => writeFileSync(pfad(...SKILL), lies(...SKILL) + 'x'), '[skills] .claude/skills/cachly-billing/SKILL.md differs from the pack'],
    ['Skill fehlt', () => rmSync(pfad(...SKILL)), '[skills] .claude/skills/cachly-billing/SKILL.md is missing'],
    ['Skill zu viel', () => { mkdirSync(pfad('.claude', 'skills', 'cachly-alt')); writeFileSync(pfad('.claude', 'skills', 'cachly-alt', 'SKILL.md'), lies(...SKILL)); }, '[skills] .claude/skills/cachly-alt/SKILL.md is not part of the pack'],
    ['Hook-Skript geaendert', () => writeFileSync(pfad('.claude', 'hooks', 'cachly-ambient-stop.mjs'), '//'), '[hooks] .claude/hooks/cachly-ambient-stop.mjs differs from the pack'],
    ['Hook abgeklemmt', () => aendereJson(['.claude', 'settings.json'], (d) => { delete d.hooks.Stop; }), '[hooks] .claude/settings.json: the Stop hook is missing'],
    ['Hook verstellt', () => aendereJson(['.claude', 'settings.json'], (d) => { d.hooks.Stop[0].hooks[0].timeout = 1; }), '[hooks] .claude/settings.json: the Stop hook differs from the pack'],
    ['MCP-Datei fehlt', () => rmSync(pfad('.mcp.json')), '[mcp] .mcp.json is missing'],
    ['MCP-Eintrag fehlt', () => aendereJson(['.mcp.json'], (d) => { delete d.mcpServers.cachly; }), '[mcp] .mcp.json: the server "cachly" is missing'],
    ['anderes Brain', () => aendereJson(['.mcp.json'], (d) => { d.mcpServers.cachly.env.CACHLY_BRAIN_INSTANCE_ID = 'x'; }), '[mcp] .mcp.json: CACHLY_BRAIN_INSTANCE_ID differs from the pack'],
    ['feste Version', () => aendereJson(['.mcp.json'], (d) => { d.mcpServers.cachly.args = ['-y', '@cachly-dev/mcp-server@0.1.0']; }), '[mcp] .mcp.json: starts @cachly-dev/mcp-server@0.1.0 instead of @cachly-dev/mcp-server@latest'],
    ['Schluessel im Klartext', () => aendereJson(['.mcp.json'], (d) => { d.mcpServers.cachly.env.CACHLY_JWT = 'cky_live_x'; }), '[mcp] .mcp.json: CACHLY_JWT holds a key in plain text; keys do not belong in a team file'],
  ];
  it.each(faelle)('%s: Exit 1 und genau diese eine Meldung', async (_name, tat, meldung) => {
    await lauf();
    tat();
    const { code, text } = await lauf(['--check']);
    expect(abweichungen(text)).toEqual([meldung]);
    expect(code).toBe(1);
    expect(text).not.toContain('cky_live_x');
    // Der zweite Lauf ohne --check stellt den Stand wieder her.
    expect((await lauf()).code).toBe(0);
    expect((await lauf(['--check'])).code).toBe(0);
  });
  it('CRLF-Checkout und der Windows-Starter sind keine Abweichung', async () => {
    await lauf();
    writeFileSync(pfad(...SKILL), lies(...SKILL).replace(/\n/g, '\r\n'));
    aendereJson(['.mcp.json'], (d) => { d.mcpServers.cachly.command = 'cmd'; d.mcpServers.cachly.args.unshift('/c', 'npx'); });
    expect((await lauf(['--check'])).code).toBe(0);
  });
});

describe('team-pack --check: nicht pruefbar ist weder synchron noch Abweichung', () => {
  it('kein Paket, kaputtes Paket, Pfad nach draussen, Brain nicht erreichbar: Exit 2', async () => {
    expect((await lauf(['--check'])).code).toBe(2);
    await lauf();
    expect((await lauf(['--check'], { holeRegeln: async () => ({ error: 'x' }) })).code).toBe(2);
    expect((await lauf(['--check'], { holeLektionen: async () => { throw new Error('export HTTP 500'); } })).code).toBe(2);
    const gut = lies(PAKET_DATEI);
    const p = JSON.parse(gut) as TeamPaket;
    p.hooks.files = { '../../etc/passwd': 'x' };
    writeFileSync(pfad(PAKET_DATEI), JSON.stringify(p));
    expect((await lauf(['--check'])).text).toContain('"hooks" is not valid');
    writeFileSync(pfad(PAKET_DATEI), '{');
    expect((await lauf(['--check'])).code).toBe(2);
  });
  it('das Paket nennt sein Brain: CI ohne Instanz geht, ein anderer Schalter nicht', async () => {
    await lauf();
    const gefragt: string[] = [];
    const { code } = await lauf(['--check'], { instanz: '', holeLektionen: async (id) => { gefragt.push(id); return brain.lektionen; } });
    expect(code).toBe(0);
    expect(gefragt).toEqual([ID]);
    expect((await lauf(['--check'], { instanz: 'anders', instanzAusFlag: true })).code).toBe(2);
  });
});
