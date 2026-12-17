// p27's vectors half and p44's writer half (docs/plan/tier-1-detail.md, "Properties"), for
// `transport/sshsig.ts`: SSHSIG written and checked, Ed25519 only, in the bytes OpenSSH's
// PROTOCOL.sshsig gives and `ssh-keygen -Y sign` writes. Written before the module (Tier 1, P7).
//
// The shape these tests hold the module to:
// - `checkSshsig({text, armored, space, signers})` never fails and never dies. It answers
//   `{signer}`, the entry of `signers` that matched, as given, or the one refusal
//   `{reason: "bad_signature"}`, whatever the cause (p27: "refused with the same answer").
// - `KeyLine` is a schema that decodes one `ssh-ed25519 <base64> [comment]` line. `writeSshsig`
//   takes only a decoded one, so a bad line never reaches it, and it fails only with `sign`'s error.
//
// p44, which runs the real `ssh-keygen`, is in Sshsig.integration.test.ts: it drives a process, so
// it runs on the schedule (0536). These laws run on the saved vectors and WebCrypto keys alone.
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Exit from "effect/Exit";
import * as Function from "effect/Function";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import * as fc from "fast-check";

import * as PublicKey from "./PublicKey.ts";
import * as SshsigTest from "./Sshsig.test-support.ts";
import {
  SPACE,
  refused,
  at,
  text,
  goodSig,
  signer,
  other,
  ecdsa,
  check,
  utf8,
  join8,
  u32,
  str,
  base64,
  armor,
  unarmor,
  keyBlob,
  lineFor,
  type Blob,
  build,
  toSign,
  good,
  goodKey,
  goodRaw,
  type Key,
  freshKey,
  signWith,
  digest,
  decodeLine,
  write,
  signedByHand,
} from "./Sshsig.test-support.ts";
import { checkSshsig } from "./Sshsig.ts";
import type { writeSshsig } from "./Sshsig.ts";

/** A promise the test waits on rejected: the test's own failure, with the rejection as its cause. */
class TestFailure extends Schema.TaggedError<TestFailure, { readonly brand: unique symbol }>()(
  "TestFailure",
  {
    cause: Schema.Unknown,
  },
) {}

/** Waits on a promise inside the test's Effect, as `Effect.tryPromise` in its object form. */
const promised = <A>(run: () => PromiseLike<A>) =>
  Effect.tryPromise({ try: run, catch: (cause) => TestFailure.make({ cause }) });

const SEED = 119120; // the shared seed (AGENTS.md), so a red run repeats

const runs = { seed: SEED, numRuns: 40 };

const bodyArb = fc.string({ unit: "binary" });

const wrongType = fc.string().filter((type) => type !== "ssh-ed25519");

describe("the test's own wire helpers", () => {
  it("format: read good.sig and write it back byte for byte, 70 to a row as ssh-keygen wraps", () => {
    expect(armor(build(good))).toBe(goodSig);
    expect(lineFor(good.key, "signer@fabrika.test")).toBe(signer);
  });
});

describe("p27, the saved ssh-keygen vectors", () => {
  it.effect("vector: passes good.sig over text.txt and names the signer as given", () =>
    Effect.gen(function* () {
      expect(yield* check(goodSig, [signer])).toStrictEqual({ signer });
    }),
  );

  it.effect("vector: refuses good.sig over changed.txt", () =>
    Effect.gen(function* () {
      expect(yield* check(goodSig, [signer], at("changed.txt"))).toStrictEqual(refused);
    }),
  );

  it.effect("vector: refuses a wrong namespace", () =>
    Effect.gen(function* () {
      expect(yield* check(at("wrong-namespace.sig"), [signer])).toStrictEqual(refused);
    }),
  );

  it.effect("vector: refuses another signer", () =>
    Effect.gen(function* () {
      expect(yield* check(at("other-signer.sig"), [signer])).toStrictEqual(refused);
    }),
  );

  it.effect("vector: refuses ECDSA, good to OpenSSH, even with its key named: Ed25519 only", () =>
    Effect.gen(function* () {
      expect(yield* check(at("ecdsa.sig"), [signer, ecdsa])).toStrictEqual(refused);
      expect(yield* check(at("ecdsa.sig"), [ecdsa])).toStrictEqual(refused);
    }),
  );

  it("finds the signer among other keys and garbage, by its key, not its place", () => {
    // Plant: choose the first parseable signer without comparing its blob. Signer equality fails.
    const others = fc.array(fc.oneof(fc.constantFrom(other, ecdsa), fc.string()));

    return fc.assert(
      fc.asyncProperty(others, fc.nat(), others, fc.nat(), (before, place, more, barePlace) =>
        Effect.runPromise(
          Effect.gen(function* () {
            const insert = (lines: string[], line: string, n: number) => {
              const at = n % (lines.length + 1);

              return [...lines.slice(0, at), line, ...lines.slice(at)];
            };

            expect(yield* check(goodSig, insert(before, signer, place))).toStrictEqual({ signer });
            const bare = lineFor(good.key);
            expect(yield* check(goodSig, insert(more, bare, barePlace))).toStrictEqual({
              signer: bare,
            });
          }),
        ),
      ),
      { ...runs, examples: [[[other, ecdsa, "garbage", ""], 4, [other], 1]] },
    );
  });

  it("refuses with no signers, and with only lines that are not keys", () =>
    // Plant: return a key on parser or signer lookup failure. The empty-list refusal must fail.
    fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.oneof(
            fc.constantFrom("ssh-ed25519", "ssh-ed25519 !!!"),
            fc.string().map((s) => `invalid-${s}`),
          ),
        ),
        (lines) =>
          Effect.runPromise(
            Effect.gen(function* () {
              expect(yield* check(goodSig, [])).toStrictEqual(refused);
              expect(yield* check(goodSig, [...lines, other])).toStrictEqual(refused);
            }),
          ),
      ),
      { ...runs, examples: [[["ssh-ed25519", "ssh-ed25519 !!!"]]] },
    ));
});

describe("p27, blobs built by hand from good.sig's bytes", () => {
  const shortKey = keyBlob(goodKey.slice(0, 31));

  const cases: ReadonlyArray<readonly [string, string, ReadonlyArray<string>]> = [
    ["version 2", armor(build({ ...good, version: 2 })), [signer]],
    ["version 0", armor(build({ ...good, version: 0 })), [signer]],
    ["a trailing byte", armor(build(good, Uint8Array.of(0))), [signer]],
    ["a cut blob", armor(unarmor(goodSig).slice(0, -10)), [signer]],
    ["another magic", armor(build({ ...good, magic: utf8("SSHSIH") })), [signer]],
    ["an unknown hash name", armor(build({ ...good, hash: utf8("sha384") })), [signer]],
    [
      "a key blob of 31 bytes",
      armor(build({ ...good, key: shortKey })),
      [signer, lineFor(shortKey)],
    ],
    [
      "a signature of 63 bytes",
      armor(build({ ...good, signature: join8(str("ssh-ed25519"), str(goodRaw.slice(0, 63))) })),
      [signer],
    ],
    [
      "a padded signature, 65 bytes",
      armor(
        build({
          ...good,
          signature: join8(str("ssh-ed25519"), str(join8(goodRaw, Uint8Array.of(0)))),
        }),
      ),
      [signer],
    ],
    [
      "a signature typed as another algorithm",
      armor(build({ ...good, signature: join8(str("ssh-rsa"), str(goodRaw)) })),
      [signer],
    ],
    [
      "armor with its END line cut",
      Str.replace("-----END SSH SIGNATURE-----\n", "")(goodSig),
      [signer],
    ],
    [
      "armor with its BEGIN line cut",
      Str.replace("-----BEGIN SSH SIGNATURE-----\n", "")(goodSig),
      [signer],
    ],
    ["a body that is not base64", Str.replace("U1NIU0lH", "U1NIU0l!")(goodSig), [signer]],
    ["an empty text", "", [signer]],
  ];

  it("refuses malformed blobs and armor with the same answer", () => {
    // Plant: ignore the SSHSIG version. The version-2 example must still be refused.
    const built = fc
      .oneof(
        fc
          .nat({ max: 0xffffffff })
          .filter((n) => n !== 1)
          .map((version) => build({ ...good, version })),
        fc.uint8Array({ minLength: 1 }).map((tail) => build(good, tail)),
        fc
          .integer({ min: 1, max: unarmor(goodSig).length })
          .map((n) => unarmor(goodSig).slice(0, -n)),
        fc
          .uint8Array({ minLength: 6, maxLength: 6 })
          .filter((magic) => base64(magic) !== base64(utf8("SSHSIG")))
          .map((magic) => build({ ...good, magic })),
        fc
          .string()
          .filter((hash) => hash !== "sha512" && hash !== "sha256")
          .map((hash) => build({ ...good, hash: utf8(hash) })),
        fc
          .uint8Array()
          .filter((raw) => raw.length !== 64)
          .map((raw) => build({ ...good, signature: join8(str("ssh-ed25519"), str(raw)) })),
        wrongType.map((type) => build({ ...good, signature: join8(str(type), str(goodRaw)) })),
      )
      .map((bytes) => ({ armored: armor(bytes), signers: [signer] }));

    const malformed = fc.oneof(
      built,
      fc
        .uint8Array()
        .filter((bytes) => bytes.length !== 32)
        .map((bytes) => {
          const key = keyBlob(bytes);

          return { armored: armor(build({ ...good, key })), signers: [signer, lineFor(key)] };
        }),
      fc.string().map((body) => ({
        armored: `-----BEGIN SSH SIGNATURE-----\n!${body}\n-----END SSH SIGNATURE-----\n`,
        signers: [signer],
      })),
    );

    return fc.assert(
      fc.asyncProperty(malformed, ({ armored, signers }) =>
        Effect.runPromise(
          Effect.gen(function* () {
            expect(yield* check(armored, signers)).toStrictEqual(refused);
          }),
        ),
      ),
      {
        ...runs,
        examples: Arr.map(cases, ([, armored, signers]) => [{ armored, signers: [...signers] }]),
      },
    );
  });

  it("passes sha512 and sha256 signed by hand, and refuses sha384 signed the same way", () =>
    // Plant: remove SHA-256 from HASHES. The SHA-256 signer equality must fail.
    fc.assert(
      fc.asyncProperty(bodyArb, fc.string(), (body, comment) =>
        Effect.runPromise(
          Effect.gen(function* () {
            const key = yield* freshKey(comment);
            const bytes = utf8(body);
            const sha512 = yield* signedByHand(
              key.publicKey,
              signWith(key),
              "sha512",
              yield* digest("SHA-512", bytes),
            );
            const sha256 = yield* signedByHand(
              key.publicKey,
              signWith(key),
              "sha256",
              yield* digest("SHA-256", bytes),
            );
            const sha384 = yield* signedByHand(
              key.publicKey,
              signWith(key),
              "sha384",
              yield* digest("SHA-384", bytes),
            );
            expect(yield* check(sha512, [key.line], body)).toStrictEqual({ signer: key.line });
            expect(yield* check(sha256, [key.line], body)).toStrictEqual({ signer: key.line });
            expect(yield* check(sha384, [key.line], body)).toStrictEqual(refused);
          }),
        ),
      ),
      { ...runs, examples: [[text, "hand@fabrika.test"]] },
    ));

  it("refuses a good signature checked under another space's bytes", () =>
    // Plant: accept even when Ed25519 verification is false. The signed-space refusal must fail.
    fc.assert(
      fc.asyncProperty(
        bodyArb,
        fc.string().filter((s) => s !== SPACE),
        (body, space) =>
          Effect.runPromise(
            Effect.gen(function* () {
              // Signed as "fabrika-other" but labelled "fabrika-client": the space is in the signed bytes.
              const key = yield* freshKey();
              const raw = yield* signWith(key)(
                toSign(space, "sha512", yield* digest("SHA-512", utf8(body))),
              );

              const armored = armor(
                build({
                  magic: utf8("SSHSIG"),
                  version: 1,
                  key: keyBlob(key.publicKey),
                  space: utf8(SPACE),
                  reserved: new Uint8Array(),
                  hash: utf8("sha512"),
                  signature: join8(str("ssh-ed25519"), str(raw)),
                }),
              );

              expect(yield* check(armored, [key.line], body)).toStrictEqual(refused);
            }),
          ),
      ),
      { ...runs, examples: [[text, "fabrika-other"]] },
    ));
});

describe("KeyLine", () => {
  it("decodes an ssh-ed25519 line, with or without its comment, and keeps it as given", () =>
    // Plant: use Schema.Trim for KeyLine. Exact decoded-line equality must fail.
    fc.assert(
      fc.asyncProperty(
        fc.uint8Array({ minLength: 32, maxLength: 32 }),
        fc.string(),
        (bytes, comment) =>
          Effect.runPromise(
            Effect.gen(function* () {
              const blob = keyBlob(bytes);
              const line = lineFor(blob, comment);
              expect(yield* decodeLine(line)).toBe(line);
              expect(yield* decodeLine(lineFor(blob))).toBe(lineFor(blob));
            }),
          ),
      ),
      { ...runs, examples: [[goodKey, "signer@fabrika.test"]] },
    ));

  const bad: ReadonlyArray<readonly [string, string]> = [
    ["an ECDSA line", ecdsa],
    ["an empty line", ""],
    ["a line with no key", "ssh-ed25519"],
    ["a line whose key is not base64", "ssh-ed25519 !!!notbase64 x@fabrika.test"],
    ["an ssh-ed25519 line holding an ECDSA blob", `ssh-ed25519 ${Str.split(ecdsa, " ")[1] ?? ""}`],
    ["a key of 31 bytes", lineFor(keyBlob(goodKey.slice(0, 31)))],
    ["a key blob with a byte after it", lineFor(join8(good.key, Uint8Array.of(0)))],
  ];

  it("refuses malformed and non-Ed25519 key lines", () => {
    // Plant: ignore the outer key type word. Exit.isFailure must become false.
    const invalid = fc.oneof(
      fc
        .uint8Array()
        .filter((bytes) => bytes.length !== 32)
        .map((bytes) => lineFor(keyBlob(bytes))),
      fc.uint8Array({ minLength: 1 }).map((tail) => lineFor(join8(good.key, tail))),
      fc.string().map((s) => `ssh-ed25519 !${s}`),
      wrongType.filter((type) => !/\s/.test(type)).map((type) => `${type} ${base64(good.key)}`),
    );

    return fc.assert(
      fc.asyncProperty(invalid, (line) =>
        Effect.runPromise(
          Effect.gen(function* () {
            const exit = yield* Effect.exit(decodeLine(line));
            expect(Exit.isFailure(exit)).toBe(true);
          }),
        ),
      ),
      { ...runs, examples: Arr.map(bad, ([, line]) => [line]) },
    );
  });

  it("keeps a comment as given, runs of spaces and a tab inside it too", () =>
    // Plant: trim decoded lines and strip returned comments. Exact line equality must fail.
    fc.assert(
      fc.asyncProperty(bodyArb, (comment) =>
        Effect.runPromise(
          Effect.gen(function* () {
            const line = lineFor(good.key, comment);
            expect(yield* decodeLine(line)).toBe(line);
            expect(yield* check(goodSig, [line])).toStrictEqual({ signer: line });
          }),
        ),
      ),
      { ...runs, examples: [["my  laptop\tat home"]] },
    ));

  it("is the only line writeSshsig takes: a plain string does not typecheck", () => {
    // Compile-time type law. The owner rule keeps this as a type check.
    type Line = Parameters<typeof writeSshsig>[0]["line"];

    // @ts-expect-error a plain string is not a KeyLine: decode it first, so a bad line never reaches the writer
    const plain: Line = signer;
    expect(plain).toBe(signer);
  });
});

// The mutation step's gaps (P7). A field equal to the start of the one wanted is not that field:
// the plan wants an `ssh-ed25519` key and signature and the namespace exactly, not a prefix of them.
describe("p27, each field exactly, never a prefix of it", () => {
  /** A good signature by `key` over `text` under SPACE, then some of its blob's fields swapped. */
  const signedThenSwapped = (key: Key, swap: (raw: Uint8Array) => Partial<Blob>, body = text) =>
    Effect.gen(function* () {
      const raw = yield* signWith(key)(
        toSign(SPACE, "sha512", yield* digest("SHA-512", utf8(body))),
      );

      return armor(
        build({
          magic: utf8("SSHSIG"),
          version: 1,
          key: keyBlob(key.publicKey),
          space: utf8(SPACE),
          reserved: new Uint8Array(),
          hash: utf8("sha512"),
          signature: join8(str("ssh-ed25519"), str(raw)),
          ...swap(raw),
        }),
      );
    });

  it("passes the same blob with nothing swapped, so each refusal below is the swap's", () =>
    // Plant: refuse every verified Ed25519 signature. The signer equality must fail.
    fc.assert(
      fc.asyncProperty(bodyArb, (body) =>
        Effect.runPromise(
          Effect.gen(function* () {
            const key = yield* freshKey();
            expect(
              yield* check(yield* signedThenSwapped(key, () => ({}), body), [key.line], body),
            ).toStrictEqual({
              signer: key.line,
            });
          }),
        ),
      ),
      { ...runs, examples: [[text]] },
    ));

  it("refuses any other key type, even with a line holding that blob named", () =>
    // Plant: ignore the embedded Ed25519 algorithm name. The key-type refusal must fail.
    fc.assert(
      fc.asyncProperty(bodyArb, wrongType, (body, type) =>
        Effect.runPromise(
          Effect.gen(function* () {
            const key = yield* freshKey();
            const typed = join8(str(type), str(key.publicKey));
            const armored = yield* signedThenSwapped(key, () => ({ key: typed }), body);
            expect(yield* check(armored, [key.line, lineFor(typed)], body)).toStrictEqual(refused);
          }),
        ),
      ),
      {
        ...runs,
        examples: [
          [text, "ssh-ed2551"],
          [text, ""],
        ],
      },
    ));

  it("refuses any other signature type", () =>
    // Plant: ignore the embedded Ed25519 algorithm name. The signature-type refusal must fail.
    fc.assert(
      fc.asyncProperty(bodyArb, wrongType, (body, type) =>
        Effect.runPromise(
          Effect.gen(function* () {
            const key = yield* freshKey();

            const armored = yield* signedThenSwapped(
              key,
              (raw) => ({
                signature: join8(str(type), str(raw)),
              }),
              body,
            );

            expect(yield* check(armored, [key.line], body)).toStrictEqual(refused);
          }),
        ),
      ),
      {
        ...runs,
        examples: [
          [text, "ssh-ed2551"],
          [text, ""],
        ],
      },
    ));

  it("KeyLine refuses any other blob type", () =>
    // Plant: ignore the embedded Ed25519 algorithm name. Exit.isFailure must become false.
    fc.assert(
      fc.asyncProperty(fc.uint8Array({ minLength: 32, maxLength: 32 }), wrongType, (bytes, type) =>
        Effect.runPromise(
          Effect.gen(function* () {
            const exit = yield* Effect.exit(decodeLine(lineFor(join8(str(type), str(bytes)))));
            expect(Exit.isFailure(exit)).toBe(true);
          }),
        ),
      ),
      {
        ...runs,
        examples: [
          [goodKey, "ssh-ed2551"],
          [goodKey, ""],
        ],
      },
    ));

  it("refuses any other namespace field, signed over the whole space", () =>
    // Plant: ignore the embedded namespace comparison. The namespace refusal must fail.
    fc.assert(
      fc.asyncProperty(
        bodyArb,
        fc.string().filter((s) => s !== SPACE),
        (body, space) =>
          Effect.runPromise(
            Effect.gen(function* () {
              const key = yield* freshKey();
              const armored = yield* signedThenSwapped(key, () => ({ space: utf8(space) }), body);
              expect(yield* check(armored, [key.line], body)).toStrictEqual(refused);
            }),
          ),
      ),
      {
        ...runs,
        examples: [
          [text, "fabrika-clien"],
          [text, "fabrika"],
          [text, ""],
        ],
      },
    ));
});

describe("p27, the armor's own words", () => {
  const BEGIN = "-----BEGIN SSH SIGNATURE-----";
  const END = "-----END SSH SIGNATURE-----";

  // Each the same length as the line it stands in for, so only its words differ.
  const cases: ReadonlyArray<readonly [string, string]> = [
    [
      "a bad BEGIN line and a good END line",
      Str.replace(BEGIN, "-----BEGIN SSH SIGNATURX-----")(goodSig),
    ],
    ["another kind's BEGIN line", Str.replace(BEGIN, "-----BEGIN PGP SIGNATURE-----")(goodSig)],
    [
      "a good BEGIN line and a bad END line",
      Str.replace(END, "-----END SSH SIGNATURX-----")(goodSig),
    ],
    ["another kind's END line", Str.replace(END, "-----END PGP SIGNATURE-----")(goodSig)],
    [
      "both lines bad",
      Function.pipe(
        goodSig,
        Str.replace(BEGIN, "-----BEGIN SSH SIGNATURX-----"),
        Str.replace(END, "-----END SSH SIGNATURX-----"),
      ),
    ],
  ];

  it("refuses changed armor words of the same length", () => {
    // Plant: check marker lengths alone. The changed-marker refusal must fail.
    const changed = fc
      .tuple(fc.nat(), fc.integer({ min: 1, max: 127 }), fc.boolean())
      .map(([place, delta, begin]) => {
        const word = begin ? BEGIN : END;
        const at = place % word.length;
        const swap = String.fromCharCode(
          (Option.getOrThrow(Str.charCodeAt(word, at)) + delta) % 128,
        );

        return Str.replace(
          word,
          `${Str.slice(0, at)(word)}${swap}${Str.slice(at + 1)(word)}`,
        )(goodSig);
      });

    return fc.assert(
      fc.asyncProperty(changed, (armored) =>
        Effect.runPromise(
          Effect.gen(function* () {
            expect(armored).not.toBe(goodSig);
            expect(armored.length).toBe(goodSig.length);
            expect(yield* check(armored, [signer])).toStrictEqual(refused);
          }),
        ),
      ),
      { ...runs, examples: Arr.map(cases, ([, armored]) => [armored]) },
    );
  });
});

// A key line is `<type> <base64> [comment]`. Between its parts it takes a run of spaces or tabs,
// as OpenSSH's own reader does (the lead's call on P7), and the key is the same one.
describe("a key line's parts and its type", () => {
  const [type = "", key = "", comment = ""] = Str.split(signer, " ");
  it("KeyLine takes runs of spaces and tabs and matches the same key", () => {
    // Plant: normalize the returned signer to two space-separated words. Exact equality fails.
    const gap = fc
      .array(fc.constantFrom(" ", "\t"), { minLength: 1 })
      .map((chars) => Arr.join(chars, ""));

    return fc.assert(
      fc.asyncProperty(gap, gap, (before, after) =>
        Effect.runPromise(
          Effect.gen(function* () {
            const line = `${type}${before}${key}${after}${comment}`;
            expect(yield* decodeLine(line)).toBe(line);
            // good.sig was signed by signer.pub's key, so a match means the same key blob.
            expect(yield* check(goodSig, [line])).toStrictEqual({ signer: line });
          }),
        ),
      ),
      {
        ...runs,
        examples: [
          ["  ", " "],
          ["\t", " "],
          [" ", "\t"],
        ],
      },
    );
  });

  const bad: ReadonlyArray<readonly [string, string]> = [
    ["an ECDSA type word over an Ed25519 blob", `ecdsa-sha2-nistp256 ${key}`],
    ["an RSA type word over an Ed25519 blob", `ssh-rsa ${key} signer@fabrika.test`],
  ];

  it("KeyLine refuses a different type word and never matches it as a signer", () => {
    // Plant: ignore the outer key type word. Exit.isFailure must become false.
    const invalid = wrongType
      .filter((type) => !/\s/.test(type))
      .map((type) => `${type} ${key} ${comment}`);

    return fc.assert(
      fc.asyncProperty(invalid, (line) =>
        Effect.runPromise(
          Effect.gen(function* () {
            const exit = yield* Effect.exit(decodeLine(line));
            expect(Exit.isFailure(exit)).toBe(true);
            expect(yield* check(goodSig, [line])).toStrictEqual(refused);
          }),
        ),
      ),
      { ...runs, examples: Arr.map(bad, ([, line]) => [line]) },
    );
  });
});

describe("properties", () => {
  const runs = { seed: SEED, endOnFailure: true };

  it("round trip: any text, a fresh key, its line among any others, gives that line back", () =>
    // Plant: choose the first parseable signer without comparing its blob. Signer equality fails.
    fc.assert(
      fc.asyncProperty(
        fc.string({ unit: "binary" }),
        fc.array(fc.oneof(fc.constant(other), fc.constant(ecdsa), fc.string()), { maxLength: 4 }),
        fc.nat(),
        fc.boolean(),
        (body, others, place, named) =>
          Effect.runPromise(
            Effect.gen(function* () {
              const key = yield* freshKey(named ? "round@fabrika.test" : undefined);
              const armored = yield* write(key, body);
              const at = place % (others.length + 1);
              const signers = [...others.slice(0, at), key.line, ...others.slice(at)];
              expect(yield* check(armored, signers, body)).toStrictEqual({ signer: key.line });
            }),
          ),
      ),
      { ...runs, numRuns: 40 },
    ));

  it.live("any change to the text refuses", () =>
    Effect.gen(function* () {
      // Plant: accept even when Ed25519 verification is false. The changed-text refusal must fail.
      const key = yield* freshKey();
      yield* promised(() =>
        fc.assert(
          fc.asyncProperty(
            fc.string({ unit: "binary", minLength: 1 }),
            fc.nat(),
            fc.string({ unit: "binary", minLength: 1, maxLength: 1 }),
            (body, place, swap) => {
              const chars = [...body];
              const i = place % chars.length;
              const changed = Arr.join([...chars.slice(0, i), swap, ...chars.slice(i + 1)], "");
              fc.pre(Buffer.compare(Buffer.from(utf8(changed)), Buffer.from(utf8(body))) !== 0);

              return Effect.runPromise(
                Effect.gen(function* () {
                  const armored = yield* write(key, body);
                  expect(yield* check(armored, [key.line], changed)).toStrictEqual(refused);
                }),
              );
            },
          ),
          { ...runs, numRuns: 60 },
        ),
      );
    }),
  );

  it("any one changed base64 character that changes the blob refuses", () => {
    // Plant: accept even when Ed25519 verification is false. The changed-blob refusal must fail.
    const lines = Str.split(goodSig, "\n");
    const body = lines.slice(1, -2); // the rows between BEGIN and END
    const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

    return fc.assert(
      fc.asyncProperty(fc.nat(), fc.nat(), fc.constantFrom(...ALPHABET), (row, col, swap) => {
        const r = row % body.length;
        const line = body[r] ?? "";
        const c = col % line.length;
        const changedRow = `${Str.slice(0, c)(line)}${swap}${Str.slice(c + 1)(line)}`;
        const changed = [
          lines[0] ?? "",
          ...Arr.map(body, (x, i) => (i === r ? changedRow : x)),
          ...lines.slice(-2),
        ];
        const armored = Arr.join(changed, "\n");
        fc.pre(Buffer.compare(Buffer.from(unarmor(armored)), Buffer.from(unarmor(goodSig))) !== 0);

        return Effect.runPromise(
          Effect.gen(function* () {
            expect(yield* check(armored, [signer, other, ecdsa])).toStrictEqual(refused);
          }),
        );
      }),
      { ...runs, numRuns: 150 },
    );
  });

  // Bytes that start like a blob, so the parser goes past its first check: a magic, a version,
  // then fields whose lengths may lie, point past the end, or be 2^32 - 1.
  const nearBlob = fc
    .tuple(
      fc.constantFrom(utf8("SSHSIG"), utf8("SSHSIH")),
      fc.constantFrom(0, 1, 2, 0xffffffff),
      fc.array(
        fc.oneof(
          fc.uint8Array({ maxLength: 80 }).map((bytes) => str(bytes)),
          fc.constantFrom("ssh-ed25519", "sha512", "sha256", SPACE, "").map((s) => str(s)),
          fc
            .tuple(
              fc.constantFrom(0, 31, 32, 64, 0x7fffffff, 0xffffffff),
              fc.uint8Array({ maxLength: 8 }),
            )
            .map(([n, bytes]) => join8(u32(n), bytes)),
          fc.constant(good.key).map((k) => str(k)),
        ),
        { maxLength: 7 },
      ),
    )
    .map(([magic, version, fields]) => join8(magic, u32(version), ...fields));

  it.live("total: any armored text or bytes gets an answer, never a failure or a defect", () =>
    Effect.gen(function* () {
      // Plant: return a key on parser failure. The malformed-input refusal must fail.
      const answers = (armored: string) =>
        Effect.runPromise(
          Effect.gen(function* () {
            const exit = yield* Effect.exit(check(armored, [signer, other, ecdsa, "garbage"]));
            expect(Exit.isSuccess(exit)).toBe(true);
            expect(Exit.isSuccess(exit) ? exit.value : undefined).toStrictEqual(refused);
          }),
        );

      yield* promised(() =>
        fc.assert(fc.asyncProperty(fc.string({ unit: "binary" }), answers), {
          ...runs,
          numRuns: 150,
        }),
      );
      yield* promised(() =>
        fc.assert(
          fc.asyncProperty(fc.uint8Array({ maxLength: 300 }), (bytes) => answers(armor(bytes))),
          { ...runs, numRuns: 150 },
        ),
      );
      yield* promised(() =>
        fc.assert(
          fc.asyncProperty(nearBlob, (bytes) => answers(armor(bytes))),
          { ...runs, numRuns: 300 },
        ),
      );
    }),
  );
});

// Plants: changed text, blob fingerprint, namespace, version and signature wrapper.
it("a proof passes the door's SSHSIG check for its text and key only, and the fingerprint is the door's", async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.string(),
      fc.string(),
      fc.uint8Array({ minLength: 32, maxLength: 32 }),
      (text, other, seed) =>
        Effect.runPromise(
          Effect.gen(function* () {
            const key = yield* SshsigTest.identity;
            const stranger = yield* SshsigTest.identity;
            const armored = yield* key.proof(text);

            expect(
              yield* checkSshsig({ text, armored, space: SPACE, signers: [key.line] }),
            ).toEqual({
              signer: key.line,
            });
            expect(
              yield* checkSshsig({ text, armored, space: SPACE, signers: [stranger.line] }),
            ).toEqual({
              reason: "bad_signature",
            });

            if (other !== text) {
              expect(
                yield* checkSshsig({ text: other, armored, space: SPACE, signers: [key.line] }),
              ).toEqual({
                reason: "bad_signature",
              });
            }

            const raw = Base64Url.decode(key.raw);
            expect(raw._tag).toBe("Success");

            if (raw._tag === "Success") {
              expect(key.fingerprint).toBe(yield* PublicKey.fingerprint(raw.success));
              expect(key.line).toBe(yield* PublicKey.line(raw.success));
            }

            // ssh-keygen's fingerprint is over the whole blob the key line carries, not the 32 raw bytes.
            const blob = yield* Effect.fromResult(
              Base64.decode(Str.slice("ssh-ed25519 ".length)(key.line)),
            );
            const hashed = yield* Digest.Digest.use((digest) => digest.digest(Digest.sha256, blob));
            expect(key.sshFingerprint).toBe(
              `SHA256:${Str.replace(/=+$/, "")(Base64.encode(hashed))}`,
            );
            expect(key.sshFingerprint).not.toBe(key.fingerprint);

            // A known seed gives the same identity each time, so a saved key keeps its name.
            const bytes = seed;
            const once = yield* SshsigTest.identityFrom(bytes);
            const again = yield* SshsigTest.identityFrom(bytes);
            expect([again.raw, again.line, again.fingerprint, again.sshFingerprint]).toEqual([
              once.raw,
              once.line,
              once.fingerprint,
              once.sshFingerprint,
            ]);
          }).pipe(Effect.provide(Digest.layerWebCrypto)),
        ),
    ),
    { seed: SEED, numRuns: 100 },
  );
});
