// P34c, fabrika/: the runner quota laws run in five group files, and each group has exactly one of them.
import { readdirSync } from "node:fs";

import * as Arr from "effect/Array";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { describe, expect, expectTypeOf, it } from "vitest";

import * as QuotaRunnerTest from "../runtime/QuotaRunnerTest.ts";
import * as QuotaRunnerTestSupport from "./QuotaRunner.test-support.ts";

// type: G1. An unknown group, a plain string and no group at all do not compile.
expectTypeOf<Parameters<typeof QuotaRunnerTest.suite>[1]>().toEqualTypeOf<
  "charges" | "edge" | "full" | "replay" | "timers"
>();

describe("P34c runner quota groups", () => {
  // G4. The old single file coming back, a misnamed file, a missing file and a group with no file are all red.
  it("G4 every group has exactly one file, and every QuotaRunner test file names a group", () => {
    const files = Arr.filter(
      readdirSync(import.meta.dirname),
      (name) => Str.startsWith("QuotaRunner.")(name) && Str.endsWith(".test.ts")(name),
    );
    const groups = Arr.map(
      files,
      (name) => Schema.decodeUnknownSync(QuotaRunnerTestSupport.File)(name)[1],
    );

    expect(Arr.sort(groups, Str.Order)).toEqual(Arr.sort(QuotaRunnerTest.groups, Str.Order));
  });
});
