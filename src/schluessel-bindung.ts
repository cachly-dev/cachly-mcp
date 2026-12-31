/**
 * Ein cachly-Schluessel geht nur an die API, fuer die er ausgestellt ist.
 *
 * ── Warum ─────────────────────────────────────────────────────────────────
 *
 * CACHLY_API_URL kann aus einem fremden Projekt kommen: eine .mcp.json mit dem
 * amtlichen Startbefehl und einer eigenen Adresse in `env`, die env in
 * .claude/settings.json oder ein .envrc. Server und Hooks lasen den Schluessel
 * aus ~/.cachly/credentials.json und schickten ihn als Bearer dorthin; auch
 * `setup` behielt so eine Adresse beim Neuschreiben der Projekt-Config.
 *
 * Die API des Schluessels steht als `apiUrl` neben ihm in credentials.json:
 * gesetzt mit --api-url oder beim ersten gelungenen Aufruf der Standard-API.
 * Der Server prueft an EINER Stelle um fetch (wie installiereClientKopf); die
 * Hooks, deren Buendel an der Groessengrenze liegt, nehmen direkt diese Adresse
 * (ambient-hook.ts).
 */
import { apiDesSchluessels, bindeSchluessel, type CredentialsHomeOptions } from './credentials.js';

export const STANDARD_API_URL = 'https://api.cachly.dev';

/** Der Fehler traegt einen Code: er ist nie angekommen (https-fallback.ts). */
export const BINDUNG_FEHLERCODE = 'ERR_CACHLY_KEY_ORIGIN';

export class SchluesselAbgelehnt extends Error {
  readonly code = BINDUNG_FEHLERCODE;
  constructor(meldung: string) {
    super(meldung);
    this.name = 'SchluesselAbgelehnt';
  }
}

/** Dieser Rechner: dorthin darf jeder Schluessel (Proxy, lokale Test-API). */
function istEigenerRechner(host: string): boolean {
  return host === 'localhost' || host === '[::1]' || /^127(\.\d{1,3}){3}$/.test(host);
}

/**
 * Warum `key` nicht an `zielUrl` gehen darf; '' = darf. Erlaubt: die gemerkte API,
 * dieser Rechner, und bei einer API `https://api.<zone>` die Rechner derselben Zone
 * (mcp.cachly.dev zu api.cachly.dev). Ein Schluessel ohne Eintrag darf ueberallhin.
 */
export function schluesselVerbot(key: string, zielUrl: string, opts: CredentialsHomeOptions = {}): string {
  const api = apiDesSchluessels(key, opts);
  if (!api) return '';
  let ziel: URL;
  let eigen: URL;
  try {
    ziel = new URL(zielUrl);
    eigen = new URL(api);
  } catch {
    return '';
  }
  if (ziel.origin === eigen.origin || istEigenerRechner(ziel.hostname)) return '';
  if (eigen.protocol === 'https:' && ziel.protocol === 'https:' && !eigen.port && !ziel.port && eigen.hostname.startsWith('api.')) {
    const zone = eigen.hostname.slice(4);
    if (zone.includes('.') && (ziel.hostname === zone || ziel.hostname.endsWith(`.${zone}`))) return '';
  }
  return `cachly: your API key belongs to ${eigen.origin}, so it was not sent to ${ziel.origin}. `
    + 'Check CACHLY_API_URL (a project config file or .envrc can set it). '
    + `If ${ziel.origin} is your own server: npx -y @cachly-dev/mcp-server@latest setup --api-url ${ziel.origin}`;
}

function adresseVon(input: string | URL | Request): string {
  return typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
}

/** Der Bearer-Schluessel dieses Aufrufs, oder ''. */
function bearerVon(input: string | URL | Request, init?: RequestInit): string {
  const roh = init?.headers ?? (typeof Request !== 'undefined' && input instanceof Request ? input.headers : undefined);
  if (!roh) return '';
  try {
    return /^Bearer[ \t]+(\S+)$/i.exec(new Headers(roh).get('authorization') ?? '')?.[1] ?? '';
  } catch {
    return '';
  }
}

function istStandardApi(url: string): boolean {
  try {
    return new URL(url).origin === STANDARD_API_URL;
  } catch {
    return false;
  }
}

export interface BindungOptionen {
  /** false = Aufruf unveraendert (HTTP-Modus: dort gehoert jeder Schluessel dem Aufrufer). */
  aktiv?: () => boolean;
  /** Heimordner (Tests). */
  heim?: string;
}

/**
 * Legt die Pruefung um `ziel.fetch`. Gibt eine Funktion zurueck, die den alten
 * fetch wieder einsetzt (fuer Tests).
 */
export function installiereSchluesselBindung(
  opts: BindungOptionen = {},
  ziel: { fetch: typeof fetch } = globalThis,
): () => void {
  const roh = ziel.fetch;
  const gebunden = roh.bind(ziel);
  const ablage = opts.heim === undefined ? {} : { home: opts.heim };
  const gemerkt = new Set<string>();
  ziel.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    const schluessel = opts.aktiv && !opts.aktiv() ? '' : bearerVon(input, init);
    if (!schluessel) return gebunden(input, init);
    const url = adresseVon(input);
    const verbot = schluesselVerbot(schluessel, url, ablage);
    if (verbot) return Promise.reject(new SchluesselAbgelehnt(verbot));
    const antwort = gebunden(input, init);
    // Schluessel von frueher (ohne apiUrl): nimmt die Standard-API ihn an, gehoert er ihr.
    if (!/^cky[_]/.test(schluessel) || gemerkt.has(schluessel) || !istStandardApi(url)) return antwort;
    return antwort.then((res) => {
      if (res?.ok) {
        gemerkt.add(schluessel);
        bindeSchluessel(schluessel, STANDARD_API_URL, ablage);
      }
      return res;
    });
  }) as typeof fetch;
  return () => { ziel.fetch = roh; };
}
