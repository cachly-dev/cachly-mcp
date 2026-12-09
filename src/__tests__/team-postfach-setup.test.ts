/**
 * Tests fuer automatische Team-Postfach-Konfiguration (`team-postfach-setup.ts`).
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  bereinigePersonenHandle,
  ermittleTeamPostfachEnv,
  leseGitUserAusConfig,
} from '../team-postfach-setup.js';

const tempDirs: string[] = [];
function makeTemp(): string {
  const d = mkdtempSync(join(tmpdir(), 'cachly-team-pf-'));
  tempDirs.push(d);
  return d;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    try {
      rmSync(tempDirs.pop()!, { recursive: true, force: true });
    } catch {
      // Windows file lock
    }
  }
});

describe('bereinigePersonenHandle', () => {
  it('leitet saubere Vornamen-Handles aus Anzeigenamen und E-Mails ab', () => {
    expect(bereinigePersonenHandle('Marc Weber')).toBe('marc');
    expect(bereinigePersonenHandle('vitali.k@kanzlei-kompass.de')).toBe('vitali');
    expect(bereinigePersonenHandle('Heinrich Neb')).toBe('heinrich');
    expect(bereinigePersonenHandle('Jürgen Müller')).toBe('jurgen');
  });

  it('blockiert Werkzeug- und System-Namen als Personen-Handle (GEGENPROBE)', () => {
    for (const verboten of ['claude', 'Cursor', 'team', 'admin', 'noreply@github.com', 'a', '']) {
      expect(bereinigePersonenHandle(verboten)).toBe('');
    }
  });
});

describe('leseGitUserAusConfig', () => {
  it('liest user.name und user.email aus .gitconfig', () => {
    const cfg = `
[core]
\tautocrlf = true
[user]
\tname = "Marc Weber"
\temail = marc@kanzlei-kompass.de
`;
    expect(leseGitUserAusConfig(cfg)).toEqual({
      name: 'Marc Weber',
      email: 'marc@kanzlei-kompass.de',
    });
  });
});

describe('ermittleTeamPostfachEnv', () => {
  it('setzt bei Team-Brain (>= 2 Mitglieder) automatisch CACHLY_POSTFACH_WECKEN=1 und CACHLY_POSTFACH_NAME', async () => {
    const heim = makeTemp();
    const projekt = makeTemp();
    mkdirSync(join(projekt, '.git'), { recursive: true });
    writeFileSync(
      join(heim, '.gitconfig'),
      '[user]\n\tname = Marc Weber\n\temail = marc@example.com\n',
      'utf8',
    );

    const fakeFetch = (async () =>
      new Response(
        JSON.stringify({
          count: 3,
          members: [
            { display_name: 'Heinrich', role: 'admin' },
            { display_name: 'Marc Weber', role: 'contributor' },
            { display_name: 'Vitali', role: 'contributor' },
          ],
        }),
        { status: 200 },
      )) as unknown as typeof fetch;

    const env = await ermittleTeamPostfachEnv({
      apiUrl: 'https://api.cachly.dev',
      apiKey: 'cky_live_test',
      instanceId: 'ad819f6d-0000-4000-8000-000000000000',
      projektOrdner: projekt,
      heimOrdner: heim,
      env: {},
      fetchFn: fakeFetch,
    });

    expect(env).toEqual({
      CACHLY_POSTFACH_WECKEN: '1',
      CACHLY_POSTFACH_NAME: 'marc',
    });
  });

  it('GEGENPROBE: laesst Solo-/Free-Brain mit nur 1 Mitglied komplett unangetastet', async () => {
    const heim = makeTemp();
    writeFileSync(join(heim, '.gitconfig'), '[user]\n\tname = Solo Dev\n', 'utf8');

    const fakeFetch = (async () =>
      new Response(
        JSON.stringify({
          count: 1,
          members: [{ display_name: 'Solo Dev', role: 'admin' }],
        }),
        { status: 200 },
      )) as unknown as typeof fetch;

    const env = await ermittleTeamPostfachEnv({
      apiUrl: 'https://api.cachly.dev',
      apiKey: 'cky_live_test',
      instanceId: '11111111-0000-4000-8000-000000000000',
      heimOrdner: heim,
      tier: 'free',
      env: {},
      fetchFn: fakeFetch,
    });

    expect(env).toEqual({});
  });

  it('GEGENPROBE: Solo-Nutzer im Pro-Tarif mit 1 Mitglied bekommt nichts geschrieben', async () => {
    const heim = makeTemp();
    writeFileSync(join(heim, '.gitconfig'), '[user]\n\tname = Solo Dev\n\temail = solo@example.com\n', 'utf8');
    const fakeFetch = (async () =>
      new Response(JSON.stringify({ count: 1, members: [{ display_name: 'Solo Dev', email: 'solo@example.com' }] }), {
        status: 200,
      })) as unknown as typeof fetch;
    const env = await ermittleTeamPostfachEnv({
      apiUrl: 'https://api.cachly.dev',
      apiKey: 'cky_live_test',
      instanceId: '11111111-0000-4000-8000-000000000000',
      heimOrdner: heim,
      tier: 'pro',
      orgId: 'org-1',
      env: {},
      fetchFn: fakeFetch,
    });
    expect(env).toEqual({});
  });

  it('GEGENPROBE: Git-Mail und -Name nicht in der Mitgliederliste -> nichts geschrieben, kein geratener Name', async () => {
    const heim = makeTemp();
    writeFileSync(join(heim, '.gitconfig'), '[user]\n\tname = Fremder Gast\n\temail = gast@other.org\n', 'utf8');
    const fakeFetch = (async () =>
      new Response(
        JSON.stringify({
          members: [
            { display_name: 'Heinrich', email: 'h@example.com' },
            { display_name: 'Marc Weber', email: 'marc@example.com' },
          ],
        }),
        { status: 200 },
      )) as unknown as typeof fetch;
    const env = await ermittleTeamPostfachEnv({
      apiUrl: 'https://api.cachly.dev',
      apiKey: 'cky_live_test',
      instanceId: 'ad819f6d-0000-4000-8000-000000000000',
      heimOrdner: heim,
      env: {},
      fetchFn: fakeFetch,
    });
    expect(env).toEqual({});
  });
});
