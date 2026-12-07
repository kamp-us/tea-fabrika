// P3: the code blocks of the README and of every page under docs/, word for word, so the package's compiler checks that
// they compile. Package.test.ts reads the docs and this file and checks that every block is here, apart from import
// lines, which sit together at the top. Change a block in one and the same block in the other.
// Plant: change `records.list("runbooks")` to `records.list(1)` in the block below, and tsc refuses it.
import { it } from "@effect/vitest";
import { Records } from "@kalfa/records/Records";
import { Effect } from "effect";

// how-to/read-records-in-code.md and reference/Records.md.
const readRecordsInCode = () => {
  const program = Effect.gen(function* () {
    const records = yield* Records;
    const kinds = yield* records.kinds;
    const found = yield* records.list("runbooks");

    return { kinds, found };
  }).pipe(Effect.provide(Records.layer({ version: "0.1.0", repo: "." })));

  return program;
};

it("type: the docs' examples compile", () => {
  // These compile-time laws need tsc, which the lead runs after the build.
  readRecordsInCode satisfies () => Effect.Effect<unknown, unknown, unknown>;
});
