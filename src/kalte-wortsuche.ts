/**
 * Die erste Antwort, bevor der Wortindex steht (23.12.2026).
 *
 * ── Warum ──────────────────────────────────────────────────────────────────
 *
 * Nach einem Neustart zerlegt der Server jeden Eintrag eines Brains, bevor die
 * erste Frage eine Antwort bekommt. Gemessen (bench/kaltstart-messen.ts, 3.300
 * Eintraege, 0,5 CPU wie in docker-compose.yml): die Rohtexte sind nach 0,7 s
 * da, das Zerlegen dauert weitere 4,3 s. Fuer EINE Frage werden davon aber nur
 * wenige Eintraege gebraucht.
 *
 * ── Wie ────────────────────────────────────────────────────────────────────
 *
 *   1. Auswahl: im Rohtext nachsehen, welche Eintraege die Fragewoerter
 *      ueberhaupt enthalten, seltene Woerter zaehlen mehr. Kein Zerlegen.
 *   2. Nur diese Auswahl und eine gleichmaessige Stichprobe werden zerlegt, mit
 *      demselben tokenize, und mit DERSELBEN Bewertung sortiert
 *      (keywordSearchMitBestand). Es gibt keine zweite Rangformel.
 *   3. Wie haeufig ein Wort im ganzen Brain ist, wird geschaetzt: aus der
 *      Stichprobe hochgerechnet, mindestens aber so oft wie in der Auswahl.
 *
 * Eine Naeherung, nur bis der volle Index steht. Wie nah sie an der vollen
 * Wortsuche liegt, misst bench/kalte-wortsuche-messen.ts.
 */
import type { Redis } from 'ioredis';
import { bestandAusDokumenten, bestandOderRohtexte, tokenize, type Wortbestand } from './search.js';

export type Paare = ReadonlyArray<{ key: string; content: string }>;

export const AUSWAHL_MAX = 160;
export const STICHPROBE = 120;
/** So viele Fragewoerter (samt Synonymen) werden im Rohtext gesucht, die getippten zuerst. */
const SUCHWOERTER_MAX = 48;

interface Grosstext { text: string; starts: Uint32Array }
/** Einmal je Rohbestand: zehn gleichzeitige kalte Fragen teilen ihn. */
const grosstexte = new WeakMap<Paare, Grosstext>();

function grosstextVon(paare: Paare): Grosstext {
  const da = grosstexte.get(paare);
  if (da) return da;
  const starts = new Uint32Array(paare.length + 1);
  const teile = paare.map((p) => `${p.key} ${p.content}`.toLowerCase());
  for (let i = 0; i < teile.length; i++) starts[i + 1] = starts[i] + teile[i].length + 1;
  const neu = { text: teile.join('\n'), starts };
  grosstexte.set(paare, neu);
  return neu;
}

/** Die Nummern der aussichtsreichsten Eintraege. */
export function waehleKandidaten(paare: Paare, frage: string, anzahl = AUSWAHL_MAX): number[] {
  const { text, starts } = grosstextVon(paare);
  const kern = new Set(tokenize(frage, { crossLingualExpand: false }));
  const woerter = [...new Set([...kern, ...tokenize(frage)])].filter((w) => w.length > 1).slice(0, SUCHWOERTER_MAX);
  const punkte = new Float64Array(paare.length);
  for (const w of woerter) {
    const treffer: number[] = [];
    let d = 0;
    for (let g = text.indexOf(w); g >= 0;) {
      while (starts[d + 1] <= g) d++;
      treffer.push(d);
      g = text.indexOf(w, starts[d + 1]); // je Eintrag zaehlt ein Fund
    }
    if (treffer.length === 0) continue;
    const gewicht = Math.log(1 + paare.length / treffer.length) * (kern.has(w) ? 1 : 0.5);
    for (const t of treffer) punkte[t] += gewicht;
  }
  const aus: number[] = [];
  for (let i = 0; i < punkte.length; i++) if (punkte[i] > 0) aus.push(i);
  return aus.sort((a, b) => (punkte[b] - punkte[a]) || (a - b)).slice(0, anzahl);
}

interface Stichprobe { nummern: number[]; schluessel: Set<string>; zerlegt: Pick<Wortbestand, 'docs'> }
/**
 * Wie der Grosstext: einmal je Rohbestand, fuer alle Fragen bis zum vollen Index.
 * `zerlegt` waechst mit jeder Frage: was eine schon zerlegt hat, nimmt die naechste.
 */
const stichproben = new WeakMap<Paare, Stichprobe>();

function stichprobeVon(paare: Paare): Stichprobe | null {
  const da = stichproben.get(paare);
  if (da) return da;
  const schritt = Math.max(1, Math.floor(paare.length / STICHPROBE));
  const nummern: number[] = [];
  for (let i = 0; i < paare.length; i += schritt) nummern.push(i);
  const bestand = bestandAusDokumenten(nummern.map((i) => paare[i]));
  if (!bestand) return null;
  const neu = { nummern, schluessel: new Set(nummern.map((i) => paare[i].key)), zerlegt: { docs: bestand.docs } };
  stichproben.set(paare, neu);
  return neu;
}

/** Ein kleiner Bestand, der fuer genau diese Frage taugt. */
export function vorlaeufigerBestand(paare: Paare, frage: string, anzahl = AUSWAHL_MAX): Wortbestand | null {
  const probe = stichprobeVon(paare);
  if (!probe) return null;
  const { schluessel: probeSchluessel } = probe;
  const nummern = [...new Set([...waehleKandidaten(paare, frage, anzahl), ...probe.nummern])].sort((a, b) => a - b);
  const bestand = bestandAusDokumenten(nummern.map((i) => paare[i]), probe.zerlegt);
  if (!bestand) return null;
  const schonDa = new Set(probe.zerlegt.docs);
  probe.zerlegt.docs = [...probe.zerlegt.docs, ...bestand.docs.filter((d) => !schonDa.has(d))];
  const probeDocs = bestand.docs.filter((d) => probeSchluessel.has(d.key));
  const faktor = paare.length / Math.max(1, probeDocs.length);
  bestand.avgDL = probeDocs.reduce((n, d) => n + d.tokens.length, 0) / Math.max(1, probeDocs.length) || bestand.avgDL;
  const gemerkt = new Map<string, number>();
  bestand.schaetzung = {
    n: paare.length,
    lektionen: paare.reduce((n, p) => n + (p.key.startsWith('cachly:lesson:best:') ? 1 : 0), 0),
    df: (wort) => {
      let v = gemerkt.get(wort);
      if (v === undefined) {
        const inProbe = probeDocs.reduce((n, d) => n + (d.tokenFreq.has(wort) ? 1 : 0), 0);
        v = Math.min(paare.length, Math.max(bestand.docFreq.get(wort) ?? 0, Math.round(inProbe * faktor)));
        gemerkt.set(wort, v);
      }
      return v;
    },
  };
  return bestand;
}

export interface Suchbestand {
  bestand: Wortbestand;
  /** Gesetzt, wenn `bestand` nur vorlaeufig ist: der laufende Bau des vollen Index. */
  imBau?: Promise<unknown>;
}

/**
 * Der Wortbestand fuer eine Frage. Steht der volle, dann der. Steht er noch
 * nicht und ist das Brain gross, antwortet ein vorlaeufiger, und der volle
 * entsteht im Hintergrund. `null` = leeres Brain.
 */
export async function suchbestandFuer(redis: Redis, muster: string[], frage: string): Promise<Suchbestand | null> {
  const e = await bestandOderRohtexte(redis, muster);
  if (!e) return null;
  if ('bestand' in e) return { bestand: e.bestand };
  const vorlaeufig = vorlaeufigerBestand(e.rohtexte, frage);
  if (vorlaeufig) return { bestand: vorlaeufig, imBau: e.imBau };
  const voll = await e.imBau;
  return voll ? { bestand: voll } : null;
}
