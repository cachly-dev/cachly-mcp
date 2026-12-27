// Kleine, reine Helfer fuer die Befehlszeile (index.ts). Eigene Datei, damit
// die Regeln ohne Serverstart testbar sind (Befunde cli-1, cli-5, cli-6, 03.11.2026).

/** Jeder Befehl, den index.ts als process.argv[2] kennt. */
export const BEKANNTE_BEFEHLE: readonly string[] = [
  'ambient-auffrischen', 'ambient-credit', 'ambient-recall', 'ambient-stats', 'autopilot', 'autosetup',
  'badge', 'bench', 'claim', 'cls-ingest', 'consolidate', 'demo', 'digest', 'doctor', 'export', 'health', 'hygiene', 'index', 'init',
  'import-docs', 'invite', 'join', 'learn-git', 'login', 'okf', 'openapi', 'postfach', 'publish', 'refer', 'secret', 'setup', 'share', 'skills', 'snapshot', 'startwissen-import', 'status',
  'team-pack', 'tool-specs', 'uninstall', 'unindex', 'upgrade', 'xray',
];

export type ArgumentArt = 'server' | 'hilfe' | 'version' | 'unbekannt';

/**
 * Was ist mit dem ersten Argument zu tun?
 *
 * cli-5 (03.11.2026): `--help`, `--version` und Tippfehler wie `inti` starteten
 * still den Stdio-Server. Der MCP-Client startet ohne Argument und mit Pipes;
 * deshalb gilt "unbekannt" nur, wenn stdin ein Terminal ist (ein Mensch tippt).
 */
export function klassiereArgument(arg: string | undefined, stdinIstTerminal: boolean): ArgumentArt {
  if (arg === undefined || arg === '') return 'server';
  if (arg === '--help' || arg === '-h' || arg === 'help') return 'hilfe';
  if (arg === '--version' || arg === '-v' || arg === 'version') return 'version';
  if (BEKANNTE_BEFEHLE.includes(arg)) return 'server';
  return stdinIstTerminal ? 'unbekannt' : 'server';
}

/** Wert von `--name <wert>` oder `--name=<wert>`, sonst undefined. Ein folgendes `--flag` ist kein Wert. */
export function leseFlag(argv: readonly string[], name: string): string | undefined {
  const gleich = argv.find((a) => a.startsWith(`--${name}=`));
  if (gleich !== undefined) return gleich.slice(name.length + 3) || undefined;
  const i = argv.indexOf(`--${name}`);
  if (i === -1) return undefined;
  const wert = argv[i + 1];
  return wert === undefined || wert.startsWith('--') ? undefined : wert;
}

/** Flags, die in argv stehen, aber keinen Wert haben (z. B. `--instance-id --api-key abc`). */
export function flagsOhneWert(argv: readonly string[], namen: readonly string[]): string[] {
  return namen.filter((n) => (argv.includes(`--${n}`) || argv.includes(`--${n}=`)) && leseFlag(argv, n) === undefined);
}

/**
 * Das erste Argument, das weder Schalter noch Wert eines Schalters aus `mitWert` ist.
 * `index --instance-id <id>` nahm bis 24.12.2026 die ID als Projektordner.
 */
export function ersterFreierWert(argv: readonly string[], mitWert: readonly string[]): string | undefined {
  return argv.find((a, i) => !a.startsWith('--') && !mitWert.some((n) => argv[i - 1] === `--${n}`));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Pruefung von Instanz, Schluessel und Editor fuer `init`. Leere Liste = in Ordnung. */
export function pruefeInitEingaben(
  e: { instanceId: string; apiKey: string; editor: string },
  erlaubteEditoren: readonly string[],
): string[] {
  const fehler: string[] = [];
  if (!UUID.test(e.instanceId)) {
    fehler.push(`The instance ID "${e.instanceId.slice(0, 40)}" is not a UUID. Copy it from the dashboard (Instances > your brain).`);
  }
  // Langer Schluessel (cky_...) oder JWT (drei Teile mit Punkt).
  const istJwt = e.apiKey.split('.').length === 3;
  if (!e.apiKey.startsWith('cky_') && !istJwt) {
    fehler.push('The API key does not look right. It starts with "cky_" (or is a JWT with three parts).');
  }
  if (!erlaubteEditoren.includes(e.editor)) {
    fehler.push(`Unknown editor "${e.editor}". Allowed: ${erlaubteEditoren.join(', ')}.`);
  }
  return fehler;
}

export type InstanzWahl<T> =
  | { ok: true; instanz: T; quelle: 'flag' | 'umgebung' | 'neueste'; hinweis?: string }
  | { ok: false; fehler: string };

/** Volle Kennung oder eindeutiger Anfang ab 8 Zeichen (so zeigt setup sie an: `8e03addd…`). */
export function findeInstanz<T extends { id: string }>(instanzen: readonly T[], wunsch: string): T | undefined {
  const w = wunsch.trim().toLowerCase();
  const genau = instanzen.find((i) => i.id.toLowerCase() === w);
  if (genau || w.length < 8) return genau;
  const treffer = instanzen.filter((i) => i.id.toLowerCase().startsWith(w));
  return treffer.length === 1 ? treffer[0] : undefined;
}

/**
 * Welches Brain richten `setup` und `autopilot` ein?
 *
 * Bis 0.14.22 nahmen beide immer das neueste laufende Brain und schrieben
 * "Run with --instance-id <id> to use a different one", ohne den Schalter zu
 * lesen. Wer mehrere Brains hat, bekam so das falsche verdrahtet (Beleg 07.12.:
 * ein Konto mit 57 Brains landete im zuletzt angelegten).
 *
 * Reihenfolge: `--instance-id` (fehlt es im Konto: Abbruch, nichts geschrieben),
 * dann CACHLY_BRAIN_INSTANCE_ID (fehlt es: Hinweis und das neueste), dann das neueste.
 * `instanzen` ist die Liste der laufenden Brains, neuestes zuerst.
 */
export function waehleInstanz<T extends { id: string; name: string }>(
  instanzen: readonly T[],
  wunschFlag: string | undefined,
  wunschUmgebung: string | undefined,
): InstanzWahl<T> {
  const liste = (): string =>
    instanzen.slice(0, 10).map((i) => `   ${i.id}  ${i.name}`).join('\n') +
    (instanzen.length > 10 ? `\n   … and ${instanzen.length - 10} more (dashboard: Brains)` : '');

  if (wunschFlag) {
    const instanz = findeInstanz(instanzen, wunschFlag);
    if (instanz) return { ok: true, instanz, quelle: 'flag' };
    return {
      ok: false,
      fehler: instanzen.length === 0
        ? `--instance-id ${wunschFlag}: this account has no running Brain. Nothing was written.`
        : `--instance-id ${wunschFlag} is not a running Brain in this account. Nothing was written.\nRunning Brains:\n${liste()}`,
    };
  }
  if (instanzen.length === 0) return { ok: false, fehler: 'This account has no running Brain.' };

  let hinweis: string | undefined;
  if (wunschUmgebung) {
    const instanz = findeInstanz(instanzen, wunschUmgebung);
    if (instanz) return { ok: true, instanz, quelle: 'umgebung' };
    hinweis = `CACHLY_BRAIN_INSTANCE_ID=${wunschUmgebung.slice(0, 8)}… is not a running Brain in this account, so it is ignored.`;
  }
  const neueste = instanzen[0];
  if (instanzen.length > 1) {
    const zeile = `Multiple Brains found, using the most recent: ${neueste.name}. To pick another, run again with --instance-id <id>.`;
    hinweis = hinweis ? `${hinweis}\n${zeile}` : zeile;
  }
  return { ok: true, instanz: neueste, quelle: 'neueste', ...(hinweis ? { hinweis } : {}) };
}

/** Aufrufzeile(n) und ein Satz je Befehl. `--help` zeigt sie, ohne etwas zu tun. */
const BEFEHL_HILFE: Readonly<Record<string, readonly string[]>> = {
  'ambient-auffrischen': ['Internal: refreshes the local hook cache (started by the editor hooks).'],
  'ambient-credit': ['<tokens> [note]', 'Records tokens saved by the Brain in the local ledger.'],
  'ambient-recall': ['Internal: prompt hook, prints matching lessons for the editor.'],
  'ambient-stats': ['Shows the local hook ledger.'],
  autopilot: ['[--instance-id <id>] [--api-url <url>] [--pair <code>] [--editor opencode|hermes] [--no-skill]', 'One-step setup: signs in, picks a Brain and writes your editor configs.'],
  login: ['[--instance-id <id>] [--api-url <url>] [--pair <code>]', 'Sign in again and repair a rejected key (same as autopilot).'],
  autosetup: ['[--instance-id <id>] [--api-url <url>] [--yes]', 'Guided setup: signs in, picks a Brain and writes your editor configs.'],
  badge: ['Prints a README badge for your Brain.'],
  bench: ['[<corpus path>] [--json]', 'Runs the local search benchmark.'],
  claim: ['[--key <cky_trial_...>]', 'Moves a test Brain into your own account (browser sign-in).'],
  'cls-ingest': ["'<json>'", 'Internal: called by the git post-commit hook.'],
  consolidate: ['[--apply | --undo <run-id>] [--vectors] [--json]', 'Opt-in (CACHLY_PLUGINS=consolidation): closes superseded lessons by valid_to. Dry run by default, reversible.'],
  demo: ['Shows what cachly does, without an account.'],
  digest: ['[--instance-id <id>]', 'Weekly summary of what your AI learned.'],
  doctor: ['[--instance-id <id>]', 'Checks the setup: key, API, instance, hooks.'],
  export: [
    '[--instance-id <id>] [--format md|jsonl|both] [--out <dir>] | --verify <dir>',
    'Writes all lessons of a Brain to files, plus lessons.manifest.json with their checksums.\n' +
    '--verify checks an export offline, without a key. Exit code: 0 unchanged and complete,\n' +
    '1 changed, missing or broken, 2 unchanged but the export was incomplete.\n' +
    'Checksums show damage and accidental edits. They are not a signature.',
  ],
  health: ['Shows the state of your Brain.'],
  index: ['[--dir <path>]', 'Indexes source files into the Brain.'],
  init: ['--instance-id <id> --api-key <key> [--editor|--client <name>] [--no-skill] [--with-governance-ci]', 'Writes the MCP config for one editor or agent (hermes included). --with-governance-ci adds a GitHub Actions check that fails only on new findings in AI rule files.'],
  'import-docs': ['<folder>', 'Imports documents into the Brain.'],
  invite: ['<email>', 'Invites a teammate.'],
  join: ['<token> | --brain <id>', 'Joins a team Brain.'],
  'learn-git': ['[--dir <path>]', 'Learns lessons from your git history.'],
  hygiene: ['[--instance-id <id>] [--dry-run]', 'Flags stale lessons and settles contradictions once.'],
  okf: ['export|import [--instance-id <id>] [--dir <folder>]', 'Reads or writes the Brain as an Open Knowledge Format folder.'],
  openapi: ['Prints the OpenAPI description of the tools.'],
  postfach: ['[--help]', 'Team inbox for AI assistants: read, send, wait.'],
  publish: ['[--title <title>] [--public]', 'Publishes a Brain snapshot.'],
  refer: ['Shows your referral link.'],
  secret: ['init|pubkey|register|seal|open-to-env', 'Post-quantum encrypted .env sharing.'],
  setup: ['[--instance-id <id>] [--api-url <url>] [--yes]', 'Guided setup: signs in, picks a Brain and writes your editor configs.'],
  share: ['Shares your Brain statistics.'],
  skills: ['sync [--target claude|agents|opencode] [--out <dir>] [--check]', 'Turns proven lessons into agent skills.'],
  snapshot: ['[save] | search "<query>" [--limit N] [--json] [--file <path>]', 'Saves the approved lessons on this computer and searches them without network.'],
  'startwissen-import': ['Internal: background import of the git history.'],
  status: ['Shows the connection status.'],
  'team-pack': ['[--check] [--out <dir>] [--target claude|agents|opencode] [--lessons-only]', 'Writes the team setup (rules, skills, hooks, MCP entry) from the Brain. --check reports drift and exits 1.'],
  'tool-specs': ['[--format openapi|anthropic|openai]', 'Prints the tool definitions.'],
  uninstall: ['[--dry-run] [--yes] [--global] [--project-dir <path>]', 'Removes what init, setup and autopilot wrote.'],
  unindex: ['[--instance-id <id>] [--yes]', 'Removes the code index, both copies. Without --yes it only lists the files.'],
  upgrade: ['Shows how to upgrade your plan.'],
  xray: ['[<folder>] [--commits <n>] [--json] [--protect]', 'Finds the files your team keeps fixing, from the last 100 commits. No account, no network.\n--protect stores the list in your Brain, so your AI reads those fixes before it edits one of the files.'],
};

/**
 * Hilfetext, wenn hinter einem bekannten Befehl `--help` oder `-h` steht, sonst null.
 * Nach `--` gehoeren die Argumente einem fremden Programm.
 */
export function befehlsHilfe(argv: readonly string[]): string | null {
  const [befehl, ...rest] = argv;
  if (!befehl || !Object.prototype.hasOwnProperty.call(BEFEHL_HILFE, befehl)) return null;
  const ende = rest.indexOf('--');
  if (!(ende === -1 ? rest : rest.slice(0, ende)).some((a) => a === '--help' || a === '-h')) return null;
  const zeilen = BEFEHL_HILFE[befehl]!;
  const aufruf = zeilen.length > 1 ? ` ${zeilen[0]}` : '';
  return `Usage: npx -y @cachly-dev/mcp-server@latest ${befehl}${aufruf}\n\n${zeilen[zeilen.length - 1]}\nNothing was changed.\n`;
}

/** `--instance-id <id>` oder `--instance-id=<id>`. undefined: kein Schalter. '': Schalter ohne Wert. */
export function instanzAusArgumenten(argv: readonly string[]): string | undefined {
  const gleich = argv.find((a) => a.startsWith('--instance-id='));
  if (gleich !== undefined) return gleich.slice('--instance-id='.length);
  return argv.includes('--instance-id') ? (leseFlag(argv, 'instance-id') ?? '') : undefined;
}
