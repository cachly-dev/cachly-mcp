#!/usr/bin/env node
/**
 * Misst, was das KI-Postfach den Prompt-Hook kostet (Abnahme A3, 03.12.2026).
 *
 *   node sdk/mcp/scripts/postfach-messen.mjs --instanz <brain-id> --ordner <projekt> [--runden 20]
 *
 * Startet das gebaute Buendel (hooks/cachly-ambient-einblendung.mjs) als
 * Prozess, wie Claude Code es tut, abwechselnd mit Postfach AUS
 * (CACHLY_POSTFACH=0) und AN. Im Arm AN wird vor jedem Lauf die Pause im
 * Gelesen-Zeiger geloescht: jeder Lauf fragt den Server wirklich. Das ist die
 * strengere Messung; im Betrieb fragt der Hook hoechstens alle 15 s.
 *
 * Gemessen wird ohne Postfach-Treffer: ein Vorlauf im Arm AN stellt alles
 * Vorhandene zu, danach ist das Postfach leer.
 *
 * Den Zugang findet der Hook selbst (Umgebung oder .mcp.json im --ordner).
 * Kein Schluessel als Parameter. Telemetrie ist fuer die Messlaeufe aus.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const arg = (name, vorgabe) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : vorgabe;
};

const instanz = arg('instanz', process.env.CACHLY_BRAIN_INSTANCE_ID || '');
const ordner = resolve(arg('ordner', process.cwd()));
const runden = Number(arg('runden', '20'));
const buendel = resolve(arg('hook', join(dirname(fileURLToPath(import.meta.url)), '..', 'hooks', 'cachly-ambient-einblendung.mjs')));
const prompt = arg('prompt', 'wie rolle ich die api auf node-1 aus');
if (!instanz) {
  console.error('--instanz <brain-id> fehlt (oder CACHLY_BRAIN_INSTANCE_ID setzen)');
  process.exit(2);
}

const zeiger = join(tmpdir(), `cachly-postfach-${createHash('sha1').update(instanz).digest('hex').slice(0, 12)}-claude.json`);

function pauseLoeschen() {
  if (!existsSync(zeiger)) return;
  const z = JSON.parse(readFileSync(zeiger, 'utf8'));
  z.naechsterAbruf = 0;
  writeFileSync(zeiger, JSON.stringify(z), { mode: 0o600 });
}

function lauf(an) {
  if (an) pauseLoeschen();
  const eingabe = JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt, session_id: 'postfach-messen', cwd: ordner });
  const start = process.hrtime.bigint();
  const r = spawnSync(process.execPath, [buendel, 'UserPromptSubmit'], {
    input: eingabe,
    cwd: ordner,
    encoding: 'utf8',
    env: { ...process.env, CACHLY_POSTFACH: an ? '1' : '0', CACHLY_NO_TELEMETRY: '1' },
    timeout: 15_000,
  });
  const ms = Number(process.hrtime.bigint() - start) / 1e6;
  // Gescheitert (Frist, Netz, Server): der Zeiger traegt dann die Fehlerpause (60 s) statt 15 s.
  // Ohne diese Zaehlung sah am 03.12. ein Lauf mit abgebrochenem Abruf aus wie einer ohne Post.
  let gescheitert = false;
  if (an && existsSync(zeiger)) {
    const z = JSON.parse(readFileSync(zeiger, 'utf8'));
    gescheitert = z.naechsterAbruf - Date.now() > 30_000;
  }
  return { ms, post: (r.stdout || '').includes('📬'), ok: r.status === 0, gescheitert };
}

const median = (l) => {
  const s = [...l].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const p90 = (l) => [...l].sort((a, b) => a - b)[Math.min(l.length - 1, Math.floor(l.length * 0.9))];

const vorlauf = lauf(true);
console.log(`Vorlauf (stellt Vorhandenes zu): ${vorlauf.ms.toFixed(0)} ms, Block: ${vorlauf.post ? 'ja' : 'nein'}${vorlauf.gescheitert ? ', ABRUF GESCHEITERT' : ''}`);

const aus = [];
const an = [];
let treffer = 0;
let gescheitert = 0;
for (let i = 0; i < runden; i++) {
  aus.push(lauf(false).ms);
  const r = lauf(true);
  an.push(r.ms);
  if (r.post) treffer++;
  if (r.gescheitert) gescheitert++;
}

console.log(`Runden je Arm: ${runden}, Buendel: ${buendel}`);
console.log(`AUS  Median ${median(aus).toFixed(0)} ms, p90 ${p90(aus).toFixed(0)} ms`);
console.log(`AN   Median ${median(an).toFixed(0)} ms, p90 ${p90(an).toFixed(0)} ms (Treffer: ${treffer}, Abruf gescheitert: ${gescheitert} von ${runden})`);
console.log(`Mehrkosten Median: ${(median(an) - median(aus)).toFixed(0)} ms (Grenze A3: 300 ms), hoechster Lauf: ${Math.max(...an, ...aus).toFixed(0)} ms (Grenze 10.000 ms)`);
