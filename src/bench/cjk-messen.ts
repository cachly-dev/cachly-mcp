/**
 * Die CJK-Probe: blendet der Hook fuer Japanisch, Koreanisch und Chinesisch etwas ein,
 * und ist es die richtige Lektion? (14.12.2026)
 *
 * KEIN Benchmark, sondern eine handgeschriebene Probe mit 24 + 8 Fragen und 12 Fremdfragen
 * (cjk-probe-daten.ts). Der Bestand ist der eingefrorene Korpus (499 deutsche Lektionen) als
 * Rauschen, dazu die Probelektionen. Gemessen wird `selectRelevant` mit den Vorgaben des Hooks
 * (Tor: mindestens 2 Belege, hoechstens 3 Lektionen).
 *
 * Aufruf:  cd sdk/mcp && npx tsx src/bench/cjk-messen.ts [--json datei]
 *
 * Dasselbe Skript laeuft gegen die alte und die neue Fassung: es benutzt nur
 * `selectRelevant` und `Einblendbestand`, die es in beiden gibt.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { selectRelevant } from '../einblendung.js';
import { Einblendbestand } from '../einblendung-kern.js';
import { LEKTIONEN, FRAGEN, FRAGEN_EN, FREMD, type ProbeLektion } from './cjk-probe-daten.js';

const HIER = dirname(fileURLToPath(import.meta.url));
const korpus = JSON.parse(readFileSync(resolve(HIER, 'korpus', 'korpus.json'), 'utf8'));
const rauschen: Record<string, unknown>[] = korpus.lektionen;

const alsLektion = (l: ProbeLektion) => ({ topic: l.topic, what_worked: l.what_worked, outcome: 'success', severity: 'major', recall_count: 0 });
const bestand = (aus: ProbeLektion[]) => [...rauschen, ...aus.map(alsLektion)] as Record<string, unknown>[];

interface Zeile { name: string; n: number; eingeblendet: number; platz1: number; bei3: number; ordnungPlatz1: number; ordnungBei3: number; }

function messe(name: string, lektionen: Record<string, unknown>[], fragen: { frage: string; ziele: Set<string> }[]): Zeile {
  const z: Zeile = { name, n: fragen.length, eingeblendet: 0, platz1: 0, bei3: 0, ordnungPlatz1: 0, ordnungBei3: 0 };
  const b = new Einblendbestand(lektionen as never[]);
  for (const f of fragen) {
    const sel = selectRelevant(f.frage, lektionen as never[]).lessons.map((l) => String(l.topic));
    if (sel.length > 0) z.eingeblendet++;
    if (sel.length > 0 && f.ziele.has(sel[0])) z.platz1++;
    if (sel.slice(0, 3).some((t) => f.ziele.has(t))) z.bei3++;
    const ordnung = b.sortiere(f.frage).map((x) => String(x.lektion.topic));
    if (ordnung.length > 0 && f.ziele.has(ordnung[0])) z.ordnungPlatz1++;
    if (ordnung.slice(0, 3).some((t) => f.ziele.has(t))) z.ordnungBei3++;
  }
  return z;
}

const cjk = LEKTIONEN.filter((l) => l.sprache !== 'en');
const en = LEKTIONEN.filter((l) => l.sprache === 'en');
const topicVon = (gruppe: string, sprache: string) => LEKTIONEN.find((l) => l.gruppe === gruppe && l.sprache === sprache)!.topic;

const zeilen: Zeile[] = [];
for (const sprache of ['ja', 'ko', 'zh'] as const) {
  zeilen.push(messe(
    `${sprache.toUpperCase()} Frage -> ${sprache.toUpperCase()} Lektion`, bestand(cjk),
    FRAGEN.filter((f) => f.sprache === sprache).map((f) => ({ frage: f.frage, ziele: new Set([topicVon(f.gruppe, sprache)]) })),
  ));
}
zeilen.push(messe(
  'EN Frage -> JA/KO/ZH Lektion', bestand(cjk),
  FRAGEN_EN.map((f) => ({ frage: f.frage, ziele: new Set(cjk.filter((l) => l.gruppe === f.gruppe).map((l) => l.topic)) })),
));
zeilen.push(messe(
  'JA/KO/ZH Frage -> EN Lektion', bestand(en),
  FRAGEN.map((f) => ({ frage: f.frage, ziele: new Set([topicVon(f.gruppe, 'en')]) })),
));

// Fremdfragen: nichts darf eingeblendet werden.
const alleLektionen = bestand(LEKTIONEN);
let falscheAlarme = 0;
const alarme: string[] = [];
for (const f of FREMD) {
  const sel = selectRelevant(f, alleLektionen as never[]).lessons;
  if (sel.length > 0) { falscheAlarme++; alarme.push(f); }
}

const pct = (a: number, n: number) => `${((100 * a) / n).toFixed(1).padStart(5)} %`;
console.log('\nCJK-Probe (handgeschrieben, kein Benchmark)');
console.log('─'.repeat(92));
console.log('  Fragen                         N   eingeblendet    Platz 1       @3    Ordnung P1  Ordnung @3');
for (const z of zeilen) {
  console.log(`  ${z.name.padEnd(28)} ${String(z.n).padStart(3)}   ${pct(z.eingeblendet, z.n)}     ${pct(z.platz1, z.n)}  ${pct(z.bei3, z.n)}   ${pct(z.ordnungPlatz1, z.n)}    ${pct(z.ordnungBei3, z.n)}`);
}
const gesamtN = zeilen.reduce((s, z) => s + z.n, 0);
const sum = (k: keyof Zeile) => zeilen.reduce((s, z) => s + (z[k] as number), 0);
console.log('─'.repeat(92));
console.log(`  ${'alle'.padEnd(28)} ${String(gesamtN).padStart(3)}   ${pct(sum('eingeblendet'), gesamtN)}     ${pct(sum('platz1'), gesamtN)}  ${pct(sum('bei3'), gesamtN)}   ${pct(sum('ordnungPlatz1'), gesamtN)}    ${pct(sum('ordnungBei3'), gesamtN)}`);
console.log(`\n  Fremdfragen: ${falscheAlarme} von ${FREMD.length} blendeten etwas ein (soll 0 sein)`);
for (const a of alarme) console.log(`    zu Unrecht: ${a}`);

const i = process.argv.indexOf('--json');
if (i >= 0 && process.argv[i + 1]) {
  writeFileSync(process.argv[i + 1], JSON.stringify({ zeilen, fremd: { n: FREMD.length, falscheAlarme, alarme } }, null, 2));
}
