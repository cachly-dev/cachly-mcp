// Projekte trennen im AML-Dienst nichts: der Mandant ist die Datenbank je user_id.
//   timeout 300 node --test sdk/mcp/aml-service/projekt.test.mjs
//
// brain.ts stempelt seit MCP 0.14.85 (#2109) jede Lektion mit dem Git-Projekt des Startordners und blendet fremde aus. Im
// Editor ist das richtig. Hier hiess es: Dienst aus Repo A gefuettert, aus Repo B neu gestartet, und Erinnerungen fehlten still.
// Braucht wie vertrag.test.mjs einen Valkey oder Redis mit genug Datenbanken auf 127.0.0.1:6391. Kein Netz nach aussen.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Redis, MCP } from './kern.mjs';
import { starteAttrappe } from './einbettung-attrappe.mjs';

const HIER = dirname(fileURLToPath(import.meta.url)); const REDIS_URL = 'redis://127.0.0.1:6391'; const KEY = 'projekt-probe';
const LAUF = `projekt-${Date.now().toString(36)}`; const PORT = 19300 + Math.floor(Math.random() * 400);
const w = mkdtempSync(join(tmpdir(), 'aml-projekt-')); const heim = join(w, 'heim'); let attrappe;

/** Ein Git-Projekt mit eigenem Remote, also eigener Projekt-Kennung. */
function repo(name) {
  const o = join(w, name); mkdirSync(o);
  for (const a of [['init', '-q'], ['remote', 'add', 'origin', `https://github.com/beispiel/${name}.git`]]) assert.equal(spawnSync('git', ['-C', o, ...a]).status, 0);
  return o;
}
/** Startet den Dienst im Ordner `cwd`, ruft `f` und beendet ihn wieder. */
async function dienstIn(cwd, f) {
  const p = spawn(join(MCP, 'node_modules', '.bin', process.platform === 'win32' ? 'tsx.cmd' : 'tsx'), [join(HIER, 'dienst.mjs')], {
    cwd, shell: process.platform === 'win32',
    env: { ...process.env, HOME: heim, USERPROFILE: heim, CLAUDE_PROJECT_DIR: '', CACHLY_WORKSPACE: '', CACHLY_PROJEKT_TRENNUNG: '', CACHLY_LESER: 'off',
      AML_MEMORY_KEY: KEY, AML_PORT: String(PORT), AML_REDIS_URL: REDIS_URL, CACHLY_API_URL: `http://127.0.0.1:${attrappe.port}`, CACHLY_JWT: 'attrappe-kein-geheimnis' },
  });
  let log = ''; for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { log += d; });
  const ruf = async (pfad, k) => {
    const r = await fetch(`http://127.0.0.1:${PORT}/v1/memory/${pfad}`, { method: 'POST', headers: { authorization: `Bearer ${KEY}` }, body: JSON.stringify(k) });
    assert.equal(r.status, 200, log.slice(-400)); return r.json();
  };
  try {
    for (let i = 0; ; i++) {
      try { if ((await fetch(`http://127.0.0.1:${PORT}/health`)).ok) break; } catch { /* noch nicht da */ }
      if (i > 120 || p.exitCode !== null) throw new Error(`Dienst startet nicht: ${log.slice(-600)}`);
      await new Promise((r) => setTimeout(r, 250));
    }
    return await f(ruf);
  } finally { p.kill(); if (p.exitCode === null) await new Promise((r) => p.once('exit', r)); }
}
before(async () => { mkdirSync(heim); attrappe = await starteAttrappe(); });
after(async () => {
  attrappe?.server.close(); attrappe?.server.closeAllConnections?.();
  const r = new Redis(REDIS_URL);
  for (const [u, db] of Object.entries(await r.hgetall('aml:dbmap'))) if (u.startsWith(LAUF)) { const d = new Redis(REDIS_URL, { db: Number(db) }); await d.flushdb(); await d.quit(); await r.hdel('aml:dbmap', u); }
  await r.quit(); rmSync(w, { recursive: true, force: true });
});

const SAETZE = ['My sister Clara adopted a greyhound in May.', 'I painted the kitchen dark green.', 'The dentist moved my appointment to Friday.', 'We sold the old motorbike to a colleague.'];
const nachrichten = SAETZE.map((content, i) => ({ role: 'user', content, timestamp: 1.7e12 + i * 86_400_000 }));
/** Frage -> der Satz, der sie beantwortet. */
const FRAGEN = [['Which color did I paint the kitchen?', 1], ['Who adopted a greyhound?', 0], ['Who bought the old motorbike?', 3]];

test('aus einem anderen Repo neu gestartet: jede Erinnerung ist noch da, die Antworten sind bytegleich', async () => {
  const [a, b] = [repo('laufordner-eins'), repo('auswertung-zwei')]; const user = `${LAUF}-u1`;
  const frage = async (ruf) => { const aus = []; for (const [query] of FRAGEN) aus.push(await ruf('search', { user_id: user, query, top_k: 20 })); return aus; };
  const vorher = await dienstIn(a, async (ruf) => {
    await ruf('add', { request_id: `${LAUF}-1`, user_id: user, session_id: 's1', messages: nachrichten });
    return frage(ruf);
  });
  FRAGEN.forEach(([query, i], n) => assert.ok(vorher[n].data.some((x) => x.content.includes(SAETZE[i])), `schon im selben Repo fehlt die Antwort: ${query}`));
  assert.deepEqual(await dienstIn(b, frage), vorher);
});
