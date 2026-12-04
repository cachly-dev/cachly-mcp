/**
 * Archivierte Lektionen werden nicht von selbst eingeblendet (Befund 04.12.2026).
 *
 * Die Pflege setzt `state: 'archived'` (Konflikt-Verlierer, verwaiste Fehlschlaege, veraltete
 * Lektionen). Der Hook kannte das Feld nicht und blendete sie weiter ein. Ausdrueckliche Abrufe
 * bleiben unveraendert (Archivieren ist ein Etikett, kein Loeschen) und werden hier nicht beruehrt.
 *
 * Jeder Test hat eine Vorbedingung: dieselbe Lektion OHNE `state: 'archived'` waere dabei gewesen.
 * Alle Texte sind erfunden.
 */

import { describe, it, expect } from 'vitest';
import { Einblendbestand, selectRelevant, sitzungsKontext } from '../einblendung.js';
import { pfadTreffer } from '../einblendung-pfad.js';
import { darfEingeblendetWerden, istArchiviert } from '../einblendung-zulassung.js';

const FRAGE = 'Wie verschiebe ich den Nachtlauf des Sicherungsjobs bei Platzmangel?';

const AKTIV = {
  topic: 'ops:sicherungsjob-nachtlauf',
  outcome: 'success',
  severity: 'major',
  recall_count: 2,
  ts: '2026-10-01T00:00:00Z',
  what_worked: 'Der Sicherungsjob laeuft nachts um drei. Bei Platzmangel den Nachtlauf auf vier Uhr verschieben und danach den freien Platz pruefen.',
  tags: ['ops'],
  file_paths: ['ops/sicherung/nachtlauf.sh'],
  state: 'active',
};

const GRUENDE = ['archived', 'conflict_loser_archived', 'orphan_failure_archived'];

/** Dieselbe Lektion, von der Pflege archiviert und mit hoeherem Zaehler. */
const ARCHIVIERT = {
  ...AKTIV,
  topic: 'ops:sicherungsjob-nachtlauf-alt',
  recall_count: 9,
  state: 'archived',
  audit: [{ ts: '2026-11-01T00:00:00Z', action: GRUENDE[1] }],
};
const OHNE_ARCHIV = { ...ARCHIVIERT, state: 'active' };

const themen = (r: { lessons: { topic?: unknown }[] }) => r.lessons.map((l) => l.topic);

describe('istArchiviert / darfEingeblendetWerden', () => {
  it('nur state "archived" zaehlt; fehlendes Feld und andere Zustaende sind aktiv', () => {
    expect(istArchiviert(ARCHIVIERT)).toBe(true);
    expect(istArchiviert(AKTIV)).toBe(false);
    expect(istArchiviert({ ...AKTIV, state: 'provisional' })).toBe(false);
    const ohneFeld: Record<string, unknown> = { ...AKTIV };
    delete ohneFeld.state;
    expect(istArchiviert(ohneFeld)).toBe(false);
    expect(istArchiviert(null)).toBe(false);
  });

  it('archiviert: nein; aktiv, vorlaeufig und ohne Feld: ja', () => {
    expect(darfEingeblendetWerden(ARCHIVIERT)).toBe(false);
    expect(darfEingeblendetWerden(OHNE_ARCHIV)).toBe(true);
    expect(darfEingeblendetWerden(AKTIV)).toBe(true);
    expect(darfEingeblendetWerden({ ...AKTIV, state: 'provisional' })).toBe(true);
  });
});

describe('Einblendbestand (Hook, Wortweg)', () => {
  it('Vorbedingung: ohne Archiv-Etikett waere die Lektion Kandidat', () => {
    const b = new Einblendbestand([OHNE_ARCHIV, AKTIV]);
    expect(b.sortiere(FRAGE).map((x) => x.lektion.topic)).toContain(ARCHIVIERT.topic);
  });

  it('die archivierte Lektion ist weder im Bestand noch unter den Treffern, die aktive schon', () => {
    const b = new Einblendbestand([ARCHIVIERT, AKTIV]);
    expect(b.groesse).toBe(1);
    expect(b.sortiere(FRAGE).map((x) => x.lektion.topic)).toEqual([AKTIV.topic]);
  });

  it('selectRelevant: nur die aktive wird gewaehlt; nur Archiviertes ergibt nichts', () => {
    expect(themen(selectRelevant(FRAGE, [ARCHIVIERT, AKTIV]))).toEqual([AKTIV.topic]);
    expect(selectRelevant(FRAGE, [ARCHIVIERT]).lessons).toEqual([]);
  });
});

describe('sitzungsKontext (Briefing "meistgenutzt")', () => {
  it('Vorbedingung: ohne Etikett steht die haeufig genutzte Lektion im Briefing', () => {
    expect(sitzungsKontext([OHNE_ARCHIV, AKTIV])).toContain(ARCHIVIERT.topic);
  });

  it('die archivierte fehlt, die aktive steht drin', () => {
    const k = sitzungsKontext([ARCHIVIERT, AKTIV]);
    expect(k).toContain(AKTIV.topic);
    expect(k).not.toContain(ARCHIVIERT.topic);
  });

  it('nur Archiviertes: es bleibt still', () => {
    expect(sitzungsKontext([ARCHIVIERT])).toBe('');
  });
});

describe('pfadTreffer (Hook, Pfadweg)', () => {
  const pfade = ['ops/sicherung/nachtlauf.sh'];
  it('Vorbedingung: ohne Etikett trifft der Pfad', () => {
    expect(pfadTreffer(pfade, FRAGE, [OHNE_ARCHIV]).length).toBe(1);
  });
  it('archivierte kein Treffer, aktive schon', () => {
    expect(pfadTreffer(pfade, FRAGE, [ARCHIVIERT])).toEqual([]);
    expect(pfadTreffer(pfade, FRAGE, [AKTIV]).length).toBe(1);
  });
});
