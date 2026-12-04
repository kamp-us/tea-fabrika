/**
 * The algorithms a signing key may use, as plain data: a fact, a setting and a kept public key can name one without holding a value of
 * Effect's.
 *
 * **Details**
 *
 * `Signer.ts` maps each algorithm here to the one of Effect's crypto that does the work, so the package's own words stay stable when
 * Effect's move.
 */
import { Schema } from "effect";

/**
 * RSASSA-PKCS1-v1_5 with SHA-256, the algorithm of a code host's app key.
 *
 * @category models
 */
export interface RsaPkcs1v15 {
  readonly name: "rsaPkcs1v15Sha256";
}

/**
 * Ed25519.
 *
 * @category models
 */
export interface Ed25519 {
  readonly name: "ed25519";
}

/**
 * Any algorithm a signing key may use.
 *
 * @category models
 */
export type Algorithm = RsaPkcs1v15 | Ed25519;

/**
 * RSASSA-PKCS1-v1_5 with SHA-256.
 *
 * @category algorithms
 */
export const rsaPkcs1v15Sha256: RsaPkcs1v15 = { name: "rsaPkcs1v15Sha256" };

/**
 * Ed25519.
 *
 * @category algorithms
 */
export const ed25519: Ed25519 = { name: "ed25519" };

/**
 * Every algorithm, so a declaration can be checked against the list by reference.
 *
 * @category algorithms
 */
export const all: ReadonlyArray<Algorithm> = [rsaPkcs1v15Sha256, ed25519];

/**
 * The name of an algorithm as a fact, a setting or a kept public key writes it.
 *
 * @category models
 */
export const AlgorithmName = Schema.Literals(["rsaPkcs1v15Sha256", "ed25519"]);
