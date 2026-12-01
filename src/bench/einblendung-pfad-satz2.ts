/**
 * E2b (01.12.2026): Prompts mit Windows-Pfad bauen und die Texte, die dafuer
 * eingebettet werden muessen. Siehe "Nachtrag E2b" in VORREGISTRIERUNG-einblendung-pfad.md.
 *
 * Vorlagen (Saat 11, eigener Pfad der Lektion bzw. fremder Pfad als Kontrolle):
 *   C: "In C:/work/n8n/<pfad>:<zeile>: <frage>"
 *   D: "<frage> (C:\work\n8n\<pfad mit Rueckstrichen>:<zeile>:<spalte>)"
 *
 * Aufruf:  cd sdk/mcp && npx tsx src/bench/einblendung-pfad-satz2.ts
 * Schreibt nach ~/.cachly/bench-korpus/pfad/: satz-win.json, einbetten2.jsonl
 * (nur Texte, fuer die noch kein Vektor vorliegt).
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ohnePfade, pfadAlsWoerter, pfadGuete } from './einblendung-pfad-neu.js';
import { ohnePfade as ohnePfadeAlt } from './einblendung-pfad-alt.js';
import { pfadeAusText } from './einblendung-pfad-satz.js';

const Z = join(homedir(), '.cachly', 'bench-korpus');
const AUS = join(Z, 'pfad');
const schluessel = (art: string, t: string): string =>
  `${art}:${createHash('sha1').update(t).digest('hex').slice(0, 16)}`;

interface Frage { id: string; query: string; relevant: string[]; sprache: string }
const korpus = (JSON.parse(readFileSync(join(Z, 'korpus-gross.json'), 'utf8')) as {
  lessons: Array<{ topic: string; what_worked?: string; what_failed?: string }>;
}).lessons;
const satz = (JSON.parse(readFileSync(join(Z, 'pruefsatz-3000.json'), 'utf8')) as { queries: Frage[] }).queries;
const vek = (JSON.parse(readFileSync(join(Z, 'pool-vektoren.json'), 'utf8')) as { vektoren: Record<string, number[]> }).vektoren;

const pfadeJe = new Map<string, string[]>();
for (const l of korpus) { const p = pfadeAusText(l); if (p.length) pfadeJe.set(l.topic, p); }
const alleThemen = [...pfadeJe.keys()];

let saat = 11;
const zufall = (): number => { saat = (saat * 1103515245 + 12345) % 2147483648; return saat / 2147483648; };
const waehle = <T>(xs: T[]): T => xs[Math.floor(zufall() * xs.length)];
const zahl = (n: number): number => 1 + Math.floor(zufall() * n);
const rein = (p: string): string => p.replace(/^(\.\/|\/)+/, '');

const vorlage = (v: 'C' | 'D', frage: string, pfad: string): string => {
  const p = rein(pfad);
  return v === 'C'
    ? `In C:/work/n8n/${p}:${zahl(400)}: ${frage}`
    : `${frage} (C:\\work\\n8n\\${p.replace(/\//g, '\\')}:${zahl(400)}:${zahl(80)})`;
};

const zeilen: Array<Record<string, unknown>> = [];
satz.forEach((q, i) => {
  const thema = q.relevant.find((r) => pfadeJe.has(r));
  if (!thema) return;
  const eigene = pfadeJe.get(thema)!;
  const fremdThemen = alleThemen.filter((t) => t !== thema && !pfadeJe.get(t)!.some((p) => pfadGuete([p], eigene) > 0));
  for (const v of ['C', 'D'] as const) {
    const pfad = waehle(eigene);
    const fremdPfad = waehle(pfadeJe.get(waehle(fremdThemen))!);
    for (const art of ['pfad', 'kontrolle'] as const) {
      const text = vorlage(v, q.query, art === 'pfad' ? pfad : fremdPfad);
      zeilen.push({
        id: `${q.id}-${v}-${art}`, basis: q.id, haelfte: i % 2 === 0 ? 'A' : 'B', vorlage: v, art,
        pfad: art === 'pfad' ? pfad : fremdPfad, text, ohne: ohnePfade(text), relevant: q.relevant, sprache: q.sprache,
      });
    }
  }
});
writeFileSync(join(AUS, 'satz-win.json'), JSON.stringify(zeilen));

// Vorhandene Vektoren: Pool (frage:<sha>), erste Einbettungsrunde, fremde Fragen, zweite Runde.
const bekannt = new Set<string>();
for (const f of ['einbetten.vek.jsonl', 'einbetten2.vek.jsonl']) {
  const p = join(AUS, f);
  if (existsSync(p)) for (const z of readFileSync(p, 'utf8').trim().split('\n')) if (z) bekannt.add((JSON.parse(z) as { text: string }).text);
}
const fremd = readFileSync('C:/tmp/cachly-schalter/fremd-kurz-300.vek.jsonl', 'utf8').trim().split('\n')
  .map((z) => (JSON.parse(z) as { text: string }).text);
for (const t of fremd) bekannt.add(t);
const noetig = new Set<string>();
const brauche = (t: string): void => { if (!bekannt.has(t) && !vek[schluessel('frage', t)]) noetig.add(t); };

const alt = JSON.parse(readFileSync(join(AUS, 'satz.json'), 'utf8')) as Array<{ text: string }>;
const texte = [
  ...alt.map((z) => z.text), ...(zeilen as Array<{ text: string }>).map((z) => z.text),
  ...satz.map((q) => q.query), ...fremd,
];
for (const t of texte) {
  brauche(t); brauche(ohnePfadeAlt(t)); brauche(ohnePfade(t)); brauche(pfadAlsWoerter(t));
}
writeFileSync(join(AUS, 'einbetten2.jsonl'), [...noetig].map((t) => JSON.stringify({ text: t })).join('\n') + (noetig.size ? '\n' : ''));
const je = (h: string): number => new Set(zeilen.filter((z) => z.haelfte === h).map((z) => z.basis)).size;
console.log(`Themen mit Pfad: ${pfadeJe.size}, Fragen: ${new Set(zeilen.map((z) => z.basis)).size} (A ${je('A')}, B ${je('B')}), neue Zeilen: ${zeilen.length}, einzubetten: ${noetig.size}`);
