/**
 * Einblendung ueber Sprachgrenzen — Rohdaten fuer den Vergleich Wort gegen Bedeutung.
 *
 * Anlass (01.12.2026, Brain `einblendung:hook-findet-nicht-ueber-sprachgrenzen`):
 * Der Hook waehlt Kandidaten nur ueber gemeinsame Woerter. Eine deutsche Frage
 * findet eine englische Lektion nicht, und umgekehrt.
 *
 * Dieses Skript misst NICHTS selbst. Es schreibt je Frage zwei Listen:
 *
 *   w — die Wortordnung des Hooks (`Einblendbestand.sortiere`, Tor noch offen)
 *   s — die Bedeutungsordnung: Kosinus der Frage zu Volltext- und
 *       Namensvektor jeder Lektion, der groessere zaehlt (wie smart_recall)
 *
 * Die Auswertung (welches Tor, welche Mischung) laeuft danach auf diesen
 * Zeilen, ohne erneute Rechnung. Vektoren kommen aus dem eingefrorenen
 * Messstand (bge-m3, dasselbe Modell wie in Produktion; 01.12. gegen eine
 * frische Einbettung geprueft: Kosinus 1,0). Kein Netz.
 *
 * Aufruf:
 *   cd sdk/mcp
 *   npx tsx src/bench/einblendung-sinn-messen.ts --fremd <fremd.vek.jsonl> --nach <roh.json>
 *
 * `--fremd`: je Zeile {"text","v"} — Fragen OHNE passende Lektion im Korpus
 * (Ausschnitte fremder Projekte). Jede Einblendung dort ist eine falsche.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Einblendbestand, type EinblendLektion } from '../einblendung-kern.js';
import { kosinus } from '../bedeutung.js';

const Z = join(homedir(), '.cachly', 'bench-korpus');
const arg = (n: string): string | undefined => {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const schluessel = (art: string, t: string): string =>
  `${art}:${createHash('sha1').update(t).digest('hex').slice(0, 16)}`;

interface Frage { id: string; query: string; relevant: string[]; sprache: string; art: string }
interface Eingang { art: string; text: string }

const korpus = (JSON.parse(readFileSync(join(Z, 'korpus-gross.json'), 'utf8')) as { lessons: EinblendLektion[] }).lessons;
const eingaenge = (JSON.parse(readFileSync(join(Z, 'eingaenge-b.json'), 'utf8')) as {
  lektionen: Array<{ topic: string; eingaenge: Eingang[] }>;
}).lektionen;
const vek = (JSON.parse(readFileSync(join(Z, 'pool-vektoren.json'), 'utf8')) as { vektoren: Record<string, number[]> }).vektoren;
const satz = (JSON.parse(readFileSync(join(Z, 'pruefsatz-3000.json'), 'utf8')) as { queries: Frage[] }).queries;
const fremdPfad = arg('fremd');
const nach = arg('nach');
if (!fremdPfad || !nach) throw new Error('--fremd <datei> und --nach <datei> sind Pflicht');
const fremd = readFileSync(fremdPfad, 'utf8').trim().split('\n')
  .map((z) => JSON.parse(z) as { text: string; v: number[] });

const lektionsVektoren = new Map<string, { voll?: number[]; name?: number[] }>();
for (const l of eingaenge) {
  const v = l.eingaenge.find((e) => e.art === 'volltext');
  const n = l.eingaenge.find((e) => e.art === 'name');
  lektionsVektoren.set(l.topic, {
    voll: v ? vek[schluessel('volltext', v.text)] : undefined,
    name: n ? vek[schluessel('name', n.text)] : undefined,
  });
}

const bestand = new Einblendbestand(korpus);
const r = (x: number, n = 1000): number => Math.round(x * n) / n;

/** Bedeutungsnaehe der Frage zu jeder Lektion (fuer `s` und fuer `ws` an den Wortkandidaten). */
let naeheJetzt = new Map<string, number>();

function zeile(prompt: string, frageVektor: number[]) {
  naeheJetzt = new Map([...lektionsVektoren].map(([t, v]) => [t,
    Math.max(v.voll ? kosinus(frageVektor, v.voll) : -2, v.name ? kosinus(frageVektor, v.name) : -2)]));
  // `ws`: die Bedeutungsnaehe des Wortkandidaten (fuer ein Wort-Tor mit Bedeutungsboden).
  const w = bestand.sortiere(prompt).slice(0, 10)
    .map((x) => ({ t: String(x.lektion.topic), b: x.belege, p: r(x.punkte), ws: r(naeheJetzt.get(String(x.lektion.topic)) ?? -2, 10000) }));
  const s = [...naeheJetzt]
    .map(([t, n]) => ({ t, s: n }))
    .sort((a, b) => (b.s - a.s) || (a.t < b.t ? -1 : 1))
    .slice(0, 10)
    .map((x) => ({ t: x.t, s: r(x.s, 10000) }));
  return { w, s };
}

// ── --leser: die Wortordnung so, wie der Hook sie wirklich einblendet ────────
//
// Im Produkt liest der Leser die besten LESER_TIEFE_EINBLENDUNG Wortkandidaten
// (nach dem Tor, belege >= 2) und mischt 1:1 (einblendung.ts ordneMitLeser).
// Mit --leser bekommt jede GEMESSENE Frage zusaetzlich `wl`: diese Ordnung.
// Gemessen wird nur Haelfte B (ungerade Zeilen), englische Fragen alle, die
// uebrigen als feste Stichprobe (--leser-stichprobe, Saat 7). Der Limiter
// erlaubt 60 Aufrufe je Minute: deshalb eine Pause je Aufruf.
const mitLeser = process.argv.includes('--leser');
const stichprobe = Number(arg('leser-stichprobe') ?? 300);
const leserFuer = new Set<string>();
// --leser-haelfte A|B (Vorgabe B): A = gerade Zeilen, B = ungerade.
const leserRest = (arg('leser-haelfte') ?? 'B').toUpperCase() === 'A' ? 0 : 1;
if (mitLeser) {
  const b = satz.filter((_, i) => i % 2 === leserRest);
  for (const q of b) if (q.sprache === 'en') leserFuer.add(q.id);
  let saat = 7;
  const zufall = (): number => { saat = (saat * 1103515245 + 12345) % 2147483648; return saat / 2147483648; };
  const rest = b.filter((q) => q.sprache !== 'en').map((q) => ({ q, k: zufall() })).sort((x, y) => x.k - y.k);
  for (const { q } of rest.slice(0, stichprobe)) leserFuer.add(q.id);
}

async function leserOrdnung(prompt: string): Promise<Array<{ t: string; b: number }> | null> {
  const { frageLeser, LeserSicherung, speicherImProzess } = await import('../leser-sicherung.js');
  const { mischeMitLeser } = await import('../leser.js');
  const { leserText } = await import('../seltenheitsbestand.js');
  const { LESER_TIEFE_EINBLENDUNG, LESER_MAX_ZEICHEN } = await import('../rangfolge-stellschrauben.js');
  const sortiert = bestand.sortiere(prompt).filter((x) => x.belege >= 2);
  if (sortiert.length <= 1) return sortiert.map((x) => ({ t: String(x.lektion.topic), b: x.belege }));
  const kopf = sortiert.slice(0, LESER_TIEFE_EINBLENDUNG);
  const antwort = await frageLeser({
    url: `${process.env.CACHLY_API_URL || 'https://api.cachly.dev'}/api/v1/rerank`,
    jwt: process.env.CACHLY_JWT || '',
    frage: prompt,
    texte: kopf.map((x) => leserText(x.lektion as Record<string, unknown>, LESER_MAX_ZEICHEN)),
    instanceId: process.env.CACHLY_BRAIN_INSTANCE_ID || '',
    zeitlimitMs: 10_000,
  }, new LeserSicherung(speicherImProzess()));
  if (antwort.art !== 'punkte') return null;
  const neu = mischeMitLeser(kopf.map((x) => x.punkte), antwort.scores, 1.0);
  // `l`: der rohe Leserpunkt (nur fuer die Kandidaten, die der Leser gelesen hat).
  const leserPunkt = new Map(kopf.map((x, k) => [x, antwort.scores[k]]));
  return [...neu.map((k) => kopf[k]), ...sortiert.slice(kopf.length)]
    .slice(0, 10).map((x) => ({
      t: String(x.lektion.topic),
      b: x.belege,
      ws: r(naeheJetzt.get(String(x.lektion.topic)) ?? -2, 10000),
      ...(leserPunkt.has(x) ? { l: r(leserPunkt.get(x)!, 10000) } : {}),
    }));
}

const aus: unknown[] = [];
let ohneVektor = 0;
let leserAusfall = 0;
for (const q of satz) {
  const v = vek[schluessel('frage', q.query)];
  if (!v) { ohneVektor++; continue; }
  const z: Record<string, unknown> = { id: q.id, sprache: q.sprache, art: q.art, relevant: q.relevant, ...zeile(q.query, v) };
  if (leserFuer.has(q.id)) {
    const t0 = Date.now();
    const wl = await leserOrdnung(q.query);
    if (wl) z.wl = wl; else leserAusfall++;
    await new Promise((r) => setTimeout(r, Math.max(0, 1050 - (Date.now() - t0))));
  }
  aus.push(z);
}
if (mitLeser) console.log(`Leser: ${leserFuer.size} Fragen, Ausfaelle ${leserAusfall}`);
for (const [i, f] of fremd.entries()) {
  const z: Record<string, unknown> = { id: `fremd-${i}`, sprache: 'fremd', art: 'fremd', relevant: [], ...zeile(f.text, f.v) };
  // Mit --leser auch die fremden Fragen der gemessenen Haelfte (A: 0-149, B: 150-299):
  // ein Tor NACH dem Leser braucht dessen Punkte auch dort, wo nichts passt.
  const inHaelfte = leserRest === 0 ? i < fremd.length / 2 : i >= fremd.length / 2;
  if (mitLeser && inHaelfte) {
    const t0 = Date.now();
    const wl = await leserOrdnung(f.text);
    if (wl) z.wl = wl; else leserAusfall++;
    await new Promise((res) => setTimeout(res, Math.max(0, 1050 - (Date.now() - t0))));
  }
  aus.push(z);
}
writeFileSync(nach, JSON.stringify(aus));
console.log(`Zeilen: ${aus.length} (Pruefsatz ${satz.length - ohneVektor}, fremd ${fremd.length}), ohne Vektor: ${ohneVektor}`);
