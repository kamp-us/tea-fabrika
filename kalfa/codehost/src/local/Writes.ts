/**
 * The local host's writes: a host commit, opening a change request, posting a check, adding or taking back a person's review, and setting a
 * target branch's rule. Queueing is `Queue.ts`'s.
 *
 * **Details**
 *
 * A host commit follows `HostCommit`'s rule with `@kalfa/git`'s `commitEdit` and moves the branch with Git's lease, then catches up
 * every live change request whose source it is: a catch-up that fails is only noted on its span, since the commit has landed and the
 * next read records it. Git failing before the move changed nothing (`HostUnavailable`); Git failing in the move may have moved it
 * (`WriteMayHaveApplied`). The local host has no rule of its own that refuses a write, so `HostRefused` means a repository it does not
 * hold (`missing`), a source in another repository, a file or commit too large, or stored data it cannot read (`denied`).
 *
 * A review is added once for one request, which is saved with it in one transaction and never taken away, so a retry after a lost reply
 * succeeds and brings nothing back, whatever became of the review or the change request since.
 *
 * An open makes patch set 1 in Git first and saves the change request second. There is no change request until it is saved, so an open cut
 * off between the two leaves only a ref that no change request names, and one cut off after leaves a change request that reads.
 */
import * as Commit from "@kalfa/git/Commit";
import * as CommitEdit from "@kalfa/git/CommitEdit";
import * as Ref from "@kalfa/git/Ref";
import { Repository } from "@kalfa/git/Repository";
import { Clock, Effect, Equal, Option, Redacted, Result, Schema } from "effect";

import * as Author from "../Author.ts";
import * as ChangeRequest from "../ChangeRequest.ts";
import * as Check from "../Check.ts";
import {
  AlreadyOpen,
  ChangeRequestEnded,
  HostRefused,
  HostUnavailable,
  HostUnreadable,
  NoSuchBranch,
  NoSuchChangeRequest,
  WriteMayHaveApplied,
} from "../Errors.ts";
import type { HostAccount } from "../HostAccount.ts";
import type * as HostCommit from "../HostCommit.ts";
import type { Ask } from "../internal/write.ts";
import type { RefRule } from "../RefRule.ts";
import type { RepositoryPath } from "../RepositoryPath.ts";
import type * as Review from "../Review.ts";
import { catchUp, headOf, recordFirst } from "./PatchSets.ts";
import { isLive, type ReviewRequestRow, type Row, type Store } from "./Store.ts";

type Git = Repository["Service"];

export const hidden = (error: unknown) => ({ cause: Redacted.make(error) });

/** Stored data a write cannot read: the host says no, and changes nothing. */
export const denied = (error: HostUnavailable | HostUnreadable): HostUnavailable | HostRefused =>
  error._tag === "HostUnavailable"
    ? error
    : new HostRefused({ reason: "denied", ...hidden(error) });

/** Who the host's commits name as their author: the writer's name, where Git's format can hold it, and an address of its id. */
export const authorOf = (writer: HostAccount): Effect.Effect<Commit.Signature> =>
  Effect.map(
    Clock.currentTimeMillis,
    (millis) =>
      new Commit.Signature({
        name: Schema.is(Commit.Name)(writer.name) ? writer.name : `account ${writer.id}`,
        email: `${writer.id}@accounts.local.invalid`,
        at: { seconds: Math.floor(millis / 1000), offset: "+0000" },
      }),
  );

/** What the writes need: the repositories by path, the store and the writer. */
export interface Held {
  readonly repositories: ReadonlyMap<RepositoryPath, Git>;
  readonly store: Store;
  readonly writer: HostAccount;
}

/** The repository at a path, or `HostRefused` with `missing`. */
export const repositoryOf = (held: Held, repository: RepositoryPath) =>
  Effect.fromOption(Option.fromNullishOr(held.repositories.get(repository))).pipe(
    Effect.mapError(() => new HostRefused({ reason: "missing" })),
  );

/**
 * Whether two reviews say the same of a commit: one answer by one account. The account's name is only shown, so a rename changes nothing, but
 * its kind counts: a rule that needs a person's yes does not take one from an account whose kind the host did not know.
 */
const saysSame = (one: Review.Review, two: Review.Review): boolean =>
  Equal.equals(one, two) && one.reviewer.kind === two.reviewer.kind;

/** What a saved request answers one more ask under it: done, when it asks the same again. Another ask is a caller's mistake. */
const replay = (saved: ReviewRequestRow, ask: ReviewRequestRow) =>
  Equal.equals(saved.change, ask.change) && saysSame(saved.review, ask.review)
    ? Result.void
    : Result.fail(new HostRefused({ reason: "denied" }));

/** The writes of a local host. */
export const writes = (held: Held) => {
  /** Catches up every live change request whose source is this branch of this repository, and notes on the span whether it recorded. */
  const recordAfter = (git: Git, repository: RepositoryPath, branch: Ref.BranchName) =>
    Effect.gen(function* () {
      const live = (yield* held.store.changes(repository)).filter(
        (row) =>
          isLive(row) &&
          row.source.name === branch &&
          Option.contains(row.source.repository, repository),
      );
      let recorded = false;

      for (const row of live) {
        recorded = (yield* catchUp(git, row)).recorded || recorded;
      }

      yield* Effect.annotateCurrentSpan({ "kalfa.codehost.local.recorded": recorded });
    }).pipe(
      Effect.tapError(() => Effect.annotateCurrentSpan({ "kalfa.codehost.local.recorded": false })),
      Effect.ignore,
      Effect.withSpan("codehost.local.record"),
    );

  const commit = Effect.fnUntraced(function* (ask: HostCommit.HostCommit) {
    const git = yield* repositoryOf(held, ask.repository);
    const made = yield* CommitEdit.commitEdit({
      parent: ask.on.parent,
      changes: ask.changes,
      message: ask.message,
      author: yield* authorOf(held.writer),
    }).pipe(
      Effect.provideService(Repository, git),
      Effect.catchTags({
        TooLarge: (error) => Effect.fail(new HostUnreadable(hidden(error))),
        UnreadableCommit: (error) => Effect.fail(new HostUnreadable(hidden(error))),
        FileTooLarge: (error) =>
          Effect.fail(new HostRefused({ reason: "denied", ...hidden(error) })),
        NulInMessage: (error) =>
          Effect.fail(new HostRefused({ reason: "denied", ...hidden(error) })),
        TooLargeToWrite: (error) =>
          Effect.fail(new HostRefused({ reason: "denied", ...hidden(error) })),
        // The tree was just made from the parent the repository holds.
        NoSuchTree: (error) => Effect.die(error),
        GitUnavailable: (error) => Effect.fail(new HostUnavailable(hidden(error))),
        TimedOut: (error) => Effect.fail(new HostUnavailable(hidden(error))),
      }),
    );

    yield* git
      .moveRef({
        ref: Ref.toRef(ask.on.branch),
        from: ask.on._tag === "OnBranch" ? Option.some(ask.on.parent) : Option.none(),
        to: made.id,
      })
      .pipe(
        Effect.catchTags({
          // The commit was just written.
          NoSuchCommit: (error) => Effect.die(error),
          GitUnavailable: (error) => Effect.fail(new WriteMayHaveApplied(hidden(error))),
          TimedOut: (error) => Effect.fail(new WriteMayHaveApplied(hidden(error))),
        }),
      );

    yield* recordAfter(git, ask.repository, ask.on.branch);

    return made.id;
  });

  const open = Effect.fnUntraced(function* ({ repository, ask }: Ask<"open">) {
    const git = yield* repositoryOf(held, repository);

    // A source in another repository is a fork's: this host's patch sets are of its own branches.
    if (ask.source.repository !== repository) {
      return yield* new HostRefused({ reason: "denied" });
    }

    const branches = Effect.all([headOf(git, ask.source.name), headOf(git, ask.target)]).pipe(
      Effect.mapError(denied),
    );

    const [head, target] = yield* branches;

    if (Option.isNone(head) || Option.isNone(target)) {
      return yield* new NoSuchBranch({});
    }

    const fields = {
      source: new ChangeRequest.SourceBranch({
        repository: Option.some(repository),
        name: ask.source.name,
      }),
      target: ask.target,
      title: ask.title,
      description: ask.description,
      author: new Author.Account({ account: held.writer }),
    };
    const isTaken = (rows: ReadonlyArray<Row>) =>
      rows.some(
        (each) =>
          isLive(each) &&
          each.target === ask.target &&
          each.source.name === ask.source.name &&
          Option.contains(each.source.repository, repository),
      );

    /** Saves the change request with patch set 1 already made: again under a later number each time another open took this one. */
    const save = Effect.gen(function* () {
      const rows = yield* held.store.changes(repository);
      let saved = Option.none<Row>();
      let last = rows.reduce((most, each) => Math.max(most, each.id.number), 0);

      if (isTaken(rows)) {
        return yield* new AlreadyOpen({});
      }

      while (Option.isNone(saved)) {
        const number = yield* recordFirst(
          git,
          ChangeRequest.ChangeNumber.make(last + 1),
          head.value,
        );
        const row: Row = {
          _tag: ask.draft ? "Draft" : "Open",
          id: new ChangeRequest.ChangeRequestId({ repository, number }),
          ...fields,
        };
        const decided = yield* held.store.open(repository, (now) =>
          isTaken(now)
            ? Result.fail(new AlreadyOpen({}))
            : Result.succeed(
                now.some((each) => each.id.number === number) ? Option.none() : Option.some(row),
              ),
        );

        saved = yield* Effect.fromResult(decided);
        last = number;
      }

      return saved.value;
    });
    const row = yield* save.pipe(
      Effect.catchTags({
        HostUnavailable: (error) => Effect.fail(denied(error)),
        HostUnreadable: (error) => Effect.fail(denied(error)),
      }),
    );

    // The change request is open from here: a failure says only that its newest commit is not known yet.
    const { sets } = yield* catchUp(git, row).pipe(
      Effect.mapError((error) => new WriteMayHaveApplied(hidden(error))),
    );
    const newest = sets.at(-1)?.commit;

    if (newest === undefined) {
      return yield* new WriteMayHaveApplied({});
    }

    return ask.draft
      ? new ChangeRequest.Draft({ id: row.id, ...fields, newest })
      : new ChangeRequest.Open({ id: row.id, ...fields, newest });
  });

  const postCheck = Effect.fnUntraced(function* ({ repository, commit, post }: Ask<"postCheck">) {
    const git = yield* repositoryOf(held, repository);

    yield* git.readCommit(commit).pipe(
      Effect.catchTags({
        // The commit is there; only its text is past what Git reads here.
        TooLarge: () => Effect.void,
        UnreadableCommit: () => Effect.void,
        GitUnavailable: (error) => Effect.fail(new HostUnavailable(hidden(error))),
        TimedOut: (error) => Effect.fail(new HostUnavailable(hidden(error))),
      }),
    );

    const check = new Check.Check(post);
    yield* held.store.putCheck(repository, commit, check).pipe(Effect.mapError(denied));

    return check;
  });

  /** A change request that is still live: what a review is given on, or taken back from. */
  const liveChange = Effect.fnUntraced(function* (id: ChangeRequest.ChangeRequestId) {
    const found = yield* held.store.change(id).pipe(Effect.mapError(denied));

    if (Option.isNone(found)) {
      return yield* new NoSuchChangeRequest({ id });
    }

    return isLive(found.value) ? found.value : yield* new ChangeRequestEnded({ id });
  });

  const addReview = Effect.fnUntraced(function* (
    id: ChangeRequest.ChangeRequestId,
    review: Review.Review,
    request: string,
  ) {
    const git = yield* repositoryOf(held, id.repository);
    const ask = { request, change: id, review };
    const saved = yield* held.store.reviewRequest(request).pipe(Effect.mapError(denied));

    // Before the change request is looked at: it may have ended since, and the retry of a saved review still succeeds.
    if (Option.isSome(saved)) {
      return yield* Effect.fromResult(replay(saved.value, ask));
    }

    const row = yield* liveChange(id);
    const { sets } = yield* catchUp(git, row).pipe(Effect.mapError(denied));

    // A review answers one of the change request's patch sets, never a commit it does not hold.
    if (!sets.some((each) => each.commit === review.commit)) {
      return yield* new HostRefused({ reason: "missing" });
    }

    const added = yield* held.store
      .atomically((rows): Result.Result<void, HostRefused | ChangeRequestEnded> => {
        // Both looks again: another process may have saved this request, or ended the change request, since.
        const first = rows.reviewRequest(request);

        if (Option.isSome(first)) {
          return replay(first.value, ask);
        }

        if (!Option.exists(rows.change(id), isLive)) {
          return Result.fail(new ChangeRequestEnded({ id }));
        }

        const newest = rows
          .reviews(id)
          .findLast((each) => each.review.reviewer.id === review.reviewer.id);

        if (newest === undefined || !saysSame(newest.review, review)) {
          rows.addReview(id, review);
        }

        rows.addReviewRequest(ask);

        return Result.void;
      })
      .pipe(Effect.mapError(denied));

    return yield* Effect.fromResult(added);
  });

  const dismiss = Effect.fnUntraced(function* (
    id: ChangeRequest.ChangeRequestId,
    reviewer: HostAccount["id"],
  ) {
    yield* repositoryOf(held, id.repository);
    yield* liveChange(id);

    if (!(yield* held.store.dismiss(id, reviewer).pipe(Effect.mapError(denied)))) {
      return yield* new HostRefused({ reason: "missing" });
    }
  });

  const setRule = Effect.fnUntraced(function* (
    repository: RepositoryPath,
    target: Ref.BranchName,
    rule: RefRule,
  ) {
    yield* repositoryOf(held, repository);
    yield* held.store.putRule(repository, target, rule).pipe(Effect.mapError(denied));
  });

  return { commit, open, postCheck, addReview, dismiss, setRule };
};
