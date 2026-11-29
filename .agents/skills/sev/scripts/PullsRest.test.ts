// Today's lead tooling. How PullsRest reads GitHub's REST list of pull requests; nothing here
// starts gh. REST has no merged state, so a closed pull request with a merge time is the merged one.
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import * as PullsRest from "./PullsRest.ts";

const row = (number: number, state: "open" | "closed", merged: string | null, draft?: boolean) => ({
  number,
  state,
  merged_at: merged,
  head: { ref: `fabrikalfa/b-${number}`, sha: String(number).padStart(40, "0") },
  title: "unread",
  ...(draft === undefined ? {} : { draft }),
});

describe("pullsIn", () => {
  it.effect("format: open, closed and merged read as the lead's three states, with the head branch and sha", () =>
    Effect.gen(function* () {
      const body = JSON.stringify([
        row(1, "open", null, true),
        row(2, "closed", null),
        row(3, "closed", "2026-11-29T01:00:00Z"),
      ]);

      expect(yield* PullsRest.pullsIn(body)).toEqual([
        { number: 1, head: "fabrikalfa/b-1", oid: "1".padStart(40, "0"), state: "OPEN", draft: true },
        { number: 2, head: "fabrikalfa/b-2", oid: "2".padStart(40, "0"), state: "CLOSED", draft: false },
        { number: 3, head: "fabrikalfa/b-3", oid: "3".padStart(40, "0"), state: "MERGED", draft: false },
      ]);
    }),
  );

  it.effect("format: it fails on a shape it does not read", () =>
    Effect.gen(function* () {
      expect((yield* Effect.flip(PullsRest.pullsIn('[{"number":1}]')))._tag).toBe("SchemaError");
    }),
  );
});
