/**
 * Das Protokoll von Claude Code (JSONL) lesen: Eintraege, Bloecke, geschriebene Dateien, Bash-Befehle.
 *
 * Gemeinsame Bausteine fuer den Merkzettel (merkzettel.ts), die Bash-Wache (bash-wache.ts) und die
 * Guardrails. Bis 27.12.2026 standen sie in vor-compact.ts. Rein bis auf leseSchwanz; nichts hier wirft
 * bei kaputten Zeilen.
 */
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { frageAusPrompt } from './prompt-herkunft.js';

/** So viel vom Ende des Protokolls liest leseSchwanz. Ein Protokoll kurz vor dem Verdichten hat oft viele MB. */
export const SCHWANZ_BYTES = 4 * 1024 * 1024;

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

export function ergebnisText(b: Block): string {
  if (typeof b.content === 'string') return b.content;
  if (Array.isArray(b.content)) {
    return (b.content as Block[]).map((x) => (typeof x?.text === 'string' ? x.text : '')).join('\n');
  }
  return '';
}

/** Kam die Nachricht vom Menschen? Dieselbe Regel wie schreibbeleg.ts (vomMenschen), plus Zusammenfassungen. */
export function vomMenschen(e: Eintrag): string {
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

const NEBENSACHE = /^(cd|pushd|popd|set-location|export|set|echo|printf|true)$/i;
const MIT_DRITTEM_WORT = new Set(['run', 'exec', 'x', 'run-script']);

/**
 * Der Kern eines Bash-Befehls, damit ein Fehlschlag und der spaetere Erfolg
 * desselben Befehls zusammenfinden: Ortswechsel, `echo`, Umleitungen, Schalter,
 * Pfade und alles hinter einer Pipe fallen weg. `cd sdk/mcp && npx tsc --noEmit 2>&1 | tail`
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
    if (!woerter.length || NEBENSACHE.test(woerter[0])) continue;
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
  return [code ? `exit ${code[1]}` : '', kern].filter(Boolean).join(': ').slice(0, 220);
}
