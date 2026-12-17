// R16 on the journal on the ledger: a process name started again begins with nothing. It runs in memory on every pull request, on
// `@kalfa/ledger/memory`, through the stand-in of `JournalLedger.test-support.ts`. Its twin on the keyed stand-in journal is in `Process.test.ts`.
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { journalOn, memoryLedger } from "./JournalLedger.test-support.ts";
import { between, goodNames, reuseName, SEED } from "./Process.test-support.ts";

// R16. Plant: open a child's journal under its process name alone, and the count line is red: the second process reads the first one's stream
// and counts on from it.
it.effect.prop(
  "R16 property: a reused name starts with nothing on the Ledger: a `tracker` started under a drawn name, poked a drawn number of times and ended, then started again under the same name and poked once, counts 1, with a new pid, on the journal on the memory Ledger",
  { drawn: goodNames, pokes: between(1, 3) },
  ({ drawn, pokes }) =>
    Effect.gen(function* () {
      const seen = yield* reuseName(journalOn(yield* memoryLedger()), drawn, pokes);

      expect(seen.first, "the first process counts 1, 2, and on").toEqual(
        Array.from({ length: pokes }, (_, index) => index + 1),
      );
      expect(seen.again, "the second process starts with nothing: it counts 1").toEqual([1]);
      expect(seen.newPid, "a new pid").toBe(true);
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 30, seed: SEED } },
);
