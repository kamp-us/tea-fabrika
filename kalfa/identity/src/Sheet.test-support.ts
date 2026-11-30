// What the sheet laws of `@kalfa/identity` share: the word classes, Trezor's BIP39 vectors, the label classes, Node's own path from words to a key, the
// `openssh-key-v1` writer and the SSHSIG reader.
//
// The words are written and read here by hand, 11 bits at a time with Node's SHA-256 for the checksum, and the key comes from Node's `hkdfSync` and Node's
// Ed25519 (`Keys.test-support.ts`), so no law leans on the product's own noble and scure path. The English list is data, taken from `@scure/bip39`; the vectors
// pin it.
import { createHash, hkdfSync } from "node:crypto";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { Arbitrary, Redacted } from "effect";
import type * as Ids from "./Ids.ts";
import { between, bytes, makePair, type Pair, utf8 } from "./Keys.test-support.ts";

/** The 2,048 words of BIP39's English list. */
const WORDS: ReadonlyArray<string> = wordlist;

const sha256 = (data: Uint8Array): Uint8Array => new Uint8Array(createHash("sha256").update(data).digest());

/** The words of some bytes of entropy, by BIP39's rule: the bytes, then the first length/4 bits of their SHA-256, cut into 11-bit numbers. */
export const wordsOf = (entropy: Uint8Array): string => {
  const checksumBits = entropy.length / 4;
  const bits = [
    ...Array.from(entropy, (byte) => byte.toString(2).padStart(8, "0")).join(""),
    ...(sha256(entropy)[0] ?? 0).toString(2).padStart(8, "0").slice(0, checksumBits),
  ].join("");
  const count = bits.length / 11;

  return Array.from({ length: count }, (_, index) => WORDS[Number.parseInt(bits.slice(index * 11, index * 11 + 11), 2)])
    .filter((word) => word !== undefined)
    .join(" ");
};

/** The 16 bytes 12 listed words hold, read by hand, with no checksum check: a law compares the product's answer with this. */
export const entropyOf = (words: string): Uint8Array => {
  const bits = words
    .split(" ")
    .map((word) => WORDS.indexOf(word).toString(2).padStart(11, "0"))
    .join("");

  return Uint8Array.from({ length: 16 }, (_, index) => Number.parseInt(bits.slice(index * 8, index * 8 + 8), 2));
};

// ---- (v): Trezor's published 12-word English vectors (python-mnemonic's vectors.json), written by hand

/** vector: entropy in hex and its 12 words. */
export const VECTORS: ReadonlyArray<{ readonly entropy: string; readonly words: string }> = [
  {
    entropy: "00000000000000000000000000000000",
    words: "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about",
  },
  {
    entropy: "7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f",
    words: "legal winner thank year wave sausage worth useful legal winner thank yellow",
  },
  {
    entropy: "80808080808080808080808080808080",
    words: "letter advice cage absurd amount doctor acoustic avoid letter advice cage above",
  },
  { entropy: "ffffffffffffffffffffffffffffffff", words: "zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong" },
  {
    entropy: "9e885d952ad362caeb4efe34a8e91bd2",
    words: "ozone drill grab fiber curtain grace pudding thank cruise elder eight picnic",
  },
  {
    entropy: "c0ba5a8e914111210f2bd131f3d5e08d",
    words: "scheme spot photo card baby mountain device kick cradle pact join borrow",
  },
  {
    entropy: "23db8160a31d3e0dca3688ed941adbf3",
    words: "cat swing flag economy stadium alone churn speed unique patch report train",
  },
  {
    entropy: "f30f8c1da665478f49b001d94c5fc452",
    words: "vessel ladder alter error federal sibling chat ability sun glass valve picture",
  },
];

export const fromHex = (hex: string): Uint8Array => Uint8Array.from(Buffer.from(hex, "hex"));

// ---- (w1) and (w2): typed words

/** (w1): the words of drawn bytes, as typed: the same words with spaces at the ends, runs of spaces, tabs and capital letters. */
export const typedForms = (words: string): ReadonlyArray<{ readonly form: string; readonly typed: string }> => {
  const list = words.split(" ");

  return [
    { form: "as written", typed: words },
    { form: "spaces at the ends", typed: `  ${words} ` },
    { form: "runs of spaces", typed: list.join("   ") },
    { form: "tabs and a line feed", typed: list.join("\t").replace("\t", "\n") },
    {
      form: "capital letters",
      typed: list.map((word, index) => (index % 2 === 0 ? word.toUpperCase() : word)).join(" "),
    },
    { form: "all of them", typed: `\t ${list.map((word) => word.toUpperCase()).join(" \t ")}  \n` },
  ];
};

/** One typed text that is no sheet, and the reason it must get. */
interface Refusal {
  readonly note: string;
  readonly typed: string;
  readonly reason: "count" | "unknown" | "checksum";
}

/** (w2): each refusal, with every check before it passed. `entropy32` gives 24 valid words; `at` picks the word that is changed. */
export const refusals = (entropy: Uint8Array, entropy32: Uint8Array, at: number): ReadonlyArray<Refusal> => {
  const words = wordsOf(entropy).split(" ");
  const index = at % 12;
  const word = words[index] ?? "abandon";
  const last = words[11] ?? "abandon";
  // The last word holds 7 bits of entropy and the 4-bit checksum: the next word in the list keeps the entropy's bits and moves the checksum by one.
  const otherLast = WORDS[(WORDS.indexOf(last) ^ 1) % WORDS.length] ?? "abandon";

  return [
    { note: "11 listed words", typed: words.slice(0, 11).join(" "), reason: "count" },
    { note: "13 listed words", typed: [...words, word].join(" "), reason: "count" },
    { note: "24 valid words", typed: wordsOf(entropy32), reason: "count" },
    { note: "the empty text", typed: "", reason: "count" },
    { note: "only white space", typed: " \t ", reason: "count" },
    {
      note: "one word off the list",
      typed: words.map((each, position) => (position === index ? `zz${each}` : each)).join(" "),
      reason: "unknown",
    },
    {
      note: "listed words whose checksum fails",
      typed: [...words.slice(0, 11), otherLast].join(" "),
      reason: "checksum",
    },
  ];
};

// ---- labels

const FIRST = [..."abcdefghijklmnopqrstuvwxyz0123456789"];

const REST = [...FIRST, ".", "-"];

/** (d): a label the schema takes: a lower-case letter or a digit, then up to 63 of those, `.` and `-`. */
const labelTexts: Arbitrary.Arbitrary<string> = Arbitrary.all({
  first: between(0, FIRST.length - 1),
  rest: Arbitrary.array(between(0, REST.length - 1), { minLength: 0, maxLength: 63 }),
}).pipe(
  Arbitrary.map(({ first, rest }) => `${FIRST[first] ?? "a"}${rest.map((index) => REST[index] ?? "a").join("")}`),
);

/** (d): labels the schema refuses: empty, upper case, 65 characters, and a leading `-`. */
export const REFUSED_LABELS: ReadonlyArray<string> = ["", "Fabrika-recovery-v1", "a".repeat(65), "-recovery", "a b"];

/** What a derivation law draws: 16 bytes, two labels and a message. */
export const derivations = Arbitrary.all({
  entropy: bytes(16),
  entropy32: bytes(32),
  label: labelTexts,
  other: labelTexts,
  message: Arbitrary.array(between(0, 255), { minLength: 0, maxLength: 200 }).pipe(
    Arbitrary.map((drawn) => Uint8Array.from(drawn)),
  ),
  at: between(0, 1000),
});

// ---- Node's own path from words to a key

/** The seed of some entropy under a label, by Node's HKDF-SHA256: an empty salt, the label as info, 32 bytes. */
export const nodeSeed = (entropy: Uint8Array, label: string): Uint8Array =>
  new Uint8Array(hkdfSync("sha256", entropy, new Uint8Array(0), utf8(label), 32));

/** The key some entropy makes under a label, by Node's HKDF and Node's Ed25519 from a PKCS#8 seed. */
export const nodePair = (entropy: Uint8Array, label: string): Pair => makePair(nodeSeed(entropy, label));

/** Words as the app hands them over: redacted. */
export const typed = (words: string): Redacted.Redacted<string> => Redacted.make(words);

// ---- SSH: the wire, the `openssh-key-v1` file and the SSHSIG blob

const join8 = (...parts: ReadonlyArray<Uint8Array>): Uint8Array => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;

  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }

  return out;
};

const u32 = (value: number): Uint8Array => {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value);

  return out;
};

/** RFC 4251's `string`: a u32 length, then the bytes. */
const str = (value: Uint8Array | string): Uint8Array => {
  const raw = typeof value === "string" ? utf8(value) : value;

  return join8(u32(raw.length), raw);
};

const base64 = (raw: Uint8Array): string => Buffer.from(raw).toString("base64");

const rows = (text: string): string => (text.match(/.{1,70}/gu) ?? []).join("\n");

/** The public key blob of an Ed25519 key: `ssh-ed25519`, then its 32 bytes. */
const keyBlob = (publicKey: Uint8Array): Uint8Array => join8(str("ssh-ed25519"), str(publicKey));

/** The `ssh-ed25519 <base64>` line of a public key. */
export const publicLine = (publicKey: Uint8Array): string => `ssh-ed25519 ${base64(keyBlob(publicKey))}`;

/** An unencrypted `openssh-key-v1` private key file: the seed and the public key side by side, as OpenSSH writes one. */
export const opensshPrivate = (seed: Uint8Array, publicKey: Uint8Array): string => {
  const checkWord = u32(0x5a5a5a5a);
  const inner = join8(
    checkWord,
    checkWord,
    str("ssh-ed25519"),
    str(publicKey),
    str(join8(seed, publicKey)),
    str("sheet@kalfa.test"),
  );
  const pad = Uint8Array.from({ length: (8 - (inner.length % 8)) % 8 }, (_, index) => index + 1);
  const blob = join8(
    utf8("openssh-key-v1\0"),
    str("none"),
    str("none"),
    str(""),
    u32(1),
    str(keyBlob(publicKey)),
    str(join8(inner, pad)),
  );

  return `-----BEGIN OPENSSH PRIVATE KEY-----\n${rows(base64(blob))}\n-----END OPENSSH PRIVATE KEY-----\n`;
};

/** An SSHSIG blob, field by field (OpenSSH's PROTOCOL.sshsig). */
interface Sshsig {
  readonly magic: string;
  readonly version: number;
  readonly publicKey: Uint8Array;
  readonly namespace: string;
  readonly hash: string;
  readonly signature: Uint8Array;
}

/** Reads an armored SSHSIG file: the key's 32 bytes and the raw 64-byte Ed25519 signature out of their blobs. */
export const readSshsig = (armored: string): Sshsig => {
  const raw = new Uint8Array(
    Buffer.from(
      armored
        .split("\n")
        .filter((row) => !row.startsWith("-----"))
        .join(""),
      "base64",
    ),
  );
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  let offset = 0;
  const take = (length: number): Uint8Array => raw.slice(offset, (offset += length));
  const field = (): Uint8Array => {
    const length = view.getUint32(offset);
    offset += 4;

    return take(length);
  };
  const text = (value: Uint8Array): string => new TextDecoder().decode(value);
  const magic = text(take(6));
  const version = view.getUint32(offset);
  offset += 4;
  const publicKey = field();
  const namespace = text(field());
  field();
  const hash = text(field());
  const signature = field();

  // Each blob is `string(ssh-ed25519)` (4 + 11 bytes), then `string(bytes)`: the bytes start at 19.
  return { magic, version, publicKey: publicKey.slice(19), namespace, hash, signature: signature.slice(19) };
};

/** What an SSHSIG signature covers: "SSHSIG", then the namespace, the empty reserved field, the hash's name and the hash of the message. */
export const sshsigData = (namespace: string, hash: "sha512" | "sha256", message: Uint8Array): Uint8Array =>
  join8(
    utf8("SSHSIG"),
    str(namespace),
    str(""),
    str(hash),
    str(new Uint8Array(createHash(hash).update(message).digest())),
  );

/** The 32 bytes of a key id. */
export const keyBytes = (id: Ids.KeyId): Uint8Array =>
  new Uint8Array(Buffer.from(id.slice("ed25519:".length), "base64url"));
