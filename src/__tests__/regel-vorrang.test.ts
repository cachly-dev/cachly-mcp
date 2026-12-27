/**
 * Regeln vorn, Widerlegtes heraus: smart_recall, session_start und die Auswahl im Hook (27.12.2026).
 * Der ganze Ablauf ueber 100 Prompts steht in anti-drift-lange-sitzung.test.ts.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Redis } from 'ioredis';
import { MockRedis } from './redis-mock.js';
import { handleBrainTool } from '../handlers/brain.js';
import { REGEL_PLAETZE, selectRelevant, sitzungsKontext, renderLesson, type EinblendLektion } from '../einblendung.js';
import { darfEingeblendetWerden, istUeberholt, istWiderlegt } from '../einblendung-zulassung.js';
import { angepinnteRegeln, regelRang } from '../kritische-regeln.js';
import { REGELN_VORN } from '../recall-vorrang.js';
import { wortindexEntwerten } from '../search.js';

const P = 'cachly:lesson:best:';
const vorTagen = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const WIDERLEGT = { vermutlich_widerlegt: { am: vorTagen(90), quelle: 'github_actions', grund: 'gruener_ci_lauf' } };

describe('istUeberholt: ausdruecklich, nie nach Alter', () => {
  const l = (o: object) => ({ topic: 'a:b', what_worked: 'x', ts: vorTagen(100), ...o });

  // Dieselbe Datei liest der Go-Test (api/internal/brainsearch/ueberholt_test.go).
  const faelle = JSON.parse(readFileSync(resolve(__dirname, '../../../../api/internal/brainsearch/testdata/ueberholt-faelle.json'), 'utf8')) as
    Array<{ name: string; ueberholt: boolean; lektion: object }>;
  it.each(faelle.map((f) => [f.name, f] as const))('gemeinsam mit Go: %s', (_, f) => {
    expect(istUeberholt(f.lektion, Date.parse('2026-12-27T00:00:00Z'))).toBe(f.ueberholt);
  });

  it('widerlegt, nachgeprueft und gefallen, abgelaufen', () => {
    for (const marke of [WIDERLEGT, { pruefung_gefallen_am: vorTagen(3) }, { gilt_bis: vorTagen(3) }]) {
      expect(istUeberholt(l(marke)), JSON.stringify(marke)).toBe(true);
      expect(darfEingeblendetWerden(l(marke))).toBe(false);
    }
  });

  it('alt allein, kuenftiges Ablaufdatum und kaputte Marken: gilt weiter', () => {
    for (const o of [{ ts: vorTagen(900) }, { gilt_bis: vorTagen(-3) }, { vermutlich_widerlegt: { am: 'gestern' } }, { vermutlich_widerlegt: 'ja' }, { pruefung_gefallen_am: '' }]) {
      expect(istUeberholt(l(o)), JSON.stringify(o)).toBe(false);
    }
    expect(istUeberholt(null)).toBe(false);
  });

  // Der REST-Weg (lesson_ueberlagern.go) laesst Marken der Vorfassung stehen. Ohne diese Regel waere
  // genau die Korrektur unsichtbar, die die widerlegte Lektion ersetzt.
  it('eine Marke, die aelter ist als der Text, gilt nicht: die frische Korrektur bleibt sichtbar', () => {
    for (const marke of [WIDERLEGT, { pruefung_gefallen_am: vorTagen(3) }, { gilt_bis: vorTagen(3) }]) {
      expect(istUeberholt(l({ ...marke, ts: vorTagen(0) })), JSON.stringify(marke)).toBe(false);
    }
    expect(istWiderlegt(l({ ...WIDERLEGT, verified_at: vorTagen(1) })), 'nach dem gruenen Lauf bestaetigt').toBe(false);
  });
});

describe('regelRang', () => {
  it('ausdrueckliche Regel vor critical vor allem anderen; Fremdes hat keinen Rang', () => {
    expect(regelRang({ topic: 'rule:x' })).toBe(2);
    expect(regelRang({ topic: 'deploy:x', tags: ['rule'] })).toBe(2);
    expect(regelRang({ topic: 'deploy:x', severity: 'critical' })).toBe(1);
    expect(regelRang({ topic: 'deploy:x', severity: 'major' })).toBe(0);
    for (const fremd of [{ imported_from: 'share-1' }, { source: 'marketplace:pack' }]) {
      expect(regelRang({ topic: 'rule:x', severity: 'critical', ...fremd }), JSON.stringify(fremd)).toBe(0);
    }
  });
});

describe('angepinnteRegeln', () => {
  const regel = (topic: string, tage: number) => ({ topic: `rule:${topic}`, ts: vorTagen(tage) });
  const waehle = (liste: object[], max = 2, passt: (l: never) => boolean = () => true) =>
    angepinnteRegeln(liste, (l) => l as never, passt as never, max).map((l) => (l as { topic: string }).topic);

  it('die juengste passende Regel hat immer einen Platz, auch hinter vielen alten Regeln', () => {
    const alte = Array.from({ length: 9 }, (_, i) => regel(`alt-${i}`, 90 + i));
    expect(waehle([...alte, regel('heute', 0)])).toEqual(['rule:heute', 'rule:alt-0']);
  });

  it('nur passende, nur ausdrueckliche, nie mehr als max', () => {
    const liste = [regel('a', 1), { topic: 'deploy:x', severity: 'critical', ts: vorTagen(0) }, regel('b', 2), regel('c', 3)];
    expect(waehle(liste)).toEqual(['rule:a', 'rule:b']);
    expect(waehle(liste, 2, ((l: { topic: string }) => l.topic !== 'rule:a') as never)).toEqual(['rule:b', 'rule:c']);
    expect(waehle([{ topic: 'deploy:x', severity: 'critical' }])).toEqual([]);
  });
});

describe('Hook: eigene Plaetze fuer Regeln', () => {
  const FRAGE = 'Wie starte ich den Deploy auf dem Server und wo stehen die Logs?';
  const notiz = (i: number): EinblendLektion => ({
    topic: `deploy:notiz-${i}`, severity: 'major', recall_count: 100 - i, ts: vorTagen(90),
    what_worked: `Deploy auf dem Server starten, Schritt ${i}: Logs stehen unter /var/log/deploy-${i}.`,
  });
  const notizen = Array.from({ length: 12 }, (_, i) => notiz(i));
  const regel: EinblendLektion = {
    topic: 'rule:deploy-skript', severity: 'critical', tags: ['rule'], recall_count: 0, ts: vorTagen(0),
    what_worked: 'Den Deploy nur ueber scripts/deploy.sh fahren, nie von Hand mit docker compose auf dem Server, auch nicht im Notfall.',
  };
  const themen = (l: EinblendLektion[]) => selectRelevant(FRAGE, l).lessons.map((x) => x.topic);

  it('die Regel kommt dazu und steht vorn; die drei Lektionen bleiben dieselben', () => {
    const ohne = themen(notizen);
    expect(ohne).toHaveLength(3);
    // Vorbedingung: nach Punkten allein faellt sie hinter die drei, wie jede frische Korrektur gegen alte Notizen.
    const alsNotiz = { ...regel, topic: 'deploy:skript', tags: [] };
    expect(themen([...notizen, alsNotiz])).toEqual(ohne);
    expect(themen([...notizen, regel])).toEqual(['rule:deploy-skript', ...ohne]);
  });

  it('hoechstens REGEL_PLAETZE Regeln; eine Regel zu einem anderen Thema bleibt weg', () => {
    const viele = Array.from({ length: 6 }, (_, i) => ({ ...regel, topic: `rule:deploy-${i}` }));
    expect(themen([...notizen, ...viele]).filter((t) => t!.startsWith('rule:')).length).toBeLessThanOrEqual(REGEL_PLAETZE + 3);
    const fremd = { ...regel, topic: 'rule:rechnung', what_worked: 'Rechnungen immer mit Umsatzsteuer ausweisen, Server egal, Logs egal.' };
    expect(themen([...notizen, fremd])).toEqual(themen(notizen));
  });

  it('severity critical allein pinnt nicht (Messung: 23 % auf 8 % Platz 1)', () => {
    const kritisch = { ...regel, topic: 'deploy:kritisch', tags: [] };
    expect(regelRang(kritisch)).toBe(1);
    expect(themen([...notizen, kritisch])).toEqual(themen(notizen));
  });

  it('eine Zeile zeigt Regel und Alter', () => {
    expect(renderLesson({ ...regel, what_worked: 'Nur ueber das Skript.' })).toBe('- 📌 [critical] rule:deploy-skript: Nur ueber das Skript.');
    expect(renderLesson(notiz(0))).toContain('deploy:notiz-0 · 90d ago:');
    expect(renderLesson({ topic: 'a:b', what_worked: 'x' })).toBe('- a:b: x'); // ohne Datum keine Erfindung
  });

  it('Briefing: Regeln im eigenen Block, nicht noch einmal in der Liste, mit Zahl der uebrigen', () => {
    const viele = Array.from({ length: 11 }, (_, i) => ({ ...regel, topic: `rule:nr-${i}`, ts: vorTagen(i) }));
    const k = sitzungsKontext([...notizen, ...viele]);
    expect(k.indexOf('active rules (8)')).toBeGreaterThanOrEqual(0);
    expect(k.indexOf('active rules (8)')).toBeLessThan(k.indexOf('Top by proven reuse'));
    expect(k).toContain('rule:nr-0'); // die neueste zuerst
    expect(k).not.toContain('rule:nr-9');
    expect(k).toContain('… 3 more: smart_recall("rule")');
    expect(k.split('rule:nr-0').length - 1).toBe(1);
  });
});

describe('smart_recall und session_start', () => {
  let redis: MockRedis;
  const api = async () => ({ ok: false, status: 503, json: async () => ({}) }) as unknown as Response;
  const ruf = async (w: string, a: Record<string, unknown> = {}) =>
    String(await handleBrainTool(w, { instance_id: 'i1', ...a }, async () => redis as unknown as Redis, api));
  const lege = (topic: string, o: object) => redis.set(P + topic, JSON.stringify({ topic, outcome: 'success', severity: 'major', ts: vorTagen(95), recall_count: 9, ...o }));
  /** Die gezeigten Lektionen in ihrer Reihenfolge. */
  const gezeigt = (aus: string) => [...aus.matchAll(/^\s*\*\*💡 ([^\s*]+)\*\*/gm)].map((m) => m[1]);
  const FRAGE = 'plugh deploy server starten';

  beforeEach(async () => {
    redis = new MockRedis();
    wortindexEntwerten();
    for (let i = 0; i < 12; i++) await lege(`deploy:plugh-${i}`, { what_worked: `plugh deploy auf dem server starten, Variante ${i}, alte Notiz.` });
  });
  afterEach(() => { delete process.env.CACHLY_RECALL_AUDIT; delete process.env.CACHLY_RECALL_NUR_LESEN; });

  it('die frische Regel steht auf Platz 1, vor zwoelf alten Notizen, die besser passen', async () => {
    process.env.CACHLY_RECALL_NUR_LESEN = '1'; // sonst aendert der erste Abruf die Reihenfolge des zweiten
    const vorher = gezeigt(await ruf('smart_recall', { query: FRAGE }));
    expect(vorher).toHaveLength(8);
    await lege('rule:plugh-deploy', { what_worked: 'plugh deploy nur ueber das Skript.', severity: 'critical', tags: ['rule'], ts: vorTagen(0), recall_count: 0 });
    wortindexEntwerten();
    const aus = await ruf('smart_recall', { query: FRAGE });
    expect(gezeigt(aus)).toEqual(['rule:plugh-deploy', ...vorher]); // nichts verdraengt
    expect(aus).toMatch(/\*\*💡 rule:plugh-deploy\*\* · today · 📌 active rule/);
    expect(aus).toContain('📌 Active rules of this brain first (1). They win over older notes.');
  });

  it('hoechstens REGELN_VORN; eine verlangte Trefferzahl gilt, und der beste Treffer bleibt', async () => {
    for (let i = 0; i < 6; i++) await lege(`rule:plugh-${i}`, { what_worked: `plugh deploy Regel ${i}`, tags: ['rule'], ts: vorTagen(i) });
    wortindexEntwerten();
    const alle = gezeigt(await ruf('smart_recall', { query: FRAGE }));
    expect(alle.slice(0, REGELN_VORN).every((t) => t!.startsWith('rule:'))).toBe(true);
    expect(alle[0]).toBe('rule:plugh-0'); // die neueste
    const drei = gezeigt(await ruf('smart_recall', { query: FRAGE, limit: 3 }));
    expect(drei).toHaveLength(3);
    expect(drei.filter((t) => t!.startsWith('deploy:'))).toHaveLength(1);
    const einer = await ruf('smart_recall', { query: FRAGE, limit: 1 });
    expect(gezeigt(einer)).toHaveLength(1);
    expect(einer).not.toContain('Active rules of this brain first'); // kein Platz dafuer: dann auch kein Wort
  });

  it.each([
    ['abgelaufen', { gilt_bis: vorTagen(2) }],
    ['nachgeprueft und gefallen', { pruefung_gefallen_am: vorTagen(2) }],
    ['widerlegt', { ...WIDERLEGT, ts: vorTagen(95) }],
    ['ersetzt, die Nachfolgerin ist geloescht', { ersetzt_durch: 'rule:gibt-es-nicht' }],
    ['archiviert', { state: 'archived' }],
  ])('dieselbe Regel, aber %s: sie bleibt an ihrem Platz und heisst nie "active rule"', async (_, marke) => {
    await lege('rule:plugh-deploy', { what_worked: 'plugh deploy nur ueber das Skript.', severity: 'critical', tags: ['rule'], ts: vorTagen(20), recall_count: 0, ...marke });
    wortindexEntwerten();
    const aus = await ruf('smart_recall', { query: FRAGE });
    expect(aus).not.toMatch(/active rule/i);
    expect(gezeigt(aus)[0]).toMatch(/^deploy:plugh-/);
  });

  it('eine ersetzte Regel: vorn steht ihre Nachfolgerin', async () => {
    await lege('rule:plugh-alt', { what_worked: 'plugh deploy auf dem server starten nur nachts.', tags: ['rule'], ersetzt_durch: 'rule:plugh-neu' });
    await lege('rule:plugh-neu', { what_worked: 'plugh deploy nur ueber das Skript.', tags: ['rule'], ts: vorTagen(0) });
    wortindexEntwerten();
    const aus = await ruf('smart_recall', { query: FRAGE });
    expect(gezeigt(aus)[0]).toBe('rule:plugh-neu');
    expect(gezeigt(aus)).not.toContain('rule:plugh-alt');
  });

  it('eine Regel, die nur ein Wort der Frage streift, bleibt an ihrem Platz', async () => {
    await lege('rule:server-namen', { what_worked: 'Ein server heisst immer nach einem Planeten.', tags: ['rule'], ts: vorTagen(0) });
    wortindexEntwerten();
    expect(gezeigt(await ruf('smart_recall', { query: FRAGE }))[0]).toMatch(/^deploy:plugh-/);
  });

  it('Widerlegtes steht in keiner Trefferliste mehr, wird aber genannt; im Audit ist es wieder da', async () => {
    await lege('ci:plugh-token', { outcome: 'failure', what_worked: '', what_failed: 'plugh deploy server starten scheitert: Token ungueltig.', ...WIDERLEGT });
    wortindexEntwerten();
    const aus = await ruf('smart_recall', { query: FRAGE });
    expect(gezeigt(aus)).not.toContain('ci:plugh-token');
    expect(aus).not.toContain('Token ungueltig');
    expect(aus).toContain('🟡 `ci:plugh-token`: **PROBABLY REFUTED**');
    expect(aus).toContain('`recall_best_solution(topic="ci:plugh-token")` has the old text');
    // Beim Namen geoeffnet bleibt sie lesbar, mit Warnzeile.
    expect(await ruf('recall_best_solution', { topic: 'ci:plugh-token' })).toMatch(/PROBABLY REFUTED[\s\S]*Token ungueltig/);
    process.env.CACHLY_RECALL_AUDIT = '1';
    wortindexEntwerten();
    const audit = await ruf('smart_recall', { query: FRAGE, limit: 20 });
    expect(gezeigt(audit)).toContain('ci:plugh-token');
    expect(audit).toContain('🟡 `ci:plugh-token`: **PROBABLY REFUTED**');
  });

  it('war nur Widerlegtes zur Frage da, sagt die Antwort genau das', async () => {
    await lege('ci:xyzzy', { outcome: 'failure', what_worked: '', what_failed: 'xyzzy Zertifikat ungueltig.', ...WIDERLEGT });
    wortindexEntwerten();
    const aus = await ruf('smart_recall', { query: 'xyzzy Zertifikat' });
    expect(aus).toContain('No matches found');
    expect(aus).toContain('🟡 `ci:xyzzy`: **PROBABLY REFUTED**');
    expect(aus).not.toContain('Zertifikat ungueltig');
  });

  it('eine unter demselben Thema neu gespeicherte Korrektur ist sichtbar, trotz alter Marke', async () => {
    await lege('ci:plugh-token', { what_worked: 'plugh deploy server starten: Token kommt jetzt aus dem Tresor.', ...WIDERLEGT, ts: vorTagen(0) });
    wortindexEntwerten();
    const aus = await ruf('smart_recall', { query: FRAGE, limit: 20 });
    expect(gezeigt(aus)).toContain('ci:plugh-token');
    expect(aus).not.toContain('PROBABLY REFUTED');
  });

  it('Widerlegtes und Ersetztes sammelt keine Abrufe: sonst stiege es in "meistgenutzt" weiter', async () => {
    await lege('ci:plugh-token', { outcome: 'failure', what_worked: '', what_failed: 'plugh deploy server starten plugh deploy', ...WIDERLEGT });
    await lege('deploy:plugh-alt', { what_worked: 'plugh deploy server starten plugh deploy', ersetzt_durch: 'deploy:plugh-0' });
    wortindexEntwerten();
    for (let i = 0; i < 3; i++) await ruf('smart_recall', { query: FRAGE });
    await new Promise((r) => setTimeout(r, 20));
    for (const t of ['ci:plugh-token', 'deploy:plugh-alt']) expect(JSON.parse((await redis.get(P + t))!).recall_count, t).toBe(9);
  });

  it('session_start: Widerlegtes und Abgelaufenes in keiner Liste, auch nicht in der PRE-WARNING, aber gezaehlt', async () => {
    await lege('plugh:token', { outcome: 'failure', what_worked: '', what_failed: 'Token ungueltig, neu anlegen.', ...WIDERLEGT, ts: vorTagen(92) });
    await lege('plugh:sperre', { what_worked: 'Kein Deploy bis zum Umzug.', gilt_bis: vorTagen(2) });
    await lege('rule:plugh-skript', { what_worked: 'Deploy nur ueber das Skript.', severity: 'critical', tags: ['rule'], ts: vorTagen(0) });
    const aus = await ruf('session_start', { focus: 'plugh token' });
    expect(aus).not.toContain('Token ungueltig');
    expect(aus).not.toContain('PRE-WARNING');
    expect(aus).not.toContain('bis zum Umzug');
    expect(aus).toContain('🟡 2 refuted or expired lesson(s) left out: ');
    expect(aus).toContain('rule:plugh-skript');
    expect(aus.indexOf('rule:plugh-skript')).toBeLessThan(aus.indexOf('deploy:plugh-'));
  });

  it('session_start: ein Brain, in dem alles widerlegt ist, ist kein leeres Brain', async () => {
    redis = new MockRedis();
    await lege('ci:einzige', { outcome: 'failure', what_worked: '', what_failed: 'x', ...WIDERLEGT });
    const aus = await ruf('session_start');
    expect(aus).not.toContain('Your AI Brain is live');
    expect(aus).toContain('🟡 1 refuted or expired lesson(s) left out: `ci:einzige`');
  });
});
