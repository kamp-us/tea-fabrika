// What the laws of `@kalfa/identity` share about keys: the small tools the generators are built from, keys made from drawn seeds by Node's own Ed25519,
// the stand-in and failing Signers, the 32-byte texts that are no key, and a watcher that keeps every span and log line a program makes.
//
// Keys and signatures come from `node:crypto`, which is native and fast, so a generator never pays for a pure-JS sign, and every law checks the product's
// verify (noble) against a second implementation's signatures. The one noble call here is `Point.fromBytes`, to keep only drawn bytes that are no point.
import { createHash, createPrivateKey, createPublicKey, type KeyObject, sign } from "node:crypto";

import { ED25519_TORSION_SUBGROUP, ed25519 } from "@noble/curves/ed25519.js";
import { Arbitrary, Effect, Logger, References, Schema, type Exit, Tracer } from "effect";

import * as Ids from "./Ids.ts";
import type * as Signed from "./Signed.ts";

/** The shared seed: a fixed seed makes a red run repeat. */
export const SEED = 211000;

/** A whole number from `minimum` to `maximum`. */
export const between = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

/** `length` bytes. */
export const bytes = (length: number): Arbitrary.Arbitrary<Uint8Array> =>
  Arbitrary.array(between(0, 255), { minLength: length, maxLength: length }).pipe(
    Arbitrary.map((drawn) => Uint8Array.from(drawn)),
  );

const LETTERS = [..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_"];

/** Between `minLength` and `maxLength` characters of an id: letters, digits, `-` and `_`. */
export const idText = (minLength: number, maxLength: number): Arbitrary.Arbitrary<string> =>
  Arbitrary.array(between(0, LETTERS.length - 1), { minLength, maxLength }).pipe(
    Arbitrary.map((drawn) => drawn.map((index) => LETTERS[index]).join("")),
  );

const encoder = new TextEncoder();

/** The UTF-8 bytes of a text. */
export const utf8 = (text: string): Uint8Array => encoder.encode(text);

// ---- keys, from 32-byte seeds, by Node's own Ed25519

/** The DER prefix of an Ed25519 private key in PKCS#8: the 32-byte seed follows it. */
const PKCS8 = Uint8Array.from([
  0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20,
]);

/** The length of the SPKI prefix of an Ed25519 public key: the 32 bytes of the key follow it. */
const SPKI_PREFIX = 12;

/**
 * A key a test holds: the id a project knows it by, the Signer a client would hand over, and a plain `signBytes` for a law that builds a `Signed` past `make`.
 * `secret` is in plain sight on purpose: a leak law sees it if code carries the Signer.
 */
export interface Pair extends Signed.Signer<never, never> {
  readonly secret: Uint8Array;
  readonly signBytes: (message: Uint8Array) => Uint8Array;
}

/** The pair of one 32-byte seed. */
export const makePair = (seed: Uint8Array): Pair => {
  const privateKey: KeyObject = createPrivateKey({
    key: Buffer.concat([PKCS8, seed]),
    format: "der",
    type: "pkcs8",
  });

  const spki = createPublicKey(privateKey).export({ type: "spki", format: "der" });
  const signBytes = (message: Uint8Array): Uint8Array =>
    new Uint8Array(sign(null, message, privateKey));

  return {
    key: Ids.fromPublicKey(new Uint8Array(spki.subarray(SPKI_PREFIX))),
    secret: Uint8Array.from(seed),
    signBytes,
    sign: (message) => Effect.sync(() => signBytes(message)),
  };
};

/** A pair from a drawn seed. */
export const pairs: Arbitrary.Arbitrary<Pair> = bytes(32).pipe(Arbitrary.map(makePair));

// ---- 32 bytes that are no key: (x) no point at all, (y) a point of small order

/** Whether 32 bytes decode to a point of the curve, strictly. */
const isPoint = (candidate: Uint8Array): boolean => {
  try {
    ed25519.Point.fromBytes(candidate, false);

    return true;
  } catch {
    return false;
  }
};

/**
 * (x): 32 bytes that are no Ed25519 point. The drawn bytes, with the sign bit cleared so the text is a y below 2^255, and the first byte stepped until the
 * decode fails: about half of all y values are no point, so a few steps always find one.
 */
export const notAPoint = (drawn: Uint8Array): Uint8Array => {
  const candidate = Uint8Array.from(drawn);
  candidate[31] = (candidate[31] ?? 0) & 0x7f;

  for (let step = 0; step < 256; step++) {
    if (!isPoint(candidate)) {
      return candidate;
    }

    candidate[0] = ((candidate[0] ?? 0) + 1) % 256;
  }

  throw new Error("256 steps found no bytes that are no point");
};

const fromHex = (hex: string): Uint8Array => Uint8Array.from(Buffer.from(hex, "hex"));

/** (y): the 8 points of small order, each a strict point that a loose check would take as a key. */
export const SMALL_ORDER: ReadonlyArray<Uint8Array> = ED25519_TORSION_SUBGROUP.map(fromHex);

/** The prime of Ed25519's field, and the order of its base point. */
const FIELD = 2n ** 255n - 19n;

const ORDER = 2n ** 252n + 27742317777372353535851937790883648493n;

/** A number's 32 bytes, little-endian, as Ed25519 writes them. */
const littleEndian = (value: bigint): Uint8Array => {
  const out = new Uint8Array(32);
  let rest = value;

  for (let index = 0; index < 32; index++) {
    out[index] = Number(rest & 255n);
    rest >>= 8n;
  }

  return out;
};

const fromLittleEndian = (bytes: Uint8Array): bigint =>
  bytes.reduce((sum, byte, index) => sum + (BigInt(byte) << (8n * BigInt(index))), 0n);

/**
 * (n): every non-canonical encoding of a point: a y of p + k (k from 0 to 18, the only ones below 2^255) with either sign bit, kept when a loose
 * (ZIP 215) decode takes it and the point is not of small order. Each is a second text for a point that already has its canonical one: 20 of them.
 */
export const NON_CANONICAL: ReadonlyArray<Uint8Array> = Array.from({ length: 19 }, (_, k) =>
  [0, 1].map((sign) => {
    const candidate = littleEndian(FIELD + BigInt(k));
    candidate[31] = (candidate[31] ?? 0) | (sign << 7);

    return candidate;
  }),
)
  .flat()
  .filter((candidate) => {
    try {
      return !ed25519.Point.fromBytes(candidate, true).isSmallOrder();
    } catch {
      return false;
    }
  });

/**
 * vector: a signature that only a loose (ZIP 215) check takes. R is the identity point written as y = p + 1 (`ee ff … ff 7f`), and S = k·a mod L, where a is
 * the key's secret scalar (RFC 8032, 5.1.5) and k = SHA-512(R || A || message) mod L, so [S]B = R + [k]A holds. A strict check refuses R's encoding.
 */
export const looseOnlySignature = (pair: Pair, message: Uint8Array): Uint8Array => {
  const hashed = createHash("sha512").update(pair.secret).digest();
  const scalar = new Uint8Array(hashed.subarray(0, 32));
  scalar[0] = (scalar[0] ?? 0) & 248;
  scalar[31] = ((scalar[31] ?? 0) & 127) | 64;

  const r = littleEndian(FIELD + 1n);
  const k =
    fromLittleEndian(
      createHash("sha512").update(r).update(Ids.publicKey(pair.key)).update(message).digest(),
    ) % ORDER;

  return Uint8Array.from([...r, ...littleEndian((k * fromLittleEndian(scalar)) % ORDER)]);
};

/** A key id of 32 bytes that pass the pattern and the write-back, made past the schema, so only the point check refuses it. */
export const pastPointCheck = (bytes32: Uint8Array): Ids.KeyId =>
  Ids.KeyId.make(`ed25519:${Buffer.from(bytes32).toString("base64url")}`, { disableChecks: true });

// ---- the Signer's own error

/** What a Signer's own error is in a law: it says nothing a key or a body could be hidden in. */
export class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()(
  "Refused",
  {
    reason: Schema.Literals(["locked", "offline"]),
  },
) {}

/** A Signer for a key that fails with its own error and signs nothing. */
export const failingSigner = (key: Ids.KeyId, error: Refused): Signed.Signer<Refused, never> => ({
  key,
  sign: () => Effect.fail(error),
});

// ---- watching: every span and log line a program makes

/** What one run of a program did: how it ended, every span it made, and every log line, as structured JSON text. */
interface Watched<A, E> {
  readonly exit: Exit.Exit<A, E>;
  readonly spans: ReadonlyArray<Tracer.Span>;
  readonly logs: ReadonlyArray<string>;
}

/** Runs `program` under a tracer that keeps every span and a logger that keeps every line, at every log level. */
export const watched = <A, E, R>(
  program: Effect.Effect<A, E, R>,
): Effect.Effect<Watched<A, E>, never, R> =>
  Effect.gen(function* () {
    const delegate = yield* Tracer.Tracer;
    const spans: Array<Tracer.Span> = [];
    const logs: Array<string> = [];

    const tracer = Tracer.make({
      span(options) {
        const span = delegate.span(options);
        spans.push(span);

        return span;
      },
    });

    const logger = Logger.map(Logger.formatStructured, (entry) => {
      logs.push(JSON.stringify(entry));
    });

    const exit = yield* program.pipe(
      Effect.withTracer(tracer),
      Effect.provide(Logger.layer([logger])),
      Effect.provideService(References.MinimumLogLevel, "All"),
      Effect.exit,
    );

    return { exit, spans, logs };
  });
