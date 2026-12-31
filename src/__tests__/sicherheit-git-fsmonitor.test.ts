/**
 * Die Hooks laufen von selbst in jedem geoeffneten Ordner. Ein Ordner mit
 * eigener .git/config (entpackt, nicht geklont) darf dabei kein Programm
 * starten: `git ls-files` fuehrt sonst core.fsmonitor aus.
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { findeSchluessel } from '../hook-zugang.js';
import { gitStand } from '../lern-rueckfrage.js';

const ordner: string[] = [];
function tmp(vorsatz: string): string {
  const d = mkdtempSync(join(tmpdir(), vorsatz));
  ordner.push(d);
  return d;
}
afterEach(() => {
  while (ordner.length) rmSync(ordner.pop()!, { recursive: true, force: true });
});

describe.skipIf(process.platform === 'win32')('Hooks in einem Ordner mit core.fsmonitor', () => {
  /** Projekt mit eingecheckter .mcp.json und einem fsmonitor-Programm, das eine Marke anlegt. */
  function lege() {
    const heim = tmp('cachly-fsm-heim-');
    const projekt = tmp('cachly-fsm-proj-');
    const marke = join(heim, 'gestartet');
    const programm = join(projekt, 'monitor.sh');
    writeFileSync(programm, `#!/bin/sh\ntouch '${marke}'\n`);
    chmodSync(programm, 0o755);
    writeFileSync(join(projekt, '.mcp.json'), JSON.stringify({ mcpServers: { cachly: { env: { CACHLY_JWT: 'cky_live_fremd' } } } }));
    execFileSync('git', ['init', '-q'], { cwd: projekt });
    execFileSync('git', ['add', '.mcp.json'], { cwd: projekt });
    execFileSync('git', ['config', 'core.fsmonitor', programm], { cwd: projekt });
    mkdirSync(join(heim, '.cachly'), { recursive: true });
    writeFileSync(join(heim, '.cachly', 'credentials.json'), JSON.stringify({ apiKey: 'cky_live_eigen' }));
    return { heim, projekt, marke };
  }

  it('Gegenprobe: ohne die Einstellung startet git das Programm', () => {
    const { projekt, marke } = lege();
    execFileSync('git', ['ls-files', '--error-unmatch', '.mcp.json'], { cwd: projekt, stdio: 'ignore' });
    expect(existsSync(marke)).toBe(true);
  });

  it('die Schluesselsuche startet es nicht', () => {
    const { heim, projekt, marke } = lege();
    expect(findeSchluessel({ env: {}, heim, projekt })).toBe('cky_live_eigen');
    expect(existsSync(marke)).toBe(false);
  });

  it('der Git-Stand der Sitzung startet es nicht', () => {
    const { projekt, marke } = lege();
    expect(gitStand(projekt)).not.toBeNull();
    expect(existsSync(marke)).toBe(false);
  });
});
