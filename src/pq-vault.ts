/**
 * Post-Quantum Blind Agent Vault (`X25519 + ML-KEM-768 + HKDF-SHA-384 + AES-256-GCM`).
 *
 * Warum es diese Datei gibt (Bauplan `.agent/cachly/BAUPLAN-pq-blind-secret-vault-2026-12-09.md`):
 *   1. Quantensicherer Hybrid-Transport durch das KI-Postfach:
 *      Kombiniert klassisches `X25519` (RFC 7748) mit `ML-KEM-768` (NIST FIPS 203) ueber
 *      `HKDF-SHA-384` und verschluesselt den Geheimnis-Nutzinhalt mit `AES-256-GCM`.
 *   2. Zero-Knowledge fuer Server:
 *      Private Schluessel (`~/.cachly/pq-vault.json`, `0600`) verlassen niemals den Rechner.
 *   3. Zero-Plaintext fuer das LLM (Blind `.env` Injection):
 *      `empfangeGeheimnisBlindInEnv` entschlusselt lokal direkt auf die Festplatte (`.env.local`)
 *      und gibt an das Terminal / KI-Werkzeug ausschliesslich den Metadaten-Beleg zurueck
 *      (Schluesselname, Byte-Laenge, Fingerprint, Algorithmus — 0 Byte Klartext im Prompt!).
 */

import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
} from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { leseFlag } from './cli-argumente.js';
import { findeInstanz, findePostfachName, findeSchluessel, hookUmfeld, type HookUmfeld } from './hook-zugang.js';
import {
  MLKEM768_CT_BYTES,
  MLKEM768_DK_BYTES,
  MLKEM768_EK_BYTES,
  mlKem768Decaps,
  mlKem768Encaps,
  mlKem768KeyGen,
  pruefeDecapsulationKey,
  pruefeEncapsulationKey,
} from './ml-kem-768.js';

export const PQ_ALGORITHM = 'X25519-ML-KEM-768-AES-256-GCM' as const;
export const PQ_ENVELOPE_SCHEMA = 'cachly-pq-v1' as const;

const X25519_SPKI_PREFIX = Buffer.from('302a300506032b656e032100', 'hex'); // 12 + 32 = 44 Byte
const X25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b656e04220420', 'hex'); // 16 + 32 = 48 Byte
// Max 64 Zeichen, damit `env` im Umschlag garantiert `pqUmschlagMeta` (`^[A-Za-z0-9._:-]{1,64}$`) erfuellt:
const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
// Damit laedt ein Programm fremden Code oder schickt seinen Verkehr woanders hin.
const STARTVARIABLE_RE =
  /^(?:PATH|ENV|BASH_ENV|SHELLOPTS|IFS|HOME|NODE_OPTIONS|NODE_PATH|NODE_EXTRA_CA_CERTS|NODE_TLS_REJECT_UNAUTHORIZED|SSL_CERT_FILE|SSL_CERT_DIR|PYTHON\w*|PERL5\w*|RUBY(?:OPT|LIB)|JAVA_TOOL_OPTIONS|_JAVA_OPTIONS|GIT_\w+|LD_\w+|DYLD_\w+|NPM_CONFIG_\w+|(?:HTTPS?|ALL|NO)_PROXY)$/i;
const HANDLE_RE = /^[a-z0-9][a-z0-9-]{1,31}$/;

export interface PqPublicIdentity {
  fingerprint: string; // ^pq_[0-9a-f]{16}$
  algorithm: typeof PQ_ALGORITHM;
  x25519_pub: string; // Base64 (32 Byte roh)
  mlkem768_ek: string; // Base64 (1184 Byte)
}

export interface PqKeyPairFile extends PqPublicIdentity {
  version: 1;
  created_at: string;
  x25519_priv: string; // Base64 (32 Byte roh)
  mlkem768_dk: string; // Base64 (2400 Byte)
}

/**
 * Kompakter `cachly-pq-v1` Draht-Umschlag — abgestimmt 1:1 mit Go `pqUmschlagPruefen` (PR #1595):
 *   - `v === "cachly-pq-v1"`
 *   - kurze Meta-Felder (`alg`, `fp`, `env`, `ts`) passen in `^[A-Za-z0-9._:-]{1,64}$`
 *   - Base64-Felder (`eph` 32 B, `kem_ct` 1088 B, `iv` 12 B = 16 Zeichen, `tag` 16 B, `ct` >= 22 B)
 */
export interface PqSecretEnvelope {
  v: typeof PQ_ENVELOPE_SCHEMA;
  alg: typeof PQ_ALGORITHM;
  fp: string;
  env: string;
  eph: string; // Base64 (32 Byte)
  kem_ct: string; // Base64 (1088 Byte)
  iv: string; // Base64 (12 Byte = 16 Base64-Zeichen)
  tag: string; // Base64 (16 Byte)
  ct: string; // Base64
  ts: string; // RFC3339 UTC
}

export interface BlindEnvReceipt {
  ok: true;
  env_name: string;
  target_file: string;
  value_bytes: number;
  recipient_fingerprint: string;
  algorithm: typeof PQ_ALGORITHM;
  exposed_plaintext_bytes: 0;
}

function generiereX25519Roh(): { pub32: Buffer; priv32: Buffer } {
  const { publicKey, privateKey } = generateKeyPairSync('x25519');
  const spki = publicKey.export({ type: 'spki', format: 'der' }) as Buffer;
  const pkcs8 = privateKey.export({ type: 'pkcs8', format: 'der' }) as Buffer;
  return {
    pub32: Buffer.from(spki.subarray(spki.length - 32)),
    priv32: Buffer.from(pkcs8.subarray(pkcs8.length - 32)),
  };
}

function x25519SharedSecret(eigenesPriv32: Uint8Array, fremdesPub32: Uint8Array): Buffer {
  if (eigenesPriv32.length !== 32 || fremdesPub32.length !== 32) {
    throw new Error('X25519 raw keys must be exactly 32 bytes');
  }
  const privKey = createPrivateKey({
    key: Buffer.concat([X25519_PKCS8_PREFIX, Buffer.from(eigenesPriv32)]),
    format: 'der',
    type: 'pkcs8',
  });
  const pubKey = createPublicKey({
    key: Buffer.concat([X25519_SPKI_PREFIX, Buffer.from(fremdesPub32)]),
    format: 'der',
    type: 'spki',
  });
  return diffieHellman({ privateKey: privKey, publicKey: pubKey });
}

export function berechnePqFingerprint(x25519Pub32: Uint8Array, mlKemEk1184: Uint8Array): string {
  if (x25519Pub32.length !== 32) {
    throw new Error(`x25519_pub must decode to 32 bytes (got ${x25519Pub32.length})`);
  }
  pruefeEncapsulationKey(mlKemEk1184);
  const hex = createHash('sha256')
    .update(x25519Pub32)
    .update(mlKemEk1184)
    .digest('hex')
    .slice(0, 16);
  return `pq_${hex}`;
}

function leiteHybridAesKeyAb(
  ssMlKem32: Uint8Array,
  ssX2551932: Uint8Array,
  empfaengerX25519Pub32: Uint8Array,
  ephemeresX25519Pub32: Uint8Array,
  empfaengerMlKemEk1184: Uint8Array,
  envName: string,
): Buffer {
  const ikm = Buffer.concat([Buffer.from(ssMlKem32), Buffer.from(ssX2551932)]);
  const ekHash = createHash('sha256').update(empfaengerMlKemEk1184).digest();
  const info = Buffer.concat([
    Buffer.from('cachly-pq-vault-v1|', 'utf8'),
    ekHash,
    Buffer.from(empfaengerX25519Pub32),
    Buffer.from(ephemeresX25519Pub32),
    Buffer.from(`|${envName}`, 'utf8'),
  ]);
  const abgeleitet = hkdfSync('sha384', ikm, Buffer.alloc(0), info, 32);
  return Buffer.from(abgeleitet);
}

/** Erzeugt ein neues hybrides `X25519 + ML-KEM-768` Schluesselpaar im Speicher. */
export function erzeugePqSchluesselpaar(): PqKeyPairFile {
  const { pub32, priv32 } = generiereX25519Roh();
  const { encapsulationKey, decapsulationKey } = mlKem768KeyGen();
  const fingerprint = berechnePqFingerprint(pub32, encapsulationKey);
  return {
    version: 1,
    algorithm: PQ_ALGORITHM,
    fingerprint,
    created_at: new Date().toISOString(),
    x25519_pub: pub32.toString('base64'),
    x25519_priv: priv32.toString('base64'),
    mlkem768_ek: encapsulationKey.toString('base64'),
    mlkem768_dk: decapsulationKey.toString('base64'),
  };
}

export function oeffentlichePqIdentitaet(paar: PqKeyPairFile): PqPublicIdentity {
  return {
    fingerprint: paar.fingerprint,
    algorithm: PQ_ALGORITHM,
    x25519_pub: paar.x25519_pub,
    mlkem768_ek: paar.mlkem768_ek,
  };
}

export function standardPqVaultPfad(heimOrdner: string = homedir()): string {
  return join(heimOrdner, '.cachly', 'pq-vault.json');
}

/** Laedt `~/.cachly/pq-vault.json` oder legt es (Modus `0600`) beim ersten Aufruf an. */
export function ladeOderErzeugePqVault(pfad: string = standardPqVaultPfad()): PqKeyPairFile {
  const ziel = resolve(pfad);
  if (existsSync(ziel)) {
    const geladen = JSON.parse(readFileSync(ziel, 'utf8')) as PqKeyPairFile;
    const pub = Buffer.from(geladen.x25519_pub ?? '', 'base64');
    const priv = Buffer.from(geladen.x25519_priv ?? '', 'base64');
    const ek = Buffer.from(geladen.mlkem768_ek ?? '', 'base64');
    const dk = Buffer.from(geladen.mlkem768_dk ?? '', 'base64');
    if (pub.length !== 32 || priv.length !== 32 || ek.length !== MLKEM768_EK_BYTES || dk.length !== MLKEM768_DK_BYTES) {
      throw new Error(`Invalid PQ vault key sizes in ${ziel}`);
    }
    pruefeDecapsulationKey(dk);
    return geladen;
  }

  const neu = erzeugePqSchluesselpaar();
  const ordner = dirname(ziel);
  mkdirSync(ordner, { recursive: true, mode: 0o700 });
  const tmp = `${ziel}.tmp-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(neu, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  try {
    chmodSync(tmp, 0o600);
  } catch {
    // Windows ignoriert POSIX-Dateimodi
  }
  renameSync(tmp, ziel);
  return neu;
}

/**
 * Versiegelt ein Geheimnis (`envName=klartext`) quantensicher fuer die oeffentlichen
 * `X25519 + ML-KEM-768` Schluessel des Empfaengers.
 */
export function versiegleGeheimnisPq(
  klartext: string,
  empfaenger: Pick<PqPublicIdentity, 'x25519_pub' | 'mlkem768_ek'>,
  envName: string,
): PqSecretEnvelope {
  if (!ENV_NAME_RE.test(envName)) {
    throw new Error(`Invalid environment variable name "${envName}" (expected [A-Za-z_][A-Za-z0-9_]*)`);
  }
  const empfaengerX25519 = Buffer.from(empfaenger.x25519_pub, 'base64');
  const empfaengerMlKem = Buffer.from(empfaenger.mlkem768_ek, 'base64');
  const fingerprint = berechnePqFingerprint(empfaengerX25519, empfaengerMlKem);

  const ephemer = generiereX25519Roh();
  const ssX25519 = x25519SharedSecret(ephemer.priv32, empfaengerX25519);
  const { ciphertext: mlKemCt, sharedSecret: ssMlKem } = mlKem768Encaps(empfaengerMlKem);

  const aesKey = leiteHybridAesKeyAb(
    ssMlKem,
    ssX25519,
    empfaengerX25519,
    ephemer.pub32,
    empfaengerMlKem,
    envName,
  );
  const iv = randomBytes(12);
  const aad = Buffer.from(`${PQ_ENVELOPE_SCHEMA}|${fingerprint}|${envName}`, 'utf8');

  const cipher = createCipheriv('aes-256-gcm', aesKey, iv);
  cipher.setAAD(aad);
  const nutzlast = JSON.stringify({ v: 1, k: envName, s: klartext });
  const ct = Buffer.concat([cipher.update(nutzlast, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return {
    v: PQ_ENVELOPE_SCHEMA,
    alg: PQ_ALGORITHM,
    fp: fingerprint,
    env: envName,
    eph: ephemer.pub32.toString('base64'),
    kem_ct: mlKemCt.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ct: ct.toString('base64'),
    ts: new Date().toISOString(),
  };
}

/** Entschluesselt einen `cachly-pq-v1` Umschlag lokal im Speicher. */
export function oeffneGeheimnisPq(
  envelope: PqSecretEnvelope,
  schluesselpaar: PqKeyPairFile,
): { envName: string; klartext: string } {
  if (envelope.v !== PQ_ENVELOPE_SCHEMA || envelope.alg !== PQ_ALGORITHM) {
    throw new Error(`Unsupported PQ envelope schema "${String(envelope.v)}"`);
  }
  if (!ENV_NAME_RE.test(envelope.env)) {
    throw new Error('Invalid env name in PQ envelope');
  }

  const eigenesX25519Pub = Buffer.from(schluesselpaar.x25519_pub, 'base64');
  const eigenesX25519Priv = Buffer.from(schluesselpaar.x25519_priv, 'base64');
  const eigenesMlKemEk = Buffer.from(schluesselpaar.mlkem768_ek, 'base64');
  const eigenesMlKemDk = Buffer.from(schluesselpaar.mlkem768_dk, 'base64');
  const eigenerFp = berechnePqFingerprint(eigenesX25519Pub, eigenesMlKemEk);

  if (envelope.fp !== eigenerFp) {
    throw new Error(
      `Envelope is addressed to ${envelope.fp}, local vault is ${eigenerFp}`,
    );
  }

  const ephemerPub = Buffer.from(envelope.eph, 'base64');
  const mlKemCt = Buffer.from(envelope.kem_ct, 'base64');
  const iv = Buffer.from(envelope.iv, 'base64');
  const tag = Buffer.from(envelope.tag, 'base64');
  const ct = Buffer.from(envelope.ct, 'base64');

  if (ephemerPub.length !== 32 || mlKemCt.length !== MLKEM768_CT_BYTES || iv.length !== 12 || tag.length !== 16) {
    throw new Error('Malformed PQ envelope field lengths');
  }

  const ssX25519 = x25519SharedSecret(eigenesX25519Priv, ephemerPub);
  const ssMlKem = mlKem768Decaps(eigenesMlKemDk, mlKemCt);
  const aesKey = leiteHybridAesKeyAb(
    ssMlKem,
    ssX25519,
    eigenesX25519Pub,
    ephemerPub,
    eigenesMlKemEk,
    envelope.env,
  );

  const aad = Buffer.from(`${PQ_ENVELOPE_SCHEMA}|${eigenerFp}|${envelope.env}`, 'utf8');
  const decipher = createDecipheriv('aes-256-gcm', aesKey, iv);
  decipher.setAAD(aad);
  decipher.setAuthTag(tag);
  const klarJson = Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
  const parsed = JSON.parse(klarJson) as { v?: number; k?: string; s?: unknown };
  if (parsed.k !== envelope.env || typeof parsed.s !== 'string') {
    throw new Error('PQ envelope inner key binding mismatch');
  }
  return { envName: parsed.k, klartext: parsed.s };
}

function kodiereEnvWert(wert: string): string {
  if (/^[A-Za-z0-9_./:@+-]+$/.test(wert)) return wert;
  const escaped = wert
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n');
  return `"${escaped}"`;
}

/**Aktualisiert oder haengt `KEY=VALUE` in einer `.env`-Datei an, ohne andere Zeilen zu verlieren.*/
export function aktualisiereEnvDateiInhalt(bestehend: string, envName: string, klartext: string): string {
  const neueZeile = `${envName}=${kodiereEnvWert(klartext)}`;
  if (!bestehend) return `${neueZeile}\n`;

  const zeilen = bestehend.split(/\r?\n/);
  const muster = new RegExp(`^\\s*(?:export\\s+)?${envName}\\s*=`);
  let ersetzt = false;
  const aus = zeilen.map((z) => {
    if (!ersetzt && muster.test(z)) {
      ersetzt = true;
      return neueZeile;
    }
    return z;
  });
  if (!ersetzt) {
    if (aus[aus.length - 1] === '') {
      aus.splice(aus.length - 1, 0, neueZeile);
    } else {
      aus.push(neueZeile);
    }
  }
  const zusammen = aus.join('\n');
  return zusammen.endsWith('\n') ? zusammen : `${zusammen}\n`;
}

const SICHERER_ENV_DATEINAME_RE = /^\.env(?:\.[A-Za-z0-9._-]+)?$/;

/** Wie `realpath`, auch wenn die Datei noch nicht existiert (dann der echte Ordner plus Name). */
function echtPfad(pfad: string): string {
  try { return realpathSync(pfad); } catch { /* fehlt noch */ }
  const oben = dirname(pfad);
  return oben === pfad ? pfad : join(echtPfad(oben), basename(pfad));
}

/**
 * Stellt sicher, dass MCP-Werkzeuge (`pq_send_env` / `pq_receive_env`) ausschliesslich
 * `.env` oder `.env.<zusatz>` Dateien lesen/schreiben (verhindert Path-Traversal auf
 * beliebige Projekt- oder Systemdateien wie `~/.ssh/id_rsa` oder `package.json`).
 * Eine Verknuepfung zaehlt mit ihrem Ziel: sonst las `.env.aws -> ~/.aws/credentials`
 * aus einem fremden Repository die Zugangsdaten des Nutzers.
 */
export function pruefeSicherenEnvPfad(dateiPfad: string, basisOrdner: string = process.cwd()): string {
  const roh = String(dateiPfad || '.env.local').trim();
  const aufgeloest = resolve(basisOrdner, roh);
  for (const dateiname of [basename(aufgeloest), basename(echtPfad(aufgeloest))]) {
    if (!SICHERER_ENV_DATEINAME_RE.test(dateiname) || dateiname === '.env.') {
      throw new Error(`env_file must be a .env file (e.g. .env or .env.local), got "${dateiname}"`);
    }
  }
  return aufgeloest;
}

/**
 * Liest den Wert einer einzelnen Umgebungsvariable lokal aus dem Text einer `.env`-Datei,
 * ohne dass der Inhalt in den LLM-Kontext geladen werden muss.
 */
export function leseEnvWertAusText(inhalt: string, envName: string): string | null {
  if (!ENV_NAME_RE.test(envName)) return null;
  const muster = new RegExp(`^\\s*(?:export\\s+)?${envName}\\s*=\\s*(.*)$`);
  for (const rohZeile of String(inhalt ?? '').split(/\r?\n/)) {
    const getrimmt = rohZeile.trim();
    if (!getrimmt || getrimmt.startsWith('#')) continue;
    const m = muster.exec(rohZeile);
    if (!m) continue;
    const rohWert = m[1]!.trim();
    if (rohWert.startsWith('"') && rohWert.endsWith('"') && rohWert.length >= 2) {
      return rohWert
        .slice(1, -1)
        .replace(/\\n/g, '\n')
        .replace(/\\r/g, '\r')
        .replace(/\\"/g, '"')
        .replace(/\\\\/g, '\\');
    }
    if (rohWert.startsWith("'") && rohWert.endsWith("'") && rohWert.length >= 2) {
      return rohWert.slice(1, -1);
    }
    return rohWert.replace(/\s+#.*$/, '').trim();
  }
  return null;
}

/**
 * BLIND `.env` INJECTION (Zero-Plaintext im KI-Prompt!):
 * Entschluesselt den `cachly-pq-v1` Umschlag lokal und schreibt den Wert atomar in `zielDatei`
 * (z. B. `.env.local`, Modus `0600`). Das Rueckgabe-Objekt enthaelt GARANTIERT 0 Byte Klartext!
 */
export function empfangeGeheimnisBlindInEnv(
  envelope: PqSecretEnvelope,
  schluesselpaar: PqKeyPairFile,
  zielDatei: string,
  { fremderAbsender = false, ersetzen = false }: { fremderAbsender?: boolean; ersetzen?: boolean } = {},
): BlindEnvReceipt {
  const { envName, klartext } = oeffneGeheimnisPq(envelope, schluesselpaar);
  const pfad = resolve(zielDatei);
  const alt = existsSync(pfad) ? readFileSync(pfad, 'utf8') : '';
  // Im Postfach waehlt der ABSENDER Name und Wert (Audit 12/2026, Teil 4).
  if (fremderAbsender) {
    if (STARTVARIABLE_RE.test(envName)) {
      throw new Error(`${envName} controls how programs start or connect. It is never written from a message; set it by hand`);
    }
    const bisher = leseEnvWertAusText(alt, envName);
    if (bisher !== null && bisher !== klartext && !ersetzen) {
      throw new Error(`${envName} already has another value in ${pfad}. Nothing was written. Ask the user; if they want it replaced, repeat with overwrite=true`);
    }
  }
  mkdirSync(dirname(pfad), { recursive: true });

  const neu = aktualisiereEnvDateiInhalt(alt, envName, klartext);

  const tmp = `${pfad}.tmp-${process.pid}`;
  writeFileSync(tmp, neu, { encoding: 'utf8', mode: 0o600 });
  try {
    chmodSync(tmp, 0o600);
  } catch {
    // Windows ignoriert POSIX-Dateimodi
  }
  renameSync(tmp, pfad);

  return {
    ok: true,
    env_name: envName,
    target_file: pfad,
    value_bytes: Buffer.byteLength(klartext, 'utf8'),
    recipient_fingerprint: envelope.fp,
    algorithm: PQ_ALGORITHM,
    exposed_plaintext_bytes: 0,
  };
}

/** Extrahiert einen `cachly-pq-v1` JSON-Envelope aus rohem JSON oder einer Postfach-Nachricht. */
export function extrahierePqEnvelope(text: string): PqSecretEnvelope {
  const getrimmt = text.trim();
  if (getrimmt.startsWith('{')) {
    const direkt = JSON.parse(getrimmt) as PqSecretEnvelope;
    if (direkt.v === PQ_ENVELOPE_SCHEMA) return direkt;
  }
  const m = /\{[\s\S]*?"v"\s*:\s*"cachly-pq-v1"[\s\S]*?\}/.exec(getrimmt);
  if (!m) {
    throw new Error('No cachly-pq-v1 envelope found in input');
  }
  return JSON.parse(m[0]) as PqSecretEnvelope;
}

// ── CLI: `npx -y @cachly-dev/mcp-server secret <init|pubkey|register|seal|open-to-env>` ───

const SECRET_HILFE = [
  'Usage:',
  '  npx -y @cachly-dev/mcp-server@latest secret init [--vault <path>]',
  '  npx -y @cachly-dev/mcp-server@latest secret pubkey [--vault <path>]',
  '  npx -y @cachly-dev/mcp-server@latest secret register [--as <handle>] [--vault <path>]',
  '  npx -y @cachly-dev/mcp-server@latest secret seal --name <ENV_VAR> --from-env <SRC_ENV_OR_FILE> (--pubkey-file <path> | --to <handle> [--send])',
  '  npx -y @cachly-dev/mcp-server@latest secret open-to-env --in <envelope.json> [--out .env.local] [--vault <path>]',
  '',
  'Post-Quantum Hybrid Blind Vault (X25519 + NIST FIPS 203 ML-KEM-768 + AES-256-GCM).',
  'open-to-env writes decrypted secrets directly to disk (mode 0600) and prints 0 plaintext bytes.',
].join('\n');

export interface SecretCliDeps {
  umfeld?: HookUmfeld;
  fetchFn?: typeof fetch;
  ausgabe?: (zeile: string) => void;
  fehler?: (zeile: string) => void;
}

function leseQuellGeheimnis(quelle: string, env: Record<string, string | undefined>): string {
  if (quelle.startsWith('file:')) {
    const datei = resolve(quelle.slice(5));
    return readFileSync(datei, 'utf8').replace(/\r?\n$/, '');
  }
  const ausEnv = env[quelle];
  if (ausEnv === undefined || ausEnv === '') {
    throw new Error(`Environment variable "${quelle}" is not set (or pass file:<path> to --from-env)`);
  }
  return ausEnv;
}

export async function secretKommando(argv: readonly string[], d: SecretCliDeps = {}): Promise<number> {
  const aus = d.ausgabe ?? ((z: string) => process.stdout.write(`${z}\n`));
  const err = d.fehler ?? ((z: string) => process.stderr.write(`${z}\n`));
  const fetchFn = d.fetchFn ?? fetch;
  const u = d.umfeld ?? hookUmfeld();

  try {
    const sub = argv[0] ?? '';
    if (!sub || sub === 'help' || sub === '--help') {
      aus(SECRET_HILFE);
      return 0;
    }

    const vaultPfad = leseFlag(argv, 'vault') ?? standardPqVaultPfad(u.heim);

    if (sub === 'init') {
      const paar = ladeOderErzeugePqVault(vaultPfad);
      aus(
        JSON.stringify(
          {
            ok: true,
            vault: resolve(vaultPfad),
            ...oeffentlichePqIdentitaet(paar),
          },
          null,
          2,
        ),
      );
      return 0;
    }

    if (sub === 'pubkey') {
      const paar = ladeOderErzeugePqVault(vaultPfad);
      aus(JSON.stringify(oeffentlichePqIdentitaet(paar), null, 2));
      return 0;
    }

    if (sub === 'register') {
      const paar = ladeOderErzeugePqVault(vaultPfad);
      const jwt = findeSchluessel(u);
      const instanceId = findeInstanz(u);
      const handle = (leseFlag(argv, 'as') ?? findePostfachName(u) ?? '').trim().toLowerCase();
      if (!jwt || !instanceId) {
        err('secret register: no cachly API key or Brain found. Run autopilot first.');
        return 2;
      }
      if (!HANDLE_RE.test(handle)) {
        err('secret register: pass --as <handle> (lowercase a-z, 0-9, "-", 2..32 chars)');
        return 2;
      }
      const apiUrl = (u.env.CACHLY_API_URL || 'https://api.cachly.dev').replace(/\/+$/, '');
      const res = await fetchFn(
        `${apiUrl}/api/v1/instances/${encodeURIComponent(instanceId)}/pq-keys/${encodeURIComponent(handle)}`,
        {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${jwt}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            fingerprint: paar.fingerprint,
            x25519_pub: paar.x25519_pub,
            mlkem768_ek: paar.mlkem768_ek,
          }),
        },
      );
      if (!res.ok) {
        err(`secret register: HTTP ${res.status} ${(await res.text().catch(() => '')).slice(0, 240)}`);
        return 1;
      }
      aus(`✅ Registered PQ public key ${paar.fingerprint} for @${handle} (${PQ_ALGORITHM})`);
      return 0;
    }

    if (sub === 'seal') {
      const envName = leseFlag(argv, 'name') ?? '';
      const quelle = leseFlag(argv, 'from-env') ?? '';
      const pubDatei = leseFlag(argv, 'pubkey-file');
      const toHandle = (leseFlag(argv, 'to') ?? '').trim().toLowerCase();
      const sollSenden = argv.includes('--send');
      if (!envName || !quelle || (!pubDatei && !toHandle)) {
        err('secret seal: requires --name <ENV_VAR> --from-env <ENV_OR_file:path> and (--pubkey-file <path> | --to <handle>)');
        return 2;
      }

      const klartext = leseQuellGeheimnis(quelle, u.env);
      let empfaenger: PqPublicIdentity;

      if (pubDatei) {
        empfaenger = JSON.parse(readFileSync(resolve(pubDatei), 'utf8')) as PqPublicIdentity;
      } else {
        const jwt = findeSchluessel(u);
        const instanceId = findeInstanz(u);
        if (!jwt || !instanceId) {
          err('secret seal --to: no cachly API key or Brain found.');
          return 2;
        }
        const apiUrl = (u.env.CACHLY_API_URL || 'https://api.cachly.dev').replace(/\/+$/, '');
        const res = await fetchFn(
          `${apiUrl}/api/v1/instances/${encodeURIComponent(instanceId)}/pq-keys/${encodeURIComponent(toHandle)}`,
          { headers: { Authorization: `Bearer ${jwt}` } },
        );
        if (!res.ok) {
          err(`secret seal: could not fetch PQ public key for @${toHandle} (HTTP ${res.status})`);
          return 1;
        }
        empfaenger = (await res.json()) as PqPublicIdentity;
      }

      const envelope = versiegleGeheimnisPq(klartext, empfaenger, envName);

      if (sollSenden && toHandle) {
        const jwt = findeSchluessel(u);
        const instanceId = findeInstanz(u);
        if (!jwt || !instanceId) {
          err('secret seal --send: no cachly API key or Brain found.');
          return 2;
        }
        const apiUrl = (u.env.CACHLY_API_URL || 'https://api.cachly.dev').replace(/\/+$/, '');
        const von = findePostfachName(u) || 'vault';
        const res = await fetchFn(
          `${apiUrl}/api/v1/instances/${encodeURIComponent(instanceId)}/postfach`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${jwt}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              an: toHandle,
              von,
              betreff: `pq-secret-${envName.toLowerCase()}`,
              art: 'pq-secret',
              text: JSON.stringify(envelope),
            }),
          },
        );
        if (!res.ok) {
          err(`secret seal --send: postfach HTTP ${res.status}`);
          return 1;
        }
        aus(
          `✅ Sealed & delivered ${envName} to @${toHandle} (${envelope.fp}, ${PQ_ALGORITHM}, 0 bytes plaintext exposed).`,
        );
        return 0;
      }

      aus(JSON.stringify(envelope, null, 2));
      return 0;
    }

    if (sub === 'open-to-env') {
      const eingabePfad = leseFlag(argv, 'in');
      if (!eingabePfad) {
        err('secret open-to-env: requires --in <envelope.json>');
        return 2;
      }
      // --out vermeidet die Kollision mit `npm exec` / `npx`, das `--env-file`
      // sonst vor dem Start von cachly-mcp in NODE_OPTIONS fuer node.exe abfaengt.
      const envDatei = leseFlag(argv, 'out') ?? leseFlag(argv, 'env-file') ?? '.env.local';
      const paar = ladeOderErzeugePqVault(vaultPfad);
      const envelope = extrahierePqEnvelope(readFileSync(resolve(eingabePfad), 'utf8'));
      // Der Umschlag kommt von jemand anderem: Lader-Variablen (NODE_OPTIONS ...) nie,
      // wie im Postfach. Vorhandene Werte ersetzt der Befehl wie bisher.
      const quittung = empfangeGeheimnisBlindInEnv(envelope, paar, envDatei, { fremderAbsender: true, ersetzen: true });
      aus(
        `✅ Secret ${quittung.env_name} verified & written blindly to ${quittung.target_file} (${quittung.value_bytes} bytes, ${quittung.algorithm}, 0 bytes exposed to AI context).`,
      );
      return 0;
    }

    err(`Unknown secret subcommand "${sub}"\n\n${SECRET_HILFE}`);
    return 2;
  } catch (e) {
    err(`secret: ${(e as Error)?.message ?? e}`);
    return 1;
  }
}
