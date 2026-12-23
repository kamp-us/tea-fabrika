import { isDeepStrictEqual } from "node:util";

import { expect, it } from "@effect/vitest";
import { Result, Schema } from "effect";

import { between, SEED } from "./CodeHost.test-support.ts";
import { Check } from "./index.ts";
import { filled, WIDTHS } from "./PostCheck.test-support.ts";
import { check, plainChecks, reviewCheckScene } from "./ReviewCheck.test-support.ts";

it.prop(
  "CheckSet decodes exact-name unique checks and only the four states",
  { world: reviewCheckScene },
  ({ world }) => {
    const decode = Schema.decodeUnknownResult(Check.CheckSet);
    const rows = [
      check(`X ${world.marker}!`, "Passed"),
      check(`x ${world.marker}!`, "Pending"),
      check(` ${world.marker}`, "Failed"),
      check(world.marker, "None"),
    ];
    const checks = plainChecks(rows);
    expect(plainChecks(Result.getOrThrow(decode({ checks })).checks)).toEqual(checks);
    expect(
      Result.isFailure(decode({ checks: [...checks, { name: rows[0]?.name, state: "Failed" }] })),
    ).toBe(true);
    for (const raw of checks) {
      expect(Result.isFailure(decode({ checks: [{ ...raw, state: world.marker }] }))).toBe(true);
    }
  },
  { arbitrary: { runs: 100, seed: SEED } },
);

// V1 of ticket 3842. Plants: count characters in place of bytes; decode a check with the limit of a post; take an empty summary.
it.prop(
  "V1 a post takes a summary of 1 to 60,000 UTF-8 bytes, while a check holds any text with something in it, and one saved without a summary still reads",
  { world: reviewCheckScene, over: between(1, 40_000) },
  ({ world, over }) => {
    const base = { name: world.marker, state: "Passed" as const };
    const reads = (schema: Schema.ConstraintDecoder<unknown>, summary: unknown) => {
      const read = Schema.decodeUnknownResult(schema)({ ...base, summary });
      return (
        Result.isSuccess(read) && isDeepStrictEqual({ ...read.success! }, { ...base, summary })
      );
    };
    for (const width of WIDTHS) {
      for (const bytes of [width, 59_999, 60_000]) {
        const text = filled("", bytes, width);
        expect(reads(Check.CheckPost, text), `a post of ${bytes} bytes, ${width} wide`).toBe(true);
        expect(reads(Check.Check, text), `a check of ${bytes} bytes, ${width} wide`).toBe(true);
      }
      for (const bytes of [60_001, 60_000 + over]) {
        const text = filled("", bytes, width);
        expect(reads(Check.CheckPost, text), `a post of ${bytes} bytes, ${width} wide`).toBe(false);
        expect(reads(Check.Check, text), `a check of ${bytes} bytes, ${width} wide`).toBe(true);
      }
    }
    // Half a character has no bytes of its own, so a host could not give the text back as posted.
    for (const half of ["\ud83d", "a\udc00b"]) expect(reads(Check.CheckPost, half)).toBe(false);
    for (const none of ["", null, 1]) {
      expect(reads(Check.CheckPost, none)).toBe(false);
      expect(reads(Check.Check, none)).toBe(false);
    }
    const old = Schema.decodeUnknownSync(Check.CheckSet)({ checks: [base] });
    expect(plainChecks(old.checks)).toEqual([base]);
  },
  { arbitrary: { runs: 100, seed: SEED } },
);
