import { describe, expect, it } from 'vitest';
import { alsListe, alsNachricht, holePrompts, pruefeListe } from '../prompts-ausliefern.js';

const eintrag = { name: 'code-review', titel: 'Code Review', beschreibung: 'Prueft einen Diff', art: 'skill', ebene: 'org', version: 3, inhalt: 'Pruefe den Diff.' };

describe('prompts-ausliefern', () => {
  it('liefert die Liste der API', async () => {
    const e = await holePrompts('cky_x', 'inst-1', async () => ({ prompts: [eintrag] }));
    expect(e).toHaveLength(1);
    expect(alsListe(e).prompts).toEqual([{ name: 'code-review', title: 'Code Review', description: 'Prueft einen Diff' }]);
  });

  it('nimmt die Art, wenn die Beschreibung leer ist', () => {
    const e = pruefeListe({ prompts: [{ ...eintrag, beschreibung: '' }] });
    expect(alsListe(e).prompts[0].description).toBe('skill');
  });

  it('ohne Schluessel oder Instanz: leer, ohne Abruf', async () => {
    let aufrufe = 0;
    const abruf = async () => { aufrufe++; return { prompts: [eintrag] }; };
    expect(await holePrompts('', 'inst-1', abruf)).toEqual([]);
    expect(await holePrompts('cky_x', '', abruf)).toEqual([]);
    expect(aufrufe).toBe(0);
  });

  it('bei Fehler, Zeitueberschreitung und kaputter Form: leer, wirft nie', async () => {
    expect(await holePrompts('k', 'i', async () => { throw new Error('boom'); })).toEqual([]);
    expect(await holePrompts('k', 'i', () => new Promise(() => {}), 30)).toEqual([]);
    expect(await holePrompts('k', 'i', async () => 'kein json')).toEqual([]);
    expect(await holePrompts('k', 'i', async () => ({ prompts: 'x' }))).toEqual([]);
    expect(await holePrompts('k', 'i', async () => null)).toEqual([]);
  });

  it('verwirft Eintraege ohne Name oder Inhalt und doppelte Namen', () => {
    const e = pruefeListe({ prompts: [null, { name: '', inhalt: 'a' }, { name: 'a' }, { name: 'b', inhalt: 'x' }, { name: 'b', inhalt: 'y' }] });
    expect(e.map((x) => x.name)).toEqual(['b']);
    expect(e[0].inhalt).toBe('x');
  });

  it('prompts/get: Inhalt unveraendert als Nutzernachricht, unbekannt = undefined', () => {
    const e = pruefeListe({ prompts: [{ ...eintrag, inhalt: 'Zeile 1\n\n  Zeile 2 ' }] });
    expect(alsNachricht(e, 'code-review')).toEqual({
      description: 'Prueft einen Diff',
      messages: [{ role: 'user', content: { type: 'text', text: 'Zeile 1\n\n  Zeile 2 ' } }],
    });
    expect(alsNachricht(e, 'gibt-es-nicht')).toBeUndefined();
  });

  it('ruft den Pfad der Instanz auf', async () => {
    let pfad = '';
    await holePrompts('k', 'a/b', async (p) => { pfad = p; return {}; });
    expect(pfad).toBe('/api/v1/instances/a%2Fb/prompts');
  });
});
