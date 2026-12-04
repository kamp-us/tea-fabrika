import { expectTypeOf, it } from "@effect/vitest";
import type { CommitId } from "@kalfa/git/CommitId";
import { Effect } from "effect";
import type * as ChangeRequest from "./ChangeRequest.ts";
import type * as Check from "./Check.ts";
import type * as CodeHost from "./CodeHost.ts";
import type * as Errors from "./Errors.ts";
import type { HostSettings } from "./HostSettings.ts";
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

const hostSettingsTypes = (
  repository: RepositoryPath.RepositoryPath,
  reads: Read.Reads,
  most: Parameters<Read.Read<HostSettings>["from"]>[1],
) => {
  const read = Read.Read.hostSettings(repository);
  expectTypeOf(reads.hostSettings(repository)).toEqualTypeOf<Effect.Effect<HostSettings, Errors.ReadError>>();
  expectTypeOf(read.from(reads, most)).toEqualTypeOf<Effect.Effect<HostSettings, Errors.ReadError>>();
  const { hostSettings, ...legacy } = reads;
  return [
    hostSettings,
    // @ts-expect-error all adapters must provide the settings slot
    legacy satisfies Read.Reads,
    // @ts-expect-error settings never use a paged/list slot
    { ...reads, hostSettings: () => Effect.succeed([]) } satisfies Read.Reads,
    // @ts-expect-error the settings read cannot be made by hand
    { name: read.name, attributes: read.attributes, from: read.from } satisfies Read.Read<HostSettings>,
  ];
};

it("HS7 type: host settings is a required named adapter slot with one sealed answer", () => {
  expectTypeOf(hostSettingsTypes).toBeFunction();
});

const closingTypes = (
  repository: RepositoryPath.RepositoryPath,
  filter: ChangeRequest.Filter,
  host: CodeHost.CodeHost["Service"],
  changeRequest: ChangeRequest.ChangeRequest,
  closing: ChangeRequest.ClosingIssues,
  reads: Read.Reads,
) => {
  expectTypeOf(Read.Read.closingIssues(repository, filter)).toEqualTypeOf<
    Read.Read<ReadonlyArray<ChangeRequest.ClosingIssues>>
  >();
  expectTypeOf(host.get(Read.Read.closingIssues(repository, filter))).toEqualTypeOf<
    Effect.Effect<ReadonlyArray<ChangeRequest.ClosingIssues>, Errors.ReadError>
  >();
  expectTypeOf(closing).not.toHaveProperty("title");
  expectTypeOf(closing).not.toHaveProperty("source");
  expectTypeOf(closing).not.toHaveProperty("_tag");
  return [
    // @ts-expect-error a change request is not what it closes
    changeRequest satisfies ChangeRequest.ClosingIssues,
    // @ts-expect-error the filter is required
    Read.Read.closingIssues(repository),
    // @ts-expect-error a closing read takes a repository, not a change id
    Read.Read.closingIssues(closing.id, filter),
    // @ts-expect-error the adapter answers a change request with its issues, not a bare list of issues
    { ...reads, closingIssues: () => Effect.succeed([closing.issues]) } satisfies Read.Reads,
  ];
};

it("CV4 type: the closing read answers ClosingIssues, which is not a change request and holds no title, source or state", () => {
  expectTypeOf(closingTypes).toBeFunction();
});
