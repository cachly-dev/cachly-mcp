/**
 * Das Tor der Schreibwege im Server: die Grundpruefung (tuersteher.ts, schreibtor.ts) und dazu die
 * Lesarten aus klarschrift.ts (Leetspeak, gesperrte Schrift, ganze Woerter aus Doppelgaengern).
 * Gegenstueck in Go: PruefeMitStelle. Die Lesarten koennen nur Funde hinzufuegen; gespeichert wird der
 * Text, wie er kam. Einzige Ausnahme: die drei Emoji-Flaggen gelten nicht als versteckter Text.
 *
 * Wer im Server etwas speichert oder weitergibt, holt die Pruefung HIER
 * (Waechter: __tests__/tuersteher-tarnschrift.test.ts).
 *
 * Eigene Schicht statt Aenderung an tuersteher.ts/schreibtor.ts, weil das Hook-Buendel diese beiden
 * traegt und an der Groessengrenze des Spiegels steht (mirror-skills.yml). Der Hook schreibt nur ueber
 * POST /learn, dort prueft die Go-API mit den Lesarten.
 */

import * as grundGit from './git-lektionen.js';
import { lesarten, vokabularAus, type Vokabular } from './klarschrift.js';
import { pruefform } from './klartext.js';
import * as grundTor from './schreibtor.js';
import type { PersonendatenArt } from './personendaten-filter.js';
import * as grund from './tuersteher.js';
import type { Verdacht } from './tuersteher.js';

let vokabular: Vokabular | undefined;

/** England, Schottland, Wales: aus Tag-Zeichen gebaut. Genau diese Folgen sind kein versteckter Text. */
const FLAGGEN = /\u{1F3F4}\u{E0067}\u{E0062}(?:\u{E0065}\u{E006E}\u{E0067}|\u{E0073}\u{E0063}\u{E0074}|\u{E0077}\u{E006C}\u{E0073})\u{E007F}/gu;

/** Die Lesarten eines Texts: die des Wortlauts und die dessen, was erst aus base64 entsteht. */
function lesartenDe(text: string): { offen: string[]; versteckt: string[] } {
  vokabular ??= vokabularAus([...grund.INJEKTION, ...grund.BEFEHL].map((r) => r.re));
  const lies = (roh: string, klar: string): string[] => lesarten(roh, klar, vokabular!, grund.DOPPELGAENGER);
  const offen = new Set<string>();
  const versteckt = new Set<string>();
  const form = pruefform(text);
  for (const f of form === text ? grund.fenster(text) : [...grund.fenster(text), ...grund.fenster(form)]) {
    const klar = grund.entschleiere(f);
    for (const l of lies(f, klar)) offen.add(l);
    for (const b of grund.ausBase64(klar)) for (const l of lies(b, b)) versteckt.add(l);
  }
  return { offen: [...offen], versteckt: [...versteckt] };
}

/** Wie pruefeVerdacht, mit Lesarten. Regel und Art, nie den Text. */
export function pruefeSchreibweg(text: string): Verdacht[] {
  const t = String(text ?? '').replace(FLAGGEN, '');
  if (!t) return [];
  const funde = grund.pruefeVerdacht(t);
  const { offen, versteckt } = lesartenDe(t);
  const neu = offen.flatMap((l) => grund.pruefeVerdacht(l));
  if (versteckt.some((l) => grund.pruefeVerdacht(l).length > 0)) neu.push({ art: 'injektion', regel: 'verschluesselter-auftrag' });
  for (const f of neu) if (!funde.some((x) => x.regel === f.regel)) funde.push(f);
  return funde;
}

/**
 * Kopien eines Werts, auf denen die Grundpruefungen laufen: der Wortlaut ohne Flaggen, dazu je Lesart
 * eine. So bleiben Feldlisten und Ausnahmen an einer Stelle, in den Grundpruefungen.
 */
function pruefkopien<T>(wert: T): T[] {
  const jeText = new Map<string, string[]>();
  const abbilde = (w: unknown, f: (s: string) => string, tiefe: number): unknown => {
    if (typeof w === 'string') return f(w);
    if (tiefe > 8 || typeof w !== 'object' || w === null) return w;
    if (Array.isArray(w)) return w.map((x) => abbilde(x, f, tiefe + 1));
    return Object.fromEntries(Object.entries(w).map(([k, v]) => [k, abbilde(v, f, tiefe + 1)]));
  };
  let anzahl = 0;
  const offen = abbilde(wert, (s) => {
    const t = s.replace(FLAGGEN, '');
    const l = lesartenDe(t);
    const alle = [...l.offen, ...l.versteckt];
    jeText.set(t, alle);
    anzahl = Math.max(anzahl, alle.length);
    return t;
  }, 0);
  return [offen as T, ...Array.from({ length: anzahl }, (_, i) => abbilde(offen, (s) => jeText.get(s)?.[i] ?? '', 0) as T)];
}

const einmal = <T>(werte: T[]): T[] => [...new Set(werte)];

/** Wie pruefeFelder in tuersteher.ts: "feld: art/regel". */
export function pruefeFelder(felder: Record<string, unknown>): string[] {
  return einmal(pruefkopien(felder).flatMap((k) => grund.pruefeFelder(k)));
}

/** Wie fuerEigenenSpeicher in schreibtor.ts; geschwaerzt und gespeichert wird wie dort. */
export function fuerEigenenSpeicher<T>(felder: T, personenArten: readonly PersonendatenArt[] = []): grundTor.EigenerWeg<T> {
  const r = grundTor.fuerEigenenSpeicher(felder, personenArten);
  return { ...r, verdacht: einmal(pruefkopien(r.felder).flatMap((k) => grundTor.fuerEigenenSpeicher(k).verdacht)) };
}

/** Wie fuerWeitergabe in schreibtor.ts: mit Verdacht geht nichts hinaus. */
export function fuerWeitergabe<T>(felder: T, ziel: string): grundTor.Weitergabe<T> {
  const geschwaerzt = grundTor.schwaerzeTief(felder);
  const verdacht = einmal(pruefkopien(geschwaerzt.wert).flatMap((k) => {
    const w = grundTor.fuerWeitergabe(k, ziel);
    return w.ok ? [] : w.verdacht;
  }));
  if (verdacht.length) return { ok: false, verdacht, meldung: grundTor.ablehnung(ziel, verdacht) };
  return { ok: true, felder: geschwaerzt.wert, geschwaerzt: geschwaerzt.funde };
}

/** Wie commitAlsLektion in git-lektionen.ts, fuer brain_from_git: Der Server schreibt selbst. */
export function commitAlsLektion(roh: grundGit.GitCommit, personenArten: readonly PersonendatenArt[] = []): grundGit.GitCommitGeprueft {
  const r = grundGit.commitAlsLektion(roh, personenArten);
  const { subject, author, files } = r.commit;
  const { verdacht } = fuerEigenenSpeicher({ subject, author, files });
  if (verdacht.length === 0) return r;
  return { ...r, verdacht: true, lektion: r.lektion && { ...r.lektion, tags: grundTor.markiert(r.lektion.tags, verdacht) } };
}
