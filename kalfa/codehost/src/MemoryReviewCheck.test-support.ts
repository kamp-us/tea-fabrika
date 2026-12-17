import { Result } from "effect";

import * as MemoryHost from "./MemoryHost.ts";
import type { ReviewCheckSeed } from "./ReviewCheckTest.test-support.ts";

export const holdReviewCheckSeed = (seed: ReviewCheckSeed): MemoryHost.Host => {
  const requests = seed.changeRequests.reduce(
    (host, row) => Result.getOrThrow(MemoryHost.add(host, row)),
    MemoryHost.empty,
  );
  return seed.commits.reduce(
    (host, { repository, commit }) =>
      Result.getOrThrow(
        MemoryHost.hold(host, repository, commit, {
          files: new Map(),
          message: "seed",
          parents: [],
        }),
      ),
    requests,
  );
};
