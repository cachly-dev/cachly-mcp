// Der Kasten von `npx -y @cachly-dev/mcp-server@latest demo`.
//
// Anlass (Film D, 28.11.2026, 0.10.283, echte Aufnahme im Repo orbit-shop): die
// rechten Ränder franzten aus. Jede Zeile war von Hand mit padEnd aufgefüllt,
// und padEnd zählt UTF-16-Einheiten, nicht Spalten: ein Emoji wie 🔧 belegt im
// Terminal zwei Spalten, ANSI-Farbcodes keine. So war die Datumszeile 66 statt
// 61 Spalten breit, die Kategoriezeilen nur 42, die Kopfzeile 63.
//
// Hier wird jede Zeile nach ihrer SICHTBAREN Breite aufgefüllt. Der Test prüft,
// dass jede Zeile des Kastens gleich breit ist — auch mit Emojis in
// Commit-Betreffs und langen Projektnamen.

/** Innenbreite des Kastens in Terminal-Spalten (zwischen │ und │). */
export const KASTEN_INNEN = 61;

// Farbcodes wie ESC[33m; ESC per Zeichencode, weil eslint Steuerzeichen in
// Regex-Literalen ablehnt (no-control-regex).
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');
const EMOJI_DARSTELLUNG = /\p{Emoji_Presentation}/u;

function istOstasiatischBreit(cp: number): boolean {
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe4f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
  );
}

/** Breite eines Zeichens in Spalten: 0, 1 oder 2. */
function zeichenBreite(zeichen: string): number {
  const cp = zeichen.codePointAt(0) ?? 0;
  // Verbinder und Kombinationszeichen belegen keine eigene Spalte.
  if (cp === 0x200d || cp === 0xfe0e || cp === 0xfe0f || (cp >= 0x300 && cp <= 0x36f)) return 0;
  if (EMOJI_DARSTELLUNG.test(zeichen) || istOstasiatischBreit(cp)) return 2;
  return 1;
}

/** Sichtbare Breite im Terminal: ohne ANSI-Codes, Emojis zweispaltig. */
export function sichtbareBreite(text: string): number {
  let breite = 0;
  let vorige = 0;
  for (const zeichen of text.replace(ANSI, '')) {
    // U+FE0F macht das Zeichen davor zum zweispaltigen Emoji (⚠️, ❤️).
    if (zeichen === '️') {
      if (vorige === 1) breite += 1;
      vorige = 2;
      continue;
    }
    const b = zeichenBreite(zeichen);
    breite += b;
    if (b > 0) vorige = b;
  }
  return breite;
}

/**
 * Bringt Klartext (ohne ANSI) auf genau `breite` Spalten: zu lang wird mit …
 * gekürzt, zu kurz mit Leerzeichen aufgefüllt.
 */
export function passe(text: string, breite: number): string {
  if (sichtbareBreite(text) <= breite) return text + ' '.repeat(breite - sichtbareBreite(text));
  let aus = '';
  for (const zeichen of text) {
    if (sichtbareBreite(aus + zeichen) > breite - 1) break;
    aus += zeichen;
  }
  aus += '…';
  return aus + ' '.repeat(Math.max(0, breite - sichtbareBreite(aus)));
}

/** Eine Kastenzeile: Inhalt (darf ANSI tragen) rechts auf die Innenbreite aufgefüllt. */
export function kastenZeile(inhalt: string): string {
  return `│${inhalt}${' '.repeat(Math.max(0, KASTEN_INNEN - sichtbareBreite(inhalt)))}│`;
}

const STRICH = '─'.repeat(KASTEN_INNEN);
const OBEN = `┌${STRICH}┐`;
const TRENNER = `├${STRICH}┤`;
const UNTEN = `└${STRICH}┘`;

const grau = (t: string) => `\x1b[90m${t}\x1b[0m`;
const farbe = (code: number, t: string) => `\x1b[${code}m${t}\x1b[0m`;

export interface DemoDaten {
  kopf: string;
  commits: number;
  zeitraum: string;
  lektionen: number;
  mitwirkende: number;
  stufe: string;
  rueckbauten: number;
  /** [Kategorie, Anzahl], schon sortiert, ohne chore. */
  kategorien: Array<[string, number]>;
  sicherheit: string[];
  fixes: string[];
  features: string[];
}

const KATEGORIE_EMOJI: Record<string, string> = {
  fix: '🔧', feat: '✨', perf: '⚡', security: '🔒', deploy: '🚀', refactor: '🔄',
};

/** Alle Zeilen des Kastens, jede genau KASTEN_INNEN + 2 Spalten breit. */
export function demoKasten(d: DemoDaten): string[] {
  const z: string[] = [];
  const liste = (punkte: string[]) => {
    // "  • " = 4 Spalten, Rest für den Text.
    for (const p of punkte) z.push(kastenZeile(`  ${grau(`• ${passe(p, KASTEN_INNEN - 4)}`)}`));
  };

  z.push(OBEN);
  z.push(kastenZeile(`  \x1b[1m🧠 ${passe(d.kopf, KASTEN_INNEN - 5)}\x1b[0m`));
  z.push(TRENNER);
  z.push(kastenZeile(`  Commits analysed : ${farbe(33, passe(String(d.commits), 6))}  Period: ${grau(passe(d.zeitraum, KASTEN_INNEN - 37))}`));
  z.push(kastenZeile(`  Lessons extracted: ${farbe(32, passe(String(d.lektionen), 6))}  Contributors: ${farbe(36, String(d.mitwirkende))}`));
  z.push(kastenZeile(`  Brain Level      : ${farbe(35, passe(d.stufe, 10))}  Reverts: ${farbe(33, String(d.rueckbauten))}`));
  z.push(TRENNER);

  z.push(kastenZeile(`  ${grau('Category breakdown:')}`));
  const max = Math.max(...d.kategorien.map(([, n]) => n), 1);
  for (const [kat, n] of d.kategorien) {
    const emoji = KATEGORIE_EMOJI[kat] ?? '•';
    const balken = '█'.repeat(Math.round((n / max) * 20));
    z.push(kastenZeile(`  ${passe(emoji, 2)} ${farbe(36, passe(kat, 10))} ${farbe(35, passe(balken, 20))} ${farbe(33, String(n).padStart(3))}`));
  }

  if (d.sicherheit.length > 0) {
    z.push(TRENNER);
    z.push(kastenZeile(`  ${farbe(31, '🔒 Security fixes your AI would know:')}`));
    liste(d.sicherheit);
  }
  if (d.fixes.length > 0) {
    z.push(TRENNER);
    z.push(kastenZeile(`  ${farbe(33, '🔧 Bug fixes your AI would never repeat:')}`));
    liste(d.fixes.slice(0, 4));
  }
  if (d.features.length > 0) {
    z.push(TRENNER);
    z.push(kastenZeile(`  ${farbe(32, '✨ Features & decisions it would recall:')}`));
    liste(d.features.slice(0, 3));
  }

  z.push(TRENNER);
  z.push(kastenZeile(`  ${farbe(32, '💡 With cachly, your AI arrives pre-briefed every session.')}`));
  z.push(kastenZeile(`  ${farbe(32, '   No more re-explaining. No more repeated mistakes.')}`));
  z.push(UNTEN);
  return z;
}
