/**
 * A question to the host as a value, whose answer has its own type, and the typed functions an adapter fills to answer it.
 *
 * **Details**
 *
 * An adapter fills `Reads`, one typed function for each kind of read: it never switches on a kind and never casts. Each `Read` constructor uses its own function, so every type comes from a signature. A host that can be woken fills `Wakes` the same way: one function for each kind of read, given what the read asks. The core counts each list against the settings' limit before ordering change requests or folding check candidates. Reviews and checks arrive in host order for the exact target asked. An issue read and an issue comment read are never too long: the core cuts each into a page of at most the limit, and says where the next page starts.
 */
import type { CommitId } from "@kalfa/git/CommitId";
import { DateTime, Effect, Option, type Scope, type Stream } from "effect";

import * as ChangeRequest from "./ChangeRequest.ts";
import * as Check from "./Check.ts";
import * as Comment from "./Comment.ts";
import { HostUnreadable, TooMany, type ReadError } from "./Errors.ts";
import type { HostSettings } from "./HostSettings.ts";
import * as Issue from "./Issue.ts";
import type { RepositoryPath } from "./RepositoryPath.ts";
import * as Review from "./Review.ts";
import type * as Settings from "./Settings.ts";

/**
 * The kind of a read, as the span names it.
 *
 * @category models
 */
export type Name =
  | "changeRequest"
  | "changeRequests"
  | "reviews"
  | "checks"
  | "hostSettings"
  | "issue"
  | "issues"
  | "issueComments"
  | "closingIssues";

/**
 * One change request of a closing read, as the adapter answers it: the change request the filter saw, and the issues it closes in host order.
 *
 * @category models
 */
export interface Closing {
  readonly changeRequest: ChangeRequest.ChangeRequest;
  readonly issues: ReadonlyArray<Issue.IssueId>;
}

/**
 * What an adapter fills: one typed function for each kind of read. `most` lets a list read stop paging past `most` and one.
 *
 * @category models
 */
export interface Reads {
  readonly hostSettings: (repository: RepositoryPath) => Effect.Effect<HostSettings, ReadError>;
  readonly changeRequest: (
    id: ChangeRequest.ChangeRequestId,
  ) => Effect.Effect<Option.Option<ChangeRequest.ChangeRequest>, ReadError>;
  readonly changeRequests: (
    repository: RepositoryPath,
    filter: ChangeRequest.Filter,
    most: Settings.Most,
  ) => Effect.Effect<ReadonlyArray<ChangeRequest.ChangeRequest>, ReadError>;
  /** Answered, still-present reviews of this change request, oldest first. */
  readonly reviews: (
    id: ChangeRequest.ChangeRequestId,
    most: Settings.Most,
  ) => Effect.Effect<ReadonlyArray<Review.Review>, ReadError>;
  /** Candidates on this repository commit, oldest first, before folding repeated names. */
  readonly checks: (
    repository: RepositoryPath,
    commit: CommitId,
    most: Settings.Most,
  ) => Effect.Effect<ReadonlyArray<Check.Check>, ReadError>;
  readonly issue: (id: Issue.IssueId) => Effect.Effect<Option.Option<Issue.Issue>, ReadError>;
  /** Issues `filter` passes, oldest update first, at most `most` and one: one past `most` says the page has more. */
  readonly issues: (
    repository: RepositoryPath,
    filter: Issue.Filter,
    most: Settings.Most,
  ) => Effect.Effect<ReadonlyArray<Issue.Issue>, ReadError>;
  /** Comments on the repository's issues that `filter` passes, oldest update first, at most `most` and one: one past `most` says the page has more. */
  readonly issueComments: (
    repository: RepositoryPath,
    filter: Comment.Filter,
    most: Settings.Most,
  ) => Effect.Effect<ReadonlyArray<Comment.Comment>, ReadError>;
  /** Each change request `filter` passes, with what it closes: at most `most + 1` of them, each list cut at `most + 1`. */
  readonly closingIssues: (
    repository: RepositoryPath,
    filter: ChangeRequest.Filter,
    most: Settings.Most,
  ) => Effect.Effect<ReadonlyArray<Closing>, ReadError>;
}

/**
 * Signs that a read's answer may have changed: subscribed once the effect ends, in its scope, one element for each sign. A sign never
 * carries the answer.
 *
 * @category models
 */
export type Wake = Effect.Effect<Stream.Stream<void>, never, Scope.Scope>;

/**
 * What a host that can be woken fills: one function for each kind of read, given what the read asks (never the limit).
 *
 * @category models
 */
export interface Wakes {
  readonly hostSettings: (repository: RepositoryPath) => Wake;
  readonly changeRequest: (id: ChangeRequest.ChangeRequestId) => Wake;
  readonly changeRequests: (repository: RepositoryPath, filter: ChangeRequest.Filter) => Wake;
  readonly reviews: (id: ChangeRequest.ChangeRequestId) => Wake;
  readonly checks: (repository: RepositoryPath, commit: CommitId) => Wake;
  readonly issue: (id: Issue.IssueId) => Wake;
  readonly issues: (repository: RepositoryPath, filter: Issue.Filter) => Wake;
  readonly issueComments: (repository: RepositoryPath, filter: Comment.Filter) => Wake;
  readonly closingIssues: (repository: RepositoryPath, filter: ChangeRequest.Filter) => Wake;
}

const ISSUE_STATE: Readonly<Record<Issue.Issue["_tag"], string>> = {
  Open: "open",
  Closed: "closed",
};

const STATE: Readonly<Record<ChangeRequest.ChangeRequest["_tag"], string>> = {
  Draft: "wip",
  Open: "open",
  Merged: "merged",
  Closed: "closed",
};

/**
 * A question to the host, as a value, whose answer has its own type. Only its own constructors make one.
 *
 * **Details**
 *
 * `name` is the kind of read and `attributes` the span's attributes known before the answer. `from` asks an adapter's `Reads` with the settings' limit and checks the answer; the answer's own span attributes (whether it was found, its state, its count) are written inside it, so they land on the span of `CodeHost.get`.
 *
 * @category models
 */
export class Read<out A> {
  // The functions are `#` members, so no object made by hand can match a `Read`: only the constructors below make one.
  readonly #from: (reads: Reads, most: Settings.Most) => Effect.Effect<A, ReadError>;
  readonly #wake: (wakes: Wakes) => Wake;
  readonly name: Name;
  readonly attributes: Readonly<Record<string, string>>;

  private constructor(
    name: Name,
    attributes: Readonly<Record<string, string>>,
    from: (reads: Reads, most: Settings.Most) => Effect.Effect<A, ReadError>,
    wake: (wakes: Wakes) => Wake,
  ) {
    this.name = name;
    this.attributes = attributes;
    this.#from = from;
    this.#wake = wake;
  }

  /** Asks an adapter's `Reads` with the settings' limit, and checks the answer is about what was asked. */
  from(reads: Reads, most: Settings.Most): Effect.Effect<A, ReadError> {
    return this.#from(reads, most);
  }

  /** The signs that this read's answer may have changed, from a host's `Wakes`. */
  wake(wakes: Wakes): Wake {
    return this.#wake(wakes);
  }

  /** Reads the complete settings for one repository. */
  static hostSettings(repository: RepositoryPath): Read<HostSettings> {
    return new Read(
      "hostSettings",
      { "kalfa.codehost.repository": repository },
      (reads) => reads.hostSettings(repository),
      (wakes) => wakes.hostSettings(repository),
    );
  }

  /** Reads one change request: none when the host has none. An answer for another id fails `HostUnreadable`. */
  static changeRequest(
    id: ChangeRequest.ChangeRequestId,
  ): Read<Option.Option<ChangeRequest.ChangeRequest>> {
    return new Read(
      "changeRequest",
      { "kalfa.codehost.repository": id.repository, "vcs.change.id": String(id.number) },
      (reads) =>
        Effect.gen(function* () {
          const found = yield* reads.changeRequest(id);

          if (Option.isNone(found)) {
            yield* Effect.annotateCurrentSpan({ "kalfa.codehost.found": false });

            return found;
          }

          if (found.value.id.repository !== id.repository || found.value.id.number !== id.number) {
            return yield* new HostUnreadable({});
          }

          yield* Effect.annotateCurrentSpan({
            "kalfa.codehost.found": true,
            "vcs.change.state": STATE[found.value._tag],
          });

          return found;
        }),
      (wakes) => wakes.changeRequest(id),
    );
  }

  /** Reads a repository's change requests that pass the filter, ordered by number. A list past the settings' limit fails `TooMany`, and an item of another repository, or one the filter does not pass, fails `HostUnreadable`. */
  static changeRequests(
    repository: RepositoryPath,
    filter: ChangeRequest.Filter,
  ): Read<ReadonlyArray<ChangeRequest.ChangeRequest>> {
    return new Read(
      "changeRequests",
      { "kalfa.codehost.repository": repository },
      (reads, most) =>
        Effect.gen(function* () {
          const items = yield* reads.changeRequests(repository, filter, most);

          if (items.length > most) {
            return yield* new TooMany({ most });
          }

          if (items.some((each) => each.id.repository !== repository || !filter.matches(each))) {
            return yield* new HostUnreadable({});
          }

          yield* Effect.annotateCurrentSpan({ "kalfa.codehost.count": items.length });

          return items.toSorted((a, b) => a.id.number - b.id.number);
        }),
      (wakes) => wakes.changeRequests(repository, filter),
    );
  }

  /** Reads all surviving answers on this change request, in host order. */
  static reviews(id: ChangeRequest.ChangeRequestId): Read<Review.ReviewList> {
    return new Read(
      "reviews",
      { "kalfa.codehost.repository": id.repository, "vcs.change.id": String(id.number) },
      (reads, most) =>
        Effect.gen(function* () {
          const candidates = yield* reads.reviews(id, most);
          if (candidates.length > most) return yield* new TooMany({ most });

          const reviews = new Review.ReviewList({ reviews: candidates });
          yield* Effect.annotateCurrentSpan({ "kalfa.codehost.count": reviews.reviews.length });
          return reviews;
        }),
      (wakes) => wakes.reviews(id),
    );
  }

  /** Reads the newest check of each exact name on this repository commit. */
  static checks(repository: RepositoryPath, commit: CommitId): Read<Check.CheckSet> {
    return new Read(
      "checks",
      { "kalfa.codehost.repository": repository, "vcs.ref.head.revision": commit },
      (reads, most) =>
        Effect.gen(function* () {
          const candidates = yield* reads.checks(repository, commit, most);
          if (candidates.length > most) return yield* new TooMany({ most });

          const checks = Check.CheckSet.from(candidates);
          yield* Effect.annotateCurrentSpan({ "kalfa.codehost.count": checks.checks.length });
          return checks;
        }),
      (wakes) => wakes.checks(repository, commit),
    );
  }

  /** Reads one issue: none when the host has none here. An answer for another id fails `HostUnreadable`. */
  static issue(id: Issue.IssueId): Read<Option.Option<Issue.Issue>> {
    return new Read(
      "issue",
      { "kalfa.codehost.repository": id.repository, "kalfa.codehost.issue.id": String(id.number) },
      (reads) =>
        Effect.gen(function* () {
          const found = yield* reads.issue(id);

          if (Option.isNone(found)) {
            yield* Effect.annotateCurrentSpan({ "kalfa.codehost.found": false });

            return found;
          }

          if (found.value.id.repository !== id.repository || found.value.id.number !== id.number) {
            return yield* new HostUnreadable({});
          }

          yield* Effect.annotateCurrentSpan({
            "kalfa.codehost.found": true,
            "kalfa.codehost.issue.state": ISSUE_STATE[found.value._tag],
          });

          return found;
        }),
      (wakes) => wakes.issue(id),
    );
  }

  /**
   * Reads one page of a repository's issues that pass the filter, oldest update first, and where the next page starts. It never fails
   * `TooMany`: a longer read is cut at the settings' limit. An issue of another repository, or one the filter does not pass, fails
   * `HostUnreadable`.
   */
  static issues(repository: RepositoryPath, filter: Issue.Filter): Read<Issue.Page> {
    return new Read(
      "issues",
      { "kalfa.codehost.repository": repository },
      (reads, most) =>
        Effect.gen(function* () {
          const items = yield* reads.issues(repository, filter, most);

          if (items.some((each) => each.id.repository !== repository || !filter.matches(each))) {
            return yield* new HostUnreadable({});
          }

          // Stable, so the host's order stands among the issues of one second.
          const sorted = items.toSorted((a, b) => DateTime.Order(a.updatedAt, b.updatedAt));
          const page = Issue.Page.cut(filter.updatedSince, sorted, most);
          yield* Effect.annotateCurrentSpan({
            "kalfa.codehost.count": page.issues.length,
            "kalfa.codehost.more": Option.isSome(page.next),
          });

          return page;
        }),
      (wakes) => wakes.issues(repository, filter),
    );
  }

  /**
   * Reads one page of comments on a repository's issues, or on one issue, oldest update first, and where the next page starts. It never
   * fails `TooMany`: a longer read is cut at the settings' limit. A comment on a change request, of another repository, or one the filter
   * does not pass fails `HostUnreadable`.
   */
  static issueComments(repository: RepositoryPath, filter: Comment.Filter): Read<Comment.Page> {
    return new Read(
      "issueComments",
      {
        "kalfa.codehost.repository": repository,
        ...(filter.issue === undefined ? {} : { "kalfa.codehost.issue.id": String(filter.issue) }),
      },
      (reads, most) =>
        Effect.gen(function* () {
          const items = yield* reads.issueComments(repository, filter, most);

          if (items.some((each) => each.on.id.repository !== repository || !filter.matches(each))) {
            return yield* new HostUnreadable({});
          }

          // Stable, so the host's order stands among the comments of one second.
          const sorted = items.toSorted((a, b) => DateTime.Order(a.updatedAt, b.updatedAt));
          const page = Comment.Page.cut(filter.updatedSince, sorted, most);
          yield* Effect.annotateCurrentSpan({
            "kalfa.codehost.count": page.comments.length,
            "kalfa.codehost.more": Option.isSome(page.next),
          });

          return page;
        }),
      (wakes) => wakes.issueComments(repository, filter),
    );
  }

  /**
   * Reads, for each change request of a repository that the filter passes, the issues it closes, ordered by number. More change requests than the
   * settings' limit, or one closing more issues than it, fails `TooMany`. A change request of another repository, one the filter does not pass, or
   * one answered twice, fails `HostUnreadable`.
   */
  static closingIssues(
    repository: RepositoryPath,
    filter: ChangeRequest.Filter,
  ): Read<ReadonlyArray<ChangeRequest.ClosingIssues>> {
    return new Read(
      "closingIssues",
      { "kalfa.codehost.repository": repository },
      (reads, most) =>
        Effect.gen(function* () {
          const answers = yield* reads.closingIssues(repository, filter, most);

          if (answers.length > most) {
            return yield* new TooMany({ most });
          }

          const numbers = new Set(answers.map((each) => each.changeRequest.id.number));
          if (
            numbers.size !== answers.length ||
            answers.some(
              ({ changeRequest }) =>
                changeRequest.id.repository !== repository || !filter.matches(changeRequest),
            )
          ) {
            return yield* new HostUnreadable({});
          }

          if (answers.some((each) => each.issues.length > most)) {
            return yield* new TooMany({ most });
          }

          const closing = answers
            .map((each) => ChangeRequest.ClosingIssues.of(each.changeRequest.id, each.issues))
            .toSorted((a, b) => a.id.number - b.id.number);
          yield* Effect.annotateCurrentSpan({
            "kalfa.codehost.count": closing.length,
            "kalfa.codehost.issue.count": closing.reduce(
              (sum, each) => sum + each.issues.length,
              0,
            ),
          });

          return closing;
        }),
      (wakes) => wakes.closingIssues(repository, filter),
    );
  }
}
