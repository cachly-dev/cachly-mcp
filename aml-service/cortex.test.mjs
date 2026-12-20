// Pruefreihe fuer den cortex-Kanal des AML-Dienstes (cortex.mjs, AML_CORTEX=an).   Aus dem Arbeitsbaum-Wurzelordner:
//   (cd cortex-rs && cargo build --release -p cortex-engine)
//   timeout 900 node --test sdk/mcp/aml-service/cortex.test.mjs
// Teil 1 rechnet ohne Daemon. Teil 2 startet den echten cortex-rsd (fehlt er, werden die Faelle uebersprungen).
// Teil 3 startet den Dienst mit AML_CORTEX=an gegen aml-valkey (127.0.0.1:6391) und die Einbettungs-Attrappe.
import test, { before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fusioniere, ersetzungen, alsErinnerungen, namensraum, starteCortex, STANDARD_BIN, enthaltung } from './cortex.mjs';
import { stuecke, Redis, MCP } from './kern.mjs';
import { starteAttrappe } from './einbettung-attrappe.mjs';

const HIER = dirname(fileURLToPath(import.meta.url));
const BIN = process.env.CORTEX_RSD_BIN ?? STANDARD_BIN;
const MIT_DAEMON = existsSync(BIN);
const schlafe = (ms) => new Promise((r) => setTimeout(r, ms));

describe('1 ohne Daemon', () => {
  test('fusioniere: RRF, Hauptliste gewinnt Gleichstand, k begrenzt', () => {
    assert.deepEqual(fusioniere(['a', 'b', 'c'], [], { k: 2 }), ['a', 'b']);
    // b steht in beiden Listen: vor a.
    assert.deepEqual(fusioniere(['a', 'b'], ['b', 'x'], { gewicht: 1 }), ['b', 'a', 'x']);
    // Gewicht 0,5: ein cortex-Erster ueberholt nicht den smart_recall-Ersten.
    assert.deepEqual(fusioniere(['a'], ['x'], { gewicht: 0.5 }), ['a', 'x']);
  });

  test('fusioniere: Ersetzung (Schicht 2) setzt den Nachfolger auf den Rang des Ueberholten', () => {
    const r = fusioniere(['alt', 'b'], ['neu'], { gewicht: 0.5, ersetzt: new Map([['alt', 'neu']]) });
    assert.deepEqual(r, ['neu', 'b']);
    assert.ok(!r.includes('alt'));
  });

  test('enthaltung: aus aendert nichts, melden meldet, leeren leert nur bei Enthaltung', () => {
    const ja = { confidence: 0.1, abstain: true, abstain_threshold: 0.25 };
    const nein = { confidence: 0.8, abstain: false, abstain_threshold: 0.25 };
    assert.equal(enthaltung(ja, 'aus'), null);
    assert.equal(enthaltung(ja), null);
    assert.deepEqual(enthaltung(ja, 'melden'), { abstain: true, confidence: 0.1, abstain_threshold: 0.25, leeren: false });
    assert.equal(enthaltung(ja, 'leeren').leeren, true);
    assert.equal(enthaltung(nein, 'leeren').leeren, false);
    // Ohne cortex-Antwort (Ausfall) oder alte Engine ohne Konfidenz: nie Enthaltung.
    assert.equal(enthaltung(null, 'leeren'), null);
    assert.equal(enthaltung({ hits: [] }, 'leeren'), null);
    assert.equal(enthaltung({ confidence: 0.1, abstain: true }, 'melden').abstain_threshold, null);
  });

  test('ersetzungen: nur stale/superseded mit Nachfolger', () => {
    const m = ersetzungen({ evicted: [{ id: 'a', reason: 'stale', by: 'b' }, { id: 'c', reason: 'duplicate', by: 'd' }, { id: 'e', reason: 'superseded' }] });
    assert.deepEqual([...m], [['a', 'b']]);
    assert.equal(ersetzungen(undefined).size, 0);
  });

  test('alsErinnerungen: caused_by-Kette ueber Adds, Rollen, Sekunden, Nutzer-Eintrag haengt am Stueck', () => {
    const msgs = [
      { role: 'user', content: 'I love cooking spicy Thai curry.', timestamp: Date.UTC(2023, 3, 11, 9) },
      { role: 'assistant', content: 'Noted, Thai curry it is.', timestamp: Date.UTC(2023, 3, 11, 9) },
    ];
    const l = stuecke(msgs, { art: 'nachricht' });
    const { erinnerungen: e, letzt } = alsErinnerungen(l, ['t0', 't1'], { vorher: 'p9', sitzung: 's1' });
    assert.deepEqual(e.map((x) => x.caused_by), [['p9'], ['t0']]);
    assert.deepEqual(e.map((x) => x.tags[0]), ['role:user', 'role:assistant']);
    assert.equal(e[0].created_at, Date.UTC(2023, 3, 11, 9) / 1000);
    assert.equal(letzt, 't1');
    const n = stuecke(msgs, { art: 'nutzer' });
    const r = alsErinnerungen(n, ['z0', 'u0'], {});
    assert.deepEqual(r.erinnerungen[1].caused_by, ['z0']);
    assert.equal(r.erinnerungen[1].tags[0], 'role:user');
    assert.equal(r.erinnerungen[0].tags[0], 'role:mixed');
    assert.equal(r.letzt, 'z0');
  });

  test('namensraum: stabil, ohne Klartext der user_id', () => {
    assert.equal(namensraum('eval:x'), namensraum('eval:x'));
    assert.notEqual(namensraum('eval:x'), namensraum('eval:y'));
    assert.ok(!namensraum('eval:geheim').includes('geheim'));
  });
});

describe('2 echter cortex-rsd', { skip: MIT_DAEMON ? false : `cortex-rsd fehlt (${BIN})` }, () => {
  let c;
  before(async () => { c = await starteCortex({ bin: BIN, socket: undefined }); });
  after(() => c?.stop());

  // Ein Verlauf mit Vorliebe, die dem Stereotyp widerspricht und spaeter revidiert wird.
  const verlauf = [
    { role: 'user', content: 'As a retired accountant I spend my evenings with spreadsheets.', timestamp: Date.UTC(2024, 0, 1) },
    { role: 'user', content: 'I love jazz, especially late-night vinyl sessions.', timestamp: Date.UTC(2024, 0, 2) },
    { role: 'assistant', content: 'Wonderful, jazz on vinyl has a warm sound.', timestamp: Date.UTC(2024, 0, 2) },
    { role: 'user', content: 'The train to work was late again today.', timestamp: Date.UTC(2024, 0, 3) },
    { role: 'user', content: 'Honestly I don\'t like jazz anymore, I switched to heavy metal.', timestamp: Date.UTC(2024, 1, 1) },
  ];
  const ingest = async (ns, msgs) => {
    const l = stuecke(msgs, { art: 'nachricht' });
    const themen = l.map((_, i) => `${ns}-t${i}`);
    const { erinnerungen } = alsErinnerungen(l, themen, {});
    await c.client.rufe({ op: 'ingest', ns, memories: erinnerungen });
    await c.client.rufe({ op: 'commit', ns });
    return themen;
  };

  test('Belief-Revision: die spaetere gegenteilige Vorliebe ist aktiv und ersetzt die alte', async () => {
    const ns = namensraum('t-rev');
    const t = await ingest(ns, verlauf);
    const b = await c.client.rufe({ op: 'beliefs', ns, entity: 'user', predicate: 'pref:music:jazz' });
    assert.equal(b.active.length, 1);
    assert.equal(b.active[0].value, 'dislike');
    const q = await c.client.rufe({ op: 'query', ns, query: { text: 'jazz vinyl', k: 3, require_tags: ['role:user'] } });
    const ids = q.answer.hits.map((h) => h.id);
    assert.equal(ids[0], t[4], JSON.stringify(ids));
    assert.ok(!ids.includes(t[1]));
    assert.deepEqual([...ersetzungen(q.answer)], [[t[1], t[4]]]);
  });

  test('Vorlieben-Kanal: Empfehlungsfrage ohne gemeinsames Wort findet die Musik-Aussagen', async () => {
    const ns = namensraum('t-pref');
    const t = await ingest(ns, verlauf);
    const ohne = await c.client.rufe({ op: 'query', ns, query: { text: 'Suggest a playlist for the weekend?', k: 3 } });
    const mit = await c.client.rufe({ op: 'query', ns, query: { text: 'Suggest a playlist for the weekend?', k: 3, pref_channel: true } });
    const ids = mit.answer.hits.map((h) => h.id);
    assert.ok(!ohne.answer.hits.some((h) => h.id === t[4]));
    assert.equal(ids[0], t[4], JSON.stringify(ids)); // juengster Glaubensstand zuerst
  });

  test('Enthaltung und Latest-Valid: unbeantwortbare Frage enthaelt sich, aktuelle Frage nimmt die juengste Fassung', async () => {
    const ns = namensraum('t-abs');
    await ingest(ns, [
      { role: 'user', content: 'My car is a red Toyota Corolla, I drive the red Toyota Corolla to work daily.', timestamp: Date.UTC(2023, 0, 1) },
      { role: 'user', content: 'My car is a blue Tesla now, I drive the blue Tesla to work daily.', timestamp: Date.UTC(2023, 5, 1) },
      { role: 'user', content: 'We went hiking in the Alps with friends.', timestamp: Date.UTC(2023, 2, 1) },
    ]);
    const frage = (text, extra = {}) => c.client.rufe({ op: 'query', ns, query: { text, k: 5, ...extra } });
    const ab = (await frage('What is the name of my parrot Zazu?', { abstain_below: 0.5 })).answer;
    assert.equal(ab.abstain, true, JSON.stringify(ab.raw_evidence));
    assert.equal(ab.abstain_threshold, 0.5);
    assert.ok(enthaltung(ab, 'leeren').leeren);
    const ok = (await frage('Which car do I drive, the red Toyota Corolla?')).answer;
    assert.equal(typeof ok.confidence, 'number');
    assert.ok(ok.confidence > ab.confidence);
    const jetzt = (await frage('Which car do I drive now, the red Toyota Corolla?', { latest_valid_auto: true })).answer.hits.map((h) => h.id);
    assert.ok(jetzt[0].endsWith('-t1'), JSON.stringify(jetzt));
    assert.ok(jetzt.some((id) => id.endsWith('-t0')), 'alte Fassung bleibt im Verlauf');
  });

  test('Isolation und drop_ns', async () => {
    const a = namensraum('t-iso-a'); const b = namensraum('t-iso-b');
    await ingest(a, [{ role: 'user', content: 'Codeword flamingo belongs to A.' }]);
    await ingest(b, [{ role: 'user', content: 'Codeword penguin belongs to B.' }]);
    const qa = await c.client.rufe({ op: 'query', ns: a, query: { text: 'codeword penguin flamingo', k: 5 } });
    assert.deepEqual(qa.answer.hits.map((h) => h.id), [`${a}-t0`]);
    assert.equal((await c.client.rufe({ op: 'drop_ns', ns: a })).count, 1);
    const qa2 = await c.client.rufe({ op: 'query', ns: a, query: { text: 'codeword', k: 5 } });
    assert.equal(qa2.answer.hits.length, 0);
    const qb = await c.client.rufe({ op: 'query', ns: b, query: { text: 'codeword', k: 5 } });
    assert.equal(qb.answer.hits.length, 1);
  });

  test('Determinismus: 20 gleiche Anfragen, gleiche Antwort', async () => {
    const ns = namensraum('t-det');
    await ingest(ns, verlauf);
    const q = { text: 'music ideas jazz metal', k: 4, pref_channel: true, user_channel: true, time_order: true };
    const erst = JSON.stringify((await c.client.rufe({ op: 'query', ns, query: q })).answer.hits);
    for (let i = 0; i < 20; i++) assert.equal(JSON.stringify((await c.client.rufe({ op: 'query', ns, query: q })).answer.hits), erst);
  });

  test('Zeitgrenze und Ausfall werfen (der Dienst faellt dann auf smart_recall zurueck)', async () => {
    const tot = await starteCortex({ bin: BIN, socket: undefined });
    tot.stop();
    await schlafe(100);
    await assert.rejects(tot.client.rufe({ op: 'engine_stats' }, { zeitlimitMs: 300 }));
  });
});

// ── Teil 3: der Dienst selbst mit AML_CORTEX=an ──
const REDIS_URL = 'redis://127.0.0.1:6391';
describe('3 Dienst mit AML_CORTEX=an', { skip: MIT_DAEMON ? false : 'cortex-rsd fehlt' }, () => {
  const SCHLUESSEL = 'test-schluessel-' + Math.random().toString(36).slice(2);
  const PORT = 19280 + Math.floor(Math.random() * 500);
  const BASIS = `http://127.0.0.1:${PORT}`;
  const LAUF = 'c' + Date.now().toString(36);
  let attrappe, dienst, wurzel; const log = [];
  const ruf = async (pfad, body) => {
    const r = await fetch(BASIS + pfad, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${SCHLUESSEL}` }, body: JSON.stringify(body) });
    return { status: r.status, json: await r.json() };
  };
  const uid = (n) => `eval:${LAUF}:ds:${n}`;

  before(async () => {
    wurzel = new Redis(REDIS_URL, { maxRetriesPerRequest: 1, retryStrategy: () => null, lazyConnect: true });
    try { await wurzel.connect(); await wurzel.ping(); } catch {
      wurzel.disconnect();
      const s = spawnSync('docker', ['start', 'aml-valkey'], { timeout: 60_000 });
      if (s.status !== 0) spawnSync('docker', ['run', '-d', '--name', 'aml-valkey', '-p', '127.0.0.1:6391:6379', 'valkey/valkey:8-alpine', 'valkey-server', '--databases', '16384', '--save', '', '--appendonly', 'no'], { timeout: 120_000 });
      await schlafe(1500);
      wurzel = new Redis(REDIS_URL);
    }
    attrappe = await starteAttrappe({ verzoegerungMs: 0 });
    dienst = spawn(join(MCP, 'node_modules', '.bin', 'tsx'), [join(HIER, 'dienst.mjs')], {
      cwd: MCP,
      env: { ...process.env, AML_MEMORY_KEY: SCHLUESSEL, AML_PORT: String(PORT), AML_REDIS_URL: REDIS_URL, AML_STUECKE: 'nachricht',
        CACHLY_API_URL: `http://127.0.0.1:${attrappe.port}`, CACHLY_JWT: 'attrappe-kein-geheimnis', CACHLY_ADMIN_KEY: '', CACHLY_LESER: 'off',
        AML_VEKTOR_STILL_MS: '60000', AML_CORTEX: 'an', CORTEX_RSD_BIN: BIN, AML_CORTEX_ZEIT_MS: '2000' },
    });
    dienst.stdout.on('data', (d) => log.push(String(d))); dienst.stderr.on('data', (d) => log.push(String(d)));
    for (let i = 0; i < 120; i++) {
      try { if ((await fetch(BASIS + '/health')).ok) return; } catch { /* noch nicht da */ }
      await schlafe(500);
    }
    throw new Error('Dienst startet nicht: ' + log.join('').slice(-800));
  });
  after(async () => {
    dienst?.kill();
    attrappe?.server.close(); attrappe?.server.closeAllConnections?.();
    const karte = await wurzel.hgetall('aml:dbmap');
    for (const [u, db] of Object.entries(karte)) if (u.startsWith(`eval:${LAUF}:`)) { const r = new Redis(REDIS_URL, { db: Number(db) }); await r.flushdb(); await r.quit(); await wurzel.hdel('aml:dbmap', u); }
    await wurzel.quit();
  });

  test('Add spiegelt in cortex; Search liefert per Vorlieben-Kanal den Beleg ohne Wortueberlappung', async () => {
    const u = uid('pref');
    const add = (rid, msgs) => ruf('/v1/memory/add', { request_id: rid, user_id: u, session_id: rid, messages: msgs });
    assert.equal((await add('s1', [{ role: 'user', content: 'Lately I love cooking spicy Thai curry for lunch.', timestamp: Date.UTC(2024, 0, 1) }])).status, 200);
    assert.equal((await add('s2', [{ role: 'user', content: 'My manager moved the quarterly report deadline.', timestamp: Date.UTC(2024, 0, 2) }])).status, 200);
    const s = await ruf('/v1/memory/search', { query: 'Any meal ideas for the weekend?', user_id: u, top_k: 2 });
    assert.equal(s.status, 200);
    assert.ok(s.json.data.some((d) => d.content.includes('Thai curry')), JSON.stringify(s.json.data));
    assert.ok(s.json.data.length <= 2);
    const stat = await (await fetch(BASIS + '/stat', { headers: { authorization: `Bearer ${SCHLUESSEL}` } })).json();
    assert.equal(stat.cortex, true);
    assert.equal(stat.cortex_fehler, 0);
    assert.ok(stat.cortex_ingest >= 2);
  });

  test('Revision im Dienst: die ueberholte Vorliebe weicht der neuen, Zeitordnung bleibt', async () => {
    const u = uid('rev');
    const add = (rid, msgs) => ruf('/v1/memory/add', { request_id: rid, user_id: u, session_id: rid, messages: msgs });
    await add('r1', [{ role: 'user', content: 'I love jazz on vinyl every evening.', timestamp: Date.UTC(2024, 0, 1) }]);
    await add('r2', [{ role: 'user', content: 'I don\'t like jazz anymore, metal is my thing now.', timestamp: Date.UTC(2024, 2, 1) }]);
    const s = await ruf('/v1/memory/search', { query: 'jazz vinyl evening', user_id: u, top_k: 5 });
    const texte = s.json.data.map((d) => d.content);
    assert.ok(texte.some((t) => t.includes('metal')), JSON.stringify(texte));
    assert.ok(!texte.some((t) => t.includes('every evening')), 'ueberholte Fassung faellt weg: ' + JSON.stringify(texte));
    assert.equal(s.json.ordnung, 'zeit');
  });

  test('Delete leert auch den cortex-Namensraum', async () => {
    const u = uid('del');
    await ruf('/v1/memory/add', { request_id: 'd1', user_id: u, session_id: 'd1', messages: [{ role: 'user', content: 'Codeword albatross for deletion.' }] });
    assert.equal((await ruf('/v1/memory/delete', { user_id: u })).json.deleted, true);
    await ruf('/v1/memory/add', { request_id: 'd2', user_id: u, session_id: 'd2', messages: [{ role: 'user', content: 'Something unrelated about bicycles.' }] });
    const s = await ruf('/v1/memory/search', { query: 'codeword albatross', user_id: u, top_k: 10 });
    assert.ok(!s.json.data.some((d) => d.content.includes('albatross')), JSON.stringify(s.json.data));
  });
});
