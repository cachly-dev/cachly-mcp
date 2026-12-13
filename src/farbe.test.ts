import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { entfaerbe, farbeAus, ohneFarbe } from './farbe.js';

const BUNT = '\x1b[1m\x1b[38;5;208mcachly\x1b[0m \x1b[2Kbleibt';

describe('NO_COLOR', () => {
  it('ist aus, wenn NO_COLOR gesetzt und nicht leer ist, oder TERM=dumb', () => {
    expect(farbeAus({ NO_COLOR: '1' })).toBe(true);
    expect(farbeAus({ TERM: 'dumb' })).toBe(true);
    expect(farbeAus({ NO_COLOR: '' })).toBe(false);
    expect(farbeAus({})).toBe(false);
  });

  it('entfernt Farbcodes und laesst Cursor-Befehle stehen', () => {
    expect(ohneFarbe(BUNT)).toBe('cachly \x1b[2Kbleibt');
  });

  it('entfaerbt Text am Strom und laesst Bytes unveraendert', () => {
    const gesehen: unknown[] = [];
    const strom = { write: (c: unknown) => { gesehen.push(c); return true; } };
    entfaerbe(strom);
    const bytes = Buffer.from('\x1b[1mx');
    strom.write('\x1b[1mx\x1b[0m');
    (strom.write as (c: unknown) => boolean)(bytes);
    expect(gesehen).toEqual(['x', bytes]);
  });

  it('die CLI gibt mit NO_COLOR keine Farbcodes aus', () => {
    const wurzel = fileURLToPath(new URL('..', import.meta.url));
    const lauf = (env: Record<string, string>) =>
      execFileSync(process.execPath, ['--import', 'tsx', 'src/index.ts', 'demo'], {
        cwd: wurzel,
        env: { ...process.env, NO_COLOR: '', TERM: 'xterm', CACHLY_TELEMETRY: 'off', ...env },
        encoding: 'utf8',
        timeout: 60_000,
      });
    expect(lauf({})).toContain('\x1b[');
    expect(lauf({ NO_COLOR: '1' })).not.toContain('\x1b[');
  }, 150_000);
});
