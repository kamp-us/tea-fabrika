/**
 * A change request's patch sets as Git holds them, `refs/changes/<number>/<set>`, and the catch-up that records the source branch's
 * commit as the next one.
 *
 * **Details**
 *
 * Git is the one truth for where a branch is and which patch sets exist, so no second store can disagree with it. Catch-up reads the
 * last recorded set first and the branch second, and makes the next set's ref only if no ref is there yet (a lease of none), so the first
 * recorder wins and every set is a head seen after the one before: a reader that read the sets, waited, and then read a newer head can
 * only lose the race and read again. A name under `refs/changes/<number>/` that is not a whole number above 0, a gap in the numbers or a
 * set whose commit the repository lacks is `HostUnreadable`: the host never guesses. An open makes patch set 1 before it saves the change
 * request, so a change request always has one, wherever its open was cut off.
 */
import type { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import type { Repository } from "@kalfa/git/Repository";
import { Effect, Option, Redacted, Schema } from "effect";

import * as ChangeRequest from "../ChangeRequest.ts";
import { HostUnavailable, HostUnreadable } from "../Errors.ts";
import { PatchSet, PatchSetNumber } from "./PatchSet.ts";
import { isLive, type Row } from "./Store.ts";

type Git = Repository["Service"];

/** A failure of Git that may pass with time: the binary did not answer, or not in time. */
const unavailable = (error: unknown) => new HostUnavailable({ cause: Redacted.make(error) });

const unreadable = (error: unknown) => new HostUnreadable({ cause: Redacted.make(error) });

/** Git's ref name of a change request's patch sets, or of one of them. */
const changesRef = (number: number, set?: number) =>
  Schema.decodeSync(Ref.RefName)(
    set === undefined ? `refs/changes/${number}` : `refs/changes/${number}/${set}`,
  );

const SET = /^[1-9][0-9]*$/;

/** The recorded patch sets of a change request, oldest first: numbered from 1 with no gap, each at a commit the repository holds. */
const recorded = Effect.fnUntraced(function* (git: Git, number: ChangeRequest.ChangeNumber) {
  const under = changesRef(number);
  const refs = yield* git.readRefs(under).pipe(
    Effect.catchTags({
      TooMany: (error) => Effect.fail(unreadable(error)),
      RefNotCommit: (error) => Effect.fail(unreadable(error)),
      GitUnavailable: (error) => Effect.fail(unavailable(error)),
      TimedOut: (error) => Effect.fail(unavailable(error)),
    }),
  );
  const sets: Array<PatchSet> = [];

  for (const ref of refs) {
    const set = ref.name.slice(under.length + 1);

    if (!ref.name.startsWith(`${under}/`) || !SET.test(set) || !Number.isSafeInteger(Number(set))) {
      return yield* unreadable(ref.name);
    }

    sets.push(new PatchSet({ number: PatchSetNumber.make(Number(set)), commit: ref.commit }));
  }

  // Git sorts refs by their bytes, so set 10 comes before set 9.
  const ordered = sets.toSorted((a, b) => a.number - b.number);

  if (ordered.some((each, index) => each.number !== index + 1)) {
    return yield* new HostUnreadable({});
  }

  for (const each of ordered) {
    yield* git.readCommit(each.commit).pipe(
      Effect.catchTags({
        NoSuchCommit: (error) => Effect.fail(unreadable(error)),
        // The commit is there; only its text is past what this host reads.
        TooLarge: () => Effect.void,
        UnreadableCommit: () => Effect.void,
        GitUnavailable: (error) => Effect.fail(unavailable(error)),
        TimedOut: (error) => Effect.fail(unavailable(error)),
      }),
    );
  }

  return ordered;
});

/** Where a branch is now, or none. */
export const headOf = Effect.fnUntraced(function* (git: Git, branch: Ref.BranchName) {
  const ref = Ref.toRef(branch);
  const refs = yield* git.readRefs(ref).pipe(
    Effect.catchTags({
      TooMany: (error) => Effect.fail(unreadable(error)),
      RefNotCommit: (error) => Effect.fail(unreadable(error)),
      GitUnavailable: (error) => Effect.fail(unavailable(error)),
      TimedOut: (error) => Effect.fail(unavailable(error)),
    }),
  );

  return Option.map(
    Option.fromNullishOr(refs.find((each) => each.name === ref)),
    (each): CommitId => each.commit,
  );
});

/**
 * Makes patch set 1 at a commit for a change request that is not saved yet, under the first number from `from` that can take it, and
 * answers that number. A set 1 already there at that very commit was left by an open that was cut off, or is a racing open's: it says the
 * same, so it is used. One at another commit keeps its number, and the next is tried.
 */
export const recordFirst = Effect.fnUntraced(function* (
  git: Git,
  from: ChangeRequest.ChangeNumber,
  commit: CommitId,
) {
  let number = from;

  while (
    !(yield* git.moveRef({ ref: changesRef(number, 1), from: Option.none(), to: commit }).pipe(
      Effect.as(true),
      Effect.catchTags({
        RefMoved: ({ at }) => Effect.succeed(Option.contains(at, commit)),
        RefInTheWay: (error) => Effect.fail(unreadable(error)),
        NoSuchCommit: (error) => Effect.fail(unreadable(error)),
        GitUnavailable: (error) => Effect.fail(unavailable(error)),
        TimedOut: (error) => Effect.fail(unavailable(error)),
      }),
    ))
  ) {
    number = ChangeRequest.ChangeNumber.make(number + 1);
  }

  return number;
});

/** How many lost races in one catch-up mean the store is too busy to answer now: each lost race is another recorder's progress. */
const TRIES = 3;

/**
 * The patch sets of a change request after recording its source branch's commit, when the change request is live and that commit is not
 * the last set's. A source branch that is gone records nothing.
 */
export const catchUp = (git: Git, row: Row) =>
  Effect.gen(function* () {
    const live = isLive(row) && Option.contains(row.source.repository, row.id.repository);

    for (let tries = 0; tries < TRIES; tries += 1) {
      const sets = yield* recorded(git, row.id.number);

      if (!live) {
        return { sets, recorded: false };
      }

      const head = yield* headOf(git, row.source.name);
      const last = sets.at(-1);

      if (Option.isNone(head) || last?.commit === head.value) {
        return { sets, recorded: false };
      }

      const number = PatchSetNumber.make((last?.number ?? 0) + 1);
      const made = yield* git
        .moveRef({ ref: changesRef(row.id.number, number), from: Option.none(), to: head.value })
        .pipe(
          Effect.as(true),
          Effect.catchTags({
            // Another recorder made this set first: read again.
            RefMoved: () => Effect.succeed(false),
            RefInTheWay: (error) => Effect.fail(unreadable(error)),
            NoSuchCommit: (error) => Effect.fail(unreadable(error)),
            GitUnavailable: (error) => Effect.fail(unavailable(error)),
            TimedOut: (error) => Effect.fail(unavailable(error)),
          }),
        );

      if (made) {
        return { sets: [...sets, new PatchSet({ number, commit: head.value })], recorded: true };
      }
    }

    return yield* new HostUnavailable({});
  }).pipe(Effect.withSpan("codehost.local.catchUp"));
