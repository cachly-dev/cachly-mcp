// Welcher Weg fuehrt zur Instanz: TLS oder Klartext? (Brains-TLS Stufe 2)
//
// ── Warum es das gibt (19.10.2026) ──────────────────────────────────────────
//
// Verwaltete Brains sprachen bis Stufe 1 nur `redis://` ohne TLS ueber einen
// oeffentlichen Port — Passwort und Lektionen im Klartext durchs Internet
// (Lektion sicherheit:valkey-instanzen-ohne-tls-ueber-oeffentliche-ports).
// Seit Stufe 1 (API, provisioner/k8s_tls.go) hoert jede umgestellte Instanz
// zusaetzlich auf einem TLS-Port, und GET /instances/:id/connection nennt ihn
// (`tls_port`) samt dem Zertifikat der eigenen Stelle (`tls_ca`).
//
// ── Die Regel ───────────────────────────────────────────────────────────────
//
//   1. Nennt die API tls_port UND tls_ca → TLS auf diesem Port, geprueft gegen
//      die eigene Stelle (zusaetzlich zur System-Liste, damit ein spaeterer
//      Wechsel auf ein oeffentliches Zertifikat nichts bricht).
//   2. Sonst tls_enabled (BYOC mit rediss://) → TLS wie bisher, System-Liste.
//   3. Sonst Klartext — genau wie vor Stufe 2.
//
// Ausdruecklich KEIN stiller Rueckfall auf Klartext, wenn TLS scheitert: wer
// den TLS-Port blockiert, koennte sonst den Klartext erzwingen. Fuer den
// Notfall gibt es CACHLY_BRAINS_TLS=aus.

import { readFileSync } from 'node:fs';
import * as tls from 'node:tls';
import { rootCertificates, type ConnectionOptions } from 'node:tls';

/**
 * Woher die Vertrauensliste kommt. Node nimmt bei einem eigenen `ca` seinen
 * System- und Extra-Speicher NICHT mehr dazu. Deshalb reichen wir sie selbst
 * hinein (sonst scheitert die Verbindung hinter einer Firmen-TLS-Pruefung mit
 * SELF_SIGNED_CERT_IN_CHAIN). Die Felder sind nur fuer Tests austauschbar.
 */
export interface CaQuellen {
  /** Node 22.18+ / 24.5+: liefert die Zertifikate eines Speichers. Fehlt in aelteren Versionen. */
  getCACertificates?: (art: 'system' | 'extra') => string[];
  /** Liest die Datei aus NODE_EXTRA_CA_CERTS (Fallback fuer aeltere Node-Versionen). */
  lesDatei?: (pfad: string) => string;
}

function standardGetCACertificates(): CaQuellen['getCACertificates'] {
  const t = tls as unknown as { getCACertificates?: (art: string) => string[] };
  return typeof t.getCACertificates === 'function'
    ? (art) => t.getCACertificates!(art)
    : undefined;
}

/**
 * Die komplette Vertrauensliste fuer `tls.connect({ ca })`: eingebaute Mozilla-Liste,
 * eigene Stelle, System- und Extra-Zertifikate. Dedupliziert. Wirft nie.
 */
export function vertrauteZertifikate(
  eigene: string,
  env: Record<string, string | undefined>,
  quellen: CaQuellen = {},
): string[] {
  const liste: string[] = [...rootCertificates, eigene];
  const gca = 'getCACertificates' in quellen ? quellen.getCACertificates : standardGetCACertificates();
  if (typeof gca === 'function') {
    for (const art of ['system', 'extra'] as const) {
      try { liste.push(...gca(art)); } catch { /* Speicher unbekannt: ueberspringen */ }
    }
  }
  // Die Datei IMMER lesen, wenn gesetzt: der Extra-Speicher kennt nur Werte, die
  // beim Prozessstart galten. Doppelte Eintraege schaden TLS nicht (Set oben).
  if (env.NODE_EXTRA_CA_CERTS) {
    try {
      const lese = quellen.lesDatei ?? ((p: string) => readFileSync(p, 'utf8'));
      liste.push(lese(env.NODE_EXTRA_CA_CERTS));
    } catch { /* nicht lesbar: ohne die Extra-Zertifikate weiter */ }
  }
  return [...new Set(liste.filter((z) => typeof z === 'string' && z.trim() !== ''))];
}

/** Was GET /api/v1/instances/:id/connection fuer die Wegwahl liefert. */
export interface VerbindungsAuskunft {
  password?: string;
  tls_enabled?: boolean;
  tls_port?: number;
  tls_ca?: string;
  /** Stufe 2: eigener Benutzer eines Mitglieds (m-<16 hex>); fehlt bei Besitzer und Admin. */
  username?: string;
  /** Stufe 2: "member" = eingeschraenkter Zugang (rolle.ts); fehlt = volles Passwort. */
  access?: string;
  /** Stufe 2: die wirksame Rolle des Mitglieds, wenn access "member" ist. */
  role?: string;
  /** Stufe 3: die Raeume dieser Verbindung (Vertrag V2); fehlt bei aelterer API. */
  rooms?: unknown;
}

export interface VerbindungsWeg {
  host: string;
  port: number;
  /** undefined = Klartext. */
  tls?: ConnectionOptions;
  /** Fuer Meldungen: welcher Weg gewaehlt wurde. */
  art: 'tls-eigene-stelle' | 'tls-system' | 'klartext';
}

export function verbindungsWeg(
  inst: { host: string; port: number; tls_enabled?: boolean },
  auskunft: VerbindungsAuskunft | undefined,
  env: Record<string, string | undefined> = process.env,
  quellen: CaQuellen = {},
): VerbindungsWeg {
  const tlsErlaubt = env.CACHLY_BRAINS_TLS !== 'aus';
  const tlsPort = Number(auskunft?.tls_port ?? 0);
  const ca = typeof auskunft?.tls_ca === 'string' ? auskunft.tls_ca : '';
  if (tlsErlaubt && Number.isInteger(tlsPort) && tlsPort > 0 && ca.includes('BEGIN CERTIFICATE')) {
    return {
      host: inst.host,
      port: tlsPort,
      tls: { ca: vertrauteZertifikate(ca, env, quellen) },
      art: 'tls-eigene-stelle',
    };
  }
  // Wie vor Stufe 2: ohne Auskunft gilt inst.tls_enabled, Vorgabe true.
  const tlsEnabled = auskunft ? auskunft.tls_enabled !== false : inst.tls_enabled !== false;
  if (tlsEnabled) {
    return { host: inst.host, port: inst.port, tls: {}, art: 'tls-system' };
  }
  return { host: inst.host, port: inst.port, art: 'klartext' };
}
