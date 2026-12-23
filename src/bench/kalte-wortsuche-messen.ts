/**
 * Wie nah liegt die vorlaeufige Wortsuche (kalte-wortsuche.ts) an der vollen?
 *
 *   npx tsx src/bench/kalte-wortsuche-messen.ts
 *
 * Die 100 handgeschriebenen Fragen gegen die 499 echten Lektionen, vermischt
 * mit 2.500 veraenderten Kopien als Ballast. Verglichen wird mit der vollen
 * Wortsuche, denn sie ist es, die kalt ersetzt wird.
 */
import { readFileSync } from 'node:fs';
import { bestandAusDokumenten, keywordSearchMitBestand, type Wortbestand } from '../search.js';
import { rerankByQuality } from '../rerank.js';
import { AUSWAHL_MAX, vorlaeufigerBestand } from '../kalte-wortsuche.js';

interface Lektion { topic: string; what_worked: string; what_failed?: string }
const korpus = JSON.parse(readFileSync(new URL('./korpus/korpus.json', import.meta.url), 'utf8')) as {
  lektionen: Lektion[]; fragen: Array<{ query: string; relevant: string[] }>;
};
let s = 7;
const z = (): number => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
const wandle = (t: string): string => t.split(' ').map((w) => (z() < 0.4 ? `${w.slice(0, 12)}${Math.floor(z() * 4000)}` : w)).join(' ');
const paare = Array.from({ length: 3000 }, (_, i) => {
  const l = korpus.lektionen[i % 499];
  const f = Math.floor(i / 499);
  const topic = f ? `ballast-${f}-${i}` : l.topic;
  return { key: `cachly:lesson:best:${topic}`, content: JSON.stringify(f ? { ...l, topic, what_worked: wandle(l.what_worked), what_failed: wandle(l.what_failed ?? '') } : l) };
});
const AUSWAHL = Number(process.argv[2] ?? AUSWAHL_MAX);
const voll = bestandAusDokumenten(paare)!;
// Eine Ballast-Kopie traegt denselben Inhalt mit anderen Woertern: sie zaehlt als ihr Original.
const urthema = new Map(paare.map((p, i) => [p.key, korpus.lektionen[i % 499].topic]));
const themen = (b: Wortbestand, q: string): string[] => [...new Set(rerankByQuality(keywordSearchMitBestand(b, q, 60)).map((m) => urthema.get(m.key)!))];
const zaehler = { voll1: 0, voll3: 0, voll10: 0, kalt1: 0, kalt3: 0, kalt10: 0, gleich1: 0, deckung5: 0 };
const zeiten: number[] = [];
vorlaeufigerBestand(paare, 'warmlaufen der zerlegung'); // Grosstext einmal bauen, wie im Betrieb je Rohbestand
for (const { query, relevant } of korpus.fragen) {
  const a = themen(voll, query);
  const t = performance.now();
  const b = themen(vorlaeufigerBestand(paare, query, AUSWAHL)!, query);
  zeiten.push(performance.now() - t);
  const platz = (l: string[]): number => { const i = l.findIndex((x) => relevant.includes(x)); return i < 0 ? 99 : i + 1; };
  for (const [n, l] of [['voll', a], ['kalt', b]] as const) {
    if (platz(l) <= 1) zaehler[`${n}1`]++;
    if (platz(l) <= 3) zaehler[`${n}3`]++;
    if (platz(l) <= 10) zaehler[`${n}10`]++;
  }
  if (a[0] === b[0]) zaehler.gleich1++;
  zaehler.deckung5 += a.slice(0, 5).filter((x) => b.slice(0, 5).includes(x)).length / 5;
}
zeiten.sort((x, y) => x - y);
console.log(`Auswahl ${AUSWAHL}\n                  Platz 1   Top 3   Top 10   (von ${korpus.fragen.length} Fragen)`);
console.log(`volle Wortsuche      ${zaehler.voll1}       ${zaehler.voll3}       ${zaehler.voll10}`);
console.log(`vorlaeufig           ${zaehler.kalt1}       ${zaehler.kalt3}       ${zaehler.kalt10}`);
console.log(`derselbe erste Treffer: ${zaehler.gleich1}, Deckung der ersten fuenf: ${Math.round(zaehler.deckung5)} %`);
console.log(`Rechenzeit vorlaeufig: p50 ${Math.round(zeiten[50])} ms, p95 ${Math.round(zeiten[95])} ms, max ${Math.round(zeiten[99])} ms`);
