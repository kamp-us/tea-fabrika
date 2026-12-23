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
 * What is judged is what the merge changes: the change's own paths and those that differ between the target branch's commit and the merge
 * made on that very commit, since Git's merge follows a rename. The ask makes a trial merge to see them, and no ref ever holds it.
 *
 * A merge makes its commit first, saves it in the entry, looks at the change again, then moves the target branch, then saves the change request
 * as merged. That second look is the point of no return. A push that it sees puts the entry back, so whoever saw the push and then an entry
 * that only waits knows that no merge of the older commit lands. After a crash behind the first of those rows, the next merge looks whether the
 * target branch holds the commit: if so it finishes, and if not it judges again. No ref holds that commit until the target branch moves, so it
 * can be lost: then it has not landed.
 *
 * An entry that waits is taken out at once: a merge that has read it finds its row changed and stops. Behind that row it may be too late, and
 * a Git move can outlive the process that started it. So a withdrawal is only noted there, and the next merge settles it: merged when the
 * target branch holds the commit, out when the branch has moved on without it, since the move starts from the commit it saw and from no
 * other, and still on its way while the branch stands where it stood.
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
  EntryWithdrawn,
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
import { type EntryRow, isLive, isWaiting, type Row, type Rows, type WaitingRow } from "./Store.ts";
import { authorOf, denied, type Held, hidden, repositoryOf } from "./Writes.ts";

type Git = Repository["Service"];

/** What a merge made on the target branch's commit is: a commit, a conflict, or neither when Git cannot say. */
type Trial = Result.Result<CommitId, "conflict" | "unreadable">;

/** What Git says of a change request: its current patch set, where its target branch is, and what a commit changes there. */
interface Look {
  readonly current: Option.Option<CommitId>;
  readonly target: Option.Option<CommitId>;
  readonly conflicts: boolean;
  readonly paths: Option.Option<ReadonlyArray<Path>>;
}

/** Why an ask adds no entry, as the transaction finds it. */
type Refusal = HostRefused | ChangeRequestEnded | AlreadyQueued | EntryWithdrawn | NotReady;

const { Out, Pending, Merged } = ChangeRequest.Withdrawal.cases;

const unavailable = (error: unknown) => Effect.fail(new HostUnavailable(hidden(error)));
const unreadable = (error: unknown) => Effect.fail(new HostUnreadable(hidden(error)));
const mayHave = (error: unknown) => new WriteMayHaveApplied(hidden(error));

const pathsOf = (git: Git, change: Parameters<typeof RefRule.changedPaths>[0]) =>
  RefRule.changedPaths(change).pipe(
    Effect.provideService(Repository, git),
    Effect.catchTags({ GitUnavailable: unavailable, TimedOut: unavailable }),
  );

const lookAt = Effect.fnUntraced(function* (git: Git, row: Row, commit: CommitId) {
  const { sets } = yield* catchUp(git, row);
  const target = yield* headOf(git, row.target);
  // The change's own paths alone, which no yes is given on.
  const paths = Option.isNone(target)
    ? Option.none()
    : yield* pathsOf(git, { target: target.value, commit, merged: Option.none() });

  const current = Option.map(Arr.last(sets), (set) => set.commit);

  return { current, target, conflicts: false, paths };
});

/** A look with what the merge made on its target changes: what a yes is given on. */
const withMerge = Effect.fnUntraced(function* (
  git: Git,
  look: Look,
  commit: CommitId,
  trial: Trial,
) {
  if (Option.isNone(look.target) || Result.isFailure(trial)) {
    return Result.isFailure(trial) && trial.failure === "conflict"
      ? { ...look, conflicts: true }
      : { ...look, paths: Option.none() };
  }

  const merge = { target: look.target.value, commit, merged: Option.some(trial.success) };

  return { ...look, paths: yield* pathsOf(git, merge) };
});

/**
 * Whether the target branch's commit holds a saved merge commit, or none when that commit is gone from the repository: no ref holds it before
 * the target does, so a cleanup or a power cut can take it. A target commit that is gone is no answer.
 */
const holds = (git: Git, onto: CommitId, as: CommitId) =>
  git.isAncestor(as, onto).pipe(
    Effect.map(Option.some),
    Effect.catchTag("NoSuchCommit", (error) =>
      error.id === as ? Effect.succeedNone : Effect.fail(error),
    ),
    Effect.catchTags({
      NoSuchCommit: unreadable,
      HistoryTooShort: unreadable,
      GitUnavailable: unavailable,
      TimedOut: unavailable,
    }),
  );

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

  return [
    ...(look.conflicts ? [{ _tag: "merge" } as const] : []),
    ...Arr.union(
      RefRule.missing({ ...facts, rule: rows.rule(row.id.repository, row.target), ci: [] }),
      RefRule.missing({ ...facts, rule: Option.some(terms.rule), ci: terms.ci }),
    ),
  ];
};

/** Whether an entry is the one an ask names: its request holds for one change request at one commit. */
const isEntryOf = (
  entry: ChangeRequest.QueueEntry,
  change: ChangeRequest.ChangeRequestId,
  commit: CommitId,
): boolean => Equal.equals(entry.change, change) && entry.commit === commit;

/** The queue of a local host. */
export const queue = (held: Held) => {
  /** Makes the commit that merges a change request's commit into its target branch's. No ref holds it yet. */
  const mergeOf = Effect.fnUntraced(function* (
    git: Git,
    { change, commit }: Pick<EntryRow["entry"], "change" | "commit">,
    onto: CommitId,
  ) {
    return yield* MergeCommit.mergeCommit({
      ours: onto,
      theirs: commit,
      author: yield* authorOf(held.writer),
      message: `Merge change request ${change.number}\n`,
    }).pipe(
      Effect.provideService(Repository, git),
      Effect.map((made): Trial => Result.succeed(made.id)),
      Effect.catchTag(
        // Git writes no object it has a file for, so a tree that a power cut left empty stays lost: `NoSuchTree`.
        [
          "UnrelatedHistories",
          "SeveralMergeBases",
          "TooMany",
          "HistoryTooShort",
          "NoSuchCommit",
          "NoSuchTree",
        ],
        () => Effect.succeed<Trial>(Result.fail("unreadable")),
      ),
      Effect.catchTags({
        Conflict: () => Effect.succeed<Trial>(Result.fail("conflict")),
        // The message is one short line of this file's.
        NulInMessage: (error) => Effect.die(error),
        TooLargeToWrite: (error) => Effect.die(error),
        GitUnavailable: unavailable,
        TimedOut: unavailable,
      }),
    );
  });

  const enter = Effect.fnUntraced(function* (ask: Ask<"queue">) {
    const { change: id, expected: commit, request, terms } = ask;
    const git = yield* repositoryOf(held, id.repository);
    const found = yield* held.store.change(id).pipe(Effect.mapError(denied));

    if (Option.isNone(found)) {
      return yield* new NoSuchChangeRequest({ id });
    }

    const row = found.value;
    const look = yield* Effect.gen(function* () {
      const own = yield* lookAt(git, row, commit);

      return Option.isNone(own.target)
        ? own
        : yield* withMerge(
            git,
            own,
            commit,
            yield* mergeOf(git, { change: id, commit }, own.target.value),
          );
    }).pipe(Effect.mapError(denied));
    const entered = yield* held.store
      .atomically((rows): Result.Result<ChangeRequest.QueueEntry, Refusal> => {
        const first = rows.entry(request);

        // The same ask again gets its first entry, also when that one merged. Another ask under its name is a caller's mistake. A refused ask
        // is not saved, so the same one sent again is judged anew.
        if (Option.isSome(first)) {
          const { entry, _tag } = first.value;

          if (!isEntryOf(entry, id, commit)) {
            return Result.fail(new HostRefused({ reason: "denied" }));
          }

          return _tag === "Withdrawn"
            ? Result.fail(new EntryWithdrawn({ entry }))
            : Result.succeed(entry);
        }

        const now = Option.getOrElse(rows.change(id), () => row);

        if (!isLive(now)) {
          return Result.fail(new ChangeRequestEnded({ id }));
        }

        const waiting = rows
          .entries(id.repository)
          .find((each) => isWaiting(each) && Equal.equals(each.entry.change, id));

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

  /**
   * Takes an entry out, and says what came of it. An entry nobody asked for yet is saved as taken out, so its ask makes none when it
   * arrives. One on its way is only noted, before the look at Git: a merge that got there first says so in the row or on the target branch.
   */
  const withdraw = Effect.fnUntraced(function* (ask: Ask<"withdraw">) {
    const { change: id, commit, entry: named, request } = ask;
    const git = yield* repositoryOf(held, id.repository);
    const account = held.writer;
    const taken = yield* held.store
      .atomically(
        (
          rows,
        ): Result.Result<
          ChangeRequest.Withdrawal | Extract<EntryRow, { readonly _tag: "Merging" }>,
          HostRefused | NoSuchChangeRequest
        > => {
          const saved = Option.getOrUndefined(rows.entry(named));

          if (saved === undefined && Option.isNone(rows.change(id))) {
            return Result.fail(new NoSuchChangeRequest({ id }));
          }

          if (saved !== undefined && !isEntryOf(saved.entry, id, commit)) {
            return Result.fail(new HostRefused({ reason: "denied" }));
          }

          switch (saved?._tag) {
            case "Withdrawn":
              return Result.succeed(Out.make({ account: Option.fromNullOr(saved.account) }));
            case "Merged":
              return Result.succeed(Merged.make({ as: saved.as }));
            case "Merging": {
              const leaving = saved.leaving ?? { request, account };
              rows.putEntry({ ...saved, leaving });

              return Result.succeed(saved);
            }
            default: {
              const entry = new ChangeRequest.QueueEntry({ change: id, commit, request: named });
              rows.putEntry({ _tag: "Withdrawn", entry, request, account });

              return Result.succeed(Out.make({ account: Option.some(account) }));
            }
          }
        },
      )
      .pipe(Effect.mapError(denied), Effect.flatMap(Effect.fromResult));

    if (taken._tag !== "Merging") {
      return taken;
    }

    // It is noted by now, whatever this look fails with.
    return yield* Effect.gen(function* () {
      const row = yield* held.store.change(id);
      const target = Option.isSome(row) ? yield* headOf(git, row.value.target) : Option.none();
      const landed = Option.isSome(target)
        ? yield* holds(git, target.value, taken.as)
        : Option.none();

      return Option.contains(landed, true) ? Merged.make({ as: taken.as }) : Pending.make({});
    }).pipe(Effect.mapError(mayHave));
  });

  /**
   * Saves a change request as merged and its entry with it: the target branch holds the commit. One that was taken out meanwhile stays out,
   * and nothing merged: that is only so when somebody forced the target branch off the commit since. A withdrawal that was only noted came
   * too late.
   */
  const finish = Effect.fnUntraced(function* (
    row: Row,
    { entry, terms }: WaitingRow,
    as: CommitId,
    newest: CommitId,
  ) {
    const { _tag, ...fields } = row;

    const isSaved = yield* held.store
      .atomically((rows) => {
        if (Option.exists(rows.entry(entry.request), (saved) => saved._tag === "Withdrawn")) {
          return false;
        }

        rows.putChange({ ...fields, _tag: "Merged", mergedAs: as });
        rows.putEntry({ _tag: "Merged", entry, terms, as });

        return true;
      })
      .pipe(Effect.mapError(mayHave));

    return isSaved
      ? Option.some(new ChangeRequest.Merged({ ...fields, newest, mergedAs: as }))
      : Option.none();
  });

  /** Whether the entry's commit is still the newest of an open change request. */
  const isNewest = Effect.fnUntraced(function* (git: Git, { change, commit }: EntryRow["entry"]) {
    const row = Option.getOrUndefined(yield* held.store.change(change));

    return row?._tag === "Open" && (yield* catchUp(git, row)).sets.at(-1)?.commit === commit;
  });

  /** Merges one waiting entry, or nothing when it may not merge now or another merge got there first. */
  const mergeEntry = Effect.fnUntraced(function* (git: Git, waiting: WaitingRow) {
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
    const landed = waiting._tag === "Merging" ? yield* holds(git, onto, waiting.as) : Option.none();

    if (waiting._tag === "Merging" && Option.contains(landed, true)) {
      return yield* finish(row, waiting, waiting.as, newest);
    }

    const leaving = waiting._tag === "Merging" ? waiting.leaving : undefined;
    const isMine = (rows: Rows) =>
      Option.exists(rows.entry(entry.request), (now) => Equal.equals(now, waiting));

    // Its Git move starts from the commit it saw, so it can no longer land once the target branch is elsewhere without it. While the branch
    // is still there, a move whose process died may land yet, so the entry goes on as if nobody had asked, and out would be a guess.
    if (waiting._tag === "Merging" && leaving !== undefined && waiting.onto !== onto) {
      yield* held.store.atomically((rows) => {
        if (isMine(rows)) {
          rows.putEntry({ _tag: "Withdrawn", entry, ...leaving });
        }
      });

      return Option.none();
    }

    const allows = (by: Look) => (rows: Rows) =>
      lacking(rows, row, by, entry.commit, terms).length === 0;

    // An entry held back by its own paths makes no commit, however often the host looks at it. The merge's paths can only add to what is
    // missing.
    if (!(yield* held.store.atomically(allows(look)))) {
      return Option.none();
    }

    // A move that may still land starts from this very target, or another turn is on its way with it.
    const isAgain = waiting._tag === "Merging" && waiting.onto === onto;
    // A commit already made on this very target, and still there, is used again, so two merges at once can land only one.
    const trial: Trial =
      isAgain && Option.isSome(landed)
        ? Result.succeed(waiting.as)
        : yield* mergeOf(git, entry, onto);

    if (Result.isFailure(trial)) {
      return Option.none();
    }

    const as = trial.success;
    // Judged by this very commit on this very target: the move below lands it nowhere else.
    const allowsMerge = allows(yield* withMerge(git, look, entry.commit, trial));
    const saved = yield* held.store.atomically((rows) => {
      if (!isMine(rows) || !allowsMerge(rows)) {
        return false;
      }

      rows.putEntry({
        _tag: "Merging",
        entry,
        terms,
        as,
        onto,
        ...(leaving && { leaving }),
        ...(isAgain && { again: true }),
      });

      return true;
    });

    if (!saved) {
      return Option.none();
    }

    // Git and the rows share no transaction, so a push since the first look is seen here, after the row says that the merge has begun.
    const seen = yield* Effect.result(isNewest(git, entry));

    if (Result.isFailure(seen) || !seen.success) {
      yield* held.store.atomically((rows) => {
        const now = Option.getOrUndefined(rows.entry(entry.request));

        if (now?._tag !== "Merging" || now.again || now.as !== as || now.onto !== onto) {
          return;
        }

        rows.putEntry(
          now.leaving
            ? { _tag: "Withdrawn", entry, ...now.leaving }
            : { _tag: "Queued", entry, terms },
        );
      });

      return Result.isFailure(seen) ? yield* seen.failure : Option.none();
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
    let failed = Option.none<HostUnavailable | HostUnreadable>();

    for (const waiting of entries.filter(isWaiting)) {
      const merged = yield* mergeEntry(git, waiting).pipe(
        // One lost object fails every look at its own entry, so it keeps no later one waiting either.
        Effect.catchTag(["HostUnavailable", "HostUnreadable"], (error) => {
          failed = Option.orElseSome(failed, () => error);

          return Effect.succeedNone;
        }),
      );

      if (Option.isSome(merged)) {
        return merged;
      }
    }

    return Option.isSome(failed) ? yield* failed.value : Option.none();
  });

  const entriesOf = Effect.fnUntraced(function* (id: ChangeRequest.ChangeRequestId) {
    yield* repositoryOf(held, id.repository);
    const entries = yield* held.store.entries(id.repository);

    return entries.filter((each) => Equal.equals(each.entry.change, id));
  });

  /** The change request's newest entry of one kind, or none. */
  const entryOf = (isOne: (row: EntryRow) => boolean) => (id: ChangeRequest.ChangeRequestId) =>
    Effect.map(entriesOf(id), (entries) =>
      Option.map(Arr.findLast(entries, isOne), (each) => each.entry),
    );

  const withdrawn = (id: ChangeRequest.ChangeRequestId) =>
    Effect.map(entriesOf(id), (entries) =>
      entries.flatMap((each) =>
        each._tag === "Withdrawn"
          ? [
              {
                entry: each.entry,
                request: Option.fromNullOr(each.request),
                account: Option.fromNullOr(each.account),
              },
            ]
          : [],
      ),
    );

  /**
   * Whether a merge of this commit has begun that landed or can still land. The entries are read before the target branch: a move starts from
   * the commit its entry saw, so once the branch is elsewhere without the merge, that merge is lost. While the branch is gone, it is not.
   */
  const begun = Effect.fnUntraced(function* (id: ChangeRequest.ChangeRequestId, commit: CommitId) {
    const entries = (yield* entriesOf(id)).filter((each) => each.entry.commit === commit);

    if (entries.some((each) => each._tag === "Merged")) {
      return true;
    }

    const under = entries.filter((each) => each._tag === "Merging");
    const row = under.length > 0 ? yield* held.store.change(id) : Option.none();

    if (Option.isNone(row)) {
      return false;
    }

    const git = yield* repositoryOf(held, id.repository);
    const target = yield* headOf(git, row.value.target);

    // The branch can come back where it was, and then the move still lands.
    if (Option.isNone(target)) {
      return true;
    }

    for (const { as, onto } of under) {
      if (onto === target.value || Option.contains(yield* holds(git, target.value, as), true)) {
        return true;
      }
    }

    return false;
  });

  return {
    enter,
    withdraw,
    begun,
    read: entryOf(isWaiting),
    merged: entryOf((each) => each._tag === "Merged"),
    withdrawn,
    merge,
  };
};
