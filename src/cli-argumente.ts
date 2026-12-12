// Kleine, reine Helfer fuer die Befehlszeile (index.ts). Eigene Datei, damit
// die Regeln ohne Serverstart testbar sind (Befunde cli-1, cli-5, cli-6, 03.11.2026).

/** Jeder Befehl, den index.ts als process.argv[2] kennt. */
export const BEKANNTE_BEFEHLE: readonly string[] = [
  'ambient-auffrischen', 'ambient-credit', 'ambient-recall', 'ambient-stats', 'autopilot', 'autosetup',
  'badge', 'bench', 'claim', 'cls-ingest', 'demo', 'digest', 'doctor', 'export', 'health', 'index', 'init',
  'import-docs', 'invite', 'join', 'learn-git', 'okf', 'openapi', 'postfach', 'publish', 'refer', 'secret', 'setup', 'share', 'skills', 'startwissen-import', 'status',
  'tool-specs', 'uninstall', 'upgrade',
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

/** Wert eines `--name <wert>`-Flags, oder undefined, wenn er fehlt. Ein folgendes `--flag` ist kein Wert. */
export function leseFlag(argv: readonly string[], name: string): string | undefined {
  const i = argv.indexOf(`--${name}`);
  if (i === -1) return undefined;
  const wert = argv[i + 1];
  return wert === undefined || wert.startsWith('--') ? undefined : wert;
}

/** Flags, die in argv stehen, aber keinen Wert haben (z. B. `--instance-id --api-key abc`). */
export function flagsOhneWert(argv: readonly string[], namen: readonly string[]): string[] {
  return namen.filter((n) => argv.includes(`--${n}`) && leseFlag(argv, n) === undefined);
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
function findeInstanz<T extends { id: string }>(instanzen: readonly T[], wunsch: string): T | undefined {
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
