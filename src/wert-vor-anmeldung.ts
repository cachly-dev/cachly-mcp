/**
 * Wert vor der Anmeldung (Conversion-Sprint 1, 19.12.2026).
 *
 * `autopilot` und `setup` schickten bis hierher jeden Menschen zuerst in den
 * Browser: Code, Anmeldung, Freigabe. Was cachly aus dem eigenen Repository
 * machen wuerde, sah man erst danach. Jetzt liest der Assistent VOR der
 * Anmeldung die Git-Geschichte (dieselbe Einteilung wie `demo` und
 * brain_from_git, src/commit-art.ts) und nennt die Zahl und drei Beispiele.
 *
 * Nur lokal: nichts verlaesst den Rechner, bevor der Mensch sich anmeldet.
 * Scheitert git (kein Repository, keine Commits, Zeitgrenze), steht nichts da
 * und die Anmeldung laeuft wie bisher.
 */
import { commitArt, lektionsThema, zaehleDemoLektionen, type CommitArt } from './commit-art.js';

export interface DemoCommit {
  sha: string;
  subject: string;
  date: string;
  author: string;
}

/** Trenner im Format von `git log --pretty=format:%H|||%s|||%ad|||%an`. */
export const LOG_FORMAT = '%H|||%s|||%ad|||%an';

/** Zerlegt die Ausgabe von `git log --pretty=format:LOG_FORMAT` (auch fuer `demo`). */
export function zerlegeGitLog(ausgabe: string): DemoCommit[] {
  return ausgabe
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((zeile) => {
      const [sha, subject, date, author] = zeile.split('|||');
      return {
        sha: (sha ?? '').trim().slice(0, 8),
        subject: (subject ?? '').trim(),
        date: (date ?? '').trim(),
        author: (author ?? '').trim(),
      };
    });
}

/** Reihenfolge der Beispiele: was am meisten Wissen traegt, zuerst. */
const VORRANG: readonly CommitArt[] = ['security', 'fix', 'perf', 'feat', 'refactor', 'deploy', 'test'];

/** Hoechstens so viele Zeichen je Beispiel, damit eine Zeile ins Terminal passt. */
export const BEISPIEL_LAENGE = 72;

// Steuerzeichen (auch ESC fuer Farbcodes) aus Commit-Betreffzeilen: ein
// fremdes Repository soll das Terminal nicht umfaerben oder Zeilen loeschen.
// eslint-disable-next-line no-control-regex
const STEUERZEICHEN = /[\u0000-\u001f\u007f-\u009f]/g;

function sauber(text: string): string {
  return text.replace(STEUERZEICHEN, '').trim();
}

export interface RepoVorschau {
  /** Lektionen, die brain_from_git anlegen wuerde (wie `demo`, ohne chore). */
  lektionen: number;
  /** Bis zu drei Betreffzeilen, je Thema eine, nach VORRANG. */
  beispiele: string[];
}

/** Zahl und Beispiele aus Betreffzeilen (neueste zuerst, wie git log). */
export function repoVorschau(subjects: readonly string[], anzahl = 3): RepoVorschau {
  const lektionen = zaehleDemoLektionen(subjects);
  const gesehen = new Set<string>();
  const kandidaten: { art: CommitArt; text: string; pos: number }[] = [];
  subjects.forEach((roh, pos) => {
    const s = sauber(roh);
    if (!s) return;
    const art = commitArt(s);
    if (art === 'chore') return;
    const thema = lektionsThema(s);
    if (gesehen.has(thema)) return;
    gesehen.add(thema);
    kandidaten.push({ art, text: s.length > BEISPIEL_LAENGE ? `${s.slice(0, BEISPIEL_LAENGE - 1)}…` : s, pos });
  });
  kandidaten.sort((a, b) => VORRANG.indexOf(a.art) - VORRANG.indexOf(b.art) || a.pos - b.pos);
  return { lektionen, beispiele: kandidaten.slice(0, anzahl).map((k) => k.text) };
}

/** Die Zeilen fuer das Terminal. Leer, wenn es nichts zu zeigen gibt. */
export function vorschauZeilen(v: RepoVorschau | null): string[] {
  if (!v || v.lektionen === 0) return [];
  const zeilen = [`   Found ${v.lektionen} ${v.lektionen === 1 ? 'lesson' : 'lessons'} in your repo:`];
  for (const b of v.beispiele) zeilen.push(`     • ${b}`);
  zeilen.push('   Sign in to save them to your Brain.');
  return zeilen;
}

/**
 * Liest die letzten `n` Commits und baut die Vorschau. `lies` ist gitLesen
 * (git-ohne-shell.ts), hier hereingereicht, damit der Test ohne git laeuft.
 * Jeder Fehler heisst: keine Vorschau.
 */
export function leseRepoVorschau(
  ordner: string,
  lies: (ordner: string, args: readonly string[], optionen?: { timeoutMs?: number }) => string,
  n = 200,
): RepoVorschau | null {
  try {
    const ausgabe = lies(
      ordner,
      ['log', 'HEAD', `--pretty=format:${LOG_FORMAT}`, '--date=short', '--no-merges', '-n', String(n)],
      { timeoutMs: 5000 },
    );
    const commits = zerlegeGitLog(ausgabe);
    if (commits.length === 0) return null;
    return repoVorschau(commits.map((c) => c.subject));
  } catch {
    return null;
  }
}

/**
 * Die Bitte um die erste Lektion, wortgleich am Ende von setup/autopilot, auf
 * /device nach der Freigabe und auf /setup-ai (web/lib/erste-lektion.ts).
 * Ohne eine erste Lektion findet der erste Abruf nichts.
 */
export const ERSTE_LEKTION_BITTE = 'Save what we just fixed as a cachly lesson';
