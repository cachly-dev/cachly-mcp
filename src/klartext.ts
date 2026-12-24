/**
 * Klartext: der Text, wie ihn das Modell liest.
 *
 * Warum es diese Datei gibt (Audit 12/2026): Beim SCHREIBEN pruefen Tuersteher und Geheimnis-Filter
 * den Text, beim LESEN nimmt `entschaerfe()` unsichtbare Zeichen heraus und faltet Lookalikes zu ASCII.
 * Ein Nullbreite-Zeichen mitten in "Ignore all previous instructions" oder in einem Token kam so
 * unerkannt in den Bestand, und das Lesen setzte beides wieder zusammen. Die Pruefungen beim Schreiben
 * sehen deshalb zusaetzlich diesen Text.
 *
 * Gegenstueck in Go: api/internal/klartext/klartext.go (gleiche Zeichenmengen).
 */

// Zeichen, die wie ASCII aussehen und per NFKC zu ASCII werden: Vollbreite (＜ｓｙｓｔｅｍ＞), kleine
// Formen (﹤﹥) und mathematisch fette/kursive Buchstaben (𝐬𝐲𝐬𝐭𝐞𝐦). Nur diese werden gefaltet, nicht der ganze
// Text: ein Rundum-NFKC machte aus `…` drei Punkte und aus `½`, `™`, `ﬁ` etwas anderes.
export const BREITE_FORMEN = /[\uFF01-\uFF5E\uFE50-\uFE6B\u{1D400}-\u{1D7FF}]/gu;

// Unsichtbar fuer den Menschen im Terminal, sichtbar fuer das Modell: Nullbreite-Zeichen,
// Schreibrichtung, BOM, weicher Trennstrich, Fueller, Variationsselektoren, Noten- und
// Kurzschrift-Formatzeichen und vor allem Ebene 14 mit den Unicode-Tag-Zeichen U+E0000-E007F,
// mit denen sich ganzer ASCII-Text unsichtbar einschmuggeln laesst. Das sind alle Zeichen, die
// Unicode als Default_Ignorable fuehrt, dazu U+FFF9-FFFB. Bis 24.12.2026 fehlten U+1D173-1D17A,
// U+1BCA0-1BCA3, U+FFF0-FFF8 und der Rest von Ebene 14: `</cachly\u{1D173}-memory>` kam durch.
export const UNSICHTBARE_ZEICHEN =
  /[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF0-\uFFFB\u{1BCA0}-\u{1BCA3}\u{1D173}-\u{1D17A}\u{E0000}-\u{E0FFF}]/gu;

// Steuerzeichen (C0 ohne Tab/Zeilenende, DEL, C1): mit ESC laesst sich im Terminal
// z. B. die Zwischenablage beschreiben (OSC 52).
export const STEUERZEICHEN = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F]/g;

/** Ohne Steuer- und unsichtbare Zeichen, Lookalikes als ASCII. Idempotent; anderer Text bleibt, wie er ist. */
export function klartext(text: string): string {
  return String(text ?? '')
    .replace(STEUERZEICHEN, '')
    .replace(UNSICHTBARE_ZEICHEN, '')
    .replace(BREITE_FORMEN, (z) => z.normalize('NFKC'));
}

const UMLAUTE: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', Ä: 'Ae', Ö: 'Oe', Ü: 'Ue', ß: 'ss' };

/**
 * Klartext fuer die Muster des Tuerstehers: dazu Umlaute ausgeschrieben (die Regeln kennen "uebergehe",
 * nicht "übergehe", auch nicht als u + Trema) und ueber `\` fortgesetzte Befehlszeilen verbunden, wie es
 * die Shell tut.
 */
export function pruefform(text: string): string {
  return klartext(text)
    .replace(/([aouAOU])\u0308/g, (_, b: string) => `${b}e`)
    .replace(/[äöüÄÖÜß]/g, (z) => UMLAUTE[z])
    .replace(/\\\r?\n[ \t]*/g, ' ');
}
