// Zusammenspiel von AML_PROFIL=an und AML_ZEITLEISTE=auto (dienst.mjs): Zeitleiste vorn, Profil-Karte hinten, zusammen nie mehr als top_k.   Aus dem Arbeitsbaum-Wurzelordner:
//   timeout 900 node --test sdk/mcp/aml-service/zeitleiste-profil-dienst.test.mjs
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
const PORT = 20380 + Math.floor(Math.random() * 500);
const BASIS = `http://127.0.0.1:${PORT}`;
const LAUF = 'zp' + Date.now().toString(36);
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
      AML_PROFIL: 'an', AML_ZEITLEISTE: 'auto',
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


const NUTZER = (satz, tag) => [{ role: 'user', content: satz, timestamp: Date.UTC(2023, 3, tag, 9, 30) }];

test('ZP1 Reihenfolge- und Persona-Frage: Zeitleiste vorn, Karte hinten, zusammen hoechstens top_k', async () => {
  const u = uid('zp1');
  await add(u, 'zp1a', NUTZER('Honestly, I prefer baseball over cricket.', 1), 's1');
  await add(u, 'zp1b', NUTZER('Last week I watched a baseball game with friends at the stadium.', 8), 's2');
  await add(u, 'zp1c', NUTZER('I bought tickets for another baseball game with friends.', 15), 's3');
  for (let i = 0; i < 4; i++) await add(u, `zp1f${i}`, [{ role: 'user', content: `Grocery note ${i}: buy oat milk and bread.`, timestamp: Date.UTC(2023, 3, 20 + i, 10, 0) }], `f${i}`);
  const frage = 'In what order would you recommend I watch some exciting baseball games with friends?';
  for (const k of [3, 5, 10]) {
    const s = await suche(u, frage, k);
    assert.ok(s.data.length <= k, `${s.data.length} > ${k}: ${JSON.stringify(s.data.map((d) => d.id))}`);
    assert.equal(s.data.at(-1).id, 'aml:profil');
    // k = 3: nach Abzug der Karte bleiben zwei Treffer, die Zeitleiste braucht aber nach dem Weichen noch zwei. Dann entfaellt sie.
    if (k >= 5) { assert.equal(s.data[0].id, 'aml:zeitleiste', JSON.stringify(s.data.map((d) => d.id))); assert.equal(s.data.filter((d) => d.id === 'aml:zeitleiste').length, 1); }
    assert.equal(s.data.filter((d) => d.id === 'aml:profil').length, 1);
  }
});
