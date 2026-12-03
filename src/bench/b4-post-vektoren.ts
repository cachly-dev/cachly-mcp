/**
 * B4 (Bauplan Postfach Stufe 3) auf einem Bestand MIT Post: bettet die
 * beigemischten Post-Lektionen genauso ein wie learn_from_attempts
 * (textFuerVektor, textFuerNamensVektor, computeEmbedding) und schreibt eine
 * Vektordatei = eingefrorene Vektoren + Post.
 *
 * Vorher die Probe, ob das Modell noch dasselbe ist wie beim Einfrieren: drei
 * eingefrorene Fragen neu einbetten, Kosinus gegen die eingefrorenen Vektoren.
 * Unter 0,98 bricht das Skript ab: dann laegen die Post-Vektoren in einem
 * anderen Raum, und jede Zahl waere Rauschen.
 *
 * Aufruf (Schluessel nur in der Umgebung):
 *   node C:/tmp/vscode-messen/mit-hausbrain.mjs node_modules/tsx/dist/cli.mjs \
 *     src/bench/b4-post-vektoren.ts <korpus-mit-post.json> <ziel-vektoren.json>
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeEmbedding } from '../embeddings.js';
import { entpacke, kosinus, packe, textFuerNamensVektor, textFuerVektor } from '../bedeutung.js';
import { istPostfachThema } from '../postfach-thema.js';
import type { Korpus, Vektoren } from './echter-korpus.js';

const [korpusDatei, ziel] = process.argv.slice(2);
const hier = dirname(fileURLToPath(import.meta.url));
const v = JSON.parse(readFileSync(join(hier, 'korpus', 'korpus-vektoren.json'), 'utf8')) as Vektoren;
const korpus = JSON.parse(readFileSync(korpusDatei, 'utf8')) as Korpus;

const proben = Object.keys(v.fragen).slice(0, 3);
for (const f of proben) {
  const neu = await computeEmbedding(f, { geduld: 'lang' });
  const alt = entpacke(v.fragen[f]);
  const k = alt ? kosinus(neu, alt) : -2;
  console.log(`Modellprobe: Kosinus ${k.toFixed(4)} (neu gegen eingefroren) fuer "${f.slice(0, 50)}"`);
  if (k < 0.98) {
    console.error('ABBRUCH: anderes Modell als beim Einfrieren, Post-Vektoren waeren nicht vergleichbar.');
    process.exit(3);
  }
}

let n = 0;
for (const l of korpus.lektionen) {
  if (!istPostfachThema(l.topic) || v.volltext[l.topic]) continue;
  v.volltext[l.topic] = packe(await computeEmbedding(textFuerVektor(l), { geduld: 'lang' }));
  const nt = textFuerNamensVektor(l.topic);
  if (nt) v.name[l.topic] = packe(await computeEmbedding(nt, { geduld: 'lang' }));
  n++;
}
writeFileSync(ziel, JSON.stringify(v));
console.log(`${n} Post-Lektionen eingebettet; Vektoren: ${Object.keys(v.volltext).length} Volltext, ${Object.keys(v.name).length} Namen -> ${ziel}`);
