/**
 * Rohdaten fuer E2b (Pfad-Woerter) — siehe "Nachtrag E2b" in VORREGISTRIERUNG-einblendung-pfad.md.
 *
 * Je Prompt eine Zeile mit allen Fassungen der Frage:
 *   roh | alt (ausgelieferter ohnePfade, "(iii) heute") | neu (ohnePfade mit Laufwerk/Zeile) | wort (Pfad als Woerter)
 *   s, sa, sn, sw    — Bedeutungsordnung (Top 10: Thema, Naehe) je Fassung
 *   sv               — max(Naehe roh, Naehe neu) je Lektion  (Arm v)
 *   svi              — max(Naehe wort, Naehe neu) je Lektion (Arm vi)
 *   w, wa, wn, ww    — Wortordnung (Top 10) je Fassung
 *   pa               — file_paths-Abgleich mit den Pfaden des ALTEN Codes (m = Pfadguete, ba = Belege in `alt`)
 *   pn               — file_paths-Abgleich mit den NEUEN Pfaden (m, br/bn/bw = Belege in roh/neu/wort)
 *
 * Aufruf:
 *   cd sdk/mcp
 *   npx tsx src/bench/einblendung-pfad-messen2.ts --bedingung feld|ohnefeld --nach <roh.json>
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Einblendbestand, torWoerter, zaehleBelege, type EinblendLektion } from '../einblendung-kern.js';
import { lektionsText } from '../seltenheitsbestand.js';
import { kosinus } from '../bedeutung.js';
import { ohnePfade, pfadAlsWoerter, pfadeAusFrage, pfadGuete } from './einblendung-pfad-neu.js';
import { ohnePfade as ohneAlt, pfadeAusFrage as pfadeAlt } from './einblendung-pfad-alt.js';
import { pfadeAusText } from './einblendung-pfad-satz.js';

const Z = join(homedir(), '.cachly', 'bench-korpus');
const FREMD = 'C:/tmp/cachly-schalter/fremd-kurz-300.vek.jsonl';
const arg = (n: string): string | undefined => {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const bedingung = arg('bedingung') ?? 'ohnefeld';
const nach = arg('nach');
if (!nach) throw new Error('--nach ist Pflicht');
if (bedingung !== 'feld' && bedingung !== 'ohnefeld') throw new Error('--bedingung feld|ohnefeld');
const schluessel = (art: string, t: string): string =>
  `${art}:${createHash('sha1').update(t).digest('hex').slice(0, 16)}`;
const r = (x: number, n = 1000): number => Math.round(x * n) / n;

interface Frage { id: string; query: string; relevant: string[]; sprache: string }
interface Eingang { art: string; text: string }
type Lek = EinblendLektion & { topic: string };

const korpusRoh = (JSON.parse(readFileSync(join(Z, 'korpus-gross.json'), 'utf8')) as { lessons: Lek[] }).lessons;
const TAG = /<(?:parameter name="file_paths"|file_paths)[^>]*>\s*\[[^\]]*\]\s*<\/(?:parameter|file_paths)>/g;
const korpus: Lek[] = korpusRoh.map((l) => {
  const pf = pfadeAusText(l as { topic: string; what_worked?: string; what_failed?: string });
  const neu: Lek = { ...l };
  if (bedingung === 'feld' && pf.length) neu.file_paths = pf;
  // Beide Bedingungen: der Pfad-Tag steht nicht mehr im Text (Feld: nur noch als Feld; ohne Feld: gar nicht).
  if (typeof neu.what_worked === 'string') neu.what_worked = neu.what_worked.replace(TAG, '');
  if (typeof neu.what_failed === 'string') neu.what_failed = neu.what_failed.replace(TAG, '');
  return neu;
});
const eingaenge = (JSON.parse(readFileSync(join(Z, 'eingaenge-b.json'), 'utf8')) as {
  lektionen: Array<{ topic: string; eingaenge: Eingang[] }>;
}).lektionen;
const vek = (JSON.parse(readFileSync(join(Z, 'pool-vektoren.json'), 'utf8')) as { vektoren: Record<string, number[]> }).vektoren;
const satz = (JSON.parse(readFileSync(join(Z, 'pruefsatz-3000.json'), 'utf8')) as { queries: Frage[] }).queries;
interface PfadZeile { id: string; haelfte: string; vorlage: string; art: string; text: string; relevant: string[]; sprache: string }
const pfadSatz = [
  ...(JSON.parse(readFileSync(join(Z, 'pfad', 'satz.json'), 'utf8')) as PfadZeile[]),
  ...(JSON.parse(readFileSync(join(Z, 'pfad', 'satz-win.json'), 'utf8')) as PfadZeile[]),
];
const neueVek = new Map<string, number[]>();
for (const p of [join(Z, 'pfad', 'einbetten.vek.jsonl'), join(Z, 'pfad', 'einbetten2.vek.jsonl'), FREMD]) {
  if (!existsSync(p)) continue;
  for (const z of readFileSync(p, 'utf8').trim().split('\n')) {
    if (!z) continue;
    const o = JSON.parse(z) as { text: string; v: number[] };
    neueVek.set(o.text, o.v);
  }
}
const fremd = readFileSync(FREMD, 'utf8').trim().split('\n').map((z) => JSON.parse(z) as { text: string; v: number[] });

const vektorVon = (text: string): number[] => {
  const v = neueVek.get(text) ?? vek[schluessel('frage', text)];
  if (!v) throw new Error(`kein Vektor: ${text.slice(0, 100)}`);
  return v;
};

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
const heuhaufen = new Map(korpus.map((l) => [l.topic, lektionsText(l as Record<string, unknown>).toLowerCase()]));

const naeheCache = new Map<string, Map<string, number>>();
function naehen(text: string): Map<string, number> {
  const c = naeheCache.get(text);
  if (c) return c;
  const v = vektorVon(text);
  const m = new Map([...lektionsVektoren].map(([t, x]) => [t,
    Math.max(x.voll ? kosinus(v, x.voll) : -2, x.name ? kosinus(v, x.name) : -2)]));
  if (naeheCache.size > 50) naeheCache.clear();
  naeheCache.set(text, m);
  return m;
}
const hoeher = (a: Map<string, number>, b: Map<string, number>): Map<string, number> =>
  new Map([...a].map(([t, s]) => [t, Math.max(s, b.get(t) ?? -2)]));
const top = (m: Map<string, number>) => [...m].map(([t, s]) => ({ t, s }))
  .sort((a, b) => (b.s - a.s) || (a.t < b.t ? -1 : 1)).slice(0, 10).map((x) => ({ t: x.t, s: r(x.s, 10000) }));
const wort = (prompt: string) => bestand.sortiere(prompt).slice(0, 10)
  .map((x) => ({ t: String(x.lektion.topic), b: x.belege, p: r(x.punkte) }));
const oderRoh = (neu: string, roh: string): string => (neu.trim() ? neu : roh);

function zeile(roh: string) {
  const alt = oderRoh(ohneAlt(roh), roh);
  const neu = oderRoh(ohnePfade(roh), roh);
  const wrt = oderRoh(pfadAlsWoerter(roh), roh);
  const nr = naehen(roh);
  const na = naehen(alt);
  const nn = naehen(neu);
  const nw = naehen(wrt);
  const tok = { r: torWoerter(roh), a: torWoerter(alt), n: torWoerter(neu), w: torWoerter(wrt) };
  const belege = (t: string, k: keyof typeof tok): number => zaehleBelege(tok[k], heuhaufen.get(t)!);
  const g = (m: Map<string, number>, t: string): number => r(m.get(t) ?? -2, 10000);
  const abgleich = (pfade: string[]) => korpus.map((l) => ({ t: l.topic, m: pfadGuete(pfade, l.file_paths) }))
    .filter((x) => x.m > 0)
    .map((x) => ({ ...x, nr: g(nr, x.t), na: g(na, x.t), nn: g(nn, x.t), nw: g(nw, x.t) }));
  return {
    s: top(nr), sa: top(na), sn: top(nn), sw: top(nw), sv: top(hoeher(nr, nn)), svi: top(hoeher(nw, nn)),
    w: wort(roh), wa: wort(alt), wn: wort(neu), ww: wort(wrt),
    pa: abgleich(pfadeAlt(roh)).map((x) => ({ ...x, ba: belege(x.t, 'a') })),
    pn: abgleich(pfadeAusFrage(roh)).map((x) => ({ ...x, br: belege(x.t, 'r'), bn: belege(x.t, 'n'), bw: belege(x.t, 'w') })),
  };
}

const aus: unknown[] = [];
for (const z of pfadSatz) {
  aus.push({
    id: z.id, gruppe: `pfad-${z.art}`, haelfte: z.haelfte, vorlage: z.vorlage, sprache: z.sprache, relevant: z.relevant,
    ...zeile(z.text),
  });
}
satz.forEach((q, i) => {
  aus.push({ id: q.id, gruppe: 'pruef', haelfte: i % 2 === 0 ? 'A' : 'B', sprache: q.sprache, relevant: q.relevant, ...zeile(q.query) });
});
fremd.forEach((f, i) => {
  aus.push({ id: `fremd-${i}`, gruppe: 'fremd', haelfte: i < fremd.length / 2 ? 'A' : 'B', sprache: 'fremd', relevant: [], ...zeile(f.text) });
});
writeFileSync(nach, JSON.stringify(aus));
console.log(`Zeilen: ${aus.length} (Bedingung ${bedingung})`);
