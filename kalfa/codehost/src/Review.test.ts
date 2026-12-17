import { expect, it } from "@effect/vitest";
import { Result, Schema } from "effect";

import { SEED } from "./CodeHost.test-support.ts";
import { Review } from "./index.ts";
import { plainReviews, reviewCheckScene } from "./ReviewCheck.test-support.ts";

it.prop(
  "Review decodes only answered reviews with a numeric reviewer and reviewed commit",
  { world: reviewCheckScene },
  ({ world }) => {
    const decode = Schema.decodeUnknownResult(Review.Review);
    for (const row of [world.request, world.approval]) {
      const encoded = Schema.encodeSync(Review.Review)(row);
      expect(plainReviews([Result.getOrThrow(decode(encoded))])).toEqual([encoded]);
      const { reviewer, commit, ...tag } = encoded;
      const invalid = [
        { ...encoded, _tag: "Dismissed" },
        { ...encoded, _tag: "Unanswered" },
        { ...encoded, _tag: world.marker },
        { ...tag, commit },
        { ...tag, reviewer },
        { ...encoded, reviewer: { name: reviewer.name } },
        { ...encoded, reviewer: { ...reviewer, id: String(reviewer.id) } },
        { ...encoded, reviewer: { ...reviewer, id: -reviewer.id } },
      ];
      expect(invalid.map((raw) => Result.isFailure(decode(raw)))).toEqual(invalid.map(() => true));
    }
  },
  { arbitrary: { runs: 100, seed: SEED } },
);
