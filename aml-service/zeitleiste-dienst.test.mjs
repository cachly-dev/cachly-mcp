// Vertrags-Pruefreihe fuer AML_ZEITLEISTE=auto und AML_MEHRSCHRITT=auto (dienst.mjs).   Aus dem Arbeitsbaum-Wurzelordner:
//   timeout 900 node --test sdk/mcp/aml-service/zeitleiste-dienst.test.mjs
// Startet selbst: aml-valkey (falls nicht da), Einbettungs-Attrappe, Dienst mit beiden Schaltern. Kein Netz nach aussen.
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
const PORT = 19880 + Math.floor(Math.random() * 500);
const BASIS = `http://127.0.0.1:${PORT}`;
const LAUF = 'z' + Date.now().toString(36);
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
      AML_ZEITLEISTE: 'auto', AML_MEHRSCHRITT: 'auto',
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

test('Z1 Reihenfolge-Frage: Zeitleiste vorn, hoechstens top_k Eintraege, woertliche Saetze', async () => {
  const u = uid('z1');
  await add(u, 'z1a', [{ role: 'user', content: 'Today I adopted a kitten named Pixel.', timestamp: Date.UTC(2023, 2, 1, 10, 0) }], 's1');
  await add(u, 'z1b', [{ role: 'user', content: 'I bought a scratching post for Pixel the kitten.', timestamp: Date.UTC(2023, 2, 15, 18, 30) }], 's2');
  await add(u, 'z1c', [{ role: 'user', content: 'Pixel the kitten had her first vet visit.', timestamp: Date.UTC(2023, 3, 2, 9, 0) }], 's3');
  const s = await suche(u, 'Can you list the order in which I did things for my kitten Pixel?', 10);
  assert.equal(s.data[0].id, 'aml:zeitleiste', JSON.stringify(s.data));
  const leiste = s.data[0].content;
  assert.match(leiste, /^Timeline of the memories below, oldest first/);
  const reihe = ['adopted a kitten', 'scratching post', 'first vet visit'].map((x) => leiste.indexOf(x));
  assert.ok(reihe.every((i) => i > 0) && reihe[0] < reihe[1] && reihe[1] < reihe[2], leiste);
  assert.match(leiste, /S2 · 15 March 2023 \(\+14 days\)/);
  assert.ok(s.data.length <= 10);
  // top_k voll: die Zeitleiste ersetzt den rangschwaechsten Treffer, die Antwort bleibt bei top_k.
  const k3 = await suche(u, 'Can you list the order in which I did things for my kitten Pixel?', 3);
  assert.equal(k3.data.length, 3);
  assert.equal(k3.data[0].id, 'aml:zeitleiste');
});

test('Z2 Gewoehnliche Frage: keine Zeitleiste, Antwort wie ohne Schalter', async () => {
  const u = uid('z2');
  await add(u, 'z2a', [{ role: 'user', content: 'My favourite colour is teal.', timestamp: Date.UTC(2023, 5, 1, 10, 0) }], 's1');
  const s = await suche(u, 'What is my favourite colour?', 5);
  assert.ok(s.data.length >= 1);
  assert.ok(!s.data.some((d) => d.id === 'aml:zeitleiste'));
});

test('Z3 Mehr-Sitzungs-Frage: Teilfragen holen beide Sitzungen', async () => {
  const u = uid('z3');
  await add(u, 'z3a', [{ role: 'user', content: 'I spent 3 hours painting a landscape with watercolours.', timestamp: Date.UTC(2023, 6, 1, 10, 0) }], 's1');
  await add(u, 'z3b', [{ role: 'user', content: 'Knitting a scarf took me 5 hours this weekend.', timestamp: Date.UTC(2023, 6, 9, 10, 0) }], 's2');
  for (let i = 0; i < 6; i++) await add(u, `z3f${i}`, [{ role: 'user', content: `Grocery note ${i}: buy oat milk and bread.`, timestamp: Date.UTC(2023, 6, 10 + i, 10, 0) }], `f${i}`);
  const s = await suche(u, 'How many hours did I spend on painting and knitting in total?', 5);
  const inhalte = s.data.map((d) => d.content).join('\n');
  assert.match(inhalte, /painting a landscape/);
  assert.match(inhalte, /Knitting a scarf/);
  const stat = await (await fetch(BASIS + '/stat', { headers: { authorization: `Bearer ${SCHLUESSEL}` } })).json();
  assert.ok(stat.teilfragen >= 2, JSON.stringify(stat));
});

test('Z4 Reihenfolge-Frage ohne Datum: kein Treffer weicht, wenn keine Zeitleiste entsteht', async () => {
  // Bug-Hunt Welle 5: der schwaechste Treffer wich vor baueZeitleiste; ohne zwei datierte Eintraege kam
  // null zurueck, und die Antwort hatte einen Treffer weniger als top_k (top_k=2 -> 1).
  const u = uid('z4');
  await add(u, 'z4a', [{ role: 'user', content: 'Today I adopted a kitten named Momo.' }], 's1');
  await add(u, 'z4b', [{ role: 'user', content: 'I bought a scratching post for Momo the kitten.' }], 's2');
  await add(u, 'z4c', [{ role: 'user', content: 'Momo the kitten had her first vet visit.' }], 's3');
  const frage = 'Can you list the order in which I did things for my kitten Momo?';
  const voll = await suche(u, frage, 10);
  assert.ok(!voll.data.some((d) => d.id === 'aml:zeitleiste'), JSON.stringify(voll.data));
  const treffer = voll.data.length;
  assert.ok(treffer >= 2, `${treffer}`);
  const k2 = await suche(u, frage, 2);
  assert.equal(k2.data.length, Math.min(2, treffer), JSON.stringify(k2.data));
  assert.ok(!k2.data.some((d) => d.id === 'aml:zeitleiste'));
});
