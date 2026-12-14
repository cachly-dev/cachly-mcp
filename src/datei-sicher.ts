/**
 * Dateien des Nutzers ersetzen, ohne ihm etwas wegzunehmen.
 *
 * Neben das Ziel schreiben, dann umbenennen: nie halb und nie 0 Bytes. Besitzer
 * und Rechte der alten Datei bleiben; eine neue Datei gehoert dem Besitzer
 * ihres Ordners. Anlass (14.12.2026): `init` als root im Hermes-Image machte aus
 * config.yaml (hermes) eine Datei root 0600, die Hermes nicht mehr lesen konnte.
 * `uninstall` liess bei vollem Datentraeger 0 Bytes zurueck.
 *
 * Windows kennt keine Besitzer-Nummern (stat liefert 0); dort bleibt alles gleich.
 */
import {
  accessSync, chmodSync, chownSync, constants, existsSync, lstatSync, mkdirSync, realpathSync,
  renameSync, statSync, unlinkSync, writeFileSync, type Stats,
} from 'node:fs';
import { dirname } from 'node:path';

const fehlerCode = (e: unknown): string => (e as NodeJS.ErrnoException)?.code ?? '';

const statOder = (p: string): Stats | null => { try { return statSync(p); } catch { return null; } };

const istVerknuepfung = (p: string): boolean => { try { return lstatSync(p).isSymbolicLink(); } catch { return false; } };

const weg = (p: string): void => { try { unlinkSync(p); } catch { /* nicht da */ } };

const warte = (ms: number): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

/** Besitzer setzen. false: ohne das Recht dazu. */
function gibBesitz(pfad: string, uid: number, gid: number): boolean {
  try {
    const s = statSync(pfad);
    if (s.uid !== uid || s.gid !== gid) chownSync(pfad, uid, gid);
    return true;
  } catch {
    return false;
  }
}

/**
 * Behaelt die neue Datei, wer die alte lesen und schreiben durfte? Ohne root
 * laesst sich der Besitzer nicht setzen; dann muss an Ort und Stelle
 * geschrieben werden.
 */
function besitzBleibt(neben: string, alt: Stats): boolean {
  if (gibBesitz(neben, alt.uid, alt.gid)) return true;
  // Nur die Gruppe weicht ab, und sie darf nicht mehr als alle anderen: ohne Belang.
  return statOder(neben)?.uid === alt.uid && ((alt.mode >> 3) & 7) === (alt.mode & 7);
}

/** Umbenennen mit Geduld: unter Windows haelt ein Scanner oder Editor die Datei kurz offen. */
function benenneUm(neben: string, ziel: string): boolean {
  for (let versuch = 1; ; versuch++) {
    try {
      renameSync(neben, ziel);
      return true;
    } catch (e) {
      const code = fehlerCode(e);
      // EXDEV/EBUSY bleibt: die Datei ist einzeln in einen Container eingehaengt.
      if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES' && code !== 'EXDEV') throw e;
      if (versuch >= 5 || code === 'EXDEV') return false;
      warte(100 * versuch);
    }
  }
}

/**
 * Schreibt `inhalt` nach `pfad`. Eine Verknuepfung bleibt eine, geschrieben wird
 * ihr Ziel. Eine schreibgeschuetzte Datei bleibt, wie sie ist (wirft).
 * `neuModus` gilt nur fuer eine Datei, die es noch nicht gibt.
 */
export function schreibeSicher(pfad: string, inhalt: string, { neuModus = 0o666 }: { neuModus?: number } = {}): void {
  const alt = statOder(pfad);
  // Verknuepfung ins Leere: durchschreiben, damit ihr Ziel entsteht.
  if (!alt && istVerknuepfung(pfad)) { writeFileSync(pfad, inhalt, 'utf8'); return; }
  const ziel = alt ? realpathSync(pfad) : pfad;
  // Umbenennen ersetzt auch eine schreibgeschuetzte Datei; das soll nicht passieren.
  if (alt) accessSync(ziel, constants.W_OK);
  const anOrtUndStelle = (): void => writeFileSync(ziel, inhalt, 'utf8');
  const neben = `${ziel}.cachly-tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  try {
    try {
      writeFileSync(neben, inhalt, { encoding: 'utf8', mode: alt ? 0o600 : neuModus, flag: 'wx' });
    } catch (e) {
      // Der Ordner ist zu, die Datei selbst nicht: wie frueher direkt hinein.
      if (!alt || !['EACCES', 'EPERM'].includes(fehlerCode(e))) throw e;
      anOrtUndStelle();
      return;
    }
    if (alt) {
      if (!besitzBleibt(neben, alt)) { anOrtUndStelle(); return; }
      try { chmodSync(neben, alt.mode & 0o7777); } catch { /* Windows */ }
    } else {
      const o = statOder(dirname(ziel));
      if (o) gibBesitz(neben, o.uid, o.gid);
    }
    if (!benenneUm(neben, ziel)) anOrtUndStelle();
  } finally {
    if (existsSync(neben)) weg(neben);
  }
}

/**
 * Kopie der alten Fassung daneben; ueberschreibt nie eine fruehere. Sie kann
 * Schluessel tragen: Rechte 0600, Besitzer wie das Original.
 */
export function sichere(ziel: string, inhalt: string): string {
  const stempel = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15);
  for (let n = 1; ; n++) {
    const pfad = `${ziel}.cachly-backup-${stempel}${n > 1 ? `-${n}` : ''}`;
    try {
      writeFileSync(pfad, inhalt, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    } catch (e) {
      if (fehlerCode(e) === 'EEXIST' && n < 100) continue;
      if (fehlerCode(e) !== 'EEXIST') weg(pfad); // halbe Kopie
      throw e;
    }
    try { chmodSync(pfad, 0o600); } catch { /* Windows */ }
    const s = statOder(ziel);
    if (s) gibBesitz(pfad, s.uid, s.gid);
    return pfad;
  }
}

/** Wie `mkdir -p`; neue Ordner gehoeren dem Besitzer des ersten vorhandenen darueber. */
export function legeOrdnerAn(ordner: string, mode = 0o777): void {
  const neu: string[] = [];
  let da = ordner;
  while (!existsSync(da) && dirname(da) !== da) {
    neu.push(da);
    da = dirname(da);
  }
  mkdirSync(ordner, { recursive: true, mode });
  if (neu.length === 0) return;
  const s = statOder(da);
  if (s) for (const p of neu.reverse()) gibBesitz(p, s.uid, s.gid);
}
