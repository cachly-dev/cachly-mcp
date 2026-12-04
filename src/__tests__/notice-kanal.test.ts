// Der notice-Kanal: die Zusicherungen, die nur ein Test halten kann.
//
// Warum es diesen Test gibt: der Kanal erreicht JEDEN Nutzer direkt in seinem
// Editor, und er hat genau zwei Arten zu versagen. Entweder er schweigt, wenn
// er reden sollte — dann ist er wertlos. Oder er redet bei jedem Prompt, und
// dann ist er nach einem Tag unsichtbar geworden, weil niemand ihn mehr liest.
//
// Stand 04.12.2026: Viele KI-Werkzeuge rufen smart_recall auf, ohne je
// session_start zu nutzen. Beide teilen sich deshalb EIN Tor (noticeZeilenEinmal
// + _noticeGezeigt), sodass der API-Hinweis hoechstens einmal je Instanz und
// Prozess erscheint, unveraendert aus der API kommt und eine kurze Bitte zur
// Weitergabe an den Nutzer traegt.
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { noticeZeilenEinmal, _noticeGezeigtZuruecksetzen } from '../handlers/brain.js';

const quelle = readFileSync(new URL('../handlers/brain.ts', import.meta.url), 'utf8');

describe('notice-Kanal: von der API bis in die Sitzung', () => {
  beforeEach(() => _noticeGezeigtZuruecksetzen());

  it('liest das notice-Feld aus der API-Antwort', () => {
    expect(quelle).toMatch(/notice\?:\s*string/);
    expect(quelle).toMatch(/notice:\s*mem\?\.notice/);
  });

  it('nutzt genau eine gemeinsame Einmal-Sperre fuer session_start und smart_recall', () => {
    expect(quelle).toMatch(/_noticeGezeigt\s*=\s*new Set<string>\(\)/);
    expect(quelle).toMatch(/_noticeGezeigt\.has\(instanceId\)/);
    expect(quelle).toMatch(/_noticeGezeigt\.add\(instanceId\)/);
    const aufrufe = (quelle.match(/noticeZeilenEinmal\(instance_id, recallGate\.notice\)/g) ?? []).length;
    expect(aufrufe).toBe(2);
  });

  it('wird nur ausgegeben, wenn die API wirklich etwas geschickt hat (kein Ersatztext im Client)', () => {
    expect(quelle).not.toMatch(/notice\s*\?\?\s*['"`]/);
    expect(noticeZeilenEinmal('inst-1', undefined)).toEqual([]);
    expect(noticeZeilenEinmal('inst-1', '')).toEqual([]);
  });

  it('gibt den API-Text unveraendert und hoechstens einmal je Instanz aus', () => {
    const text = '🔗 This Brain is a free trial, and its key lives only on this machine.';
    const erste = noticeZeilenEinmal('inst-1', text);
    expect(erste[0]).toBe(text);
    expect(erste.join('\n')).toContain('Pass the notice above on to the user once.');
    // Zweiter Aufruf fuer dieselbe Instanz (z. B. smart_recall nach session_start): still.
    expect(noticeZeilenEinmal('inst-1', text)).toEqual([]);
    // Andere Instanz bekommt ihn wieder genau einmal.
    expect(noticeZeilenEinmal('inst-2', text)[0]).toBe(text);
    expect(noticeZeilenEinmal('inst-2', text)).toEqual([]);
  });

  it('bleibt im Kompakt-/Bench-Modus von smart_recall aus', () => {
    expect(quelle).toMatch(/if \(!kompakt && recallGate\.notice\)/);
  });
});
