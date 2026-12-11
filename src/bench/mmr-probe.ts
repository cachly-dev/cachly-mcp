/**
 * Probe: hilft MMR (Vielfalt) auf den 3 Einblende-Plaetzen? Arm C gegen
 * Arm C+MMR mit mehreren lambda. Platz 1 bleibt fest; Plaetze 2 und 3 werden
 * aus den ersten K Kandidaten nach lambda*rel - (1-lambda)*maxAehnlichkeit
 * gewaehlt. Aehnlichkeit = Jaccard der Inhaltswoerter (torWoerter).
 *
 * ERGEBNIS 11.12.2026 (Karte rm_mv2z6jeg_zd9k, Punkt 3): KEIN GEWINN.
 * 3.003 Pruefsatzfragen, korpus-gross, K=10 und K=25 gleich:
 *   lambda 1 (= Arm C)  P1 1073 (35,7 %)  @3 1441 (48,0 %)
 *   lambda 0,95         @3 1442  (+1)
 *   lambda 0,7 / 0,5    @3 1434 / 1435 (-7 / -6)
 * Platz 2/3 teilen im Mittel nur 5,7 % Inhaltswoerter mit Platz 1: es gibt
 * kaum Fast-Doppel, die MMR verdraengen koennte. Gegenprobe @3 22-24.
 * Deshalb steht MMR NICHT in der Einblendung. Neu messen, wenn der Bestand
 * deutlich mehr Doppel bekommt (Lektionen zum selben Thema).
 *
 * Aufruf: npx tsx src/bench/mmr-probe.ts <korpus.json> <pruefsatz.json> [K]
 */
import { readFileSync } from 'node:fs';
import { Einblendbestand, torWoerter, zaehleBelege } from '../einblendung-kern.js';
import { lektionsText } from '../seltenheitsbestand.js';

const [korpusPfad, satzPfad, kArg] = process.argv.slice(2);
const K = Number(kArg ?? 10);
const korpus = JSON.parse(readFileSync(korpusPfad, 'utf8')) as { lessons: Array<Record<string, unknown> & { topic: string }> };
const fragen = (JSON.parse(readFileSync(satzPfad, 'utf8')) as { queries: Array<{ query: string; relevant: string[] }> }).queries;
const lektionen = korpus.lessons;
const bestand = new Einblendbestand(lektionen as never);
const heu = lektionen.map((l) => lektionsText(l).toLowerCase());
const woerter = new Map(lektionen.map((l, i) => [l.topic, new Set(torWoerter(heu[i]))]));
const jac = (a: Set<string>, b: Set<string>) => { let s = 0; for (const x of a) if (b.has(x)) s++; return s === 0 ? 0 : s / (a.size + b.size - s); };

const LAMBDAS = [1, 0.95, 0.9, 0.8, 0.7, 0.5];
type Z = { p1: number; d3: number; aehnlich: number };
const listen: Array<{ tor: boolean; je: string[][] }> = [];
const aehnSumme = LAMBDAS.map(() => 0);

for (const f of fragen) {
  const tok = torWoerter(f.query);
  const tor = heu.some((h) => zaehleBelege(tok, h) >= 2);
  const s = bestand.sortiere(f.query) as Array<{ lektion: { topic: string }; punkte: number }>;
  const kopf = s.slice(0, K);
  const max = kopf[0]?.punkte || 1;
  const je = LAMBDAS.map((lam, li) => {
    if (kopf.length < 2) return s.slice(0, 3).map((x) => x.lektion.topic);
    const gew = [kopf[0]];
    const rest = kopf.slice(1);
    while (gew.length < 3 && rest.length) {
      let best = 0; let bw = -Infinity;
      rest.forEach((c, i) => {
        const sim = Math.max(...gew.map((g) => jac(woerter.get(c.lektion.topic)!, woerter.get(g.lektion.topic)!)));
        const w = lam * (c.punkte / max) - (1 - lam) * sim;
        if (w > bw) { bw = w; best = i; }
      });
      gew.push(rest.splice(best, 1)[0]);
    }
    const a = woerter.get(gew[0].lektion.topic)!;
    aehnSumme[li] += gew.slice(1).reduce((m, g) => m + jac(a, woerter.get(g.lektion.topic)!), 0) / Math.max(1, gew.length - 1);
    return gew.map((x) => x.lektion.topic);
  });
  listen.push({ tor, je });
}

function bewerte(zu: number[]): Z[] {
  return LAMBDAS.map((_, li) => {
    const z = { p1: 0, d3: 0, aehnlich: 0 };
    listen.forEach((r, i) => {
      if (!r.tor) return;
      const rel = new Set(fragen[zu[i]].relevant);
      const l = r.je[li];
      if (rel.has(l[0])) z.p1++;
      if (l.slice(0, 3).some((t) => rel.has(t))) z.d3++;
    });
    return z;
  });
}
const n = fragen.length;
const echt = bewerte(fragen.map((_, i) => i));
let keim = 42; const zufall = () => ((keim = (keim * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const perm = fragen.map((_, i) => i); for (let i = perm.length - 1; i > 0; i--) { const j = Math.floor(zufall() * (i + 1)); [perm[i], perm[j]] = [perm[j], perm[i]]; }
const gegen = bewerte(perm);
console.log(`K=${K}  n=${n}`);
LAMBDAS.forEach((lam, li) => console.log(
  `lambda ${String(lam).padEnd(4)}  P1 ${echt[li].p1} (${(100 * echt[li].p1 / n).toFixed(1)} %)  @3 ${echt[li].d3} (${(100 * echt[li].d3 / n).toFixed(1)} %)  `
  + `Aehnl. Platz2/3 zu 1: ${(aehnSumme[li] / n).toFixed(3)}  | Gegenprobe @3 ${gegen[li].d3}`));
