/**
 * Ersetzte Lektionen: die gültige Fassung an die Stelle der alten.
 *
 * Bis 23.12.2026 blendete smart_recall eine ersetzte Lektion nur aus, wenn die
 * Nachfolgerin zufällig AUCH gefunden wurde. Das ist der seltene Fall: wer eine
 * Lektion überholt, schreibt sie mit anderen Worten (Wortüberlappung 0,086,
 * ersetzung-vorschlag.ts). Gemessen an 40 Fragen, deren richtige Lektion ersetzt
 * war (`npm run bench:qualitaet`): 39-mal stand der überholte Text in der
 * Antwort, 0-mal der gültige. Und wurde die Nachfolgerin gefunden, trug sie oft
 * keinen eigenen Beleg und fiel danach als Rauschen heraus.
 *
 * Jetzt erbt die Nachfolgerin Platz und Beleg der alten Fassung: die Frage hat die
 * alte getroffen, und die alte sagt, wer für sie spricht.
 *
 * Dieses Modul folgt nur den Verweisen. Es kennt weder Rangfolge noch Ausgabe.
 */

const LADE_TIEFE = 8;

export interface Verweis {
  topic: string;
  ersetzt_durch?: unknown;
}

export type Nachfolge =
  /** Die gültige Fassung, `inhalt` ist ihr gespeicherter Text. */
  | { art: 'gueltig'; topic: string; inhalt: string }
  /** Es gibt eine neuere, aber der Fragende darf sie nicht sehen: nie beim Namen nennen. */
  | { art: 'unsichtbar' }
  /** Die Nachfolgerin wurde gelöscht: die alte gilt wieder. */
  | { art: 'geloescht'; topic: string }
  /** Markiert vom Türsteher: eine verdächtige Lektion verdrängt keine unverdächtige. */
  | { art: 'verdacht' }
  /** Die Verweise laufen im Kreis zurueck zum Anfang: keine gueltige Fassung. */
  | { art: 'ring' };

export interface NachfolgeUmgebung {
  lade(topics: string[]): Promise<Map<string, string | null>>;
  /** Darf der Fragende diese Fassung sehen? Unlesbares ist nicht sichtbar. */
  sichtbar(inhalt: string): boolean;
  verdaechtig(inhalt: string): boolean;
}

function naechste(inhalt: string): string {
  try {
    const l = JSON.parse(inhalt) as { ersetzt_durch?: unknown };
    return typeof l?.ersetzt_durch === 'string' ? l.ersetzt_durch.trim() : '';
  } catch { return ''; }
}

/**
 * Folgt `ersetzt_durch` bis zur gültigen Fassung (A → B → C liefert C). Lädt je
 * Stufe EINMAL für alle Lektionen zusammen. Bricht die Kette hinter B ab (C
 * gelöscht, verdächtig oder unsichtbar), gilt B.
 */
export async function findeNachfolger(
  verweise: readonly Verweis[],
  u: NachfolgeUmgebung,
): Promise<Map<string, Nachfolge>> {
  const fertig = new Map<string, Nachfolge>();
  type Lauf = { start: string; ziel: string; gesehen: Set<string>; bisher: Nachfolge | null };
  let offen: Lauf[] = verweise.flatMap((v) => {
    const ziel = typeof v.ersetzt_durch === 'string' ? v.ersetzt_durch.trim() : '';
    return ziel ? [{ start: v.topic, ziel, gesehen: new Set([v.topic]), bisher: null }] : [];
  });
  const geladen = new Map<string, string | null>();
  for (let stufe = 0; offen.length > 0; stufe++) {
    const fehlt = [...new Set(offen.map((l) => l.ziel))].filter((t) => !geladen.has(t));
    if (fehlt.length > 0) for (const [k, v] of await u.lade(fehlt)) geladen.set(k, v);
    const weiter: Lauf[] = [];
    for (const l of offen) {
      const ende = (n: Nachfolge) => fertig.set(l.start, l.bisher ?? n);
      if (l.gesehen.has(l.ziel)) { fertig.set(l.start, l.ziel === l.start ? { art: 'ring' } : (l.bisher ?? { art: 'ring' })); continue; }
      const inhalt = geladen.get(l.ziel) ?? null;
      if (inhalt === null) { ende({ art: 'geloescht', topic: l.ziel }); continue; }
      // Reihenfolge zählt: eine unsichtbare Fassung verrät auch nicht, dass sie markiert ist.
      if (!u.sichtbar(inhalt)) { ende({ art: 'unsichtbar' }); continue; }
      if (u.verdaechtig(inhalt)) { ende({ art: 'verdacht' }); continue; }
      const gueltig: Nachfolge = { art: 'gueltig', topic: l.ziel, inhalt };
      const dann = naechste(inhalt);
      if (!dann || stufe >= LADE_TIEFE) { fertig.set(l.start, gueltig); continue; }
      l.gesehen.add(l.ziel);
      weiter.push({ ...l, ziel: dann, bisher: gueltig });
    }
    offen = weiter;
  }
  return fertig;
}

export interface Ersetzbar {
  key: string;
  content: string;
  wortBelege?: number;
  wortGewicht?: number;
  semScore?: number;
  lokalNaehe?: number;
  ckgScore?: number;
}

const BELEGE = ['wortBelege', 'wortGewicht', 'semScore', 'lokalNaehe', 'ckgScore'] as const;
const LEKTION = 'cachly:lesson:best:';

/**
 * Setzt die gültigen Fassungen an die Stelle der ersetzten. Steht die
 * Nachfolgerin schon in der Liste, rückt sie auf den besseren der beiden Plätze.
 * Je Lektion bleibt genau EIN Eintrag. Liefert zu jeder verdrängten Fassung ihre
 * Nachfolgerin.
 */
export function setzeNachfolger<T extends Ersetzbar>(
  treffer: readonly T[],
  nachfolge: ReadonlyMap<string, Nachfolge>,
): { liste: T[]; verdraengt: Array<{ alt: string; neu: string }> } {
  const liste: T[] = [];
  const platz = new Map<string, number>();
  const verdraengt: Array<{ alt: string; neu: string }> = [];
  for (const t of treffer) {
    const thema = t.key.startsWith(LEKTION) ? t.key.slice(LEKTION.length) : '';
    const n = thema ? nachfolge.get(thema) : undefined;
    const e: T = n?.art === 'gueltig' ? { ...t, key: LEKTION + n.topic, content: n.inhalt } : t;
    if (n?.art === 'gueltig') verdraengt.push({ alt: thema, neu: n.topic });
    const da = platz.get(e.key);
    if (da === undefined) { platz.set(e.key, liste.length); liste.push(e); continue; }
    const bestehend = { ...liste[da]! };
    for (const b of BELEGE) {
      const w = Math.max(bestehend[b] ?? -Infinity, e[b] ?? -Infinity);
      if (Number.isFinite(w)) bestehend[b] = w;
    }
    liste[da] = bestehend;
  }
  return { liste, verdraengt };
}

/** So viele gültige, belegte Treffer rücken vor eine ausdrücklich veraltete. */
export const VERALTET_HINTER = 3;

/**
 * Ausdrücklich veraltet: jemand hat nachgeprüft und etwas anderes gefunden, oder
 * die Tatsache hatte ein Ablaufdatum, das vorbei ist. NICHT das Alter: ein Verfall
 * nach Alter riss am 19.08.2026 alle Messgrenzen.
 */
export function istVeraltet(inhalt: string, jetzt: number = Date.now()): boolean {
  try {
    const l = JSON.parse(inhalt) as Record<string, unknown> | null;
    if (!l || typeof l !== 'object') return false;
    if (typeof l.pruefung_gefallen_am === 'string' && l.pruefung_gefallen_am) return true;
    // Mit `ersetzt_durch` ist gilt_bis nur die Spur der Ersetzung. Steht der Eintrag
    // trotzdem noch hier, ist die Nachfolgerin gelöscht und die alte gilt wieder.
    return !l.ersetzt_durch && Date.parse(String(l.gilt_bis ?? '')) < jetzt;
  } catch { return false; }
}

/**
 * Rückt veraltete Treffer hinter bis zu VERALTET_HINTER gültige, belegte. Nichts
 * fällt heraus, und ohne gültigen Beleg dahinter bleibt die Reihenfolge stehen.
 */
export function stufeVeraltetesAb<T extends { key: string; content: string }>(
  treffer: readonly T[],
  belegt: (t: T) => boolean,
  jetzt: number = Date.now(),
): T[] {
  const alt = treffer.filter((t) => t.key.startsWith(LEKTION) && istVeraltet(t.content, jetzt));
  if (alt.length === 0) return [...treffer];
  const raus = new Set(alt);
  const aus = treffer.filter((t) => !raus.has(t));
  // Platz hinter dem dritten gültigen Beleg (oder dem letzten, wenn es weniger sind).
  let hinter = 0;
  for (let i = 0, n = 0; i < aus.length && n < VERALTET_HINTER; i++) if (belegt(aus[i]!)) { hinter = i + 1; n++; }
  let eingefuegt = 0;
  for (const [platz, t] of treffer.entries()) {
    if (!raus.has(t)) continue;
    aus.splice(Math.max(platz, hinter + eingefuegt), 0, t);
    eingefuegt++;
  }
  return aus;
}
