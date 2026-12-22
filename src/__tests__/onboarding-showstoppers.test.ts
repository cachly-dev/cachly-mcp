/**
 * Regression tests for verified onboarding/CLI/plugin showstoppers:
 * 1. Claude Code Plugin: 403 sign_in_required on SessionStart --plugin emits an
 *    actionable additionalContext hint (instead of failing silently with ""),
 *    while 503/offline stays silent.
 * 2. plugin.json describes browser sign-in honestly (no stale instant-trial claim).
 * 3. join uses /auth/device + /auth/device/token (not 404 /api/v1/auth/device/code)
 *    and writes .vscode/mcp.json under top-level `servers` with `type: 'stdio'`.
 * 4. pollDeviceFlow gates /api/v1/api-keys behind eyJ and fails fast on 400/403 errors.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { hookAntwort } from '../ambient-hook.js';
import { _sperreZuruecksetzen } from '../sofort-test.js';

const SDK = resolve(__dirname, '..', '..');

describe('Claude Code Plugin — 403 sign_in_required onboarding hint', () => {
  let tmp: string;

  beforeEach(() => {
    _sperreZuruecksetzen();
    tmp = mkdtempSync(join(tmpdir(), 'cachly-plugin-signin-'));
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it('emits actionable additionalContext on SessionStart --plugin when instant-trial returns 403 sign_in_required', async () => {
    const fakeFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ error: 'sign_in_required' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      });

    const out = await hookAntwort({
      raw: JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup' }),
      args: ['SessionStart', '--plugin'],
      apiUrl: 'https://api.cachly.dev',
      umfeld: { heim: tmp, projekt: tmp, env: {} },
      fetchFn: fakeFetch,
    });

    expect(out).not.toBe('');
    const parsed = JSON.parse(out) as { hookSpecificOutput?: { hookEventName?: string; additionalContext?: string } };
    expect(parsed.hookSpecificOutput?.hookEventName).toBe('SessionStart');
    expect(parsed.hookSpecificOutput?.additionalContext).toContain('autopilot');
  });

  it('stays silent on SessionStart --plugin when instant-trial returns 503', async () => {
    const fakeFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ error: 'unavailable' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      });

    const out = await hookAntwort({
      raw: JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup' }),
      args: ['SessionStart', '--plugin'],
      apiUrl: 'https://api.cachly.dev',
      umfeld: { heim: tmp, projekt: tmp, env: {} },
      fetchFn: fakeFetch,
    });

    expect(out).toBe('');
  });

  it('plugin.json api_key description reflects browser sign-in instead of disabled instant trial', () => {
    const manifest = JSON.parse(readFileSync(join(SDK, '.claude-plugin', 'plugin.json'), 'utf8')) as {
      userConfig: { api_key: { description: string } };
    };
    expect(manifest.userConfig.api_key.description).not.toMatch(/creates a trial key/i);
    expect(manifest.userConfig.api_key.description).toMatch(/browser/i);
  });
});

describe('CLI join & pollDeviceFlow & setup static guards', () => {
  const src = readFileSync(join(SDK, 'src', 'index.ts'), 'utf8');

  it('does not call dead /api/v1/auth/device/code or /api/v1/auth/device/token endpoints', () => {
    expect(src).not.toContain('${API_URL}/api/v1/auth/device/code');
    expect(src).not.toContain('${API_URL}/api/v1/auth/device/token');
  });

  it('pollDeviceFlow gates /api/v1/api-keys exchange behind eyJ check', () => {
    const start = src.indexOf('async function pollDeviceFlow(');
    const end = src.indexOf('async function pollDeviceFlowGuarded(', start);
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    const body = src.slice(start, end);
    expect(body).toContain("if (apiKey.startsWith('eyJ'))");
    // 5xx/429 behandelt seit 22.12.2026 leseTokenAntwort (setup-zugang.ts) fuer
    // alle Anmeldewege gemeinsam; Verhalten: setup-zugang-prozess.test.ts.
    expect(body.match(/return leseTokenAntwort\(res\);/g)).toHaveLength(2);
    expect(body).not.toContain('res.json()');
    expect(body).toContain("return 'expired';");
  });

  it('setup polls AutoProvision existing instance when status is not running', () => {
    expect(src).toContain("if (autoBody.instance && autoBody.instance.status === 'running')");
    expect(src).toContain('else if (autoBody.instance?.id || autoBody.instance_id)');
  });
});
