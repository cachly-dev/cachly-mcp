import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Jeder Skill traegt die Lizenz, die er nennt, als Datei mit sich.
 *
 * Beleg 12.12.2026: `skills/agent-token-diet/SKILL.md` nennt `license: MIT`,
 * der Spiegel cachly-dev/skills hatte aber nur die Wurzel-LICENSE
 * (Apache-2.0). Wer den Skill allein holte
 * (`npx skills add cachly-dev/skills --skill agent-token-diet`), bekam einen
 * Ordner ohne Lizenztext und einen Widerspruch zur Wurzel.
 *
 * Gegenprobe: `skills/agent-token-diet/LICENSE` loeschen oder in der README die
 * Lizenzzeile aendern, dann wird dieser Test rot.
 *
 * Seit 12.12.2026 steht das ganze Buendel unter MIT (skills/LICENSE wird im
 * Spiegel zur Wurzel-LICENSE). Das npm-Paket bleibt Apache-2.0.
 */

const MCP = fileURLToPath(new URL('../../', import.meta.url));
const SKILLS = join(MCP, 'skills');
const WURZEL_LIZENZ = 'MIT';

/** Der Wert von `license:` im Kopf einer SKILL.md, oder null. */
function lizenzImKopf(text: string): string | null {
  const kopf = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!kopf) return null;
  const zeile = /^license:\s*(.+?)\s*$/m.exec(kopf[1]);
  return zeile ? zeile[1].replace(/^["']|["']$/g, '') : null;
}

/** Erste Zeile, an der man eine Lizenzdatei erkennt. */
const ERKENNUNG: Record<string, RegExp> = {
  MIT: /^MIT License\r?\n/,
  'Apache-2.0': /^\s*Apache License\r?\n\s*Version 2\.0/,
};

const skills = readdirSync(SKILLS)
  .filter((n) => statSync(join(SKILLS, n)).isDirectory())
  .map((n) => ({ name: n, lizenz: lizenzImKopf(readFileSync(join(SKILLS, n, 'SKILL.md'), 'utf8')) }));

describe('Skills: Lizenz im Kopf und Lizenzdatei stimmen ueberein', () => {
  it('es gibt Skills, und agent-token-diet nennt MIT', () => {
    expect(skills.length).toBeGreaterThanOrEqual(8);
    expect(skills.find((s) => s.name === 'agent-token-diet')?.lizenz).toBe('MIT');
  });

  it('die Wurzel-Lizenz des Spiegels ist MIT, und jeder Skill nennt sie', () => {
    expect(readFileSync(join(SKILLS, 'LICENSE'), 'utf8')).toMatch(ERKENNUNG[WURZEL_LIZENZ]);
    for (const s of skills) expect(s.lizenz, `${s.name} ohne license: im Kopf`).toBe(WURZEL_LIZENZ);
  });

  for (const s of skills) {
    it(`${s.name}: ${s.lizenz} liegt als LICENSE im Skill-Ordner`, () => {
      const pfad = join(SKILLS, s.name, 'LICENSE');
      expect(existsSync(pfad), `${pfad} fehlt`).toBe(true);
      const muster = ERKENNUNG[s.lizenz!];
      expect(muster, `keine Erkennung fuer ${s.lizenz}`).toBeDefined();
      expect(readFileSync(pfad, 'utf8')).toMatch(muster);
      expect(readFileSync(pfad, 'utf8')).toContain('Copyright (c) 2026 Heinrich Neb');
    });
  }

  it('der Spiegel kopiert die Skill-Ordner ganz, also auch ihre LICENSE', () => {
    const yml = readFileSync(join(MCP, '..', '..', '.github', 'workflows', 'mirror-skills.yml'), 'utf8');
    expect(yml).toMatch(/cp -r "\$SRC\/hooks" "\$SRC\/skills" "\$OUT\/"/);
  });

  it('das Spiegel-Buendel bleibt unter 30 Dateien (Grenze im Workflow)', () => {
    const zaehle = (d: string): number =>
      readdirSync(d, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? zaehle(join(d, e.name)) : 1), 0);
    // plugin.json + marketplace.json + LICENSE der Wurzel + hooks/ + skills/
    const summe = 3 + zaehle(join(MCP, 'hooks')) + zaehle(SKILLS);
    expect(summe).toBeLessThan(30);
  });
});
