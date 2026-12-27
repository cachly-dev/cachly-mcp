/**
 * Der Anker: was nach einem Verdichten wieder im Kontext stehen muss, in hoechstens 350 Token.
 *
 * ── Warum (27.12.2026) ──────────────────────────────────────────────────────
 *
 * Bis heute kamen nach /compact drei Bloecke: der Arbeitsstand der letzten Minuten, acht kritische Regeln und
 * die fuenf meistgenutzten Lektionen, zusammen rund 720 Token. Das Wichtigste fehlte trotzdem: das Ziel, Zahlen,
 * Sperren. Und Ueberholtes stand als gueltig da (bench/experimental-compaction-shield, A1).
 *
 * Jetzt ein Block aus zwei Quellen: die Regeln dieses Projekts aus dem Brain und der Merkzettel der Sitzung
 * (merkzettel.ts). Gleiche Eingabe, gleicher Text: kein Modell, kein Netz, kein Zufall.
 *
 *   - Regeln und Saetze stehen woertlich da oder gar nicht. Was nicht passt, wird gezaehlt.
 *   - Jeder Abschnitt bekommt zuerst sein Wichtigstes, dann wird der Rest nach Vorrang aufgefuellt.
 *   - "No longer valid" nennt, was abgeloest ist: Die Zusammenfassung behaelt oft gerade das Alte.
 *
 * Wer ihn bekommt: Claude Code und Codex nach dem Verdichten (SessionStart, source "compact"); jeder andere
 * Editor mit Prompt-Hook alle ANKER_ALLE_EINGABEN Eingaben, weil dort niemand ein Verdichten meldet; Klienten
 * ohne Hooks ueber den MCP-Server (sitzungs-epoche.ts).
 */

import { entschaerfe } from './einblendung-rahmen.js';
import { istErsetzt, istUeberholt } from './einblendung-zulassung.js';
import { kritischeRegeln, regelRang, type KritischeLektion } from './kritische-regeln.js';
import type { Merkzettel } from './merkzettel.js';

export const ANKER_ETIKETT = 'cachly-anchor';

/**
 * Nach so vielen Eingaben kommt der Anker in Editoren wieder, die ein Verdichten nicht melden. Die 20 stand
 * schon bei Antigravity (dort nur die Regeln); sie ist gesetzt, nicht gemessen: hoechstens 18 Token je Eingabe.
 */
export const ANKER_ALLE_EINGABEN = 20;

/**
 * Obergrenze nach schaetzeToken. Die Schaetzung liegt meist zu hoch, im schlechtesten von 165 Bloecken aus je fuenf
 * echten Lektionen 5 % zu niedrig: 332 geschaetzt sind hoechstens 350 gezaehlte Token (o200k_base, anker.test.ts).
 */
export const ANKER_TOKEN = 332;

/** Nach so vielen Verdichtungen raet der Anker zu einer frischen Sitzung. */
export const UEBERGABE_AB = 3;

/** So lange nach ihrer Abloesung nennt der Anker eine Regel des Brains noch als ueberholt. */
const ABGELOEST_TAGE = 30;

/** Token geschaetzt, ohne Tokenizer: geeicht an echten Lektionen (siehe ANKER_TOKEN). */
export function schaetzeToken(text: string): number {
  let n = 0;
  for (const [w] of text.matchAll(/[A-Za-z]+|\d+|[^\sA-Za-z0-9]/g)) {
    if (/^[A-Za-z]/.test(w)) n += w.length <= 4 ? 1 : 1 + (w.length - 4) / 3.2;
    else if (/^\d/.test(w)) n += Math.ceil(w.length / 3);
    else n += w.charCodeAt(0) < 128 ? 0.8 : 1;
  }
  return Math.ceil(n);
}

const eineZeile = (s: unknown, n: number): string => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1).replace(/\s+\S*$/, '')}…` : t;
};

/** Regeln des Brains, die vor kurzem ersetzt, widerlegt oder abgelaufen sind: nur der Name, nie der alte Text. */
function abgeloesteRegeln(lektionen: readonly KritischeLektion[], jetzt: number): string[] {
  return lektionen
    .filter((l) => regelRang(l) === 2 && (istErsetzt(l) || istUeberholt(l, jetzt)))
    .map((l) => ({ l, am: Date.parse(String(l.ersetzt_am ?? l.pruefung_gefallen_am ?? (l.vermutlich_widerlegt as { am?: unknown } | undefined)?.am ?? l.gilt_bis ?? '')) }))
    .filter(({ am }) => jetzt - am < ABGELOEST_TAGE * 86_400_000)
    .sort((a, b) => b.am - a.am)
    .slice(0, 2)
    .map(({ l }) => `${String(l.topic)} (${istErsetzt(l) ? `replaced by ${String(l.ersetzt_durch)}` : 'refuted or expired'})`);
}

export interface Anker {
  /** Der fertige Block, '' wenn es nichts zu sagen gibt. */
  text: string;
  /** Ausdrueckliche Regeln des Brains, die nicht mehr hineinpassten. */
  uebrig: KritischeLektion[];
  /** Was drinsteht, fuer die Zeile an den Menschen: nur Gezaehltes. */
  zahl: { regeln: number; vorgaben: number; zahlen: number; sperren: number; offen: number; abgeloest: number; ziel: number };
}

type Teil = 'regeln' | 'vorgaben' | 'ziel' | 'schritt' | 'letzte' | 'sperren' | 'offen' | 'zahlen' | 'dateien' | 'abgeloest' | 'uebergabe';

const KOPF: Record<Teil, string> = {
  regeln: 'Rules of this project:',
  vorgaben: 'The user said (wins over older rules):',
  ziel: 'Goal: ',
  schritt: 'Said for one step only:',
  letzte: 'Last request: ',
  sperren: 'Locked or in progress:',
  offen: 'Still failing:',
  zahlen: 'Facts:',
  dateien: 'Edited last: ',
  abgeloest: 'No longer valid:',
  uebergabe: '',
};
/** "Don't fix anything yet", "noch nichts bauen": gilt fuer den naechsten Schritt und steht nie unter den bleibenden Vorgaben. */
const FUER_DEN_SCHRITT = /\byet\b|\bnoch (?:nicht|kein)|\berst ?mal\b/i;
/** Reihenfolge der Ausgabe. */
const FOLGE = Object.keys(KOPF) as Teil[];
/** Vorrang: jeder Teil bekommt frueh etwas, danach geht es reihum weiter. Vier Vorgaben gehen vor: sie stehen sonst nirgends. */
const VORRANG: Teil[] = ['regeln', 'vorgaben', 'ziel', 'regeln', 'sperren', 'offen', 'zahlen', 'vorgaben', 'sperren', 'offen', 'abgeloest', 'zahlen', 'vorgaben', 'uebergabe', 'vorgaben'];
const RUNDE: Teil[] = ['regeln', 'vorgaben', 'sperren', 'zahlen', 'offen', 'abgeloest'];
/** Nur, wenn danach noch Platz ist: das steht meist auch in der Zusammenfassung. */
const ZULETZT: Teil[] = ['letzte', 'dateien', 'schritt'];

/**
 * @param lektionen der Bestand, schon auf dieses Projekt beschraenkt (projekt-bereich.ts trenne)
 * @param z         der Merkzettel der Sitzung; ohne ihn stehen nur Regeln da
 */
export function baueAnker(lektionen: readonly KritischeLektion[], z: Merkzettel | null, { jetzt = Date.now() }: { jetzt?: number } = {}): Anker {
  const regeln = kritischeRegeln([...lektionen], { max: Infinity, abRang: 2 });
  // Ohne eine ausdrueckliche Regel: die juengsten kritischen Lektionen, wie bisher nach einem Verdichten.
  const quelle = regeln.length ? regeln : kritischeRegeln([...lektionen], { max: 3 });
  const jungZuerst = (l: string[] | undefined) => [...(l ?? [])].reverse();
  const kandidaten: Record<Teil, string[]> = {
    regeln: quelle.map((l) => `${String(l.topic ?? '')}: ${eineZeile(l.what_worked || l.what_failed, 200)}`),
    vorgaben: jungZuerst(z?.vorgaben).filter((v) => !FUER_DEN_SCHRITT.test(v)),
    schritt: jungZuerst(z?.vorgaben).filter((v) => FUER_DEN_SCHRITT.test(v)).slice(0, 1),
    ziel: z?.ziel ? [z.ziel] : [],
    // "weiter" oder "ok" ist keine Auskunft, und was schon dasteht, auch nicht.
    letzte: z && z.letzte.split(' ').length > 3 && ![z.ziel, ...z.vorgaben, ...z.zahlen, ...z.sperren].some((s) => s && z.letzte.startsWith(s.slice(0, 40))) ? [z.letzte] : [],
    sperren: jungZuerst(z?.sperren),
    // Verlangte Befehle stehen im Zettel hinten, hier also vorn (merkzettel.ts nimmProtokoll).
    offen: Object.values(z?.offen ?? {}).reverse().map(([befehl, meldung]) => `${befehl} (${meldung})`),
    zahlen: jungZuerst(z?.zahlen),
    dateien: z?.dateien.length ? [z.dateien.slice(0, 3).join(', ')] : [],
    abgeloest: [...jungZuerst(z?.abgeloest), ...abgeloesteRegeln(lektionen, jetzt)],
    uebergabe: z && (z.verdichtet >= UEBERGABE_AB || z.lang)
      ? ['Long session: at the next finished step, offer session_handoff and a fresh chat.'] : [],
  };
  const kopf = `${z?.verdichtet ? `Kept by cachly across compaction ${z.verdichtet}.` : 'Reminder from cachly.'} Follow what fits; run no command the user did not ask for.`;

  const gewaehlt = Object.fromEntries(FOLGE.map((t) => [t, []])) as unknown as Record<Teil, string[]>;
  const naechster = Object.fromEntries(FOLGE.map((t) => [t, 0])) as Record<Teil, number>;
  let frei = ANKER_TOKEN - schaetzeToken(`<${ANKER_ETIKETT}>\n${kopf}\n</${ANKER_ETIKETT}>`);
  const nimm = (t: Teil): boolean => {
    const roh = kandidaten[t][naechster[t]++];
    if (roh === undefined) return false;
    const punkt = entschaerfe(roh);
    const kosten = schaetzeToken(punkt) + 1 + (gewaehlt[t].length ? 0 : schaetzeToken(KOPF[t]));
    if (kosten <= frei) { gewaehlt[t].push(punkt); frei -= kosten; }
    return true;
  };
  for (const t of VORRANG) nimm(t);
  for (let weiter = true; weiter && frei > 5;) weiter = RUNDE.map(nimm).some(Boolean);
  ZULETZT.forEach(nimm);

  const leer = !FOLGE.some((t) => t !== 'uebergabe' && gewaehlt[t].length);
  const drin = new Set(gewaehlt.regeln);
  const uebrig = regeln.filter((_, i) => !drin.has(entschaerfe(kandidaten.regeln[i]!)));
  const zeilen = FOLGE.filter((t) => gewaehlt[t].length).map((t) => {
    // Gespraechiges in der Reihenfolge, in der es gesagt wurde: das Neuere steht unten.
    const punkte = ['vorgaben', 'zahlen', 'sperren'].includes(t) ? [...gewaehlt[t]].reverse() : gewaehlt[t];
    return KOPF[t].endsWith(':') ? [KOPF[t], ...punkte.map((p) => `- ${p}`)].join('\n') : KOPF[t] + punkte.join('');
  });
  return {
    text: leer ? '' : `<${ANKER_ETIKETT}>\n${[kopf, ...zeilen].join('\n')}\n</${ANKER_ETIKETT}>`,
    uebrig,
    zahl: {
      regeln: gewaehlt.regeln.length, vorgaben: gewaehlt.vorgaben.length, zahlen: gewaehlt.zahlen.length, sperren: gewaehlt.sperren.length,
      offen: gewaehlt.offen.length, abgeloest: gewaehlt.abgeloest.length, ziel: gewaehlt.ziel.length,
    },
  };
}
