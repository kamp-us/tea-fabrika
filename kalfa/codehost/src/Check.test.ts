import { expect, it } from "@effect/vitest";
import { Result, Schema } from "effect";

import { SEED } from "./CodeHost.test-support.ts";
import { Check } from "./index.ts";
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
