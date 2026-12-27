/**
 * Was kosten Regeln, die vorn stehen, und was bringen sie? (npm run bench:regeln, rund eine Minute)
 *
 * Der Messstand (echter-korpus.ts) kennt keine Regeln: keine seiner 499 Lektionen traegt den Tag
 * "rule". Ein Vorrang fuer Regeln bewegt dort also keine Zahl, egal wie schlecht er gebaut ist. Hier
 * wird ein Teil der Lektionen ausgelost und zur Regel erklaert. Dieselben 100 Fragen laufen durch die
 * Auswahl des Hooks (waehleAus, nur Worte, 20 Auslosungen) und durch smart_recall (echter Handler,
 * eingefrorene Vektoren, eine Auslosung):
 *
 *   fremde Regeln          was sie verdraengen und wie viele danebenstehen
 *   richtige ist Regel     wie oft die richtige Lektion ankommt, wenn sie selbst eine Regel ist
 *
 * Wer an REGEL_MIN_ANTEIL (einblendung.ts), regelnZurFrage (recall-vorrang.ts) oder angepinnteRegeln
 * (kritische-regeln.ts) dreht, misst hier nach.
 */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Redis } from 'ioredis';
import type { EinblendLektion } from '../einblendung-kern.js';
import type { Korpus, Vektoren } from './echter-korpus.js';

const HIER = dirname(fileURLToPath(import.meta.url));
const lies = <T>(name: string): T => JSON.parse(readFileSync(join(HIER, 'korpus', name), 'utf8')) as T;
const korpus = lies<Korpus>('korpus.json');
const vektoren = lies<Vektoren>('korpus-vektoren.json');
const PRAEFIX = 'cachly:lesson:best:';

/** Fester Wuerfel: derselbe Lauf, dieselben Regeln. */
let samen = 7;
const wuerfel = (): number => { samen = (samen * 1103515245 + 12345) & 0x7fffffff; return samen / 0x7fffffff; };
const loseAus = (anteil: number): Set<string> => new Set(korpus.lektionen.filter(() => wuerfel() < anteil).map((l) => l.topic));
const alsRegel = <L extends { topic?: string }>(l: L, regeln: ReadonlySet<string>): L => (regeln.has(l.topic!) ? { ...l, tags: ['rule'] } : l);

type Gezeigt = Array<{ topic: string; regel: boolean }>;
type Frage = (query: string, relevant: readonly string[], fremde: ReadonlySet<string>, richtigeIstRegel: boolean) => Promise<Gezeigt>;
async function messe(name: string, auslosungen: number, frage: Frage): Promise<void> {
  console.log(`\n${name.padEnd(46)} Platz 1  unter 3  gezeigt  fremde Regeln  Zeilen`);
  const lose = (anteil: number) => Array.from({ length: auslosungen }, () => loseAus(anteil));
  const [fuenf, zehn] = [lose(0.05), lose(0.1)];
  for (const [titel, saetze, richtigeIstRegel] of [
    ['keine Regeln', [new Set<string>()], false],
    ['5 % der Lektionen sind fremde Regeln', fuenf, false],
    ['5 %, und die richtige ist selbst eine', fuenf, true],
    ['10 % der Lektionen sind fremde Regeln', zehn, false],
    ['10 %, und die richtige ist selbst eine', zehn, true],
  ] as const) {
    const z = { p1: 0, p3: 0, da: 0, fremd: 0, zeilen: 0 };
    for (const fremde of saetze) for (const f of korpus.fragen) {
      const g = await frage(f.query, f.relevant, fremde, richtigeIstRegel);
      const platz = g.findIndex((x) => f.relevant.includes(x.topic));
      if (platz === 0) z.p1++;
      if (platz >= 0 && platz < 3) z.p3++;
      if (platz >= 0) z.da++;
      z.fremd += g.filter((x) => x.regel && !f.relevant.includes(x.topic)).length;
      z.zeilen += g.length;
    }
    const n = saetze.length * korpus.fragen.length;
    const proz = (x: number) => `${((100 * x) / n).toFixed(0)} %`.padStart(7);
    console.log(`  ${titel.padEnd(44)} ${proz(z.p1)}  ${proz(z.p3)}  ${proz(z.da)}  ${(z.fremd / n).toFixed(2).padStart(13)}  ${(z.zeilen / n).toFixed(1).padStart(6)}`);
  }
}

async function main(): Promise<void> {
  const { Einblendbestand, waehleAus } = await import('../einblendung.js');
  // Die Rangfolge sieht das Schlagwort nicht (INDEX_FELDER): einmal sortieren genuegt fuer alle Auslosungen.
  const bestand = new Einblendbestand(korpus.lektionen as EinblendLektion[]);
  const sortiert = new Map(korpus.fragen.map((f) => [f.query, bestand.sortiere(f.query).filter((x) => x.belege >= 2)]));
  await messe('Hook je Prompt (drei Lektionen, dazu Regeln)', 20, async (query, relevant, fremde, richtigeIstRegel) => {
    const regeln = richtigeIstRegel ? new Set([...fremde, ...relevant]) : fremde;
    return waehleAus(query, sortiert.get(query)!.map((x) => ({ ...x, lektion: alsRegel(x.lektion, regeln) })), 3, 600).lessons
      .map((l) => ({ topic: String(l.topic), regel: Array.isArray(l.tags) && l.tags.includes('rule') }));
  });

  const { MockRedis } = await import('../__tests__/redis-mock.js');
  const { handleBrainTool } = await import('../handlers/brain.js');
  const { wortindexEntwerten } = await import('../search.js');
  const { baueBestand } = await import('./echter-korpus.js');
  const api = async () => ({ ok: false, status: 503, json: async () => ({}) }) as unknown as Response;
  const speicher = new Map<ReadonlySet<string>, InstanceType<typeof MockRedis>>();
  await messe('smart_recall (acht Treffer, Regeln davor)', 1, async (query, relevant, fremde, richtigeIstRegel) => {
    let r = speicher.get(fremde);
    if (!r) {
      speicher.set(fremde, r = new MockRedis());
      const roh = baueBestand(korpus, vektoren);
      for (const [k, v] of roh.store) await r.set(k, k.startsWith(PRAEFIX) ? JSON.stringify(alsRegel(JSON.parse(v) as { topic: string }, fremde)) : v);
      for (const [k, felder] of roh.hashes) await r.hset(k, ...Object.entries(felder as Record<string, string>).flat());
      wortindexEntwerten();
    }
    const vorher = new Map<string, string>();
    if (richtigeIstRegel) {
      for (const t of relevant) {
        const v = await r.get(PRAEFIX + t);
        if (!v) continue;
        vorher.set(PRAEFIX + t, v);
        await r.set(PRAEFIX + t, JSON.stringify(alsRegel(JSON.parse(v) as { topic: string }, new Set(relevant))));
      }
      wortindexEntwerten();
    }
    const aus = String(await handleBrainTool('smart_recall', { instance_id: 'bench', query }, async () => r as unknown as Redis, api));
    for (const [k, v] of vorher) await r.set(k, v);
    return [...aus.matchAll(/^\s*\*\*💡 ([^\s*]+)\*\*(.*)$/gm)].map((m) => ({ topic: m[1]!, regel: m[2]!.includes('📌') }));
  });
}

// Lokaler Einbettungsdienst wie in brain-qualitaet-messen.ts: kennt nur die 100 Fragen des Korpus.
const dienst = createServer((req, res) => {
  let t = '';
  req.on('data', (d) => { t += d; });
  req.on('end', () => {
    void import('../bedeutung.js').then(({ entpacke }) => {
      const b = JSON.parse(t || '{}') as { prompt?: string; input?: string | string[] };
      const v = vektoren.fragen[b.prompt ?? (Array.isArray(b.input) ? b.input[0]! : b.input ?? '')];
      if (!v) { res.statusCode = 404; res.end('{}'); return; }
      const zahlen = entpacke(v);
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ embedding: zahlen, embeddings: [zahlen] }));
    });
  });
});
dienst.listen(0, '127.0.0.1', () => {
  process.env.CACHLY_EMBED_PROVIDER = 'ollama';
  process.env.OLLAMA_BASE_URL = `http://127.0.0.1:${(dienst.address() as AddressInfo).port}`;
  process.env.CACHLY_RECALL_NUR_LESEN = '1';
  main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
});
