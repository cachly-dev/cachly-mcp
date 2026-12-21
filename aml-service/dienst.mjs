// Add/Search-Dienst fuer das Agent Memory Leaderboard (Vertrag memory-api-v1.1), nur auf 127.0.0.1.
//   GET /health   POST /v1/memory/add   POST /v1/memory/search   POST /v1/memory/delete {user_id}
// Start (aus sdk/mcp):  AML_MEMORY_KEY=... node_modules/.bin/tsx aml-service/dienst.mjs
// Umgebung: AML_MEMORY_KEY (Pflicht), AML_PORT (8780), AML_REDIS_URL (redis://127.0.0.1:6391), AML_MAX_ADD (16),
//   AML_AUFFUELLEN (aus), AML_ADD_ZEIT_MS (1500000), AML_VEKTOR_STILL_MS (300000), AML_MAX_DB (16384), AML_INSTANZ_ID,
//   AML_ZEITORDNUNG (an), AML_STUECKE (zeit), AML_MARKE (tag),
//   AML_CORTEX (aus), AML_CORTEX_GEWICHT (0.5), AML_CORTEX_KETTE (0), AML_CORTEX_ZEIT_MS (300), CORTEX_RSD_BIN, AML_CORTEX_SOCKET,
//   AML_ZEITLEISTE (aus | auto | immer), AML_MEHRSCHRITT (aus | zerlegen | auto)
//   AML_PROFIL (aus)
import http from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { Redis, ladeBrain, keinApi, stuecke, vektorenAbwarten, lektionsText, uhrzeitMarke, mitMarke } from './kern.mjs';
import { starteCortex, namensraum, alsErinnerungen, fusioniere, ersetzungen, enthaltung } from './cortex.mjs';
import { baueZeitleiste, zeitleisteFuer, ZEITLEISTE_MODI } from './zeitleiste.mjs';
import { mehrschrittSuche, MEHRSCHRITT_MODI } from './mehrschritt.mjs';

// Der ganze Dienst rechnet in UTC. Die Sitzungsmarke ("[session of 11 April 2023]") liest den Zeitstempel in
// UTC; die Ergaenzung hinter "today"/"yesterday" (zeit-normalisieren.ts) las ihn in der Ortszeit des Rechners.
// Auf einem Rechner in Berlin bekam so jede Sitzung nach 22/23 Uhr UTC "today (Folgetag)" — LongMemEval
// 13./14.11.2026: 7,4 % der Sitzungen, Zeitfragen mit solchem Beleg 7 von 14 richtig. Vertragstest 12.
process.env.TZ = 'UTC';

const PORT = Number(process.env.AML_PORT ?? 8780);
const HOST = process.env.AML_HOST ?? '127.0.0.1'; // im Container 0.0.0.0; nach aussen oeffnet nur compose.yml und nur auf 127.0.0.1
const REDIS_URL = process.env.AML_REDIS_URL ?? 'redis://127.0.0.1:6391';
const KEY = process.env.AML_MEMORY_KEY ?? '';
const MAX_ADD = Number(process.env.AML_MAX_ADD ?? 16);
const AUFFUELLEN = /^(1|an|ja|true)$/i.test(process.env.AML_AUFFUELLEN ?? '');
// Treffer aelteste zuerst (Standard). AML_ZEITORDNUNG=aus liefert sie in Rangfolge wie vor dem 14.11.2026.
const ZEITORDNUNG = !/^(0|aus|nein|false|off)$/i.test(process.env.AML_ZEITORDNUNG ?? 'an');
// Stueckelung beim Add (kern.mjs stuecke): 'zeit' (Standard, wie bis 14.11.2026) packt alle Nachrichten eines
// Zeitstempels in Stuecke bis 1.500 Zeichen, ohne Rolle. 'nachricht' legt je Nachricht einen Eintrag an, Rolle davor.
// 'nutzer' = 'zeit' plus jede Nutzernachricht als eigener kurzer Eintrag (Suche wirft ihn weg, wenn sein Stueck da ist).
const STUECKE = (process.env.AML_STUECKE ?? 'zeit').toLowerCase();
// Marke vor jedem Eintrag: 'tag' (Standard, "[session of 11 April 2023]") oder 'uhrzeit'
// ("[2023-04-11 09:30 · #12]", Weltzeit und laufende Einlese-Nummer je Nutzer).
const MARKE = (process.env.AML_MARKE ?? 'tag').toLowerCase();
// cortex-rs v2 als zweiter Kanal (cortex.mjs). Standard aus: ohne AML_CORTEX=an aendert sich nichts.
const CORTEX_AN = /^(1|an|ja|true|on)$/i.test(process.env.AML_CORTEX ?? '');
// Gewicht der cortex-Liste in der RRF gegen smart_recall. 0,5 = cortex ergaenzt, verdraengt die Spitze
// der dichten Suche aber selten. NICHT end-to-end gemessen (dafuer braucht es den OmniMemEval-Lauf).
const CORTEX_GEWICHT = Number(process.env.AML_CORTEX_GEWICHT ?? 0.5);
// Kettenerweiterung (caused_by) fuer die besten N cortex-Treffer; 0 = aus (Dev-Ablation LongMemEval).
const CORTEX_KETTE = Number(process.env.AML_CORTEX_KETTE ?? 0);
const CORTEX_ZEIT_MS = Number(process.env.AML_CORTEX_ZEIT_MS ?? 300);
// Kalibrierte Enthaltung aus cortex (answer.abstain/confidence): 'aus' (Standard, Antwort unveraendert),
// 'melden' (abstain, confidence, abstain_threshold in der search-Antwort), 'leeren' (dazu data: [] bei
// Enthaltung). Schwelle: AML_CORTEX_SCHWELLE (Standard: die der Engine, 0,25). NICHT end-to-end gemessen.
const CORTEX_ENTHALTUNG = (process.env.AML_CORTEX_ENTHALTUNG ?? 'aus').toLowerCase();
const CORTEX_SCHWELLE = process.env.AML_CORTEX_SCHWELLE === undefined ? undefined : Number(process.env.AML_CORTEX_SCHWELLE);
// Latest-Valid-Wins (cortex-rs `latest_valid_auto`): bei Fragen nach dem aktuellen Stand nimmt die juengste
// Fassung desselben Gegenstands den besten Platz. Standard an, wenn cortex an ist; AML_CORTEX_AKTUELL=aus schaltet ab.
const CORTEX_AKTUELL = !/^(0|aus|nein|false|off)$/i.test(process.env.AML_CORTEX_AKTUELL ?? 'an');
// Zeitleiste (zeitleiste.mjs) vor den Treffern: 'auto' nur bei Reihenfolge- und Zeitfragen (BEAM event_ordering,
// LongMemEval temporal-reasoning), 'immer' bei jeder Frage. Ersetzt den rangschwaechsten Treffer, wenn top_k voll
// ist: die Antwort bleibt bei hoechstens top_k Eintraegen. Standard aus. NICHT end-to-end gemessen.
const ZEITLEISTE = (process.env.AML_ZEITLEISTE ?? 'aus').toLowerCase();
// Mehrschritt-Suche (mehrschritt.mjs): 'zerlegen' = Frage plus Teilfragen parallel, 'auto' = dazu bei
// Mehr-Sitzungs-Fragen genau ein Brueckensprung. Standard aus (eine smart_recall wie bisher). NICHT end-to-end gemessen.
const MEHRSCHRITT = (process.env.AML_MEHRSCHRITT ?? 'aus').toLowerCase();
// Stehende Vorlieben und Persona-Profil (profil.mjs). Standard aus: ohne AML_PROFIL=an wird profil.mjs nicht geladen.
const PROFIL_AN = /^(1|an|ja|true|on)$/i.test(process.env.AML_PROFIL ?? '');
const ADD_ZEIT_MS = Number(process.env.AML_ADD_ZEIT_MS ?? 1_500_000);
const STILL_MS = Number(process.env.AML_VEKTOR_STILL_MS ?? 300_000);
const MAX_DB = Number(process.env.AML_MAX_DB ?? 16384);
const INSTANZ_ID = process.env.AML_INSTANZ_ID ?? '0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a0a';
const MAX_VERBINDUNGEN = 256;
const MAX_BODY = 8 * 1024 * 1024;
if (!KEY) { console.error('AML_MEMORY_KEY fehlt'); process.exit(2); }
if (!['zeit', 'nachricht', 'nutzer'].includes(STUECKE)) { console.error('AML_STUECKE muss zeit, nachricht oder nutzer sein'); process.exit(2); }
if (!['aus', 'melden', 'leeren'].includes(CORTEX_ENTHALTUNG)) { console.error('AML_CORTEX_ENTHALTUNG muss aus, melden oder leeren sein'); process.exit(2); }
if (CORTEX_SCHWELLE !== undefined && !(CORTEX_SCHWELLE >= 0 && CORTEX_SCHWELLE <= 1)) { console.error('AML_CORTEX_SCHWELLE muss zwischen 0 und 1 liegen'); process.exit(2); }
if (!ZEITLEISTE_MODI.includes(ZEITLEISTE)) { console.error(`AML_ZEITLEISTE muss ${ZEITLEISTE_MODI.join(', ')} sein`); process.exit(2); }
if (!MEHRSCHRITT_MODI.includes(MEHRSCHRITT)) { console.error(`AML_MEHRSCHRITT muss ${MEHRSCHRITT_MODI.join(', ')} sein`); process.exit(2); }
if (MARKE !== 'tag' && MARKE !== 'uhrzeit') { console.error('AML_MARKE muss tag oder uhrzeit sein'); process.exit(2); }
if (!/^redis:\/\/(127\.0\.0\.1|localhost)[:/]/.test(REDIS_URL)) { console.error('AML_REDIS_URL muss auf 127.0.0.1 zeigen'); process.exit(2); }

const brainTool = await ladeBrain();
const profilMod = PROFIL_AN ? await import('./profil.mjs') : null;
const cortex = CORTEX_AN ? await starteCortex({ zeitlimitMs: Math.max(CORTEX_ZEIT_MS, 5000) }) : null;
if (cortex) { const stop = () => cortex.stop(); process.on('exit', stop); for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { stop(); process.exit(0); }); }
const sha = (s) => createHash('sha256').update(s).digest('hex');
const kurz = (u) => (u.length > 14 ? `${u.slice(0, 6)}..${sha(u).slice(0, 6)}` : u);
class Fehler extends Error { constructor(status, reason) { super(reason); this.status = status; this.reason = reason; } }

// ── Valkey: eine Verbindung auf DB 0 fuer die Zuordnung, je DB eine weitere (begrenzt) ──
const wurzel = new Redis(REDIS_URL, { db: 0, maxRetriesPerRequest: 3 });
const pool = new Map(); // db -> {r, busy, zuletzt}
async function mitDb(db, f) {
  let e = pool.get(db);
  if (!e) {
    if (pool.size >= MAX_VERBINDUNGEN) {
      const idle = [...pool.entries()].filter(([, x]) => x.busy === 0).sort((a, b) => a[1].zuletzt - b[1].zuletzt);
      for (const [d, x] of idle.slice(0, Math.max(1, pool.size - MAX_VERBINDUNGEN + 32))) { pool.delete(d); x.r.quit().catch(() => {}); }
    }
    const r = new Redis(REDIS_URL, { db, maxRetriesPerRequest: 3, commandTimeout: 60_000 });
    e = { r, busy: 0, zuletzt: 0 }; pool.set(db, e);
  }
  e.busy++; e.zuletzt = Date.now();
  try { return await f(e.r); } finally { e.busy--; }
}

/**
 * Eine Verbindung aus dem Vorrat nehmen, wenn sie gerade niemand nutzt. Die naechste Anfrage baut eine neue
 * auf — und mit ihr frische Bestaende im Arbeitsspeicher (handlers/brain.ts haelt sie je Verbindung).
 */
function verbindungVergessen(db) {
  const e = pool.get(db);
  if (e && e.busy === 0) { pool.delete(db); e.r.quit().catch(() => {}); }
}
const DB_FREI = 'aml:dbfrei';

const zuordnungLaeuft = new Map();
function dbFuer(userId, anlegen) {
  const lies = async () => {
    const v = await wurzel.hget('aml:dbmap', userId);
    if (v !== null) return Number(v);
    if (!anlegen) return null;
    // Erst eine Datenbank wiederverwenden, die eine Loeschung frei gemacht hat (geleert, siehe loesche).
    const frei = await wurzel.spop(DB_FREI);
    if (frei !== null) { verbindungVergessen(Number(frei)); await wurzel.hset('aml:dbmap', userId, frei); return Number(frei); }
    const n = await wurzel.incr('aml:dbnext');
    if (n >= MAX_DB) { await wurzel.decr('aml:dbnext'); throw new Fehler(503, `Datenbankgrenze erreicht (${MAX_DB - 1} user_id); aml-service/loeschen.mjs ausfuehren oder Dienst mit mehr Datenbanken starten`); }
    await wurzel.hset('aml:dbmap', userId, n);
    return n;
  };
  if (!anlegen) return lies();
  let p = zuordnungLaeuft.get(userId);
  if (!p) { p = lies().finally(() => zuordnungLaeuft.delete(userId)); zuordnungLaeuft.set(userId, p); }
  return p;
}

// ── Eingabepruefung ──
const nichtLeer = (x) => typeof x === 'string' && x.trim() !== '';
function inhalt(c) { // Zeichenkette oder Teile [{type:'text', text}]
  if (typeof c === 'string') return c;
  if (Array.isArray(c) && c.length && c.every((t) => t && t.type === 'text' && typeof t.text === 'string')) return c.map((t) => t.text).join('\n');
  return null;
}
function pruefeAdd(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw new Fehler(422, 'Body muss ein Objekt sein');
  for (const f of ['request_id', 'user_id', 'session_id']) if (!nichtLeer(b[f])) throw new Fehler(422, `${f} fehlt oder ist leer`);
  if (!Array.isArray(b.messages) || b.messages.length === 0) throw new Fehler(422, 'messages muss ein nicht leeres Array sein');
  const messages = b.messages.map((m, i) => {
    if (!m || typeof m !== 'object') throw new Fehler(422, `messages[${i}] ist kein Objekt`);
    if (m.role !== 'user' && m.role !== 'assistant') throw new Fehler(422, `messages[${i}].role muss user oder assistant sein`);
    const c = inhalt(m.content);
    if (c === null || c.trim() === '') throw new Fehler(422, `messages[${i}].content fehlt oder ist leer`);
    if (m.timestamp !== undefined && m.timestamp !== null && !Number.isFinite(m.timestamp)) throw new Fehler(422, `messages[${i}].timestamp muss eine Zahl sein`);
    return { role: m.role, content: c, timestamp: m.timestamp ?? undefined };
  });
  return { request_id: b.request_id, user_id: b.user_id, session_id: b.session_id, messages };
}
function pruefeSearch(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw new Fehler(422, 'Body muss ein Objekt sein');
  const query = inhalt(b.query);
  if (query === null || query.trim() === '') throw new Fehler(422, 'query fehlt oder ist leer');
  if (!nichtLeer(b.user_id)) throw new Fehler(422, 'user_id fehlt oder ist leer');
  if (!Number.isInteger(b.top_k) || b.top_k < 1 || b.top_k > 1000) throw new Fehler(422, 'top_k muss eine ganze Zahl von 1 bis 1000 sein');
  if (b.options !== undefined && b.options !== null && !(Array.isArray(b.options) && b.options.every((o) => typeof o === 'string'))) throw new Fehler(422, 'options muss ein Array aus Zeichenketten sein');
  return { query, user_id: b.user_id, top_k: b.top_k };
}
function pruefeDelete(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw new Fehler(422, 'Body muss ein Objekt sein');
  if (!nichtLeer(b.user_id)) throw new Fehler(422, 'user_id fehlt oder ist leer');
  return { user_id: b.user_id };
}

// ── Add: idempotent, gleichzeitig, mit Obergrenze ──
let laeuft = 0; const warte = [];
async function platz() { if (laeuft < MAX_ADD) { laeuft++; return; } await new Promise((r) => warte.push(r)); }
function frei() { const n = warte.shift(); if (n) n(); else laeuft--; }

const imFlug = new Map(); // user|request_id -> Promise
const zaehler = { add: 0, add_wiederholt: 0, add_fehler: 0, search: 0, stuecke: 0, delete: 0, cortex_ingest: 0, cortex_fehler: 0, cortex_treffer: 0, enthaltung: 0, zeitleiste: 0, teilfragen: 0, bruecke: 0, profil_eintraege: 0, profil_karten: 0 };

/** Stuecke eines Add zusaetzlich in den cortex-Namensraum des Nutzers. Fehler kosten nur den zweiten Kanal. */
async function cortexIngest(redis, userId, sessionId, liste, themen) {
  if (!cortex) return;
  try {
    const vorher = await redis.get('aml:cortex:letzt');
    const { erinnerungen, letzt } = alsErinnerungen(liste, themen, { vorher, sitzung: sessionId });
    const ns = namensraum(userId);
    await cortex.client.rufe({ op: 'ingest', ns, memories: erinnerungen });
    await cortex.client.rufe({ op: 'commit', ns });
    if (letzt) await redis.set('aml:cortex:letzt', letzt);
    zaehler.cortex_ingest += erinnerungen.length;
  } catch (e) {
    zaehler.cortex_fehler++;
    console.log(`cortex ingest FEHLER ${String(e.message).slice(0, 80)}`);
  }
}

/** cortex-Treffer und Ersetzungen; bei Ausfall oder Zeitgrenze leer (dann gilt smart_recall allein). */
async function cortexSuche(userId, query, k) {
  if (!cortex) return null;
  try {
    const r = await cortex.client.rufe({
      op: 'query', ns: namensraum(userId),
      // Weiche wie in der Ablation: Empfehlungsfrage -> pref_channel (PersonaMem), sonst user_channel
      // (LongMemEval); beide zusammen verschlechterten PersonaMem. Kein `now`: in
      // LongMemEval-S liegen 66 Beleg-Sitzungen nach dem Fragedatum, der kausale Horizont wuerde sie verwerfen.
      query: {
        text: query, k: Math.min(50, Math.max(1, k)), pref_channel: true, pref_intent_only: true, user_channel: true, chain_expand: CORTEX_KETTE, recency_weight: 0,
        ...(CORTEX_AKTUELL ? { latest_valid_auto: true } : {}),
        ...(CORTEX_SCHWELLE !== undefined ? { abstain_below: CORTEX_SCHWELLE } : {}),
      },
    }, { zeitlimitMs: CORTEX_ZEIT_MS });
    return { ids: r.answer.hits.map((h) => h.id), ersetzt: ersetzungen(r.answer), enthaltung: enthaltung(r.answer, CORTEX_ENTHALTUNG) };
  } catch (e) {
    zaehler.cortex_fehler++;
    return null;
  }
}

/** Fuehrt `f` je Schluessel streng nacheinander aus (Promise-Kette im Prozess); die Kette raeumt sich selbst ab. */
const ketten = new Map();
function nacheinander(schl, f) {
  const p = (ketten.get(schl) ?? Promise.resolve()).then(f);
  const ende = p.catch(() => {});
  ketten.set(schl, ende);
  ende.then(() => { if (ketten.get(schl) === ende) ketten.delete(schl); });
  return p;
}

async function schreibe(req) {
  const db = await dbFuer(req.user_id, true);
  return mitDb(db, async (redis) => {
    const doneKey = `aml:done:${sha(req.request_id).slice(0, 32)}`;
    if (await redis.exists(doneKey)) return { wiederholt: true, stuecke: 0 };
    const liste = stuecke(req.messages, { art: STUECKE });
    const frist = Date.now() + ADD_ZEIT_MS - 10_000;
    // Einlese-Reihenfolge je Nutzer: laufende Nummer je Stueck. Adds eines Nutzers kommen nacheinander
    // (Sitzung fuer Sitzung), also ist die Nummer die Reihenfolge im Gespraech, auch innerhalb eines Tages.
    // Nutzer-Eintraege (teilVon, AML_STUECKE=nutzer) bekommen keine eigene Nummer: sie stehen direkt hinter
    // ihrem Stueck (Folge + 0,5) und zeigen dessen Nummer.
    const haupt = liste.filter((s) => s.teilVon === undefined).length;
    const NUMMERN = ZEITORDNUNG || MARKE === 'uhrzeit';
    const basis = NUMMERN ? (await redis.incrby('aml:folge:n', haupt)) - haupt : 0;
    // Thema aus dem Text OHNE Nummer: ein wiederholter Add (neue Basis) trifft dieselben Themen und schreibt nichts doppelt.
    const themen = liste.map((s, i) => `aml:${sha(`${req.request_id}\n${i}\n${s.text}`).slice(0, 24)}`);
    await Promise.all(liste.map(async (s, i) => {
      const topic = themen[i];
      const marke = `aml:chunk:${topic}`;
      if (await redis.exists(marke)) return;
      const stelle = s.teilVon === undefined ? i : s.teilVon;
      const text = MARKE === 'uhrzeit' ? mitMarke(s.text, uhrzeitMarke(s.zeitMs, basis + stelle + 1)) : s.text;
      let letzter;
      for (let v = 1; v <= 3; v++) {
        try {
          if (s.teilVon !== undefined) await redis.hset('aml:teilvon', topic, themen[s.teilVon]);
          await brainTool('learn_from_attempts', {
            instance_id: INSTANZ_ID, topic, outcome: 'success', what_worked: text, severity: 'minor',
            tags: ['aml'], ...(s.giltAb ? { gilt_ab: s.giltAb } : {}),
          }, async () => redis, keinApi);
          await redis.zadd('aml:index', s.zeitMs || 0, topic);
          if (ZEITORDNUNG) await redis.zadd('aml:folge', basis + stelle + (s.teilVon === undefined ? 0 : 0.5), topic);
          await redis.set(marke, '1');
          return;
        } catch (e) { letzter = e; await new Promise((r) => setTimeout(r, 500 * v)); }
      }
      throw letzter;
    }));
    await cortexIngest(redis, req.user_id, req.session_id, liste, themen);
    // AML_PROFIL=an: stehende Vorlieben aus den Nutzer-Nachrichten. Vor doneKey: ein wiederholter Add nach einem
    // Fehler nimmt dieselben Saetze nicht doppelt auf (nimmAuf verwirft gleiche Saetze).
    if (profilMod) {
      // Lesen-Aendern-Schreiben je Datenbank nacheinander: zwei gleichzeitige Adds eines Nutzers (verschiedene
      // request_id, MAX_ADD erlaubt das) lasen sonst beide das alte Profil, der zweite ueberschrieb den ersten.
      await nacheinander(`profil:${db}`, async () => {
        const profil = profilMod.Profil.ausJson(await redis.get('aml:profil'));
        zaehler.profil_eintraege += profil.nimmAuf(profilMod.vorliebenAus(req.messages));
        await redis.set('aml:profil', profil.alsJson());
      });
    }
    const { luecken } = await vektorenAbwarten(redis, { stillMs: STILL_MS, frist });
    if (luecken.length) throw new Fehler(503, `Vektoren noch nicht vollstaendig (${luecken.join(', ')}); bitte wiederholen`);
    await redis.set(doneKey, '1');
    return { wiederholt: false, stuecke: liste.length };
  });
}

async function add(req) {
  const t0 = Date.now();
  const schl = `${req.user_id}\n${req.request_id}`;
  let p = imFlug.get(schl);
  if (!p) {
    p = (async () => { await platz(); try { return await schreibe(req); } finally { frei(); } })();
    imFlug.set(schl, p);
    p.then(() => imFlug.delete(schl), () => imFlug.delete(schl));
  }
  let timer;
  const frist = new Promise((_, no) => { timer = setTimeout(() => no(new Fehler(503, 'Zeitgrenze des Add erreicht; Vorgang laeuft weiter, bitte mit gleicher request_id wiederholen')), ADD_ZEIT_MS); });
  try {
    const r = await Promise.race([p, frist]);
    zaehler.add++; if (r.wiederholt) zaehler.add_wiederholt++; zaehler.stuecke += r.stuecke;
    console.log(`add user=${kurz(req.user_id)} nachrichten=${req.messages.length} stuecke=${r.stuecke} wiederholt=${r.wiederholt} dauer_s=${((Date.now() - t0) / 1000).toFixed(1)}`);
    return { success: true, request_id: req.request_id, user_id: req.user_id, session_id: req.session_id };
  } catch (e) {
    zaehler.add_fehler++;
    console.log(`add user=${kurz(req.user_id)} FEHLER ${String(e.reason ?? e.message).slice(0, 80)} dauer_s=${((Date.now() - t0) / 1000).toFixed(1)}`);
    throw e;
  } finally { clearTimeout(timer); }
}

// ── Search ──
async function search(req) {
  zaehler.search++;
  const db = await dbFuer(req.user_id, false);
  if (db === null) return { data: [] };
  return mitDb(db, async (redis) => {
    // top_k reicht als limit durch; smart_recall deckelt bei 20 (recall-tiefe.ts, TIEFE_HOECHSTENS).
    const sucheThemen = async (q) => {
      const ausgabe = String(await brainTool('smart_recall', { instance_id: INSTANZ_ID, query: q, limit: req.top_k }, async () => redis, keinApi));
      const schon = new Set(); const ids = [];
      for (const m of ausgabe.matchAll(/(aml:[0-9a-f]{24})/g)) if (!schon.has(m[1])) { schon.add(m[1]); ids.push(m[1]); }
      return ids;
    };
    const textVon = async (ids) => (await redis.mget(ids.map((t) => `cachly:lesson:best:${t}`))).map((r) => lektionsText(r) ?? '');
    // AML_MEHRSCHRITT=aus: genau eine smart_recall wie bisher (mehrschrittSuche reicht sie unveraendert durch).
    const [mehr, zweit, profilRoh] = await Promise.all([
      mehrschrittSuche(req.query, { suche: sucheThemen, textVon, modus: MEHRSCHRITT }),
      cortexSuche(req.user_id, req.query, req.top_k),
      profilMod && req.top_k >= 3 && profilMod.istPersonaFrage(req.query) ? redis.get('aml:profil') : null,
    ]);
    const themen = mehr.ids;
    const gesehen = new Set(themen);
    zaehler.teilfragen += mehr.teilfragen.length; zaehler.bruecke += mehr.bruecke.length ? 1 : 0;
    // AML_PROFIL=an: Karte der stehenden Vorlieben bei Persona-/Empfehlungsfragen. Sie zaehlt zu top_k und steht
    // am Ende (bei "ordnung": "zeit" = aktueller Stand); dafuer weicht der schwaechste Treffer.
    const profilKarte = profilRoh ? profilMod.karte(profilMod.Profil.ausJson(profilRoh), req.query) : null;
    const platzFuer = profilKarte ? req.top_k - 1 : req.top_k;
    // AML_CORTEX=an: RRF mit den cortex-Treffern; von Schicht 2 ueberholte Eintraege weichen ihrem Nachfolger.
    let treffer = zweit
      ? fusioniere(themen, zweit.ids, { gewicht: CORTEX_GEWICHT, k: platzFuer, ersetzt: zweit.ersetzt })
      : themen.slice(0, platzFuer);
    if (zweit) zaehler.cortex_treffer += treffer.filter((t) => !gesehen.has(t)).length;
    // AML_STUECKE=nutzer: ein Nutzer-Eintrag faellt weg, wenn das Stueck mit derselben Nachricht schon da
    // ist. Das Stueck bleibt: es traegt den Satz und das Gespraech drumherum.
    if (STUECKE === 'nutzer' && treffer.length > 1) {
      const quelle = await redis.hmget('aml:teilvon', ...treffer);
      const drin = new Set(treffer);
      treffer = treffer.filter((t, i) => !(quelle[i] && drin.has(quelle[i])));
    }
    if (AUFFUELLEN && treffer.length < platzFuer) {
      const alle = await redis.zrange('aml:index', 0, -1); // nach Zeit geordnet
      const schon = new Set(treffer);
      for (const t of alle) { if (treffer.length >= platzFuer) break; if (!schon.has(t)) treffer.push(t); }
    }
    const rang = new Map(treffer.map((t, i) => [t, i])); // Rang vor der Zeitordnung, fuer die Zeitleiste
    // Zeitordnung: dieselben Treffer, aelteste zuerst (Sitzungszeit, dann Einlese-Nummer, dann Rang).
    // Gemessen 13.11.2026 (BEAM, gleiche Suchergebnisse): Gesamt +1,84 gegen Kontrolle, Wissensstand +6..8.
    if (ZEITORDNUNG && treffer.length > 1) {
      const p = redis.pipeline();
      for (const t of treffer) { p.zscore('aml:index', t); p.zscore('aml:folge', t); }
      const r = await p.exec();
      const zahl = (x) => (x === null || x === undefined ? Infinity : Number(x));
      treffer = treffer
        .map((t, i) => ({ t, i, zeit: zahl(r[2 * i][1]), folge: zahl(r[2 * i + 1][1]) }))
        .sort((a, b) => a.zeit - b.zeit || a.folge - b.folge || a.i - b.i)
        .map((x) => x.t);
    }
    const roh = treffer.length ? await redis.mget(treffer.map((t) => `cachly:lesson:best:${t}`)) : [];
    let data = [];
    treffer.forEach((t, i) => { const c = lektionsText(roh[i]); if (c && c.trim()) data.push({ id: t, content: c }); });
    // AML_ZEITLEISTE: die Zeitleiste vorn; ist der Platz (top_k, mit Profil-Karte eins weniger) voll, weicht ihr der rangschwaechste Treffer.
    if (zeitleisteFuer(ZEITLEISTE, req.query) && data.length > 1) {
      // Erst die Leiste aus den Treffern OHNE den schwaechsten bauen, und nur wenn es eine gibt, weicht er.
      // Vorher wich er immer: ohne zwei datierte Eintraege (baueZeitleiste -> null) fehlte dann ein echter
      // Treffer, ohne dass eine Leiste an seiner Stelle stand (top_k=2 -> 1 Ergebnis).
      let kandidat = data;
      if (data.length >= platzFuer) {
        let schwach = 0;
        data.forEach((d, i) => { if ((rang.get(d.id) ?? Infinity) > (rang.get(data[schwach].id) ?? Infinity)) schwach = i; });
        kandidat = data.filter((_, i) => i !== schwach);
      }
      const zeiten = kandidat.length ? await redis.zmscore('aml:index', ...kandidat.map((d) => d.id)).catch(() => kandidat.map(() => null)) : [];
      const leiste = baueZeitleiste(kandidat.map((d, i) => ({ ...d, zeitMs: Number(zeiten[i]) || 0 })), req.query);
      if (leiste) { data = [{ id: 'aml:zeitleiste', content: leiste }, ...kandidat]; zaehler.zeitleiste++; }
    }
    if (profilKarte) { data.push({ id: 'aml:profil', content: profilKarte }); zaehler.profil_karten++; }
    // AML_CORTEX_ENTHALTUNG: kalibrierte Enthaltung der Engine melden (und bei 'leeren' ohne Evidenz nichts liefern).
    const enth = zweit?.enthaltung;
    if (enth) zaehler.enthaltung += enth.abstain ? 1 : 0;
    const extra = enth ? { abstain: enth.abstain, confidence: enth.confidence, abstain_threshold: enth.abstain_threshold } : {};
    const aus = enth?.leeren ? [] : data;
    return ZEITORDNUNG ? { data: aus, ordnung: 'zeit', ...extra } : { data: aus, ...extra };
  });
}

// ── Delete: alles eines Nutzers weg, alle anderen bleiben (OmniMemEval CONTRIBUTING Schritt 4, AML-Loeschpflicht) ──
async function loesche(req) {
  const db = await dbFuer(req.user_id, false);
  if (db === null) return { deleted: false, user_id: req.user_id };
  // Ein laufender oder wartender Add dieses Nutzers hat seine Datenbank schon gewaehlt; er wuerde in die
  // geleerte schreiben. Jeder Add steht in imFlug, bevor er seine Datenbank waehlt.
  for (const schl of imFlug.keys()) {
    if (schl.startsWith(`${req.user_id}\n`)) throw new Fehler(409, 'Add fuer diese user_id laeuft noch; danach erneut loeschen');
  }
  // Zuordnung zuerst loesen: ein neuer Add dieses Nutzers bekommt dann eine andere Datenbank.
  await wurzel.hdel('aml:dbmap', req.user_id);
  await mitDb(db, (redis) => redis.flushdb());
  verbindungVergessen(db);
  if (cortex) await cortex.client.rufe({ op: 'drop_ns', ns: namensraum(req.user_id) }).catch(() => { zaehler.cortex_fehler++; });
  await wurzel.sadd(DB_FREI, db);
  zaehler.delete++;
  console.log(`delete user=${kurz(req.user_id)} db=${db}`);
  return { deleted: true, user_id: req.user_id };
}

// ── HTTP ──
function berechtigt(req) {
  const h = req.headers.authorization ?? '';
  const m = /^Bearer (.+)$/.exec(h);
  if (!m) return false;
  const a = createHash('sha256').update(m[1]).digest(); const b = createHash('sha256').update(KEY).digest();
  return timingSafeEqual(a, b);
}
async function lesen(req) {
  const teile = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > MAX_BODY) throw new Fehler(413, 'Body zu gross'); teile.push(c); }
  try { return JSON.parse(Buffer.concat(teile).toString('utf8') || 'null'); } catch { throw new Fehler(422, 'Body ist kein gueltiges JSON'); }
}
const server = http.createServer(async (req, res) => {
  const antwort = (code, obj, kopf = {}) => { res.writeHead(code, { 'content-type': 'application/json', ...kopf }); res.end(JSON.stringify(obj)); };
  try {
    const pfad = (req.url ?? '').split('?')[0];
    if (req.method === 'GET' && pfad === '/health') return antwort(200, { status: 'ok' });
    if (req.method === 'GET' && pfad === '/stat' && berechtigt(req)) return antwort(200, { ...zaehler, laeuft, wartend: warte.length, im_flug: imFlug.size, verbindungen: pool.size, auffuellen: AUFFUELLEN, cortex: CORTEX_AN, profil: PROFIL_AN });
    if (!(req.method === 'POST' && ['/v1/memory/add', '/v1/memory/search', '/v1/memory/delete'].includes(pfad))) return antwort(404, { detail: { reason: 'nicht gefunden' } });
    if (!berechtigt(req)) return antwort(401, { detail: { reason: 'Schluessel fehlt oder ist falsch' } });
    const body = await lesen(req);
    if (pfad === '/v1/memory/add') return antwort(200, await add(pruefeAdd(body)));
    if (pfad === '/v1/memory/delete') return antwort(200, await loesche(pruefeDelete(body)));
    return antwort(200, await search(pruefeSearch(body)));
  } catch (e) {
    if (e instanceof Fehler) return antwort(e.status, { detail: { reason: e.reason } }, e.status === 503 ? { 'retry-after': '5' } : {});
    console.error('Fehler:', req.url, String(e?.message ?? e).slice(0, 200));
    antwort(503, { detail: { reason: 'voruebergehender Fehler: ' + String(e?.message ?? e).slice(0, 120) } }, { 'retry-after': '5' });
  }
});
server.requestTimeout = 0; server.headersTimeout = 0; server.timeout = 0; server.keepAliveTimeout = 120_000;
server.listen(PORT, HOST, () => console.log(`AML-Dienst lauscht auf ${HOST}:${PORT}, Valkey ${REDIS_URL}, max_add=${MAX_ADD}, auffuellen=${AUFFUELLEN}, stuecke=${STUECKE}, zeitleiste=${ZEITLEISTE}, mehrschritt=${MEHRSCHRITT}, cortex=${CORTEX_AN ? `an (gewicht ${CORTEX_GEWICHT}, kette ${CORTEX_KETTE}, ${cortex.socket})` : 'aus'}, profil=${PROFIL_AN ? 'an' : 'aus'}`));
