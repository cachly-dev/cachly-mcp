// Laufender Arbeitsstand vor dem Verdichten (PreCompact) sichern und danach
// zurueckgeben (SessionStart mit source "compact").
//
// Warum (16.12.2026): Nach /compact (oder dem automatischen Verdichten) kennt
// das Modell nur noch eine Zusammenfassung. Welche Dateien gerade offen in
// Arbeit waren, welcher Test noch rot war und was der Mensch ausdruecklich
// verlangt hat ("nie force-push", "keine langen Striche"), fehlt danach oft.
// Bis heute blendete SessionStart nach dem Verdichten nur Regeln und Lektionen
// ein (kritische-regeln.ts), nie den Stand der laufenden Arbeit.
//
// Was hier passiert:
//   1. PreCompact liest das ENDE des Protokolls (`transcript_path`, hoechstens
//      4 MB ueber einen Dateizeiger, nie die ganze Datei) und zieht heraus:
//      zuletzt geaenderte Dateien, Bash-Fehler ohne spaeteren Erfolg, die
//      letzte Anfrage des Menschen und seine ausdruecklichen Vorgaben.
//      Dazu (17.12.2026): seine Korrekturen und Dauerregeln ("mach nie wieder X",
//      "nutze immer Y", "you did it again") aus ALLEN gelesenen Nachrichten, nicht
//      nur den letzten vier. Sie stehen ganz vorn in der Sicherung (korrektur-waechter.ts).
//   2. Jeder Text geht durch geheimnis-filter.ts, BEVOR er auf die Platte oder
//      ins Netz geht.
//   3. Die Sicherung liegt zuerst lokal (~/.cachly/vor-compact/, ohne Netz und
//      ohne Schluessel). Mit Schluessel geht sie zusaetzlich an
//      POST /api/v1/instances/:id/context (dieselbe Ablage wie remember_context),
//      hoechstens 1 s lang.
//   4. SessionStart mit source "compact" liest die Sicherung einmal und stellt
//      sie vor das Briefing. Danach wird die Datei geloescht.
//   5. Zwei Dinge ueberleben auch das dritte und fuenfte Verdichten (27.12.2026):
//      die Korrekturen des Menschen aus DIESER Sitzung (regelnDerSitzung: eigene
//      Datei, sonst zaehlten nur die letzten 4 MB des Protokolls) und die aktiven
//      Regeln des Brains. Sie stehen im Hinweis fuer die Zusammenfassung, aus dem
//      Bestand auf der Platte, ohne Netz.
//
// Belegt am 16.12.2026: Nach dem Verdichten bleibt die session_id gleich (ein
// echtes Protokoll mit compact_boundary: 6631 Eintraege, eine einzige ID).
// Darum gilt die Sicherung je Sitzung; eine fremde Sitzung im selben Projekt
// bekommt sie nur, wenn sie hoechstens 30 Minuten alt ist.

import { closeSync, fstatSync, openSync, readFileSync, readSync, rmSync } from 'node:fs';
import { schreibeGanz } from './platten-ablage.js';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { bestandPfad, leseBestand } from './bestand-datei.js';
import { schwaerze } from './geheimnis-filter.js';
import { aktiverRegelBlock } from './kritische-regeln.js';
import { frageAusPrompt } from './prompt-herkunft.js';
import { erkenneKorrekturen } from './korrektur-waechter.js';

/**
 * So viel vom Ende des Protokolls wird gelesen. Ein Protokoll kurz vor dem Verdichten hat oft viele MB.
 * 4 MB (vorher 512 KB): Werkzeugergebnisse fuellen das Protokoll, und eine Regel, die der Mensch vor
 * 100 Werkzeugschritten gesagt hat, lag sonst ausserhalb. Das Lesen und Zerlegen kostet gemessen
 * wenige Millisekunden; die Gesamtfrist von PreCompact liegt bei 1,5 s.
 */
export const SCHWANZ_BYTES = 4 * 1024 * 1024;
/** Die letzten Eintraege, aus denen Dateien und Fehler kommen: rund 30 Werkzeugschritte (Aufruf und Ergebnis je ein Eintrag). */
export const SCHWANZ_EINTRAEGE = 60;
/** So viele Nachrichten des Menschen (vom Ende her) werden nach Vorgaben durchsucht. */
export const MENSCH_NACHRICHTEN = 4;
/** Hoechstwerte je Liste. */
export const MAX_DATEIEN = 8;
export const MAX_FEHLER = 3;
export const MAX_VORGABEN = 6;
/** So viele erkannte Korrekturen und Dauerregeln des Menschen kommen in die Sicherung (die neuesten). */
export const MAX_REGELN = 6;
/** So viele davon sammelt eine Sitzung ueber alle ihre Verdichtungen (die neuesten bleiben). */
export const MAX_REGELN_SITZUNG = 12;
/** So lange gilt die Sammlung einer Sitzung, und so viele Sitzungen je Projekt behalten eine. */
export const SAMMLUNG_HALTBAR_MS = 7 * 24 * 60 * 60 * 1000;
const SAMMLUNG_SITZUNGEN = 5;
/** Grenze des gesamten Textes. Der Server schneidet bei 4096 Zeichen ab. */
export const KONTEXT_ZEICHEN = 3000;
/** So lange darf der Aufruf an /context dauern. Die Gesamtfrist von PreCompact liegt bei 1,5 s. */
export const VOR_COMPACT_ABRUF_MS = 1000;
/** Eine Sicherung gilt hoechstens so lange. */
export const SICHERUNG_HALTBAR_MS = 6 * 60 * 60 * 1000;
/** Eine andere Sitzung im selben Projekt bekommt die Sicherung nur, solange sie so jung ist. */
export const FREMDE_SITZUNG_MS = 30 * 60 * 1000;

// ── Protokoll lesen ──────────────────────────────────────────────────────────

export interface Block {
  type?: string;
  text?: string;
  name?: string;
  id?: string;
  tool_use_id?: string;
  content?: unknown;
  is_error?: boolean;
  input?: unknown;
}

export interface Eintrag {
  type?: string;
  isSidechain?: boolean;
  isMeta?: boolean;
  isCompactSummary?: boolean;
  origin?: { kind?: string };
  message?: { role?: string; content?: unknown };
}

/**
 * Die letzten Zeilen einer Datei, ohne die ganze Datei zu lesen. Die erste
 * Zeile ist abgeschnitten, sobald nicht von vorn gelesen wurde, und faellt weg.
 * Wirft, wenn die Datei nicht lesbar ist.
 */
export function leseSchwanz(pfad: string, bytes = SCHWANZ_BYTES): string[] {
  const fd = openSync(pfad, 'r');
  try {
    const groesse = fstatSync(fd).size;
    const laenge = Math.min(bytes, groesse);
    const puffer = Buffer.alloc(laenge);
    readSync(fd, puffer, 0, laenge, groesse - laenge);
    const zeilen = puffer.toString('utf-8').split('\n');
    if (laenge < groesse) zeilen.shift();
    return zeilen;
  } finally {
    closeSync(fd);
  }
}

/** Nur Eintraege des Hauptgespraechs (user, assistant). Kaputte Zeilen fallen still weg. */
export function eintraegeAus(zeilen: string[]): Eintrag[] {
  const raus: Eintrag[] = [];
  for (const z of zeilen) {
    if (!z.trim()) continue;
    try {
      const e = JSON.parse(z) as Eintrag;
      if (e && !e.isSidechain && (e.type === 'user' || e.type === 'assistant')) raus.push(e);
    } catch {
      // kaputte oder abgeschnittene Zeile
    }
  }
  return raus;
}

export function bloecke(e: Eintrag): Block[] {
  const c = e.message?.content;
  if (typeof c === 'string') return [{ type: 'text', text: c }];
  return Array.isArray(c) ? (c as Block[]) : [];
}

function ergebnisText(b: Block): string {
  if (typeof b.content === 'string') return b.content;
  if (Array.isArray(b.content)) {
    return (b.content as Block[]).map((x) => (typeof x?.text === 'string' ? x.text : '')).join('\n');
  }
  return '';
}

/** Kam die Nachricht vom Menschen? Dieselbe Regel wie schreibbeleg.ts (vomMenschen), plus Zusammenfassungen. */
function vomMenschen(e: Eintrag): string {
  if (e.type !== 'user' || e.isMeta || e.isCompactSummary || (e.origin?.kind && e.origin.kind !== 'human')) return '';
  const text = bloecke(e).filter((b) => b.type === 'text').map((b) => b.text ?? '').join('\n');
  if (!text || /^\s*<(task-notification|local-command|command-name|system-reminder)/.test(text)) return '';
  return frageAusPrompt(text);
}

const SCHREIB_WERKZEUGE = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

/** Pfad relativ zum Projekt, wenn er darin liegt; immer mit `/`. */
export function relativ(pfad: string, cwd: string | undefined): string {
  const f = pfad.trim().replace(/\\/g, '/');
  const basis = (cwd ?? '').replace(/\\/g, '/').replace(/\/+$/, '');
  return basis && f.toLowerCase().startsWith(basis.toLowerCase() + '/') ? f.slice(basis.length + 1) : f;
}

/** Der Dateipfad eines Schreibaufrufs, oder null. */
export function schreibPfad(b: Block): string | null {
  if (b.type !== 'tool_use' || !SCHREIB_WERKZEUGE.has(b.name ?? '')) return null;
  const input = (b.input ?? {}) as { file_path?: unknown; notebook_path?: unknown };
  const p = typeof input.file_path === 'string' ? input.file_path : input.notebook_path;
  return typeof p === 'string' && p.trim() ? p : null;
}

// ── Bash-Befehle vergleichen ─────────────────────────────────────────────────

const ORTSWECHSEL = /^(cd|pushd|popd|set-location|export|set)$/i;
const MIT_DRITTEM_WORT = new Set(['run', 'exec', 'x', 'run-script']);

/**
 * Der Kern eines Bash-Befehls, damit ein Fehlschlag und der spaetere Erfolg
 * desselben Befehls zusammenfinden: Ortswechsel, Umleitungen, Schalter, Pfade
 * und alles hinter einer Pipe fallen weg. `cd sdk/mcp && npx tsc --noEmit 2>&1 | tail`
 * wird zu `npx tsc`, `npm run build` bleibt `npm run build`.
 */
export function befehlsKern(befehl: string): string {
  const teile = String(befehl ?? '')
    .replace(/\d?>>?&?\s*\S+/g, ' ')
    .split(/&&|\|\||;|\n/)
    .map((t) => t.split('|')[0].trim())
    .filter(Boolean);
  const kerne: string[] = [];
  for (const teil of teile) {
    const woerter = teil.replace(/^(?:\w+=\S*\s+)+/, '').split(/\s+/).filter(Boolean);
    if (!woerter.length || ORTSWECHSEL.test(woerter[0])) continue;
    const kopf = woerter[0].replace(/^.*[\\/]/, '').toLowerCase();
    const rest = woerter.slice(1).filter((w) => !w.startsWith('-') && !/[\\/.]/.test(w)).map((w) => w.toLowerCase());
    const kern = [kopf, ...rest.slice(0, MIT_DRITTEM_WORT.has(rest[0] ?? '') ? 2 : 1)].join(' ');
    kerne.push(kern);
  }
  return kerne.join(' && ');
}

const FEHLER_ZEILE = /error|fehler|fail|exception|cannot|can't|not found|denied|refused|panic|traceback|TS\d{4}|✗|×/i;

/** Die aussagekraeftigste Zeile einer Fehlerausgabe, mit dem Exit-Code davor. Hoechstens 220 Zeichen. */
export function fehlerZeile(text: string): string {
  const zeilen = String(text ?? '').split(/\r?\n/).map((z) => z.trim()).filter(Boolean);
  const code = /^Exit code (\d+)/.exec(zeilen[0] ?? '');
  const rest = code ? zeilen.slice(1) : zeilen;
  const kern = rest.find((z) => FEHLER_ZEILE.test(z)) ?? rest[rest.length - 1] ?? '';
  return `${code ? `exit ${code[1]}: ` : ''}${kern}`.slice(0, 220);
}

// ── Sicherung bauen ──────────────────────────────────────────────────────────

export interface Arbeitsstand {
  /** Die letzte Anfrage des Menschen (gekuerzt). */
  auftrag: string;
  /** Zuletzt geaenderte Dateien, die juengste zuerst. */
  dateien: string[];
  /** Bash-Fehler, nach denen derselbe Befehl nicht wieder gruen lief. */
  fehler: Array<{ befehl: string; meldung: string }>;
  /** Ausdrueckliche Vorgaben des Menschen und die Anweisung an /compact. */
  vorgaben: string[];
  /** Korrekturen und Dauerregeln des Menschen (korrektur-waechter.ts), alte zuerst. */
  regeln: string[];
}

export interface Sicherung extends Arbeitsstand {
  v: 1;
  ts: number;
  sitzung: string;
  ausloeser: string;
}

// Woerter, an denen eine Vorgabe oder Entscheidung haengt. Nur die Saetze des
// Menschen werden durchsucht, nie die Antworten des Modells.
const VORGABE_RE =
  /\b(must|never|always|don'?t|do not|only|avoid|instead|keep|zero|no more|required?|rule|nie|niemals|immer|nicht|keine?n?|nur|muss|darf|statt|ohne|bitte|regel|pflicht)\b/i;

function kuerze(s: string, n: number): string {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 3)}...` : t;
}

/** Schwaerzt Geheimnisse in einem Text (geheimnis-filter.ts). */
function rein(s: string): string {
  return schwaerze(s).text;
}

/**
 * Der Arbeitsstand aus den Protokollzeilen. Rein (keine Platte, kein Netz);
 * jeder Text ist schon geschwaerzt.
 */
export function arbeitsstandAus(zeilen: string[], opts: { cwd?: string; anweisungen?: string | null } = {}): Arbeitsstand {
  const alle = eintraegeAus(zeilen);
  const schwanz = alle.slice(-SCHWANZ_EINTRAEGE);

  const befehle = new Map<string, string>();
  const dateien: string[] = [];
  const offen = new Map<string, { befehl: string; meldung: string }>();
  for (const e of schwanz) {
    for (const b of bloecke(e)) {
      const pfad = schreibPfad(b);
      if (pfad) {
        const r = relativ(pfad, opts.cwd);
        const alt = dateien.indexOf(r);
        if (alt >= 0) dateien.splice(alt, 1);
        dateien.push(r);
      }
      if (b.type === 'tool_use' && b.name === 'Bash' && b.id) {
        const cmd = (b.input as { command?: unknown } | undefined)?.command;
        if (typeof cmd === 'string') befehle.set(b.id, cmd);
      }
      if (b.type === 'tool_result' && b.tool_use_id && befehle.has(b.tool_use_id)) {
        const befehl = befehle.get(b.tool_use_id)!;
        const kern = befehlsKern(befehl);
        if (!kern) continue;
        offen.delete(kern);
        if (b.is_error) offen.set(kern, { befehl, meldung: fehlerZeile(ergebnisText(b)) });
      }
    }
  }

  const menschen: string[] = [];
  for (let i = alle.length - 1; i >= 0 && menschen.length < MENSCH_NACHRICHTEN; i--) {
    const t = vomMenschen(alle[i]);
    if (t) menschen.push(t);
  }

  // Korrekturen und Dauerregeln aus ALLEN gelesenen Nachrichten des Menschen, die neuesten zuerst gesammelt.
  const regeln: string[] = [];
  for (let i = alle.length - 1; i >= 0 && regeln.length < MAX_REGELN; i--) {
    const t = vomMenschen(alle[i]);
    if (!t) continue;
    const treffer = erkenneKorrekturen(t, MAX_REGELN).map((k) => k.satz).reverse();
    for (const satz of treffer) {
      if (!regeln.includes(satz)) regeln.push(satz);
      if (regeln.length >= MAX_REGELN) break;
    }
  }
  regeln.reverse(); // alt -> neu: eine spaetere Korrektur steht unter der frueheren

  const vorgaben: string[] = [];
  const anweisung = typeof opts.anweisungen === 'string' ? opts.anweisungen.trim() : '';
  if (anweisung) vorgaben.push(`/compact: ${kuerze(anweisung, 300)}`);
  for (const text of menschen) {
    for (const satz of text.split(/\n+|(?<=[.!?])\s+/)) {
      const s = kuerze(satz, 220);
      if (s.length < 8 || !VORGABE_RE.test(s) || vorgaben.includes(s)) continue;
      vorgaben.push(s);
      if (vorgaben.length >= MAX_VORGABEN) break;
    }
    if (vorgaben.length >= MAX_VORGABEN) break;
  }

  return {
    auftrag: rein(kuerze(menschen[0] ?? '', 300)),
    dateien: dateien.reverse().slice(0, MAX_DATEIEN).map(rein),
    fehler: [...offen.values()].reverse().slice(0, MAX_FEHLER).map((f) => ({ befehl: rein(kuerze(f.befehl, 200)), meldung: rein(f.meldung) })),
    vorgaben: vorgaben.map(rein),
    regeln: regeln.map(rein),
  };
}

export function istLeer(s: Arbeitsstand): boolean {
  return !s.auftrag && !s.dateien.length && !s.fehler.length && !s.vorgaben.length && !s.regeln.length;
}

/** Der Arbeitsstand als Text fuer das Modell (Englisch wie die anderen Hook-Hinweise). Hoechstens KONTEXT_ZEICHEN. */
export function arbeitsstandText(s: Arbeitsstand): string {
  const z: string[] = [];
  // Ganz vorn: das Wichtigste darf beim Kuerzen auf KONTEXT_ZEICHEN nie als Erstes fallen.
  if (s.regeln.length) {
    z.push('User corrections and standing rules from this session (verbatim). Make sure each one is stored: learn_from_attempts(topic="rule:<keyword>", severity="critical", tags=["rule"]):');
    for (const r of s.regeln) z.push(`- ${r}`);
  }
  if (s.auftrag) z.push(`Last user request: ${s.auftrag}`);
  if (s.dateien.length) z.push(`Files edited most recently: ${s.dateien.join(', ')}`);
  if (s.fehler.length) {
    z.push('Unresolved command errors (no later success of the same command):');
    for (const f of s.fehler) z.push(`- \`${f.befehl}\` ${f.meldung}`);
  }
  // Was schon unter den Regeln steht, kommt nicht noch einmal als Vorgabe.
  const vorgaben = s.vorgaben.filter((v) => !s.regeln.includes(v));
  if (vorgaben.length) {
    z.push('User constraints and decisions (verbatim):');
    for (const v of vorgaben) z.push(`- ${v}`);
  }
  const text = z.join('\n');
  return text.length > KONTEXT_ZEICHEN ? `${text.slice(0, KONTEXT_ZEICHEN - 3)}...` : text;
}

/** Was SessionStart nach dem Verdichten voranstellt. */
export function wiederherstellungsText(s: Sicherung): string {
  return `[cachly] In-flight work saved right before compaction (${s.ausloeser}). `
    + `Continue from here; verify against the files before acting:\n${arbeitsstandText(s)}`;
}

/**
 * Die Ausgabe von PreCompact. Claude Code nimmt sie als Hinweis fuer die
 * Zusammenfassung (laut Hook-Doku, bis 10.000 Zeichen); wird sie nicht genutzt,
 * schadet sie nicht.
 */
export function zusammenfassungsHinweis(s: Arbeitsstand, regeln = ''): string {
  const teile = [arbeitsstandText(s), regeln].filter(Boolean);
  return teile.length ? `Keep these facts in the summary (cachly):\n${teile.join('\n\n')}` : '';
}

// ── Ablage ───────────────────────────────────────────────────────────────────

function sicherungsPfad(heim: string, projekt: string, art = ''): string {
  const kennung = createHash('sha256').update(projekt.replace(/\\/g, '/').toLowerCase()).digest('hex').slice(0, 16);
  return join(heim, '.cachly', 'vor-compact', `${kennung}${art}.json`);
}

/**
 * Die Korrekturen des Menschen aus allen Verdichtungen dieser Sitzung, alte zuerst. Legt `neue`
 * dazu und schreibt die Sammlung zurueck. Eine andere Sitzung sieht sie nie. Wirft nie.
 *
 * Warum: PreCompact liest nur das Ende des Protokolls. Was der Mensch vor dem ersten Verdichten
 * verlangt hatte, war nach dem zweiten oder dritten weg, wenn die KI es nicht gespeichert hatte.
 */
export function regelnDerSitzung(heim: string, projekt: string, sitzung: string, neue: string[], jetzt = Date.now()): string[] {
  const pfad = sicherungsPfad(heim, projekt, '-regeln');
  type Sammlung = Record<string, { ts: number; regeln: string[] }>;
  let alle: Sammlung = {};
  try { alle = JSON.parse(readFileSync(pfad, 'utf-8')) as Sammlung; } catch { /* erste Verdichtung im Projekt */ }
  const vorher = Array.isArray(alle[sitzung]?.regeln) ? alle[sitzung]!.regeln : [];
  const regeln = [...vorher.filter((r) => !neue.includes(r)), ...neue].slice(-MAX_REGELN_SITZUNG);
  if (!sitzung || !regeln.length) return regeln;
  const uebrig = Object.entries({ ...alle, [sitzung]: { ts: jetzt, regeln } })
    .filter(([, s]) => jetzt - Number(s?.ts) < SAMMLUNG_HALTBAR_MS)
    .sort(([, a], [, b]) => b.ts - a.ts)
    .slice(0, SAMMLUNG_SITZUNGEN);
  try { schreibeGanz(pfad, JSON.stringify(Object.fromEntries(uebrig))); } catch { /* dann gilt nur dieses Verdichten */ }
  return regeln;
}

/** Legt die Sicherung lokal ab (nur fuer den eigenen Nutzer lesbar). Wirft nie. */
export function schreibeSicherung(heim: string, projekt: string, s: Sicherung): boolean {
  try {
    const pfad = sicherungsPfad(heim, projekt);
    schreibeGanz(pfad, JSON.stringify(s));
    return true;
  } catch {
    return false;
  }
}

/**
 * Liest die Sicherung fuer diese Sitzung einmal und loescht sie. null, wenn
 * keine da ist, sie zu alt ist oder zu einer anderen, aelteren Sitzung gehoert.
 */
export function holeSicherung(heim: string, projekt: string, sitzung: string, jetzt = Date.now()): Sicherung | null {
  const pfad = sicherungsPfad(heim, projekt);
  let s: Sicherung;
  try {
    s = JSON.parse(readFileSync(pfad, 'utf-8')) as Sicherung;
  } catch {
    return null;
  }
  const alter = jetzt - Number(s?.ts);
  if (!(alter >= 0 && alter < SICHERUNG_HALTBAR_MS)) {
    rmSync(pfad, { force: true });
    return null;
  }
  if (s.sitzung !== sitzung && alter > FREMDE_SITZUNG_MS) return null;
  rmSync(pfad, { force: true });
  return {
    ...s,
    dateien: Array.isArray(s.dateien) ? s.dateien : [],
    fehler: Array.isArray(s.fehler) ? s.fehler : [],
    vorgaben: Array.isArray(s.vorgaben) ? s.vorgaben : [],
    // Sicherungen vor dem 17.12.2026 kennen das Feld nicht.
    regeln: Array.isArray(s.regeln) ? s.regeln : [],
    auftrag: typeof s.auftrag === 'string' ? s.auftrag : '',
  };
}

// ── Der PreCompact-Lauf ──────────────────────────────────────────────────────

export interface VorCompactNutzlast {
  session_id?: string;
  transcript_path?: string;
  cwd?: string;
  trigger?: string;
  custom_instructions?: string | null;
}

export interface VorCompactAufruf {
  payload: VorCompactNutzlast;
  heim: string;
  projekt: string;
  /** Ohne Schluessel und Instanz bleibt es bei der lokalen Sicherung. */
  cfg?: { apiUrl: string; jwt: string; instanceId: string } | null;
  kopf?: Record<string, string>;
  fetchFn?: typeof fetch;
  jetzt?: number;
}

/**
 * Sichert den Arbeitsstand. Gibt den Hinweis fuer die Zusammenfassung zurueck
 * oder '' (nichts zu sichern). Wirft nie.
 */
export async function vorCompactSichern(a: VorCompactAufruf): Promise<string> {
  try {
    const p = a.payload;
    if (!p?.transcript_path && !p?.custom_instructions) return '';
    let zeilen: string[] = [];
    if (p.transcript_path) {
      try {
        zeilen = leseSchwanz(p.transcript_path);
      } catch {
        // Protokoll nicht lesbar: dann nur die Anweisung an /compact
      }
    }
    const stand = arbeitsstandAus(zeilen, { cwd: p.cwd ?? a.projekt, anweisungen: p.custom_instructions });
    const sitzung = typeof p.session_id === 'string' ? p.session_id : '';
    stand.regeln = regelnDerSitzung(a.heim, a.projekt, sitzung, stand.regeln, a.jetzt);
    const bestand = a.cfg?.instanceId ? leseBestand(bestandPfad(a.cfg.instanceId)) : null;
    const hinweis = zusammenfassungsHinweis(stand, aktiverRegelBlock(bestand?.lessons ?? []).text);
    if (istLeer(stand)) return hinweis;
    const sicherung: Sicherung = {
      v: 1,
      ts: a.jetzt ?? Date.now(),
      sitzung,
      ausloeser: p.trigger === 'auto' ? 'auto' : 'manual',
      ...stand,
    };
    schreibeSicherung(a.heim, a.projekt, sicherung);
    if (a.cfg?.jwt && a.cfg.instanceId) {
      const schluessel = `vor-compact_${(sicherung.sitzung || 'ohne-sitzung').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80)}`;
      await (a.fetchFn ?? fetch)(`${a.cfg.apiUrl}/api/v1/instances/${a.cfg.instanceId}/context`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${a.cfg.jwt}`, ...(a.kopf ?? {}) },
        body: JSON.stringify({ key: schluessel, content: wiederherstellungsText(sicherung), ttl: 2 * 86400 }),
        signal: AbortSignal.timeout(VOR_COMPACT_ABRUF_MS),
      }).catch(() => undefined);
    }
    return hinweis;
  } catch {
    return '';
  }
}
