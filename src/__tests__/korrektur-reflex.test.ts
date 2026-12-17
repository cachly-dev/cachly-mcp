/**
 * Korrektur-Reflex (17.12.2026): eine Korrektur des Menschen wird sofort zur Regel im Brain.
 *
 * Anlass: Heinrich korrigierte an einem Tag dreimal dieselbe Sache ("keine
 * Gemini-Subagenten, immer Claude-Worker"). Die KI entschuldigte sich jedes Mal,
 * speicherte aber nichts: die Anweisung nannte nur "after a fix, decision or
 * discovery", und eine Schelte im Chat hielt das Modell fuer keins davon.
 *
 * Der Reflex schreibt GENAU das, was session_start als Regel oben zeigt
 * (stehende-regeln.ts): Thema rule:..., Tag "rule". Der letzte Test haelt beide
 * Seiten zusammen.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildClaudeMdBlock } from '../projektdateien.js';
import { istRegelLektion } from '../stehende-regeln.js';

const HIER = dirname(fileURLToPath(import.meta.url));

function serverAnweisung(): string {
  const quelle = readFileSync(resolve(HIER, '../index.ts'), 'utf8');
  const m = quelle.match(/const CACHLY_MCP_INSTRUCTIONS = `([\s\S]*?)`;/);
  expect(m).not.toBeNull();
  return m![1]!.replace(/\\`/g, '`');
}

describe('Korrektur-Reflex', () => {
  it('die MCP-Anweisung verlangt, eine Korrektur sofort als Regel zu speichern', () => {
    const text = serverAnweisung();
    expect(text).toMatch(/corrects you or states a standing rule/);
    expect(text).toContain('topic "rule:<keyword>"');
    expect(text).toContain('tags ["rule"]');
  });

  it('der Anweisungsblock fuer CLAUDE.md, AGENTS.md und Co. verlangt dasselbe', () => {
    const block = buildClaudeMdBlock('i1');
    expect(block).toContain('### WHEN the user corrects you or states a standing rule');
    expect(block).toContain('topic="rule:<keyword>"');
    expect(block).toContain('tags=["rule"]');
    expect(block).toContain('severity="critical"');
  });

  it('was der Reflex speichert, zeigt session_start als Regel', () => {
    expect(istRegelLektion({ topic: 'rule:keine-gemini-subagenten', tags: ['rule'] })).toBe(true);
  });
});
