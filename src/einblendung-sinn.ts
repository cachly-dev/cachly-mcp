/**
 * Der Bedeutungsweg der Einblendung — welche Lektionen der Frage nach
 * BEDEUTUNG nahe sind, unabhaengig von gemeinsamen Woertern und Sprache.
 *
 * Warum (01.12.2026): Der Hook fand Lektionen nur ueber Woerter. Eine deutsche
 * Frage fand die passende englische Lektion nicht (0 Treffer), auf Englisch
 * stand sie auf Platz 1. Die Messung und die Stellschrauben stehen in
 * rangfolge-stellschrauben.ts (SINN_EINBLENDUNG_*).
 *
 * Diese Datei ist rein: kein Netz, keine Platte. Die Vektoren kommen aus dem
 * Export (?vektoren=1, export_handler.go), der Fragevektor vom Aufrufer.
 * Nur Node-Bordmittel — sie reist im abhaengigkeitsfreien Hook-Buendel mit.
 */

import { entpacke, kosinus } from './bedeutung.js';
import { istMarkiert } from './verdacht-marke.js';
import { istPostfachThema } from './postfach-thema.js';
import { istTeamweit } from './utils.js';
import type { EinblendLektion } from './einblendung-kern.js';
import {
  SINN_EINBLENDUNG_ABSTAND,
  SINN_EINBLENDUNG_HINTERGRUND,
  SINN_EINBLENDUNG_PLAETZE,
  SINN_EINBLENDUNG_SCHWELLE,
} from './rangfolge-stellschrauben.js';

/** Die gepackten Vektoren einer Lektion, wie der Export sie liefert. */
export interface ExportVektor {
  /** Volltext (cachly:lesson:vec:<topic>) */
  v?: string;
  /** Themenname (cachly:lesson:vecname:<topic>) */
  n?: string;
}

export interface SinnTreffer<L extends EinblendLektion = EinblendLektion> {
  lektion: L;
  naehe: number;
}

export interface SinnOptionen {
  schwelle?: number;
  abstand?: number;
  plaetze?: number;
  hintergrund?: number;
}

/** Die Bedeutungsnaehe einer Lektion zur Frage (groesserer Wert aus Volltext- und Namensvektor), -2 ohne Vektor. */
export function lektionsNaehe(frage: number[], vek: ExportVektor | undefined): number {
  let naehe = -2;
  if (!vek) return naehe;
  for (const roh of [vek.v, vek.n]) {
    if (!roh) continue;
    const v = entpacke(roh);
    if (v && v.length === frage.length) naehe = Math.max(naehe, kosinus(frage, v));
  }
  return naehe;
}

/**
 * Die Lektionen, die der Frage nach Bedeutung nahe genug sind — beste zuerst,
 * hoechstens `plaetze`.
 *
 * Es gelten dieselben Filter wie im Wortweg (Einblendbestand): keine als
 * verdaechtig markierte Lektion, nur Teamweites. Eine Lektion ohne Vektor
 * nimmt nicht teil.
 */
export function sinnTreffer<L extends EinblendLektion>(
  frage: number[],
  lektionen: L[],
  vektoren: Record<string, ExportVektor>,
  {
    schwelle = SINN_EINBLENDUNG_SCHWELLE,
    abstand = SINN_EINBLENDUNG_ABSTAND,
    plaetze = SINN_EINBLENDUNG_PLAETZE,
    hintergrund = SINN_EINBLENDUNG_HINTERGRUND,
  }: SinnOptionen = {},
): SinnTreffer<L>[] {
  if (!Array.isArray(frage) || frage.length === 0 || plaetze <= 0) return [];
  const alle: SinnTreffer<L>[] = [];
  for (const l of lektionen) {
    if (istMarkiert(l) || istPostfachThema(l.topic) || !istTeamweit(l as { visibility?: string; group?: unknown })) continue;
    const vek = vektoren[String(l.topic ?? '')];
    if (!vek) continue;
    let naehe = -2;
    for (const roh of [vek.v, vek.n]) {
      if (!roh) continue;
      const v = entpacke(roh);
      if (v && v.length === frage.length) naehe = Math.max(naehe, kosinus(frage, v));
    }
    if (naehe > -2) alle.push({ lektion: l, naehe });
  }
  alle.sort((a, b) => (b.naehe - a.naehe)
    || (String(a.lektion.topic) < String(b.lektion.topic) ? -1 : 1));
  const boden = alle.length >= hintergrund ? alle[hintergrund - 1].naehe : 0;
  return alle
    .filter((x) => x.naehe >= schwelle && x.naehe - boden >= abstand)
    .slice(0, plaetze);
}
