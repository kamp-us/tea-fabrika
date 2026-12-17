import { readFileSync } from "node:fs";

import { Schema } from "effect";
import { expect, it } from "vitest";

// Today's CI, serving both versions. Law 8 of .kalfa/quests/stryker-dry-run-PLAN.md (ticket 2696): mutants.ts asks
// Stryker's instrumenter for mutants with Stryker's defaults for the options that change which mutants exist. This law
// reads the root's Stryker config, a file no package owns, so it is a repo test: it reruns whenever the config changes.

const Config = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown));

it("law 8: stryker.config.json sets no option that changes which mutants exist", () => {
  const config = Schema.decodeUnknownSync(Config)(
    readFileSync(new URL("../../stryker.config.json", import.meta.url), "utf8"),
  );

  for (const option of ["mutate", "mutator", "ignorers"]) {
    expect(
      Object.hasOwn(config, option),
      `stryker.config.json sets "${option}": .github/ci/mutants.ts asks the instrumenter with Stryker's defaults, so it must use the same value first, or it drops files Stryker would mutate`,
    ).toBe(false);
  }
});
