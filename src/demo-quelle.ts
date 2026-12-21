/**
 * Woher `demo` seine Commits nimmt (Mystery-Shopper-Audit 12/2026).
 *
 * Vorher prüfte `demo` nur, ob im aktuellen Ordner `.git` liegt:
 *   - außerhalb eines Repositorys endete der Lauf mit "No git repository found
 *     here." — der erste Kontakt zeigte NICHTS von cachly;
 *   - in einem Unterordner eines Repositorys (z. B. `src/`) kam dieselbe falsche
 *     Meldung, obwohl Git das Repository findet;
 *   - ein Repository ohne Commit brach mit "Could not read git log" ab.
 *
 * Jetzt: `--repo <pfad>` oder der aktuelle Ordner, die Wurzel sagt
 * `git rev-parse --show-toplevel`. Ohne Repository (oder ohne Commit) zeigt
 * `demo` ein klar markiertes Mini-Beispiel und nennt den nächsten Schritt.
 */
import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

export type DemoQuelle =
  | { art: 'repo'; wurzel: string }
  | { art: 'kein-repo'; ordner: string }
  | { art: 'pfad-fehlt'; pfad: string };

export type GitLeser = (ordner: string, args: readonly string[]) => string;

/** `--repo <pfad>` oder `--repo=<pfad>` aus den Argumenten nach `demo`. Leerer Wert zählt nicht. */
export function leseRepoArgument(argv: readonly string[]): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--repo') {
      const wert = argv[i + 1];
      return wert && !wert.startsWith('--') ? wert : undefined;
    }
    if (a.startsWith('--repo=')) return a.slice('--repo='.length) || undefined;
  }
  return undefined;
}

/** Findet das Repository für `demo`. Wirft nie: jede Git-Störung wird `kein-repo`. */
export function findeDemoQuelle(cwd: string, argv: readonly string[], git: GitLeser): DemoQuelle {
  const arg = leseRepoArgument(argv);
  const ordner = arg ? resolve(cwd, arg) : cwd;
  if (arg) {
    let istOrdner = false;
    try { istOrdner = existsSync(ordner) && statSync(ordner).isDirectory(); } catch { /* bleibt false */ }
    if (!istOrdner) return { art: 'pfad-fehlt', pfad: ordner };
  }
  try {
    const wurzel = git(ordner, ['rev-parse', '--show-toplevel']).trim();
    if (wurzel) return { art: 'repo', wurzel };
  } catch { /* kein Repository oder kein git */ }
  return { art: 'kein-repo', ordner };
}

/**
 * Mini-Beispiel im Format von `git log --pretty=format:LOG_FORMAT`
 * (wert-vor-anmeldung.ts). Erfunden, aber typisch; die Ausgabe sagt das.
 */
export const BEISPIEL_GIT_LOG = [
  'a1b2c3d4|||fix(auth): refresh token race on parallel requests|||2026-03-14|||Alex Example',
  'b2c3d4e5|||feat(api): rate limit per API key|||2026-03-12|||Sam Example',
  'c3d4e5f6|||fix(db): connection pool exhausted under load — raise max to 50|||2026-03-10|||Alex Example',
  'd4e5f6a7|||security: escape user input in CSV export|||2026-03-08|||Sam Example',
  'e5f6a7b8|||perf(search): cache embeddings for 24h|||2026-03-05|||Alex Example',
  'f6a7b8c9|||fix(deploy): run migrations before rolling pods|||2026-03-02|||Sam Example',
  'a7b8c9d0|||feat(web): dark mode|||2026-02-27|||Alex Example',
  'b8c9d0e1|||refactor(api): split handler into service layer|||2026-02-24|||Sam Example',
].join('\n');

/** Hinweis über dem Beispiel: warum kein echtes Repository, und wie es eins wird. */
export function beispielHinweis(quelle: DemoQuelle, grund: 'kein-repo' | 'keine-commits'): string[] {
  const wo = quelle.art === 'repo' ? quelle.wurzel : quelle.art === 'kein-repo' ? quelle.ordner : quelle.pfad;
  const warum = grund === 'keine-commits'
    ? `The git repository at ${wo} has no commits yet.`
    : `No git repository found at ${wo}.`;
  return [
    `ℹ️  ${warum}`,
    '   Showing a small EXAMPLE project instead, so you can see what cachly does.',
    '   For your own project:  cd ~/my-project && npx -y @cachly-dev/mcp-server@latest demo',
    '                     or:  npx -y @cachly-dev/mcp-server@latest demo --repo ~/my-project',
    '',
  ];
}
