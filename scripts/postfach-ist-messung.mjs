#!/usr/bin/env node
/**
 * Ist-Messung fuer Welle B des KI-Postfachs (BAUPLAN-postfach-stufe-3.md, Abschnitt 3):
 * Wie viele inbox:-Topics stehen in den Treffern von 10 Fachfragen und im
 * Briefing von session_start? Die zwei Zahlen sind die Ausgangslage fuer B1/B2.
 *
 * Startet den MCP-Server wie ein Editor (stdio) mit dem Brain aus
 * ~/.cachly/credentials.json bzw. CACHLY_JWT/CACHLY_BRAIN_INSTANCE_ID.
 * smart_recall liest nur. session_start legt wie jeder Sitzungsbeginn einen
 * Startvermerk an; sonst schreibt das Skript nichts.
 *
 *   node scripts/postfach-ist-messung.mjs [--json]
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HIER = dirname(fileURLToPath(import.meta.url));
const PAKET = join(HIER, '..');

/** Fachfragen ohne Bezug zum Postfach: jeder inbox:-Treffer ist Verdraengung. */
export const FACHFRAGEN = [
  'deploy the api to node-1',
  'wireguard tunnel to node-4 whisper',
  'capability drift guard fails in ci',
  'kanzlei migrations run on deploy',
  'vs code extension publish trusted publishing',
  'npm publish token expired',
  'valkey connection timeout in the api',
  'pricing tiers on the landing page',
  'ambient recall hook is slow',
  'dev.to article title formula',
];

/**
 * Postfach-Topics in einer Werkzeugantwort, gleich in welchem Format
 * (smart_recall schreibt `**💡 topic**`, session_start Backticks).
 */
export function postTopicsIn(text) {
  return [...new Set([...String(text).matchAll(/inbox:[a-z0-9][a-z0-9-]{0,31}:[A-Za-z0-9._-]+/g)].map((m) => m[0]))];
}

/** Trefferzahl aus "showing N of M"; 0, wenn die Zeile fehlt. */
export function trefferIn(text) {
  const m = /showing (\d+) of \d+/.exec(String(text));
  return m ? Number(m[1]) : 0;
}

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [join(PAKET, 'node_modules', 'tsx', 'dist', 'cli.mjs'), join(PAKET, 'src', 'index.ts')],
  env: { ...process.env, CACHLY_NO_TELEMETRY: '1', CACHLY_POSTFACH: '0' },
  stderr: 'ignore',
});
const client = new Client({ name: 'postfach-ist-messung', version: '1.0.0' });
await client.connect(transport);

const text = (r) => (r.content ?? []).map((c) => c.text ?? '').join('\n');
const zeilen = [];
let mitPost = 0;
let postGesamt = 0;
for (const frage of FACHFRAGEN) {
  const r = await client.callTool({ name: 'smart_recall', arguments: { query: frage } });
  const antwort = text(r);
  const post = postTopicsIn(antwort);
  if (post.length > 0) mitPost++;
  postGesamt += post.length;
  zeilen.push({ frage, treffer: trefferIn(antwort), post: post.length, postTopics: post });
}
// Neutraler Fokus: ein Postfach-Fokus holt Post in den Abschnitt "Relevant for"
// und misst dann die Frage, nicht die Verdraengung (Fehlmessung vom 03.12.: 9 statt 1).
const start = await client.callTool({ name: 'session_start', arguments: { focus: 'deploy the api to node-1' } });
const briefing = text(start);
const briefingPost = postTopicsIn(briefing);
await client.close();

const ergebnis = { fragen: zeilen.length, fragenMitPost: mitPost, postTopicsGesamt: postGesamt, briefingPost: briefingPost.length, zeilen, briefingPostTopics: briefingPost };
if (process.argv.includes('--json')) {
  console.log(JSON.stringify(ergebnis, null, 2));
} else {
  console.log(`Brain ${String(process.env.CACHLY_BRAIN_INSTANCE_ID || '(aus credentials.json)').slice(0, 8)}`);
  for (const z of zeilen) console.log(`${String(z.post).padStart(2)} Post / ${String(z.treffer).padStart(2)} Treffer · ${z.frage}${z.post ? ` · ${z.postTopics.join(', ')}` : ''}`);
  console.log(`\nFachfragen mit Post: ${mitPost} von ${zeilen.length}; Post-Topics gesamt: ${postGesamt}`);
  console.log(`session_start: ${briefingPost.length} inbox:-Topics im Briefing${briefingPost.length ? ` (${briefingPost.join(', ')})` : ''}`);
}
