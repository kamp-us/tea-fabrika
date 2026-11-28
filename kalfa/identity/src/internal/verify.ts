/**
 * The one place a signature is checked: noble's strict RFC 8032 verify, which is synchronous.
 *
 * **Details**
 *
 * WebCrypto and Effect's `Signature` are async, and the apply is a plain call, so the check is pure JavaScript. Strict mode refuses a small-order public key
 * and answers the same as WebCrypto on every signature a real signer makes. A throw means a value got past the schemas' lengths, and reads as `false`.
 */
import { ed25519 } from "@noble/curves/ed25519.js";
import { type KeyId, publicKey } from "../Ids.ts";

export const verifies = (signature: Uint8Array, bytes: Uint8Array, key: KeyId): boolean => {
  try {
    return ed25519.verify(signature, bytes, publicKey(key), { zip215: false });
  } catch {
    return false;
  }
};
