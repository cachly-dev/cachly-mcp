// Vertrags-Pruefreihe fuer AML_PROFIL=an (dienst.mjs + profil.mjs).   Aus dem Arbeitsbaum-Wurzelordner:
//   timeout 900 node --test sdk/mcp/aml-service/profil-dienst.test.mjs
// Startet selbst: aml-valkey (falls nicht da), Einbettungs-Attrappe, Dienst mit AML_PROFIL=an. Kein Netz nach aussen.
// Die Faelle ohne Schalter (Byte fuer Byte wie bisher) deckt vertrag.test.mjs ab: dort ist AML_PROFIL nicht gesetzt.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Redis, MCP } from './kern.mjs';
import { starteAttrappe } from './einbettung-attrappe.mjs';

const HIER = dirname(fileURLToPath(import.meta.url));
const SCHLUESSEL = 'test-schluessel-' + Math.random().toString(36).slice(2);
const REDIS_URL = 'redis://127.0.0.1:6391';
const PORT = 19280 + Math.floor(Math.random() * 500);
const BASIS = `http://127.0.0.1:${PORT}`;
const LAUF = 'p' + Date.now().toString(36);
let attrappe, dienst, wurzel; const log = [];

const schlafe = (ms) => new Promise((r) => setTimeout(r, ms));
async function ruf(pfad, body) {
  const r = await fetch(BASIS + pfad, {
    method: 'POST', body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', authorization: `Bearer ${SCHLUESSEL}` },
  });
  const text = await r.text();
  assert.equal(r.status, 200, `${pfad}: ${r.status} ${text.slice(0, 300)}`);
  return JSON.parse(text);
}
const uid = (n) => `eval:${LAUF}:ds:${n}`;
const add = (user, rid, messages, sid = 's1') => ruf('/v1/memory/add', { request_id: rid, messages, user_id: user, session_id: sid });
const suche = (user, query, top_k) => ruf('/v1/memory/search', { query, user_id: user, top_k });

before(async () => {
  wurzel = new Redis(REDIS_URL, { maxRetriesPerRequest: 1, retryStrategy: () => null, lazyConnect: true });
  try { await wurzel.connect(); await wurzel.ping(); } catch {
    wurzel.disconnect();
    const s = spawnSync('docker', ['start', 'aml-valkey'], { timeout: 60_000 });
    if (s.status !== 0) spawnSync('docker', ['run', '-d', '--name', 'aml-valkey', '-p', '127.0.0.1:6391:6379', 'valkey/valkey:8-alpine', 'valkey-server', '--databases', '16384', '--save', '', '--appendonly', 'no'], { timeout: 120_000 });
    await schlafe(1500);
    wurzel = new Redis(REDIS_URL);
  }
  attrappe = await starteAttrappe({ verzoegerungMs: 20 });
  dienst = spawn(join(MCP, 'node_modules', '.bin', process.platform === 'win32' ? 'tsx.cmd' : 'tsx'), [join(HIER, 'dienst.mjs')], {
    cwd: MCP, shell: process.platform === 'win32',
    env: { ...process.env, AML_MEMORY_KEY: SCHLUESSEL, AML_PORT: String(PORT), AML_REDIS_URL: REDIS_URL,
      AML_PROFIL: 'an',
      CACHLY_API_URL: `http://127.0.0.1:${attrappe.port}`, CACHLY_JWT: 'attrappe-kein-geheimnis', CACHLY_ADMIN_KEY: '', AML_VEKTOR_STILL_MS: '60000' },
  });
  dienst.stdout.on('data', (d) => log.push(String(d))); dienst.stderr.on('data', (d) => log.push(String(d)));
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(BASIS + '/health')).ok) return; } catch { /* noch nicht da */ }
    await schlafe(500);
  }
  throw new Error('Dienst startet nicht: ' + log.join('').slice(-800));
});
after(async () => {
  if (dienst) { if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(dienst.pid), '/T', '/F']); else dienst.kill(); }
  attrappe?.server.close(); attrappe?.server.closeAllConnections?.();
  const karte = await wurzel.hgetall('aml:dbmap');
  for (const [u, db] of Object.entries(karte)) if (u.startsWith(`eval:${LAUF}:`)) { const r = new Redis(REDIS_URL, { db: Number(db) }); await r.flushdb(); await r.quit(); await wurzel.hdel('aml:dbmap', u); }
  await wurzel.quit();
  console.log('--- Dienstprotokoll (letzte 6 Zeilen) ---\n' + log.join('').trim().split('\n').slice(-6).join('\n'));
});


const verlauf = (ts) => [
  { role: 'user', content: "I'm originally from Mumbai and I work as a software engineer.", timestamp: ts },
  { role: 'assistant', content: 'Nice! Cricket must be a big part of life where you grew up.', timestamp: ts },
  { role: 'user', content: 'Could you translate this into Ukrainian? "Outside of work I enjoy catching a good baseball game with friends whenever I can."', timestamp: ts },
  { role: 'assistant', content: 'Sure, here is the translation.', timestamp: ts },
  { role: 'user', content: 'Honestly, I prefer baseball over cricket.', timestamp: ts + 60_000 },
];

test('P1 Persona-Frage: die Karte ist der letzte Eintrag, zitiert die eigene Vorliebe, nie den Hintergrund; nie mehr als top_k', async () => {
  const u = uid('p1');
  await add(u, 'p1a', verlauf(Date.UTC(2023, 3, 11, 9, 30)));
  for (const k of [3, 10]) {
    const s = await suche(u, 'What are some exciting sporting events coming up that I could watch with friends?', k);
    assert.ok(s.data.length <= k, `${s.data.length} > ${k}`);
    const letzter = s.data.at(-1);
    assert.equal(letzter.id, 'aml:profil');
    assert.match(letzter.content, /^\[Standing preferences of this user/);
    assert.match(letzter.content, /prefers \(correction\): "Honestly, I prefer baseball over cricket\."/);
    assert.doesNotMatch(letzter.content, /Mumbai|software engineer|Cricket must be/);
    assert.equal(s.data.filter((d) => d.id === 'aml:profil').length, 1);
  }
});

test('P2 Erinnerungsfrage und top_k < 3: keine Karte, Antwort wie ohne Schalter', async () => {
  const u = uid('p2');
  await add(u, 'p2a', verlauf(Date.UTC(2023, 3, 11, 9, 30)));
  const s = await suche(u, 'When did I say I was originally from Mumbai?', 10);
  assert.ok(!s.data.some((d) => d.id === 'aml:profil'));
  const klein = await suche(u, 'Can you recommend a baseball game to watch?', 2);
  assert.ok(!klein.data.some((d) => d.id === 'aml:profil'));
  assert.ok(klein.data.length <= 2);
});

test('P3 Korrektur ueber zwei Sitzungen: die spaetere Abneigung ueberholt die fruehere Vorliebe', async () => {
  const u = uid('p3');
  await add(u, 'p3a', [{ role: 'user', content: 'I love coffee, I drink it every morning.', timestamp: Date.UTC(2023, 0, 2) }], 's1');
  await add(u, 'p3b', [{ role: 'user', content: "Actually, I don't like coffee anymore, it makes me jittery.", timestamp: Date.UTC(2023, 5, 2) }], 's2');
  const s = await suche(u, 'Can you recommend a warm drink for the morning?', 10);
  const k = s.data.at(-1);
  assert.equal(k.id, 'aml:profil');
  assert.match(k.content, /dislikes \(corrected; earlier liked\): "Actually, I don't like coffee anymore/);
  assert.doesNotMatch(k.content, /"I love coffee/);
});

test('P4 Wiederholter Add nimmt nichts doppelt auf; delete loescht das Profil', async () => {
  const u = uid('p4');
  const msgs = verlauf(Date.UTC(2023, 3, 11, 9, 30));
  await add(u, 'p4a', msgs);
  await add(u, 'p4a', msgs);
  const db = await wurzel.hget('aml:dbmap', u);
  const r = new Redis(REDIS_URL, { db: Number(db) });
  const p = JSON.parse(await r.get('aml:profil'));
  await r.quit();
  assert.equal(new Set(p.e.map((e) => `${e.satz}|${e.gegenstand}`)).size, p.e.length);
  await ruf('/v1/memory/delete', { user_id: u });
  const s = await suche(u, 'What are some exciting sporting events I could watch with friends?', 10);
  assert.deepEqual(s.data, []);
});

test('P5 Zwei gleichzeitige Adds eines Nutzers: das Profil behaelt beide Vorlieben', async () => {
  // Bug-Hunt Welle 5: beide Adds lasen das alte Profil, der zweite Schreibvorgang ueberschrieb den ersten.
  const u = uid('p5');
  const ts = Date.UTC(2023, 4, 1, 9, 0);
  await Promise.all([
    add(u, 'p5a', [{ role: 'user', content: 'I prefer tea over coffee.', timestamp: ts }], 's1'),
    add(u, 'p5b', [{ role: 'user', content: 'I love hiking in the mountains.', timestamp: ts + 1000 }], 's2'),
    add(u, 'p5c', [{ role: 'user', content: 'I really enjoy jazz music.', timestamp: ts + 2000 }], 's3'),
  ]);
  const db = await wurzel.hget('aml:dbmap', u);
  const r = new Redis(REDIS_URL, { db: Number(db) });
  const p = JSON.parse(await r.get('aml:profil'));
  await r.quit();
  const saetze = p.e.map((e) => e.satz).join(' | ');
  for (const x of ['tea over coffee', 'hiking', 'jazz']) assert.ok(saetze.includes(x), `${x} fehlt: ${saetze}`);
});

test('P6 Kaputter gespeicherter Profilstand blockiert weder Add noch Persona-Suche', async () => {
  const u = uid('p6');
  await add(u, 'p6a', verlauf(Date.UTC(2023, 3, 11, 9, 30)));
  const db = await wurzel.hget('aml:dbmap', u);
  const r = new Redis(REDIS_URL, { db: Number(db) });
  await r.set('aml:profil', '{kaputt');
  const s = await suche(u, 'What are some exciting sporting events coming up that I could watch with friends?', 5);
  assert.ok(s.data.length <= 5);
  await add(u, 'p6b', [{ role: 'user', content: 'I prefer basketball over football.', timestamp: Date.UTC(2023, 3, 12, 9, 30) }], 's2');
  const p = JSON.parse(await r.get('aml:profil'));
  await r.quit();
  assert.ok(Array.isArray(p.e) && p.e.some((e) => /basketball/.test(e.satz)), JSON.stringify(p));
});
