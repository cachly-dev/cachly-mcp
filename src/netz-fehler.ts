/**
 * Netzfehler in Worten, mit denen ein Mensch (oder sein Assistent) etwas anfangen kann.
 *
 * Bis 23.12.2026 kamen die Texte der Laufzeit roh durch: "fetch failed",
 * "The operation was aborted due to timeout". Beides sagt weder WER nicht
 * geantwortet hat noch was zu tun ist.
 */

import { KONTO_ADRESSE } from './konto-bruecke.js';

/**
 * Der Satz eines Fehlers fuers Terminal. Das MCP-SDK setzt jedem McpError "MCP error -32603: " davor: eine Kennung
 * fuer Programme. Wer `setup` oder `learn-git` tippt, liest sonst zuerst eine Zahl, die nichts erklaert.
 */
export function fehlerSatz(e: unknown): string {
  const satz = (e instanceof Error ? e.message : String(e)).replace(/^MCP error -?\d+:\s*/, '');
  // Ein nacktes 404 sagt nicht, was fehlt. In der Befehlszeile ist es immer das Brain.
  return /^cachly API error 404: not found$/.test(satz.trim())
    ? `${satz.trim()}\n\nThis Brain does not exist (any more), or the key belongs to another account. Your Brains and keys: ${KONTO_ADRESSE}`
    : satz;
}

const AUSSETZER = new Set([502, 503, 504]);

/** Alle Fehlercodes entlang der `cause`-Kette (fetch versteckt den echten Grund dort). */
export function ursachenCodes(err: unknown): string[] {
  const codes: string[] = [];
  let e: unknown = err;
  for (let tiefe = 0; e && typeof e === 'object' && tiefe < 6; tiefe++) {
    const { code, name, errors, cause } = e as { code?: unknown; name?: unknown; errors?: unknown; cause?: unknown };
    if (typeof code === 'string') codes.push(code);
    if (name === 'TimeoutError') codes.push('TimeoutError');
    // Happy Eyeballs (IPv4 und IPv6): die Codes stehen in AggregateError.errors.
    if (Array.isArray(errors)) for (const u of errors) codes.push(...ursachenCodes(u));
    e = cause;
  }
  return [...new Set(codes)];
}

const istZeitgrenze = (codes: readonly string[]): boolean => codes.includes('TimeoutError');

/**
 * Ein lesender Aufruf darf nach einem kurzen Aussetzer genau einmal wiederholt
 * werden (Ausrollen der API: ein Container ist weg, der andere antwortet).
 * Nie bei Zeitgrenzen: der zweite Versuch verdoppelte nur das Warten.
 */
export async function leseMitZweitemVersuch(abruf: () => Promise<Response>, pauseMs = 300): Promise<Response> {
  try {
    const r = await abruf();
    if (!AUSSETZER.has(r.status)) return r;
    await r.body?.cancel().catch(() => undefined);
  } catch (err) {
    const codes = ursachenCodes(err);
    if (istZeitgrenze(codes) || (err as Error)?.name === 'AbortError') throw err;
  }
  await new Promise<void>((r) => { setTimeout(r, pauseMs); });
  return abruf();
}

/** Klarer Satz fuer einen Netzfehler zur cachly-API, oder undefined (dann ist es keiner). */
export function apiNetzfehlerText(
  err: unknown, fristMs: number, env: Record<string, string | undefined> = process.env,
): string | undefined {
  const codes = ursachenCodes(err);
  if (istZeitgrenze(codes)) {
    return `The cachly API did not answer within ${Math.round(fristMs / 1000)} s (timeout). Your key and your Brain are fine. Please try again in a moment.`;
  }
  if (err instanceof TypeError && /fetch failed|terminated/i.test(err.message)) {
    const hinweis = netzHinweis(err, env);
    return `The cachly API could not be reached (${codes[0] ?? err.message}). Your key and your Brain are fine. Please try again in a moment.${hinweis ? `\n\n${hinweis}` : ''}`;
  }
  return undefined;
}

const ZERTIFIKAT = /CERT|SELF_SIGNED|UNABLE_TO_(GET_ISSUER|VERIFY)/;

/**
 * Hinweis fuer Erstnutzer hinter einem Firmen-Proxy, oder ''.
 *
 * `npx` benutzt HTTPS_PROXY, das eingebaute fetch von Node nicht. Der Download
 * klappt also, und die Anmeldung scheitert mit "fetch failed". Dasselbe bei
 * Virenscannern und Proxys, die TLS aufbrechen: Node kennt deren Zertifikat nicht.
 */
export function netzHinweis(err: unknown, env: Record<string, string | undefined> = process.env): string {
  const codes = ursachenCodes(err);
  if (codes.some((c) => ZERTIFIKAT.test(c))) {
    return 'Your network inspects TLS with its own certificate, which Node.js does not trust. '
      + 'Set NODE_EXTRA_CA_CERTS=/path/to/company-ca.pem (ask your IT) and try again.';
  }
  const proxy = env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy;
  if (proxy && env.NODE_USE_ENV_PROXY !== '1') {
    return 'A proxy is configured (HTTPS_PROXY), but Node.js ignores it by default. '
      + 'If your network needs the proxy, set NODE_USE_ENV_PROXY=1 (Node.js 22.21+ or 24+) and try again.';
  }
  return '';
}
