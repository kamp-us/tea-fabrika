import { expectTypeOf, it } from "@effect/vitest";
import type { CommitId } from "@kalfa/git/CommitId";
import { type DateTime, type Duration, Effect, type Option, type Scope, Stream } from "effect";

import type * as ChangeRequest from "./ChangeRequest.ts";
import type * as Check from "./Check.ts";
import * as CodeHost from "./CodeHost.ts";
import * as Comment from "./Comment.ts";
import type * as Errors from "./Errors.ts";
import type { HostSettings } from "./HostSettings.ts";
import * as Issue from "./Issue.ts";
import * as Read from "./Read.ts";
import type * as RepositoryPath from "./RepositoryPath.ts";
import type * as Review from "./Review.ts";
import * as Write from "./Write.ts";

const reviewCheckTypes = (
  id: ChangeRequest.ChangeRequestId,
  repository: RepositoryPath.RepositoryPath,
  host: CodeHost.CodeHost["Service"],
  commit: CommitId,
  review: Review.Review,
  check: Check.Check,
  reads: Read.Reads,
) => {
  expectTypeOf(host.get(Read.Read.reviews(id))).toEqualTypeOf<
    Effect.Effect<Review.ReviewList, Errors.ReadError>
  >();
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
    {
      changeRequest: reads.changeRequest,
      changeRequests: reads.changeRequests,
      // @ts-expect-error new adapter slots are required
    } satisfies Read.Reads,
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
  expectTypeOf(reads.hostSettings(repository)).toEqualTypeOf<
    Effect.Effect<HostSettings, Errors.ReadError>
  >();
  expectTypeOf(read.from(reads, most)).toEqualTypeOf<
    Effect.Effect<HostSettings, Errors.ReadError>
  >();
  const { hostSettings, ...legacy } = reads;
  return [
    hostSettings,
    // @ts-expect-error all adapters must provide the settings slot
    legacy satisfies Read.Reads,
    // @ts-expect-error settings never use a paged/list slot
    { ...reads, hostSettings: () => Effect.succeed([]) } satisfies Read.Reads,
    {
      name: read.name,
      attributes: read.attributes,
      from: read.from,
      // @ts-expect-error the settings read cannot be made by hand
    } satisfies Read.Read<HostSettings>,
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

// IV4. Plant: `Read.issues` gives a list; one `Issue` class with optional close fields.
const issueTypes = (
  id: Issue.IssueId,
  repository: RepositoryPath.RepositoryPath,
  host: CodeHost.CodeHost["Service"],
  filter: Issue.Filter,
  at: DateTime.Utc,
  open: ConstructorParameters<typeof Issue.Open>[0],
) => {
  expectTypeOf(host.get(Read.Read.issues(repository, filter))).toEqualTypeOf<
    Effect.Effect<Issue.Page, Errors.ReadError>
  >();
  expectTypeOf(host.get(Read.Read.issue(id))).toEqualTypeOf<
    Effect.Effect<Option.Option<Issue.Issue>, Errors.ReadError>
  >();
  expectTypeOf(Read.Read.issues(repository, filter)).not.toExtend<
    Read.Read<ReadonlyArray<Issue.Issue>>
  >();
  return [
    // @ts-expect-error a page read is no list read
    Read.Read.issues(repository, filter) satisfies Read.Read<ReadonlyArray<Issue.Issue>>,
    // @ts-expect-error an open issue holds no reason it was closed
    new Issue.Open({ ...open, closedAs: "Completed" }),
    // @ts-expect-error an open issue holds no close time
    new Issue.Open({ ...open, closedAt: at }),
    // @ts-expect-error a closed issue holds why it was closed
    new Issue.Closed({ ...open, closedAt: at }),
    // @ts-expect-error a closed issue holds when it was closed
    new Issue.Closed({ ...open, closedAs: "Duplicate" }),
  ];
};

it("IV4 type: an issue read gives a page, never a list, and only a closed issue holds why and when it was closed", () => {
  expectTypeOf(issueTypes).toBeFunction();
});

// CV4. Plant: the comment write answers the full `Comment`; `updatedSince` made optional.
const issueCommentTypes = (
  repository: RepositoryPath.RepositoryPath,
  host: CodeHost.CodeHost["Service"],
  writer: CodeHost.CommentWriter["Service"],
  filter: Comment.Filter,
  on: Comment.Target,
  text: Comment.Text,
  issue: Issue.IssueNumber,
  posted: Comment.Posted,
  change: ChangeRequest.ChangeNumber,
) => {
  expectTypeOf(host.get(Read.Read.issueComments(repository, filter))).toEqualTypeOf<
    Effect.Effect<Comment.Page, Errors.ReadError>
  >();
  expectTypeOf(Read.Read.issueComments(repository, filter)).not.toExtend<
    Read.Read<ReadonlyArray<Comment.Comment>>
  >();
  expectTypeOf(writer.write(Write.Write.comment(on, text))).toEqualTypeOf<
    Effect.Effect<Comment.Posted, Errors.HostUnreadable | Errors.WriteError>
  >();
  expectTypeOf<Comment.Posted>().not.toExtend<Comment.Comment>();
  return [
    // @ts-expect-error a posted comment is not the whole comment a read gives
    posted satisfies Comment.Comment,
    // @ts-expect-error a comment read starts somewhere: updatedSince is required
    new Comment.Filter({ issue }),
    // @ts-expect-error a comment read names an issue by number, never a change request's
    new Comment.Filter({ issue: change, updatedSince: filter.updatedSince }),
  ];
};

it("CV4 type: a comment read gives a page, never a list; the comment write answers Comment.Posted, which is not a Comment; a filter with no updatedSince does not compile", () => {
  expectTypeOf(issueCommentTypes).toBeFunction();
});

// K1, its type half. Plant: make the members of `Wakes` optional (the line leaving one out compiles, so its `@ts-expect-error` is
// unused); let `Watching.Polled` take a `Partial<Wakes>` (its line compiles).
const wakeTypes = (
  wakes: Read.Wakes,
  wake: Read.Wake,
  every: Duration.Duration,
  repository: RepositoryPath.RepositoryPath,
  commit: CommitId,
  id: ChangeRequest.ChangeRequestId,
  byRepository: (repository: RepositoryPath.RepositoryPath) => Read.Wake,
  byChange: (id: ChangeRequest.ChangeRequestId) => Read.Wake,
) => {
  expectTypeOf(Read.Read.checks(repository, commit).wake(wakes)).toEqualTypeOf<Read.Wake>();
  expectTypeOf(wake).toEqualTypeOf<Effect.Effect<Stream.Stream<void>, never, Scope.Scope>>();
  expectTypeOf(CodeHost.Watching.Polled(every, wakes)).toEqualTypeOf<CodeHost.Watching>();
  const { checks, ...partial } = wakes;
  return [
    checks,
    // @ts-expect-error every kind of read says what wakes it
    partial satisfies Read.Wakes,
    // @ts-expect-error a watch is woken by a whole Wakes, never part of one
    CodeHost.Watching.Polled(every, partial),
    // @ts-expect-error a review read is woken by its change request, not its repository
    { ...wakes, reviews: byRepository } satisfies Read.Wakes,
    // @ts-expect-error a check read is woken by its repository and commit, not a change request
    { ...wakes, checks: byChange } satisfies Read.Wakes,
    // @ts-expect-error a sign is a Stream of nothing, not an answer
    { ...wakes, changeRequest: () => Effect.succeed(Stream.make(id)) } satisfies Read.Wakes,
  ];
};

it("K1 type: every kind of read must say what wakes it, a read's wake gives a Wake, and Polled takes only a whole Wakes", () => {
  expectTypeOf(wakeTypes).toBeFunction();
});
