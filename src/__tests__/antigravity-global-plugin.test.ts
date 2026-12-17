/**
 * Globales Antigravity-Plugin ~/.gemini/config/plugins/cachly/ (17.12.2026).
 *
 * Anlass: setup schreibt cachly global in ~/.gemini/config/mcp_config.json. Die
 * Einblendung (Briefing bei SessionStart, Lektionen je Prompt) lag aber nur im
 * Projekt unter .agents/hooks.json. Startet jemand Antigravity in ~, in einem
 * neuen Ordner oder im Oberordner eines Monorepos, feuert kein Hook. Die
 * MCP-Werkzeuge laedt Antigravity erst bei Bedarf, also sah das Modell auch die
 * Server-Anweisung nicht und fragte das Brain nie.
 *
 * Laut Antigravity-Doku (agy-customizations/docs/plugins.md und hooks.md) laedt
 * Antigravity jedes Plugin unter ~/.gemini/config/plugins/<name>/ in JEDER
 * Sitzung: plugin.json (Pflicht), hooks.json direkt im Plugin-Ordner,
 * rules/AGENTS.md. Hooks aus Plugin und Projekt laufen BEIDE. Darum schweigt
 * der globale Hook, wenn das Projekt selbst einen cachly-Hook hat.
 *
 * Alle Pfade sind temporaere Ordner; der echte Heimordner wird nie beruehrt.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ANTIGRAVITY_HOOK_NAME, ANTIGRAVITY_PLUGIN_ORDNER, installAntigravityGlobalPlugin,
} from '../ambient-hooks.js';
import { ANTIGRAVITY_FLAG, ANTIGRAVITY_GLOBAL_FLAG, antigravityHookAntwort } from '../antigravity-hook.js';
import { fuehreAus, plane } from '../uninstall.js';

const IID = '11111111-2222-3333-4444-555555555555';
const ordner: string[] = [];
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), 'cachly-agy-plugin-test-'));
  ordner.push(d);
  return d;
}
afterEach(() => { for (const d of ordner.splice(0)) rmSync(d, { recursive: true, force: true }); });

describe('installAntigravityGlobalPlugin', () => {
  it('schreibt plugin.json, hooks.json an der Plugin-Wurzel und rules/AGENTS.md', async () => {
    const heim = tmp();
    const r = await installAntigravityGlobalPlugin(heim, IID, '<!-- block -->\nsmart_recall');
    const plugin = join(heim, ...ANTIGRAVITY_PLUGIN_ORDNER.split('/'));
    expect(r.ordner).toBe(plugin);
    expect(r.status).toBe('written');

    const manifest = JSON.parse(readFileSync(join(plugin, 'plugin.json'), 'utf8'));
    expect(manifest.name).toBe('cachly');
    expect(manifest.homepage).toBe('https://cachly.dev');

    const hooks = JSON.parse(readFileSync(join(plugin, 'hooks.json'), 'utf8'));
    const eintrag = hooks[ANTIGRAVITY_HOOK_NAME];
    expect(Object.keys(eintrag).sort()).toEqual(['PreInvocation', 'SessionStart']);
    const befehl: string = eintrag.SessionStart[0].command;
    expect(befehl).toMatch(/^node .*plugins\/cachly\/hooks\/cachly-ambient-antigravity\.mjs"? SessionStart$/);

    const skript = readFileSync(join(plugin, 'hooks', 'cachly-ambient-antigravity.mjs'), 'utf8');
    expect(skript).toContain(IID);
    expect(skript).toContain(ANTIGRAVITY_FLAG);
    expect(skript).toContain(ANTIGRAVITY_GLOBAL_FLAG);
    expect(existsSync(join(plugin, 'hooks', 'cachly-ambient-einblendung.mjs'))).toBe(true);

    expect(readFileSync(join(plugin, 'rules', 'AGENTS.md'), 'utf8')).toContain('smart_recall');
    // Kein zweiter MCP-Server: der steht schon in ~/.gemini/config/mcp_config.json.
    expect(existsSync(join(plugin, 'mcp_config.json'))).toBe(false);
  });

  it('ein zweiter Lauf aendert nichts', async () => {
    const heim = tmp();
    await installAntigravityGlobalPlugin(heim, IID, 'block');
    const r = await installAntigravityGlobalPlugin(heim, IID, 'block');
    expect(r.status).toBe('unchanged');
  });
});

describe('globaler Hook: keine doppelte Einblendung', () => {
  const args = [ANTIGRAVITY_FLAG, ANTIGRAVITY_GLOBAL_FLAG, 'SessionStart'];

  it('schweigt, wenn das Projekt selbst einen cachly-Hook in .agents/hooks.json hat', async () => {
    const projekt = tmp();
    mkdirSync(join(projekt, '.agents'), { recursive: true });
    writeFileSync(join(projekt, '.agents', 'hooks.json'), JSON.stringify({ cachly: { SessionStart: [] } }));
    let gerufen = 0;
    const aus = await antigravityHookAntwort({
      payload: { hookEventName: 'SessionStart', cwd: projekt, conversationId: 'k1' },
      args,
      claudeLauf: async () => { gerufen++; return 'Briefing'; },
      ablageOrdner: tmp(),
    });
    expect(aus).toBe('{}');
    expect(gerufen).toBe(0);
  });

  it('blendet ein, wenn das Projekt keinen cachly-Hook hat (z. B. im Heimordner)', async () => {
    const projekt = tmp();
    mkdirSync(join(projekt, '.agents'), { recursive: true });
    writeFileSync(join(projekt, '.agents', 'hooks.json'), JSON.stringify({ fremd: { SessionStart: [] } }));
    let gerufen = 0;
    await antigravityHookAntwort({
      payload: { hookEventName: 'SessionStart', cwd: projekt, conversationId: 'k2' },
      args,
      claudeLauf: async () => { gerufen++; return ''; },
      ablageOrdner: tmp(),
    });
    expect(gerufen).toBe(1);
  });

  it('der Projekt-Hook (ohne globale Marke) blendet weiter ein', async () => {
    const projekt = tmp();
    mkdirSync(join(projekt, '.agents'), { recursive: true });
    writeFileSync(join(projekt, '.agents', 'hooks.json'), JSON.stringify({ cachly: { SessionStart: [] } }));
    let gerufen = 0;
    await antigravityHookAntwort({
      payload: { hookEventName: 'SessionStart', cwd: projekt, conversationId: 'k3' },
      args: [ANTIGRAVITY_FLAG, 'SessionStart'],
      claudeLauf: async () => { gerufen++; return ''; },
      ablageOrdner: tmp(),
    });
    expect(gerufen).toBe(1);
  });
});

describe('uninstall nimmt das globale Plugin mit', () => {
  it('loescht den Plugin-Ordner, wenn plugin.json von cachly ist', async () => {
    const wurzel = tmp();
    const heim = join(wurzel, 'heim');
    const tmpD = join(wurzel, 'tmp');
    mkdirSync(tmpD, { recursive: true });
    await installAntigravityGlobalPlugin(heim, IID, 'block');
    const plugin = join(heim, ...ANTIGRAVITY_PLUGIN_ORDNER.split('/'));
    const plan = plane({ projekt: join(heim, 'proj'), heim, tmp: tmpD });
    const fund = plan.funde.find((f) => f.pfad === plugin);
    expect(fund?.aktion).toBe('ordner-loeschen');
    fuehreAus(plan.funde.filter((f) => f.stufe === 'global'));
    expect(existsSync(plugin)).toBe(false);
  });

  it('laesst einen fremden Ordner gleichen Namens stehen', () => {
    const wurzel = tmp();
    const heim = join(wurzel, 'heim');
    const tmpD = join(wurzel, 'tmp');
    mkdirSync(tmpD, { recursive: true });
    const plugin = join(heim, ...ANTIGRAVITY_PLUGIN_ORDNER.split('/'));
    mkdirSync(plugin, { recursive: true });
    writeFileSync(join(plugin, 'plugin.json'), JSON.stringify({ name: 'cachly', homepage: 'https://example.com' }));
    const plan = plane({ projekt: join(heim, 'proj'), heim, tmp: tmpD });
    expect(plan.funde.find((f) => f.pfad === plugin)).toBeUndefined();
  });
});
