// V13, the host's half: the only check that the review's host can read or write is `review`, and only a saved verdict makes one.
import { NodeCrypto } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Check, CodeHost, Read } from "@kalfa/codehost";
import { BranchSettings, MayCheck, mayCheck } from "@kalfa/os";
import { runsFor } from "@kalfa/quality/vitest";
import { Context, Effect, Option, Schema } from "effect";

import { world } from "./ChangeReads.test-support.ts";
import { ReviewHost } from "./LocalHosts.ts";
import { repository } from "./Merges.test-support.ts";
import { basis, texts, turn } from "./ReviewRows.test-support.ts";
import { endOf, Reviews } from "./ReviewRows.ts";
import { project } from "./Tracker.test-support.ts";

const row = Schema.decodeUnknownSync(BranchSettings.relationship(repository))({
  subject: "program:fabrika/review",
  relation: "checker",
  object: `checks:${repository}`,
});
const ends = {
  approved: { _tag: "approved" },
  changes: { _tag: "changes", notes: ["Too cold.", "No cup."] },
} as const;

// Plants: post under a name that the verdict brings; post without the summary; give back the first check of the commit.
it.effect.prop(
  "V13 a verdict is published whole as the check `review` of its own commit, beside the commit's other checks",
  { end: Schema.Literals(["approved", "changes"]), twice: Schema.Boolean },
  ({ end, twice }) =>
    Effect.gen(function* () {
      const w = yield* world;
      const [commit, other] = [yield* w.commit("work/1"), yield* w.commit("work/1")];
      const host = Context.get(w.local, CodeHost.CodeHost);
      const review = ReviewHost.over(repository, {
        host,
        poster: Context.get(w.local, CodeHost.PostCheckWriter),
      });
      const asked = turn("first", { basis: { ...basis, commit } });
      const verdict = yield* w.db.ledger
        .transaction((tx) => {
          for (const each of [asked, endOf(asked, ends[end])])
            w.db.host.reviews.save(tx, project, each);
          return { found: Reviews.read(tx, project) };
        })
        .pipe(
          Effect.flatMap(({ found }) => Effect.fromResult(found)),
          Effect.flatMap((reviews) =>
            Effect.fromOption(Option.fromUndefinedOr(reviews.verdictOf(asked))),
          ),
        );
      expect(yield* review.look(commit)).toEqual(Option.none());
      const proof = Option.getOrThrow(mayCheck([row], "/packs/fabrika/review", repository));
      for (let n = 0; n < (twice ? 2 : 1); n++)
        yield* review.publish(verdict).pipe(MayCheck.provide(proof));
      const { state, summary } = texts[end];
      const shown = { state, summary: summary.replace(basis.commit, commit) };
      expect(Option.getOrThrow(yield* review.look(commit))).toMatchObject({
        name: "review",
        ...shown,
      });
      const checks = Effect.fnUntraced(function* (of: typeof commit) {
        const found = yield* host.get(Read.Read.checks(repository, of));
        return found.checks.map(({ name, state }) => [name, state]);
      });
      const ci = [Check.CheckName.make("ci"), "Passed"];
      expect(yield* checks(commit)).toEqual([ci, ["review", state]]);
      expect(yield* checks(other)).toEqual([ci]);
    }).pipe(Effect.scoped, Effect.provide(NodeCrypto.layer)),
  { arbitrary: { seed: 3842, runs: runsFor({ fast: 4, full: 12 }) } },
);
