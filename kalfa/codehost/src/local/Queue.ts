/**
 * The local host's merge queue: asking for it, reading it, and the host's own merge of its next entry.
 *
 * **Details**
 *
 * The host judges a commit twice, as it adds the entry and as it merges it, each time in one transaction with the rows it judges by, under its
 * own rule and under the terms the ask came with. Git's refs and SQLite's rows share no transaction, so a push can win the instant between
 * the host's look at Git and its row. The entry holds the commit, the merge takes it from there and never from the branch, and merges only
 * while it is the current patch set: such a push leaves an entry that does not merge.
 *
 * A merge makes its commit first, saves it in the entry, then moves the target branch, then saves the change request as merged. The first of
 * those rows is the point of no return. After a crash behind it, the next merge looks whether the target branch holds the commit: if so it
 * finishes, and if not it judges again.
 */
import type { CommitId } from "@kalfa/git/CommitId";
import * as MergeCommit from "@kalfa/git/MergeCommit";
import * as Ref from "@kalfa/git/Ref";
import { Repository } from "@kalfa/git/Repository";
import type { Path } from "@kalfa/git/Tree";
import { Array as Arr, Effect, Equal, Option, Result } from "effect";

import * as ChangeRequest from "../ChangeRequest.ts";
import { CheckSet } from "../Check.ts";
import {
  AlreadyQueued,
  ChangeRequestEnded,
  HostRefused,
  HostUnavailable,
  HostUnreadable,
  NoSuchChangeRequest,
  NotReady,
  WriteMayHaveApplied,
} from "../Errors.ts";
import type { Ask } from "../internal/write.ts";
import * as RefRule from "../RefRule.ts";
import type { RepositoryPath } from "../RepositoryPath.ts";
import { ReviewList } from "../Review.ts";
import { catchUp, headOf } from "./PatchSets.ts";
import { type EntryRow, isLive, type Row, type Rows } from "./Store.ts";
import { authorOf, denied, type Held, hidden, repositoryOf } from "./Writes.ts";

type Git = Repository["Service"];

/** What Git says of a change request: its current patch set, where its target branch is, and the paths a commit changes there. */
interface Look {
  readonly current: Option.Option<CommitId>;
  readonly target: Option.Option<CommitId>;
  readonly paths: Option.Option<ReadonlyArray<Path>>;
}

/** Why an ask adds no entry, as the transaction finds it. */
type Refusal = HostRefused | ChangeRequestEnded | AlreadyQueued | NotReady;

const unavailable = (error: unknown) => Effect.fail(new HostUnavailable(hidden(error)));
const unreadable = (error: unknown) => Effect.fail(new HostUnreadable(hidden(error)));
const mayHave = (error: unknown) => new WriteMayHaveApplied(hidden(error));

const lookAt = Effect.fnUntraced(function* (git: Git, row: Row, commit: CommitId) {
  const { sets } = yield* catchUp(git, row);
  const target = yield* headOf(git, row.target);
  const paths = Option.isNone(target)
    ? Option.none()
    : yield* RefRule.changedPaths({ target: target.value, commit }).pipe(
        Effect.provideService(Repository, git),
        Effect.catchTags({ GitUnavailable: unavailable, TimedOut: unavailable }),
      );

  return { current: Option.map(Arr.last(sets), (set) => set.commit), target, paths };
});

/** What a commit lacks now, by the rows of this transaction: under the host's rule as it is, and under the terms its ask came with. */
const lacking = (
  rows: Rows,
  row: Row,
  look: Look,
  commit: CommitId,
  terms: RefRule.Terms,
): ReadonlyArray<RefRule.Missing> => {
  if (row._tag !== "Open" || !Option.contains(look.current, commit)) {
    return [{ _tag: "commit" }];
  }

  const facts = {
    commit,
    author: row.author,
    reviews: new ReviewList({ reviews: rows.reviews(row.id).map((each) => each.review) }),
    checks: CheckSet.from(rows.checks(row.id.repository, commit)),
    paths: look.paths,
  };

  return Arr.union(
    RefRule.missing({ ...facts, rule: rows.rule(row.id.repository, row.target), ci: [] }),
    RefRule.missing({ ...facts, rule: Option.some(terms.rule), ci: terms.ci }),
  );
};

/** The queue of a local host. */
export const queue = (held: Held) => {
  const enter = Effect.fnUntraced(function* (ask: Ask<"queue">) {
    const { change: id, expected: commit, request, terms } = ask;
    const git = yield* repositoryOf(held, id.repository);
    const found = yield* held.store.change(id).pipe(Effect.mapError(denied));

    if (Option.isNone(found)) {
      return yield* new NoSuchChangeRequest({ id });
    }

    const row = found.value;
    const look = yield* lookAt(git, row, commit).pipe(Effect.mapError(denied));
    const entered = yield* held.store
      .atomically((rows): Result.Result<ChangeRequest.QueueEntry, Refusal> => {
        const first = Option.map(rows.entry(request), (each) => each.entry);

        // The same ask again gets its first entry, whatever became of it. Another ask under its name is a caller's mistake. A refused ask is
        // not saved, so the same one sent again is judged anew.
        if (Option.isSome(first)) {
          return Equal.equals(first.value.change, id) && first.value.commit === commit
            ? Result.succeed(first.value)
            : Result.fail(new HostRefused({ reason: "denied" }));
        }

        const now = Option.getOrElse(rows.change(id), () => row);

        if (!isLive(now)) {
          return Result.fail(new ChangeRequestEnded({ id }));
        }

        const waiting = rows
          .entries(id.repository)
          .find((each) => each._tag !== "Merged" && Equal.equals(each.entry.change, id));

        if (waiting !== undefined) {
          return Result.fail(new AlreadyQueued({ entry: waiting.entry }));
        }

        const missing = lacking(rows, now, look, commit, terms);

        if (Arr.isReadonlyArrayNonEmpty(missing)) {
          return Result.fail(new NotReady({ missing }));
        }

        const entry = new ChangeRequest.QueueEntry({ change: id, commit, request });
        rows.putEntry({ _tag: "Queued", entry, terms });

        return Result.succeed(entry);
      })
      .pipe(Effect.mapError(denied));

    return yield* Effect.fromResult(entered);
  });

  /** The commit that merges an entry into its target branch, or none when the two cannot be merged cleanly. */
  const mergeOf = Effect.fnUntraced(function* (git: Git, entry: EntryRow["entry"], onto: CommitId) {
    return yield* MergeCommit.mergeCommit({
      ours: onto,
      theirs: entry.commit,
      author: yield* authorOf(held.writer),
      message: `Merge change request ${entry.change.number}\n`,
    }).pipe(
      Effect.provideService(Repository, git),
      Effect.map((made) => Option.some(made.id)),
      Effect.catchTags({
        Conflict: () => Effect.succeedNone,
        UnrelatedHistories: () => Effect.succeedNone,
        SeveralMergeBases: () => Effect.succeedNone,
        TooMany: unreadable,
        HistoryTooShort: unreadable,
        NoSuchCommit: unreadable,
        // The tree was just made, and the message is one short line of this file's.
        NoSuchTree: (error) => Effect.die(error),
        NulInMessage: (error) => Effect.die(error),
        TooLargeToWrite: (error) => Effect.die(error),
        GitUnavailable: unavailable,
        TimedOut: unavailable,
      }),
    );
  });

  /** Saves a change request as merged and its entry with it: the target branch holds the commit. */
  const finish = Effect.fnUntraced(function* (
    row: Row,
    { entry, terms }: EntryRow,
    as: CommitId,
    newest: CommitId,
  ) {
    const { _tag, ...fields } = row;

    yield* held.store
      .atomically((rows) => {
        rows.putChange({ ...fields, _tag: "Merged", mergedAs: as });
        rows.putEntry({ _tag: "Merged", entry, terms, as });
      })
      .pipe(Effect.mapError(mayHave));

    return Option.some(new ChangeRequest.Merged({ ...fields, newest, mergedAs: as }));
  });

  /** Merges one waiting entry, or nothing when it may not merge now or another merge got there first. */
  const mergeEntry = Effect.fnUntraced(function* (git: Git, waiting: EntryRow) {
    const { entry, terms } = waiting;
    const row = yield* Effect.flatMap(
      held.store.change(entry.change),
      Option.match({
        onNone: () => Effect.fail(new HostUnreadable({})),
        onSome: Effect.succeed,
      }),
    );
    const look = yield* lookAt(git, row, entry.commit);
    const newest = Option.getOrElse(look.current, () => entry.commit);

    if (Option.isNone(look.target)) {
      return Option.none();
    }

    const onto = look.target.value;

    if (waiting._tag === "Merging") {
      const landed = yield* git.isAncestor(waiting.as, onto).pipe(
        Effect.catchTags({
          NoSuchCommit: unreadable,
          HistoryTooShort: unreadable,
          GitUnavailable: unavailable,
          TimedOut: unavailable,
        }),
      );

      if (landed) {
        return yield* finish(row, waiting, waiting.as, newest);
      }
    }

    const allows = (rows: Rows) => lacking(rows, row, look, entry.commit, terms).length === 0;

    // An entry held back makes no commit, however often the host looks at it.
    if (!(yield* held.store.atomically(allows))) {
      return Option.none();
    }

    // A commit already made on this very target is used again, so two merges at once can land only one.
    const made =
      waiting._tag === "Merging" && waiting.onto === onto
        ? Option.some(waiting.as)
        : yield* mergeOf(git, entry, onto);

    if (Option.isNone(made)) {
      return Option.none();
    }

    const as = made.value;
    const saved = yield* held.store.atomically((rows) => {
      const isMine = Option.exists(rows.entry(entry.request), (now) => Equal.equals(now, waiting));

      if (!isMine || !allows(rows)) {
        return false;
      }

      rows.putEntry({ _tag: "Merging", entry, terms, as, onto });

      return true;
    });

    if (!saved) {
      return Option.none();
    }

    const moved = yield* git
      .moveRef({ ref: Ref.toRef(row.target), from: Option.some(onto), to: as })
      .pipe(
        Effect.as(true),
        Effect.catchTags({
          // Another merge or a push moved it first: the next merge looks again.
          RefMoved: () => Effect.succeed(false),
          // The commit was just written, and the branch was just there.
          NoSuchCommit: (error) => Effect.die(error),
          RefInTheWay: (error) => Effect.die(error),
          GitUnavailable: (error) => Effect.fail(mayHave(error)),
          TimedOut: (error) => Effect.fail(mayHave(error)),
        }),
      );

    return moved ? yield* finish(row, waiting, as, newest) : Option.none();
  });

  const merge = Effect.fn("codehost.local.merge")(function* (repository: RepositoryPath) {
    const git = yield* repositoryOf(held, repository);
    const entries = yield* held.store.entries(repository);

    for (const waiting of entries.filter((each) => each._tag !== "Merged")) {
      const merged = yield* mergeEntry(git, waiting);

      if (Option.isSome(merged)) {
        return merged;
      }
    }

    return Option.none();
  });

  /** The change request's entry that is, or is not, merged. */
  const entryOf = (isMerged: boolean) =>
    Effect.fnUntraced(function* (id: ChangeRequest.ChangeRequestId) {
      yield* repositoryOf(held, id.repository);
      const entries = yield* held.store.entries(id.repository);

      return Option.map(
        Arr.findLast(
          entries,
          (each) => (each._tag === "Merged") === isMerged && Equal.equals(each.entry.change, id),
        ),
        (each) => each.entry,
      );
    });

  return { enter, read: entryOf(false), merged: entryOf(true), merge };
};
