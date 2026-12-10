/**
 * NIST FIPS 203 — ML-KEM-768 (Module-Lattice-Based Key-Encapsulation Mechanism).
 *
 * Null externe Abhaengigkeiten: nutzt ausschliesslich `node:crypto` (OpenSSL SHA3-256,
 * SHA3-512, SHAKE128, SHAKE256, randomBytes, timingSafeEqual).
 *
 * Parameter fuer ML-KEM-768 (FIPS 203 Tabelle 2, Sicherheitskategorie 3 ~ AES-192):
 *   n = 256, q = 3329, k = 3, eta1 = 2, eta2 = 2, du = 10, dv = 4
 *   Encapsulation Key (ek): 1.184 Byte
 *   Decapsulation Key (dk): 2.400 Byte
 *   Ciphertext        (ct): 1.088 Byte
 *   Shared Secret     (ss):    32 Byte
 */

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const MLKEM768_Q = 3329;
export const MLKEM768_N = 256;
export const MLKEM768_K = 3;
export const MLKEM768_ETA1 = 2;
export const MLKEM768_ETA2 = 2;
export const MLKEM768_DU = 10;
export const MLKEM768_DV = 4;

export const MLKEM768_EK_BYTES = 384 * MLKEM768_K + 32; // 1184
export const MLKEM768_DK_BYTES = 768 * MLKEM768_K + 96; // 2400
export const MLKEM768_CT_BYTES = 32 * (MLKEM768_DU * MLKEM768_K + MLKEM768_DV); // 1088
export const MLKEM768_SS_BYTES = 32;

type Poly = Int32Array; // Laenge 256, Koeffizienten in [0, 3328]

function modQ(x: number): number {
  const r = x % MLKEM768_Q;
  return r < 0 ? r + MLKEM768_Q : r;
}

function modPow(base: number, exp: number): number {
  let result = 1;
  let b = modQ(base);
  let e = exp;
  while (e > 0) {
    if ((e & 1) === 1) result = (result * b) % MLKEM768_Q;
    b = (b * b) % MLKEM768_Q;
    e >>>= 1;
  }
  return result;
}

function bitRev7(x: number): number {
  let r = 0;
  for (let i = 0; i < 7; i++) {
    r = (r << 1) | ((x >>> i) & 1);
  }
  return r;
}

/** Vorberechnete Einheitswurzeln fuer NTT/InvNTT und BaseCaseMultiply (zeta = 17 mod 3329). */
const ZETAS = new Int32Array(128);
const GAMMAS = new Int32Array(128);
for (let i = 0; i < 128; i++) {
  ZETAS[i] = modPow(17, bitRev7(i));
  GAMMAS[i] = modPow(17, 2 * bitRev7(i) + 1);
}
const INV_128_MOD_Q = 3303; // 128 * 3303 = 422784 = 127 * 3329 + 1

// ── Kryptographische Grundfunktionen (FIPS 203 Abschnitt 4.1) ───────────────

function hashH(daten: Uint8Array): Buffer {
  return createHash('sha3-256').update(daten).digest();
}

function hashG(daten: Uint8Array): { erstes: Buffer; zweites: Buffer } {
  const voll = createHash('sha3-512').update(daten).digest();
  return {
    erstes: Buffer.from(voll.subarray(0, 32)),
    zweites: Buffer.from(voll.subarray(32, 64)),
  };
}

function hashJ(daten: Uint8Array): Buffer {
  return createHash('shake256', { outputLength: 32 }).update(daten).digest();
}

function prf(eta: number, s32: Uint8Array, zaehlerByte: number): Buffer {
  const eingabe = Buffer.allocUnsafe(33);
  eingabe.set(s32, 0);
  eingabe[32] = zaehlerByte & 0xff;
  return createHash('shake256', { outputLength: 64 * eta }).update(eingabe).digest();
}

// ── Kompression & Byte-Codierung (FIPS 203 Abschnitt 4.2.1) ─────────────────

export function compressCoeff(x: number, d: number): number {
  const maske = (1 << d) - 1;
  return Math.floor(((modQ(x) << d) + 1664) / MLKEM768_Q) & maske;
}

export function decompressCoeff(y: number, d: number): number {
  return (y * MLKEM768_Q + (1 << (d - 1))) >>> d;
}

export function byteEncode(f: Poly, d: number): Buffer {
  const aus = Buffer.alloc(32 * d);
  let bitPos = 0;
  for (let i = 0; i < MLKEM768_N; i++) {
    let a = d === 12 ? modQ(f[i]!) : f[i]! & ((1 << d) - 1);
    for (let j = 0; j < d; j++) {
      const bit = a & 1;
      if (bit === 1) {
        const byteIdx = bitPos >>> 3;
        const bitImByte = bitPos & 7;
        aus[byteIdx]! |= 1 << bitImByte;
      }
      a >>>= 1;
      bitPos++;
    }
  }
  return aus;
}

export function byteDecode(bytes: Uint8Array, d: number): Poly {
  const f = new Int32Array(MLKEM768_N);
  let bitPos = 0;
  const modul = d === 12 ? MLKEM768_Q : 1 << d;
  for (let i = 0; i < MLKEM768_N; i++) {
    let wert = 0;
    for (let j = 0; j < d; j++) {
      const byteIdx = bitPos >>> 3;
      const bitImByte = bitPos & 7;
      const bit = ((bytes[byteIdx] ?? 0) >>> bitImByte) & 1;
      wert |= bit << j;
      bitPos++;
    }
    f[i] = wert % modul;
  }
  return f;
}

// ── Sampling (FIPS 203 Algorithmen 7 & 8) ───────────────────────────────────

function sampleNTT(rho32: Uint8Array, spalteI: number, zeileJ: number): Poly {
  const eingabe = Buffer.allocUnsafe(34);
  eingabe.set(rho32, 0);
  eingabe[32] = spalteI & 0xff;
  eingabe[33] = zeileJ & 0xff;

  const aHat = new Int32Array(MLKEM768_N);
  let laenge = 960;
  for (;;) {
    const strom = createHash('shake128', { outputLength: laenge }).update(eingabe).digest();
    let j = 0;
    for (let pos = 0; pos + 2 < strom.length && j < MLKEM768_N; pos += 3) {
      const b0 = strom[pos]!;
      const b1 = strom[pos + 1]!;
      const b2 = strom[pos + 2]!;
      const d1 = b0 + 256 * (b1 & 0x0f);
      const d2 = (b1 >>> 4) + 16 * b2;
      if (d1 < MLKEM768_Q) aHat[j++] = d1;
      if (d2 < MLKEM768_Q && j < MLKEM768_N) aHat[j++] = d2;
    }
    if (j === MLKEM768_N) return aHat;
    laenge *= 2;
  }
}

function samplePolyCBD(bytes: Uint8Array, eta: number): Poly {
  const f = new Int32Array(MLKEM768_N);
  let bitCursor = 0;
  const leseBit = (): number => {
    const b = ((bytes[bitCursor >>> 3] ?? 0) >>> (bitCursor & 7)) & 1;
    bitCursor++;
    return b;
  };
  for (let i = 0; i < MLKEM768_N; i++) {
    let x = 0;
    let y = 0;
    for (let j = 0; j < eta; j++) x += leseBit();
    for (let j = 0; j < eta; j++) y += leseBit();
    f[i] = modQ(x - y);
  }
  return f;
}

// ── NTT-Arithmetik (FIPS 203 Algorithmen 9, 10, 11, 12) ─────────────────────

export function ntt(eingabe: Poly): Poly {
  const f = new Int32Array(eingabe);
  let k = 1;
  for (let len = 128; len >= 2; len >>>= 1) {
    for (let start = 0; start < 256; start += 2 * len) {
      const zeta = ZETAS[k++]!;
      for (let j = start; j < start + len; j++) {
        const t = (zeta * f[j + len]!) % MLKEM768_Q;
        const diff = f[j]! - t;
        f[j + len] = diff < 0 ? diff + MLKEM768_Q : diff;
        const sum = f[j]! + t;
        f[j] = sum >= MLKEM768_Q ? sum - MLKEM768_Q : sum;
      }
    }
  }
  return f;
}

export function invNtt(eingabe: Poly): Poly {
  const f = new Int32Array(eingabe);
  let k = 127;
  for (let len = 2; len <= 128; len <<= 1) {
    for (let start = 0; start < 256; start += 2 * len) {
      const zeta = ZETAS[k--]!;
      for (let j = start; j < start + len; j++) {
        const t = f[j]!;
        const sum = t + f[j + len]!;
        f[j] = sum >= MLKEM768_Q ? sum - MLKEM768_Q : sum;
        const diff = f[j + len]! - t;
        const posDiff = diff < 0 ? diff + MLKEM768_Q : diff;
        f[j + len] = (zeta * posDiff) % MLKEM768_Q;
      }
    }
  }
  for (let i = 0; i < 256; i++) {
    f[i] = (f[i]! * INV_128_MOD_Q) % MLKEM768_Q;
  }
  return f;
}

export function multiplyNTTs(fHat: Poly, gHat: Poly): Poly {
  const hHat = new Int32Array(MLKEM768_N);
  for (let i = 0; i < 128; i++) {
    const a0 = fHat[2 * i]!;
    const a1 = fHat[2 * i + 1]!;
    const b0 = gHat[2 * i]!;
    const b1 = gHat[2 * i + 1]!;
    const gamma = GAMMAS[i]!;
    const a1b1 = (a1 * b1) % MLKEM768_Q;
    hHat[2 * i] = (a0 * b0 + a1b1 * gamma) % MLKEM768_Q;
    hHat[2 * i + 1] = (a0 * b1 + a1 * b0) % MLKEM768_Q;
  }
  return hHat;
}

function polyAdd(a: Poly, b: Poly): Poly {
  const c = new Int32Array(MLKEM768_N);
  for (let i = 0; i < MLKEM768_N; i++) {
    const s = a[i]! + b[i]!;
    c[i] = s >= MLKEM768_Q ? s - MLKEM768_Q : s;
  }
  return c;
}

function polySub(a: Poly, b: Poly): Poly {
  const c = new Int32Array(MLKEM768_N);
  for (let i = 0; i < MLKEM768_N; i++) {
    const d = a[i]! - b[i]!;
    c[i] = d < 0 ? d + MLKEM768_Q : d;
  }
  return c;
}

// ── K-PKE (FIPS 203 Algorithmen 13, 14, 15) ─────────────────────────────────

function kPkeKeyGen(d32: Uint8Array): { ekPke: Buffer; dkPke: Buffer } {
  const mitDom = Buffer.allocUnsafe(33);
  mitDom.set(d32, 0);
  mitDom[32] = MLKEM768_K;
  const { erstes: rho, zweites: sigma } = hashG(mitDom);

  const aHat: Poly[][] = Array.from({ length: MLKEM768_K }, () => []);
  for (let i = 0; i < MLKEM768_K; i++) {
    for (let j = 0; j < MLKEM768_K; j++) {
      // FIPS 203 Algorithm 13 Zeile 6: A_hat[i, j] = SampleNTT(XOF(rho, j, i))
      aHat[i]![j] = sampleNTT(rho, j, i);
    }
  }

  let n = 0;
  const sHat: Poly[] = [];
  for (let i = 0; i < MLKEM768_K; i++) {
    sHat.push(ntt(samplePolyCBD(prf(MLKEM768_ETA1, sigma, n++), MLKEM768_ETA1)));
  }
  const eHat: Poly[] = [];
  for (let i = 0; i < MLKEM768_K; i++) {
    eHat.push(ntt(samplePolyCBD(prf(MLKEM768_ETA1, sigma, n++), MLKEM768_ETA1)));
  }

  const tHat: Poly[] = [];
  for (let i = 0; i < MLKEM768_K; i++) {
    let acc: Poly = new Int32Array(MLKEM768_N);
    for (let j = 0; j < MLKEM768_K; j++) {
      acc = polyAdd(acc, multiplyNTTs(aHat[i]![j]!, sHat[j]!));
    }
    tHat.push(polyAdd(acc, eHat[i]!));
  }

  const ekTeile = tHat.map((p) => byteEncode(p, 12));
  ekTeile.push(rho);
  const dkTeile = sHat.map((p) => byteEncode(p, 12));
  return {
    ekPke: Buffer.concat(ekTeile),
    dkPke: Buffer.concat(dkTeile),
  };
}

function kPkeEncrypt(ekPke: Uint8Array, m32: Uint8Array, r32: Uint8Array): Buffer {
  const tHat: Poly[] = [];
  for (let i = 0; i < MLKEM768_K; i++) {
    tHat.push(byteDecode(ekPke.subarray(384 * i, 384 * (i + 1)), 12));
  }
  const rho = ekPke.subarray(384 * MLKEM768_K, 384 * MLKEM768_K + 32);

  // Transponierte Matrix A_hat^T: Eintrag [i, j] nutzt SampleNTT(rho, i, j)
  const aHatT: Poly[][] = Array.from({ length: MLKEM768_K }, () => []);
  for (let i = 0; i < MLKEM768_K; i++) {
    for (let j = 0; j < MLKEM768_K; j++) {
      aHatT[i]![j] = sampleNTT(rho, i, j);
    }
  }

  let n = 0;
  const yHat: Poly[] = [];
  for (let i = 0; i < MLKEM768_K; i++) {
    yHat.push(ntt(samplePolyCBD(prf(MLKEM768_ETA1, r32, n++), MLKEM768_ETA1)));
  }
  const e1: Poly[] = [];
  for (let i = 0; i < MLKEM768_K; i++) {
    e1.push(samplePolyCBD(prf(MLKEM768_ETA2, r32, n++), MLKEM768_ETA2));
  }
  const e2 = samplePolyCBD(prf(MLKEM768_ETA2, r32, n++), MLKEM768_ETA2);

  const u: Poly[] = [];
  for (let i = 0; i < MLKEM768_K; i++) {
    let acc: Poly = new Int32Array(MLKEM768_N);
    for (let j = 0; j < MLKEM768_K; j++) {
      acc = polyAdd(acc, multiplyNTTs(aHatT[i]![j]!, yHat[j]!));
    }
    u.push(polyAdd(invNtt(acc), e1[i]!));
  }

  const muBits = byteDecode(m32, 1);
  const mu = new Int32Array(MLKEM768_N);
  for (let i = 0; i < MLKEM768_N; i++) {
    mu[i] = decompressCoeff(muBits[i]!, 1);
  }

  let innerHat: Poly = new Int32Array(MLKEM768_N);
  for (let j = 0; j < MLKEM768_K; j++) {
    innerHat = polyAdd(innerHat, multiplyNTTs(tHat[j]!, yHat[j]!));
  }
  const v = polyAdd(polyAdd(invNtt(innerHat), e2), mu);

  const c1Teile = u.map((poly) => {
    const comp = new Int32Array(MLKEM768_N);
    for (let idx = 0; idx < MLKEM768_N; idx++) comp[idx] = compressCoeff(poly[idx]!, MLKEM768_DU);
    return byteEncode(comp, MLKEM768_DU);
  });
  const vComp = new Int32Array(MLKEM768_N);
  for (let idx = 0; idx < MLKEM768_N; idx++) vComp[idx] = compressCoeff(v[idx]!, MLKEM768_DV);
  const c2 = byteEncode(vComp, MLKEM768_DV);

  return Buffer.concat([...c1Teile, c2]);
}

function kPkeDecrypt(dkPke: Uint8Array, ct: Uint8Array): Buffer {
  const c1Bytes = 32 * MLKEM768_DU * MLKEM768_K; // 960
  const c1 = ct.subarray(0, c1Bytes);
  const c2 = ct.subarray(c1Bytes, c1Bytes + 32 * MLKEM768_DV);

  const u: Poly[] = [];
  const blockLen = 32 * MLKEM768_DU; // 320
  for (let i = 0; i < MLKEM768_K; i++) {
    const dec = byteDecode(c1.subarray(i * blockLen, (i + 1) * blockLen), MLKEM768_DU);
    const decomp = new Int32Array(MLKEM768_N);
    for (let idx = 0; idx < MLKEM768_N; idx++) decomp[idx] = decompressCoeff(dec[idx]!, MLKEM768_DU);
    u.push(decomp);
  }

  const vDec = byteDecode(c2, MLKEM768_DV);
  const v = new Int32Array(MLKEM768_N);
  for (let idx = 0; idx < MLKEM768_N; idx++) v[idx] = decompressCoeff(vDec[idx]!, MLKEM768_DV);

  const sHat: Poly[] = [];
  for (let i = 0; i < MLKEM768_K; i++) {
    sHat.push(byteDecode(dkPke.subarray(384 * i, 384 * (i + 1)), 12));
  }

  let sMalUHat: Poly = new Int32Array(MLKEM768_N);
  for (let j = 0; j < MLKEM768_K; j++) {
    sMalUHat = polyAdd(sMalUHat, multiplyNTTs(sHat[j]!, ntt(u[j]!)));
  }
  const w = polySub(v, invNtt(sMalUHat));

  const mPoly = new Int32Array(MLKEM768_N);
  for (let idx = 0; idx < MLKEM768_N; idx++) mPoly[idx] = compressCoeff(w[idx]!, 1);
  return byteEncode(mPoly, 1);
}

// ── Eingabepruefung (FIPS 203 Abschnitt 7.2 & 7.3) ──────────────────────────

export function pruefeEncapsulationKey(ek: Uint8Array): void {
  if (ek.length !== MLKEM768_EK_BYTES) {
    throw new Error(`ML-KEM-768 encapsulation key must be ${MLKEM768_EK_BYTES} bytes (got ${ek.length})`);
  }
  for (let i = 0; i < MLKEM768_K; i++) {
    const scheibe = ek.subarray(384 * i, 384 * (i + 1));
    const reEncoded = byteEncode(byteDecode(scheibe, 12), 12);
    if (!timingSafeEqual(scheibe, reEncoded)) {
      throw new Error('ML-KEM-768 encapsulation key failed FIPS 203 modulus check');
    }
  }
}

export function pruefeDecapsulationKey(dk: Uint8Array): void {
  if (dk.length !== MLKEM768_DK_BYTES) {
    throw new Error(`ML-KEM-768 decapsulation key must be ${MLKEM768_DK_BYTES} bytes (got ${dk.length})`);
  }
  const ek = dk.subarray(384 * MLKEM768_K, 768 * MLKEM768_K + 32);
  pruefeEncapsulationKey(ek);
  const erwartetesH = hashH(ek);
  const gespeichertesH = dk.subarray(768 * MLKEM768_K + 32, 768 * MLKEM768_K + 64);
  if (!timingSafeEqual(erwartetesH, gespeichertesH)) {
    throw new Error('ML-KEM-768 decapsulation key failed FIPS 203 H(ek) check');
  }
}

// ── Oeffentliche ML-KEM-768 API (FIPS 203 Algorithmen 16..21) ───────────────

export interface MlKem768KeyPair {
  encapsulationKey: Buffer; // 1184 Byte (oeffentlich)
  decapsulationKey: Buffer; // 2400 Byte (geheim)
}

export function mlKem768KeyGenInternal(d32: Uint8Array, z32: Uint8Array): MlKem768KeyPair {
  if (d32.length !== 32 || z32.length !== 32) {
    throw new Error('ML-KEM-768 seeds d and z must each be 32 bytes');
  }
  const { ekPke, dkPke } = kPkeKeyGen(d32);
  const hEk = hashH(ekPke);
  return {
    encapsulationKey: ekPke,
    decapsulationKey: Buffer.concat([dkPke, ekPke, hEk, Buffer.from(z32)]),
  };
}

export function mlKem768KeyGen(): MlKem768KeyPair {
  return mlKem768KeyGenInternal(randomBytes(32), randomBytes(32));
}

export function mlKem768EncapsInternal(
  ek: Uint8Array,
  m32: Uint8Array,
): { ciphertext: Buffer; sharedSecret: Buffer } {
  pruefeEncapsulationKey(ek);
  if (m32.length !== 32) {
    throw new Error('ML-KEM-768 message randomness m must be 32 bytes');
  }
  const hEk = hashH(ek);
  const { erstes: sharedSecret, zweites: r } = hashG(Buffer.concat([Buffer.from(m32), hEk]));
  const ciphertext = kPkeEncrypt(ek, m32, r);
  return { ciphertext, sharedSecret };
}

export function mlKem768Encaps(ek: Uint8Array): { ciphertext: Buffer; sharedSecret: Buffer } {
  return mlKem768EncapsInternal(ek, randomBytes(32));
}

export function mlKem768Decaps(dk: Uint8Array, ciphertext: Uint8Array): Buffer {
  pruefeDecapsulationKey(dk);
  if (ciphertext.length !== MLKEM768_CT_BYTES) {
    throw new Error(`ML-KEM-768 ciphertext must be ${MLKEM768_CT_BYTES} bytes (got ${ciphertext.length})`);
  }
  const dkPke = dk.subarray(0, 384 * MLKEM768_K);
  const ekPke = dk.subarray(384 * MLKEM768_K, 768 * MLKEM768_K + 32);
  const h = dk.subarray(768 * MLKEM768_K + 32, 768 * MLKEM768_K + 64);
  const z = dk.subarray(768 * MLKEM768_K + 64, 768 * MLKEM768_K + 96);

  const mPrime = kPkeDecrypt(dkPke, ciphertext);
  const { erstes: kPrime, zweites: rPrime } = hashG(Buffer.concat([mPrime, Buffer.from(h)]));
  const kBar = hashJ(Buffer.concat([Buffer.from(z), Buffer.from(ciphertext)]));
  const cPrime = kPkeEncrypt(ekPke, mPrime, rPrime);

  // Implizite Zurueckweisung in konstanter Zeit (FIPS 203 Algorithmus 18 Zeile 9-11):
  const stimmtUeberein = timingSafeEqual(ciphertext, cPrime);
  const aus = Buffer.allocUnsafe(32);
  const maske = stimmtUeberein ? 0xff : 0x00;
  for (let i = 0; i < 32; i++) {
    aus[i] = (kPrime[i]! & maske) | (kBar[i]! & ~maske);
  }
  return aus;
}
