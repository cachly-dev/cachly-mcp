#!/usr/bin/env node
/**
 * ══ Fremdpakete ins Paket einbauen ═════════════════════════════════════════
 *
 * ── Der Anlass, gemessen am 05.12.2026 ────────────────────────────────────
 *
 * `npx -y @cachly-dev/mcp-server@latest` mit leerem npm-Zwischenspeicher
 * (Windows 11, 0.14.8): 43,2 s bis zur Antwort auf `initialize`. Danach
 * 7,4 bis 8,9 s je Start. npx legte dafuer 99 Pakete mit 28 MB an.
 *
 * Claude Code wartet 30 s auf einen MCP-Server (MCP_TIMEOUT), Codex ohne
 * Angabe 10 s. Beim ersten Start fehlte cachly also ganz — gefunden im
 * Uebergabe-Experiment (bench/engineering-memory-bench/handoff, Probe
 * "cachly MCP": 42 s). Der Nutzer sieht nur: keine cachly-Werkzeuge.
 *
 * Die 99 Pakete kommen aus genau zwei Abhaengigkeiten:
 * `@modelcontextprotocol/sdk` (zieht express, zod, ajv u. a.) und `ioredis`.
 * Gebraucht werden davon fuenf Einstiege.
 *
 * `yaml` (14.12.2026, ISC, ohne eigene Abhaengigkeiten) liest die config.yaml
 * von Hermes Agent (src/hermes.ts) und wird ebenso eingebaut.
 *
 * ── Was dieses Skript tut ────────────────────────────────────────────────
 *
 * 1. Es sucht in dist/ jeden Import eines Fremdpakets (esbuild liest die
 *    Dateien, kein Textmuster: Zeichenketten und Kommentare zaehlen nicht).
 * 2. Es buendelt NUR diese Fremdpakete nach dist/vendor/, ein Einstieg je
 *    Import, gemeinsame Teile in geteilten Stuecken (eine Instanz je Klasse).
 * 3. Es schreibt in dist/ die Importe auf die Dateien in dist/vendor/ um.
 * 4. Es legt die Lizenztexte der eingebauten Pakete daneben.
 *
 * Der EIGENE Code bleibt Datei fuer Datei, wie tsc ihn erzeugt
 * (paket-schliessen.mjs erklaert, warum er nicht gebuendelt wird: 57
 * dynamische Importe). Darum hat das Paket danach keine `dependencies` mehr
 * (package.json fuehrt sie unter devDependencies), und npx laedt 1 Paket.
 *
 * ── Waechter ─────────────────────────────────────────────────────────────
 *
 * Nach dem Umschreiben liest das Skript dist/ ein zweites Mal. Bleibt ein
 * Import eines Fremdpakets uebrig, endet es mit Exit 1. Ein neues Paket in
 * `dependencies` faellt damit im Bau auf, nicht erst beim Nutzer.
 *
 * Aufruf: node scripts/abhaengigkeiten-einbauen.mjs   (laeuft im build nach tsc)
 */

import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const PAKET = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(PAKET, 'dist');
const VENDOR = join(DIST, 'vendor');
const EINGEBAUT = new Set(['@modelcontextprotocol/sdk', 'ioredis', 'yaml']);
const KERN = new Set(builtinModules);

const istKern = (s) => s.startsWith('node:') || KERN.has(s) || KERN.has(s.split('/')[0]);
const istRelativ = (s) => s.startsWith('.') || s.startsWith('/') || /^[A-Za-z]:[\\/]/.test(s) || s.startsWith('file:');
/** `@a/b/c.js` -> `@a/b`, `x/y` -> `x`. */
const paketName = (s) => (s.startsWith('@') ? s.split('/').slice(0, 2) : s.split('/').slice(0, 1)).join('/');
/** Dateiname in dist/vendor: `@modelcontextprotocol/sdk/types.js` -> `modelcontextprotocol-sdk-types`. */
const vendorName = (s) => s.replace(/^@/, '').replace(/\.js$/, '').replace(/[^A-Za-z0-9]+/g, '-');

function jsDateien(ordner) {
  const aus = [];
  for (const name of readdirSync(ordner)) {
    const pfad = join(ordner, name);
    if (statSync(pfad).isDirectory()) {
      if (pfad !== VENDOR) aus.push(...jsDateien(pfad));
    } else if (pfad.endsWith('.js')) aus.push(pfad);
  }
  return aus;
}

/**
 * Alle Importe, die keine Kernmodule und nicht relativ sind, je Datei.
 * esbuild parst jede Datei; jeder Import wird als extern markiert, also
 * laedt esbuild nichts nach und schreibt nichts.
 */
async function fremdImporte(dateien) {
  const funde = new Map(); // datei -> Map(spezifizierer -> anzahl)
  await build({
    entryPoints: dateien,
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    logLevel: 'silent',
    outdir: join(PAKET, '.einbau-scan'),
    plugins: [{
      name: 'importe-zaehlen',
      setup(b) {
        b.onResolve({ filter: /.*/ }, (a) => {
          if (a.kind === 'entry-point') return undefined;
          if (!istRelativ(a.path) && !istKern(a.path)) {
            const m = funde.get(a.importer) ?? new Map();
            m.set(a.path, (m.get(a.path) ?? 0) + 1);
            funde.set(a.importer, m);
          }
          return { path: a.path, external: true };
        });
      },
    }],
  });
  return funde;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

// ── 1. Lesen ───────────────────────────────────────────────────────────────
if (!existsSync(DIST)) {
  console.error('[einbau] FEHLER: dist/ fehlt. Erst tsc laufen lassen.');
  process.exit(1);
}
rmSync(VENDOR, { recursive: true, force: true });
const dateien = jsDateien(DIST);
const funde = await fremdImporte(dateien);
const spezifizierer = [...new Set([...funde.values()].flatMap((m) => [...m.keys()]))].sort();

const fremd = spezifizierer.filter((s) => !EINGEBAUT.has(paketName(s)));
if (fremd.length > 0) {
  console.error(`[einbau] FEHLER: Import von Paketen, die nicht eingebaut werden: ${fremd.join(', ')}`);
  console.error('[einbau] Entweder in EINGEBAUT aufnehmen (scripts/abhaengigkeiten-einbauen.mjs) oder den Import entfernen.');
  process.exit(1);
}

// ── 2. Buendeln ────────────────────────────────────────────────────────────
// Jeder Einstieg nennt seine Exporte ausdruecklich. `export *` reicht bei
// CommonJS-Paketen (ioredis) nicht: esbuild kennt deren Namen zur Bauzeit
// nicht, und `import { Redis }` faende in der Ausgabe keinen Export.
const eingaenge = {};
for (const s of spezifizierer) {
  const ns = await import(import.meta.resolve(s));
  const namen = Object.keys(ns).filter((n) => /^[A-Za-z_$][\w$]*$/.test(n) && n !== 'default' && n !== '__esModule');
  eingaenge[vendorName(s)] = [
    namen.length ? `export { ${namen.join(', ')} } from ${JSON.stringify(s)};` : '',
    'default' in ns ? `export { default } from ${JSON.stringify(s)};` : '',
  ].join('\n');
}

const ergebnis = await build({
  entryPoints: Object.keys(eingaenge).map((name) => ({ in: `eingang:${name}`, out: name })),
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  outdir: VENDOR,
  chunkNames: 'stueck-[hash]',
  minify: true,
  legalComments: 'none',
  metafile: true,
  logLevel: 'warning',
  // CommonJS im Buendel ruft require('net') usw. In ESM gibt es kein require.
  banner: { js: "import{createRequire as __cachlyRequire}from'node:module';const require=__cachlyRequire(import.meta.url);" },
  plugins: [{
    name: 'eingang',
    setup(b) {
      b.onResolve({ filter: /^eingang:/ }, (a) => ({ path: a.path.slice('eingang:'.length), namespace: 'eingang' }));
      b.onLoad({ filter: /.*/, namespace: 'eingang' }, (a) => ({ contents: eingaenge[a.path], resolveDir: PAKET, loader: 'js' }));
    },
  }],
});

// ── 3. Umschreiben ─────────────────────────────────────────────────────────
let umgeschrieben = 0;
for (const [datei, specs] of funde) {
  let text = readFileSync(datei, 'utf8');
  for (const [s, anzahl] of specs) {
    let ziel = relative(dirname(datei), join(VENDOR, `${vendorName(s)}.js`)).split(sep).join('/');
    if (!ziel.startsWith('.')) ziel = `./${ziel}`;
    const muster = new RegExp(String.raw`(\bfrom\s*|\bimport\s*\(\s*|\bimport\s*)(['"])${escapeRe(s)}\2`, 'g');
    let treffer = 0;
    text = text.replace(muster, (_, vor, q) => { treffer++; return `${vor}${q}${ziel}${q}`; });
    if (treffer !== anzahl) {
      console.error(`[einbau] FEHLER: ${relative(PAKET, datei)} importiert ${s} ${anzahl}x, umgeschrieben ${treffer}x.`);
      process.exit(1);
    }
    umgeschrieben += treffer;
  }
  writeFileSync(datei, text, 'utf8');
}

// ── 4. Lizenzen ────────────────────────────────────────────────────────────
// Die eingebauten Pakete stehen unter MIT, ISC, BSD u. a. Wer ihren Code
// weitergibt, gibt den Lizenztext mit.
const paketOrdner = new Set();
for (const eingabe of Object.keys(ergebnis.metafile.inputs)) {
  const m = eingabe.replace(/\\/g, '/').match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//);
  if (m) paketOrdner.add(m[1]);
}
const lizenzen = [...paketOrdner].sort().map((ordner) => {
  const voll = resolve(PAKET, ordner);
  const pkg = JSON.parse(readFileSync(join(voll, 'package.json'), 'utf8'));
  const datei = readdirSync(voll).find((n) => /^(licen[cs]e|copying)(\..*)?$/i.test(n));
  const text = datei ? readFileSync(join(voll, datei), 'utf8').trim() : `(kein Lizenztext im Paket; Lizenz laut package.json: ${pkg.license ?? 'unbekannt'})`;
  return `${pkg.name}@${pkg.version} (${pkg.license ?? 'unbekannt'})\n\n${text}`;
});
writeFileSync(join(VENDOR, 'THIRD-PARTY-LICENSES.txt'), `${lizenzen.join(`\n\n${'-'.repeat(72)}\n\n`)}\n`, 'utf8');

// ── 5. Waechter ────────────────────────────────────────────────────────────
const rest = await fremdImporte(jsDateien(DIST));
if (rest.size > 0) {
  for (const [datei, specs] of rest) console.error(`[einbau] FEHLER: ${relative(PAKET, datei)} importiert noch ${[...specs.keys()].join(', ')}`);
  process.exit(1);
}
const vendorDateien = readdirSync(VENDOR).filter((n) => n.endsWith('.js'));
const kb = vendorDateien.reduce((s, n) => s + statSync(join(VENDOR, n)).size, 0) / 1024;
console.log(`[einbau] ${spezifizierer.length} Einstiege aus ${paketOrdner.size} Paketen nach dist/vendor (${vendorDateien.length} Dateien, ${kb.toFixed(0)} kB), ${umgeschrieben} Importe umgeschrieben.`);
