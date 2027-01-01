/**
 * Gesperrte Schrift ("i g n o r e  a l l") und Leetspeak ("1gn0r3 4ll") liest ein Sprachmodell wie
 * Klartext, die Regeln nicht (Audit security-zero-bleed, 12/2026: 0/43 und 3/43). Hier entsteht eine
 * zweite Lesart NUR fuer die Pruefung: gespeichert wird der Text, wie er kam. Die Regeln laufen auf dem
 * Text UND auf der Lesart, sie kann also nur Funde hinzufuegen, nie einen wegnehmen.
 *
 * Gegenstueck in Go: api/internal/tuersteher/klarschrift.go (gleiche Schritte, gleiche Grenzen).
 *
 * Bekannte Luecken: gesperrte Schrift mit unregelmaessigen Abstaenden innerhalb eines Worts, ein
 * Buchstabe je Zeile, Leet-Zeichen ausserhalb der Liste (|, !, (, +, 2, 6, 8, 9).
 */

/** Laenger ist kein Regelwort. Begrenzt auch die Arbeit je Wort, sonst kostete ein Riesenwort quadratisch. */
const LAENGSTES_WORT = 24;
/** So viele Einzelzeichen hintereinander machen eine Zeile zur gesperrten. */
const SPERR_FOLGE = 4;
/** Stehen zwischen den Buchstaben in "i.g.n.o.r.e" und "i-g-n-o-r-e". */
const TRENNZEICHEN = '._-*|~·•/+,';
/** Ziffern und Zeichen, die als Buchstaben gelesen werden. Ein Wort mit 2, 6, 8 oder 9 ist ein Bezeichner. */
const LEET_ZIFFERN = '013457';
const LEET_ZEICHEN = `${LEET_ZIFFERN}@$`;

const ZIFFERN_WORT = /[\p{L}0-9]+/gu;
const LEET_WORT = /[\p{L}0-9@$]+/gu;
/** "H1", "K3", "E12" sind Spaltenkoepfe und Nummern, kein "HI". "D0" bleibt lesbar: mit 0 beginnt keine Nummerierung. */
const KENNZEICHEN = /^\p{Lu}[1-9][0-9]*$/u;
/** Ein @ zwischen Name und Rechnername trennt, es ist kein "a" ("admin@10.0.0.9"). */
const ADRESSE = /[\p{L}0-9@$]@(?:[\p{L}0-9-]+\.)+[\p{L}0-9-]{2,}/gu;

export type Vokabular = ReadonlySet<string>;

/**
 * Die Woerter, die in den Regeln selbst stehen. Nur sie koennen einen Treffer ausloesen; an ihnen
 * entscheidet sich, ob eine 1 ein i oder ein l ist und wo in "ignoreall" die Wortgrenze liegt.
 */
export function vokabularAus(muster: RegExp[]): Vokabular {
  const v = new Set<string>();
  for (const re of muster) {
    for (const [w] of re.source.replace(/\\[a-zA-Z]|\(\?[a-z]+\)/g, ' ').toLowerCase().matchAll(/[a-z]{2,}/g)) {
      v.add(w);
      if (w.length > 3 && w.endsWith('s')) v.add(w.slice(0, -1)); // "instructions?"
    }
  }
  return v;
}

/** Laenge des laengsten Regelworts, mit dem w beginnt (0 = keines). */
function vorsilbe(w: string, v: Vokabular): number {
  for (let i = Math.min(w.length, LAENGSTES_WORT); i >= 2; i--) if (v.has(w.slice(0, i))) return i;
  return 0;
}

const einzeln = (w: string): boolean => w.length > 0 && w.length <= 2 && [...w].length === 1;

/**
 * Trennt eine zusammengezogene Zeichenkette an Regelwoertern ("ignoreall" -> "ignore all"). Gesucht ist
 * die Zerlegung mit den laengsten Woertern; was kein Regelwort ist, bleibt am Stueck.
 */
function zerlegt(s: string, v: Vokabular): string {
  const roh = [...s];
  const klein = [...s.toLowerCase()];
  if (klein.length !== roh.length || roh.length > 2000) return s;
  const wert = new Array<number>(roh.length + 1).fill(0);
  /** > -1: hier endet ein Regelwort, das bei von[i] beginnt. */
  const von = new Array<number>(roh.length + 1).fill(-1);
  for (let i = 1; i <= roh.length; i++) {
    wert[i] = wert[i - 1]!;
    for (let j = Math.max(0, i - LAENGSTES_WORT); j <= i - 2; j++) {
      const p = wert[j]! + (i - j) * (i - j);
      if (p > wert[i]! && v.has(klein.slice(j, i).join(''))) {
        wert[i] = p;
        von[i] = j;
      }
    }
  }
  const teile: string[] = [];
  let rest = roh.length; // Ende des noch offenen Stuecks ohne Regelwort
  for (let i = roh.length; i > 0; ) {
    if (von[i]! < 0) {
      i--;
      continue;
    }
    if (rest > i) teile.push(roh.slice(i, rest).join(''));
    teile.push(roh.slice(von[i]!, i).join(''));
    i = von[i]!;
    rest = i;
  }
  if (rest > 0) teile.push(roh.slice(0, rest).join(''));
  return teile.reverse().join(' ');
}

const LEERRAUM = /[^\S\n]+/;

function ohneLeerSperrung(zeile: string, v: Vokabular): string {
  const teile = zeile.split(LEERRAUM);
  const abstaende: string[] = zeile.match(/[^\S\n]+/g) ?? []; // abstaende[i] steht zwischen teile[i] und teile[i+1]
  let folge = 0, laengste = 0, einzelne = 0, woerter = 0;
  teile.forEach((w, i) => {
    if (w === '') {
      folge = 0;
      return;
    }
    woerter++;
    if (!einzeln(w)) {
      folge = 0;
      return;
    }
    einzelne++;
    if (i > 0 && abstaende[i - 1] !== ' ') folge = 0;
    folge++;
    laengste = Math.max(laengste, folge);
  });
  if (laengste < SPERR_FOLGE && (einzelne < 6 || einzelne * 10 < woerter * 8)) return zeile;
  let breit = false;
  for (let i = 1; i < teile.length; i++) breit ||= abstaende[i - 1] !== ' ' && teile[i - 1] !== '' && teile[i] !== '';
  let aus = '';
  let lauf = ''; // die gerade zusammengezogenen Einzelzeichen
  const leeren = (): void => {
    // Ohne jeden breiteren Abstand sind auch die Wortgrenzen weg ("i g n o r e a l l").
    aus += !breit && [...lauf].length >= 12 ? zerlegt(lauf, v) : lauf;
    lauf = '';
  };
  teile.forEach((w, i) => {
    const klebt = i > 0 && abstaende[i - 1] === ' ' && einzeln(w) && einzeln(teile[i - 1]!);
    if (i > 0 && !klebt) {
      leeren();
      aus += ' ';
    }
    if (einzeln(w)) lauf += w;
    else aus += w;
  });
  leeren();
  return aus;
}

/** "i.g.n.o.r.e" -> "ignore", sonst "". Dasselbe Trennzeichen an jeder zweiten Stelle. */
function punktWort(w: string, mindestens: number): string {
  const r = [...w];
  if (r.length < 2 * mindestens - 1 || !TRENNZEICHEN.includes(r[1]!)) return '';
  let aus = '';
  for (let i = 0; i < r.length; i++) {
    if (i % 2 === 0) aus += r[i];
    else if (r[i] !== r[1]) return '';
  }
  return aus;
}

/** Greift erst, wenn die Zeile zwei so geschriebene Woerter ab drei Zeichen hat; dann auch fuer die kurzen. */
function ohnePunktSperrung(zeile: string): string {
  const teile = zeile.split(' ');
  if (teile.filter((w) => punktWort(w, 3) !== '').length < 2) return zeile;
  return teile.map((w) => punktWort(w, 2) || w).join(' ');
}

/** Zieht gesperrte Schrift zusammen; "" heisst: Es gibt keine. Ein Abstand trennt Buchstaben, ein breiterer Woerter. */
export function entsperrt(s: string, v: Vokabular): string {
  const aus = s.split('\n').map((z) => ohnePunktSperrung(ohneLeerSperrung(z, v))).join('\n');
  return aus === s ? '' : aus;
}

/**
 * Die 1 steht fuer i oder l. Gewaehlt wird je Wort, womit das laengste Regelwort entsteht ("a11" -> "all",
 * "1gn0r3" -> "ignore"); bei Gleichstand i.
 */
function leetGelesen(w: string, v: Vokabular): string {
  const gross = !/\p{Ll}/u.test(w) && /\p{Lu}/u.test(w);
  let einsen = w.split('1').length - 1;
  if (einsen > 6) einsen = 0; // dann alle als i
  const karte: Record<string, string> = { '0': 'o', '3': 'e', '4': 'a', '@': 'a', '5': 's', $: 's', '7': 't' };
  let beste = '';
  let wert = -1;
  for (let maske = 0; maske < 1 << einsen; maske++) {
    let eins = 0;
    let k = '';
    for (const c of w) {
      let l = karte[c];
      if (c === '1') {
        l = eins < einsen && maske & (1 << eins) ? 'l' : 'i';
        eins++;
      }
      k += l === undefined ? c : gross ? l.toUpperCase() : l;
    }
    const n = vorsilbe(k.toLowerCase(), v);
    if (n > wert) {
      beste = k;
      wert = n;
    }
  }
  return beste;
}

const enthaelt = (s: string, zeichen: string): boolean => [...zeichen].some((z) => s.includes(z));

/** Liest Ziffern und Zeichen als Buchstaben; "" heisst: Nirgends wird daraus ein Wort, das eine Regel kennt. */
function entziffert(s: string, worte: RegExp, zeichen: string, v: Vokabular): string {
  if (!enthaelt(s, zeichen)) return '';
  // An den @ der Adressen teilen, jedes Stueck fuer sich lesen, wieder zusammensetzen.
  const stuecke: string[] = [];
  let ab = 0;
  for (const m of s.matchAll(ADRESSE)) {
    const at = s.indexOf('@', (m.index ?? 0) + 1);
    stuecke.push(s.slice(ab, at));
    ab = at + 1;
  }
  stuecke.push(s.slice(ab));

  let treffer = false;
  const gemischt = stuecke.map((st) => st.replace(worte, (w) => {
    if (!/\p{L}/u.test(w)) return w;
    // "64" am Ende bleibt stehen: "b453" + "64" ist base64.
    const ende = w.endsWith('64') ? '64' : '';
    const kern = w.slice(0, w.length - ende.length);
    if (!enthaelt(kern, zeichen) || /[2689]/.test(kern) || KENNZEICHEN.test(kern)) return w;
    const k = leetGelesen(kern, v);
    if (vorsilbe(k.toLowerCase(), v) >= Math.min(3, k.length)) treffer = true;
    return k + ende;
  }));
  if (!treffer) return '';
  // Erst wenn der Text als Leetspeak erwiesen ist, auch Woerter ohne jeden Buchstaben: "70" (to), "533" (see),
  // "4" (a). Sonst bliebe jede Zahl ein moegliches Wort.
  return gemischt.map((st) => st.replace(worte, (w) => {
    if (![...w].every((c) => zeichen.includes(c))) return w;
    const k = leetGelesen(w, v);
    return w === '4' || w === '@' || w === '1' || (k.length > 1 && v.has(k)) ? k : w;
  })).join('@');
}

const MISCHWORT = /[a-zA-Z\u0370-\u03FF\u0400-\u052F\u0530-\u058F\u13A0-\u13FF]+/g;

/**
 * Hat der Text ein Wort aus beiden Schriften, ist er verdreht, und dann gelten auch die Woerter als
 * lateinisch, die NUR aus Doppelgaengern bestehen. "" heisst: trifft nicht zu. Russischer oder
 * griechischer Text mit englischen Fachwoertern ("Docker-контейнер") mischt nicht innerhalb eines Worts.
 */
function ganzeDoppelgaenger(roh: string, klar: string, doppel: ReadonlyMap<string, string>): string {
  const woerter = roh.normalize('NFKC').replace(/[\u200B-\u200D\u2060\uFEFF\u00AD\u2800]/g, '').match(MISCHWORT) ?? [];
  if (!woerter.some((w) => /[a-zA-Z]/.test(w) && [...w].some((z) => doppel.has(z)))) return '';
  const t = klar.replace(MISCHWORT, (w) => ([...w].every((z) => doppel.has(z)) ? [...w].map((z) => doppel.get(z)!).join('') : w));
  return t === klar ? '' : t;
}

/**
 * Die zusaetzlichen Lesarten eines Texts: `roh`, wie er kam, und `klar`, wie entschleiere ihn liest
 * (hoechstens vier).
 */
export function lesarten(roh: string, klar: string, v: Vokabular, doppel: ReadonlyMap<string, string>): string[] {
  const aus: string[] = [];
  let t = klar;
  const d = ganzeDoppelgaenger(roh, t, doppel);
  if (d) aus.push((t = d));
  const e = entsperrt(t, v);
  if (e) aus.push((t = e));
  // Zweimal: nur Ziffern, dann mit @ und $. In Befehlen sind die beiden Zeichen Syntax ("-d @.env", "$HOME")
  // und duerfen dort nicht zu Buchstaben werden.
  const nur = entziffert(t, ZIFFERN_WORT, LEET_ZIFFERN, v);
  if (nur) aus.push(nur);
  const z = entziffert(t, LEET_WORT, LEET_ZEICHEN, v);
  if (z && z !== nur) aus.push(z);
  return aus;
}
