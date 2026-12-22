/**
 * What the curve already proved: a key point or a signature that checked once need not be checked again.
 *
 * **Details**
 *
 * A host replays the whole membership log on each authority read, so without this every read pays the curve again for every old change. Only the curve's
 * answer is kept. The caller still reads, decodes and applies each change, so what a project holds is never remembered here.
 *
 * The curve's answer depends on nothing but the bytes it was given, so an answer is kept under all of them: the signature, the message and the public key.
 * One changed byte is another fact, and is checked. A refusal is never kept. What is kept lives in memory only, and its size is capped.
 */
import { isKey, verifies } from "./ed25519.ts";

/** The most facts one memory keeps. A log with more changes than this pays for the curve again. */
const MOST = 4096;

/** The lengths of an Ed25519 public key and signature, in bytes. */
const KEY = 32;

const SIGNATURE = 64;

/** The longest message a signature is remembered for, in bytes. A membership change is a few hundred, and a longer one is checked each time. */
const LONGEST = 2048;

/** Runs a check until it passes once for a fact. When it holds `most` facts, a new one takes the place of the oldest. */
export const memory = (most: number) => {
  const facts = new Set<string>();

  return (fact: string, check: () => boolean): boolean => {
    if (facts.has(fact)) {
      return true;
    }

    if (!check()) {
      return false;
    }

    const [oldest] = facts;

    if (facts.size >= most && oldest !== undefined) {
      facts.delete(oldest);
    }

    facts.add(fact);

    return true;
  };
};

/** Bytes of exactly this length. Anything else goes to the plain check and is never made a text, whatever its size. */
const sized = (bytes: Uint8Array, length: number): boolean =>
  bytes instanceof Uint8Array && bytes.length === length;

/** One character for each byte, so two texts are equal only when their bytes are. */
const textOf = (bytes: Uint8Array): string => String.fromCharCode(...bytes);

const points = memory(MOST);

const signatures = memory(MOST);

/** `isKey`, checked once for each key that is a point. */
export const isKnownKey = (bytes: Uint8Array): boolean =>
  sized(bytes, KEY) ? points(textOf(bytes), () => isKey(bytes)) : isKey(bytes);

/**
 * `verifies`, checked once for each signature that is good. Only a signature and a key of their own lengths are remembered, so no byte can move between the
 * three parts and pass as the same fact.
 */
export const verifiesOnce = (
  signature: Uint8Array,
  bytes: Uint8Array,
  publicKey: Uint8Array,
): boolean => {
  const check = () => verifies(signature, bytes, publicKey);

  return sized(signature, SIGNATURE) &&
    sized(publicKey, KEY) &&
    bytes instanceof Uint8Array &&
    bytes.length <= LONGEST
    ? signatures(textOf(signature) + textOf(publicKey) + textOf(bytes), check)
    : check();
};
