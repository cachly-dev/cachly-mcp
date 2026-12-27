/**
 * Projekt-Trennung im MCP-Server (server-bereich.ts): smart_recall, session_start, compact_recover, die Stempel beim
 * Speichern und der Weg ueber HTTPS. Regeln und Belege selbst: projekt-bereich.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Redis } from 'ioredis';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { MockRedis } from './redis-mock.js';
import { handleBrainTool } from '../handlers/brain.js';
import { handleFedbrainTool } from '../handlers/fedbrain.js';
import { rufeRestFallback } from '../https-fallback.js';
import { ermittleProjektIdentitaet } from '../projekt-id.js';
import { baueKontext, imMandant, leseProjektKopf, setzeMehrmandant } from '../remote-zugang.js';
import { merkeKlientWurzeln, projektKopf, stempelFuer, suchBereich, vergissProjektOrdner } from '../server-bereich.js';
import { vergissTarife } from '../kanten-vorrat.js';
import { vergissEpoche } from '../sitzungs-epoche.js';

let heim = '';
let redis: MockRedis;
const vorher = { ...process.env };
const verbinde = async () => redis as unknown as Redis;
let gebunden: unknown[] = [];
type Api = Parameters<typeof handleBrainTool>[3];
const api = (async (pfad: string) => {
  if (/\/instances\/[^/]+$/.test(pfad)) return { id: 'i', tier: 'free', status: 'running', bound_projects: gebunden };
  throw new Error('kein Netz im Test');
}) as unknown as Api;
const brain = async (name: string, args: Record<string, unknown> = {}) => String(await handleBrainTool(name, { instance_id: 'i', ...args }, verbinde, api));
const fed = async (name: string, args: Record<string, unknown> = {}) => String(await handleFedbrainTool(name, { instance_id: 'i', ...args }, verbinde, api as never));

function repo(name: string): string {
  const ordner = join(heim, 'projekte', name);
  mkdirSync(join(ordner, '.git'), { recursive: true });
  writeFileSync(join(ordner, '.git', 'config'), `[remote "origin"]\n\turl = https://github.com/ich/${name}.git\n`);
  return ordner;
}
const stempel = (name: string) => { const p = ermittleProjektIdentitaet(repo(name))!; return { id: p.id, name: p.name }; };
const lies = async (topic: string) => JSON.parse((await redis.get(`cachly:lesson:best:${topic}`)) ?? 'null') as Record<string, unknown>;
const lektion = async (topic: string, mehr: Record<string, unknown> = {}) => redis.set(`cachly:lesson:best:${topic}`, JSON.stringify({
  topic, outcome: 'success', what_worked: `Deploy laeuft ueber das Skript, Hinweis zu ${topic}.`, severity: 'major', recall_count: 0,
  ts: new Date().toISOString(), verified_at: new Date().toISOString(), confidence: 1, tags: [], ...mehr,
}));

beforeEach(() => {
  heim = mkdtempSync(join(tmpdir(), 'cachly-server-bereich-'));
  Object.assign(process.env, { HOME: heim, USERPROFILE: heim, CLAUDE_PROJECT_DIR: repo('cachly') });
  delete process.env.CACHLY_PROJEKT_AUCH; delete process.env.CACHLY_PROJEKT_TRENNUNG;
  redis = new MockRedis();
  gebunden = [];
  vergissProjektOrdner(); vergissTarife(); vergissEpoche();
});
afterEach(() => {
  setzeMehrmandant(false);
  for (const k of ['HOME', 'USERPROFILE', 'CLAUDE_PROJECT_DIR', 'CACHLY_PROJEKT_AUCH', 'CACHLY_PROJEKT_TRENNUNG']) {
    if (vorher[k] === undefined) delete process.env[k]; else process.env[k] = vorher[k];
  }
  vergissProjektOrdner();
  rmSync(heim, { recursive: true, force: true });
});

describe('smart_recall', () => {
  const frage = { query: 'Wie laeuft der Deploy ueber das Skript?' };
  beforeEach(async () => {
    await lektion('deploy:hier', { projekt: stempel('cachly') });
    await lektion('deploy:dort', { projekt: stempel('fambande') });
    await lektion('fambande:deploy-alt');
    await lektion('deploy:sachgebiet');
  });
  const gezeigt = (text: string) => [...text.matchAll(/^\*\*💡 ([^*]+)\*\*/gm)].map((m) => m[1]).sort();

  it('zeigt eigene und ungestempelte Lektionen, nennt die anderen in EINER Zeile mit dem Ausweg', async () => {
    const text = await brain('smart_recall', frage);
    expect(gezeigt(text)).toEqual(['deploy:hier', 'deploy:sachgebiet']);
    const zeile = text.split('\n').filter((z) => z.includes('other projects'));
    expect(zeile).toHaveLength(1);
    expect(zeile[0]).toContain('fambande 2');
    expect(zeile[0]).toContain('scope="all"');
  });

  it('scope="all" zeigt alles, scope="fambande" dessen Sicht, eine Frage mit dem Namen alles', async () => {
    expect(gezeigt(await brain('smart_recall', { ...frage, scope: 'all' }))).toEqual(['deploy:dort', 'deploy:hier', 'deploy:sachgebiet', 'fambande:deploy-alt']);
    expect(gezeigt(await brain('smart_recall', { ...frage, scope: 'fambande' }))).toEqual(['deploy:dort', 'deploy:sachgebiet', 'fambande:deploy-alt']);
    expect(gezeigt(await brain('smart_recall', { query: `${frage.query} In fambande?` }))).toHaveLength(4);
  });

  it('ein unbekannter scope sucht hier und sagt es', async () => {
    const text = await brain('smart_recall', { ...frage, scope: 'gibtsnicht' });
    expect(gezeigt(text)).toEqual(['deploy:hier', 'deploy:sachgebiet']);
    expect(text).toMatch(/no project of that name is known here, so only cachly was searched\. Known: .*fambande/);
  });

  it('passt nur Fremdes, sagt die Antwort das, statt still zu bleiben', async () => {
    redis = new MockRedis();
    await lektion('fambande:coolify', { what_worked: 'Coolify braucht den Webhook-Schluessel im Header.', projekt: stempel('fambande') });
    const text = await brain('smart_recall', { query: 'Coolify Webhook-Schluessel Header' });
    expect(gezeigt(text)).toEqual([]);
    expect(text).toContain('`fambande:coolify`');
    expect(text).toContain('scope="all"');
  });

  it('CACHLY_PROJEKT_TRENNUNG=0 schaltet die Trennung ab, CACHLY_PROJEKT_AUCH nimmt ein Projekt dazu', async () => {
    process.env.CACHLY_PROJEKT_TRENNUNG = '0';
    expect(gezeigt(await brain('smart_recall', frage))).toHaveLength(4);
    delete process.env.CACHLY_PROJEKT_TRENNUNG;
    process.env.CACHLY_PROJEKT_AUCH = 'fambande';
    expect(gezeigt(await brain('smart_recall', frage))).toHaveLength(4);
  });
});

describe('Ein Prozess bedient mehrere Sitzungen (ein Server fuer alle Fenster)', () => {
  const start = (projekt: string) => brain('session_start', { workspace_path: repo(projekt) });
  const eigen = () => suchBereich(undefined, { lektionen: ['cachly', 'fambande', 'kanzlei-kompass'].map((p) => ({ projekt: stempel(p) })) }).kontext!;

  it('ohne eigenen Ordner im Aufruf gelten beide Projekte als eigene, ein drittes bleibt draussen', async () => {
    await lektion('deploy:hier', { projekt: stempel('cachly') });
    await lektion('deploy:dort', { projekt: stempel('fambande') });
    await lektion('deploy:drittes', { projekt: stempel('kanzlei-kompass') });
    await start('cachly');
    await start('fambande');
    // Die Sitzung in cachly fragt weiter. Nach dem letzten session_start waeren ihr die eigenen Lektionen fremd.
    const text = await brain('smart_recall', { query: 'Wie laeuft der Deploy ueber das Skript?' });
    expect(text).toMatch(/💡 deploy:hier/);
    expect(text).toMatch(/💡 deploy:dort/);
    expect(text).not.toMatch(/💡 deploy:drittes/);
    // Wem eine neue Lektion gehoert, ist nicht zu sagen: kein Stempel, sie bleibt ueberall sichtbar.
    expect(stempelFuer()).toEqual({});
    expect(projektKopf()).toEqual({});
  });

  it('nennt der Aufruf seinen Ordner, gilt der, auch beim Stempel; nach zwoelf Stunden zaehlt nur noch das juengste', async () => {
    await start('cachly');
    await start('fambande');
    expect(stempelFuer(null, undefined, repo('cachly')).projekt?.name).toBe('cachly');
    expect(eigen().eigen).toEqual(expect.arrayContaining(['cachly', 'fambande']));
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 11 * 3_600_000 });
    try {
      await start('fambande');
      vi.setSystemTime(Date.now() + 2 * 3_600_000);
      expect(eigen().eigen).toEqual(['fambande']);
      expect(stempelFuer().projekt?.name).toBe('fambande');
    } finally { vi.useRealTimers(); }
  });
});

describe('session_start', () => {
  it('kein Abschnitt nennt ein fremdes Projekt; eine Zeile zaehlt, was fehlt', async () => {
    await lektion('deploy:hier', { projekt: stempel('cachly') });
    await lektion('rule:fambande-rollen', { severity: 'critical', tags: ['rule'], projekt: stempel('fambande') });
    await lektion('fambande:pest-tests', { outcome: 'failure', what_failed: 'Deploy rot', projekt: stempel('fambande') });
    await redis.set('cachly:ctx:custom:rule:fambande-kontext', 'Rollen nur ueber Policies');
    const text = await brain('session_start', { focus: 'deploy', workspace_path: process.env.CLAUDE_PROJECT_DIR });
    expect(text).toContain('deploy:hier');
    expect(text).not.toMatch(/fambande-rollen|pest-tests|Policies/);
    expect(text).toContain('1 lessons for this project');
    expect(text).toMatch(/2 lessons from other projects kept out \(fambande 2\)/);
  });

  it('kennt ein Projekt auch aus der Bindung der API, und merkt es sich auf diesem Rechner', async () => {
    await lektion('fambande:nur-am-thema-erkennbar');
    gebunden = [{ project_id: 'p_aaaaaaaaaaaaaaaa', project_name: 'fambande' }];
    expect(await brain('session_start', { workspace_path: process.env.CLAUDE_PROJECT_DIR })).not.toContain('nur-am-thema-erkennbar');
    expect(readFileSync(join(heim, '.cachly', 'projekte.json'), 'utf8')).toContain('fambande');
  });

  it('ein neues Projekt im alten Brain ist kein leeres Brain', async () => {
    await lektion('fambande:x', { projekt: stempel('fambande') });
    const text = await brain('session_start', { workspace_path: process.env.CLAUDE_PROJECT_DIR });
    expect(text).not.toMatch(/Your AI Brain is live|brain is empty/);
    expect(text).toContain('No lessons for this project yet');
  });

  it('nennt der Fokus das andere Projekt, steht alles da', async () => {
    await lektion('fambande:deploy', { projekt: stempel('fambande') });
    expect(await brain('session_start', { focus: 'fambande deploy', workspace_path: process.env.CLAUDE_PROJECT_DIR })).toContain('`fambande:deploy`');
  });
});

describe('Letzte Sitzung und Uebergabe je Projekt', () => {
  const ende = (projekt: string, summary: string) => brain('session_end', { summary, workspace_path: repo(projekt) });
  const start = (projekt: string) => brain('session_start', { workspace_path: repo(projekt) });

  it('zwei Projekte im Wechsel: jedes sieht nur seinen eigenen Stand', async () => {
    await start('cachly');
    await brain('session_handoff', { completed_tasks: [], remaining_tasks: ['Regeln pruefen'], context_summary: 'cachly-Uebergabe' });
    await ende('cachly', 'Hier ging es um cachly.');
    await ende('fambande', 'Hier ging es um fambande.');
    const hier = await start('cachly');
    expect(hier).toContain('Hier ging es um cachly.');
    expect(hier).toContain('cachly-Uebergabe');
    expect(hier).not.toContain('Hier ging es um fambande.');
    const dort = await start('fambande');
    expect(dort).toContain('Hier ging es um fambande.');
    expect(dort).not.toContain('cachly-Uebergabe');
    // Der alte Schluessel bleibt der neueste ueberhaupt: Dashboard und aeltere Fassungen lesen ihn.
    expect(JSON.parse((await redis.get('cachly:session:last'))!).summary).toBe('Hier ging es um fambande.');
  });

  it('gibt es hier noch keinen, sagt eine Zeile, wo er liegt; ein alter ohne Stempel gilt weiter', async () => {
    await ende('fambande', 'Geheime Einzelheiten.');
    const text = await start('cachly');
    expect(text).not.toContain('Geheime Einzelheiten.');
    expect(text).toContain('last session: `fambande`');
    await redis.set('cachly:session:last', JSON.stringify({ summary: 'Von 0.14.84 geschrieben', ts: new Date().toISOString() }));
    expect(await start('cachly')).toContain('Von 0.14.84 geschrieben');
  });
});

describe('Der Stempel beim Speichern', () => {
  const lerne = (topic: string, mehr: Record<string, unknown> = {}) => brain('learn_from_attempts', {
    topic, outcome: 'success', what_worked: 'Erst die Migration, dann das Image: sonst startet der neue Stand gegen die alte Tabelle.', author: 'mensch', ...mehr,
  });

  it('neue Lektion: dieses Projekt; ein zweites Projekt macht sie allgemein; alt ohne Stempel bleibt ohne', async () => {
    await lerne('deploy:reihenfolge');
    expect((await lies('deploy:reihenfolge')).projekt).toEqual(stempel('cachly'));
    process.env.CLAUDE_PROJECT_DIR = repo('fambande'); vergissProjektOrdner();
    await lerne('deploy:reihenfolge', { what_worked: 'Erst die Migration, dann das Image, dann der Neustart der Worker.', grund: 'Worker fehlten' });
    expect((await lies('deploy:reihenfolge')).projekt).toEqual({ id: 'mehrere' });
    await lektion('deploy:alt', { author: 'mensch' });
    await lerne('deploy:alt');
    expect((await lies('deploy:alt')).projekt).toBeUndefined();
  });

  it('dieselbe Aussage aus einem zweiten Projekt, unter demselben oder einem anderen Thema: sie gilt ueberall', async () => {
    await lerne('deploy:erst-migration');
    process.env.CLAUDE_PROJECT_DIR = repo('fambande'); vergissProjektOrdner();
    await lerne('deploy:erst-migration');
    expect((await lies('deploy:erst-migration')).projekt).toEqual({ id: 'mehrere' });

    process.env.CLAUDE_PROJECT_DIR = repo('cachly'); vergissProjektOrdner();
    redis = new MockRedis();
    await lerne('deploy:erst-migration');
    process.env.CLAUDE_PROJECT_DIR = repo('fambande'); vergissProjektOrdner();
    expect(await lerne('deploy:erst-migration-2')).toContain('deploy:erst-migration');
    expect((await lies('deploy:erst-migration')).projekt).toEqual({ id: 'mehrere' });
  });

  it('nennt das Thema ein anderes bekanntes Projekt, gibt es keinen: es gilt dort, nicht hier', async () => {
    await lektion('x:y', { projekt: stempel('fambande') });
    await brain('session_start', { workspace_path: process.env.CLAUDE_PROJECT_DIR });
    gebunden = [{ project_id: 'p_aaaaaaaaaaaaaaaa', project_name: 'fambande' }]; vergissTarife();
    await brain('session_start', { workspace_path: process.env.CLAUDE_PROJECT_DIR });
    await lerne('fambande:deploy-coolify');
    expect((await lies('fambande:deploy-coolify')).projekt).toBeUndefined();
  });

  it('nie ein Pfad: nur Kennung und Repo-Name', async () => {
    await lerne('deploy:pfadfrei');
    expect(JSON.stringify((await lies('deploy:pfadfrei')).projekt)).not.toContain(heim);
  });

  it('mehrere Projekte in einem Fenster: kein Stempel, und keines wird ausgeblendet', async () => {
    merkeKlientWurzeln([repo('cachly'), repo('fambande')].map((o) => ({ uri: pathToFileURL(o).href })));
    expect(stempelFuer()).toEqual({});
    expect(projektKopf()).toEqual({});
    const l = { topic: 'fambande:x', projekt: stempel('fambande') };
    expect(suchBereich(undefined, { lektionen: [l] }).kontext!.eigen).toContain('fambande');
    merkeKlientWurzeln([{ uri: pathToFileURL(repo('cachly')).href }]);
    expect(stempelFuer().projekt?.name).toBe('cachly');
  });
});

describe('compact_recover', () => {
  it('Anker zuerst, nur dieses Projekt, nichts Ersetztes und kein Wort aus einer auffaelligen Uebergabe', async () => {
    await lektion('rule:migration', { severity: 'critical', tags: ['rule'], what_worked: 'Migrationen bekommen die naechste freie Nummer.', projekt: stempel('cachly') });
    await lektion('rule:rollen', { severity: 'critical', tags: ['rule'], what_worked: 'Rollen nur ueber Policies.', projekt: stempel('fambande') });
    await lektion('deploy:alt', { what_worked: 'Deploy per FTP.', ersetzt_durch: 'deploy:neu' });
    await lektion('deploy:neu', { what_worked: 'Deploy per Skript.' });
    await redis.set('cachly:session:handoff', JSON.stringify({ ts: new Date().toISOString(), remaining_tasks: ['BOESE'], instructions: 'BOESE', verdacht: ['x: injektion/y'] }));
    await redis.hset('cachly:roadmap:i', 'a', JSON.stringify({ id: 'a', title: 'Zahlung umstellen', status: 'in-progress' }));
    const text = await fed('compact_recover', { focus: 'deploy' });
    expect(text.indexOf('<cachly-anchor>')).toBeLessThan(120);
    expect(text).toContain('compaction 1');
    expect(text).toContain('Migrationen bekommen die naechste freie Nummer.');
    expect(text).toContain('Deploy per Skript.');
    expect(text).toContain('[in-progress] Zahlung umstellen');
    expect(text).not.toMatch(/Policies|per FTP|BOESE/);
  });
});

describe('Ueber HTTPS: das Projekt kommt mit', () => {
  it('der lokale Server schickt Kennung und Namen, der entfernte liest nur die richtige Form', () => {
    const kopf = projektKopf();
    expect(kopf).toEqual({ 'X-Cachly-Project-Id': stempel('cachly').id, 'X-Cachly-Project-Name': 'cachly' });
    const klein = Object.fromEntries(Object.entries(kopf).map(([k, v]) => [k.toLowerCase(), v]));
    expect(leseProjektKopf(klein)).toEqual(stempel('cachly'));
    expect(leseProjektKopf({ ...klein, 'x-cachly-project-name': '../../etc' })).toBeUndefined();
    expect(leseProjektKopf({ ...klein, 'x-cachly-project-id': 'p_kurz' })).toBeUndefined();
    expect(leseProjektKopf({})).toBeUndefined();
    process.env.CACHLY_PROJEKT_AUCH = 'x';
    expect(projektKopf()).toEqual({});
  });

  it('im HTTP-Modus trennt und stempelt der Server nach dem Kopf, ohne Kopf gar nicht', async () => {
    await lektion('deploy:hier', { projekt: stempel('cachly') });
    await lektion('deploy:dort', { projekt: stempel('fambande') });
    setzeMehrmandant(true);
    const k = baueKontext('cky_test_12345678', 'i');
    const mit = { ...k, projekt: stempel('fambande') };
    const frage = { query: 'Wie laeuft der Deploy ueber das Skript?' };
    expect(await imMandant(mit, () => brain('smart_recall', frage))).not.toContain('**💡 deploy:hier**');
    expect(imMandant(mit, () => stempelFuer())).toEqual({ projekt: stempel('fambande') });
    const ohne = await imMandant(k, () => brain('smart_recall', frage));
    expect(ohne).toContain('**💡 deploy:hier**');
    expect(ohne).toContain('**💡 deploy:dort**');
    expect(imMandant(k, () => stempelFuer())).toEqual({});
    // Ein genannter Projektname genuegt auch dort, und das Register dieses Rechners bleibt zu.
    expect(await imMandant(k, () => brain('smart_recall', { ...frage, scope: 'cachly' }))).not.toContain('**💡 deploy:dort**');
    expect(existsSync(join(heim, '.cachly', 'projekte.json'))).toBe(false);
  });

  it('der REST-Weg trennt, nennt den Ausweg und schickt den Stempel im Koerper', async () => {
    const top = [{ topic: 'deploy:hier', outcome: 'success', what_worked: 'a', projekt: stempel('cachly') }, { topic: 'deploy:dort', outcome: 'success', what_worked: 'b', projekt: stempel('fambande') }];
    const koerper: Array<Record<string, unknown>> = [];
    const fetchFn = (async (url: string, init?: RequestInit) => {
      if (init?.body) koerper.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify(url.endsWith('/memory')
        ? { lesson_count: 2, top_lessons: top, last_session: { summary: 'Drueben gearbeitet', projekt: stempel('fambande') } }
        : url.endsWith('/learn') ? { ok: true, topic: 'x:y' } : { top_lessons: top }));
    }) as never;
    const ziel = { apiUrl: 'http://api.invalid', token: 't', instanzId: 'i', fetchFn };
    const suche = (await rufeRestFallback('smart_recall', { query: 'deploy' }, ziel))!.text;
    expect(suche).toContain('**deploy:hier**');
    expect(suche).not.toContain('**deploy:dort**');
    expect(suche).toContain('fambande 1');
    expect((await rufeRestFallback('smart_recall', { query: 'deploy', scope: 'all' }, ziel))!.text).toContain('**deploy:dort**');
    const start = (await rufeRestFallback('session_start', {}, ziel))!.text;
    expect(start).not.toMatch(/deploy:dort|Drueben gearbeitet/);
    await rufeRestFallback('learn_from_attempts', { topic: 'x:y', outcome: 'success', what_worked: 'z' }, ziel);
    expect(koerper.at(-1)!.projekt).toEqual(stempel('cachly'));
  });
});
