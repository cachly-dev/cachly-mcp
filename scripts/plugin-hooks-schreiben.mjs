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
import ts from 'typescript';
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
// Aufruf: node cachly-ambient-einblendung.mjs <Ereignis> [--plugin|--cursor|--copilot|--codex|--gemini|--grok|--antigravity]`;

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

// ── Buendel verkleinern (27.12.2026) ─────────────────────────────────────────
//
// Keine Datei im oeffentlichen Spiegel darf 256 KiB erreichen (mirror-skills.yml, Grenze des
// Verzeichnisses). Das Hook-Buendel lag bei 261.780 von 262.143 Byte. Zwei Schritte, beide
// aendern nichts am Verhalten, bringen zusammen 7.673 Byte:
//
//   1. Alle Module unter src/ gelten als frei von Nebenwirkungen beim Laden (das tun sie:
//      sie definieren nur; einzig der Einstieg startet etwas). Ist von einem Modul nichts
//      mehr in Gebrauch, faellt es ganz weg statt nur zum Teil. Betroffen waren 10 Module des
//      Servers (rolle, raeume, remote-oauth ...), die nur an plattenkopie.ts hingen.
//   2. Jedes node:-Modul wird EINMAL importiert statt je Quelldatei: 8 statt 86 Zeilen.
//   3. Lange Wortlisten werden zu EINER Zeichenkette (verdichteListen), rund 5,6 KB, und wiederholte Woerter darin zu
//      Nummern (mitWortverweisen), 1,6 KB.
//   4. Eine Konstante, die niemand benutzt, faellt weg, auch wenn ihr Wert ein Aufruf ist
//      (`[…].join('\\n')`). esbuild laesst Aufrufe sonst stehen; nach 1. haben sie keine Wirkung. 1,5 KB.

const OHNE_NEBENWIRKUNG = {
  name: 'ohne-nebenwirkung',
  setup(b) {
    b.onResolve({ filter: /^\.{1,2}\// }, async ({ path, importer, resolveDir, kind, pluginData }) => {
      if (pluginData === OHNE_NEBENWIRKUNG) return undefined;
      return { ...await b.resolve(path, { importer, resolveDir, kind, pluginData: OHNE_NEBENWIRKUNG }), sideEffects: false };
    });
  },
};

/** Ab so vielen Eintraegen lohnt sich die Umformung einer Liste. */
const LISTE_AB = 50;

/**
 * Eine Liste einfacher Zeichenketten kostet je Eintrag drei Byte Rahmen (`"…",`), als eine
 * Zeichenkette mit Zeilenumbruechen eines. In den Quellen bleiben die Listen lesbar und kommentiert.
 * Drei Formen: ['a', 'b'], [['a', 'b'], …] und [['a', ['b', 'c']], …]. In der ersten steht ein Schwanz, der
 * schon da war (`部署|deploy|deployment` nach `デプロイ|deploy|deployment`), nur noch als Nummer: `部署~0`.
 * Jede Umformung wird hier sofort ausgewertet und mit dem Original verglichen.
 */
export function verdichteListen(text, name = 'quelle.ts') {
  const wort = (e) => ts.isStringLiteralLike(e) && !/[\n|]/.test(e.text);
  const liste = (e, von) => ts.isArrayLiteralExpression(e) && e.elements.length >= von && e.elements.every(wort);
  const form = (n) => {
    const e = n.elements;
    if (e.every((x) => ts.isStringLiteralLike(x) && !/[\n~]/.test(x.text))) return mitSchwaenzen(e.map((x) => x.text)) ?? [e.map((x) => x.text), ''];
    if (!e.every((x) => ts.isArrayLiteralExpression(x) && x.elements.length === 2 && wort(x.elements[0]))) return null;
    if (e.every((x) => wort(x.elements[1]))) return [e.map((x) => x.elements.map((y) => y.text).join('|')), '.map((z) => z.split("|"))'];
    if (e.every((x) => liste(x.elements[1], 1))) {
      return [e.map((x) => [x.elements[0], ...x.elements[1].elements].map((y) => y.text).join('|')), '.map((z) => { const [a, ...b] = z.split("|"); return [a, b]; })'];
    }
    return null;
  };
  const stellen = [];
  const quelle = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);
  for (const s of quelle.statements) {
    if (!ts.isVariableStatement(s)) continue;
    for (const d of s.declarationList.declarations) {
      const w = d.initializer;
      if (w && (ts.isCallExpression(w) || ts.isNewExpression(w))) stellen.push([w.getStart(), w.getStart(), '/* @__PURE__ */ ']);
    }
  }
  const besuche = (n) => {
    const f = ts.isArrayLiteralExpression(n) && n.elements.length >= LISTE_AB ? form(n) : null;
    if (!f) { ts.forEachChild(n, besuche); return; }
    const neu = `${mitWortverweisen(f[0].join('\n'))}.split("\\n")${f[1]}`;
    const wert = (js) => JSON.stringify(new Function(`return ${js}`)());
    if (wert(neu) !== wert(n.getText())) throw new Error(`plugin-hooks-schreiben: Liste in ${name} liesse sich nicht gleich umformen`);
    stellen.push([n.getStart(), n.getEnd(), neu]);
  };
  besuche(quelle);
  // Von hinten nach vorn, damit die Stellen davor stimmen. Am selben Ort zuerst die Liste, dann die Notiz davor.
  return stellen.sort((a, b) => b[0] - a[0] || b[1] - a[1]).reduce((t, [von, bis, neu]) => t.slice(0, von) + neu + t.slice(bis), text);
}

/** `schluessel|rest`: ein Rest, der schon vorkam, wird zur Nummer seines ersten Vorkommens. null, wenn es nichts bringt. */
function mitSchwaenzen(worte) {
  if (!worte.every((w) => /^[^|]+\|/.test(w))) return null;
  const nummer = new Map();
  const zeilen = worte.map((w) => {
    const [kopf, rest] = [w.slice(0, w.indexOf('|')), w.slice(w.indexOf('|'))];
    if (nummer.has(rest)) return `${kopf}~${nummer.get(rest).toString(36)}`;
    nummer.set(rest, nummer.size);
    return w;
  });
  return [zeilen, '.map(((r) => (z) => { const [k, n] = z.split("~"); return n ? k + r[parseInt(n, 36)] : (r.push(z.slice(z.indexOf("|"))), z); })([]))'];
}

/**
 * Der Text als Ausdruck; ein Wort, das darin schon vorkam, steht nur noch als Nummer seines ersten Vorkommens (`#2f`).
 * Bringt es weniger als sein Entpacker kostet, bleibt der Text, wie er ist. Gemessen an den Suchwoertern: 1,6 KB.
 */
function mitWortverweisen(text) {
  const roh = JSON.stringify(text);
  if (text.includes('#')) return roh;
  const nummer = new Map();
  let n = 0;
  const kurz = text.replace(/[^|\n~]+/g, (w) => {
    const verweis = nummer.has(w) ? `#${nummer.get(w).toString(36)}` : w;
    if (Buffer.byteLength(verweis) < Buffer.byteLength(w)) return verweis;
    if (!nummer.has(w)) nummer.set(w, n);
    n++; // der Entpacker zaehlt jedes ausgeschriebene Wort
    return w;
  });
  const neu = `${JSON.stringify(kurz)}.replace(/[^|\\n~]+/g, ((w) => (x) => (x[0] === "#" ? w[parseInt(x.slice(1), 36)] : (w.push(x), x)))([]))`;
  return Buffer.byteLength(neu) < Buffer.byteLength(roh) - 50 ? neu : roh;
}

const LISTEN_VERDICHTEN = {
  name: 'listen-verdichten',
  setup(b) {
    b.onLoad({ filter: /[\\/]src[\\/].*\.ts$/ }, ({ path }) => ({ contents: verdichteListen(readFileSync(path, 'utf8'), path), loader: 'ts' }));
  },
};

const FEHLT = '__node_import_fehlt__';

/**
 * `gebraucht`: node:-Modul -> die Namen, die das Buendel wirklich benutzt (aus dem ersten Lauf).
 * `importiert`: alle Namen, die eine Quelldatei von dort holt. Die uebrigen bekommen einen
 * Platzhalter, damit esbuild aufloesen kann; er faellt weg, weil ihn niemand benutzt. Bliebe doch
 * einer stehen, bricht erzeugeBuendel ab. Die Liste kommt aus den Quellen, nicht aus Node selbst:
 * Node 24 kennt mehr Namen als 22, und das Buendel waere je Version ein anderes.
 */
const nodeEinmal = (gebraucht, importiert) => ({
  name: 'node-einmal',
  setup(b) {
    b.onResolve({ filter: /^node:/ }, ({ path, namespace }) => (
      namespace === 'node-einmal' || !gebraucht.has(path)
        ? { path, external: true, sideEffects: false }
        : { path, namespace: 'node-einmal', sideEffects: false }));
    b.onLoad({ filter: /.*/, namespace: 'node-einmal' }, ({ path }) => {
      const namen = [...gebraucht.get(path)].sort();
      const rest = [...(importiert.get(path) ?? [])].filter((n) => !gebraucht.get(path).has(n)).sort();
      return { contents: [`export { ${namen.join(', ')} } from '${path}';`, ...rest.map((n) => `export const ${n} = '${FEHLT}';`)].join('\n') };
    });
  },
});

/** node:-Modul -> importierte Namen (vor `as`), aus einem oder mehreren Texten. */
function nodeNamen(texte) {
  const je = new Map();
  for (const text of texte) {
    for (const [, namen, modul] of text.matchAll(/import\s*\{([^}]*)\}\s*from\s*["'](node:[\w/]+)["']/g)) {
      const menge = je.get(modul) ?? new Set();
      for (const n of namen.split(',')) menge.add(n.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0]);
      menge.delete('');
      je.set(modul, menge);
    }
  }
  return je;
}

/** Das Buendel als Text. */
export async function erzeugeBuendel(einstieg = EINSTIEG, kopf = KOPF) {
  const erst = await buendle(einstieg, kopf, [OHNE_NEBENWIRKUNG, LISTEN_VERDICHTEN]);
  const quellen = erst.quellen.map((q) => readFileSync(join(WURZEL, q), 'utf8'));
  const { js } = await buendle(einstieg, kopf, [OHNE_NEBENWIRKUNG, LISTEN_VERDICHTEN, nodeEinmal(nodeNamen([erst.js]), nodeNamen(quellen))]);
  if (js.includes(FEHLT)) throw new Error('plugin-hooks-schreiben: ein node:-Import fehlt im Buendel (nodeEinmal)');
  return js;
}

async function buendle(einstieg, kopf, plugins) {
  const ergebnis = await build({
    entryPoints: [einstieg],
    absWorkingDir: WURZEL,
    plugins,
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
    metafile: true,
  });
  return {
    // Zeilenenden festnageln: sonst meldet der Waechter auf Windows eine Abweichung, die keine ist.
    js: ergebnis.outputFiles[0].text
      .replace(/\r\n/g, '\n')
      .replace(UNSICHTBAR, (z) => `\\u${z.charCodeAt(0).toString(16).padStart(4, '0')}`),
    quellen: Object.keys(ergebnis.metafile.inputs).filter((q) => /\.[cm]?[jt]s$/.test(q)),
  };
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
