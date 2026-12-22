// Remote-MCP (HTTP-Modus): Anmeldung per OAuth statt festem Schluessel.
//
// ── Warum es das gibt (20.11.2026) ───────────────────────────────────────────
//
// Claude.ai (Settings > Connectors > Add custom connector) und ChatGPT kennen
// fuer einen Remote-MCP-Server nur zwei Wege: ohne Anmeldung oder OAuth. Einen
// eigenen Kopf `Authorization: Bearer cky_...` koennen sie nicht setzen. Bis
// heute kam dort also niemand an sein Brain.
//
// Ablauf nach der MCP-Spezifikation 2025-06-18 (Abschnitt Authorization):
//   1. JEDE Anfrage an /mcp ohne Authorization — auch initialize und
//      tools/list — bekommt 401 mit
//      `WWW-Authenticate: Bearer error="invalid_token", ..., resource_metadata="<url>"`.
//      Claude.ai und ChatGPT starten darauf die Anmeldung. Eine 200 mit isError
//      startet KEINE Anmeldung.
//      GEAENDERT am 21.12.2026: Bis dahin ("Lazy Authentication", 20.11.2026)
//      liefen initialize und tools/list ohne Anmeldung, nur tools/call bekam
//      401. OpenClaw 2026.12.17 (`openclaw mcp doctor --probe`) und OpenBot
//      prueften genau initialize + tools/list, meldeten "ok" ohne Schluessel und
//      fragten nie nach einer Anmeldung. Offen bleiben nur /health, das Logo
//      und die Metadaten unter /.well-known/oauth-protected-resource.
//   2. Der Client liest unter <url> die Metadaten dieses Servers (RFC 9728).
//      Darin steht der Anmeldedienst: der Keycloak-Realm cachly.
//   3. Der Client registriert sich dort selbst (Dynamic Client Registration),
//      der Mensch meldet sich mit seinem cachly-Konto an (PKCE S256), der Client
//      bekommt ein Zugangstoken (JWT).
//   4. Jede weitere Anfrage traegt `Authorization: Bearer <JWT>`. Dieser Server
//      prueft Unterschrift (JWKS), Aussteller, Zielgruppe und Ablauf und reicht
//      das Token an die API weiter. Die API prueft es noch einmal und entscheidet,
//      welche Instanzen es oeffnen darf.
//
// Diese Datei enthaelt nur Teile, die sich ohne Netz pruefen lassen (der JWKS-
// Abruf ist austauschbar). Der HTTP-Teil steht in index.ts.
//
// Umgebungsvariablen (alle optional, leer = nicht gesetzt, Vorgaben fuer mcp.cachly.dev):
//   MCP_OAUTH_RESOURCE  URL dieses MCP-Servers, genau wie der Nutzer sie eintraegt.
//                       Vorgabe https://mcp.cachly.dev/mcp
//   MCP_OAUTH_ISSUER    Aussteller (iss) der Tokens. Vorgabe https://auth.cachly.dev/realms/cachly
//   MCP_OAUTH_AUDIENCE  Zielgruppen (aud), von denen das Token eine nennen muss,
//                       mit Komma getrennt. Vorgabe: MCP_OAUTH_RESOURCE
//   MCP_OAUTH_JWKS_URL  Schluesselliste des Ausstellers. Vorgabe
//                       <ISSUER>/protocol/openid-connect/certs (Keycloak).
//                       "aus" = Unterschrift nur in der API pruefen.
//   MCP_OAUTH_SCOPES    Scopes, die Clients anfragen sollen (Leerzeichen oder
//                       Komma). Vorgabe "profile email cachly-mcp" (ohne openid,
//                       mit dem Scope, der aud setzt; siehe unten).

import {
  constants as kryptoKonstanten,
  createPublicKey,
  verify as kryptoPruefen,
  type JsonWebKey,
  type KeyObject,
} from 'node:crypto';

// ── Einstellungen ────────────────────────────────────────────────────────────

export const OAUTH_VORGABE_RESOURCE = 'https://mcp.cachly.dev/mcp';
export const OAUTH_VORGABE_ISSUER = 'https://auth.cachly.dev/realms/cachly';
// Bewusst OHNE "openid": Claude.ai uebernimmt scopes_supported in die dynamische
// Client-Registrierung (DCR) bei Keycloak. Die Keycloak-Regel "Allowed Client Scopes"
// lehnt jede Registrierung mit "openid" ab (HTTP 403 "Not permitted to use specified
// clientScope", belegt am 24.11.2026) - Claude.ai meldet dann "Couldn't register with
// Cachly's sign-in service". Die Token-Pruefung braucht kein openid.
//
// MIT "cachly-mcp": nur dieser Client-Scope setzt die Zielgruppe (aud)
// https://mcp.cachly.dev/mcp. Er ist zwar Realm-Vorgabe, aber eine DCR mit eigenem
// "scope" bekommt als Vorgabe nur "basic" und die angefragten Scopes als optionale
// (belegt 24.11.2026: defaultClientScopes ["basic"]). Ohne cachly-mcp in der Anfrage
// fehlt aud im Token, und JEDER Werkzeugaufruf von Claude.ai endet in 401.
// Ueberschreibbar per MCP_OAUTH_SCOPES.
export const OAUTH_VORGABE_SCOPES: readonly string[] = ['profile', 'email', 'cachly-mcp'];
export const OAUTH_DOKU = 'https://cachly.dev/docs/remote-mcp';
export const DASHBOARD_URL = 'https://cachly.dev/instances';
const METADATEN_PFAD = '/.well-known/oauth-protected-resource';

export interface OAuthEinstellungen {
  /** Die URL dieses Servers, genau wie der Nutzer sie eintraegt (Feld `resource`). */
  readonly resource: string;
  /** Der erwartete Aussteller (iss); steht als einziger Eintrag in authorization_servers. */
  readonly aussteller: string;
  /** Das Token muss eine dieser Zielgruppen (aud) nennen. */
  readonly zielgruppen: readonly string[];
  /** Schluesselliste des Ausstellers; null = Unterschrift nur in der API pruefen. */
  readonly jwksUrl: string | null;
  /** Scopes, die ein Client anfragen soll (scopes_supported, scope im 401). */
  readonly scopes: readonly string[];
  /** Wo die Metadaten liegen (steht im WWW-Authenticate). */
  readonly metadatenUrl: string;
  /** Pfade, unter denen dieser Server die Metadaten ausliefert. */
  readonly metadatenPfade: readonly string[];
}

function ohneSchraegstrichAmEnde(s: string): string {
  return s.replace(/\/+$/, '');
}

function liste(roh: string | undefined, trenner: RegExp): string[] {
  return (roh ?? '').split(trenner).map((s) => s.trim()).filter((s) => s !== '');
}

function pruefeUrl(name: string, wert: string): URL {
  let u: URL;
  try {
    u = new URL(wert);
  } catch {
    throw new Error(`${name} ist keine URL: "${wert}"`);
  }
  const lokal = u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]';
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && lokal)) {
    throw new Error(`${name} muss mit https:// beginnen (http nur fuer localhost): "${wert}"`);
  }
  if (u.search || u.hash) throw new Error(`${name} darf weder ? noch # enthalten: "${wert}"`);
  return u;
}

/**
 * Liest die Einstellungen aus der Umgebung. Wirft bei einer kaputten URL: ein
 * Tippfehler soll den Start sichtbar scheitern lassen, nicht still jede
 * Anmeldung.
 */
export function leseOAuthEinstellungen(env: NodeJS.ProcessEnv = process.env): OAuthEinstellungen {
  const resource = ohneSchraegstrichAmEnde(env.MCP_OAUTH_RESOURCE?.trim() || OAUTH_VORGABE_RESOURCE);
  const aussteller = ohneSchraegstrichAmEnde(env.MCP_OAUTH_ISSUER?.trim() || OAUTH_VORGABE_ISSUER);
  const r = pruefeUrl('MCP_OAUTH_RESOURCE', resource);
  pruefeUrl('MCP_OAUTH_ISSUER', aussteller);

  const zielgruppen = liste(env.MCP_OAUTH_AUDIENCE, /,/);
  const jwksRoh = env.MCP_OAUTH_JWKS_URL?.trim() ?? '';
  let jwksUrl: string | null;
  if (jwksRoh.toLowerCase() === 'aus' || jwksRoh.toLowerCase() === 'off') jwksUrl = null;
  else if (jwksRoh) jwksUrl = pruefeUrl('MCP_OAUTH_JWKS_URL', jwksRoh).href;
  else jwksUrl = `${aussteller}/protocol/openid-connect/certs`;

  // Leer zaehlt wie nicht gesetzt (Compose reicht "${VAR:-}" als leeren Text durch).
  const scopesListe = liste(env.MCP_OAUTH_SCOPES, /[\s,]+/);
  const scopes = scopesListe.length > 0 ? scopesListe : [...OAUTH_VORGABE_SCOPES];

  // RFC 9728, 3.1: der Pfad der Ressource wird an den Well-known-Pfad angehaengt.
  const pfad = r.pathname === '/' ? '' : r.pathname;
  const metadatenPfade = pfad ? [`${METADATEN_PFAD}${pfad}`, METADATEN_PFAD] : [METADATEN_PFAD];
  return {
    resource,
    aussteller,
    zielgruppen: zielgruppen.length > 0 ? zielgruppen : [resource],
    jwksUrl,
    scopes,
    metadatenUrl: `${r.origin}${metadatenPfade[0]}`,
    metadatenPfade,
  };
}

/** Das Dokument unter /.well-known/oauth-protected-resource (RFC 9728). */
export function schutzMetadaten(e: OAuthEinstellungen): Record<string, unknown> {
  return {
    resource: e.resource,
    // Claude nimmt nur den ersten Eintrag; es gibt genau einen.
    authorization_servers: [e.aussteller],
    bearer_methods_supported: ['header'],
    ...(e.scopes.length > 0 ? { scopes_supported: [...e.scopes] } : {}),
    resource_name: 'cachly',
    resource_documentation: OAUTH_DOKU,
  };
}

/**
 * Der Kopf WWW-Authenticate fuer jede 401-Antwort (RFC 6750, 3; RFC 9728, 5.1).
 * `beschreibung` wird zu error_description und darf nur ASCII ohne " enthalten.
 */
export function wwwAuthenticate(e: OAuthEinstellungen, fehler?: 'invalid_token', beschreibung?: string): string {
  const teile = ['Bearer realm="cachly"'];
  if (fehler) teile.push(`error="${fehler}"`);
  if (fehler && beschreibung) teile.push(`error_description="${beschreibung.replace(/[^\x20-\x7e]|"/g, '')}"`);
  teile.push(`resource_metadata="${e.metadatenUrl}"`);
  if (e.scopes.length > 0) teile.push(`scope="${e.scopes.join(' ')}"`);
  return teile.join(', ');
}

// ── Ohne Anmeldung: 401 fuer jede MCP-Anfrage ────────────────────────────────

/**
 * error_description der 401 auf eine MCP-Anfrage ohne Kopf.
 *
 * Bis 21.12.2026 bekam nur `tools/call` diese 401 ("Lazy Authentication");
 * initialize und tools/list liefen ohne Anmeldung mit 200. Clients, die einen
 * Server mit genau diesen beiden Aufrufen pruefen (OpenClaw `mcp doctor
 * --probe`, OpenBot), meldeten ihn dadurch als "ok" und fragten nie nach einem
 * Schluessel. Jetzt gilt die 401 fuer jede Anfrage an /mcp ohne Kopf.
 */
export const ANMELDUNG_ERFORDERLICH = 'Authentication required';

/**
 * Hoechstens so gross darf der Rumpf sein, den der Server fuer die Epoche
 * 2026-07-28 selbst liest (4 MB wie MAXIMUM_MESSAGE_SIZE frueherer SDK-Fassungen).
 */
export const MAX_RUMPF_OHNE_ANMELDUNG = 4 * 1024 * 1024;

/**
 * Die ID der Anfrage fuer ein Fehlerobjekt (JSON-RPC 2.0, Abschnitt 5).
 *
 * Eine einzelne Anfrage mit Text- oder Zahl-ID bekommt GENAU diese ID zurueck;
 * nur so ordnet ein Client die 401 seinem Aufruf zu. `null` bleibt fuer das,
 * wofuer die Spezifikation es vorsieht: keine lesbare ID (Stapel, Benachrichtigung,
 * kaputter Rumpf). Mystery-Shopper 12/2026: `tools/call` ohne Schluessel kam mit
 * `"id":null` zurueck, obwohl die Anfrage `"id":3` trug.
 */
export function anfrageIdAus(body: unknown): string | number | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const id = (body as { id?: unknown }).id;
  if (typeof id === 'string') return id;
  if (typeof id === 'number' && Number.isFinite(id)) return id;
  return null;
}

// ── JWT zerlegen und Ansprueche pruefen ──────────────────────────────────────

/** Drei Base64url-Teile, keiner leer. Ein Token mit alg "none" (leere Unterschrift) faellt hier schon raus. */
const JWT_FORM = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

export function siehtAusWieJwt(token: string): boolean {
  return JWT_FORM.test(token);
}

export interface JwtTeile {
  readonly kopf: Record<string, unknown>;
  readonly ansprueche: Record<string, unknown>;
  /** "<kopf>.<inhalt>" — das, was unterschrieben ist. */
  readonly signiert: string;
  readonly unterschrift: Buffer;
}

function jsonObjekt(b64: string): Record<string, unknown> | undefined {
  try {
    const wert: unknown = JSON.parse(Buffer.from(b64, 'base64url').toString('utf8'));
    return wert && typeof wert === 'object' && !Array.isArray(wert) ? (wert as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** Zerlegt ein JWT OHNE es zu pruefen. undefined, wenn es keins ist. */
export function zerlegeJwt(token: string): JwtTeile | undefined {
  if (!siehtAusWieJwt(token)) return undefined;
  const [k, i, u] = token.split('.');
  const kopf = jsonObjekt(k);
  const ansprueche = jsonObjekt(i);
  if (!kopf || !ansprueche) return undefined;
  return { kopf, ansprueche, signiert: `${k}.${i}`, unterschrift: Buffer.from(u, 'base64url') };
}

export type TokenFehler =
  | 'form'
  | 'aussteller'
  | 'abgelaufen'
  | 'noch-nicht-gueltig'
  | 'zielgruppe'
  | 'typ'
  | 'inhaber'
  | 'algorithmus'
  | 'schluessel-unbekannt'
  | 'unterschrift'
  | 'jwks-fehlt';

/** Spielraum fuer abweichende Uhren (exp/nbf), in Sekunden. */
export const UHR_SPIELRAUM_S = 30;

export interface GepruefteAnsprueche {
  readonly sub: string;
  readonly iss: string;
  /** Ablauf in Millisekunden seit 1970. */
  readonly bisMs: number;
}

/**
 * Prueft die Ansprueche (ohne Unterschrift). Gibt den ersten Fehler zurueck oder
 * die Werte, die der Server weiter braucht.
 */
export function pruefeAnsprueche(
  a: Record<string, unknown>,
  e: Pick<OAuthEinstellungen, 'aussteller' | 'zielgruppen'>,
  jetztMs: number,
): { fehler: TokenFehler } | GepruefteAnsprueche {
  if (a.iss !== e.aussteller) return { fehler: 'aussteller' };
  if (typeof a.exp !== 'number' || !Number.isFinite(a.exp)) return { fehler: 'form' };
  if (a.exp * 1000 + UHR_SPIELRAUM_S * 1000 <= jetztMs) return { fehler: 'abgelaufen' };
  if (typeof a.nbf === 'number' && a.nbf * 1000 - UHR_SPIELRAUM_S * 1000 > jetztMs) return { fehler: 'noch-nicht-gueltig' };
  const aud = typeof a.aud === 'string' ? [a.aud] : Array.isArray(a.aud) ? a.aud.filter((x): x is string => typeof x === 'string') : [];
  if (e.zielgruppen.length > 0 && !aud.some((x) => e.zielgruppen.includes(x))) return { fehler: 'zielgruppe' };
  // Keycloak schreibt den Zweck ins Token: "Bearer" = Zugangstoken. ID- und
  // Refresh-Tokens ("ID", "Refresh") sind keine Eintrittskarte.
  if (typeof a.typ === 'string' && a.typ.toLowerCase() !== 'bearer') return { fehler: 'typ' };
  if (typeof a.sub !== 'string' || a.sub === '') return { fehler: 'inhaber' };
  return { sub: a.sub, iss: a.iss, bisMs: a.exp * 1000 };
}

/** Text fuer den Menschen. Nennt nie das Token. */
export function tokenFehlerText(f: TokenFehler): string {
  switch (f) {
    // Englisch seit 30.11.2026: diese Texte lesen Clients in aller Welt.
    case 'aussteller': return 'The token was not issued by the cachly sign-in service.';
    case 'abgelaufen': return 'Your sign-in has expired. Please sign in again.';
    case 'noch-nicht-gueltig': return 'The token is not valid yet (check the clock).';
    case 'zielgruppe': return 'The token was not issued for this MCP server (audience does not match).';
    case 'typ': return 'This is not an access token.';
    case 'inhaber': return 'The token has no subject.';
    case 'algorithmus': return 'The token is signed with an algorithm that is not allowed.';
    case 'schluessel-unbekannt': return 'The key that signed the token is unknown.';
    case 'unterschrift': return 'The token signature is invalid.';
    case 'jwks-fehlt': return 'The cachly sign-in service is not reachable right now. Please try again in a moment.';
    default: return 'The token is malformed.';
  }
}

export class TokenAbgelehnt extends Error {
  constructor(readonly grund: TokenFehler) {
    super(tokenFehlerText(grund));
    this.name = 'TokenAbgelehnt';
  }
}

// ── Unterschrift pruefen (JWKS, nur node:crypto) ─────────────────────────────

type Verfahren = { familie: 'RS' | 'PS' | 'ES'; hash: 'sha256' | 'sha384' | 'sha512' };

/** Nur asymmetrische Verfahren. Nie "none", nie HS* (ein oeffentlicher Schluessel als Geheimnis). */
const VERFAHREN: Readonly<Record<string, Verfahren>> = {
  RS256: { familie: 'RS', hash: 'sha256' }, RS384: { familie: 'RS', hash: 'sha384' }, RS512: { familie: 'RS', hash: 'sha512' },
  PS256: { familie: 'PS', hash: 'sha256' }, PS384: { familie: 'PS', hash: 'sha384' }, PS512: { familie: 'PS', hash: 'sha512' },
  ES256: { familie: 'ES', hash: 'sha256' }, ES384: { familie: 'ES', hash: 'sha384' }, ES512: { familie: 'ES', hash: 'sha512' },
};

export function unterschriftStimmt(alg: string, schluessel: KeyObject, signiert: string, unterschrift: Buffer): boolean {
  const v = VERFAHREN[alg];
  if (!v) return false;
  const art = schluessel.asymmetricKeyType;
  const daten = Buffer.from(signiert, 'utf8');
  try {
    if (v.familie === 'RS') return art === 'rsa' && kryptoPruefen(v.hash, daten, schluessel, unterschrift);
    if (v.familie === 'PS') {
      return (art === 'rsa' || art === 'rsa-pss') && kryptoPruefen(v.hash, daten, {
        key: schluessel,
        padding: kryptoKonstanten.RSA_PKCS1_PSS_PADDING,
        saltLength: kryptoKonstanten.RSA_PSS_SALTLEN_DIGEST,
      }, unterschrift);
    }
    return art === 'ec' && kryptoPruefen(v.hash, daten, { key: schluessel, dsaEncoding: 'ieee-p1363' }, unterschrift);
  } catch {
    return false;
  }
}

/** GET auf die Schluesselliste; austauschbar fuer Tests. */
export type JwksAbruf = (url: string) => Promise<{ status: number; body: unknown }>;

/** So lange gilt eine geladene Schluesselliste. */
export const JWKS_TTL_MS = 10 * 60_000;
/** Ein unbekannter kid laedt die Liste hoechstens so oft neu (Schutz gegen erfundene kids). */
export const JWKS_MINDESTABSTAND_MS = 30_000;

interface GeladenerSchluessel {
  kid?: string;
  alg?: string;
  schluessel: KeyObject;
}

function ladeSchluessel(body: unknown): GeladenerSchluessel[] {
  const keys = (body as { keys?: unknown } | null)?.keys;
  if (!Array.isArray(keys)) return [];
  const out: GeladenerSchluessel[] = [];
  for (const k of keys as Array<Record<string, unknown>>) {
    if (!k || typeof k !== 'object') continue;
    // Keycloak liefert auch einen Schluessel zum Verschluesseln (use "enc", RSA-OAEP).
    if (k.use !== undefined && k.use !== 'sig') continue;
    if (k.kty !== 'RSA' && k.kty !== 'EC') continue;
    try {
      const schluessel = createPublicKey({ key: k as JsonWebKey, format: 'jwk' });
      out.push({
        kid: typeof k.kid === 'string' ? k.kid : undefined,
        alg: typeof k.alg === 'string' ? k.alg : undefined,
        schluessel,
      });
    } catch {
      // Ein kaputter Eintrag macht die anderen nicht ungueltig.
    }
  }
  return out;
}

export interface JwtPruefer {
  /** Prueft Form, Ansprueche und (falls eingeschaltet) Unterschrift. Wirft TokenAbgelehnt. */
  pruefe(token: string): Promise<GepruefteAnsprueche>;
}

export function baueJwtPruefer(
  e: OAuthEinstellungen,
  opt?: { abruf?: JwksAbruf; jetzt?: () => number },
): JwtPruefer {
  const jetzt = opt?.jetzt ?? Date.now;
  const abruf: JwksAbruf = opt?.abruf ?? (async (url) => {
    const r = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(5000) });
    return { status: r.status, body: r.ok ? await r.json().catch(() => null) : null };
  });
  let geladen: { schluessel: GeladenerSchluessel[]; um: number } | undefined;
  let laufend: Promise<GeladenerSchluessel[]> | undefined;

  const holeListe = (): Promise<GeladenerSchluessel[]> => {
    if (!e.jwksUrl) return Promise.resolve([]);
    if (!laufend) {
      const url = e.jwksUrl;
      laufend = abruf(url)
        .then((r) => {
          const liste = r.status === 200 ? ladeSchluessel(r.body) : [];
          if (liste.length === 0) throw new TokenAbgelehnt('jwks-fehlt');
          geladen = { schluessel: liste, um: jetzt() };
          return liste;
        })
        .catch((err: unknown) => {
          throw err instanceof TokenAbgelehnt ? err : new TokenAbgelehnt('jwks-fehlt');
        })
        .finally(() => { laufend = undefined; });
    }
    return laufend;
  };

  const passend = (liste: GeladenerSchluessel[], kid: string | undefined, alg: string): GeladenerSchluessel | undefined =>
    liste.find((s) => (kid === undefined || s.kid === kid) && (s.alg === undefined || s.alg === alg));

  return {
    async pruefe(token) {
      const teile = zerlegeJwt(token);
      if (!teile) throw new TokenAbgelehnt('form');
      const a = pruefeAnsprueche(teile.ansprueche, e, jetzt());
      if ('fehler' in a) throw new TokenAbgelehnt(a.fehler);
      if (!e.jwksUrl) return a; // MCP_OAUTH_JWKS_URL=aus: die API prueft die Unterschrift.

      const alg = typeof teile.kopf.alg === 'string' ? teile.kopf.alg : '';
      if (!VERFAHREN[alg]) throw new TokenAbgelehnt('algorithmus');
      const kid = typeof teile.kopf.kid === 'string' ? teile.kopf.kid : undefined;

      const frisch = geladen && jetzt() - geladen.um < JWKS_TTL_MS;
      let treffer = frisch ? passend(geladen!.schluessel, kid, alg) : undefined;
      if (!treffer) {
        // Neu laden, wenn die Liste alt ist oder der kid fehlt (Schluesselwechsel
        // bei Keycloak) — aber einen erfundenen kid nicht bei jeder Anfrage.
        const darf = !geladen || !frisch || jetzt() - geladen.um >= JWKS_MINDESTABSTAND_MS;
        if (darf) {
          try {
            treffer = passend(await holeListe(), kid, alg);
          } catch (err) {
            // Keycloak antwortet gerade nicht: eine alte Liste gilt weiter, bis er wieder da ist.
            treffer = geladen ? passend(geladen.schluessel, kid, alg) : undefined;
            if (!treffer) throw err;
          }
        }
      }
      if (!treffer) throw new TokenAbgelehnt('schluessel-unbekannt');
      if (!unterschriftStimmt(alg, treffer.schluessel, teile.signiert, teile.unterschrift)) {
        throw new TokenAbgelehnt('unterschrift');
      }
      return a;
    },
  };
}

// ── Welches Brain, wenn der Client keins nennt ───────────────────────────────

const UUID_FORM = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Das Standard-Brain einer Anmeldung (OAuth) ohne Kopf X-Cachly-Instance.
 * Claude.ai und ChatGPT koennen keinen Kopf setzen, also muss der Server waehlen.
 *
 * REGEL: Aus der Antwort von GET /api/v1/instances zaehlen nur Instanzen mit
 * status "running". Davon gewinnt, in dieser Reihenfolge:
 *   1. das Brain mit den meisten gespeicherten Lektionen (lesson_saves),
 *   2. ein bezahltes vor einem kostenlosen oder geschenkten (Testzeitraum),
 *   3. das AELTERE (created_at; ohne Datum zuletzt),
 *   4. die kleinere ID.
 * Kein laufendes Brain: "".
 *
 * GEAENDERT am 22.12.2026: Bis dahin gewann das zuletzt angelegte Brain. Wer ein
 * leeres Test-Brain anlegte (glama-mcp-brain), dessen OAuth-Sitzungen landeten
 * ab da alle dort statt im Haupt-Brain. Ein neues, leeres Brain hat lesson_saves
 * 0 und ist das juengste; es verdraengt ein benutztes Brain nie.
 *
 * lesson_saves zaehlt gemeldete Speichervorgaenge aus der Datenbank, nicht die
 * Lektionen selbst (die stehen nur im Valkey jedes Brains). Speichern ueber
 * diesen Server meldet nichts, falsch gelandete Sitzungen verstaerken sich also
 * nicht. Fehlt das Feld (aeltere API, Fehler beim Zaehlen), gelten 2 bis 4. Wer
 * ein bestimmtes Brain will, nimmt die URL /mcp/<instance-id>.
 */
export function waehleStandardBrain(body: unknown): string {
  const daten = (body as { data?: unknown } | null)?.data;
  if (!Array.isArray(daten)) return '';
  const zeit = (v: unknown): number => {
    const t = typeof v === 'string' ? Date.parse(v) : NaN;
    return Number.isFinite(t) ? t : Number.MAX_VALUE;
  };
  const anzahl = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
  const bezahlt = (i: Record<string, unknown>): number =>
    typeof i.tier === 'string' && i.tier !== '' && i.tier !== 'free' && i.is_trial !== true && !i.trial_until ? 1 : 0;
  const laufend = (daten as Array<Record<string, unknown>>)
    .filter((i) => i && typeof i.id === 'string' && UUID_FORM.test(i.id) && i.status === 'running')
    .map((i) => ({
      id: (i.id as string).toLowerCase(),
      lektionen: anzahl(i.lesson_saves),
      bezahlt: bezahlt(i),
      t: zeit(i.created_at),
    }))
    .sort((x, y) =>
      (y.lektionen - x.lektionen) || (y.bezahlt - x.bezahlt) || (x.t - y.t) || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  return laufend[0]?.id ?? '';
}

/** Die Antwort auf einen Werkzeugaufruf, wenn das Konto kein laufendes Brain hat. */
export const KEIN_BRAIN_TEXT = [
  'Your cachly account has no running Brain yet.',
  `Create or start one in the dashboard: ${DASHBOARD_URL}`,
  'After that it works here without signing in again (within a minute).',
].join('\n');
