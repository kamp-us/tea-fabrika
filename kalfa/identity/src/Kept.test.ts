// K1, kept values: a kept change round-trips through its one text with any whole time from 0 to 2^53 - 1, and a time below 0, not whole or not a number is
// refused, by the constructor and by the text. It runs in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Effect, Result, Schema } from "effect";
import { contextFor, createdSigned, sceneTexture } from "./History.test-support.ts";
import * as Kept from "./Kept.ts";
import { between, SEED } from "./Keys.test-support.ts";
import * as Signed from "./Signed.ts";

const encode = Schema.encodeSync(Kept.Json);

const decode = Schema.decodeUnknownResult(Kept.Json);

/** Whether a constructor call throws. */
const throws = (make: () => unknown): boolean => {
  try {
    make();

    return false;
  } catch {
    return true;
  }
};

// K1. Plant: drop the integer check (1.5 is taken).
it.effect.prop(
  "K1 kept values: every whole time from 0 to 2^53 - 1 round-trips through Kept.Json with the signed change byte for byte, and -1, 1.5 and NaN are refused by the constructor and by the text",
  { scene: sceneTexture, keptAt: between(0, Number.MAX_SAFE_INTEGER) },
  ({ scene, keptAt }) =>
    Effect.sync(() => {
      const signed = createdSigned(contextFor(scene));

      for (const at of [keptAt, 0, Number.MAX_SAFE_INTEGER]) {
        const text = encode(new Kept.Kept({ signed, keptAt: at }));
        const read = decode(text);

        expect(
          Result.isSuccess(read)
            ? { keptAt: read.success.keptAt, signed: Schema.encodeSync(Signed.Json)(read.success.signed) }
            : read.failure,
          `${at} round-trips`,
        ).toEqual({ keptAt: at, signed: Schema.encodeSync(Signed.Json)(signed) });
      }

      const valid = encode(new Kept.Kept({ signed, keptAt: 7 }));

      for (const bad of [-1, 1.5, Number.NaN]) {
        expect(
          throws(() => new Kept.Kept({ signed, keptAt: bad })),
          `${bad}: the constructor refuses it`,
        ).toBe(true);
        expect(
          Result.isFailure(decode(valid.replace('"keptAt":7', `"keptAt":${String(bad)}`))),
          `${bad}: the text is refused`,
        ).toBe(true);
      }
    }),
  { arbitrary: { runs: 50, seed: SEED } },
);
