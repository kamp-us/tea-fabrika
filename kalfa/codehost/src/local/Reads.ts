/**
 * The local host's reads: change requests over the store and Git's patch sets, reviews and checks in the order they were set, and
 * the patch set read and the ref rule read.
 *
 * **Details**
 *
 * Every read of a live change request catches it up first, so its newest commit is its current patch set's and a branch moved with
 * plain Git is recorded by the next read. A repository the host does not hold, a change request it does not hold for its reviews, and a
 * commit it does not hold for its checks are `HostRefused` with `missing`. The local host keeps none of the host settings, so their read
 * is `HostRefused` with `denied`: it never guesses. It holds no issues: their reads answer none and the empty list, which is true.
 */
import type * as Ref from "@kalfa/git/Ref";
import { Array as Arr, Effect, Option } from "effect";

import type * as ChangeRequest from "../ChangeRequest.ts";
import { HostRefused, HostUnavailable, HostUnreadable } from "../Errors.ts";
import type * as Read from "../Read.ts";
import type { RepositoryPath } from "../RepositoryPath.ts";
import { catchUp } from "./PatchSets.ts";
import { changeOf, type Row } from "./Store.ts";
import { type Held, repositoryOf } from "./Writes.ts";

/** The reads of a local host, and its patch set read. */
export const reads = (held: Held) => {
  /** A stored change request's patch sets, caught up when it is live: never none, since an open records patch set 1. */
  const setsOf = Effect.fnUntraced(function* (row: Row) {
    const git = yield* repositoryOf(held, row.id.repository);
    const { sets } = yield* catchUp(git, row);

    return Arr.isReadonlyArrayNonEmpty(sets) ? sets : yield* new HostUnreadable({});
  });

  const changeRequestOf = (row: Row) =>
    Effect.map(setsOf(row), (sets) => changeOf(row, Arr.lastNonEmpty(sets).commit));

  const changeRequests = Effect.fnUntraced(function* (
    repository: ChangeRequest.ChangeRequestId["repository"],
  ) {
    yield* repositoryOf(held, repository);

    return yield* Effect.forEach(yield* held.store.changes(repository), changeRequestOf);
  });

  const found: Read.Reads = {
    hostSettings: () => Effect.fail(new HostRefused({ reason: "denied" })),
    changeRequest: Effect.fnUntraced(function* (id) {
      yield* repositoryOf(held, id.repository);
      const row = yield* held.store.change(id);

      return Option.isNone(row) ? Option.none() : Option.some(yield* changeRequestOf(row.value));
    }),
    changeRequests: (repository, filter) =>
      Effect.map(changeRequests(repository), (each) => each.filter((one) => filter.matches(one))),
    reviews: Effect.fnUntraced(function* (id) {
      yield* repositoryOf(held, id.repository);

      if (Option.isNone(yield* held.store.change(id))) {
        return yield* new HostRefused({ reason: "missing" });
      }

      return yield* held.store.reviews(id);
    }),
    checks: Effect.fnUntraced(function* (repository, commit) {
      const git = yield* repositoryOf(held, repository);

      yield* git.readCommit(commit).pipe(
        Effect.catchTags({
          NoSuchCommit: () => Effect.fail(new HostRefused({ reason: "missing" })),
          TooLarge: () => Effect.void,
          UnreadableCommit: () => Effect.void,
          GitUnavailable: () => Effect.fail(new HostUnavailable({})),
          TimedOut: () => Effect.fail(new HostUnavailable({})),
        }),
      );

      return yield* held.store.checks(repository, commit);
    }),
    closingIssues: (repository, filter) =>
      Effect.map(changeRequests(repository), (each) =>
        each
          .filter((one) => filter.matches(one))
          .map((changeRequest) => ({ changeRequest, issues: [] })),
      ),
    issue: () => Effect.succeedNone,
    issues: () => Effect.succeed([]),
    issueComments: () => Effect.succeed([]),
  };

  /** A change request's patch sets, oldest first, or none when the host has no such change request. */
  const patchSets = Effect.fnUntraced(function* (id: ChangeRequest.ChangeRequestId) {
    yield* repositoryOf(held, id.repository);
    const row = yield* held.store.change(id);

    return Option.isNone(row) ? Option.none() : Option.some(yield* setsOf(row.value));
  });

  /** The host's rule for a target branch, or none. */
  const rule = Effect.fnUntraced(function* (repository: RepositoryPath, target: Ref.BranchName) {
    yield* repositoryOf(held, repository);

    return yield* held.store.rule(repository, target);
  });

  /** What a request to add a review asked for, or none. */
  const saved = (request: string) =>
    Effect.map(
      held.store.reviewRequest(request),
      Option.map(({ change, review }) => ({ change, review })),
    );

  return { reads: found, patchSets, rule, saved };
};
