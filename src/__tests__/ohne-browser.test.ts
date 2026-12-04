import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  istOhneBrowserGrund,
  ohneBrowserGrund,
  OHNE_BROWSER_NAME,
  type BrowserUmgebung,
} from '../ohne-browser.js';

/*
 * Geraete-Anmeldung ohne Browser (05.12.2026).
 *
 * Ueber SSH, im Container und unter Linux ohne Anzeige versucht der Server
 * keinen Browser mehr, sondern gibt Link und Code aus. Ueberall sonst bleibt
 * es beim Versuch. Die Umgebung ist Eingabe: jede Plattform laesst sich hier
 * nachstellen, auch unter Windows.
 */

/** Ein Linux-Desktop mit Anzeige: hier geht ein Browser auf. */
function desktop(zusatz: Partial<BrowserUmgebung> & { env?: Record<string, string> } = {}): BrowserUmgebung {
  return {
    platform: 'linux',
    dockerenv: false,
    ...zusatz,
    env: { DISPLAY: ':0', ...(zusatz.env ?? {}) },
  };
}

describe('ohneBrowserGrund: wann kein Browser versucht wird', () => {
  it('SSH_CONNECTION oder SSH_TTY gesetzt -> ssh, auf jeder Plattform', () => {
    expect(ohneBrowserGrund(desktop({ env: { SSH_CONNECTION: '10.0.0.2 51234 10.0.0.1 22' } }))).toBe('ssh');
    expect(ohneBrowserGrund(desktop({ env: { SSH_TTY: '/dev/pts/0' } }))).toBe('ssh');
    expect(ohneBrowserGrund({ platform: 'darwin', dockerenv: false, env: { SSH_CONNECTION: 'a b c d' } })).toBe('ssh');
    expect(ohneBrowserGrund({ platform: 'win32', dockerenv: false, env: { SSH_CONNECTION: 'a b c d' } })).toBe('ssh');
  });

  it('Container: /.dockerenv, CODESPACES, REMOTE_CONTAINERS, GITPOD_WORKSPACE_ID', () => {
    expect(ohneBrowserGrund(desktop({ dockerenv: true }))).toBe('container');
    expect(ohneBrowserGrund(desktop({ env: { CODESPACES: 'true' } }))).toBe('container');
    expect(ohneBrowserGrund(desktop({ env: { REMOTE_CONTAINERS: 'true' } }))).toBe('container');
    expect(ohneBrowserGrund(desktop({ env: { GITPOD_WORKSPACE_ID: 'abc-123' } }))).toBe('container');
  });

  it('Linux ohne DISPLAY und ohne WAYLAND_DISPLAY -> keine-anzeige', () => {
    expect(ohneBrowserGrund({ platform: 'linux', dockerenv: false, env: {} })).toBe('keine-anzeige');
    expect(ohneBrowserGrund({ platform: 'linux', dockerenv: false, env: { DISPLAY: '', WAYLAND_DISPLAY: '  ' } })).toBe('keine-anzeige');
  });

  it('SSH geht vor Container und fehlender Anzeige', () => {
    expect(ohneBrowserGrund({ platform: 'linux', dockerenv: true, env: { SSH_TTY: '/dev/pts/1' } })).toBe('ssh');
  });

  it('GEGENPROBE: sonst bleibt alles wie vorher (null = Browser versuchen)', () => {
    expect(ohneBrowserGrund(desktop())).toBeNull();
    expect(ohneBrowserGrund({ platform: 'linux', dockerenv: false, env: { WAYLAND_DISPLAY: 'wayland-0' } })).toBeNull();
    // macOS und Windows brauchen kein DISPLAY.
    expect(ohneBrowserGrund({ platform: 'darwin', dockerenv: false, env: {} })).toBeNull();
    expect(ohneBrowserGrund({ platform: 'win32', dockerenv: false, env: {} })).toBeNull();
    // Leere Werte zaehlen nicht als gesetzt.
    expect(ohneBrowserGrund(desktop({ env: { SSH_CONNECTION: '', CODESPACES: '' } }))).toBeNull();
  });

  it('jeder Grund hat einen Namen fuer die Ausgabe und wird als Grund erkannt', () => {
    for (const grund of ['ssh', 'container', 'keine-anzeige'] as const) {
      expect(OHNE_BROWSER_NAME[grund].length).toBeGreaterThan(0);
      expect(istOhneBrowserGrund(grund)).toBe(true);
    }
    // Echte Startfehler bleiben Startfehler.
    expect(istOhneBrowserGrund('ENOENT')).toBe(false);
    expect(istOhneBrowserGrund(undefined)).toBe(false);
  });
});

describe('openInBrowser fragt VOR jedem Startversuch', () => {
  const QUELLE = readFileSync(new URL('../index.ts', import.meta.url), 'utf8');

  it('die Pruefung steht vor dem ersten execFile im Rumpf', () => {
    const ab = QUELLE.indexOf('function openInBrowser(');
    expect(ab, 'openInBrowser nicht gefunden').toBeGreaterThan(-1);
    const rumpf = QUELLE.slice(ab, QUELLE.indexOf('\n// ──', ab));
    const pruefung = rumpf.indexOf('hierOhneBrowser()');
    const start = rumpf.indexOf('execFile(');
    expect(pruefung, 'keine Pruefung im Rumpf').toBeGreaterThan(-1);
    expect(start).toBeGreaterThan(-1);
    expect(pruefung).toBeLessThan(start);
  });
});
