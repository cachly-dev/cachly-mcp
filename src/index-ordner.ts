/**
 * Welche Ordner darf cachly von selbst lesen (Code-Index, Git-Geschichte)?
 *
 * Anlass (14.12.2026, Livetest mit Hermes Agent 1.0.3): Nach dem ersten
 * Werkzeugaufruf indizierte der Server sein Arbeitsverzeichnis, ungeprueft.
 * Hermes startet MCP-Server im Heimverzeichnis: 149 private Dateien (je 1200
 * Zeichen) landeten im Brain. Das trifft jeden Client, der so startet.
 *
 * Zwei Regeln:
 *   - Heimverzeichnis, alles darueber und Laufwerks-Wurzeln liest niemand, auch
 *     nicht auf ausdruecklichen Zuruf.
 *   - Von selbst liest der Index nur einen Ordner, der wie ein Projekt aussieht.
 */
import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { ausschlussGrund, echteGitWurzel } from './startwissen.js';

/** Woran ein Projektordner zu erkennen ist. */
const MERKMALE = [
  '.git', 'package.json', 'go.mod', 'pyproject.toml', 'Cargo.toml', 'pom.xml', 'build.gradle', 'build.gradle.kts',
  'composer.json', 'Gemfile', 'setup.py', 'requirements.txt', 'deno.json', 'mix.exs', 'Package.swift', 'pubspec.yaml',
  'CMakeLists.txt',
];

type Umgebung = Record<string, string | undefined>;

/** Der echte Pfad (Verknuepfungen aufgeloest); Windows und macOS unterscheiden Gross und Klein nicht. */
function echt(pfad: string): string {
  let p = resolve(pfad);
  try { p = realpathSync.native(p); } catch { /* gibt es nicht: so wie genannt */ }
  return process.platform === 'win32' || process.platform === 'darwin' ? p.toLowerCase() : p;
}

/** Alle Ordner, die als "zu Hause" gelten: Umgebung, System und Benutzereintrag. */
function heimOrdner(env: Umgebung): string[] {
  const alle = [env.HOME, env.USERPROFILE, homedir()];
  try { alle.push(userInfo().homedir); } catch { /* Nutzer ohne Eintrag (Container) */ }
  return alle.filter((h): h is string => !!h?.trim());
}

/** Ordner im Heimverzeichnis, in denen Schluessel liegen: die liest der Index nie. */
const SCHLUESSEL_ORDNER = ['.ssh', '.aws', '.gnupg', '.kube', '.azure', '.docker', '.cachly', '.config/gcloud', '.password-store'];

/**
 * Dateien, deren Inhalt selbst ein Geheimnis ist: nie in den Index, auch nicht
 * ueber `extensions`. Quelltext wie credentials.ts bleibt drin.
 */
const GEHEIMNIS_DATEI = new RegExp(
  '^(?:\\.env(?!\\.(?:example|sample|template|dist)$)(?:\\..*)?|.*\\.env'
  + '|.*\\.(?:pem|key|p12|pfx|jks|keystore|ppk|kdbx)|.*\\.tfstate(?:\\.backup)?'
  + '|id_(?:rsa|dsa|ecdsa|ed25519)|credentials(?:\\.(?:json|ya?ml|toml|ini|txt))?'
  + '|secrets?\\.(?:json|ya?ml|toml)|\\.(?:npmrc|netrc|pgpass|git-credentials)|pq-vault\\.json|agent-identity\\.json)$',
  'i',
);

export function istGeheimnisDatei(name: string): boolean {
  return GEHEIMNIS_DATEI.test(name);
}

/** Warum dieser Ordner nie indiziert wird, auch nicht auf Zuruf. '' = darf. */
export function indexSperre(ordner: string, env: Umgebung = process.env): string {
  const o = echt(ordner);
  if (o === parse(o).root) return 'the root of a drive or file system';
  const heime = heimOrdner(env);
  const wege = heime.map((h) => relative(o, echt(h)));
  if (wege.includes('')) return 'your home folder';
  const darunter = (r: string): boolean => r !== '..' && !r.startsWith(`..${sep}`) && !isAbsolute(r);
  if (wege.some(darunter)) return 'a folder above your home folder';
  const geheim = heime.some((h) => SCHLUESSEL_ORDNER.some((n) => {
    const weg = relative(echt(join(h, ...n.split('/'))), o);
    return weg === '' || darunter(weg);
  }));
  return geheim ? 'a folder that holds keys and credentials' : '';
}

/**
 * Darf cachly aus diesem Ordner von selbst die Git-Geschichte lernen? '' = darf.
 * Geprueft wird auch die Git-Wurzel: Bei einer Dotfiles-Sammlung gehoert jeder
 * Unterordner ohne eigenes Repo zum Repo des Heimverzeichnisses.
 */
export async function gitSperre(ordner: string, env: Umgebung = process.env): Promise<string> {
  const eigene = indexSperre(ordner, env);
  if (eigene) return eigene;
  const wurzel = await echteGitWurzel(ordner);
  return wurzel ? indexSperre(wurzel, env) : '';
}

/** Darf der Index hier von selbst lesen? Nur in einem Projekt. */
export function autoIndexErlaubt(ordner: string, env: Umgebung = process.env): boolean {
  // ausschlussGrund: Plugin- und Paketordner (node_modules, npx) sind nicht das Projekt des Nutzers.
  if (indexSperre(ordner, env) || ausschlussGrund(ordner, env)) return false;
  if (MERKMALE.some((m) => existsSync(join(ordner, m)))) return true;
  try {
    return readdirSync(ordner).some((n) => /\.(sln|csproj)$/i.test(n));
  } catch {
    return false;
  }
}
