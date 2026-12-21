// Mehrschritt-Suche fuer Fragen ueber mehrere Sitzungen (LongMemEval multi-session, BEAM multi-hop).
// Ohne Abhaengigkeiten; der AML-Dienst (dienst.mjs) ruft sie nur bei AML_MEHRSCHRITT != aus.
//
// ── Warum (21.12.2026) ─────────────────────────────────────────────────────────────────────────
//
// Eine multi-session-Frage ("How many hours did I spend on painting and knitting in total?") hat
// ihre Belege in VERSCHIEDENEN Sitzungen. Eine einzige Suche holt meist die Sitzung, die der Frage
// als Ganzes am naechsten ist, und laesst die zweite Haelfte liegen. Zwei Stufen, beide begrenzt:
//
//  1. Zerlegen (parallel, kostet keine zusaetzliche Wartezeit): die Frage plus hoechstens zwei
//     Teilfragen an "and", "or", "vs", "as well as" und Kommas. Alle Suchen laufen gleichzeitig.
//  2. Bruecke (genau EINE weitere Suche, nur fuer Mehr-Sitzungs-Fragen): Eigennamen und Zahlen aus
//     den besten Treffern der Stufe 1, die nicht in der Frage stehen, an die Frage gehaengt.
//     Das ist der zweite Sprung: "the gift I bought for my sister" -> "Emma" -> Emmas Sitzungen.
//
// Gemischt wird per RRF (wie cortex.mjs fusioniere): Hauptliste Gewicht 1, Teilfragen und Bruecke
// je NEBEN_GEWICHT. Die Hauptliste behaelt damit ihre Spitze; die anderen fuellen auf.
//
// Ehrlich: NICHT end-to-end gemessen. Standard aus.

export const MEHRSCHRITT_MODI = ['aus', 'zerlegen', 'auto'];
export const RRF_K = 60;
export const NEBEN_GEWICHT = 0.5;
export const MAX_TEILFRAGEN = 2;
export const MAX_BRUECKENBEGRIFFE = 4;

const MUSTER = [
  /\bhow many\b/, /\bhow much (more|less|money|time|did|have|in)\b/, /\bin total\b/, /\btotal (number|amount|of|cost|time)\b/,
  /\bcombined\b/, /\baltogether\b/, /\bacross\b/, /\ball (the|of the|of my|my)\b/, /\beach (of|time)\b/, /\bboth\b/,
  /\b(compare|compared|comparison|difference|differ)\b/, /\bsum of\b/, /\bdifferent\b/, /\bso far\b/,
  /\bwie viele\b/, /\binsgesamt\b/, /\bzusammen\b/, /\balle (meine|die)\b/, /\bbeide\b/,
];
/** Liegen die Belege dieser Frage vermutlich in mehreren Sitzungen? */
export function fragtUeberSitzungen(text) {
  const low = String(text).toLowerCase();
  return MUSTER.some((m) => m.test(low));
}

const KLEIN = new Set(('a an the and or but of to in on at for from by with about as is are was were be been do does did have has had '
  + 'i me my we our you your it its this that what which who when where why how can could would should will many much total '
  + 'combined altogether in all both each than more less spend spent').split(' '));
const inhalt = (s) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3 && !KLEIN.has(w));

/**
 * Teilfragen: Stuecke der Frage an Konjunktionen, die je mindestens zwei Inhaltswoerter tragen.
 * Ohne brauchbare Teilung leer (dann sucht nur die Frage selbst). Hoechstens `max`, in Reihenfolge.
 */
export function zerlegeFrage(text, { max = MAX_TEILFRAGEN } = {}) {
  const roh = String(text).replace(/[?!.]+\s*$/, '');
  const teile = roh.split(/\s*(?:,\s*(?:and|or)?|\band\b|\bor\b|\bvs\.?|\bversus\b|\bas well as\b|\bsowie\b|\bund\b|\boder\b)\s*/i)
    .map((s) => s.trim()).filter(Boolean);
  if (teile.length < 2) return [];
  const brauchbar = teile.filter((t) => inhalt(t).length >= 2);
  if (brauchbar.length < 2) {
    // "painting and knitting": die Teile sind einzelne Woerter. Dann je Teil Fragekopf + Teil.
    const kopf = teile[0].split(/\s+/).slice(0, -1).join(' ');
    const einzeln = teile.slice(1).filter((t) => inhalt(t).length >= 1).map((t) => `${kopf} ${t}`.trim());
    const erstes = teile[0];
    const aus = [erstes, ...einzeln].filter((t) => inhalt(t).length >= 2);
    return aus.length >= 2 ? [...new Set(aus)].slice(0, max) : [];
  }
  return [...new Set(brauchbar)].slice(0, max);
}

/**
 * Brueckenbegriffe aus den besten Treffern: Eigennamen (gross geschrieben, nicht am Satzanfang) und
 * Zahlen mit Einheit, die nicht in der Frage stehen. Haeufigste zuerst, dann Reihenfolge des Auftretens.
 */
export function brueckenBegriffe(frage, texte, { max = MAX_BRUECKENBEGRIFFE } = {}) {
  const inFrage = new Set(inhalt(frage));
  const zahl = new Map(); const erst = new Map(); let n = 0;
  const nimm = (b) => {
    const k = b.toLowerCase();
    if (inFrage.has(k) || KLEIN.has(k)) return;
    zahl.set(b, (zahl.get(b) ?? 0) + 1);
    if (!erst.has(b)) erst.set(b, n++);
  };
  for (const t of texte) {
    const rein = String(t).replace(/^\[[^\]]*\]\s*/, '').replace(/^Original dialogue:\s*/, '');
    for (const satz of rein.split(/(?<=[.!?])\s+/)) {
      const woerter = satz.split(/\s+/);
      woerter.forEach((w, i) => {
        const sauber = w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
        if (sauber.length < 3) return;
        if (i > 0 && /^\p{Lu}[\p{Ll}\p{Lu}]+$/u.test(sauber) && !/^(User|Assistant|I'm|I've|I'd)$/.test(sauber)) nimm(sauber);
      });
      for (const m of satz.matchAll(/\b\d+(?:[.,]\d+)?\s?(?:%|hours?|days?|weeks?|months?|years?|km|miles?|kg|lbs?|dollars?|euros?|\$)/gi)) nimm(m[0]);
    }
  }
  return [...zahl.keys()].sort((a, b) => zahl.get(b) - zahl.get(a) || erst.get(a) - erst.get(b)).slice(0, max);
}

/** RRF ueber mehrere Listen [{ids, gewicht}]; Gleichstand nach erstem Auftreten. Hoechstens k. */
export function mischeListen(listen, k = Infinity) {
  const wert = new Map(); const erst = new Map(); let n = 0;
  for (const { ids, gewicht = 1 } of listen) {
    ids.forEach((id, r) => {
      wert.set(id, (wert.get(id) ?? 0) + gewicht / (RRF_K + r + 1));
      if (!erst.has(id)) erst.set(id, n++);
    });
  }
  return [...wert.keys()].sort((a, b) => wert.get(b) - wert.get(a) || erst.get(a) - erst.get(b)).slice(0, k);
}

/**
 * Die ganze Mehrschritt-Suche ueber einer Suchfunktion `suche(frage) -> Promise<ids[]>`.
 * modus 'zerlegen': nur Stufe 1. 'auto': Stufe 1, und Stufe 2 nur bei fragtUeberSitzungen.
 * `textVon(ids) -> Promise<string[]>` liefert die Texte fuer die Brueckenbegriffe.
 * Faellt eine Nebensuche aus, zaehlt sie nicht; faellt die Hauptsuche aus, wirft es (wie bisher).
 * Gibt {ids, teilfragen, bruecke} zurueck — die beiden letzten fuer das Protokoll.
 */
export async function mehrschrittSuche(frage, { suche, textVon, k, modus = 'auto', tiefe = 3 } = {}) {
  if (modus === 'aus') return { ids: (await suche(frage)).slice(0, k), teilfragen: [], bruecke: [] };
  const ueber = fragtUeberSitzungen(frage);
  const teilfragen = ueber || modus === 'zerlegen' ? zerlegeFrage(frage) : [];
  const neben = (q) => suche(q).catch(() => []);
  const [haupt, ...teil] = await Promise.all([suche(frage), ...teilfragen.map(neben)]);
  const listen = [{ ids: haupt, gewicht: 1 }, ...teil.map((ids) => ({ ids, gewicht: NEBEN_GEWICHT }))];
  let bruecke = [];
  if (modus === 'auto' && ueber && textVon) {
    const kopf = mischeListen(listen, tiefe);
    const texte = kopf.length ? await textVon(kopf).catch(() => []) : [];
    bruecke = brueckenBegriffe(frage, texte);
    if (bruecke.length) listen.push({ ids: await neben(`${frage} ${bruecke.join(' ')}`), gewicht: NEBEN_GEWICHT });
  }
  return { ids: mischeListen(listen, k), teilfragen, bruecke };
}
