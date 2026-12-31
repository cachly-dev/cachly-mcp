/**
 * `statusline`: eine Zeile fuer die Statusleiste von Claude Code (`statusLine.command`).
 *
 *   🧠 cachly · 65 lessons · 12 hits · 3 dead ends caught · 41 ms
 *
 * ── Was sie darf ────────────────────────────────────────────────────────────
 *
 * Claude Code startet den Befehl bei jedem Neuzeichnen und bricht einen Lauf ab, den der
 * naechste einholt. Darum kein Netz, kein Warten auf stdin, kein Zeitgeber. Gelesen werden
 * nur der Stand (status-cache.ts) und die kleinen Dateien, in denen die Instanz steht
 * (hook-zugang.ts). Fehlt alles, steht trotzdem eine Zeile da, und der Befehl endet mit 0.
 *
 * ── Zwei Wege hinein ────────────────────────────────────────────────────────
 *
 *   cachly-mcp statusline                 ueber index.ts
 *   node <paket>/dist/src/statusline.js   diese Datei allein; `statusline --help` nennt den Pfad
 *
 * Die Arbeit selbst dauert 2 ms, mit dem Laden dieser Datei 8 bis 13 ms. Der Rest ist der Start von
 * Node, und fuer index.js laedt Node erst jedes Modul des Servers. Gemessen am 31.12.2026 (Node 22,
 * Linux, gebautes Paket, ganzer Prozess, Median aus je 40 Laeufen, zwei Messungen): leeres Skript 27 ms,
 * diese Datei 35 und 40 ms, ueber index.js 154 und 170 ms. Darum importiert sie nichts, was die Suche
 * oder den Server nachzieht.
 */

import { realpathSync, writeSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { findeInstanz, hookUmfeld, type HookUmfeld } from './hook-zugang.js';
import { leseStatus, statusZeile } from './status-cache.js';

/** Der Unterbefehl von `cachly-mcp` (index.ts). */
export const STATUSLINE_BEFEHL = 'statusline';

const DIESE_DATEI = fileURLToPath(import.meta.url);

/** Die Zeile fuer das Brain dieses Projekts, in der Reihenfolge der Hooks gesucht (hook-zugang.ts). */
export function statuslineAusgabe(umfeld: HookUmfeld = hookUmfeld()): string {
  return statusZeile(leseStatus(umfeld.heim, findeInstanz(umfeld)));
}

/** Aufruf, Zweck und der fertige Eintrag fuer die Einstellungen, mit dem Befehl, der hier am schnellsten startet. */
export function statuslineHilfe(datei: string = DIESE_DATEI): string {
  // Schraegstriche nach vorn: Claude Code startet den Befehl auch unter Windows in einer Bash.
  const command = `node "${datei.replaceAll('\\', '/')}"`;
  return `Usage: npx -y @cachly-dev/mcp-server@latest ${STATUSLINE_BEFEHL}

One line for the Claude Code status bar: lessons, hits and dead ends caught. Reads one small file on this computer, no network.
Put this into ~/.claude/settings.json (it starts without npx):

  "statusLine": ${JSON.stringify({ type: 'command', command })}

Nothing was changed.
`;
}

/** Schreibt die Zeile (oder mit `--help` die Hilfe) und beendet den Prozess. */
export function statuslineHauptlauf(args: readonly string[]): never {
  try {
    writeSync(1, args.some((a) => a === '--help' || a === '-h') ? statuslineHilfe() : `${statuslineAusgabe()}\n`);
  } catch { /* Die Leitung ist zu: niemand liest mehr. */ }
  process.exit(0);
}

/** Hat Node genau diese Datei gestartet? `argv[1]` kann ein Verweis sein, `import.meta.url` ist aufgeloest. */
function istDirekterStart(): boolean {
  try { return realpathSync(process.argv[1] ?? '') === DIESE_DATEI; } catch { return false; }
}

// Als Import von index.ts endet der Prozess schon hier, wie bei cli-hilfe-vorab.ts: Die uebrigen Module sind dann
// geladen, aber keines ist gelaufen. Dieselbe Zeile im Rumpf von index.ts brauchte 70 ms laenger.
if (istDirekterStart()) statuslineHauptlauf(process.argv.slice(2));
else if (process.argv[2] === STATUSLINE_BEFEHL) statuslineHauptlauf(process.argv.slice(3));
