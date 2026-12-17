/**
 * Woerter aus japanischem, koreanischem und chinesischem Text fuer die zweite
 * Stufe (Seltenheit, rangfolge.ts) und das Tor der Einblendung
 * (einblendung-kern.ts). Die Zerlegung selbst steht in `cjk-zerlegen.ts`; die
 * Begruendung steht dort.
 *
 * Zwei Mengen, weil Tor und Seltenheit Verschiedenes brauchen:
 *
 *   woerter  Wie im Text, bei Koreanisch der Stamm. Das ist die Menge fuer das
 *            TOR: jedes Wort zaehlt als ein Beleg. Bigramme gehoeren NICHT dazu,
 *            sonst oeffnete ein einziges Wort das Tor mehrfach.
 *   zusatz   Koreanische Vollformen, Bigramme INNERHALB eines Wortes ueber zwei
 *            Zeichen und Romaji (ab vier Zeichen). Das ist Futter fuer die
 *            Seltenheit, nicht fuers Tor.
 */
import { katakanaToRomaji, expandCrossLingual, rueckwaertsSynonyme, CROSS_LINGUAL_MAP } from './search.js';
import {
  CJK_STOPP, CJK_ZEICHEN, HANGUL_RE, HIRAGANA_RE, KATAKANA_RE,
  bigramme, cjkLaeufe, icuStuecke, koreanischerStamm, verbindeHan,
} from './cjk-zerlegen.js';

export { hatCjk, cjkNormal, heuhaufenText } from './cjk-zerlegen.js';

export interface CjkWoerter {
  woerter: string[];
  zusatz: string[];
}

/**
 * Zerlegt die CJK-Schrift eines Textes. Lateinische Teile werden NICHT angefasst,
 * die laufen in den Aufrufern wie bisher. Ohne CJK-Schrift: zwei leere Listen.
 */
export function cjkWoerter(text: string): CjkWoerter {
  const woerter: string[] = [];
  const zusatz: string[] = [];
  const nimm = (w: string) => { if (!woerter.includes(w)) woerter.push(w); };
  const nimmZusatz = (w: string) => { if (!zusatz.includes(w) && !woerter.includes(w)) zusatz.push(w); };
  const istEintrag = (w: string) => CROSS_LINGUAL_MAP.has(w);

  for (const lauf of cjkLaeufe(text)) {
    if (HANGUL_RE.test(lauf)) {
      if (CJK_STOPP.has(lauf)) continue;
      const stamm = koreanischerStamm(lauf);
      if (stamm.length < 2 || CJK_STOPP.has(stamm)) continue;
      nimm(stamm);
      if (stamm !== lauf) nimmZusatz(lauf);
      if (stamm.length > 2) for (const b of bigramme(stamm)) nimmZusatz(b);
      continue;
    }
    for (const teil of verbindeHan(icuStuecke(lauf), istEintrag)) {
      if (teil.length < 2) continue;
      if (HIRAGANA_RE.test(teil)) continue;
      if (CJK_STOPP.has(teil)) continue;
      nimm(teil);
      if (teil.length > 2) for (const b of bigramme(teil)) nimmZusatz(b);
      if (KATAKANA_RE.test(teil)) {
        const romaji = katakanaToRomaji(teil);
        if (romaji.length > 3) nimmZusatz(romaji);
      }
    }
  }
  return { woerter, zusatz };
}

// ── Bruecke zwischen den Sprachen fuer das Tor ──────────────────────────────

const _brueckeGemerkt = new Map<string, readonly string[]>();

/** Die lateinischen Schluessel der Tabelle, einmal gesammelt (fuer gestammte Tor-Woerter). */
let _lateinSchluessel: string[] | null = null;

/**
 * Das Tor stammt seine Woerter (`migration` -> `migratio`, `database` -> `databas`),
 * die Tabelle kennt nur die ganze Form. Zu einem gestammten Wort den Schluessel finden:
 * der kuerzeste, der mit ihm beginnt und hoechstens drei Zeichen laenger ist.
 */
function schluesselZuStamm(stamm: string): string | undefined {
  if (stamm.length < 5) return undefined;
  if (!_lateinSchluessel) {
    _lateinSchluessel = [...CROSS_LINGUAL_MAP.keys()].filter((k) => /^[a-z]+$/.test(k)).sort((a, b) => a.length - b.length);
  }
  return _lateinSchluessel.find((k) => k.length - stamm.length <= 3 && k.startsWith(stamm));
}

/**
 * Die Schreibweisen desselben Begriffs in der anderen Schrift.
 *
 *   Latein-Wort -> seine CJK-Eintraege der Synonymtabelle  (`deploy` -> `デプロイ`, `部署`, `배포`)
 *   CJK-Wort    -> seine lateinischen Eintraege, ab 4 Zeichen (sonst trifft `ci` den halben Bestand),
 *                  vorwaerts und rueckwaerts (`マイグレーション` -> `migration`)
 *
 * Das Tor zaehlt ein getipptes Wort EINMAL, auch wenn es mehrere Eintraege hat.
 */
export function bruecken(wort: string): readonly string[] {
  const gemerkt = _brueckeGemerkt.get(wort);
  if (gemerkt) return gemerkt;
  const istCjk = CJK_ZEICHEN.test(wort);
  let syn: string[] = expandCrossLingual(wort);
  if (istCjk) syn = [...syn, ...rueckwaertsSynonyme(wort)];
  else if (syn.length === 0) {
    const schluessel = schluesselZuStamm(wort);
    if (schluessel) syn = expandCrossLingual(schluessel);
  }
  const aus = syn
    .filter((s) => (istCjk
      ? !CJK_ZEICHEN.test(s) && /^[a-z0-9 .\-]+$/.test(s) && s.length >= 4
      : CJK_ZEICHEN.test(s)))
    .map((s) => s.toLowerCase());
  if (_brueckeGemerkt.size > 50_000) _brueckeGemerkt.clear();
  _brueckeGemerkt.set(wort, aus);
  return aus;
}
