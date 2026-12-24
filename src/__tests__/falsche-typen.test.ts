/**
 * Falsche Typen erreichen keinen Handler, und schon vergiftete Lektionen legen nichts mehr lahm.
 *
 * Fund (Fuzzing aller Werkzeuge, 24.12.2026): learn_from_attempts mit
 * `tags: "ops"` SPEICHERTE die Lektion, stuerzte dann beim Antworten ab, und
 * session_start scheiterte danach in jeder Sitzung ("some is not a function").
 */
import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TOOLS } from '../tools.js';
import { callToolHandler } from '../index.js';
import { bringeInForm, type WerkzeugSchema } from '../pflichtfelder.js';
import { MockRedis } from './redis-mock.js';
import { aclAttrappe, apiAttrappe } from './helfer/mitglied-attrappe.js';
import { handleBrainTool } from '../handlers/brain.js';
import { handleTeamTool } from '../handlers/team.js';
import { handleAdvancedTool } from '../handlers/advanced.js';
import { handleSyndicateTool } from '../handlers/syndicate.js';

const IID = '11111111-2222-4333-8444-555555555555';
const WERKZEUGE = TOOLS as unknown as { name: string; inputSchema: WerkzeugSchema }[];
const schema = (n: string): WerkzeugSchema => WERKZEUGE.find((w) => w.name === n)!.inputSchema;
const forme = (n: string, a: Record<string, unknown>) => bringeInForm(n, schema(n), a);

describe('bringeInForm', () => {
  it('Eindeutiges wird umgeformt, null gilt als weggelassen, Unbekanntes bleibt', () => {
    expect(forme('learn_from_attempts', {
      topic: 'a:b', tags: 'ops', commands: '["npm test","ls"]', file_paths: ['a.ts', 7], depends_on: null, context: 42, fremd: { x: 1 },
    })).toEqual({ args: { topic: 'a:b', tags: ['ops'], commands: ['npm test', 'ls'], file_paths: ['a.ts', '7'], context: '42', fremd: { x: 1 } } });
  });
  it('Text, der nur mit [ anfaengt, bleibt ein Text', () => {
    expect(forme('learn_from_attempts', { commands: '[ -f x ] && ls' })).toEqual({ args: { commands: ['[ -f x ] && ls'] } });
  });
  it('dry_run: "true" ist ein Probelauf, kein echter Lauf', () => {
    const w = WERKZEUGE.find((x) => x.inputSchema.properties?.dry_run?.type === 'boolean')!;
    expect(forme(w.name, { dry_run: 'true' })).toEqual({ args: { dry_run: true } });
    expect(forme(w.name, { dry_run: 'vielleicht' })).toHaveProperty('fehler');
  });
  it.each([
    ['tags', { a: 1 }], ['tags', [null, 1]], ['context', ['x']], ['severity', {}],
  ])('learn_from_attempts, %s = %j: klare Ablehnung', (feld, wert) => {
    const e = forme('learn_from_attempts', { [feld]: wert }) as { fehler: string };
    expect(e.fehler).toContain(`\`${feld}\` must be`);
    expect(e.fehler).toContain('Nothing was done');
  });
});

describe('alle Werkzeuge: jeder Wert hat danach den Typ aus dem Schema', () => {
  const PROBEN: unknown[] = [null, 42, -5, 1e308, '', 'x\ud83d', 'NaN', '12', true, { a: 1 }, [], [null, 1, {}], ['a']];
  it.each(WERKZEUGE.map((w) => [w.name]))('%s', (name) => {
    for (const [feld, s] of Object.entries(schema(name).properties ?? {})) for (const probe of PROBEN) {
      const e = forme(name, { [feld]: probe });
      if ('fehler' in e || !(feld in e.args)) continue;
      const w = e.args[feld];
      const passt = s.type === 'array' ? Array.isArray(w) && (s.items?.type !== 'string' || w.every((x) => typeof x === 'string'))
        : s.type === 'integer' || s.type === 'number' ? Number.isFinite(w)
          : s.type === 'object' ? typeof w === 'object' && w !== null && !Array.isArray(w) : typeof w === s.type;
      expect(passt, `${feld} (${s.type}) bekam ${JSON.stringify(probe)} und behielt ${JSON.stringify(w)}`).toBe(true);
    }
  });
});

describe('am Eingang des Servers', () => {
  const rufe = (name: string, args: unknown) => callToolHandler({ params: { name, arguments: args } });
  it('learn_from_attempts mit tags als Objekt: Absage ohne Absturz', async () => {
    const r = await rufe('learn_from_attempts', { instance_id: IID, topic: 'a:b', outcome: 'success', what_worked: 'x', tags: { a: 1 } });
    expect(r.isError).toBe(true);
    expect(r.content[0]!.text).toContain('`tags` must be a list of texts');
  });
  it('Verteiler: arguments als Liste wird abgelehnt, als JSON-Text angenommen', async () => {
    expect((await rufe('cachly_tool', { tool: 'remember_context', arguments: [1] })).content[0]!.text).toContain('must be an object');
    const r = await rufe('cachly_tool', { tool: 'remember_context', arguments: '{"key":"k"}' });
    expect(r.content[0]!.text).toContain('`content` is missing');
    expect(r.content[0]!.text).not.toContain('`key` is missing');
  });
  it('steps: ein falscher zweiter Schritt haelt auch den ersten an', async () => {
    const r = await rufe('cachly_tool', { steps: [{ tool: 'causal_trace', describe: true }, { tool: 5 }] });
    expect(r.content[0]!.text).toBe('cachly_tool step 2 needs a valid non-dispatcher "tool" name. No step was run.');
  });
});

describe('vergiftete Lektionen aus aelteren Fassungen', () => {
  const HANDLER = [handleBrainTool, handleTeamTool, handleAdvancedTool, handleSyndicateTool];
  const LESER: [string, Record<string, unknown>][] = [
    ['session_start', { focus: 'deploy web' }], ['session_start_summary', { focus: 'deploy web' }], ['smart_recall', { query: 'rollback web' }],
    ['recall_best_solution', { topic: 'deploy:web' }], ['team_recall', { topic: 'deploy' }], ['brain_search', { query: 'rollback' }],
    ['session_ping', { task: 'deploy', files_touched: ['a.ts'] }],
  ];
  it.each([['"ops"', 'ops'], ['[null,1,{}]', [null, 1, {}]], ['5', 5], ['{}', {}]])('tags, file_paths, commands, depends_on = %s: alle Leser antworten', async (_n, gift) => {
    const ordner = mkdtempSync(join(tmpdir(), 'cachly-gift-'));
    try {
      const r = new MockRedis();
      const ts = new Date().toISOString();
      await r.set('cachly:lesson:best:deploy:web', JSON.stringify({
        topic: 'deploy:web', outcome: 'success', severity: 'critical', what_worked: 'rollback web', ts, verified_at: ts, author: 'anna',
        visibility: 'team', recall_count: 1, tags: gift, file_paths: gift, commands: gift, depends_on: gift,
      }));
      const { redis } = aclAttrappe(r as object, { mitglied: false, unbekannt: 'null' });
      for (const [name, args] of LESER) {
        let text: string | null = null;
        for (const h of HANDLER) {
          text ??= await h(name, { instance_id: IID, workspace_path: ordner, ...args }, (async () => redis) as never, apiAttrappe().api as never);
        }
        expect(text, name).toBeTypeOf('string');
      }
    } finally {
      rmSync(ordner, { recursive: true, force: true });
    }
  });
});
