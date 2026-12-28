/**
 * Was ein Befehl zur Laufzeit neben seinem Code liest, liegt auch im Paket (Kaltstart-Audit, 28.12.2026).
 *
 * `npx @cachly-dev/mcp-server bench` steht in der Hilfe und braucht kein Konto. Es brach in jeder veroeffentlichten
 * Fassung mit ENOENT ab: tsc nimmt nur Quelltext mit, `files` nur *.js, und die Tests lesen src/. Geprueft wird hier
 * die Regel; dass `bench` im gepackten Paket laeuft, prueft bench/coldstart-qa (T5).
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';

const WURZEL = resolve(__dirname, '..', '..');
const lies = (datei: string) => readFileSync(join(WURZEL, datei), 'utf8');

it('jede Beilage gibt es, das Paket nimmt sie mit, und der Bau legt sie nach dist', () => {
  const bau = lies('scripts/paket-schliessen.mjs');
  const beilagen = [...(/const BEILAGEN = \[([^\]]*)\]/.exec(bau)?.[1] ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1]!);
  const { files } = JSON.parse(lies('package.json')) as { files: string[] };
  expect(beilagen.length).toBeGreaterThan(0);
  for (const b of beilagen) {
    expect(existsSync(join(WURZEL, b)), b).toBe(true);
    expect(files, 'fehlt in "files": npm packt sie nicht ein').toContain(`dist/${b}`);
  }
  expect(files.filter((f) => /\.json$/.test(f) && f.startsWith('dist/')).sort()).toEqual(beilagen.map((b) => `dist/${b}`).sort());
});

it('jede JSON-Datei, die ein Befehl neben seinem Code sucht, ist eine Beilage', () => {
  // Befehle stehen in src/ selbst; src/bench/*.ts sind Werkzeuge dieses Repos und laufen aus dem Quelltext.
  const quellen = readdirSync(join(WURZEL, 'src')).filter((d) => d.endsWith('.ts') && !d.endsWith('.test.ts'));
  const gesucht = quellen.flatMap((d) => [...lies(`src/${d}`).matchAll(/_?\w*\(here((?:, '[^']+')+)\)/g)].map((m) => [...m[1]!.matchAll(/'([^']+)'/g)].map((t) => t[1]).join('/')))
    .filter((p) => p.endsWith('.json'));
  expect(gesucht).toContain('bench/external/sample-corpus.json');
  for (const p of gesucht) expect(lies('scripts/paket-schliessen.mjs')).toContain(`'src/${p}'`);
});
