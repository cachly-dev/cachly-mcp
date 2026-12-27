/**
 * Der Merkzettel einer Sitzung: was gilt, was gesperrt ist, was noch offen ist.
 *
 * ── Warum (27.12.2026) ──────────────────────────────────────────────────────
 *
 * Nach einem Verdichten kennt das Modell nur noch eine Zusammenfassung. Bis heute sicherte PreCompact
 * die letzten vier Nachrichten und die letzten 60 Eintraege des Protokolls. Gemessen mit fuenf Verdichtungen
 * (bench/experimental-compaction-shield, A1): Das Ziel aus der ersten Nachricht, Zahlen, gesperrte Dateien
 * und ein roter Befehl ueberlebten nie; eine geaenderte Vorgabe stand danach NEBEN der alten.
 *
 * Jetzt fuehrt jede Eingabe den Zettel fort, in jedem Editor mit einem Prompt-Hook. Das Protokoll (nur
 * Claude Code) liefert dazu, was Werkzeuge getan haben: geaenderte Dateien, rote Befehle, `wip:`-Sperren.
 * Gelesen wird nur, was seit dem letzten Mal dazukam.
 *
 * ── Regeln ──────────────────────────────────────────────────────────────────
 *
 *   - Nur Saetze des Menschen, woertlich. Kein Modell, kein Netz, kein Raten: was keinem Muster
 *     entspricht, fehlt.
 *   - Aendert ein Satz einen frueheren (derselbe Gegenstand, neuer Wert), gilt nur der neue. Der alte
 *     wandert auf die Liste "gilt nicht mehr" (anker.ts nennt sie dem Modell).
 *   - Jeder Text ist geschwaerzt (geheimnis-filter.ts), bevor er auf die Platte geht: ~/.cachly/sitzungen,
 *     nur fuer den Nutzer lesbar, eine Datei je Sitzung, nach sieben Tagen weg. Eine andere Sitzung liest
 *     ihn nie.
 */

import { createHash } from 'node:crypto';
import { closeSync, fstatSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { befehlsKern, bloecke, eintraegeAus, ergebnisText, fehlerZeile, relativ, schreibPfad, vomMenschen } from './protokoll-lesen.js';
import { schwaerze } from './geheimnis-filter.js';
import { falte, istVorgabe } from './korrektur-waechter.js';
import { befehlLiestNur } from './lern-rueckfrage.js';
import { schreibeGanz } from './platten-ablage.js';
import { frageAusPrompt } from './prompt-herkunft.js';
import { STOPWORDS } from './search.js';

export interface Merkzettel {
  /** Zeitpunkt der letzten Aenderung (ms). */
  t: number;
  /** Nummer der letzten Eingabe des Menschen. */
  n: number;
  /** Bei welcher Eingabe die Regeln zuletzt im Kontext standen (Sitzungsstart = 0). */
  ankerBei: number;
  /** Wie oft diese Sitzung verdichtet wurde. */
  verdichtet: number;
  /** So viele Byte des Protokolls sind gelesen. */
  gelesen: number;
  ziel: string;
  letzte: string;
  vorgaben: string[];
  zahlen: string[];
  sperren: string[];
  /** Was frueher galt und ersetzt wurde. */
  abgeloest: string[];
  /** Befehle, die rot blieben: was noch rot sein kann (kennung, mit ` && ` verbunden) -> [Befehl, Fehlerzeile, true wenn der Mensch ihn verlangt hat]. */
  offen: Record<string, [string, string, boolean?]>;
  dateien: string[];
  /** Editor und Projekt, in dem der Hook laeuft (hookOrt). Der MCP-Server schweigt dann (sitzungs-epoche.ts). */
  wo?: string;
  /** Lange Sitzung ohne gezaehlte Verdichtungen (nur sitzungs-epoche.ts): der Anker raet zur Uebergabe. */
  lang?: boolean;
}

export const hookOrt = (editor: string | undefined, projektId: string | undefined): string => `${editor} ${projektId}`;

export const neuerZettel = (): Merkzettel => ({
  t: 0, n: 0, ankerBei: 0, verdichtet: 0, gelesen: 0, ziel: '', letzte: '',
  vorgaben: [], zahlen: [], sperren: [], abgeloest: [], offen: {}, dateien: [],
});

/** So viele Eintraege haelt jede Liste; die juengsten bleiben. */
export const LISTE_MAX = 12;
/** So lange liegt ein Zettel. */
export const ZETTEL_HALTBAR_MS = 7 * 86_400_000;
/** So viel Protokoll wird hoechstens auf einmal gelesen. PreCompact hat 1,5 s. */
export const PROTOKOLL_BYTES = 16 * 1024 * 1024;

const rein = (s: string): string => schwaerze(s).text;
const kurz = (s: string, n: number): string => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1).replace(/\s+\S*$/, '')}…` : t;
};

// ── Saetze einordnen ─────────────────────────────────────────────────────────

const PFAD = /(?:[\w.@~-]+\/)+[\w.@-]*\w|\b[\w-]+\.(?:[cm]?[jt]sx?|go|py|rb|php|java|kts?|rs|cs|swift|sql|ya?ml|json|toml|md|s?css|html?|vue|svelte|sh|tf|proto|lock|env|xml|ini)\b/g;
const SPERRE = /finger weg|(?:nicht|nichts|nix) (?:an(?:fassen|ruehren)|aendern|editieren|bearbeiten)|keine aenderung|gesperrt|eingefroren|\btabu\b|in ruhe\b|arbeitet (?:gerade|grad|schon|jemand)|hands off|off.limits|(?:don'?t|do not|never) (?:touch|edit|modify|change)|no changes|\b(?:locked|frozen)\b|\bleave\b.{1,90}\balone\b|being edited|is (?:working on|editing)/;
// "Aendere nichts an src/auth, ohne mich zu fragen" sperrt nichts: das ist eine Vorgabe, die bis zum Ende gilt.
const MIT_ERLAUBNIS = /\bohne\b.{0,40}(?:frag|freigabe|zustimm|absprache)|\bwithout\b.{0,40}(?:ask|approv|permission|consent)/;
const FREI = /wieder frei|freigegeben|entsperrt|fertig mit|nicht mehr (?:gesperrt|eingefroren|tabu)|(?:is|are) free|unlocked|no longer (?:locked|frozen|off)|done with/;
const ZAHL = /\b(?:ist|sind|liegt|steht|stehen|betraegt|gilt|lautet|darf|is|are|equals|set to|fixed at|at most|hoechstens)\b.*\d|[\w)] ?= ?\d/;
const KEINE_ZAHL = /\b(?:zeilen? \d|lines? \d|schritt|step|gedauert|dauert|took|takes|liefert|returns?|exit code|status \d|http \d)/;
const NEUES_ZIEL = /^(?:neue[srn]? (?:thema|ziel|aufgabe|auftrag)|naechste (?:aufgabe|sache)|jetzt (?:zu |machen wir)|themenwechsel|new (?:topic|task|goal)|next (?:task|topic)|now let'?s|the (?:task|goal)(?: is|:)|(?:mein |unser )?ziel(?: fuer heute)?(?: ist|:))/;
// Woerter, die eine Aenderung ansagen. Ohne sie stehen zwei aehnliche Verbote nebeneinander ("nie auf main", "nie auf release").
const AENDERUNG = /\b(?:korrektur|\w*aenderung|doch|lieber|ab (?:jetzt|sofort|heute|nun)|von nun an|nicht mehr|statt|stattdessen|jetzt|seit heute|correction|change of plan|from now on|no longer|instead|actually|now|after all)\b/;
// Woerter ohne Gegenstand: sie sagen nicht, WOVON der Satz handelt. Dazu die Funktionswoerter der Suche.
const OHNE_GEGENSTAND = new Set([...STOPWORDS, ...(
  'vom zum zur fuer ueber mich dich jetzt heute sofort nun immer niemals stets bitte keinen lieber wieder wichtig korrektur aenderung planaenderung neu neue merk info '
  + 'hoechstens mindestens maximal steht stehen liegt fest gilt regel over you they now today ever please don dont must instead change plan correction rule note important keep '
  + 'mind fyi set fixed least max min need detail'
).split(' ')]);

/** Wovon der Satz handelt: die Woerter ohne Zahlen, Fuellwoerter und Aenderungswoerter. */
function gegenstand(satz: string): Set<string> {
  return new Set(falte(satz).split(/[^a-z0-9/._-]+/).map((w) => w.replace(/^[._-]+|[._-]+$/g, '')).filter((w) => w.length > 2 && !/^\d/.test(w) && !OHNE_GEGENSTAND.has(w)));
}
const zahlenIn = (s: string): string => (s.match(/\d+(?:[.,]\d+)*/g) ?? []).join(' ');
const VERNEINT = /\b(?:nie|niemals|nicht|kein\w*|never|not|no|don'?t)\b/;

/** Anteil gemeinsamer Woerter. */
function gleich(x: ReadonlySet<string>, y: ReadonlySet<string>): number {
  const beide = [...x].filter((w) => y.has(w)).length;
  return beide / Math.max(1, x.size + y.size - beide);
}

/**
 * Handeln beide Saetze vom selben? Sagt der neue seine Aenderung an ("ab jetzt"), genuegt die Haelfte der Woerter, sonst
 * muessen es drei Viertel sein. Etwas faelschlich aufzuheben waere der teurere Fehler, darum strenger:
 *   - Geht es um eine Zahl (`wert`), ist sie der Wert, und die uebrigen Woerter sagen, wovon. Hat jeder Satz ein eigenes
 *     ("Zeitlimit im Export", "Zeitlimit im Import ist jetzt"), gelten beide.
 *   - Zwei Verbote gelten nebeneinander ("nie auf main", "ab jetzt nie auf release").
 */
export function gleicherGegenstand(a: string, b: string, angesagt = true, wert = false): boolean {
  const [x, y] = [gegenstand(a), gegenstand(b)];
  if (wert && [...x].some((w) => !y.has(w)) && [...y].some((w) => !x.has(w))) return false;
  const anteil = gleich(x, y);
  const verneint = [a, b].filter((s) => VERNEINT.test(falte(s))).length;
  if (!angesagt || verneint === 2) return anteil >= 0.75;
  // "Deploys always go through A", "from now on deploys always go through B": gleicher Rahmen, ein Wort getauscht.
  const alleWorte = (s: string) => new Set(falte(s).replace(new RegExp(AENDERUNG, 'g'), ' ').match(/[a-z0-9/._-]*[a-z0-9]/g) ?? []);
  return anteil >= 0.5 || (!verneint && gleich(alleWorte(a), alleWorte(b)) >= 0.6);
}

/** Legt einen Satz in seine Liste. Was er abloest, wandert auf `abgeloest`. */
function lege(z: Merkzettel, liste: 'vorgaben' | 'zahlen', satz: string): void {
  const angesagt = AENDERUNG.test(falte(satz));
  for (const l of ['vorgaben', 'zahlen'] as const) {
    z[l] = z[l].filter((alt) => {
      if (alt === satz) return false;
      const andereZahl = zahlenIn(alt) !== zahlenIn(satz) && zahlenIn(alt) !== '' && zahlenIn(satz) !== '';
      if (!(andereZahl || angesagt) || !gleicherGegenstand(alt, satz, angesagt, andereZahl)) return true;
      z.abgeloest = [...z.abgeloest, alt].slice(-LISTE_MAX);
      return false;
    });
  }
  z.abgeloest = z.abgeloest.filter((x) => x !== satz); // wieder in Kraft gesetzt
  z[liste] = [...z[liste], satz].slice(-LISTE_MAX);
}

function sperre(z: Merkzettel, satz: string, pfade: string[]): void {
  z.sperren = [...z.sperren.filter((s) => !pfade.some((p) => s.includes(p))), satz].slice(-LISTE_MAX);
}
const gibFrei = (z: Merkzettel, pfade: string[]): void => { z.sperren = z.sperren.filter((s) => !pfade.some((p) => s.includes(p))); };

// Zeilen, die ein Programm geschrieben hat: Uhrzeit mit Sekunden, Stufe, Aufrufliste, Rahmen, JSON, Code, mehrere key=wert.
const PROGRAMM = /^(?:\W?(?:\d{4}\W\d\d\W\d\d[T ])?\d\d:\d\d:\d\d|[A-Z][a-z]{2} +\d+ \d\d:|\W?(?:INFO|WARN|ERROR|DEBUG|TRACE|FATAL)\b|npm ERR|\s+(?:at|File) \S|\s*(?:[|+<{}$%✓✗×]|"[\w-]+":)|[^-*•].*[;{}]$)/;
const vomProgramm = (z: string): boolean => PROGRAMM.test(z) || (z.match(/\w=\S/g) ?? []).length > 1;

/**
 * Ohne eingefuegte Ausgaben. Viele kopieren ein Protokoll ohne Codezaun in die Eingabe, und seine Zahlen ("pool size is 29")
 * standen dann als Fakten im Anker, vor denen des Menschen (A2, Probedrehbuch). Kurze Luecken zwischen zwei Programmzeilen
 * gehoeren dazu; ein Satz davor, danach oder mit Abstand bleibt.
 */
function ohneAusgaben(text: string): string {
  const zeilen = text.split('\n');
  const ist = zeilen.map((z) => vomProgramm(z.trimEnd()));
  let letzte = -9;
  ist.forEach((x, i) => { if (x) { if (i - letzte < 5) ist.fill(true, letzte + 1, i); letzte = i; } });
  return zeilen.filter((_, i) => !ist[i]).join('\n');
}

/** Die Saetze einer Eingabe: ohne Codebloecke, Zitate und Ausgaben, Inline-Code bleibt lesbar. Von einem langen Text nur Anfang und Ende. */
function saetze(text: string): string[] {
  const t = ohneAusgaben(text.replace(/<pasted_content\b[\s\S]*?(?:<\/pasted_content[^>\n]{0,80}>|$)/g, '\n').replace(/```[\s\S]*?(?:```|$)/g, '\n').replace(/^[ \t]*>.*$/gm, '').replace(/`/g, ''));
  return (t.length > 6000 ? `${t.slice(0, 3000)}\n${t.slice(-2000)}` : t)
    .split(/\n+|(?<=[.!?])\s+/).map((s) => s.replace(/^\s*(?:[-*•]|\d{1,2}[.)])\s+/, '').replace(/\s+/g, ' ').trim()).filter((s) => s.length > 3);
}

/** Traegt eine Eingabe des Menschen ein. */
export function nimmEingabe(z: Merkzettel, roh: string): void {
  const text = frageAusPrompt(roh).trim();
  if (!text) return;
  z.n++;
  const uebrig: string[] = [];
  for (const lang of saetze(text)) {
    const satz = rein(kurz(lang, 220));
    const f = falte(satz);
    const pfade = satz.match(PFAD) ?? [];
    const frage = f.endsWith('?');
    if (pfade.length && !frage && FREI.test(f)) gibFrei(z, pfade);
    else if (pfade.length && !frage && SPERRE.test(f) && !MIT_ERLAUBNIS.test(f)) sperre(z, satz, pfade);
    else if (lang.length <= 320 && istVorgabe(satz)) lege(z, 'vorgaben', satz);
    else if (lang.length <= 180 && !frage && ZAHL.test(f) && !KEINE_ZAHL.test(f)) lege(z, 'zahlen', satz);
    else uebrig.push(satz);
  }
  // Der erste Satz sagt das Ziel; der zweite meist nur den ersten Schritt. Ein kurzer Anfang ("Hallo!") nimmt ihn dazu.
  const wunsch = kurz(uebrig.slice(0, (uebrig[0] ?? '').split(' ').length > 4 ? 1 : 2).join(' '), 200);
  if (wunsch.split(' ').length > 3 && (!z.ziel || NEUES_ZIEL.test(falte(text)))) z.ziel = wunsch;
  z.letzte = rein(kurz(text, 160));
}

// ── Das Protokoll von Claude Code ────────────────────────────────────────────

/** Was rot offen bleiben kann, ohne dass der Mensch danach gefragt hat. Ein Hilfsskript gehoert nicht dazu: es laeuft nie wieder. */
const VON_BELANG = /(?:^|[\s/:._-])(?:tests?|spec|check|lint|build|compile|verify|vet|tsc|eslint|jest|vitest|pytest|phpunit|rspec|playwright|cypress|mypy|ruff|clippy|gradlew?|mvn|make|ctest|tox|e2e|deploy|migrat\w*|release|publish|install|apply|push|commit)(?![\w/])/i;
// `npm test 2>&1 | tail` und `npm test; echo fertig` enden mit 0, auch wenn der Test rot ist. Dann entscheidet die Ausgabe.
const VERDECKT = /[|;\n]/;
const GRUENE_ZEILE = /^[ \t]*(?:[✓✔√]|ok\b|PASS\b).*$/gm;
/** Eine Zeile, die den Fehlschlag selbst nennt; `exit 1` sagt nur, dass es einen gab. */
const FEHLSCHLAG = /^[^\w\n]*(?:FAIL|not ok|npm ERR|Traceback)\b|^[ \t]*[✗✕✖×]|\bAssertionError\b|\berror TS\d|\b[1-9]\d* (?:failed|failing|errors?)\b/im;
const EXIT_ROT = /\bexit\W{0,3}(?:code)?\W{0,3}[1-9]/i;
/** Hinter `| grep` sagt der Exit-Code nur, ob grep etwas fand, und Schweigen beweist nichts: da zaehlt nur, was dasteht. */
const GEFILTERT = /\|\s*(?:[ef]?grep|rg)\b/;
const GRUEN = /\bpassed\b|\bexit\W{0,3}(?:code)?\W{0,3}0\b/i;
/** So beginnt ein Fehlschlag im Protokoll. Alles andere mit `is_error` wurde abgelehnt oder abgebrochen und lief nie. */
const GESCHEITERT = /^\s*Exit code [1-9]/;
/** Im Hintergrund gestartet: wie es ausging, steht hier nicht. */
const LAEUFT_NOCH = /^\s*Command (?:running in|was manually|did not complete)/;
/** Vorbereitet, zugewiesen, nachgesehen oder ein Skript aus der Hand: das ist kein Versuch, der offen bleibt. */
const BEIWERK = /^(?:command -[vV]|git add|mkdir|touch|rm|cp|mv|chmod|p?kill|tee|wait|for|done|fi|\[|\w+=\S*|(?:python3?|node|ruby|perl|bash|sh) -[ce]?)(?:\s|$)|\s--(?:version|help)$/;

/**
 * Was ein Befehl versucht, ohne Umleitung, Pipe, Skripttext und Beiwerk. `command -v npx; npx eslint src 2>&1 | tail` ist
 * derselbe Versuch wie `npx eslint src`: sonst nennt der Anker rot, was laengst gruen ist.
 */
function versuche(befehl: string): string[] {
  return befehl.slice(0, 8000).replace(/<<-?\s*(["']?)([A-Za-z_]\w*)\1[\s\S]*?(?:\n[ \t]*\2\b|$)/g, '')
    .replace(/"(?:[^"\\]|\\[\s\S])*"|'[^']*'|\d?>>?\s*&?\s*[^\s;&|)]+|[;&|\n]+/g, (m) => (/^["']/.test(m) ? m : />/.test(m) ? ' ' : '\0'))
    .split('\0').map((t) => t.replace(/^(?:[\s({]|\w+=[^\s(]*\s|(?:do|then|else|if|while|time|sudo|!|timeout \S+)\s)+|[\s)}]+$/g, ''))
    .filter((t) => befehlsKern(t) && !BEIWERK.test(t) && !befehlLiestNur(t));
}

/** Woran ein Versuch wiedererkannt wird: Kern und Pfade. `go test ./...` hat keinen Pfad, er meint alles. */
function kennung(versuch: string): string {
  // Ein Text in Anfuehrungszeichen ("fix: a; b") sagt nicht, was versucht wurde; ein einzelnes Wort schon.
  const v = versuch.replace(/"([^"]*)"|'([^']*)'/g, (_, a?: string, b?: string) => (/^[^\s;&|]+$/.test(a ?? b ?? '') ? a ?? b ?? '' : ''));
  const pfade = (v.match(/(?<=\s)[^\s-]\S*[/.]\S*/g) ?? []).map((p) => p.replace(/^(?:\.\/)+|\/?(?:\.{3}|\*+)$/g, '')).filter((p) => /\w/.test(p));
  return `${befehlsKern(v)}\t${pfade.join(' ')}`.trim();
}

/** Ist `rot` erledigt, wenn `gruen` gelang? Derselbe Kern, und der Test einer anderen Datei beweist nichts. */
function erledigt(rot: string, gruen: string): boolean {
  const [[k1, p1], [k2, p2]] = [rot, gruen].map((s) => s.split('\t')) as [string[], string[]];
  return k1 === k2 && (!p1 || !p2 || p1.split(' ').some((x) => p2.split(' ').some((y) => x.includes(y) || y.includes(x))));
}

/** Die neuen ganzen Zeilen seit `ab`, hoechstens PROTOKOLL_BYTES vom Ende her. Wirft, wenn die Datei nicht lesbar ist. */
function neueZeilen(pfad: string, ab: number): { zeilen: string[]; bis: number } {
  const fd = openSync(pfad, 'r');
  try {
    const groesse = fstatSync(fd).size;
    const von = Math.max(ab > groesse ? 0 : ab, groesse - PROTOKOLL_BYTES);
    const puffer = Buffer.alloc(groesse - von);
    readSync(fd, puffer, 0, puffer.length, von);
    // Die letzte Zeile kann noch halb geschrieben sein: dann zaehlt sie beim naechsten Mal.
    let ende = puffer.length;
    try { JSON.parse(puffer.toString('utf8', puffer.lastIndexOf(10) + 1) || '0'); } catch { ende = puffer.lastIndexOf(10) + 1; }
    return { zeilen: puffer.toString('utf8', 0, ende).split('\n'), bis: von + ende };
  } finally {
    closeSync(fd);
  }
}

/**
 * Traegt nach, was das Protokoll seit dem letzten Mal zeigt: Dateien, rote Befehle, `wip:`-Sperren.
 * Die Eingaben des Menschen zaehlen hier nur, wenn der Prompt-Hook noch keine gesehen hat. Wirft nie.
 */
export function nimmProtokoll(z: Merkzettel, pfad: string | undefined, ordner?: string): void {
  if (!pfad) return;
  try {
    const { zeilen, bis } = neueZeilen(pfad, z.gelesen);
    z.gelesen = bis;
    const auchEingaben = z.n === 0;
    const befehle = new Map<string, string>();
    let eingabe = z.letzte;
    for (const e of eintraegeAus(zeilen)) {
      const gesagt = vomMenschen(e);
      if (auchEingaben) nimmEingabe(z, gesagt);
      eingabe = gesagt || eingabe;
      for (const b of bloecke(e)) {
        const geschrieben = schreibPfad(b);
        if (geschrieben) { const r = rein(relativ(geschrieben, ordner)); z.dateien = [r, ...z.dateien.filter((d) => d !== r)].slice(0, 6); }
        const ein = (b.input ?? {}) as { command?: unknown; key?: unknown; content?: unknown };
        if (b.type === 'tool_use' && b.name === 'Bash' && b.id && typeof ein.command === 'string') befehle.set(b.id, ein.command);
        if (b.type === 'tool_use' && /(?:remember|forget)_context$/.test(b.name ?? '') && /^wip:/i.test(String(ein.key ?? ''))) {
          const datei = String(ein.key).slice(4);
          const inhalt = rein(kurz(String(ein.content ?? ''), 160));
          if (b.name!.endsWith('forget_context') || /^done\b/i.test(inhalt)) gibFrei(z, [datei]);
          else sperre(z, inhalt.includes(datei) ? inhalt : `wip ${datei}: ${inhalt}`, [datei]);
        }
        const befehl = b.type === 'tool_result' ? befehle.get(b.tool_use_id ?? '') : undefined;
        const teile = befehl ? versuche(befehl) : [];
        const aus = ergebnisText(b).replace(GRUENE_ZEILE, '');
        if (!befehl || !teile.length || (b.is_error ? !GESCHEITERT.test(aus) : LAEUFT_NOCH.test(aus))) continue;
        const je = new Map<string, string>(); // Kennung -> Versuch: zweimal derselbe in einer Kette steht nur einmal da
        for (const t of teile) { const k = rein(kennung(t)); if (!je.has(k)) je.set(k, t); }
        const namen = [...je.keys()];
        const ohneCode = aus.replace(GESCHEITERT, '');
        const gefiltert = GEFILTERT.test(befehl);
        const rot = (b.is_error && !gefiltert) || (VERDECKT.test(befehl) && (FEHLSCHLAG.test(ohneCode) || EXIT_ROT.test(ohneCode)));
        if (gefiltert && !rot && !GRUEN.test(aus)) continue;
        if (!rot) {
          // Gelungen: das nimmt jedem roten Eintrag seine Teile. Bleibt nichts von Belang, ist er erledigt.
          z.offen = Object.fromEntries(Object.entries(z.offen).flatMap(([k, v]) => {
            const rest = k.split(' && ').filter((r) => !namen.some((g) => erledigt(r, g)));
            return rest.some((r) => v[2] || VON_BELANG.test(r)) ? [[rest.join(' && '), v]] : [];
          }));
          continue;
        }
        const kern = namen.join(' && ');
        const schon = z.offen[kern];
        // Steht der Befehl so in der Eingabe? Was das Modell selbst ausprobiert, verdraengt sonst, was der Mensch wissen will.
        const zitate = [...eingabe.matchAll(/`([^`\n]+ [^`\n]+)`/g)].map((m) => m[1]!);
        const gefragt = teile.some((t) => t.length > 3 && (eingabe.includes(t) || zitate.some((q) => t.startsWith(q))));
        if (!gefragt && !schon?.[2] && !teile.some((t) => VON_BELANG.test(t))) continue;
        const ort = (/^cd [^;&|\n]+/.exec(befehl) ?? []).map((o) => o.trim());
        const zeile = aus.split('\n').find((l) => FEHLSCHLAG.test(l));
        delete z.offen[kern];
        z.offen[kern] = [
          // Wiederholt das Modell Verlangtes mit anderen Schaltern, bleibt der Wortlaut des Menschen stehen.
          schon?.[2] && !gefragt ? schon[0] : rein(kurz([...ort, ...je.values()].join(' && '), 120)),
          rein(fehlerZeile(zeile ? `${b.is_error ? aus.split('\n')[0] : ''}\n${zeile}` : aus)),
          gefragt || Boolean(schon?.[2]),
        ];
      }
    }
    // Verlangtes ans Ende: dort schneidet die Obergrenze zuletzt.
    z.offen = Object.fromEntries(Object.entries(z.offen).sort((a, b) => Number(a[1][2] ?? 0) - Number(b[1][2] ?? 0)).slice(-LISTE_MAX));
  } catch { /* ohne Protokoll gilt, was die Eingaben hergaben */ }
}

// ── Ablage ───────────────────────────────────────────────────────────────────

export const sitzungsOrdner = (heim: string): string => join(heim, '.cachly', 'sitzungen');
const pfadZu = (heim: string, projekt: string, sitzung: string): string => join(sitzungsOrdner(heim),
  `${createHash('sha256').update(`${projekt.replace(/\\/g, '/').toLowerCase()}|${sitzung}`).digest('hex').slice(0, 24)}.json`);

/** Der Zettel dieser Sitzung, oder ein leerer. Wirft nie. */
export function leseZettel(heim: string, projekt: string, sitzung: string): Merkzettel {
  try {
    const z = JSON.parse(readFileSync(pfadZu(heim, projekt, sitzung), 'utf8')) as Merkzettel;
    if (Date.now() - z.t < ZETTEL_HALTBAR_MS) return { ...neuerZettel(), ...z };
  } catch { /* neue Sitzung oder kaputte Datei */ }
  return neuerZettel();
}

/** Schreibt den Zettel. Ohne Sitzungskennung nie: er koennte sonst in einer fremden Sitzung landen. Wirft nie. */
export function schreibeZettel(heim: string, projekt: string, sitzung: string, z: Merkzettel): void {
  if (!sitzung) return;
  try { schreibeGanz(pfadZu(heim, projekt, sitzung), JSON.stringify({ ...z, t: Date.now() })); } catch { /* dann fehlt der Zettel, nicht die Antwort */ }
}

/** Wirft abgelaufene Zettel weg. Nur beim Sitzungsstart. */
export function raeumeZettel(heim: string, jetzt = Date.now()): void {
  try {
    for (const n of readdirSync(sitzungsOrdner(heim))) {
      const p = join(sitzungsOrdner(heim), n);
      try { if (jetzt - statSync(p).mtimeMs > ZETTEL_HALTBAR_MS) rmSync(p, { force: true }); } catch { /* weg oder gesperrt */ }
    }
  } catch { /* noch kein Ordner */ }
}
