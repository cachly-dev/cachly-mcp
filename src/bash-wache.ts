// Bash-Wache: aus "Befehl rot, dann derselbe Befehl gruen" wird eine Lektion.
//
// Warum (16.12.2026): Die teuerste Erkenntnis einer Sitzung ist oft der Weg von
// einem roten Build oder Test zum gruenen. Sie ging bisher nur ins Brain, wenn
// das Modell daran dachte, learn_from_attempts zu rufen. Der Stop-Hook liest
// nur die letzte Nachricht und braucht dort ein Wort wie "fixed".
//
// So laeuft es (nur Claude Code, nur das Werkzeug Bash):
//   • PostToolUseFailure mit `error` "Exit code N ...": der Befehl kommt in
//     einen kleinen Ringpuffer unter ~/.cachly/bash-wache/ (je Sitzung
//     hoechstens 5 Eintraege, 2 Stunden haltbar). Keine Ausgabe, kein Netz.
//     Laut Hook-Doku feuert bei einem Bash-Exit ungleich 0 NICHT PostToolUse,
//     sondern PostToolUseFailure. Ein Abbruch (`is_interrupt`) zaehlt nicht.
//   • PostToolUse (Erfolg): liegt fuer denselben Befehlskern (protokoll-lesen.ts
//     befehlsKern) ein Fehlschlag im Puffer, entsteht EIN Lernvorschlag fuer
//     POST /learn: was scheiterte, welche Dateien dazwischen geaendert wurden
//     (aus dem Protokollende), was danach lief. Alles geht vorher durch
//     geheimnis-filter.ts. Ohne Puffer-Datei endet der Lauf nach einem
//     einzigen existsSync, also ohne merkbare Kosten bei jedem Bash-Aufruf.
//   • Nur lesende Befehle (lern-rueckfrage.ts befehlLiestNur) zaehlen nie:
//     `grep` endet mit 1, wenn es nichts findet, und das ist kein Fehler.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { schwaerzeFelder } from './geheimnis-filter.js';
import { befehlLiestNur } from './lern-rueckfrage.js';
import { befehlsKern, bloecke, eintraegeAus, fehlerZeile, leseSchwanz, relativ, schreibPfad } from './protokoll-lesen.js';

/** Hoechstens so viele offene Fehlschlaege je Sitzung. */
export const WACHE_PLAETZE = 5;
/** Ein Fehlschlag wartet hoechstens so lange auf seinen Erfolg. */
export const WACHE_HALTBAR_MS = 2 * 60 * 60 * 1000;
/** Frist fuer POST /learn. Die Gesamtfrist von PostToolUse liegt bei 3 s. */
export const WACHE_ABRUF_MS = 2000;

export interface BashNutzlast {
  hook_event_name?: string;
  session_id?: string;
  transcript_path?: string;
  cwd?: string;
  tool_name?: string;
  tool_input?: { command?: unknown; [k: string]: unknown };
  tool_use_id?: string;
  tool_response?: unknown;
  error?: unknown;
  is_interrupt?: boolean;
}

interface Fehlschlag {
  kern: string;
  befehl: string;
  meldung: string;
  ts: number;
  toolUseId: string;
}

/** Body fuer POST /api/v1/instances/:id/learn (LearnRequest in der Go-API). */
export interface BashLernanfrage {
  topic: string;
  outcome: 'success';
  what_worked: string;
  what_failed: string;
  context: string;
  severity: 'minor';
  source: 'ambient-bash';
  tags: string[];
  commands: string[];
  file_paths: string[];
}

function befehlVon(p: BashNutzlast): string {
  const c = p.tool_input?.command;
  return typeof c === 'string' ? c.trim() : '';
}

/** Ein Exit-Code aus einer Werkzeugantwort anderer Laufzeiten (`exit_code`, `exitCode`, `code`). */
function exitCodeAus(antwort: unknown): number | null {
  if (!antwort || typeof antwort !== 'object') return null;
  const r = antwort as Record<string, unknown>;
  for (const k of ['exit_code', 'exitCode', 'code']) {
    if (typeof r[k] === 'number') return r[k] as number;
  }
  return null;
}

/** Ein gescheiterter Bash-Befehl, oder null. Rein. */
export function bashFehlschlag(p: BashNutzlast): { befehl: string; meldung: string } | null {
  if (p.tool_name !== 'Bash') return null;
  const befehl = befehlVon(p);
  if (!befehl) return null;
  if (p.hook_event_name === 'PostToolUseFailure') {
    if (p.is_interrupt === true) return null;
    const fehler = typeof p.error === 'string' ? p.error : '';
    if (!/^\s*Exit code [1-9]\d*/.test(fehler)) return null;
    return { befehl, meldung: fehlerZeile(fehler.trim()) };
  }
  if (p.hook_event_name === 'PostToolUse') {
    const code = exitCodeAus(p.tool_response);
    if (code !== null && code !== 0) return { befehl, meldung: `exit ${code}` };
  }
  return null;
}

/** Ein erfolgreicher Bash-Befehl, oder ''. Rein. */
export function bashErfolg(p: BashNutzlast): string {
  if (p.hook_event_name !== 'PostToolUse' || p.tool_name !== 'Bash') return '';
  const r = p.tool_response as { interrupted?: unknown } | undefined;
  if (r && typeof r === 'object' && r.interrupted === true) return '';
  const code = exitCodeAus(p.tool_response);
  if (code !== null && code !== 0) return '';
  return befehlVon(p);
}

function wacheOrdner(heim: string): string {
  return join(heim, '.cachly', 'bash-wache');
}

function wachePfad(heim: string, sitzung: string): string {
  const sicher = (sitzung || 'ohne-sitzung').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80);
  return join(wacheOrdner(heim), `${sicher}.json`);
}

function lesePuffer(pfad: string, jetzt: number): Fehlschlag[] {
  try {
    const roh = JSON.parse(readFileSync(pfad, 'utf-8')) as unknown;
    if (!Array.isArray(roh)) return [];
    return (roh as Fehlschlag[]).filter((f) => f && typeof f.kern === 'string' && jetzt - Number(f.ts) < WACHE_HALTBAR_MS);
  } catch {
    return [];
  }
}

function schreibePuffer(heim: string, pfad: string, puffer: Fehlschlag[]): void {
  if (!puffer.length) {
    rmSync(pfad, { force: true });
    return;
  }
  mkdirSync(wacheOrdner(heim), { recursive: true });
  writeFileSync(pfad, JSON.stringify(puffer), { encoding: 'utf-8', mode: 0o600 });
}

/** Dateien, die nach dem gescheiterten Aufruf geaendert wurden (aus dem Protokollende). */
function dateienSeit(transcript: string | undefined, toolUseId: string, cwd: string | undefined): string[] {
  if (!transcript || !toolUseId) return [];
  try {
    const eintraege = eintraegeAus(leseSchwanz(transcript));
    let seit = false;
    const dateien: string[] = [];
    for (const e of eintraege) {
      for (const b of bloecke(e)) {
        if (!seit) {
          if ((b.type === 'tool_use' && b.id === toolUseId) || (b.type === 'tool_result' && b.tool_use_id === toolUseId)) seit = true;
          continue;
        }
        const pfad = schreibPfad(b);
        if (pfad) {
          const r = relativ(pfad, cwd);
          if (!dateien.includes(r)) dateien.push(r);
        }
      }
    }
    return dateien.slice(0, 8);
  } catch {
    return [];
  }
}

function themaAus(kern: string): string {
  const slug = kern.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
  return `auto:bash-fix-${slug || 'befehl'}`;
}

/**
 * Ein Bash-Lauf der Wache. Merkt Fehlschlaege und gibt beim ersten Erfolg
 * desselben Befehls den Lernvorschlag zurueck (schon geschwaerzt), sonst null.
 * Schreibt nur unter ~/.cachly/bash-wache/. Wirft nie.
 */
export function bashWache(p: BashNutzlast, heim: string, jetzt = Date.now()): BashLernanfrage | null {
  try {
    if (p?.tool_name !== 'Bash') return null;
    const pfad = wachePfad(heim, typeof p.session_id === 'string' ? p.session_id : '');

    const fehl = bashFehlschlag(p);
    if (fehl) {
      if (befehlLiestNur(fehl.befehl)) return null;
      const kern = befehlsKern(fehl.befehl);
      if (!kern) return null;
      const puffer = lesePuffer(pfad, jetzt).filter((f) => f.kern !== kern);
      // Der Befehl selbst bleibt nur geschwaerzt auf der Platte.
      const { felder } = schwaerzeFelder({ befehl: fehl.befehl.slice(0, 300), meldung: fehl.meldung });
      puffer.push({ kern, befehl: felder.befehl, meldung: felder.meldung, ts: jetzt, toolUseId: typeof p.tool_use_id === 'string' ? p.tool_use_id : '' });
      schreibePuffer(heim, pfad, puffer.slice(-WACHE_PLAETZE));
      return null;
    }

    const befehl = bashErfolg(p);
    if (!befehl || !existsSync(pfad)) return null;
    const kern = befehlsKern(befehl);
    const puffer = lesePuffer(pfad, jetzt);
    const treffer = puffer.find((f) => f.kern === kern);
    schreibePuffer(heim, pfad, puffer.filter((f) => f !== treffer));
    if (!treffer) return null;

    const dateien = dateienSeit(p.transcript_path, treffer.toolUseId, p.cwd);
    const minuten = Math.max(1, Math.round((jetzt - treffer.ts) / 60000));
    const kurz = befehl.slice(0, 200);
    const worked = dateien.length
      ? `Fixed \`${kern}\` by changing ${dateien.join(', ')}; \`${kurz}\` passes again.`
      : `\`${kurz}\` passes again after it failed ${minuten} min earlier.`;
    const { felder } = schwaerzeFelder({
      topic: themaAus(kern),
      outcome: 'success' as const,
      what_worked: worked,
      what_failed: `\`${treffer.befehl}\` ${treffer.meldung}`,
      context: `Bash failure, then success of the same command in one session (${minuten} min). Error: ${treffer.meldung}`,
      severity: 'minor' as const,
      source: 'ambient-bash' as const,
      tags: ['auto-learned', 'bash-fix'],
      commands: [treffer.befehl, kurz],
      file_paths: dateien,
    });
    return felder;
  } catch {
    return null;
  }
}
