// The curve's memory: what `internal/proven.ts` keeps never changes an answer, only how often the curve is asked. The reference is never the memory: a
// plain `verifies`, and a second copy of the fold that asks the curve every time. They run in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Option, Result, Schema } from "effect";
import { vi } from "vitest";

import { flipped, kept, sceneTexture } from "./History.test-support.ts";
import { KeyId, publicKey } from "./Ids.ts";
import * as Curve from "./internal/ed25519.ts";
import { Held } from "./internal/held.ts";
import { isKnownKey, memory, verifiesOnce } from "./internal/proven.ts";
import type { Kept } from "./Kept.ts";
import { between, bytes, pairs, SEED } from "./Keys.test-support.ts";
import { walksFor } from "./Ledger.test-support.ts";
import { linkTexture } from "./Links.test-support.ts";
import { Signed } from "./Signed.ts";

vi.mock("./internal/ed25519.ts", { spy: true });

const verifies = vi.mocked(Curve.verifies);

const isKey = vi.mocked(Curve.isKey);

/** The same fold in a second copy of the package, where every check goes to the curve: the full replay the memory must equal. */
const unremembered = Effect.promise(async () => {
  vi.resetModules();
  vi.doMock("./internal/proven.ts", () => ({
    isKnownKey: Curve.isKey,
    verifiesOnce: Curve.verifies,
  }));

  try {
    return (await import("./internal/held.ts")).Held.empty;
  } finally {
    vi.doUnmock("./internal/proven.ts");
    vi.resetModules();
  }
});

/** Each row's answer and what the project holds after it. A refused row leaves the project as it was. */
const replay = (empty: Held, rows: ReadonlyArray<Kept>) => {
  let held = empty;

  return rows.map((row) => {
    const taken = held.take(row);
    held = Result.isSuccess(taken) ? taken.success : held;

    return {
      answer: Result.isSuccess(taken) ? "ok" : taken.failure.reason,
      project: JSON.stringify(Option.getOrUndefined(held.project)),
      held,
    };
  });
};

const seen = ({ answer, project }: ReturnType<typeof replay>[number]) => ({ answer, project });

const draws = { scene: sceneTexture, draw: linkTexture, at: between(0, 1000), bit: between(0, 7) };

// V1. Plant: leave the message out of the fact; leave the signature out of it; keep a refusal as a good answer.
it.effect.prop(
  "V1 every kind of change folds from memory as a full replay does, row by row, refusals included: whole, with a row missing, with two rows changed over, and with a signature or a body changed",
  draws,
  ({ scene, draw, at, bit }) =>
    Effect.gen(function* () {
      const full = yield* unremembered;

      for (const { name, values } of walksFor(scene, draw, 10)) {
        const index = at % values.length;
        const row = values[index] ?? expect.fail("no row");
        const { signed, keptAt } = row;
        const rest = values.slice(index + 1);
        const cases = {
          whole: [row, ...rest],
          missing: rest,
          swapped: [...rest.slice(0, 1), row, ...rest.slice(1)],
          signature: [kept(flipped(signed, at, bit), keptAt), row, ...rest],
          body: [kept(new Signed({ ...signed, body: `${signed.body} ` }), keptAt), row, ...rest],
        };

        // The memory now holds every good row of this walk. A fold is a value, so each case goes on from the rows before the changed one.
        const warm = replay(Held.empty, values);
        const cold = replay(full, values);
        expect(warm.map(seen), `${name}, the first read`).toEqual(cold.map(seen));
        const from = {
          warm: warm[index - 1]?.held ?? Held.empty,
          cold: cold[index - 1]?.held ?? full,
        };

        for (const [what, rows] of Object.entries(cases)) {
          expect(replay(from.warm, rows).map(seen), `${name}, ${what}`).toEqual(
            replay(from.cold, rows).map(seen),
          );
        }
      }
    }),
  { arbitrary: { runs: 5, seed: SEED } },
);

// V2. Plant: remember a key by its first 31 bytes; leave the key out of the fact; leave the lengths out of it (a byte moved from the signature to the key passes); keep a refusal.
it.effect.prop(
  "V2 a remembered signature is good for its own signature, message and key alone: each changed part, and each byte moved between two parts, is refused as an unremembered check refuses it, and every refusal is checked again",
  { pair: pairs, other: pairs, message: bytes(24), at: between(0, 63), bit: between(0, 7) },
  ({ pair, other, message, at, bit }) =>
    Effect.gen(function* () {
      const signature = yield* pair.sign(message);
      const key = publicKey(pair.key);
      const change = (part: Uint8Array) =>
        part.map((byte, i) => (i === at % part.length ? byte ^ (1 << bit) : byte));
      const join = (...parts: ReadonlyArray<Uint8Array>) =>
        Uint8Array.from(parts.flatMap((part) => [...part]));

      expect(verifiesOnce(signature, message, key), "the good one").toBe(true);
      verifies.mockClear();
      expect(verifiesOnce(signature, message, key), "and again").toBe(true);
      expect(verifies, "from memory").not.toHaveBeenCalled();

      const wrong: ReadonlyArray<readonly [Uint8Array, Uint8Array, Uint8Array]> = [
        [change(signature), message, key],
        [signature, change(message), key],
        [signature, message, change(key)],
        ...(other.key === pair.key ? [] : [[signature, message, publicKey(other.key)] as const]),
        [signature, join(message, message), key],
        [signature.slice(0, 63), message, join(signature.slice(63), key)],
        [join(signature, key.slice(0, 1)), message, key.slice(1)],
        [signature, join(key.slice(31), message), key.slice(0, 31)],
        [signature, message.slice(1), join(key, message.slice(0, 1))],
      ];

      for (const [index, parts] of wrong.entries()) {
        const plain = Curve.verifies(...parts);
        expect(plain, `the unremembered check of ${index}`).toBe(false);

        for (const time of ["first", "second"]) {
          verifies.mockClear();
          expect(verifiesOnce(...parts), `${index}, the ${time} time`).toBe(plain);
          expect(verifies, `${index} is checked the ${time} time`).toHaveBeenCalledTimes(1);
        }
      }

      for (const [index, byte] of key.entries()) {
        const near = Uint8Array.from(key);
        near[index] = byte ^ (1 << bit);
        expect(isKnownKey(near), `a key with byte ${index} changed`).toBe(Curve.isKey(near));
      }

      const long = new Uint8Array(2049).fill(at);
      const longSignature = yield* pair.sign(long);
      verifies.mockClear();
      expect(verifiesOnce(longSignature, long, key)).toBe(true);
      expect(verifiesOnce(longSignature, long, key)).toBe(true);
      expect(verifies, "a long message is not remembered").toHaveBeenCalledTimes(2);
    }),
);

/** Lengths around each part's own, around the longest message remembered, and far past what one call can take as arguments. */
const lengths = Arbitrary.all({
  near: between(0, 130),
  long: between(2040, 2056),
  far: between(200_000, 300_000),
});

// V5. Plant: drop the length check of a key, or of either part in `verifiesOnce` (a RangeError escapes); drop the check that a part is bytes.
it.effect.prop(
  "V5 a key, a signature or a message of any length, or of no bytes at all, gets the plain check's answer and never throws, in a key id's decoding too",
  { pair: pairs, message: bytes(24), length: lengths, fill: between(0, 255) },
  ({ pair, message, length, fill }) =>
    Effect.gen(function* () {
      const signature = yield* pair.sign(message);
      const key = publicKey(pair.key);
      const same = (sig: Uint8Array, text: Uint8Array, by: Uint8Array, what: string) =>
        expect(verifiesOnce(sig, text, by), what).toBe(Curve.verifies(sig, text, by));

      // The good one is remembered first, so a value that only looks like it would find it.
      same(signature, message, key, "the good one");

      for (const size of Object.values(length)) {
        const odd = new Uint8Array(size).fill(fill);
        same(odd, message, key, `a signature of ${size}`);
        same(signature, odd, key, `a message of ${size}`);
        same(signature, message, odd, `a key of ${size}`);
        expect(isKnownKey(odd), `a key point of ${size}`).toBe(Curve.isKey(odd));
        const text = `ed25519:${Buffer.from(odd).toString("base64url")}`;
        const id = Schema.decodeUnknownOption(KeyId)(text, { errors: "all" });
        expect(Option.isSome(id), `a key id of ${size}`).toBe(Curve.isKey(odd));
      }

      // Past the types: a list of the very same numbers is no signature, no message and no key.
      const list = (part: Uint8Array): Uint8Array => Reflect.apply(Array.from, Array, [part]);
      same(list(signature), message, key, "a list for a signature");
      same(signature, list(message), key, "a list for a message");
      same(signature, message, list(key), "a list for a key");
      expect(isKnownKey(list(key)), "a list for a key point").toBe(Curve.isKey(list(key)));
    }),
);

it("V6 scenario: the memory of signatures holds 4,096 and then lets the oldest go", () => {
  // scenario: the one limit the product sets; no drawn input says what it is. The curve is stood in for, since only what is asked counts here.
  const signature = new Uint8Array(64);
  const key = new Uint8Array(32);
  const ask = (n: number) => {
    verifies.mockClear();
    verifiesOnce(signature, Uint8Array.of(n >> 8, n & 255), key);

    return verifies.mock.calls.length;
  };
  verifies.mockReturnValue(true);

  try {
    for (let n = 0; n <= 4096; n++) {
      expect(ask(n), `fact ${n} is new`).toBe(1);
    }

    expect(ask(1), "the oldest of the newest 4,096 is held").toBe(0);
    expect(ask(0), "the one before it is not").toBe(1);
  } finally {
    verifies.mockRestore();
  }
});

// V3. Plant: call `verifies` for either signature in `Project.ts`, or `isKey` in `Ids.ts`.
it.effect.prop(
  "V3 checks grow with new changes, not with reads: once a history of any kind of change is read, reading it again asks the curve nothing",
  { ...draws, reads: between(1, 5) },
  ({ scene, draw, reads }) =>
    Effect.sync(() => {
      for (const { name, values } of walksFor(scene, draw, 10)) {
        const answers = replay(Held.empty, values);
        const good = values.filter((_, index) => answers[index]?.answer === "ok");
        const keys = good.map(({ signed }) => signed.key);
        verifies.mockClear();
        isKey.mockClear();

        for (let read = 0; read < reads; read++) {
          expect(replay(Held.empty, good).every(({ answer }) => answer === "ok")).toBe(true);
          keys.forEach((key) => Schema.decodeSync(KeyId)(key));
        }

        expect(verifies, `${name}: no signature again`).not.toHaveBeenCalled();
        expect(isKey, `${name}: no key again`).not.toHaveBeenCalled();
      }
    }),
  { arbitrary: { runs: 5, seed: SEED } },
);

// V4. Plant: never delete the oldest; keep a refusal; delete the newest.
it.effect.prop(
  "V4 a memory keeps only the newest facts that passed, never more than its limit",
  {
    most: between(1, 5),
    asks: Arbitrary.array(between(0, 9), { minLength: 1, maxLength: 60 }),
  },
  ({ most, asks }) =>
    Effect.sync(() => {
      const passes = memory(most);
      let held: ReadonlyArray<number> = [];

      for (const n of asks) {
        const good = n % 3 !== 0;
        let asked = 0;
        const answered = passes(`${n}`, () => {
          asked += 1;

          return good;
        });

        expect(answered, "the check's own answer").toBe(good);
        expect(asked, "asked only when it is not held").toBe(held.includes(n) ? 0 : 1);
        held = good && !held.includes(n) ? [...held, n].slice(-most) : held;
      }
    }),
);
