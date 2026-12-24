/**
 * Selbstbewertung (Plugin D, opt-in) — ein gruener Build nach einem smart_recall
 * wird als schwaches, ehrlich gekennzeichnetes Signal an die Wirkungsspur gemeldet.
 *
 * ── Was schon da war ────────────────────────────────────────────────────────
 *   • recall_feedback (handlers/brain.ts) schreibt `cachly:wirkung:<instanz>`.
 *   • wirkungsspur.ts trennt `gemeldet` (ausdruecklich) von `abgeleitet`.
 *   • lernen.ts bewertet im Stop-Hook, ob der Agent eine Lektion AUFGRIFF.
 *   • bash-wache.ts erkennt Bash-Erfolg/-Fehlschlag (bashErfolg, bashFehlschlag).
 * Neu ist nur: Recall → Aenderung → gruener Build/Test = ein Signal.
 *
 * ── Warum es keinen "Klick = geholfen" gibt ─────────────────────────────────
 * wirkungsspur.ts warnt zu Recht: eine Auswahl ist keine Loesung. Ein gruener
 * Build ist ebenfalls nur eine KORRELATION. Darum:
 *   • quelle = 'abgeleitet' — `werteAus` rechnet es getrennt von `gemeldet`
 *     und nimmt es NIE in die trefferquote.
 *   • Ein Signal gibt es nur nach Recall UND mindestens einer Dateiaenderung
 *     UND einem gruenen Build/Test. Gruen ohne Aenderung zaehlt nicht.
 *   • Rot erzeugt nichts. Nur das erste Thema der Antwort (Platz 1) bekommt es.
 *   • Hoechstens 1 Signal je Recall, je 10 Minuten und 6 je Stunde.
 *
 * ── Kosten ──────────────────────────────────────────────────────────────────
 * 0 KI-Token, kein Netz im Hook: der Hook schreibt nur Dateien unter
 * ~/.cachly/selbstbewertung/. Der MCP-Server uebertraegt den Ausgangskorb beim
 * naechsten smart_recall/recall_feedback in seine eigene Redis-Verbindung
 * (`uebertrageAusgang`). Es gibt keinen HTTP-Weg zu recall_feedback.
 *
 * ── Ein/Aus ─────────────────────────────────────────────────────────────────
 * Standard: AUS. `CACHLY_SELBSTBEWERTUNG=1` oder die Marke `an` im Ordner
 * schaltet ein; `CACHLY_SELBSTBEWERTUNG=0|off` schaltet hart aus. Aus = kein
 * Dateizugriff, kein Signal.
 *
 * Bekannte Grenze: getestet und verdrahtet ist nur die Claude-Code-Nutzlast
 * (PostToolUse). Fuer Cursor/Antigravity ist die Nutzlast nicht belegt.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { schreibeSicher } from './datei-sicher.js';
import { bashErfolg, bashFehlschlag, type BashNutzlast } from './bash-wache.js';
import type { Wirkungseintrag } from './wirkungsspur.js';

export const SELBSTBEWERTUNG_ENV = 'CACHLY_SELBSTBEWERTUNG';
export const SELBSTBEWERTUNG_AUTOR = 'selbstbewertung';
/** Matcher des PostToolUse-Hooks: Recall, Dateiaenderungen, Bash. */
export const SELBSTBEWERTUNG_MATCHER = 'mcp__.*smart_recall|Edit|Write|MultiEdit|NotebookEdit|Bash';

export interface SbEinstellungen {
  aktiv: boolean;
  /** Mindestabstand zwischen zwei Signalen. */
  abstandMs: number;
  maxProStunde: number;
  /** So lange gilt ein Recall als Anlass fuer einen Build. */
  haltbarMs: number;
}

export function selbstbewertungOrdner(heim: string = homedir()): string {
  return join(heim, '.cachly', 'selbstbewertung');
}

export function selbstbewertungEinstellungen(
  env: Record<string, string | undefined> = process.env,
  ordner: string = selbstbewertungOrdner(),
): SbEinstellungen {
  const wert = String(env[SELBSTBEWERTUNG_ENV] ?? '').trim().toLowerCase();
  const hartAus = ['0', 'off', 'aus', 'false'].includes(wert);
  const an = ['1', 'on', 'an', 'true', 'ja'].includes(wert) || existsSync(join(ordner, 'an'));
  return { aktiv: an && !hartAus, abstandMs: 10 * 60_000, maxProStunde: 6, haltbarMs: 30 * 60_000 };
}

/** Schaltet per Marke ein oder aus (fuer `init --self-scoring` / `--no-self-scoring`). */
export function schalteSelbstbewertung(an: boolean, ordner: string = selbstbewertungOrdner()): void {
  const marke = join(ordner, 'an');
  if (an) {
    mkdirSync(ordner, { recursive: true });
    writeFileSync(marke, 'an\n', 'utf8');
  } else {
    rmSync(marke, { force: true });
  }
}

// ── Erkennung: Recall, Build/Test ───────────────────────────────────────────

const BAU_MUSTER: readonly RegExp[] = [
  /^(npm|pnpm|yarn|bun)( run)? (test|build|typecheck|check)\b/,
  /^(npx |pnpm exec |yarn )?(vitest run|jest|tsc|mocha)\b/,
  /^go (test|build|vet)\b/,
  /^cargo (test|build|check|clippy)\b/,
  /^(python3? -m )?pytest\b/,
  /^make( -\w+)* (test|build|check)\b/,
  /^(mvn|gradle|\.\/gradlew|dotnet) (test|build|verify|check)\b/,
];
const KEIN_LAUF = /(^|\s)(--help|-h|--version|--list|--watch|-w)(\s|$)/;

/**
 * Ist das ein Build/Test, dessen Exit-Code ehrlich ist? Pipes, `;`, `||` und
 * Hintergrundlaeufe verdecken den Exit-Code (`npm test | tail` ist gruen, wenn
 * tail gruen ist) — solche Befehle zaehlen NICHT. `&&`-Ketten gelten, wenn ein
 * Glied ein Build/Test ist. Rein.
 */
export function istBauOderTest(befehl: string): boolean {
  const b = befehl.trim();
  if (!b || /[|;&](?!&)|(?<!&)&(?!&)|\n|`|\$\(/.test(b.replace(/&&/g, ' '))) return false;
  if (KEIN_LAUF.test(b)) return false;
  return b.split('&&').some((glied) => {
    const g = glied.trim().replace(/^(\w+=\S+\s+)+/, '');
    return BAU_MUSTER.some((m) => m.test(g));
  });
}

export function antwortText(r: unknown): string {
  if (typeof r === 'string') return r;
  if (Array.isArray(r)) return r.map(antwortText).join('\n');
  if (r && typeof r === 'object') {
    const o = r as { text?: unknown; content?: unknown };
    if (typeof o.text === 'string') return o.text;
    if (o.content !== undefined) return antwortText(o.content);
  }
  return '';
}

/** Die Themen einer smart_recall-Antwort in der Reihenfolge der Treffer: `**💡 thema** · …`. Rein. */
export function recallThemen(antwort: string): string[] {
  const themen: string[] = [];
  // Treffer tragen ein Emoji-Kennzeichen (`**💡 thema**`); Kopfzeilen wie `**Smart Recall**` nicht.
  const re = /\*\*[\u0080-\u{10FFFF}]\S* ([A-Za-z0-9_.:#/-]+)\*\*/gu;
  for (let m = re.exec(antwort); m; m = re.exec(antwort)) {
    if (!themen.includes(m[1]!)) themen.push(m[1]!);
  }
  return themen;
}

// ── Zustand auf der Platte ──────────────────────────────────────────────────

interface Offen {
  frage: string;
  themen: string[];
  ts: number;
  aenderungen: number;
  rot: number;
}

const kurz = (s: string): string => s.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 40) || 'ohne';
const pfadOffen = (o: string, inst: string, sitzung: string) => join(o, `offen-${kurz(inst).slice(0, 8)}-${kurz(sitzung)}.json`);
const pfadRate = (o: string, inst: string) => join(o, `rate-${kurz(inst).slice(0, 8)}.json`);
export const pfadAusgang = (o: string, inst: string) => join(o, `ausgang-${kurz(inst).slice(0, 8)}.jsonl`);

function lies<T>(pfad: string, vorgabe: T): T {
  try {
    return JSON.parse(readFileSync(pfad, 'utf8')) as T;
  } catch {
    return vorgabe;
  }
}

function schreibe(pfad: string, wert: unknown): void {
  const tmp = `${pfad}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(wert), { encoding: 'utf8', mode: 0o600 });
  renameSync(tmp, pfad);
}

export type SbAktion =
  | 'aus'
  | 'ignoriert'
  | 'recall-gemerkt'
  | 'aenderung-gemerkt'
  | 'rot-gemerkt'
  | 'gruen-ohne-aenderung'
  | 'gedrosselt'
  | 'signal';

export interface SbErgebnis {
  aktion: SbAktion;
  eintrag?: Wirkungseintrag;
}

export interface SbOptionen {
  instanz: string;
  ordner?: string;
  jetzt?: number;
  einstellungen?: SbEinstellungen;
}

const AENDERUNG = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

/**
 * Verarbeitet EIN PostToolUse/PostToolUseFailure-Ereignis. Wirft nie, schreibt nur
 * unter `ordner`, spricht nie mit dem Netz. Flag aus → 'aus' ohne Dateizugriff.
 */
export function selbstbewertungVerarbeite(p: BashNutzlast | null | undefined, o: SbOptionen): SbErgebnis {
  const ordner = o.ordner ?? selbstbewertungOrdner();
  try {
    const ein = o.einstellungen ?? selbstbewertungEinstellungen(process.env, ordner);
    if (!ein.aktiv) return { aktion: 'aus' };
    if (!p || !o.instanz || typeof p.tool_name !== 'string') return { aktion: 'ignoriert' };
    const jetzt = o.jetzt ?? Date.now();
    const sitzung = typeof p.session_id === 'string' ? p.session_id : '';
    mkdirSync(ordner, { recursive: true });
    const pfad = pfadOffen(ordner, o.instanz, sitzung);

    if (/(^|__)smart_recall$/.test(p.tool_name) && p.hook_event_name !== 'PostToolUseFailure') {
      const themen = recallThemen(antwortText(p.tool_response));
      const frage = String((p.tool_input as { query?: unknown } | undefined)?.query ?? '').trim().slice(0, 500);
      if (!themen.length || !frage) return { aktion: 'ignoriert' };
      schreibe(pfad, { frage, themen, ts: jetzt, aenderungen: 0, rot: 0 } satisfies Offen);
      return { aktion: 'recall-gemerkt' };
    }

    const offen = lies<Offen | null>(pfad, null);
    if (!offen || jetzt - offen.ts > ein.haltbarMs) {
      if (offen) rmSync(pfad, { force: true });
      return { aktion: 'ignoriert' };
    }

    if (AENDERUNG.has(p.tool_name)) {
      if (p.hook_event_name === 'PostToolUseFailure') return { aktion: 'ignoriert' };
      schreibe(pfad, { ...offen, aenderungen: offen.aenderungen + 1 });
      return { aktion: 'aenderung-gemerkt' };
    }

    if (p.tool_name !== 'Bash') return { aktion: 'ignoriert' };

    const fehl = bashFehlschlag(p);
    if (fehl) {
      if (istBauOderTest(fehl.befehl)) {
        schreibe(pfad, { ...offen, rot: offen.rot + 1 });
        return { aktion: 'rot-gemerkt' };
      }
      return { aktion: 'ignoriert' };
    }
    const befehl = bashErfolg(p);
    if (!befehl || !istBauOderTest(befehl)) return { aktion: 'ignoriert' };
    if (offen.aenderungen < 1) return { aktion: 'gruen-ohne-aenderung' };

    // Rate-Limit: gilt je Instanz, ueber alle Sitzungen.
    const rate = lies<{ ts: number[] }>(pfadRate(ordner, o.instanz), { ts: [] }).ts
      .filter((t) => typeof t === 'number' && jetzt - t < 3_600_000);
    const letztes = rate.length ? Math.max(...rate) : 0;
    if (rate.length >= ein.maxProStunde || (letztes && jetzt - letztes < ein.abstandMs)) {
      return { aktion: 'gedrosselt' };
    }

    const eintrag: Wirkungseintrag = {
      ts: new Date(jetzt).toISOString(),
      quelle: 'abgeleitet',
      frage: offen.frage,
      thema: offen.themen[0]!,
      geholfen: true,
      platz: 1,
      notiz: `automatisch (Selbstbewertung): Build/Test gruen nach smart_recall und ${offen.aenderungen} Aenderung(en)`
        + `${offen.rot ? `, nach ${offen.rot} roten Laeufen` : ''}. Korrelation, kein Beleg.`,
      autor: SELBSTBEWERTUNG_AUTOR,
    };
    appendFileSync(pfadAusgang(ordner, o.instanz), JSON.stringify(eintrag) + '\n', { encoding: 'utf8', mode: 0o600 });
    schreibe(pfadRate(ordner, o.instanz), { ts: [...rate, jetzt] });
    rmSync(pfad, { force: true }); // ein Signal je Recall
    return { aktion: 'signal', eintrag };
  } catch {
    return { aktion: 'ignoriert' };
  }
}

// ── Uebertragen (MCP-Server, hat die Redis-Verbindung) ──────────────────────

const MAX_JE_LAUF = 50;

function gueltig(x: unknown): x is Wirkungseintrag {
  const e = x as Partial<Wirkungseintrag> | null;
  return !!e && e.quelle === 'abgeleitet' && e.geholfen === true && typeof e.frage === 'string' && !!e.frage
    && typeof e.thema === 'string' && !!e.thema && typeof e.platz === 'number' && typeof e.ts === 'string';
}

/** Laeuft der Prozess noch? Im Zweifel ja. */
function lebt(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code !== 'ESRCH'; }
}

/**
 * Holt zurueck, was ein abgebrochener Lauf in seiner Arbeitsdatei liegen liess
 * (Absturz, volle Platte). Die Arbeitsdatei eines anderen lebenden Prozesses
 * bleibt seine. Was der tote Lauf schon gemeldet hatte, geht ein zweites Mal
 * hinaus: besser doppelt als verloren.
 */
function holeAbgebrochenes(pfad: string): void {
  const anfang = `${basename(pfad)}.`;
  for (const name of readdirSync(dirname(pfad))) {
    const pid = name.startsWith(anfang) ? /^(\d+)\.work$/.exec(name.slice(anfang.length))?.[1] : undefined;
    if (!pid || (Number(pid) !== process.pid && lebt(Number(pid)))) continue;
    const arbeit = join(dirname(pfad), name);
    appendFileSync(pfad, readFileSync(arbeit, 'utf8'), { encoding: 'utf8', mode: 0o600 });
    rmSync(arbeit, { force: true });
  }
}

/** Uebertragungen dieses Prozesses, die gerade laufen. */
const laufend = new Set<string>();

/**
 * Schreibt den Ausgangskorb dieser Instanz ueber `schreibe` (im Server:
 * rpush auf cachly:wirkung:<instanz>) und leert ihn. Schlaegt `schreibe` fehl,
 * bleibt der Rest liegen. Aus → 0, ohne Dateizugriff. Wirft nie. Gibt die Anzahl zurueck.
 */
export async function uebertrageAusgang(
  instanz: string,
  schreibe: (e: Wirkungseintrag) => Promise<void>,
  o: { ordner?: string; einstellungen?: SbEinstellungen } = {},
): Promise<number> {
  const ordner = o.ordner ?? selbstbewertungOrdner();
  const pfad = pfadAusgang(ordner, instanz);
  if (laufend.has(pfad)) return 0;
  laufend.add(pfad);
  try {
    if (!(o.einstellungen ?? selbstbewertungEinstellungen(process.env, ordner)).aktiv || !existsSync(ordner)) return 0;
    holeAbgebrochenes(pfad);
    if (!existsSync(pfad)) return 0;
    const arbeit = `${pfad}.${process.pid}.work`;
    renameSync(pfad, arbeit); // atomar: neue Signale landen in einer frischen Datei
    const zeilen = readFileSync(arbeit, 'utf8').split('\n').filter(Boolean);
    const rest: string[] = [];
    let n = 0;
    for (const z of zeilen) {
      if (n >= MAX_JE_LAUF) { rest.push(z); continue; }
      let e: unknown;
      try { e = JSON.parse(z); } catch { continue; } // kaputte Zeile verwerfen
      if (!gueltig(e)) continue;
      try {
        await schreibe(e);
        n++;
      } catch {
        rest.push(z);
      }
    }
    // Erst sichern, dann loeschen. Scheitert das Sichern, bleibt die Arbeitsdatei fuer den naechsten Lauf liegen.
    if (rest.length) appendFileSync(pfad, rest.join('\n') + '\n', { encoding: 'utf8', mode: 0o600 });
    rmSync(arbeit, { force: true });
    return n;
  } catch {
    return 0;
  } finally {
    laufend.delete(pfad);
  }
}

// ── Verdrahtung in .claude/settings.json (opt-in) ───────────────────────────

const SB_SKRIPT = '.claude/hooks/cachly-ambient-prompt-submit.mjs';
const SB_BEFEHL_ENDE = ' PostToolUse';

interface Gruppe { matcher?: string; hooks?: Array<{ command?: string; [k: string]: unknown }>; [k: string]: unknown }

const istUnsere = (g: Gruppe): boolean =>
  (g.hooks ?? []).some((h) => (h.command ?? '').replace(/\\/g, '/').includes(SB_SKRIPT) && (h.command ?? '').endsWith(SB_BEFEHL_ENDE));

/**
 * Fuegt die PostToolUse-Gruppe der Selbstbewertung in ein settings-Objekt.
 * Fremde Gruppen bleiben, die eigene wird ersetzt (nie doppelt). Rein.
 * Das Skript ist das schon geschriebene Ambient-Skript; das Ereignis steht in der Nutzlast.
 */
export function mergeSelbstbewertungHook(
  existing: { hooks?: Record<string, unknown>; [k: string]: unknown },
  skriptPfad: string,
): { settings: typeof existing; changed: boolean } {
  const vorhanden = existing.hooks?.PostToolUse;
  if (vorhanden !== undefined && !Array.isArray(vorhanden)) throw new Error('hooks.PostToolUse is not a list');
  const fremd = ((vorhanden ?? []) as Gruppe[]).filter((g) => !istUnsere(g));
  const unsere: Gruppe = {
    matcher: SELBSTBEWERTUNG_MATCHER,
    hooks: [{ type: 'command', command: `node "${skriptPfad.replace(/\\/g, '/')}"${SB_BEFEHL_ENDE}`, timeout: 5 }],
  };
  const settings = { ...existing, hooks: { ...(existing.hooks ?? {}), PostToolUse: [...fremd, unsere] } };
  return { settings, changed: JSON.stringify(settings) !== JSON.stringify(existing) };
}

/** Nimmt die Gruppe wieder heraus (fremde bleiben). Rein. */
export function entferneSelbstbewertungHook(
  existing: { hooks?: Record<string, unknown>; [k: string]: unknown },
): { settings: typeof existing; changed: boolean } {
  const liste = existing.hooks?.PostToolUse;
  if (!Array.isArray(liste)) return { settings: existing, changed: false };
  const rest = (liste as Gruppe[]).filter((g) => !istUnsere(g));
  if (rest.length === liste.length) return { settings: existing, changed: false };
  const hooks: Record<string, unknown> = { ...existing.hooks };
  if (rest.length) hooks.PostToolUse = rest; else delete hooks.PostToolUse;
  return { settings: { ...existing, hooks }, changed: true };
}

export interface SbInstallErgebnis {
  settings: 'written' | 'merged' | 'unchanged' | 'removed' | 'skipped';
  grund?: string;
}

/**
 * Schaltet die Selbstbewertung fuer ein Projekt ein oder aus: Marke setzen/loeschen
 * und die PostToolUse-Gruppe in `.claude/settings.json` ein-/austragen. Eine Datei,
 * die kein einfaches JSON-Objekt ist, bleibt unangetastet ('skipped'). Wirft nie.
 */
export function installiereSelbstbewertung(
  projektDir: string,
  an: boolean,
  o: { heim?: string } = {},
): SbInstallErgebnis {
  try {
    const pfad = resolve(projektDir, '.claude', 'settings.json');
    const roh = existsSync(pfad) ? readFileSync(pfad, 'utf8') : '';
    let alt: Record<string, unknown> = {};
    if (roh.trim()) {
      const p = JSON.parse(roh.charCodeAt(0) === 0xfeff ? roh.slice(1) : roh) as unknown;
      if (!p || typeof p !== 'object' || Array.isArray(p)) return { settings: 'skipped', grund: 'is not a JSON object' };
      alt = p as Record<string, unknown>;
    }
    const m = an
      ? mergeSelbstbewertungHook(alt, resolve(projektDir, SB_SKRIPT))
      : entferneSelbstbewertungHook(alt);
    schalteSelbstbewertung(an, selbstbewertungOrdner(o.heim));
    if (!m.changed) return { settings: 'unchanged' };
    mkdirSync(resolve(projektDir, '.claude'), { recursive: true });
    const einzug = /^([ \t]+)"/m.exec(roh)?.[1] ?? 2;
    schreibeSicher(pfad, JSON.stringify(m.settings, null, einzug) + '\n');
    return { settings: !an ? 'removed' : roh.trim() ? 'merged' : 'written' };
  } catch (e) {
    return { settings: 'skipped', grund: e instanceof SyntaxError ? 'is not valid JSON' : 'could not be updated' };
  }
}
