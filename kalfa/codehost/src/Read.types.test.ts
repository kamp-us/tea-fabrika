import { expectTypeOf, it } from "@effect/vitest";
import type { CommitId } from "@kalfa/git/CommitId";
import { Effect } from "effect";
import type * as ChangeRequest from "./ChangeRequest.ts";
import type * as Check from "./Check.ts";
import type * as CodeHost from "./CodeHost.ts";
import type * as Errors from "./Errors.ts";
import * as Read from "./Read.ts";
import type * as RepositoryPath from "./RepositoryPath.ts";
import type * as Review from "./Review.ts";

const reviewCheckTypes = (
  id: ChangeRequest.ChangeRequestId,
  repository: RepositoryPath.RepositoryPath,
  host: CodeHost.CodeHost["Service"],
  commit: CommitId,
  review: Review.Review,
  check: Check.Check,
  reads: Read.Reads,
) => {
  expectTypeOf(host.get(Read.Read.reviews(id))).toEqualTypeOf<Effect.Effect<Review.ReviewList, Errors.ReadError>>();
  expectTypeOf(host.get(Read.Read.checks(repository, commit))).toEqualTypeOf<
    Effect.Effect<Check.CheckSet, Errors.ReadError>
  >();
  return [
    // @ts-expect-error a review read takes a full change id
    Read.Read.reviews(repository),
    // @ts-expect-error a check read takes a repository, not a change id
    Read.Read.checks(id, commit),
    // @ts-expect-error the commit is required
    Read.Read.checks(repository),
    // @ts-expect-error raw text is not a commit id
    Read.Read.checks(repository, "a".repeat(40)),
    // @ts-expect-error checks are not reviews
    { ...reads, reviews: () => Effect.succeed([check]) } satisfies Read.Reads,
    // @ts-expect-error reviews are not checks
    { ...reads, checks: () => Effect.succeed([review]) } satisfies Read.Reads,
    // @ts-expect-error new adapter slots are required
    { changeRequest: reads.changeRequest, changeRequests: reads.changeRequests } satisfies Read.Reads,
  ];
};

it("type: reviews and checks dispatch with their exact targets, slots and distinct answers", () => {
  expectTypeOf(reviewCheckTypes).toBeFunction();
});
