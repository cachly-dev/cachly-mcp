/**
 * Rohdaten fuer E2 (Dateipfade) — siehe VORREGISTRIERUNG-einblendung-pfad.md.
 *
 * Je Prompt eine Zeile mit beiden Fassungen (mit Pfad / ohne Pfad):
 *   w, wo — Wortordnung (Top 10: Thema, Belege, Punkte) mit bzw. ohne Pfade
 *   s, so — Bedeutungsordnung (Top 10: Thema, Naehe) mit bzw. ohne Pfade
 *   pf    — Lektionen, deren file_paths zu einem Pfad der Frage passen:
 *           m Pfadguete, nr/no Naehe mit/ohne Pfad, br/bo Wortbelege mit/ohne Pfad
 * Gemessen werden: der Pfad-Prueffatz (satz.json), der unveraenderte Prueffatz
 * und die 300 kurzen fremden Fragen.
 *
 * Aufruf:
 *   cd sdk/mcp
 *   npx tsx src/bench/einblendung-pfad-messen.ts --bedingung feld|text --nach <roh.json>
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Einblendbestand, torWoerter, zaehleBelege, type EinblendLektion } from '../einblendung-kern.js';
import { lektionsText } from '../seltenheitsbestand.js';
import { kosinus } from '../bedeutung.js';
import { ohnePfade, pfadeAusFrage, pfadGuete } from '../einblendung-pfad.js';
import { pfadeAusText } from './einblendung-pfad-satz.js';

const Z = join(homedir(), '.cachly', 'bench-korpus');
const arg = (n: string): string | undefined => {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const bedingung = arg('bedingung') ?? 'feld';
const nach = arg('nach');
if (!nach) throw new Error('--nach ist Pflicht');
const schluessel = (art: string, t: string): string =>
  `${art}:${createHash('sha1').update(t).digest('hex').slice(0, 16)}`;
const r = (x: number, n = 1000): number => Math.round(x * n) / n;

interface Frage { id: string; query: string; relevant: string[]; sprache: string; art: string }
interface Eingang { art: string; text: string }
type Lek = EinblendLektion & { topic: string };

const korpusRoh = (JSON.parse(readFileSync(join(Z, 'korpus-gross.json'), 'utf8')) as { lessons: Lek[] }).lessons;
const TAG = /<(?:parameter name="file_paths"|file_paths)[^>]*>\s*\[[^\]]*\]\s*<\/(?:parameter|file_paths)>/g;
const korpus: Lek[] = korpusRoh.map((l) => {
  const pf = pfadeAusText(l as { topic: string; what_worked?: string; what_failed?: string });
  const neu: Lek = { ...l };
  if (pf.length) neu.file_paths = pf;
  if (bedingung === 'feld') {
    if (typeof neu.what_worked === 'string') neu.what_worked = neu.what_worked.replace(TAG, '');
    if (typeof neu.what_failed === 'string') neu.what_failed = neu.what_failed.replace(TAG, '');
  }
  return neu;
});
const eingaenge = (JSON.parse(readFileSync(join(Z, 'eingaenge-b.json'), 'utf8')) as {
  lektionen: Array<{ topic: string; eingaenge: Eingang[] }>;
}).lektionen;
const vek = (JSON.parse(readFileSync(join(Z, 'pool-vektoren.json'), 'utf8')) as { vektoren: Record<string, number[]> }).vektoren;
const satz = (JSON.parse(readFileSync(join(Z, 'pruefsatz-3000.json'), 'utf8')) as { queries: Frage[] }).queries;
const pfadSatz = JSON.parse(readFileSync(join(Z, 'pfad', 'satz.json'), 'utf8')) as Array<{
  id: string; haelfte: string; vorlage: string; art: string; text: string; ohne: string; relevant: string[]; sprache: string;
}>;
const neueVek = new Map<string, number[]>();
for (const z of readFileSync(join(Z, 'pfad', 'einbetten.vek.jsonl'), 'utf8').trim().split('\n')) {
  const o = JSON.parse(z) as { text: string; v: number[] };
  neueVek.set(o.text, o.v);
}
const fremd = readFileSync('C:/tmp/cachly-schalter/fremd-kurz-300.vek.jsonl', 'utf8').trim().split('\n')
  .map((z) => JSON.parse(z) as { text: string; v: number[] });

const vektorVon = (text: string): number[] => {
  const v = neueVek.get(text) ?? vek[schluessel('frage', text)];
  if (!v) throw new Error(`kein Vektor: ${text.slice(0, 80)}`);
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

function naehen(v: number[]): Map<string, number> {
  return new Map([...lektionsVektoren].map(([t, x]) => [t,
    Math.max(x.voll ? kosinus(v, x.voll) : -2, x.name ? kosinus(v, x.name) : -2)]));
}
const top = (m: Map<string, number>) => [...m].map(([t, s]) => ({ t, s }))
  .sort((a, b) => (b.s - a.s) || (a.t < b.t ? -1 : 1)).slice(0, 10).map((x) => ({ t: x.t, s: r(x.s, 10000) }));
const wort = (prompt: string) => bestand.sortiere(prompt).slice(0, 10)
  .map((x) => ({ t: String(x.lektion.topic), b: x.belege, p: r(x.punkte) }));

function zeile(prompt: string, vRoh: number[], ohne: string, vOhne: number[]) {
  const nr = naehen(vRoh);
  const no = ohne === prompt ? nr : naehen(vOhne);
  const pfade = pfadeAusFrage(prompt);
  const tokR = torWoerter(prompt);
  const tokO = torWoerter(ohne);
  const pf = korpus.map((l) => ({ l, m: pfadGuete(pfade, l.file_paths) })).filter((x) => x.m > 0)
    .map(({ l, m }) => ({
      t: l.topic, m,
      nr: r(nr.get(l.topic) ?? -2, 10000), no: r(no.get(l.topic) ?? -2, 10000),
      br: zaehleBelege(tokR, heuhaufen.get(l.topic)!), bo: zaehleBelege(tokO, heuhaufen.get(l.topic)!),
    }));
  return { s: top(nr), so: top(no), w: wort(prompt), wo: ohne === prompt ? wort(prompt) : wort(ohne), pf };
}

const aus: unknown[] = [];
for (const z of pfadSatz) {
  aus.push({
    id: z.id, gruppe: `pfad-${z.art}`, haelfte: z.haelfte, vorlage: z.vorlage,
    sprache: z.sprache, relevant: z.relevant, ...zeile(z.text, vorlageVek(z.text), z.ohne, vorlageVek(z.ohne)),
  });
}
function vorlageVek(t: string): number[] { return vektorVon(t); }
satz.forEach((q, i) => {
  const ohne = ohnePfade(q.query);
  aus.push({
    id: q.id, gruppe: 'pruef', haelfte: i % 2 === 0 ? 'A' : 'B', sprache: q.sprache, relevant: q.relevant,
    ...zeile(q.query, vektorVon(q.query), ohne, vektorVon(ohne)),
  });
});
fremd.forEach((f, i) => {
  const ohne = ohnePfade(f.text);
  aus.push({
    id: `fremd-${i}`, gruppe: 'fremd', haelfte: i < fremd.length / 2 ? 'A' : 'B', sprache: 'fremd', relevant: [],
    ...zeile(f.text, f.v, ohne, ohne === f.text ? f.v : vektorVon(ohne)),
  });
});
writeFileSync(nach, JSON.stringify(aus));
console.log(`Zeilen: ${aus.length} (Bedingung ${bedingung})`);
