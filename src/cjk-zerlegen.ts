/**
 * Die Zerlegung von japanischem, koreanischem und chinesischem Text in Woerter.
 * Reines Blattmodul ohne Importe, damit `search.ts`, `rangfolge.ts` und der
 * gebuendelte Hook es alle benutzen koennen, ohne einen Zyklus zu bilden.
 *
 * ── Die Luecke ───────────────────────────────────────────────────────────────
 *
 * Die Wortsuche (`search.ts`) kennt CJK seit langem: Bigramme, Katakana nach
 * Romaji, Synonyme EN <-> JA <-> ZH <-> KO. Die zweite Stufe und das Tor des
 * Hooks nicht. `inhaltsWoerter` (rangfolge.ts) und `torWoerter`
 * (einblendung-kern.ts) schnitten bei `[^a-z0-9]` jedes japanische,
 * koreanische und chinesische Zeichen weg. Ein Prompt wie
 * `本番環境デプロイ前にマイグレーションを実行` ergab eine LEERE Wortliste,
 * `selectRelevant` brach bei `torWoerter(prompt).length === 0` sofort ab, und
 * der Hook blendete NICHTS ein, egal was die Suche gefunden haette.
 *
 * ── Was hier steht ───────────────────────────────────────────────────────────
 *
 *  A  NFKC. Vollbreite Buchstaben (`Ｄｏｃｋｅｒ`) und halbbreite Katakana
 *     (`ﾃﾞﾌﾟﾛｲ`) werden zur Normalform. NUR in Texten mit CJK-Schrift: ein
 *     deutscher Text aendert sich nicht (NFKC wuerde auch `ﬁ`, `²`, `™` anfassen).
 *  B  Echte Wortgrenzen aus dem ICU-Woerterbuch von Node (`Intl.Segmenter`,
 *     keine neue Abhaengigkeit, laeuft auch im gebuendelten Hook). Blinde
 *     Bigramme ueber Wortgrenzen erzeugen Geistertreffer: `東京都庁` ergibt
 *     `京都`. Hier gibt es Bigramme nur INNERHALB eines Wortes mit mehr als zwei
 *     Zeichen. Zwei Nachbesserungen, weil ICU Fachwoerter zerlegt:
 *       - Benachbarte Katakana-Stuecke werden wieder verbunden
 *         (`マイ` `グレー` `ション` -> `マイグレーション`; `グレー` heisst "grau").
 *       - Benachbarte Han-Stuecke, die zusammen ein Eintrag der Synonymtabelle
 *         sind, werden verbunden (`数据` `库` -> `数据库`).
 *  C  Koreanisch trennt nicht per Woerterbuch, sondern per Leerzeichen, haengt
 *     aber die Grammatik an das Nomen (`배포를`, `마이그레이션에서`). Die Partikel
 *     am Wortende werden abgetrennt; der Stamm bleibt mindestens zwei Silben lang.
 *  D  Hiragana-Stuecke allein (`に`, `を`, `しました`) sind Grammatik und fallen
 *     weg. Einzelzeichen auch.
 *
 * Fehlt `Intl.Segmenter` (Node ohne ICU), faellt die Zerlegung auf ganze
 * Schriftlaeufe zurueck. Nichts bricht ab.
 */

/** Schriftzeichen, die den CJK-Zweig ausloesen (Kana, Han, Hangul, halbbreite Katakana). */
const CJK_AUSLOESER = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af\uff66-\uff9f]/;
/** Ein zusammenhaengender Lauf: Han/Kana oder Hangul. */
const LAUF_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+|[\uac00-\ud7af]+/g;
export const HANGUL_RE = /^[\uac00-\ud7af]+$/;
export const KATAKANA_RE = /^[\u30a1-\u30fa\u30fc\u30fd\u30fe]+$/;
export const HIRAGANA_RE = /^[\u3041-\u309f]+$/;
export const HAN_RE = /^[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+$/;
/** Ein einzelnes CJK-Zeichen (nach NFKC; ohne halbbreite Formen). */
export const CJK_ZEICHEN = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/;

/** Ob der Text CJK-Schrift enthaelt. Nur dann gilt der CJK-Zweig. */
export function hatCjk(text: string): boolean {
  return CJK_AUSLOESER.test(text);
}

/** Der Text in Vergleichsform: NFKC, aber nur mit CJK-Schrift. Sonst derselbe Text. */
export function cjkNormal(text: string): string {
  return hatCjk(text) ? text.normalize('NFKC') : text;
}

/**
 * Der Heuhaufen fuer das Tor: klein geschrieben, bei CJK-Schrift in Normalform.
 * Ohne CJK-Schrift exakt `toLowerCase()` wie bisher.
 */
export function heuhaufenText(text: string): string {
  return cjkNormal(text).toLowerCase();
}

// ── Stopwoerter ─────────────────────────────────────────────────────────────
// Bewusst klein: Einzelzeichen und reine Hiragana-Stuecke fallen ohnehin weg.

export const CJK_STOPP = new Set(
  ('以前 以降 以後 以上 以下 場合 必要 可能 ため '
   + '我们 你们 他们 这个 那个 什么 怎么 如何 可以 需要 一个 之前 之后 之後 以及 或者 因为 所以 但是 如果 已经 没有 不是 就是 还是 是否 应该 请问 '
   + '그리고 그러나 하지만 그래서 때문에 어떻게 무엇 어떤 어디 언제 이것 그것 저것 우리 이렇게 그렇게 어느 모든 매우 또는 이후 이전 전에 후에 '
   + '있는 하는 위해 위한 대한 통해 경우 합니다 했습니다 입니다 있습니다 됩니다 하고 해서').split(/\s+/),
);

/** Koreanische Partikel, laengste zuerst. */
const KO_PARTIKEL = [
  '에서는', '에서도', '으로는', '에게서', '에서', '으로', '에게', '부터', '까지', '에는', '에도', '로는', '처럼', '보다', '한테', '께서', '이나', '라고', '로서', '로써',
  '은', '는', '이', '가', '을', '를', '의', '에', '로', '도', '만', '과', '와',
];

/** Der Stamm eines koreanischen Wortes ohne Partikel; gleich dem Wort, wenn keiner passt. */
export function koreanischerStamm(wort: string): string {
  for (const p of KO_PARTIKEL) {
    if (wort.length - p.length >= 2 && wort.endsWith(p)) return wort.slice(0, -p.length);
  }
  return wort;
}

// ── ICU-Zerlegung ───────────────────────────────────────────────────────────

type Zerleger = { segment(s: string): Iterable<{ segment: string; isWordLike?: boolean }> };
let _zerleger: Zerleger | null | undefined;

function zerleger(): Zerleger | null {
  if (_zerleger !== undefined) return _zerleger;
  try {
    const Seg = (Intl as unknown as { Segmenter?: new (l?: string, o?: object) => Zerleger }).Segmenter;
    // 'en' statt der Prozess-Sprache: die CJK-Zerlegung haengt an der Schrift, nicht an der
    // Sprache; eine feste Angabe haelt das Ergebnis auf jedem Rechner gleich.
    _zerleger = typeof Seg === 'function' ? new Seg('en', { granularity: 'word' }) : null;
  } catch {
    _zerleger = null;
  }
  return _zerleger;
}

/** Ob die ICU-Zerlegung hier verfuegbar ist (fuer Tests). */
export function hatIcuZerlegung(): boolean {
  return zerleger() !== null;
}

/** Nur fuer Tests: den Zwischenspeicher des Zerlegers leeren, damit ein Rueckfall pruefbar ist. */
export function zerlegerVergessen(): void {
  _zerleger = undefined;
}

/** Die Nachbar-Zeichenpaare INNERHALB eines Wortes. */
export function bigramme(wort: string): string[] {
  const aus: string[] = [];
  for (let i = 0; i < wort.length - 1; i++) aus.push(wort[i] + wort[i + 1]);
  return aus;
}

/** Han-Stuecke zusammenfuegen, wenn die Verbindung ein Eintrag ist (bis 3 Stuecke). */
export function verbindeHan(teile: string[], istEintrag: (wort: string) => boolean): string[] {
  const aus: string[] = [];
  let i = 0;
  while (i < teile.length) {
    let verbunden = false;
    if (HAN_RE.test(teile[i])) {
      for (let n = Math.min(3, teile.length - i); n >= 2 && !verbunden; n--) {
        const fenster = teile.slice(i, i + n);
        if (!fenster.every((t) => HAN_RE.test(t))) continue;
        const wort = fenster.join('');
        if (istEintrag(wort)) {
          aus.push(wort);
          i += n;
          verbunden = true;
        }
      }
    }
    if (!verbunden) { aus.push(teile[i]); i++; }
  }
  return aus;
}

/** Katakana-Stuecke zusammenfuegen: ICU zerlegt `マイグレーション` in `マイ` `グレー` `ション`. */
function verbindeKatakana(teile: string[]): string[] {
  const aus: string[] = [];
  for (const t of teile) {
    const letzte = aus.length > 0 ? aus[aus.length - 1] : '';
    if (KATAKANA_RE.test(t) && letzte !== '' && KATAKANA_RE.test(letzte)) aus[aus.length - 1] = letzte + t;
    else aus.push(t);
  }
  return aus;
}

/**
 * Die Wortstuecke eines Han/Kana-Laufs (schon normalisiert): ICU-Woerter,
 * Katakana verbunden. Ohne ICU der ganze Lauf als ein Stueck.
 */
export function icuStuecke(lauf: string): string[] {
  const z = zerleger();
  if (!z) return [lauf];
  const teile: string[] = [];
  for (const s of z.segment(lauf)) {
    if (s.isWordLike !== false) teile.push(s.segment);
  }
  return verbindeKatakana(teile);
}

/** Die Schriftlaeufe (Han/Kana oder Hangul) eines Textes, normalisiert und klein. */
export function cjkLaeufe(text: string): string[] {
  if (!hatCjk(text)) return [];
  return text.normalize('NFKC').toLowerCase().match(LAUF_RE) ?? [];
}

/**
 * Die Woerter eines Textes fuer das Nachschlagen in der Synonymtabelle: ICU-Woerter
 * (ohne Hiragana-Grammatik und Einzelzeichen) und bei Koreanisch Wort und Stamm.
 * `istEintrag` verbindet Han-Stuecke zu Tabelleneintraegen (`数据` `库` -> `数据库`).
 */
export function nachschlagWoerter(text: string, istEintrag: (wort: string) => boolean): string[] {
  const aus: string[] = [];
  const nimm = (w: string) => { if (!aus.includes(w)) aus.push(w); };
  for (const lauf of cjkLaeufe(text)) {
    if (HANGUL_RE.test(lauf)) {
      nimm(lauf);
      const stamm = koreanischerStamm(lauf);
      if (stamm !== lauf) nimm(stamm);
      continue;
    }
    for (const teil of verbindeHan(icuStuecke(lauf), istEintrag)) {
      if (teil.length >= 2 && !HIRAGANA_RE.test(teil)) nimm(teil);
    }
  }
  return aus;
}
