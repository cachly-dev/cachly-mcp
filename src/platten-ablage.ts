/**
 * Kleine Zustandsdateien so schreiben, dass kein anderer Prozess sie halb liest.
 *
 * Mehrere Editor-Fenster starten je einen eigenen Server, dazu laufen Hooks und
 * Nebenlaeufe: alle lesen und schreiben dieselben Dateien in ~/.cachly und im
 * Temp-Ordner. `writeFileSync` leert die Datei zuerst. Wer in diesem Moment
 * liest, sieht 0 Bytes oder einen halben Text und haelt den Stand fuer weg
 * (gemessen am 24.12.2026 mit zwei Dauer-Schreibern und 2 MB: 207.815 von 208.605
 * Lesevorgaengen kaputt, so geschrieben 0 von 1.845).
 *
 * Fuer Dateien des NUTZERS gilt datei-sicher.ts (Rechte, Besitzer, Verweise).
 * Nur node:-Module hier: die Hooks buendeln diese Datei mit.
 */
import { mkdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

let laufend = 0;

/** Legt fehlende Ordner an, schreibt daneben und benennt um. Wirft wie writeFileSync. */
export function schreibeGanz(pfad: string, inhalt: string, mode = 0o600): void {
  mkdirSync(dirname(pfad), { recursive: true });
  const neben = `${pfad}.${process.pid}-${++laufend}.tmp`;
  try {
    writeFileSync(neben, inhalt, { encoding: 'utf8', mode });
    try {
      renameSync(neben, pfad);
    } catch (e) {
      // Windows: Liest gerade ein anderer Prozess, scheitert das Umbenennen. Dann wie
      // frueher hinein; ein Hook darf hier nicht warten.
      if (!['EPERM', 'EBUSY', 'EACCES'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e;
      writeFileSync(pfad, inhalt, { encoding: 'utf8', mode });
    }
  } finally {
    try { unlinkSync(neben); } catch { /* umbenannt: nichts mehr da */ }
  }
}
