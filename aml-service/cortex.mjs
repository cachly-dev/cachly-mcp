// cortex-rs v2 im AML-Dienst: Client fuer cortex-rsd (NDJSON ueber Unix-Socket) und die Fusion
// mit smart_recall. Eingeschaltet mit AML_CORTEX=an (Standard aus: fruehere Laeufe bleiben gleich).
//
// Je user_id ein eigener Mandant im Daemon (`ns`, Alias von `instance_tag`): eigener Wortindex, eigener Glaubensstand der
// Schicht 2. Der Daemon haelt alles im Arbeitsspeicher; Valkey bleibt die Wahrheit. Ist der Daemon weg
// oder antwortet er nicht rechtzeitig, liefert search genau das smart_recall-Ergebnis wie ohne cortex.
//
// Was cortex hier beitraegt (gemessen nur als Abruf, cortex-rs/realbench/results/omnimem-ablation.md):
//  * Vorlieben-Kanal (pref_channel, Schicht 2 mit auto_prefs): Lebensbereich der Frage -> Eintraege
//    desselben Bereichs, juengster Glaubensstand zuerst. PersonaMem anti_stereotypical_pref.
//  * Kettenerweiterung (chain_expand) ueber caused_by = voriger Eintrag derselben Sitzung.
//  * Belief-Revision: ein von cortex als ueberholt gemeldeter Eintrag (evicted, mit Nachfolger) faellt
//    auch aus der smart_recall-Liste; sein Nachfolger kommt an seine Stelle.
import net from 'node:net';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { HIER } from './kern.mjs';

export const STANDARD_BIN = join(HIER, '..', '..', '..', 'cortex-rs', 'target', 'release', 'cortex-rsd');
const RRF_K = 60;

/** Namensraum einer user_id im Daemon (Hash: keine Nutzerkennung im Prozess-Speicherbild noetig). */
export const namensraum = (userId) => 'aml:' + createHash('sha256').update(String(userId)).digest('hex').slice(0, 24);

/** Ein Verbindungsobjekt, Anfragen nacheinander (NDJSON: eine Zeile hin, eine zurueck). */
export class CortexClient {
  constructor(socket, { zeitlimitMs = 2000 } = {}) {
    this.socket = socket; this.zeitlimitMs = zeitlimitMs; this.kette = Promise.resolve(); this.con = null; this.puffer = ''; this.warter = null;
  }
  async #verbinde() {
    if (this.con && !this.con.destroyed) return this.con;
    this.puffer = '';
    this.con = await new Promise((ok, no) => {
      const c = net.createConnection(this.socket);
      c.once('connect', () => ok(c)); c.once('error', no);
    });
    this.con.setEncoding('utf8');
    this.con.on('data', (d) => {
      this.puffer += d;
      let i;
      while ((i = this.puffer.indexOf('\n')) >= 0) {
        const zeile = this.puffer.slice(0, i); this.puffer = this.puffer.slice(i + 1);
        const w = this.warter; this.warter = null;
        if (w) { try { w.ok(JSON.parse(zeile)); } catch (e) { w.no(e); } }
      }
    });
    const weg = (e) => { const w = this.warter; this.warter = null; this.con = null; if (w) w.no(e ?? new Error('cortex: Verbindung geschlossen')); };
    this.con.on('error', weg); this.con.on('close', () => weg());
    return this.con;
  }
  /** Eine Anfrage; wirft bei Transportfehler, Zeitgrenze oder ok:false. */
  rufe(anfrage, { zeitlimitMs = this.zeitlimitMs } = {}) {
    const lauf = this.kette.then(async () => {
      const c = await this.#verbinde();
      return await new Promise((ok, no) => {
        const t = setTimeout(() => { this.warter = null; c.destroy(); no(new Error('cortex: Zeitgrenze')); }, zeitlimitMs);
        this.warter = { ok: (x) => { clearTimeout(t); ok(x); }, no: (e) => { clearTimeout(t); no(e); } };
        c.write(JSON.stringify({ v: 2, ...anfrage }) + '\n');
      });
    }).then((r) => { if (!r.ok) throw new Error('cortex: ' + (r.error ?? 'abgelehnt')); return r; });
    this.kette = lauf.catch(() => {});
    return lauf;
  }
  schliesse() { this.con?.destroy(); this.con = null; }
}

/**
 * Startet cortex-rsd auf einem privaten Socket (oder nutzt AML_CORTEX_SOCKET, wenn schon einer laeuft).
 * Gibt {client, stop()} zurueck. auto_prefs ist im gestarteten Daemon an (CORTEX_AUTO_PREFS=1).
 */
export async function starteCortex({ bin = process.env.CORTEX_RSD_BIN ?? STANDARD_BIN, socket = process.env.AML_CORTEX_SOCKET, zeitlimitMs } = {}) {
  let kind = null;
  if (!socket) {
    if (!existsSync(bin)) throw new Error(`cortex-rsd nicht gefunden: ${bin} (cd cortex-rs && cargo build --release -p cortex-engine, oder CORTEX_RSD_BIN setzen)`);
    socket = join(tmpdir(), `aml-cortex-${process.pid}-${Date.now().toString(36)}.sock`);
    kind = spawn(bin, ['--socket', socket], { env: { ...process.env, CORTEX_AUTO_PREFS: '1' }, stdio: ['ignore', 'ignore', 'pipe'] });
    kind.stderr.on('data', () => {});
  }
  const client = new CortexClient(socket, { zeitlimitMs });
  for (let i = 0; ; i++) {
    try { await client.rufe({ op: 'engine_stats' }, { zeitlimitMs: 1000 }); break; } catch (e) {
      client.schliesse();
      if (i >= 100 || (kind && kind.exitCode !== null)) { kind?.kill(); throw new Error('cortex-rsd antwortet nicht: ' + e.message); }
      await new Promise((r) => setTimeout(r, 50));
    }
  }
  return {
    client, socket,
    stop: () => { client.schliesse(); if (kind) { kind.kill('SIGTERM'); try { rmSync(socket, { force: true }); } catch { /* weg */ } } },
  };
}

/**
 * Stuecke eines Add -> Erinnerungen fuer cortex. `themen[i]` ist die Lektion des Stuecks i in Valkey (dieselbe
 * id: so lassen sich die Treffer beider Kanaele vereinen). caused_by = voriges Hauptstueck (innerhalb des Add,
 * fuer das erste: `vorher`, das letzte Hauptstueck des vorigen Add dieses Nutzers). Nutzer-Eintraege
 * (teilVon) haengen an ihrem Stueck. created_at in Sekunden, gleiche Zeit: Reihenfolge des Ingest.
 */
export function alsErinnerungen(liste, themen, { vorher = null, sitzung = '' } = {}) {
  const aus = []; let letzt = vorher;
  liste.forEach((s, i) => {
    // Rolle aus dem Kopf des Eintrags (AML_STUECKE=nachricht/nutzer: "[...] User: ..."); 'zeit' mischt Rollen.
    const kopf = /^(?:\[[^\]]*\] )?(User|Assistant): /.exec(s.text)?.[1];
    const rolle = s.teilVon !== undefined || kopf === 'User' ? 'user' : kopf === 'Assistant' ? 'assistant' : 'mixed';
    const tags = [`role:${rolle}`];
    if (sitzung) tags.push('session:' + createHash('sha256').update(String(sitzung)).digest('hex').slice(0, 12));
    const caused = s.teilVon !== undefined ? [themen[s.teilVon]] : (letzt ? [letzt] : []);
    aus.push({ id: themen[i], text: s.text, topic: 'turn', tags, created_at: Math.floor((s.zeitMs || 0) / 1000), caused_by: caused });
    if (s.teilVon === undefined) letzt = themen[i];
  });
  return { erinnerungen: aus, letzt };
}

/**
 * Fusion: smart_recall-Reihenfolge (`haupt`) und cortex-Treffer (`cortex`) per gewichteter RRF.
 * Ersetzungen (`ersetzt`: Map alt -> neu) aus der Schicht-2-Revision: `alt` faellt weg, `neu` erbt seinen Rang.
 * Gleichstand: zuerst die Hauptliste, dann die Position. Ergebnis hoechstens `k` ids.
 */
export function fusioniere(haupt, cortex, { gewicht = 0.5, k, ersetzt = new Map() } = {}) {
  const wert = new Map(); const erst = new Map(); let n = 0;
  const nimm = (id, w, r) => {
    const z = ersetzt.get(id) ?? id;
    wert.set(z, (wert.get(z) ?? 0) + w / (RRF_K + r + 1));
    if (!erst.has(z)) erst.set(z, n++);
  };
  haupt.forEach((id, r) => nimm(id, 1, r));
  cortex.forEach((id, r) => nimm(id, gewicht, r));
  return [...wert.keys()].sort((a, b) => wert.get(b) - wert.get(a) || erst.get(a) - erst.get(b)).slice(0, k ?? Infinity);
}

/** Ersetzungen aus einer cortex-Antwort: nur ueberholte mit Nachfolger (reason stale/superseded und by). */
export function ersetzungen(antwort) {
  const m = new Map();
  for (const e of antwort?.evicted ?? []) if ((e.reason === 'stale' || e.reason === 'superseded') && e.by) m.set(e.id, e.by);
  return m;
}

/**
 * Enthaltung aus einer cortex-Antwort (`answer.confidence`, `answer.abstain`, `answer.abstain_threshold`;
 * cortex-rs kalibriert aus Stuetzung, Abstand und Abdeckung der Frage-Terme im besten Treffer).
 * `modus`: 'aus' -> null (Antwort unveraendert); 'melden' -> Felder fuer die Antwort, Treffer bleiben;
 * 'leeren' -> wie 'melden', und bei Enthaltung `leeren: true` (der Dienst gibt dann `data: []` zurueck,
 * damit der Leser bei fehlender Evidenz "weiss ich nicht" sagt: LongMemEval *_abs, HaluMem).
 * Fehlt die Antwort (cortex aus, Fehler, Zeitgrenze), gilt nie Enthaltung: smart_recall allein entscheidet nicht.
 */
export function enthaltung(antwort, modus = 'aus') {
  if (modus === 'aus' || !antwort || typeof antwort.confidence !== 'number') return null;
  const schwelle = typeof antwort.abstain_threshold === 'number' ? antwort.abstain_threshold : null;
  const ab = antwort.abstain === true;
  return { abstain: ab, confidence: antwort.confidence, abstain_threshold: schwelle, leeren: modus === 'leeren' && ab };
}
