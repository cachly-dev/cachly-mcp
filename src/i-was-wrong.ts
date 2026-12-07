/**
 * "I Was Wrong" — Kandidatenwahl fuer Failure-Attribution beim Schreiben.
 *
 * Vorher (bis 07.12.2026): brain.ts lud bis zu 50 beliebige Lektionen einzeln
 * per `await redis.get(k)` und meldete den ERSTEN Treffer mit >= 1 gemeinsamen
 * Wort (> 2 Zeichen). Damit loeste das deutsche Stoppwort "und" falsche
 * Projekt-Quertreffer aus (`bench:state-bench-...-und-...` -> `kanzlei:...-und-...`)
 * und verbrannte bis zu 50 serielle Netz-Abrufe beim Schreiben.
 *
 * Jetzt: reine Schluessel-Vorauswahl ohne Netz, Stoppwort-Filter (DE+EN),
 * Namensraum-Trennung am ersten `:` (fremde Projekte brauchen >= 2 starke
 * gemeinsame Fachwoerter >= 4 Zeichen) und Sortierung nach Trefferstaerke.
 */

const STOPPWOERTER = new Set([
  // Deutsch
  'und', 'oder', 'mit', 'von', 'vom', 'aus', 'bei', 'beim', 'auf', 'fuer',
  'fur', 'zur', 'zum', 'der', 'die', 'das', 'den', 'dem', 'des', 'ein',
  'eine', 'einen', 'einem', 'einer', 'nicht', 'kein', 'keine', 'ohne',
  'nach', 'vor', 'ueber', 'uber', 'unter', 'durch', 'gegen', 'bis', 'als',
  'wie', 'nur', 'noch', 'auch', 'schon', 'mehr', 'wird', 'sind', 'war',
  'hat', 'haben', 'kann', 'alle', 'neu', 'alt', 'jetzt', 'hier', 'dort',
  'statt', 'wenn', 'dann', 'weil', 'aber', 'sich',
  // Englisch
  'the', 'and', 'for', 'with', 'from', 'not', 'all', 'use', 'using', 'via',
  'after', 'before', 'into', 'over', 'under', 'per', 'new', 'old', 'now',
  'only', 'still', 'just', 'that', 'this', 'when', 'then', 'than', 'but',
  'are', 'was', 'were', 'has', 'have', 'can', 'will', 'out', 'off', 'too',
  // Generische Themen-Verben
  'fix', 'bug', 'test', 'tests', 'update', 'check', 'add', 'set', 'get',
  'run', 'build', 'error', 'fail', 'failed', 'issue', 'probe',
]);

export interface ZerlegtesThema {
  /** Namensraum vor dem ersten `:`, klein geschrieben — oder leer. */
  praefix: string;
  /** Bedeutende Fachwoerter im Rest (ohne Stoppwoerter, reine Zahlen, v-Nummern). */
  woerter: string[];
}

const ZAHL_ODER_VERSION = /^v?\d+(?:[._]\d+)*$/i;

export function zerlegeThema(topic: string): ZerlegtesThema {
  const klein = String(topic ?? '').trim().toLowerCase();
  const doppelpunkt = klein.indexOf(':');
  const praefix = doppelpunkt > 0 ? klein.slice(0, doppelpunkt) : '';
  const koerper = doppelpunkt > 0 ? klein.slice(doppelpunkt + 1) : klein;
  const gesehen = new Set<string>();
  const woerter: string[] = [];
  for (const roh of koerper.split(/[:\-_/.\s]+/)) {
    if (roh.length < 3) continue;
    if (ZAHL_ODER_VERSION.test(roh)) continue;
    if (STOPPWOERTER.has(roh)) continue;
    if (gesehen.has(roh)) continue;
    gesehen.add(roh);
    woerter.push(roh);
  }
  return { praefix, woerter };
}

export interface IWasWrongKandidat {
  key: string;
  topic: string;
  gleichesPraefix: boolean;
  treffer: number;
  zeichenSumme: number;
}

const BEST_PRAEFIX = 'cachly:lesson:best:';

/**
 * Waehlt aus den vorhandenen `cachly:lesson:best:*`-Schluesseln die besten
 * Kandidaten fuer eine moegliche Vorbeuge-Lektion — rein lokal ohne Redis-GET.
 */
export function waehleIWasWrongKandidaten(
  zielTopic: string,
  alleKeys: readonly string[],
  maxKandidaten = 10,
): IWasWrongKandidat[] {
  const ziel = zerlegeThema(zielTopic);
  if (ziel.woerter.length === 0) return [];
  const zielSet = new Set(ziel.woerter);
  const zielKlein = zielTopic.trim().toLowerCase();

  const trefferListe: IWasWrongKandidat[] = [];
  for (const key of alleKeys) {
    if (!key.startsWith(BEST_PRAEFIX)) continue;
    const topic = key.slice(BEST_PRAEFIX.length);
    if (!topic || topic.trim().toLowerCase() === zielKlein) continue;

    const kand = zerlegeThema(topic);
    if (kand.woerter.length === 0) continue;

    const gemeinsam = kand.woerter.filter((w) => zielSet.has(w));
    if (gemeinsam.length === 0) continue;

    const beidePraefix = ziel.praefix !== '' && kand.praefix !== '';
    const gleichesPraefix = beidePraefix && ziel.praefix === kand.praefix;
    const fremdesPraefix = beidePraefix && ziel.praefix !== kand.praefix;
    const starkeGemeinsam = gemeinsam.filter((w) => w.length >= 4);

    // Verschiedene Projekt-/Bereichs-Namensraeume (z. B. bench: vs. kanzlei:)
    // duerfen nicht ueber ein einzelnes Wort oder Stoppwort quermatching ausloesen.
    if (fremdesPraefix) {
      if (starkeGemeinsam.length < 2) continue;
    } else if (gleichesPraefix) {
      // Gleicher Namensraum: mindestens 1 starkes Fachwort (>= 4 Zeichen) im Koerper.
      if (starkeGemeinsam.length < 1) continue;
    } else {
      // Mindestens ein Thema ohne Namensraum: mindestens 2 starke Fachwoerter.
      if (starkeGemeinsam.length < 2) continue;
    }

    const zeichenSumme = starkeGemeinsam.reduce((acc, w) => acc + w.length, 0);
    trefferListe.push({
      key,
      topic,
      gleichesPraefix,
      treffer: starkeGemeinsam.length,
      zeichenSumme,
    });
  }

  trefferListe.sort((a, b) =>
    Number(b.gleichesPraefix) - Number(a.gleichesPraefix)
    || b.treffer - a.treffer
    || b.zeichenSumme - a.zeichenSumme
    || a.topic.localeCompare(b.topic),
  );
  return trefferListe.slice(0, maxKandidaten);
}
