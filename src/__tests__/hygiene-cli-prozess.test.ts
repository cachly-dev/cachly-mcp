import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * `hygiene` steht in der GitHub-Action und in der GitLab-Vorlage, gab es aber nicht.
 * Ohne Terminal startete statt dessen der Server, las das Ende der Eingabe und endete
 * mit 0: der woechentliche Lauf war gruen und hatte nie etwas getan (24.12.2026).
 */
const hier = dirname(fileURLToPath(import.meta.url));
const einstieg = join(hier, '..', 'index.ts');
const tsxCli = createRequire(import.meta.url).resolve('tsx/cli');
const INSTANZ = '11111111-2222-3333-4444-555555555555';
let heim = '';
afterEach(() => { if (heim) rmSync(heim, { recursive: true, force: true }); });

function lauf(args: string[], extra: Record<string, string> = {}): { code: number | null; aus: string } {
  heim = mkdtempSync(join(tmpdir(), 'cachly-hygiene-'));
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^CACHLY_/.test(k)) env[k] = v;
  const r = spawnSync(process.execPath, [tsxCli, einstieg, 'hygiene', ...args], {
    cwd: heim, input: '', encoding: 'utf8', timeout: 45_000,
    env: { ...env, HOME: heim, USERPROFILE: heim, APPDATA: heim, CACHLY_API_URL: 'http://127.0.0.1:9', CACHLY_NO_TELEMETRY: '1', CACHLY_UPDATE_CHECK: 'false', ...extra },
  });
  return { code: r.status, aus: `${r.stdout}${r.stderr}` };
}

describe('mcp-server hygiene (echter Prozess)', () => {
  it('ohne Schluessel: Exit 1 und der naechste Schritt', () => {
    const r = lauf(['--instance-id', INSTANZ]);
    expect(r.code).toBe(1);
    expect(r.aus).toContain('No Brain instance or key found');
    expect(r.aus).toContain('hygiene');
  }, 60_000);

  it('API nicht erreichbar: Exit 1, keine Erfolgsmeldung', () => {
    const r = lauf(['--instance-id', INSTANZ], { CACHLY_API_KEY: 'cky_live_hygienetest000000000000000' });
    expect(r.code).toBe(1);
    expect(r.aus).toContain('Brain hygiene failed');
    expect(r.aus).not.toContain('Brain hygiene complete');
  }, 60_000);
});
