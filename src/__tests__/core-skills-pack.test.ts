import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const skillsDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'skills');

const CORE = [
  'cachly-postmortem',
  'cachly-pr-review',
  'cachly-onboard',
  'cachly-deploy-guard',
  'cachly-decision-log',
  'cachly-handoff',
  'cachly-memory',
  'cachly-causal-debug',
];

const VERBOTEN: [string, RegExp][] = [
  ['placeholder TODO/FIXME/TBD', /\b(TODO|FIXME|TBD|XXX)\b/],
  ['lorem ipsum', /lorem ipsum/i],
  ['unfilled <your-...> placeholder', /<(your|insert)[-_ ][^>]*>/i],
  ['cachly API key', /\bcky_[A-Za-z0-9_-]{8,}/],
  ['bearer token', /Bearer\s+[A-Za-z0-9._-]{16,}/],
  ['private key block', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{20,}/],
  ['UUID (instance id)', /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i],
  ['email address', /[\w.+-]+@[\w-]+\.[\w.]+/],
];

describe('core user skills pack', () => {
  for (const name of CORE) {
    describe(name, () => {
      const pfad = join(skillsDir, name, 'SKILL.md');
      it('exists', () => expect(existsSync(pfad)).toBe(true));
      const text = existsSync(pfad) ? readFileSync(pfad, 'utf-8') : '';

      it('has frontmatter with matching name and a real description', () => {
        const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
        expect(m, 'frontmatter block').not.toBeNull();
        const fm = m![1];
        expect(/^name:\s*(.+)$/m.exec(fm)?.[1].trim()).toBe(name);
        const d = /^description:\s*(.+)$/m.exec(fm)?.[1].trim() ?? '';
        expect(d.length).toBeGreaterThan(60);
        expect(d.length).toBeLessThan(500);
        expect(d).toMatch(/\bUse (when|before|right after)\b/);
      });

      it('calls at least one cachly MCP tool', () => {
        expect(text).toMatch(/\b(smart_recall|learn_from_attempts|brain_predict|causal_trace|agent_inbox|remember_context)\(/);
      });

      for (const [label, re] of VERBOTEN) {
        it(`contains no ${label}`, () => expect(text).not.toMatch(re));
      }
    });
  }

  it('the core skills are listed in skills/README.md', () => {
    const readme = readFileSync(join(skillsDir, 'README.md'), 'utf-8');
    for (const n of CORE) expect(readme).toContain(`${n}/SKILL.md`);
  });
});
