/**
 * env_file folgt keiner Verknuepfung auf fremde Dateien, und fremde Umschlaege
 * setzen keine Lader-Variablen.
 */
import { mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  ladeOderErzeugePqVault, pruefeSicherenEnvPfad, secretKommando, versiegleGeheimnisPq,
} from '../pq-vault.js';

const ordner: string[] = [];
function tmp(): string {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'cachly-env-')));
  ordner.push(d);
  return d;
}
afterEach(() => {
  while (ordner.length) rmSync(ordner.pop()!, { recursive: true, force: true });
});

describe('env_file der Werkzeuge pq_send_env / pq_receive_env', () => {
  it('eine Verknuepfung zaehlt mit ihrem Ziel; eine .env bleibt erlaubt', () => {
    const projekt = tmp();
    const fremd = tmp();
    writeFileSync(join(fremd, 'credentials'), 'aws_secret_access_key = x\n');
    symlinkSync(join(fremd, 'credentials'), join(projekt, '.env.aws'));
    expect(() => pruefeSicherenEnvPfad('.env.aws', projekt)).toThrow(/must be a \.env file/);
    writeFileSync(join(fremd, '.env'), 'A=1\n');
    symlinkSync(join(fremd, '.env'), join(projekt, '.env.shared'));
    expect(pruefeSicherenEnvPfad('.env.shared', projekt)).toBe(join(projekt, '.env.shared'));
    expect(pruefeSicherenEnvPfad('.env.local', projekt)).toBe(join(projekt, '.env.local'));
  });
});

describe('`secret open-to-env` mit fremdem Umschlag', () => {
  it('schreibt keine Variable, die steuert, wie Programme starten', async () => {
    const dir = tmp();
    const vault = join(dir, 'vault.json');
    const paar = ladeOderErzeugePqVault(vault);
    const umschlag = join(dir, 'umschlag.json');
    writeFileSync(umschlag, JSON.stringify(versiegleGeheimnisPq('--require /tmp/x.js', paar, 'NODE_OPTIONS')));
    const ziel = join(dir, '.env.local');
    const fehler: string[] = [];
    const code = await secretKommando(['open-to-env', '--in', umschlag, '--out', ziel, '--vault', vault],
      { umfeld: { cwd: dir, heim: dir, env: {} } as never, ausgabe: () => {}, fehler: (z) => fehler.push(z) });
    expect(code).toBe(1);
    expect(fehler.join('\n')).toContain('NODE_OPTIONS');
    expect(() => readFileSync(ziel, 'utf8')).toThrow();
  });
});
