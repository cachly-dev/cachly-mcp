/**
 * Kalt- und Warmlatenz von smart_recall am ECHTEN HTTP-Server (Remote-MCP).
 *
 * Gemessen wird von aussen, wie ein Agent es sieht: Werkzeugaufruf ueber /mcp
 * hinein, Antwort heraus. Der Server laeuft als eigener Prozess (dist), der
 * Speicher ist ein echter Redis/Valkey, die API eine Attrappe mit einstellbarer
 * Einbettungsdauer.
 *
 *   npm run build
 *   npx tsx src/bench/kaltstart-messen.ts                       # dieser Baum
 *   npx tsx src/bench/kaltstart-messen.ts --server <index.js>   # anderer Stand
 *
 * Schalter: --lektionen 3000 --schluessel 69000 --laeufe 5 --einbettung-ms 250
 *           --cpu 0.5 (cgroup v1, braucht root; 0 = ohne Grenze)
 *           --nur kalt,schub,... --json <datei>
 *
 * Bestand: die 499 echten Lektionen aus korpus.json samt echten Vektoren,
 * vervielfaeltigt mit veraenderten Woertern; dazu Graph-Schluessel bis
 * `--schluessel`. Der Heap ist wie in docker-compose.yml auf 512 MB begrenzt.
 *
 * Was hier NICHT gemessen wird: das Netz zwischen Container und Brain (Redis
 * laeuft auf demselben Rechner) und die echte Einbettungsdauer auf node-1.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync, mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Redis } from 'ioredis';
import { packe } from '../bedeutung.js';

const HIER = dirname(fileURLToPath(import.meta.url));
const arg = (name: string, vorgabe: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : vorgabe;
};
const SERVER = arg('server', join(HIER, '../../dist/src/index.js'));
const LEKTIONEN = Number(arg('lektionen', '3000'));
const SCHLUESSEL = Number(arg('schluessel', '69000'));
const LAEUFE = Number(arg('laeufe', '5'));
const EINBETTUNG_MS = Number(arg('einbettung-ms', '250'));
const CPU = Number(arg('cpu', '0.5'));
const NUR = new Set(arg('nur', 'kalt,schub,agenten,verbindung,fremd,eigen,warm,haenger').split(','));

const INST_A = 'aaaaaaaa-1111-4111-8111-111111111111';
const INST_B = 'bbbbbbbb-2222-4222-8222-222222222222';
const keyFuer = (inst: 'A' | 'B', n: number): string => `cky_live_${inst}${String(n).padStart(27, '0')}`;

interface Korpus {
  lektionen: Array<Record<string, unknown> & { topic: string; what_worked: string }>;
  fragen: Array<{ query: string; relevant: string[] }>;
}
const korpus = JSON.parse(readFileSync(join(HIER, 'korpus/korpus.json'), 'utf8')) as Korpus;
const vektoren = JSON.parse(readFileSync(join(HIER, 'korpus/korpus-vektoren.json'), 'utf8')) as {
  volltext: Record<string, string>; name: Record<string, string>;
  eingaenge: Record<string, Record<string, string>>; fragen: Record<string, string>;
};
const { entpacke } = await import('../bedeutung.js');

function quantil(werte: number[], q: number): number {
  const s = [...werte].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)] ?? NaN;
}

// ── Attrappe der API ────────────────────────────────────────────────────────
let einbettungMs = EINBETTUNG_MS;
let einbettungen = 0;
const ports: Record<string, number> = {};
const api = createServer((req, res) => {
  let rumpf = '';
  req.on('data', (d: Buffer) => { rumpf += d.toString(); });
  req.on('end', () => {
    const inst = /cky_live_B/.test(String(req.headers.authorization)) ? INST_B : INST_A;
    const url = req.url ?? '';
    const gib = (o: unknown, ms = 5): void => {
      setTimeout(() => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); }, ms);
    };
    const instanz = { id: inst, name: 'bench', status: 'running', tls_enabled: false, tier: 'team', host: '127.0.0.1', port: ports[inst] };
    if (url === '/api/v1/embed') {
      einbettungen++;
      const { text } = JSON.parse(rumpf) as { text: string };
      // Texte mit demselben Kennwort liegen beieinander, wie bei einer echten Einbettung.
      const kennwort = /quarzfalter(\d+)/.exec(text);
      const z = zufall(kennwort ? Number(kennwort[1]) + 1 : 1);
      const v = kennwort ? Array.from({ length: 1024 }, () => z() - 0.5)
        : entpacke(vektoren.fragen[text] ?? Object.values(vektoren.fragen)[text.length % 100]) ?? [];
      gib({ embedding: v, dimensions: v.length }, einbettungMs);
    } else if (url === '/api/v1/rerank') {
      res.writeHead(503); res.end('{}'); // Leser aus: misst die Hausordnung
    } else if (url === '/api/v1/instances') gib({ data: [instanz] });
    else if (url.endsWith('/connection')) gib({ password: `pw-${inst}`, access: 'full', tls_enabled: false });
    else if (url.endsWith('/memory')) gib({ recall_limit: -1 });
    else if (/\/api\/v1\/instances\/[^/]+$/.test(url)) gib(instanz);
    else { res.writeHead(404); res.end('{}'); }
  });
});

// ── Speicher ────────────────────────────────────────────────────────────────
const kinder: ChildProcess[] = [];
const ordner = mkdtempSync(join(tmpdir(), 'cachly-kaltstart-'));

async function freierPort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  const p = (s.address() as AddressInfo).port;
  await new Promise<void>((r) => s.close(() => r()));
  return p;
}

async function starteSpeicher(inst: string): Promise<Redis> {
  ports[inst] = await freierPort();
  kinder.push(spawn('redis-server', ['--port', String(ports[inst]), '--save', '', '--appendonly', 'no',
    '--requirepass', `pw-${inst}`, '--dir', ordner], { stdio: 'ignore' }));
  const r = new Redis({ port: ports[inst], password: `pw-${inst}`, retryStrategy: () => 100, maxRetriesPerRequest: 50 });
  r.on('error', () => { /* startet noch */ });
  await r.ping();
  return r;
}

/** Deterministischer Zufall: derselbe Bestand bei jedem Lauf. */
function zufall(saat: number): () => number {
  let s = saat;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

async function fuelle(r: Redis, lektionen: number, schluessel: number): Promise<void> {
  const z = zufall(7);
  let p = r.pipeline();
  let n = 0;
  const setze = async (k: string, v: string): Promise<void> => {
    p.set(k, v);
    if (++n % 2000 === 0) { await p.exec(); p = r.pipeline(); }
  };
  for (let i = 0; i < lektionen; i++) {
    const vorlage = korpus.lektionen[i % korpus.lektionen.length];
    const fassung = Math.floor(i / korpus.lektionen.length);
    const wandle = (t: string): string => (fassung === 0 ? t
      : t.split(' ').map((w) => (z() < 0.15 ? `${w.slice(0, 12)}${Math.floor(z() * 4000)}` : w)).join(' '));
    const topic = fassung === 0 ? vorlage.topic : `${vorlage.topic}-f${fassung}`;
    await setze(`cachly:lesson:best:${topic}`, JSON.stringify({
      ...vorlage, topic, what_worked: wandle(vorlage.what_worked), what_failed: wandle(String(vorlage.what_failed ?? '')),
    }));
    const rausche = (roh: string | undefined): string | undefined => (!roh || fassung === 0 ? roh
      : packe((entpacke(roh) ?? []).map((x) => x + (z() - 0.5) * 0.03)));
    for (const [praefix, roh] of [['vec', vektoren.volltext[vorlage.topic]], ['vecname', vektoren.name[vorlage.topic]],
      ['vec2', vektoren.volltext[vorlage.topic]]] as const) {
      const v = rausche(roh);
      if (v) await setze(`cachly:lesson:${praefix}:${topic}`, v);
    }
    const eing = vektoren.eingaenge[vorlage.topic];
    if (eing && Object.keys(eing).length) { p.hset(`cachly:lesson:eing:${topic}`, eing); n++; }
  }
  for (let i = 0; i < Math.min(300, lektionen); i++) {
    await setze(`cachly:ctx:notiz-${i}`, wandleNotiz(korpus.lektionen[i % 499].what_worked, i));
  }
  for (let i = n; i < schluessel; i++) await setze(`cachly:ckg:edge:k${i}`, '{"edgeType":"touches","confidence":0.1}');
  await p.exec();
}
const wandleNotiz = (t: string, i: number): string => `Notiz ${i}: ${t.slice(0, 600)}`;

// ── Server ──────────────────────────────────────────────────────────────────
let cgroup = '';
function richteCpuGrenzeEin(): string {
  if (!(CPU > 0)) return 'ohne CPU-Grenze';
  const pfad = `/sys/fs/cgroup/cpu/cachly-kaltstart-${process.pid}`;
  try {
    mkdirSync(pfad);
    writeFileSync(`${pfad}/cpu.cfs_period_us`, '100000');
    writeFileSync(`${pfad}/cpu.cfs_quota_us`, String(Math.round(CPU * 100000)));
    cgroup = pfad;
    return `${CPU} CPU (cgroup)`;
  } catch { return 'ohne CPU-Grenze (cgroup nicht schreibbar)'; }
}

interface Lauf { ms: number; text: string; absturz?: string }
const ruhe = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
class Dienst {
  private constructor(readonly kind: ChildProcess, readonly url: string, readonly stderr: string[]) {}
  static async starte(): Promise<Dienst> {
    const port = await freierPort();
    // SIGUSR2 stellt die Uhr des Servers 11 Minuten vor: so laeuft die 10-min-Frist
    // des Verbindungs-Pools ab, ohne dass die Messung 10 Minuten wartet.
    const uhr = 'data:text/javascript,' + encodeURIComponent(
      'let v=0;const j=Date.now.bind(Date);Date.now=()=>j()+v;process.on("SIGUSR2",()=>{v+=660000});');
    const kind = spawn(process.execPath, ['--max-old-space-size=512', '--import', uhr, SERVER], {
      env: {
        PATH: process.env.PATH, HOME: ordner, PORT: String(port), NODE_ENV: 'production',
        CACHLY_API_URL: `http://127.0.0.1:${(api.address() as AddressInfo).port}`,
        CACHLY_NO_TELEMETRY: '1', CACHLY_UPDATE_CHECK: 'false', NO_PROXY: '*',
        ...(process.env.CACHLY_ZEITMESSUNG ? { CACHLY_ZEITMESSUNG: process.env.CACHLY_ZEITMESSUNG } : {}),
        ...Object.fromEntries(Object.entries(process.env).filter(([k]) => /^CACHLY_(SINN|INDEX|RECALL)_/.test(k))),
      },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    kinder.push(kind);
    const zeilen: string[] = [];
    kind.stderr!.on('data', (d: Buffer) => { zeilen.push(d.toString()); });
    if (cgroup) writeFileSync(`${cgroup}/cgroup.procs`, String(kind.pid));
    const d = new Dienst(kind, `http://127.0.0.1:${port}`, zeilen);
    const bis = Date.now() + 60_000;
    for (;;) {
      try { if ((await fetch(`${d.url}/health`)).ok) return d; } catch { /* startet noch */ }
      if (Date.now() > bis) throw new Error(`Server startet nicht: ${zeilen.join('').slice(0, 800)}`);
      await new Promise((r) => setTimeout(r, 50));
    }
  }
  async werkzeug(key: string, name: string, args: Record<string, unknown>): Promise<Lauf> {
    const t = performance.now();
    try { return await this.ruf(key, name, args, t); } catch (e) {
      // Ein gestorbener Server ist ein Messergebnis, kein Grund, die Messung abzubrechen.
      await ruhe(200);
      if (this.kind.exitCode === null && this.kind.signalCode === null) throw e;
      const grund = /heap out of memory/.test(this.stderr.join('')) ? 'Heap voll' : `Exit ${this.kind.exitCode ?? this.kind.signalCode}`;
      return { ms: performance.now() - t, text: '', absturz: grund };
    }
  }
  private async ruf(key: string, name: string, args: Record<string, unknown>, t: number): Promise<Lauf> {
    const r = await fetch(`${this.url}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    const text = await r.text();
    const ms = performance.now() - t;
    if (!r.ok) throw new Error(`HTTP ${r.status}: ${text.slice(0, 300)}`);
    return { ms, text };
  }
  frage(key: string, i: number): Promise<Lauf> {
    return this.werkzeug(key, 'smart_recall', { query: korpus.fragen[i % korpus.fragen.length].query });
  }
  async ende(): Promise<void> {
    if (this.kind.exitCode !== null || this.kind.signalCode !== null) return;
    const aus = new Promise<void>((r) => this.kind.once('exit', () => r()));
    this.kind.kill('SIGKILL');
    await aus;
  }
}

// ── Auswertung ──────────────────────────────────────────────────────────────
interface Zeile { lage: string; n: number; p50: number; p95: number; p99: number; max: number; ohneAntwort: number; abstuerze: number }
const zeilen: Zeile[] = [];
function werte(lage: string, laeufe: Lauf[]): void {
  // Latenzen nur aus Aufrufen, die eine Antwort bekamen; Abstuerze stehen daneben.
  const abstuerze = laeufe.filter((l) => l.absturz);
  const ms = laeufe.filter((l) => !l.absturz).map((l) => l.ms);
  const z: Zeile = {
    lage, n: ms.length, p50: Math.round(quantil(ms, 0.5)), p95: Math.round(quantil(ms, 0.95)),
    p99: Math.round(quantil(ms, 0.99)), max: Math.round(Math.max(...ms)),
    ohneAntwort: laeufe.filter((l) => !l.absturz && !/### 🔍 Results/.test(l.text)).length,
    abstuerze: abstuerze.length,
  };
  zeilen.push(z);
  process.stdout.write(`${lage.padEnd(52)} n=${String(z.n).padStart(3)}  p50 ${String(z.p50).padStart(6)}  p95 ${String(z.p95).padStart(6)}  p99 ${String(z.p99).padStart(6)}  max ${String(z.max).padStart(6)} ms  ohne Treffer ${z.ohneAntwort}${abstuerze.length ? `  ABSTURZ ${abstuerze.length}x (${abstuerze[0].absturz})` : ''}\n`);
}
async function warmerDienst(): Promise<Dienst> {
  const d = await Dienst.starte();
  // Warm heisst: Index steht und die Frage laeuft ueber die Bedeutung.
  for (let i = 0; i < 4; i++) await d.frage(keyFuer('A', 1), i);
  await ruhe(3000);
  await d.frage(keyFuer('A', 1), 5);
  return d;
}

try {
  await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
  const [a, b] = await Promise.all([starteSpeicher(INST_A), starteSpeicher(INST_B)]);
  await Promise.all([fuelle(a, LEKTIONEN, SCHLUESSEL), fuelle(b, 100, 1000)]);
  const grenze = richteCpuGrenzeEin();
  process.stdout.write(`Server ${SERVER}\n${await a.dbsize()} Schluessel, ${LEKTIONEN} Lektionen, ${grenze}, Heap 512 MB, Einbettung ${EINBETTUNG_MS} ms\n\n`);

  if (NUR.has('kalt') || NUR.has('schub')) {
    const kalt: Lauf[] = []; const zweite: Lauf[] = []; const schub: Lauf[] = [];
    for (let l = 0; l < LAEUFE; l++) {
      if (NUR.has('kalt')) {
        const d = await Dienst.starte();
        kalt.push(await d.frage(keyFuer('A', 1), l));
        zweite.push(await d.frage(keyFuer('A', 1), l + 20));
        if (process.env.CACHLY_ZEITMESSUNG && l === 0) process.stderr.write(d.stderr.join(''));
        await d.ende();
      }
      if (NUR.has('schub')) {
        const d = await Dienst.starte();
        schub.push(...await Promise.all(Array.from({ length: 10 }, (_, i) => d.frage(keyFuer('A', 1), i))));
        await d.ende();
      }
    }
    if (kalt.length) { werte('kalt: erste Frage nach Prozessstart', kalt); werte('kalt: zweite Frage direkt danach', zweite); }
    if (schub.length) werte('kalt: 10 Fragen gleichzeitig', schub);
  }

  const nurKalt = [...NUR].every((x) => x === 'kalt' || x === 'schub');
  if (!nurKalt) {
  let d = await warmerDienst();
  const lebend = async (): Promise<void> => {
    if (d.kind.exitCode !== null || d.kind.signalCode !== null) d = await warmerDienst();
  };
  if (NUR.has('warm')) {
    const l: Lauf[] = [];
    for (let i = 0; i < 60; i++) l.push(await d.frage(keyFuer('A', 1), 10 + i));
    werte('warm: neue Frage', l);
  }
  if (NUR.has('agenten')) {
    await lebend();
    // Claude, Codex, Hermes, OpenClaw, Antigravity: fuenf Schluessel, EIN Brain.
    const l: Lauf[] = [];
    for (let i = 0; i < 5; i++) { await lebend(); l.push(await d.frage(keyFuer('A', 100 + i), 70 + i)); }
    werte('warmes Brain, erster Aufruf eines weiteren Schluessels', l);
  }
  if (NUR.has('verbindung')) {
    await lebend();
    // 11 Minuten Pause: der Pool baut die Verbindung neu auf, selber Schluessel.
    const l: Lauf[] = [];
    for (let i = 0; i < 5; i++) {
      await lebend();
      d.kind.kill('SIGUSR2');
      await ruhe(1500);
      l.push(await d.frage(keyFuer('A', 1), 75 + i));
    }
    werte('11 min Pause, dann wieder gefragt (Pool-Ablauf)', l);
  }
  const lerne = async (key: string, i: number): Promise<void> => {
    const r = await d.werkzeug(key, 'learn_from_attempts', {
      topic: `messung:kaltstart-${i}`, outcome: 'success', what_worked: `Messlektion ${i}: Kennwort quarzfalter${i} gesetzt`, severity: 'minor',
    });
    // Ein abgelehntes Speichern entwertet nichts: dann maesse die Lage etwas anderes.
    const speicher = key.startsWith('cky_live_B') ? b : a;
    if (!r.absturz && !(await speicher.exists(`cachly:lesson:best:messung:kaltstart-${i}`))) throw new Error(`nicht gespeichert: ${r.text.slice(0, 300)}`);
  };
  if (NUR.has('fremd')) {
    await lebend();
    const l: Lauf[] = [];
    for (let i = 0; i < 5; i++) {
      await lebend();
      await lerne(keyFuer('B', 1), i);
      l.push(await d.frage(keyFuer('A', 1), 80 + i));
    }
    werte('ein ANDERER Kunde speichert, dann frage ich', l);
  }
  if (NUR.has('eigen')) {
    await lebend();
    const l: Lauf[] = [];
    let gefunden = 0;
    for (let i = 0; i < 5; i++) {
      await lerne(keyFuer('A', 1), 50 + i);
      const r = await d.werkzeug(keyFuer('A', 1), 'smart_recall', { query: `quarzfalter${50 + i}`, limit: 20 });
      if (r.text.includes(`messung:kaltstart-${50 + i}`)) gefunden++;
      l.push(r);
    }
    werte(`ich speichere, dann frage ich danach (${gefunden}/5 in den ersten 20)`, l);
  }
  if (NUR.has('haenger')) {
    await lebend();
    einbettungMs = 30_000;
    const l: Lauf[] = [];
    for (let i = 0; i < 6; i++) l.push(await d.frage(keyFuer('A', 1), 90 + i));
    werte('warm, Einbettungsdienst haengt (30 s)', l);
    einbettungMs = EINBETTUNG_MS;
  }
  if (process.env.CACHLY_ZEITMESSUNG && !NUR.has('kalt')) process.stderr.write(d.stderr.join(''));
  await d.ende();
  }
  const ziel = arg('json', '');
  if (ziel) writeFileSync(ziel, `${JSON.stringify({ server: SERVER, node: process.version, lektionen: LEKTIONEN, schluessel: SCHLUESSEL, cpu: grenze, einbettungMs: EINBETTUNG_MS, einbettungen, zeilen }, null, 2)}\n`);
  a.disconnect(); b.disconnect();
} finally {
  for (const k of kinder) k.kill('SIGKILL');
  api.closeAllConnections();
  api.close();
  await ruhe(300);
  rmSync(ordner, { recursive: true, force: true });
  if (cgroup) try { rmdirSync(cgroup); } catch { /* noch belegt */ }
}
