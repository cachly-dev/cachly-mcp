import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { ACHT_SKILLS, fuehreAus, plane } from '../uninstall.js';

/**
 * `uninstall` und die acht cachly-Skills (Fund q16, 14.12.2026: "uninstall laesst
 * 8 Skills liegen").
 *
 * `npx skills add cachly-dev/skills` legt die Skills an, nicht dieses Paket. Das
 * Werkzeug `skills` fuehrt eine eigene Sperrdatei, und die Ordner koennen
 * bearbeitet sein. Darum loescht uninstall sie nicht, sondern nennt Ordner und
 * Namen unter "By hand", statt sie stumm liegen zu lassen.
 *
 * Gegenprobe: `planeFremdeSkills` aus `plane` ausklammern, dann werden die
 * Tests "nennt ..." rot.
 */

const SKILLS_QUELLE = fileURLToPath(new URL('../../skills/', import.meta.url));

const ordner: string[] = [];
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), 'cachly-uninstall-skills-'));
  ordner.push(d);
  return d;
}
beforeEach(() => {
  const leer = tmp();
  vi.stubEnv('APPDATA', join(leer, 'AppData', 'Roaming'));
  vi.stubEnv('LOCALAPPDATA', join(leer, 'AppData', 'Local'));
  vi.stubEnv('XDG_CONFIG_HOME', join(leer, '.config'));
});
afterEach(() => {
  vi.unstubAllEnvs();
  for (const d of ordner.splice(0)) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

function skill(wurzel: string, rel: string, name: string): string {
  const p = join(wurzel, ...rel.split('/'), name, 'SKILL.md');
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, `---\nname: ${name}\nlicense: MIT\n---\n`, 'utf8');
  return p;
}

function plan(projekt: string, heim: string) {
  return plane({ projekt, heim, tmp: tmp() });
}

describe('die Liste der acht Skills', () => {
  it('stimmt mit den Ordnern in sdk/mcp/skills ueberein', () => {
    const echt = readdirSync(SKILLS_QUELLE, { withFileTypes: true })
      .filter((e) => e.isDirectory() && existsSync(join(SKILLS_QUELLE, e.name, 'SKILL.md')))
      .map((e) => e.name)
      .sort();
    expect([...ACHT_SKILLS].sort()).toEqual(echt);
    expect(ACHT_SKILLS).toHaveLength(8);
  });
});

describe('uninstall nennt die Skills, die npx skills angelegt hat', () => {
  it('nennt sie im Heimordner (Hermes) und im Projekt, loescht sie aber nicht', () => {
    const projekt = tmp();
    const heim = tmp();
    mkdirSync(join(heim, '.hermes'), { recursive: true });
    const imHeim = skill(heim, '.hermes/skills', 'agent-token-diet');
    skill(heim, '.hermes/skills', 'grill-with-brain');
    const imProjekt = skill(projekt, '.claude/skills', 'cachly-team-memory');

    const p = plan(projekt, heim);
    const texte = p.vonHand.map((h) => h.text);

    const hermes = p.vonHand.find((h) => h.stufe === 'global' && h.text.includes('.hermes/skills'));
    expect(hermes, texte.join('\n')).toBeTruthy();
    expect(hermes!.text).toContain('agent-token-diet');
    expect(hermes!.text).toContain('grill-with-brain');
    expect(hermes!.text).toContain('npx skills');

    const proj = p.vonHand.find((h) => h.stufe === 'projekt' && h.text.includes('.claude/skills'));
    expect(proj, texte.join('\n')).toBeTruthy();
    expect(proj!.text).toContain('cachly-team-memory');

    // Nichts davon steht als Fund zum Loeschen im Plan.
    const geplant = p.funde.map((f) => f.pfad);
    expect(geplant.some((x) => x.includes('agent-token-diet') || x.includes('cachly-team-memory'))).toBe(false);
    fuehreAus(p.funde);
    expect(existsSync(imHeim)).toBe(true);
    expect(existsSync(imProjekt)).toBe(true);
  });

  it('ein Skill mit anderem Namen bleibt unerwaehnt', () => {
    const projekt = tmp();
    const heim = tmp();
    skill(heim, '.agents/skills', 'mein-eigener-skill');
    const p = plan(projekt, heim);
    expect(p.vonHand.some((h) => h.text.includes('mein-eigener-skill'))).toBe(false);
    expect(p.vonHand.some((h) => h.text.includes('npx skills'))).toBe(false);
  });

  it('ohne solche Skills kommt keine Zeile dazu', () => {
    const p = plan(tmp(), tmp());
    expect(p.vonHand.some((h) => h.text.includes('npx skills'))).toBe(false);
  });

  it('ohne lange Gedankenstriche', () => {
    const projekt = tmp();
    const heim = tmp();
    skill(heim, '.agents/skills', 'okf-knowledge-sync');
    const p = plan(projekt, heim);
    for (const h of p.vonHand) expect(h.text).not.toMatch(/[\u2013\u2014]/);
  });
});
