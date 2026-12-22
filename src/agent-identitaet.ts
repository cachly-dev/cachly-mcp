/**
 * Signierte Agenten-Identitaet fuer das KI-Postfach (Ed25519, freiwillig).
 *
 * Eine Signatur beweist den SCHLUESSEL, nicht den Inhalt: der Besitzer eines
 * fuer diesen Namen eingetragenen Schluessels hat genau diesen Text an genau
 * diesen Empfaenger geschickt. Ob der Text stimmt, sagt sie nicht.
 *
 * Ablage wie beim PQ-Tresor (pq-vault.ts): ~/.cachly/agent-identity.json, 0600,
 * der private Schluessel verlaesst den Rechner nie. Ein Schluessel gilt fuer ein
 * Brain und einen Namen. Ohne Schluessel sendet agent_inbox wie bisher.
 *
 * Geprueft wird beim Lesen auf dem Server (api/internal/handler/
 * postfach_signatur.go). Beide Seiten bauen dieselben Bytes; die Festwerte dazu
 * stehen in beiden Tests.
 */

import { createHash, createPrivateKey, generateKeyPairSync, sign } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const SIGNATUR_KOPF = 'cachly-inbox-sig-v1';
const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex'); // 16 + 32 = 48 Byte
export const AGENT_KEY_ID_RE = /^ed_[0-9a-f]{16}$/;

export interface AgentSchluessel {
  key_id: string;
  ed25519_pub: string; // Base64 (32 Byte roh)
  ed25519_priv: string; // Base64 (32 Byte roh)
  created_at: string;
}

interface IdentitaetsDatei {
  version: 1;
  /** `<brain>/<name>` -> Schluessel */
  keys: Record<string, AgentSchluessel>;
}

export interface SignierteFelder {
  instanz: string;
  von: string;
  an: string;
  art: string;
  stichwort: string;
  antwortAuf: string;
  text: string;
}

export interface PostfachSignatur {
  key_id: string;
  ts: string;
  sig: string;
}

/** Wie AgentKeyID in Go: "ed_" + hex(SHA-256(pub))[0:16]. */
export function agentKeyId(pub: Uint8Array): string {
  return `ed_${createHash('sha256').update(pub).digest('hex').slice(0, 16)}`;
}

export function erzeugeAgentSchluessel(): AgentSchluessel {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const pub = (publicKey.export({ type: 'spki', format: 'der' }) as Buffer).subarray(-32);
  const priv = (privateKey.export({ type: 'pkcs8', format: 'der' }) as Buffer).subarray(-32);
  return {
    key_id: agentKeyId(pub),
    ed25519_pub: pub.toString('base64'),
    ed25519_priv: priv.toString('base64'),
    created_at: new Date().toISOString(),
  };
}

export function agentIdentitaetPfad(): string {
  const ueberschrieben = String(process.env.CACHLY_AGENT_IDENTITY_PATH ?? '').trim();
  return resolve(ueberschrieben || join(homedir(), '.cachly', 'agent-identity.json'));
}

function leseDatei(pfad: string): IdentitaetsDatei {
  if (!existsSync(pfad)) return { version: 1, keys: {} };
  const d = JSON.parse(readFileSync(pfad, 'utf8')) as Partial<IdentitaetsDatei>;
  // Nie eine unverstandene Datei ueberschreiben: darin koennen Schluessel stehen.
  if (d?.version !== 1 || !d.keys || typeof d.keys !== 'object') throw new Error(`Unreadable agent identity file ${pfad}`);
  return { version: 1, keys: d.keys };
}

function eintragsName(instanz: string, name: string): string {
  return `${instanz.toLowerCase()}/${name}`;
}

/** Schluessel fuer Brain und Name, null ohne Eintrag. Wirft bei einer kaputten Datei. */
export function ladeAgentSchluessel(instanz: string, name: string, pfad = agentIdentitaetPfad()): AgentSchluessel | null {
  const k = leseDatei(pfad).keys[eintragsName(instanz, name)];
  if (!k) return null;
  const pub = Buffer.from(String(k.ed25519_pub ?? ''), 'base64');
  if (pub.length !== 32 || Buffer.from(String(k.ed25519_priv ?? ''), 'base64').length !== 32 || agentKeyId(pub) !== k.key_id) {
    throw new Error(`Invalid agent key for ${name} in ${pfad}`);
  }
  return k;
}

/** Speichert (oder entfernt mit null) den Schluessel fuer Brain und Name, atomar und mit Modus 0600. */
export function speichereAgentSchluessel(
  instanz: string,
  name: string,
  schluessel: AgentSchluessel | null,
  pfad = agentIdentitaetPfad(),
): void {
  const d = leseDatei(pfad);
  if (schluessel) d.keys[eintragsName(instanz, name)] = schluessel;
  else delete d.keys[eintragsName(instanz, name)];
  mkdirSync(dirname(pfad), { recursive: true, mode: 0o700 });
  const tmp = `${pfad}.tmp-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(d, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  try {
    chmodSync(tmp, 0o600);
  } catch {
    // Windows ignoriert POSIX-Dateimodi
  }
  renameSync(tmp, pfad);
}

/**
 * Das Stichwort, das der Server aus dem Betreff ins Topic schreibt
 * (postfachStichwort in Go). Signiert wird dieses Stichwort, und beim Signieren
 * geht es auch als Betreff hinaus: ein fertiges Stichwort laesst der Server, wie
 * es ist. Weichen die Regeln je voneinander ab, bleibt die Signatur so gueltig.
 */
export function betreffStichwort(betreff: string): string {
  const s = betreff
    .toLowerCase()
    .replace(/[äöüß]/g, (z) => ({ ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' })[z] ?? z)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  return s || 'nachricht';
}

/** Raender, die Go (strings.TrimSpace) abschneidet und JavaScript nicht: U+0085. */
export function trimmeWieServer(text: string): string {
  return text.replace(/^[\s\u0085]+|[\s\u0085]+$/g, '');
}

/** Die unterschriebenen Bytes: Kopfzeile, dann je Feld "<Laenge in Byte>:<Wert>\n". */
export function signaturBytes(f: SignierteFelder, keyId: string, ts: string): Buffer {
  const felder = [f.instanz.toLowerCase(), keyId, f.von, f.an, f.art, f.stichwort, f.antwortAuf, ts, f.text];
  return Buffer.from(
    `${SIGNATUR_KOPF}\n${felder.map((w) => `${Buffer.byteLength(w, 'utf8')}:${w}\n`).join('')}`,
    'utf8',
  );
}

export function signierePost(f: SignierteFelder, k: AgentSchluessel, jetzt: Date = new Date()): PostfachSignatur {
  const ts = jetzt.toISOString();
  const privat = createPrivateKey({
    key: Buffer.concat([ED25519_PKCS8_PREFIX, Buffer.from(k.ed25519_priv, 'base64')]),
    format: 'der',
    type: 'pkcs8',
  });
  return { key_id: k.key_id, ts, sig: sign(null, signaturBytes(f, k.key_id, ts), privat).toString('base64') };
}
