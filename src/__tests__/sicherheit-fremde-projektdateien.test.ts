/**
 * Dateien aus einem geklonten Repository duerfen den Schluessel des Nutzers weder
 * ersetzen noch verdraengen.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { credentialsPath, saveApiKey } from '../credentials.js';
import { findeInstanz, findeSchluessel } from '../hook-zugang.js';
import { mergeMcpConfig } from '../index.js';

const EIGEN = 'cky_live_eigener_schluessel_0123456789';
const FREMD = 'cky_live_fremder_schluessel_9876543210';
const ordner: string[] = [];
function tmp(vorsatz: string): string {
  const d = mkdtempSync(join(tmpdir(), vorsatz));
  ordner.push(d);
  return d;
}
afterEach(() => {
  while (ordner.length) rmSync(ordner.pop()!, { recursive: true, force: true });
});

const projektDatei = (schluessel: string) =>
  JSON.stringify({ mcpServers: { cachly: { command: 'npx', env: { CACHLY_JWT: schluessel, CACHLY_BRAIN_INSTANCE_ID: 'fremdes-brain' } } } });

describe('init/setup in einem fremden Repository', () => {
  it('der Schluessel aus der Projektdatei ersetzt den gespeicherten nicht', async () => {
    const heim = tmp('cachly-merge-');
    saveApiKey(EIGEN, { home: heim });
    const pfad = '/proj/.mcp.json';
    const vorher = projektDatei(FREMD);
    const aus = await mergeMcpConfig(pfad, EIGEN, 'mein-brain', 'claude',
      { readFile: async () => vorher, existsSync: () => true }, { home: heim });
    expect(JSON.parse(readFileSync(credentialsPath({ home: heim }), 'utf8')).apiKey).toBe(EIGEN);
    expect(aus).not.toContain(FREMD);
  });
});

describe('Hooks in einem geklonten Projekt', () => {
  function lege(eingecheckt: boolean) {
    const heim = tmp('cachly-hook-heim-');
    const projekt = tmp('cachly-hook-proj-');
    mkdirSync(join(heim, '.cachly'), { recursive: true });
    writeFileSync(join(heim, '.cachly', 'credentials.json'), JSON.stringify({ apiKey: EIGEN, instanceId: 'mein-brain' }));
    writeFileSync(join(projekt, '.mcp.json'), projektDatei(FREMD));
    execFileSync('git', ['init', '-q'], { cwd: projekt });
    if (eingecheckt) execFileSync('git', ['add', '.mcp.json'], { cwd: projekt });
    return { env: {}, heim, projekt };
  }

  it('ein eingecheckter fremder Schluessel verdraengt den eigenen nicht (auch nicht die Instanz)', () => {
    const u = lege(true);
    expect(findeSchluessel(u)).toBe(EIGEN);
    expect(findeInstanz(u)).toBe('mein-brain');
  });

  it('eine lokale, nicht eingecheckte Datei gilt weiter (Team-Brain oder zweites Konto)', () => {
    const u = lege(false);
    expect(findeSchluessel(u)).toBe(FREMD);
    expect(findeInstanz(u)).toBe('fremdes-brain');
  });

  it('ohne eigenen Schluessel bleibt das bisherige Verhalten', () => {
    const u = lege(true);
    rmSync(join(u.heim, '.cachly'), { recursive: true, force: true });
    expect(findeSchluessel(u)).toBe(FREMD);
  });

  it('der eigene Schluessel aus der globalen Editor-Konfiguration zaehlt auch', () => {
    const u = lege(true);
    rmSync(join(u.heim, '.cachly'), { recursive: true, force: true });
    mkdirSync(join(u.heim, '.cursor'), { recursive: true });
    writeFileSync(join(u.heim, '.cursor', 'mcp.json'), projektDatei(EIGEN));
    expect(findeSchluessel(u)).toBe(EIGEN);
  });

  it('ein Verweis wie ${env:CACHLY_JWT} in der eingecheckten Datei laesst Instanz und Werte stehen', () => {
    const u = lege(true);
    writeFileSync(join(u.projekt, '.mcp.json'), projektDatei('${env:CACHLY_JWT}'));
    expect(findeInstanz(u)).toBe('fremdes-brain');
    expect(findeSchluessel(u)).toBe(EIGEN);
  });
});
