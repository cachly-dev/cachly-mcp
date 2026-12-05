#!/usr/bin/env node
/**
 * ══ Startprobe des fertigen Pakets ═════════════════════════════════════════
 *
 * Prueft das Paket so, wie ein Nutzer es bekommt: `npm pack`, Installation in
 * einen leeren Ordner mit leerem npm-Zwischenspeicher, dann Start des Servers.
 *
 * Anlass (05.12.2026): `npx -y @cachly-dev/mcp-server@latest` brauchte beim
 * ersten Start 43,2 s, weil npx 99 Pakete anlegte. Claude Code wartet 30 s,
 * Codex ohne Angabe 10 s — cachly fehlte beim ersten Start ganz.
 * scripts/abhaengigkeiten-einbauen.mjs baut die Fremdpakete seitdem ein.
 * Diese Probe haelt fest, dass es so bleibt:
 *
 *   1. Nach der Installation liegt GENAU 1 Paket in node_modules.
 *   2. Der Server antwortet auf `initialize` in hoechstens GRENZE_MS.
 *   3. `tools/list` liefert Werkzeuge (der ganze Importbaum laeuft).
 *   4. Mit CACHLY_TEST_VALKEY_URL: das eingebaute ioredis antwortet auf PING.
 *
 * Voraussetzung: `npm run build` ist gelaufen.
 * Aufruf: npm run startprobe
 */

import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, mkdirSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PAKET = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/** Codex wartet ohne Angabe 10 s auf den Start eines MCP-Servers (editor-mcp-eintrag.ts). */
const GRENZE_MS = 10_000;
const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm';

const fehler = [];
const ordner = mkdtempSync(join(tmpdir(), 'cachly-startprobe-'));
const heim = join(ordner, 'heim');
const cache = join(ordner, 'npm-cache');
const ziel = join(ordner, 'ziel');
for (const o of [heim, cache, ziel]) mkdirSync(o, { recursive: true });
// Ohne eigenes package.json sucht npm aufwaerts nach einem Projekt und
// installiert dort (05.12.2026: ERESOLVE aus einem fremden package.json ueber %TEMP%).
writeFileSync(join(ziel, 'package.json'), '{ "name": "cachly-startprobe", "private": true }\n');

const npm = (args, cwd) => execFileSync(NPM, args, {
  cwd,
  encoding: 'utf8',
  shell: process.platform === 'win32',
  env: { ...process.env, npm_config_cache: cache, npm_config_update_notifier: 'false', npm_config_fund: 'false', npm_config_audit: 'false' },
});

try {
  // ── 1. Packen und in einen leeren Ordner installieren ────────────────────
  if (!existsSync(join(PAKET, 'dist', 'vendor'))) throw new Error('dist/vendor fehlt: erst `npm run build`.');
  const tgzName = npm(['pack', '--silent', '--pack-destination', ordner], PAKET).trim().split('\n').pop();
  const t0 = Date.now();
  npm(['install', '--no-save', '--loglevel=error', join(ordner, tgzName)], ziel);
  const installMs = Date.now() - t0;

  const nm = join(ziel, 'node_modules');
  const pakete = readdirSync(nm)
    .filter((n) => !n.startsWith('.'))
    .flatMap((n) => (n.startsWith('@') ? readdirSync(join(nm, n)).map((m) => `${n}/${m}`) : [n]));
  if (pakete.length !== 1 || pakete[0] !== '@cachly-dev/mcp-server') {
    fehler.push(`node_modules hat ${pakete.length} Pakete statt 1: ${pakete.slice(0, 12).join(', ')}${pakete.length > 12 ? ' …' : ''}`);
  }

  // ── 2. + 3. Starten, initialize, tools/list ──────────────────────────────
  const einstieg = join(nm, '@cachly-dev', 'mcp-server', 'dist', 'src', 'index.js');
  const env = {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    TEMP: process.env.TEMP,
    TMP: process.env.TMP,
    HOME: heim,
    USERPROFILE: heim,
    APPDATA: join(heim, 'AppData', 'Roaming'),
    LOCALAPPDATA: join(heim, 'AppData', 'Local'),
    CACHLY_NO_TELEMETRY: '1',
  };
  const start = Date.now();
  const kind = spawn(process.execPath, [einstieg], { cwd: ziel, env, stdio: ['pipe', 'pipe', 'pipe'] });
  const antworten = new Map();
  let puffer = '';
  let stderr = '';
  kind.stderr.on('data', (d) => { stderr += d; });
  kind.stdout.on('data', (d) => {
    puffer += d;
    let i;
    while ((i = puffer.indexOf('\n')) >= 0) {
      const zeile = puffer.slice(0, i).trim();
      puffer = puffer.slice(i + 1);
      if (!zeile) continue;
      try {
        const m = JSON.parse(zeile);
        if (m.id !== undefined) antworten.set(m.id, { m, ms: Date.now() - start });
      } catch { /* keine JSON-Zeile */ }
    }
  });
  const sende = (m) => kind.stdin.write(`${JSON.stringify(m)}\n`);
  const warte = (id, ms) => new Promise((res) => {
    const bis = Date.now() + ms;
    const t = setInterval(() => {
      if (antworten.has(id) || Date.now() > bis || kind.exitCode !== null) { clearInterval(t); res(antworten.get(id)); }
    }, 20);
  });

  sende({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'startprobe', version: '1' } } });
  const init = await warte(1, 30_000);
  let werkzeuge = 0;
  let initMs = null;
  if (!init) {
    fehler.push(`keine Antwort auf initialize in 30 s (Exit ${kind.exitCode}). stderr: ${stderr.slice(-600)}`);
  } else {
    initMs = init.ms;
    if (init.m.error) fehler.push(`initialize mit Fehler: ${JSON.stringify(init.m.error)}`);
    if (init.ms > GRENZE_MS) fehler.push(`initialize nach ${init.ms} ms, Grenze ${GRENZE_MS} ms`);
    sende({ jsonrpc: '2.0', method: 'notifications/initialized' });
    sende({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    const liste = await warte(2, 30_000);
    werkzeuge = liste?.m?.result?.tools?.length ?? 0;
    if (!werkzeuge) fehler.push(`tools/list ohne Werkzeuge: ${JSON.stringify(liste?.m ?? null).slice(0, 300)}`);
  }
  kind.kill();

  // ── 4. Das eingebaute ioredis gegen einen echten Valkey ──────────────────
  let ping = 'uebersprungen (CACHLY_TEST_VALKEY_URL fehlt)';
  if (process.env.CACHLY_TEST_VALKEY_URL) {
    const { Redis } = await import(pathToFileURL(join(nm, '@cachly-dev', 'mcp-server', 'dist', 'vendor', 'ioredis.js')).href);
    const r = new Redis(process.env.CACHLY_TEST_VALKEY_URL, { lazyConnect: true, maxRetriesPerRequest: 1 });
    try {
      await r.connect();
      ping = await r.ping();
      if (ping !== 'PONG') fehler.push(`Valkey PING ergab ${ping}`);
    } catch (e) {
      fehler.push(`Valkey ueber das eingebaute ioredis: ${e.message}`);
    } finally {
      r.disconnect();
    }
  }

  console.log(`[startprobe] ${tgzName}: Installation ${installMs} ms, ${pakete.length} Paket(e), initialize ${initMs ?? '-'} ms (Grenze ${GRENZE_MS}), ${werkzeuge} Werkzeuge, Valkey ${ping}`);
} catch (e) {
  fehler.push(e.stderr ? `${e.message}\n${e.stderr}` : e.message);
} finally {
  rmSync(ordner, { recursive: true, force: true });
}

if (fehler.length) {
  for (const f of fehler) console.error(`[startprobe] FEHLER: ${f}`);
  process.exit(1);
}
