#!/usr/bin/env node
/**
 * Schreibt die Hook-Dateien nach sdk/mcp/hooks/:
 *
 *   hooks/cachly-ambient-einblendung.mjs   das Hook-Buendel (esbuild, eine Datei)
 *   hooks/hooks.json                       die Hooks des Claude-Code-Plugins
 *
 * ── Warum ein Buendel (11.10.2026) ──────────────────────────────────────────
 *
 * Bis heute startete jeder Hook `npx @cachly-dev/mcp-server@latest
 * ambient-recall`. Gemessen: 7,7 s je Prompt warm, 17,1 s kalt, bei einer
 * Grenze von 10 s. Das Buendel ist eine Datei ohne node_modules; das Plugin
 * ruft es direkt mit `node`, die Projekt-Hooks (installAmbientHooks) kopieren
 * es nach .claude/hooks/ und laden es dort.
 *
 * Eine Quelle, ein Erzeugnis, ein Waechter — wie bei
 * scripts/einblendung-kern-buendeln.mjs:
 *   Quelle:   src/ambient-hook-start.ts (und was es importiert),
 *             src/ambient-hooks.ts (buildPluginHooksJson)
 *   Waechter: src/__tests__/plugin-hooks.test.ts
 *
 * Der Spiegel cachly-dev/cachly-mcp nimmt sdk/mcp/hooks/ mit; dort liegt es
 * an der Plugin-Wurzel, wo Claude Code `hooks/hooks.json` von selbst laedt.
 * Ins npm-Paket kommt das Buendel ueber `files` in package.json.
 *
 * Aufruf (aus sdk/mcp):
 *   npm run plugin-hooks:write              schreibt die Dateien
 *   npm run plugin-hooks:write -- --pruefen meldet Abweichung, schreibt nicht
 */

import { build } from 'esbuild';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildAmbientHookVorlage, buildAmbientSettingsVorlage, buildPluginHooksJson,
  HOOK_BUENDEL, HOOK_VORLAGE, PLUGIN_HOOK_DIR, SETTINGS_VORLAGE,
} from '../src/ambient-hooks.ts';

const WURZEL = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const EINSTIEG = join(WURZEL, 'src', 'ambient-hook-start.ts');

const KOPF = `#!/usr/bin/env node
// ERZEUGT — NICHT VON HAND AENDERN.
// cachly Hook-Buendel: Einblendung, Sitzungs-Briefing, Schreibbeleg. Ohne npx, ohne node_modules.
// Quelle: sdk/mcp/src/ambient-hook-start.ts. Erzeugen: cd sdk/mcp && npm run plugin-hooks:write
// Aufruf: node cachly-ambient-einblendung.mjs <SessionStart|UserPromptSubmit|PreToolUse|Stop> [--plugin]
//         node cachly-ambient-einblendung.mjs <PreCompact|PostToolUse|PostToolUseFailure> --plugin
//         node cachly-ambient-einblendung.mjs <sessionStart|beforeSubmitPrompt|postToolUse> --cursor
//         node cachly-ambient-einblendung.mjs <sessionStart|userPromptSubmitted|postToolUse> --copilot
//         node cachly-ambient-einblendung.mjs <SessionStart|UserPromptSubmit> --codex
//         node cachly-ambient-einblendung.mjs <SessionStart|BeforeAgent> --gemini`;

/**
 * Der Server-Starter des Plugins (10.11.2026): laedt die Kopie aus
 * ~/.cachly/server statt bei jedem Start npx zu fragen. Quelle und Gruende:
 * src/plugin-server-start.ts. plugin.json ruft ihn mit `node`.
 */
export const SERVER_START = 'cachly-server-start.mjs';
const START_EINSTIEG = join(WURZEL, 'src', 'plugin-server-start.ts');
const START_KOPF = `#!/usr/bin/env node
// ERZEUGT — NICHT VON HAND AENDERN.
// cachly Server-Starter des Claude-Code-Plugins: laedt die Kopie aus ~/.cachly/server, sonst npx.
// Quelle: sdk/mcp/src/plugin-server-start.ts. Erzeugen: cd sdk/mcp && npm run plugin-hooks:write
// Aufruf: node cachly-server-start.mjs                 startet den MCP-Server (stdio)
//         node cachly-server-start.mjs --auffrischen   der Nebenlauf: neue Fassung holen`;

/**
 * Unsichtbare Zeichen, die im erzeugten Buendel wieder als \uXXXX stehen (21.12.2026).
 * Mit `charset: 'utf8'` schriebe esbuild sie roh: die persischen Trennzeichen
 * (ZWNJ, U+200C) der Suchwoerter, 10 Stueck. scripts/unsichtbare-zeichen.mjs
 * (Capability Drift Guard) meldet rohe Nullbreiten-Zeichen mit Recht — ein
 * unsichtbares Zeichen laesst sich in der Pruefung nicht lesen. Als \u200c ist es
 * in Zeichenketten und regulaeren Ausdruecken dasselbe Zeichen und sichtbar.
 * Die Klassen sind die des Waechters (ohne Steuerzeichen und Tag-Zeichen, die
 * im Buendel nicht vorkommen).
 */
const UNSICHTBAR = /[\u00A0\u00AD\u1680\u2000-\u200F\u202A-\u202F\u205F\u2066-\u2069\u3000\uFEFF]/g;

/** Das Buendel als Text. */
export async function erzeugeBuendel(einstieg = EINSTIEG, kopf = KOPF) {
  const ergebnis = await build({
    entryPoints: [einstieg],
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node20',
    // Verkleinert wie das npm-Paket (scripts/paket-schliessen.mjs): weniger
    // Bytes zu lesen bei jedem Start, und die Gewichte der Rangfolge liegen
    // nicht in Lesefassung im Paket.
    minify: true,
    // Zeichen als UTF-8 schreiben, nicht als \uXXXX (21.12.2026). esbuild
    // maskiert standardmaessig jedes Nicht-ASCII-Zeichen (Umlaute, Gedankenstriche,
    // Emoji, CJK-Tabellen) mit sechs Byte. Gemessen am Hook-Buendel: 266.944 Byte
    // mit 5.251 Maskierungen, 248.412 Byte mit 197 — 18.532 Byte weniger, gleicher
    // Inhalt. Anlass: der Lauf "Mirror skills" brach ab 20.12. bei 267.781 Byte ab
    // (Grenze 262.144, .github/workflows/mirror-skills.yml). Alle Leser des
    // Buendels lesen UTF-8 (Node-ESM, readFileSync 'utf-8', Kotlin Charsets.UTF_8).
    // Unsichtbare Zeichen (ZWNJ, NBSP, Bidi ...) bleiben maskiert, siehe UNSICHTBAR.
    charset: 'utf8',
    legalComments: 'none',
    banner: { js: kopf },
    write: false,
  });
  // Zeilenenden festnageln: sonst meldet der Waechter auf Windows eine Abweichung, die keine ist.
  return ergebnis.outputFiles[0].text
    .replace(/\r\n/g, '\n')
    .replace(UNSICHTBAR, (z) => `\\u${z.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

/** Alle Dateien unter hooks/, nach Pfad relativ zu sdk/mcp. */
export async function erzeugeDateien() {
  return {
    [`${PLUGIN_HOOK_DIR}/${HOOK_BUENDEL}`]: await erzeugeBuendel(),
    [`${PLUGIN_HOOK_DIR}/hooks.json`]: buildPluginHooksJson(),
    [`${PLUGIN_HOOK_DIR}/${SERVER_START}`]: await erzeugeBuendel(START_EINSTIEG, START_KOPF),
  };
}

/** Buendel und Vorlagen fuer einen anderen Einrichtungsweg, nach Pfad relativ zu sdk/mcp. */
function kopien(ordner, buendel) {
  return {
    [`${ordner}/${HOOK_BUENDEL}`]: buendel,
    [`${ordner}/${HOOK_VORLAGE}`]: `${buildAmbientHookVorlage()}\n`,
    [`${ordner}/${SETTINGS_VORLAGE}`]: buildAmbientSettingsVorlage(),
  };
}

/** Die Ressourcen des JetBrains-Plugins. */
export function jetbrainsDateien(buendel) {
  return kopien('../intellij/src/main/resources/hooks', buendel);
}

/** Die Dateien der VS-Code-Erweiterung (kommen mit ins VSIX; die Vorlagen sind zusammen unter 2 KB). */
export function vscodeDateien(buendel) {
  return kopien('../vscode/hooks', buendel);
}

async function main() {
  const soll = await erzeugeDateien();
  const ordner = join(WURZEL, PLUGIN_HOOK_DIR);
  const vorhanden = existsSync(ordner) ? readdirSync(ordner).map((n) => `${PLUGIN_HOOK_DIR}/${n}`) : [];
  const ueberzaehlig = vorhanden.filter((p) => !(p in soll));
  const abweichend = Object.entries(soll)
    .filter(([pfad, inhalt]) => {
      const ziel = join(WURZEL, pfad);
      return !existsSync(ziel) || readFileSync(ziel, 'utf8') !== inhalt;
    })
    .map(([pfad]) => pfad);

  if (process.argv.includes('--pruefen')) {
    if (abweichend.length === 0 && ueberzaehlig.length === 0) {
      process.stdout.write(`${PLUGIN_HOOK_DIR}/ ist auf Stand (${Object.keys(soll).length} Dateien).\n`);
      process.exit(0);
    }
    process.stderr.write(
      `ABWEICHUNG in sdk/mcp/${PLUGIN_HOOK_DIR}/ gegenueber der Quelle:\n`
      + abweichend.map((p) => `  veraltet oder fehlt: ${p}\n`).join('')
      + ueberzaehlig.map((p) => `  nicht erzeugt:       ${p}\n`).join('')
      + '  Beheben: cd sdk/mcp && npm run plugin-hooks:write\n',
    );
    process.exit(1);
  }

  mkdirSync(ordner, { recursive: true });
  for (const [pfad, inhalt] of Object.entries(soll)) writeFileSync(join(WURZEL, pfad), inhalt, 'utf8');
  const buendel = soll[`${PLUGIN_HOOK_DIR}/${HOOK_BUENDEL}`];
  process.stdout.write(
    `${PLUGIN_HOOK_DIR}/: ${abweichend.length} geschrieben, ${Object.keys(soll).length - abweichend.length} unveraendert.`
    + ` Buendel: ${(Buffer.byteLength(buendel) / 1024).toFixed(0)} KB.\n`,
  );
  // Die VS-Code-Erweiterung traegt eine Kopie (sdk/vscode/hooks, siehe buendel-kopieren.mjs).
  // Am 21.10.2026 vergessen (#867): nur sdk/mcp/hooks wurde neu geschrieben, und main war im
  // VS-Code-Job rot. Darum hier gleich mit — der oeffentliche Spiegel hat sdk/vscode nicht.
  // Seit 04.11.2026 dazu die Vorlagen; HookVorlage.test.ts in VS Code vergleicht seine Abschrift damit.
  if (existsSync(join(WURZEL, '..', 'vscode', 'hooks'))) {
    for (const [name, inhalt] of Object.entries(vscodeDateien(buendel))) {
      writeFileSync(join(WURZEL, name), inhalt, 'utf8');
      process.stdout.write(`sdk/${name.slice(3)}: mitgeschrieben.\n`);
    }
  }
  // Das JetBrains-Plugin traegt Buendel und Skript-Vorlage als Ressourcen (04.11.2026). Bis 0.9.7
  // schrieb es eine eigene Abschrift der Skripte und blieb bei v3 stehen (npx je Prompt).
  // Waechter: src/__tests__/plugin-hooks.test.ts und HookVorlageTest.kt im Plugin.
  if (existsSync(join(WURZEL, '..', 'intellij'))) {
    for (const [name, inhalt] of Object.entries(jetbrainsDateien(buendel))) {
      mkdirSync(dirname(join(WURZEL, name)), { recursive: true });
      writeFileSync(join(WURZEL, name), inhalt, 'utf8');
      process.stdout.write(`sdk/${name.slice(3)}: mitgeschrieben.\n`);
    }
  }
  // Nicht loeschen, nur melden: eine fremde Datei dort ist eine Frage, keine Muellabfuhr.
  if (ueberzaehlig.length) {
    process.stderr.write(`Nicht aus der Quelle erzeugt (der Waechter schlaegt an): ${ueberzaehlig.join(', ')}\n`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  main().catch((e) => { process.stderr.write(`${e?.stack ?? e}\n`); process.exit(2); });
}
