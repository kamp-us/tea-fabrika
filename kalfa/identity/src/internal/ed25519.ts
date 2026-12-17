/**
 * The one file that calls the curve: noble's strict RFC 8032 checks, which are synchronous.
 *
 * **Details**
 *
 * WebCrypto and Effect's crypto services are async, and `Project.created` and `apply` are plain calls, so the checks are pure JavaScript. Strict mode
 * (`zip215: false`) decodes a point only if its y is below 2^255 - 19, refuses a small-order public key, and answers the same as WebCrypto on every signature a
 * real signer makes. A throw from `verify` means a value got past the schemas' lengths, and reads as `false`.
 */
import { ed25519 } from "@noble/curves/ed25519.js";

/** Whether 32 bytes are an Ed25519 public key: a strict point of the curve that is not of small order. */
export const isKey = (bytes: Uint8Array): boolean => {
  try {
    return !ed25519.Point.fromBytes(bytes, false).isSmallOrder();
  } catch {
    return false;
  }
};

/** Whether a signature checks against a public key over these bytes, by the strict rule. */
export const verifies = (
  signature: Uint8Array,
  bytes: Uint8Array,
  publicKey: Uint8Array,
): boolean => {
  try {
    return ed25519.verify(signature, bytes, publicKey, { zip215: false });
  } catch {
    return false;
  }
};

/** The public key of a 32-byte seed (RFC 8032, 5.1.5). */
export const publicKeyFrom = (seed: Uint8Array): Uint8Array => ed25519.getPublicKey(seed);

/** The signature of a 32-byte seed over these bytes. */
export const sign = (seed: Uint8Array, bytes: Uint8Array): Uint8Array => ed25519.sign(bytes, seed);
