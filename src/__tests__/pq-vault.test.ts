/**
 * Tests fuer NIST FIPS 203 ML-KEM-768 & Post-Quantum Blind Agent Vault (`ml-kem-768.ts` + `pq-vault.ts`).
 *
 * Prueft:
 *   1. Exakte FIPS-203-Bytegroessen (ek=1184, dk=2400, ct=1088, ss=32) & Determinismus.
 *   2. NTT/InvNTT & Polynomring-Multiplikation im Quotient-Ring Z_3329[X]/(X^256 + 1).
 *   3. Mehrfache KeyGen/Encaps/Decaps-Runden -> 100% identisches 32-Byte Shared Secret.
 *   4. GEGENPROBE (Implicit Rejection FIPS 203): Manipulation eines einzigen Bits im Ciphertext
 *      wirft keinen Orakel-Fehler, sondern liefert deterministisch ein verworfenes Zufallsgeheimnis != K.
 *   5. GEGENPROBE (Modulus Check FIPS 203 7.2): Ungueltiger Encapsulation Key (>= 3329) wird abgelehnt.
 *   6. Hybrider `X25519 + ML-KEM-768 + AES-256-GCM` Blind-Vault-Transport + Tamper-Abwehr.
 *   7. Blind `.env` Injection (`empfangeGeheimnisBlindInEnv` & CLI `secret open-to-env`):
 *      Schreibt Geheimnis atomar auf Platte, Rueckgabe-Objekt & CLI-Stdout enthalten 0 Byte Klartext!
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  invNtt,
  MLKEM768_CT_BYTES,
  MLKEM768_DK_BYTES,
  MLKEM768_EK_BYTES,
  MLKEM768_Q,
  MLKEM768_SS_BYTES,
  mlKem768Decaps,
  mlKem768Encaps,
  mlKem768KeyGen,
  mlKem768KeyGenInternal,
  multiplyNTTs,
  ntt,
} from '../ml-kem-768.js';
import {
  empfangeGeheimnisBlindInEnv,
  erzeugePqSchluesselpaar,
  ladeOderErzeugePqVault,
  oeffentlichePqIdentitaet,
  oeffneGeheimnisPq,
  PQ_ALGORITHM,
  secretKommando,
  versiegleGeheimnisPq,
} from '../pq-vault.js';

const tempDirs: string[] = [];
function makeTemp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'cachly-pq-vault-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    try {
      rmSync(tempDirs.pop()!, { recursive: true, force: true });
    } catch {
      // Windows Datei-Lock ignorieren
    }
  }
});

describe('NIST FIPS 203 ML-KEM-768 Kern', () => {
  it('erfuellt NTT-Inversion und Ring-Multiplikation mod (X^256 + 1, 3329) exakt', () => {
    const f = new Int32Array(256);
    const g = new Int32Array(256);
    for (let i = 0; i < 256; i++) {
      f[i] = (i * 37 + 11) % MLKEM768_Q;
      g[i] = (i * 19 + 5) % MLKEM768_Q;
    }

    // 1. InvNTT(NTT(f)) == f
    expect(Array.from(invNtt(ntt(f)))).toEqual(Array.from(f));

    // 2. InvNTT(MultiplyNTTs(NTT(f), NTT(g))) == schulmaessige Faltung mod (X^256 + 1, 3329)
    const erwartet = new Int32Array(256);
    for (let i = 0; i < 256; i++) {
      for (let j = 0; j < 256; j++) {
        const prod = (f[i]! * g[j]!) % MLKEM768_Q;
        if (i + j < 256) {
          erwartet[i + j] = (erwartet[i + j]! + prod) % MLKEM768_Q;
        } else {
          const idx = i + j - 256;
          erwartet[idx] = (erwartet[idx]! - prod + MLKEM768_Q) % MLKEM768_Q;
        }
      }
    }
    const ueberNtt = invNtt(multiplyNTTs(ntt(f), ntt(g)));
    expect(Array.from(ueberNtt)).toEqual(Array.from(erwartet));
  });

  it('liefert exakte FIPS-203-Schluesselgroessen und identische 32-Byte Shared Secrets ueber 10 Runden', () => {
    for (let runde = 0; runde < 10; runde++) {
      const { encapsulationKey, decapsulationKey } = mlKem768KeyGen();
      expect(encapsulationKey.length).toBe(MLKEM768_EK_BYTES); // 1184
      expect(decapsulationKey.length).toBe(MLKEM768_DK_BYTES); // 2400

      const { ciphertext, sharedSecret } = mlKem768Encaps(encapsulationKey);
      expect(ciphertext.length).toBe(MLKEM768_CT_BYTES); // 1088
      expect(sharedSecret.length).toBe(MLKEM768_SS_BYTES); // 32

      const entschluesselt = mlKem768Decaps(decapsulationKey, ciphertext);
      expect(entschluesselt.equals(sharedSecret)).toBe(true);
    }
  });

  it('GEGENPROBE: Implicit Rejection verwirft manipulierten Ciphertext deterministisch ohne Padding-Orakel', () => {
    const d = Buffer.alloc(32, 0x42);
    const z = Buffer.alloc(32, 0x99);
    const { encapsulationKey, decapsulationKey } = mlKem768KeyGenInternal(d, z);
    const { ciphertext, sharedSecret } = mlKem768Encaps(encapsulationKey);

    const manipuliert = Buffer.from(ciphertext);
    manipuliert[137]! ^= 0x01; // 1 Bit gekippt

    const abgelehnt1 = mlKem768Decaps(decapsulationKey, manipuliert);
    const abgelehnt2 = mlKem768Decaps(decapsulationKey, manipuliert);
    expect(abgelehnt1.length).toBe(32);
    expect(abgelehnt1.equals(sharedSecret)).toBe(false);
    expect(abgelehnt1.equals(abgelehnt2)).toBe(true);
  });

  it('GEGENPROBE: lehnt nicht-kanonischen Encapsulation Key (>= 3329) beim FIPS-203-Modulus-Check ab', () => {
    const { encapsulationKey } = mlKem768KeyGen();
    const kaputt = Buffer.from(encapsulationKey);
    // Erste 12 Bit auf 0xFFF = 4095 (>= 3329) setzen:
    kaputt[0] = 0xff;
    kaputt[1] = kaputt[1]! | 0x0f;
    expect(() => mlKem768Encaps(kaputt)).toThrow(/modulus check/);
  });
});

describe('Post-Quantum Hybrid Blind Agent Vault (X25519 + ML-KEM-768 + AES-256-GCM)', () => {
  it('versiegelt und entschlusselt Geheimnisse Ende-zu-Ende und wehrt jede Manipulation ab', () => {
    const marc = erzeugePqSchluesselpaar();
    const fremder = erzeugePqSchluesselpaar();
    expect(marc.fingerprint).toMatch(/^pq_[0-9a-f]{16}$/);

    const geheimnis = 'whsec_live_98f7a6b5c4d3e2f1_super_secret_token';
    const umschlag = versiegleGeheimnisPq(geheimnis, oeffentlichePqIdentitaet(marc), 'STRIPE_WEBHOOK_SECRET');

    expect(umschlag.v).toBe('cachly-pq-v1');
    expect(umschlag.alg).toBe(PQ_ALGORITHM);
    const drahtJson = JSON.stringify(umschlag);
    expect(drahtJson.length).toBeLessThan(4000);
    expect(drahtJson).not.toContain(geheimnis);

    // Draht-Kompatibilitaetsbeweis zu Go `pqUmschlagPruefen` (PR #1595):
    const metaRe = /^[A-Za-z0-9._:-]{1,64}$/;
    let hat1088 = false;
    for (const [, wert] of Object.entries(umschlag)) {
      expect(typeof wert).toBe('string');
      const istStdBase64 = wert.length >= 16 && /^[A-Za-z0-9+/]+=*$/.test(wert) && wert.length % 4 === 0;
      if (istStdBase64) {
        if (Buffer.from(wert, 'base64').length === 1088) hat1088 = true;
      } else {
        expect(wert).toMatch(metaRe);
      }
    }
    expect(hat1088).toBe(true);

    const offen = oeffneGeheimnisPq(umschlag, marc);
    expect(offen).toEqual({
      envName: 'STRIPE_WEBHOOK_SECRET',
      klartext: geheimnis,
    });

    // GEGENPROBE 1: Falscher Empfaenger kann Umschlag nicht oeffnen
    expect(() => oeffneGeheimnisPq(umschlag, fremder)).toThrow(/addressed to/);

    // GEGENPROBE 2: Umbenennen von env bricht die AAD/HKDF-Bindung
    expect(() =>
      oeffneGeheimnisPq({ ...umschlag, env: 'DATABASE_URL' }, marc),
    ).toThrow();

    // GEGENPROBE 3: Manipulation im ML-KEM-Ciphertext aendert HKDF-Key -> AES-GCM lehnt ab
    const ctBytes = Buffer.from(umschlag.kem_ct, 'base64');
    ctBytes[10]! ^= 0x80;
    expect(() =>
      oeffneGeheimnisPq({ ...umschlag, kem_ct: ctBytes.toString('base64') }, marc),
    ).toThrow();
  });

  it('BLIND .env INJECTION: schreibt Geheimnis atomar auf Platte mit 0 Byte Klartext im KI-Output', async () => {
    const dir = makeTemp();
    const vaultPfad = join(dir, 'pq-vault.json');
    const pubPfad = join(dir, 'marc-pub.json');
    const umschlagPfad = join(dir, 'envelope.json');
    const envPfad = join(dir, '.env.local');

    writeFileSync(envPfad, 'EXISTING_FLAG=1\nSTRIPE_WEBHOOK_SECRET=old_value\n', 'utf8');
    const geheimWert = 'sk_live_ULTRA_SECRET_NEVER_IN_LLM_CONTEXT_994411';

    // 1. Empfaenger initialisiert lokalen Vault & exportiert Public Key
    const marcVault = ladeOderErzeugePqVault(vaultPfad);
    writeFileSync(pubPfad, JSON.stringify(oeffentlichePqIdentitaet(marcVault)), 'utf8');

    // 2. Absender versiegelt ueber CLI `secret seal`
    const sealOut: string[] = [];
    const sealErr: string[] = [];
    const codeSeal = await secretKommando(
      ['seal', '--name', 'STRIPE_WEBHOOK_SECRET', '--from-env', 'SRC_STRIPE', '--pubkey-file', pubPfad],
      {
        umfeld: { cwd: dir, heim: dir, env: { SRC_STRIPE: geheimWert } },
        ausgabe: (z) => sealOut.push(z),
        fehler: (z) => sealErr.push(z),
      },
    );
    expect(codeSeal, sealErr.join('\n')).toBe(0);
    expect(sealOut.join('\n')).not.toContain(geheimWert);
    writeFileSync(umschlagPfad, sealOut.join('\n'), 'utf8');

    // 3. Empfaenger-KI fuehrt `secret open-to-env` aus -> 0 Byte Klartext im Terminal-Output!
    const openOut: string[] = [];
    const openErr: string[] = [];
    const codeOpen = await secretKommando(
      ['open-to-env', '--in', umschlagPfad, '--env-file', envPfad, '--vault', vaultPfad],
      {
        umfeld: { cwd: dir, heim: dir, env: {} },
        ausgabe: (z) => openOut.push(z),
        fehler: (z) => openErr.push(z),
      },
    );
    expect(codeOpen, openErr.join('\n')).toBe(0);
    expect(openOut.join('\n')).toContain('0 bytes exposed to AI context');
    expect(openOut.join('\n')).not.toContain(geheimWert);

    // Auch die direkte Funktions-Rueckgabe enthaelt kein einziges Zeichen des Geheimnisses:
    const quittung = empfangeGeheimnisBlindInEnv(
      JSON.parse(sealOut.join('\n')),
      marcVault,
      envPfad,
    );
    expect(quittung.exposed_plaintext_bytes).toBe(0);
    expect(JSON.stringify(quittung)).not.toContain(geheimWert);

    // Auf der Festplatte steht der neue Wert sauber neben den bestehenden Eintraegen:
    const aufPlatte = readFileSync(envPfad, 'utf8');
    expect(aufPlatte).toContain('EXISTING_FLAG=1');
    expect(aufPlatte).toContain(`STRIPE_WEBHOOK_SECRET=${geheimWert}`);
    expect(aufPlatte).not.toContain('old_value');
  });
});
