// Strukturierte Zeitleiste fuer Reihenfolge- und Zeitfragen (BEAM event_ordering, LongMemEval
// temporal-reasoning). Ohne Abhaengigkeiten ausser keiner: dieselbe Datei nutzen der AML-Dienst
// (dienst.mjs) und die OmniMemEval-Bruecke (bench/omnimemeval/bruecke-cortex.mjs).
//
// ── Warum (21.12.2026) ─────────────────────────────────────────────────────────────────────────
//
// BEAM event_ordering liegt bei 30,5 %. Die Treffer kommen seit 14.11.2026 schon aeltester zuerst
// (AML_ZEITORDNUNG), aber jeder Eintrag ist ein Stueck bis 1.500 Zeichen: das Antwortmodell muss
// aus 20 langen Stuecken selbst herauslesen, WELCHER Satz das gesuchte Ereignis ist und in welcher
// Sitzung er steht. Die Zeitleiste nimmt ihm das ab: eine Zeile je Treffer, Sitzungsnummer,
// Datum, Abstand zur vorigen Sitzung in Tagen und der eine Satz, der die Frage am besten trifft.
// Sie ERSETZT keinen Treffer und erfindet nichts: jeder Satz steht woertlich in einem Treffer.
//
// Ehrlich: NICHT end-to-end gemessen. Der Hebel ist standardmaessig aus (AML_ZEITLEISTE=aus).

const MONATE = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// Reihenfolge-Fragen ("Can you list the order in which I ...", "Which came first ..."). Nur Phrasen:
// "order" allein ist auch die Bestellung ("What did I order?") und "in order to" ein Zweck.
const REIHENFOLGE_MUSTER = [
  /\b(in|by) (what|which) order\b/, /\bthe order (in which|of|that)\b/, /\border (in which|of (the )?events)\b/,
  /\b(chronological(ly)?|chronology|timeline)\b/, /\bsequence\b/, /\b(what|which) (came|happened|did i do|was) first\b/,
  /\bcame (first|before|after)\b/, /\b(earliest|first) (to|and) (latest|last)\b/, /\bin order\s*([?.!,]|$|from\b|of\b)/,
  /\breihenfolge\b/, /\bchronologisch\b/, /\b(was|welche[rs]?) (kam |war )?zuerst\b/,
];
/** Fragt der Text nach einer Reihenfolge von Ereignissen? */
export function fragtNachReihenfolge(text) {
  const low = String(text).toLowerCase();
  return REIHENFOLGE_MUSTER.some((m) => m.test(low));
}

// Zeitfragen (LongMemEval temporal-reasoning: "How many days passed between ...", "When did I ...",
// "What did I do two weeks ago?"). Bewusst eng: "before"/"after" allein sind zu haeufig.
const ZEIT_MUSTER = [
  /\bhow (many|much) (days|weeks|months|years|hours|time)\b/, /\bhow long (ago|before|after|since|did|had|was|has)\b/,
  /\bwhen (did|was|were|had|have)\b/, /\b(days?|weeks?|months?|years?) (ago|before|after|later|earlier|prior)\b/,
  /\bwhat (date|day|month|year|time)\b/, /\b(first|last|most recent) time\b/, /\b(before|after) (i|my|the|we)\b/,
  /\bwie (viele|lange) (tage|wochen|monate|jahre)\b/, /\bwann (habe|hatte|war|bin|ist)\b/, /\bvor (\w+ )?(tagen|wochen|monaten|jahren)\b/,
];
/** Fragt der Text nach Zeitpunkten oder Abstaenden? */
export function fragtNachZeit(text) {
  const low = String(text).toLowerCase();
  return ZEIT_MUSTER.some((m) => m.test(low));
}

// Kleine Stoppliste, nur damit "the", "did", "I" keinen Satz auswaehlen. Kein Sortiermerkmal.
const STOPP = new Set(('a an the and or but of to in on at for from by with about as is are was were be been being do does did '
  + 'have has had i me my we our you your it its this that these those what which who whom when where why how can could '
  + 'would should will shall may might must there here than then so if not no yes also just very more most some any all '
  + 'list order first last before after time times many much tell remind again ever').split(' '));

/** Inhaltswoerter fuer den Satzabgleich: klein, ohne Stoppwoerter, Plural-s grob weg. */
export function satzWoerter(text) {
  const aus = new Set();
  for (const w of String(text).toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (w.length < 3 || STOPP.has(w)) continue;
    aus.add(w.length > 4 && w.endsWith('s') ? w.slice(0, -1) : w);
  }
  return aus;
}

/** Marke am Anfang ("[session of 11 April 2023] ", "[2023-04-11 09:30 · #12] ") und "Original dialogue:" weg. */
export function ohneMarke(text) {
  return String(text).replace(/^\[[^\]]*\]\s*/, '').replace(/^Original dialogue:\s*/, '').replace(/\s*\[session of [^\]]+\]\s*$/, '');
}

/**
 * Der Satz eines Textes, der die Frage am besten trifft (meiste geteilte Inhaltswoerter, bei
 * Gleichstand der fruehere), auf hoechstens `zeichen` Zeichen gekuerzt. Ohne jeden Treffer der Anfang.
 */
export function besterSatz(text, frageWoerter, zeichen = 180) {
  const rein = ohneMarke(text).replace(/\s+/g, ' ').trim();
  const saetze = rein.split(/(?<=[.!?])\s+(?=[A-Z"'(\[])|\s+(?=(?:User|Assistant): )/u).filter((s) => s.trim());
  let best = saetze[0] ?? rein; let bestZahl = 0;
  for (const s of saetze) {
    let z = 0; for (const w of satzWoerter(s)) if (frageWoerter.has(w)) z++;
    if (z > bestZahl) { bestZahl = z; best = s; }
  }
  best = best.trim();
  return best.length > zeichen ? `${best.slice(0, zeichen - 1).trimEnd()}…` : best;
}

const zwei = (n) => String(n).padStart(2, '0');
function datum(ms) {
  const d = new Date(ms);
  return `${d.getUTCDate()} ${MONATE[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
const TAG_MS = 86_400_000;

/**
 * Die Zeitleiste als ein Text.
 *
 * `eintraege`: [{id, content, zeitMs}] — zeitMs 0/fehlend = unbekannt. Sortiert wird hier selbst
 * (zeitMs, dann die gegebene Reihenfolge), Eintraege ohne Zeit stehen am Ende ohne Sitzungsnummer.
 * Sitzungen sind Kalendertage (UTC) mit eigener Nummer S1, S2, ... in dieser Treffermenge; dazu der
 * Abstand in Tagen zur vorigen Sitzung. Gibt null zurueck bei weniger als zwei datierten Eintraegen
 * (dann gibt es keine Reihenfolge zu zeigen).
 */
export function baueZeitleiste(eintraege, frage, { max = 30, zeichen = 180 } = {}) {
  const fw = satzWoerter(frage);
  const liste = eintraege.map((e, i) => ({ ...e, i, z: Number(e.zeitMs) > 0 ? Number(e.zeitMs) : Infinity }))
    .sort((a, b) => a.z - b.z || a.i - b.i).slice(0, max);
  if (liste.filter((e) => e.z !== Infinity).length < 2) return null;
  const zeilen = []; let sitzung = 0; let letzterTag = null; let letzteZeit = null;
  for (const e of liste) {
    const satz = besterSatz(e.content, fw, zeichen);
    if (e.z === Infinity) { zeilen.push(`- (undated): ${satz}`); continue; }
    const tag = Math.floor(e.z / TAG_MS);
    if (tag !== letzterTag) {
      const abstand = letzteZeit === null ? '' : ` (+${tag - Math.floor(letzteZeit / TAG_MS)} days)`;
      sitzung++; letzterTag = tag; letzteZeit = e.z;
      zeilen.push(`S${sitzung} · ${datum(e.z)}${abstand}`);
    }
    const d = new Date(e.z);
    zeilen.push(`  - ${zwei(d.getUTCHours())}:${zwei(d.getUTCMinutes())} ${satz}`);
  }
  return `Timeline of the memories below, oldest first (S1, S2 ... number only these ${sitzung} sessions; `
    + `each line quotes the sentence of one memory that best matches the question):\n${zeilen.join('\n')}`;
}

/**
 * Sitzungsstreuung fuer Reihenfolge-Fragen (BEAM event_ordering, 21.12.2026).
 *
 * Eine Reihenfolge-Frage nennt mehrere Ereignisse, die Relevanz-Spitze haeuft aber oft mehrere Stuecke
 * DERSELBEN Sitzung (dasselbe Ereignis, mehrfach getroffen) und laesst spaetere oder fruehere Ereignisse
 * hinter Platz k fallen. Die Fehleranalyse zeigt: der einzige echte Gewinn der Listen-Betrachtung kam
 * genau hier. Diese Auswahl schaut deshalb auf die LISTE der Kandidaten statt auf jeden einzeln:
 *
 *  1. Runde: aus jeder Sitzung (Kalendertag UTC; ohne Zeit: der Eintrag selbst) zuerst ihr bester
 *     Kandidat, in Relevanzreihenfolge, solange Platz ist.
 *  2. Runde: die restlichen Plaetze nach Relevanz auffuellen.
 *
 * Betrachtet werden nur die ersten `tiefe` Kandidaten (Standard 2*k): ein schwacher Treffer weit hinten
 * kommt nicht nur deshalb hinein, weil seine Sitzung sonst fehlt. Die Ausgabe behaelt die
 * Relevanzreihenfolge der Ausgewaehlten; nach Zeit sortiert der Aufrufer selbst (Zeitordnung).
 *
 * `kandidaten`: [{id, zeitMs}] in Relevanzreihenfolge. Gibt die Indizes der Auswahl zurueck.
 */
export function streueNachSitzung(kandidaten, k, { tiefe = 2 * k } = {}) {
  if (!(Number.isInteger(k) && k >= 1)) throw new Error('k muss eine ganze Zahl >= 1 sein');
  const n = Math.min(kandidaten.length, Math.max(k, tiefe));
  const sitzung = (e, i) => (Number(e?.zeitMs) > 0 ? `t${Math.floor(Number(e.zeitMs) / TAG_MS)}` : `i${i}`);
  const gewaehlt = new Set(); const gesehen = new Set();
  for (let i = 0; i < n && gewaehlt.size < k; i++) {
    const s = sitzung(kandidaten[i], i);
    if (gesehen.has(s)) continue;
    gesehen.add(s); gewaehlt.add(i);
  }
  for (let i = 0; i < n && gewaehlt.size < k; i++) gewaehlt.add(i);
  return [...gewaehlt].sort((a, b) => a - b);
}

export const ZEITLEISTE_MODI = ['aus', 'auto', 'immer'];
/** Soll fuer diese Frage eine Zeitleiste vorne stehen? */
export function zeitleisteFuer(modus, frage) {
  if (modus === 'immer') return true;
  if (modus === 'auto') return fragtNachReihenfolge(frage) || fragtNachZeit(frage);
  return false;
}
