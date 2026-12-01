/**
 * Prueffragen MIT Dateipfad bauen (E2, 01.12.2026) — und die Texte, die dafuer
 * eingebettet werden muessen.
 *
 * Aus pruefsatz-3000.json: jede Frage, deren erwartete Lektion in
 * korpus-gross.json `file_paths` traegt. Der Korpus hat kein eigenes Feld: die
 * Pfade stehen als Tag im Text (`<file_paths>[...]</file_paths>` oder
 * `<parameter name="file_paths">[...]`). Sie werden hier herausgelesen.
 *
 * Je Frage zwei Vorlagen mit einem echten Pfad der Lektion
 *   A: "<frage> (<pfad>)"        B: "In <pfad>: <frage>"
 * und KONTROLLE: dieselben Vorlagen mit dem Pfad einer FREMDEN Lektion.
 * Auswahl des Pfades: Saat 7, ohne Ansehen von Ergebnissen.
 *
 * Aufruf:  cd sdk/mcp && npx tsx src/bench/einblendung-pfad-satz.ts
 * Schreibt nach ~/.cachly/bench-korpus/pfad/: satz.json, einbetten.jsonl
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ohnePfade, pfadeAusFrage, pfadGuete } from '../einblendung-pfad.js';

const Z = join(homedir(), '.cachly', 'bench-korpus');
const AUS = join(Z, 'pfad');
mkdirSync(AUS, { recursive: true });
const schluessel = (art: string, t: string): string =>
  `${art}:${createHash('sha1').update(t).digest('hex').slice(0, 16)}`;

interface Frage { id: string; query: string; relevant: string[]; sprache: string; art: string }
interface Lektion { topic: string; what_worked?: string; what_failed?: string }

/** Die Pfade aus dem Tag im Text; nur echte Pfade (Schraegstrich oder Dateiendung), keine Schlagworte. */
export function pfadeAusText(l: Lektion): string[] {
  const t = `${l.what_worked ?? ''}\n${l.what_failed ?? ''}`;
  const aus: string[] = [];
  for (const m of t.matchAll(/file_paths[^[]{0,12}(\[[^\]]*\])/g)) {
    try {
      for (const p of JSON.parse(m[1]) as unknown[]) {
        if (typeof p === 'string' && pfadeAusFrage(p)[0] === p && !aus.includes(p)) aus.push(p);
      }
    } catch { /* kein gueltiges JSON: ignorieren */ }
  }
  return aus;
}

if (process.argv[1]?.endsWith('einblendung-pfad-satz.ts')) {
  const korpus = (JSON.parse(readFileSync(join(Z, 'korpus-gross.json'), 'utf8')) as { lessons: Lektion[] }).lessons;
  const satz = (JSON.parse(readFileSync(join(Z, 'pruefsatz-3000.json'), 'utf8')) as { queries: Frage[] }).queries;
  const vek = (JSON.parse(readFileSync(join(Z, 'pool-vektoren.json'), 'utf8')) as { vektoren: Record<string, number[]> }).vektoren;

  const pfadeJe = new Map<string, string[]>();
  for (const l of korpus) { const p = pfadeAusText(l); if (p.length) pfadeJe.set(l.topic, p); }
  const alleThemen = [...pfadeJe.keys()];

  let saat = 7;
  const zufall = (): number => { saat = (saat * 1103515245 + 12345) % 2147483648; return saat / 2147483648; };
  const waehle = <T>(xs: T[]): T => xs[Math.floor(zufall() * xs.length)];

  const vorlage = (v: 'A' | 'B', frage: string, pfad: string): string =>
    (v === 'A' ? `${frage} (${pfad})` : `In ${pfad}: ${frage}`);

  const zeilen: Array<Record<string, unknown>> = [];
  satz.forEach((q, i) => {
    const thema = q.relevant.find((r) => pfadeJe.has(r));
    if (!thema) return;
    const eigene = pfadeJe.get(thema)!;
    const fremdThemen = alleThemen.filter((t) => t !== thema
      && !pfadeJe.get(t)!.some((p) => pfadGuete([p], eigene) > 0));
    for (const v of ['A', 'B'] as const) {
      const pfad = waehle(eigene);
      const fremdPfad = waehle(pfadeJe.get(waehle(fremdThemen))!);
      for (const art of ['pfad', 'kontrolle'] as const) {
        const p = art === 'pfad' ? pfad : fremdPfad;
        const text = vorlage(v, q.query, p);
        zeilen.push({
          id: `${q.id}-${v}-${art}`, basis: q.id, haelfte: i % 2 === 0 ? 'A' : 'B', vorlage: v, art,
          pfad: p, text, ohne: ohnePfade(text), relevant: q.relevant, sprache: q.sprache,
        });
      }
    }
  });
  writeFileSync(join(AUS, 'satz.json'), JSON.stringify(zeilen));

  // Zu einbettende Texte: alle mit Pfad, ihre bereinigte Form (sofern sie keinen Vektor hat),
  // dazu die Prueffragen und fremden Fragen, deren Bereinigung vom Original abweicht.
  const noetig = new Map<string, string>();
  const brauche = (t: string): void => { if (!vek[schluessel('frage', t)]) noetig.set(t, t); };
  for (const z of zeilen) { noetig.set(String(z.text), String(z.text)); brauche(String(z.ohne)); }
  for (const q of satz) { const o = ohnePfade(q.query); if (o !== q.query) brauche(o); }
  const fremd = readFileSync('C:/tmp/cachly-schalter/fremd-kurz-300.vek.jsonl', 'utf8').trim().split('\n')
    .map((l) => (JSON.parse(l) as { text: string }).text);
  for (const t of fremd) { const o = ohnePfade(t); if (o !== t) noetig.set(o, o); }
  writeFileSync(join(AUS, 'einbetten.jsonl'), [...noetig.values()].map((t) => JSON.stringify({ text: t })).join('\n') + '\n');

  const proHaelfte = (h: string): number => new Set(zeilen.filter((z) => z.haelfte === h).map((z) => z.basis)).size;
  console.log(`Themen mit Pfad: ${pfadeJe.size}, Fragen: ${new Set(zeilen.map((z) => z.basis)).size} (A ${proHaelfte('A')}, B ${proHaelfte('B')}), Zeilen: ${zeilen.length}, einzubetten: ${noetig.size}`);
}
