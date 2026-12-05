/**
 * The one file that holds the word list, HKDF and random bytes: 12 words to 16 bytes and back, 16 bytes to a seed under a label (decision 0024), and the
 * random bytes of a sheet and of a sign-in's challenge.
 *
 * **Details**
 *
 * The words are BIP39's: its English list and its 4-bit checksum, and not its PBKDF2 seed. The seed is HKDF-SHA256 over the 16 bytes, an empty salt, the
 * label as info, 32 bytes. The bytes and the seed live only in locals here and in the closure a caller keeps.
 */
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { randomBytes } from "@noble/hashes/utils.js";
import { entropyToMnemonic, mnemonicToEntropy } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { Result } from "effect";

/** Why typed words are no sheet: not 12 words, a word off the list, or a checksum that fails. */
export type Refusal = "count" | "unknown" | "checksum";

const LISTED = new Set(wordlist);

const encoder = new TextEncoder();

/** Lower case, one space between words, no space at the ends. */
export const normal = (typed: string): string => typed.trim().toLowerCase().split(/\s+/u).join(" ");

/** The 16 bytes typed words hold: 12 words, each on the list, then the checksum, in that order. */
export const entropy = (typed: string): Result.Result<Uint8Array, Refusal> => {
  const text = normal(typed);
  const list = text.split(" ");

  if (list.length !== 12 || text === "") {
    return Result.fail("count");
  }

  if (!list.every((word) => LISTED.has(word))) {
    return Result.fail("unknown");
  }

  try {
    return Result.succeed(mnemonicToEntropy(text, wordlist));
  } catch {
    return Result.fail("checksum");
  }
};

/** The 12 words of 16 bytes. */
export const words = (bytes: Uint8Array): string => entropyToMnemonic(bytes, wordlist);

/** The seed, the private key, of 16 bytes under a label. */
export const seed = (bytes: Uint8Array, label: string): Uint8Array =>
  hkdf(sha256, bytes, new Uint8Array(0), encoder.encode(label), 32);

/** 16 random bytes, or 32 for a sign-in's challenge. */
export const draw = (length: 16 | 32 = 16): Uint8Array => randomBytes(length);
