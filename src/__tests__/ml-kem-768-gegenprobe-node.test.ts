/**
 * Gegenprobe gegen eine fremde Implementierung: Node ab 24.7 bringt ML-KEM-768
 * (FIPS 203) in node:crypto mit. Die eigenen Selbsttests in pq-vault.test.ts
 * beweisen nur, dass ml-kem-768.ts mit sich selbst uebereinstimmt. Dieser Test
 * beweist, dass es mit dem Standard uebereinstimmt: Kapselt die eine Seite und
 * oeffnet die andere, muessen beide dasselbe 32-Byte-Geheimnis sehen. Bei einer
 * Abweichung liefert Decaps per Implicit Rejection ein anderes Geheimnis, der
 * Vergleich faellt also sicher auf.
 *
 * Laeuft im CI (Node 24). Auf aelteren Node-Staenden ohne crypto.encapsulate
 * wird er uebersprungen.
 */
import * as nodeCrypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { MLKEM768_EK_BYTES, mlKem768Decaps, mlKem768Encaps, mlKem768KeyGen } from '../ml-kem-768.js';

type KapselFn = (key: nodeCrypto.KeyObject) => { sharedKey: Buffer; ciphertext: Buffer };
type OeffneFn = (key: nodeCrypto.KeyObject, ciphertext: Buffer) => Buffer;

const kapsle = (nodeCrypto as unknown as { encapsulate?: KapselFn }).encapsulate;
const oeffne = (nodeCrypto as unknown as { decapsulate?: OeffneFn }).decapsulate;
const nodeHatMlKem = typeof kapsle === 'function' && typeof oeffne === 'function';

// SPKI-Kopf fuer ML-KEM-768 (OID 2.16.840.1.101.3.4.4.2), danach folgt der rohe 1184-Byte-Schluessel.
const SPKI_KOPF = Buffer.from('308204b2300b0609608648016503040402038204a100', 'hex');

function rohAusSpki(schluessel: nodeCrypto.KeyObject): Buffer {
  const der = schluessel.export({ format: 'der', type: 'spki' }) as Buffer;
  expect(der.subarray(0, SPKI_KOPF.length).equals(SPKI_KOPF)).toBe(true);
  return der.subarray(SPKI_KOPF.length);
}

function spkiAusRoh(ek: Uint8Array): nodeCrypto.KeyObject {
  return nodeCrypto.createPublicKey({
    key: Buffer.concat([SPKI_KOPF, Buffer.from(ek)]),
    format: 'der',
    type: 'spki',
  });
}

describe.skipIf(!nodeHatMlKem)('ML-KEM-768 Gegenprobe gegen node:crypto', () => {
  it('Node kapselt fuer unseren Schluessel, wir oeffnen: gleiches Geheimnis (5 Runden)', () => {
    for (let i = 0; i < 5; i++) {
      const paar = mlKem768KeyGen();
      const { sharedKey, ciphertext } = kapsle!(spkiAusRoh(paar.encapsulationKey));
      expect(ciphertext.length).toBe(1088);
      expect(mlKem768Decaps(paar.decapsulationKey, ciphertext).equals(sharedKey)).toBe(true);
    }
  });

  it('wir kapseln fuer einen Node-Schluessel, Node oeffnet: gleiches Geheimnis (5 Runden)', () => {
    for (let i = 0; i < 5; i++) {
      const { publicKey, privateKey } = nodeCrypto.generateKeyPairSync('ml-kem-768' as never) as unknown as {
        publicKey: nodeCrypto.KeyObject;
        privateKey: nodeCrypto.KeyObject;
      };
      const ek = rohAusSpki(publicKey);
      expect(ek.length).toBe(MLKEM768_EK_BYTES);
      const { ciphertext, sharedSecret } = mlKem768Encaps(ek);
      expect(oeffne!(privateKey, ciphertext).equals(sharedSecret)).toBe(true);
    }
  });
});
