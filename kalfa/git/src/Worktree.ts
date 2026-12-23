/**
 * Moves an accepted commit into a private worktree, and the exact contents of that worktree back out, when a program you do not trust works in it.
 *
 * **Details**
 *
 * `seed` and `check` run on the caller's side, `open` and `take` where the worktree is, which may be another machine: each program goes through a `Read` the caller gives, and everything goes in and out as arguments, stdin and stdout. A take prints one bundle: the worktree's commits, and on top of them two commits more, whose trees are what the index and what the files held. The caller's `check` reads that bundle into its own repository by a strict fetch and believes nothing else.
 *
 * The caller's side needs git 2.38 for `seed` and 2.39 for `check`, and the worktree's side 2.41, each its own.
 *
 * What is promised is exact for what leaves: a `Snapshot` names commits this side fetched and checked itself, and no later change of the worktree changes them. For the rest of the worktree, that nothing is left over in it, the promise is as good as the account that runs the script: a program with the same rights that still runs during a take can hide a file from it.
 */
import { Duration, Effect, Match, Predicate, Schema, Semaphore, Stream } from "effect";
import type { NonEmptyReadonlyArray } from "effect/Array";
import * as FileSystem from "effect/FileSystem";

import * as Bundle from "./Bundle.ts";
import type * as Commit from "./Commit.ts";
import * as CommitEdit from "./CommitEdit.ts";
import type { CommitId } from "./CommitId.ts";
import * as Credentials from "./Credentials.ts";
import { latin1 } from "./internal/bytes.ts";
import { unavailable, unreadable } from "./internal/command.ts";
import {
  command,
  OPEN,
  PATH as folders,
  SEED,
  stopped,
  strayed,
  STRAYS,
  TAKE,
} from "./internal/worktree.ts";
import * as Ref from "./Ref.ts";
import * as Remote from "./Remote.ts";
import * as Repository from "./Repository.ts";
import type { TreeId } from "./Tree.ts";

/**
 * The most bytes a program may print, and the longest it may take.
 *
 * @category models
 */
export interface Limit {
  readonly bytes: number;
  readonly time: Duration.Duration;
}

/**
 * Runs one program where the files are and answers what it printed, once it ended with exit code 0. Another code, more bytes or more time than the limit is a failure of its own kind, `E`.
 *
 * **Details**
 *
 * It is the shape of `read` on a guest of `@kalfa/container`. When the time is up, or the call is interrupted, it should end the program with `SIGTERM` first, so a take removes its scratch files.
 *
 * @category models
 */
export type Read<E> = (
  args: NonEmptyReadonlyArray<string>,
  limit: Limit,
  stdin?: Stream.Stream<Uint8Array>,
) => Effect.Effect<Uint8Array, E>;

/**
 * What a worktree held at one moment: its commits on the parent, oldest first, and the trees of its index and of its files.
 *
 * **Details**
 *
 * Nothing is staged, changed or left over when both trees are the last commit's, or the parent's when there is no commit.
 *
 * @category models
 */
export interface Snapshot {
  readonly commits: ReadonlyArray<Commit.Commit>;
  readonly index: TreeId;
  readonly files: TreeId;
}

/**
 * The worktree or its bundle is not one to take. It holds its reason alone: no path, no message and nothing git said.
 *
 * **Details**
 *
 * `worktree`: the place is not a plain worktree on the branch `work`, or could not be read whole. `bundle`: the bytes are no bundle of one ref, or git refused an object in it. `parent`: it does not stand on the parent, or this side lacks the parent. `order`: the commits are not in one line. `mode`: a commit adds an executable, changes a mode, or adds, changes or removes a link or a submodule. `path`: a name is not UTF-8, or a file takes the place of a folder. `text`: a changed text file is not UTF-8, before or after. `size`: it is over a limit.
 *
 * @category errors
 */
export class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()(
  "WorktreeRefused",
  {
    reason: Schema.Literals([
      "worktree",
      "bundle",
      "parent",
      "order",
      "mode",
      "path",
      "text",
      "size",
    ]),
  },
) {}

/**
 * The folders each program of `seed`, `open`, `take` is looked for in, written as `PATH` is. No other `PATH` is read.
 *
 * **When to use**
 *
 * Use as the `PATH` of a check of git, such as the one a layer of `@kalfa/git/process` makes, so it is the git that `seed` runs.
 *
 * @category constants
 */
export const PATH: string = folders;

const refused = (reason: Refused["reason"]) => new Refused({ reason });

const WORK = Ref.RefName.make("refs/heads/work");

/**
 * Reads one commit and its files out of a repository as a pack, with none of the history before it, for `open`.
 *
 * @category constructors
 */
export const seed = <E>(
  read: Read<E>,
  from: { readonly store: string; readonly commit: CommitId; readonly limit: Limit },
): Effect.Effect<Uint8Array, E> =>
  read(command(SEED, from.store, from.commit), from.limit).pipe(
    Effect.withSpan("git.seedWorktree"),
  );

/**
 * Fills a prepared folder with a worktree on `commit`: a repository of its own, on the branch `work`, with no older commit, no remote and no login.
 *
 * **When to use**
 *
 * Use before the program you do not trust starts, and again after a stop, but never once that program ran. That is about work you take back out. Where nothing is taken back, it may also be filled again between two turns of that program, while none runs.
 *
 * **Details**
 *
 * `folder`, `folder/.git` and `folder/.git/objects` must be there, and stay the same folders with the same modes. **Everything else in `folder` is removed first.** The files are written as the commit has them: no attribute changes a line end. A git before 2.41 where the worktree is cannot promise that and makes it fail.
 *
 * @category constructors
 */
export const open = <E>(
  read: Read<E>,
  into: {
    readonly folder: string;
    readonly commit: CommitId;
    readonly seed: Uint8Array;
    readonly limit: Limit;
  },
): Effect.Effect<void, E> =>
  read(command(OPEN, into.folder, into.commit), into.limit, Stream.make(into.seed)).pipe(
    Effect.asVoid,
    Effect.withSpan("git.openWorktree"),
  );

/**
 * Reads the exact contents of a worktree as one bundle for `check`.
 *
 * **Details**
 *
 * No hook, filter or other program the worktree names is run, since no git call uses its `.git` as a repository. `scratch` is a folder outside `folder` for a repository of this one take, which is removed at the end, also after `SIGTERM`. It fails `Refused` with `worktree` or `size`, and with the read's own failure when the program could not run, `scratch` is no such folder or git is older than 2.41 where the worktree is. An ignored file is no part of the contents, but a `.gitignore` that hides itself is refused.
 *
 * @category combinators
 */
export const take = Effect.fn("git.takeWorktree")(function* <E>(
  read: Read<E>,
  from: {
    readonly folder: string;
    readonly scratch: string;
    readonly parent: CommitId;
    readonly limit: Limit;
  },
): Effect.fn.Return<Uint8Array, E | Refused> {
  const { bytes, time } = from.limit;
  const args = command(TAKE, from.folder, from.scratch, from.parent, String(bytes));
  // The script holds the bundle to the limit itself, and needs room for the line it prints when it stops.
  const printed = yield* read(args, { bytes: Math.max(bytes, stopped.worktree.length), time });

  for (const reason of ["worktree", "size"] as const) {
    if (printed.length === stopped[reason].length && latin1(printed) === stopped[reason]) {
      return yield* refused(reason);
    }
  }

  return printed;
});

/**
 * Whether the worktree's repository has a branch, a tag, a stash or any other ref under `refs` beside `work`, a second worktree or the repository of a submodule. A snapshot does not show them.
 *
 * **When to use**
 *
 * Use after `take` and `check`, before you delete a worktree, and once every other program in it has stopped: work made after the look is not seen.
 *
 * **Details**
 *
 * It runs no git and answers yes or no, with no name. A ref counts whatever commit it names, one of yours included. A submodule that was opened counts, with or without a commit of its own. A commit that only the log still names does not count: a deleted branch, or a reset. Nor does one that only a ref straight in `.git` names, such as `MERGE_AUTOSTASH`. It fails `Refused` with `worktree` when the refs are not plain files and folders in the worktree's own `.git`, or could not be read whole.
 *
 * @category combinators
 */
export const strays = Effect.fn("git.strayWorktree")(function* <E>(
  read: Read<E>,
  from: { readonly folder: string; readonly limit: Limit },
): Effect.fn.Return<boolean, E | Refused> {
  const printed = latin1(yield* read(command(STRAYS, from.folder), from.limit));

  if (printed !== strayed.none && printed !== strayed.some) {
    return yield* refused("worktree");
  }

  return printed === strayed.some;
});

type Git = Repository.Repository["Service"];

type Fails = Repository.GitUnavailable | Repository.TimedOut | Repository.HistoryTooShort;

// A failure of git without what git said, which can hold a path or a message of the agent.
const quiet = ({ reason }: Repository.GitUnavailable): Repository.GitUnavailable =>
  Match.value(reason).pipe(
    Match.tag("Exited", ({ code }) => unavailable(new Repository.Exited({ code, stderr: "" }))),
    Match.tag("Unreadable", () => unreadable(new Error("git printed what no call could read"))),
    Match.orElse(unavailable),
  );

// What a call's failure says of the bundle. A failure that says nothing of it stays one of this side.
const judged = (
  error: Effect.Error<ReturnType<Git["fetch" | "walk" | "diff" | "readFile" | "editTree"]>>,
): Refused | Fails =>
  Match.value(error).pipe(
    Match.tag("GitUnavailable", quiet),
    Match.tag("TimedOut", "HistoryTooShort", (same) => same),
    Match.tag("NoSuchCommit", () => refused("parent")),
    Match.tag("NotAFile", ({ holds }) => refused(holds === "folder" ? "path" : "mode")),
    Match.tag("PathInTheWay", () => refused("path")),
    Match.tag("NotUtf8", () => refused("text")),
    Match.tag("TooMany", "TooLarge", "DiffTooLarge", "FileTooLarge", () => refused("size")),
    Match.orElse(() => refused("bundle")),
  );

// Whether the files of a commit, sent as whole contents on its parent, make its own tree. A mode is looked at by itself, since an edit keeps the mode of a file it replaces.
const carried = Effect.fnUntraced(function* (before: CommitId, commit: Commit.Commit) {
  const git = yield* Repository.Repository;

  const edit = yield* CommitEdit.readEdit({ before, commit: commit.id }).pipe(
    Effect.catchTag("NeedsMode", () => Effect.fail(refused("mode"))),
    Effect.catchTag("GitUnavailable", (error) =>
      Predicate.isTagged(error.reason, "Unreadable")
        ? // A name that is not UTF-8 fails like this, and always will. The names are asked for once more, since a file that cannot be read is a failure of this side.
          Effect.flatMap(
            Effect.catchTag(git.diff(before, commit.id), "GitUnavailable", (again) =>
              Effect.fail(Predicate.isTagged(again.reason, "Unreadable") ? refused("path") : again),
            ),
            () => Effect.fail(error),
          )
        : Effect.fail(error),
    ),
  );

  // Only a tree git would write another way is left, such as one with an old mode that it reads as a plain file's.
  if ((yield* git.editTree(before, edit)) !== commit.tree) {
    return yield* refused("mode");
  }
});

const contents = Effect.fnUntraced(
  function* (bundle: Uint8Array, parent: CommitId, most: number) {
    const git = yield* Repository.Repository;
    const fs = yield* FileSystem.FileSystem;

    const header = yield* Effect.mapError(
      Effect.fromResult(Bundle.header(bundle, WORK)),
      ({ reason }) => refused(reason === "needs" ? "parent" : "bundle"),
    );

    if (header.needs !== parent) {
      return yield* refused("parent");
    }

    // This side holds the parent and its history, or nothing is fetched.
    yield* git.isAncestor(parent, parent);

    const [work] = yield* Effect.scoped(
      Effect.gen(function* () {
        const file = `${yield* fs.makeTempDirectoryScoped({ prefix: "kalfa-bundle-" })}/work`;
        yield* fs.writeFile(file, bundle, { flag: "wx", mode: 0o600 });
        const url = yield* Schema.decodeEffect(Remote.Url)(file);

        return yield* git.fetch({ remote: Remote.url(url), under: WORK, strict: true }).pipe(
          // The bundle is a file of this side, so no credential is asked for.
          Effect.provide(Credentials.none),
        );
      }),
    ).pipe(
      Effect.catchTag(["PlatformError", "SchemaError"], (cause) => Effect.fail(unreadable(cause))),
    );

    if (work === undefined) {
      return yield* refused("bundle");
    }

    const line = yield* git.walk({ include: [work.commit], exclude: [parent] });
    const commits = line.slice(0, -2);
    const [index, files] = line.slice(-2);
    const follows = ({ parents }: Commit.Commit, at: number) =>
      parents.length === 1 && parents[0] === (line[at - 1]?.id ?? parent);

    if (index === undefined || files === undefined || !line.every(follows)) {
      return yield* refused("order");
    }

    if (commits.length > most) {
      return yield* refused("size");
    }

    for (const [at, commit] of commits.entries()) {
      yield* carried(commits[at - 1]?.id ?? parent, commit);
    }

    return { commits, index: index.tree, files: files.tree };
  },
  Effect.mapError((error): Refused | Fails => (Schema.is(Refused)(error) ? error : judged(error))),
);

// One check at a time in this process.
const one = Semaphore.makeUnsafe(1);

/**
 * Reads a bundle of `take` into this side's repository and answers what the worktree held.
 *
 * **Details**
 *
 * It holds the bundle to one ref that needs only `parent`, fetches it with `strict`, and takes the commits only when they are one line on `parent` and each one's files, sent as whole contents, make that commit's own tree. What does not is refused with `mode`, `path` or `text`. No ref moves: point one at the last commit to keep it.
 *
 * Checks run one at a time in a process. `limit.time` counts from a check's own start and fails it with `TimedOut`. `limit.commits` is the most commits of the worktree. The repository's own limits hold too, and one that is passed is `size`. It fails `HistoryTooShort` when this side's repository is shallow. A failure of git here comes without what git said.
 *
 * @category constructors
 */
export const check = Effect.fn("git.checkWorktree")(function* (from: {
  readonly bundle: Uint8Array;
  readonly parent: CommitId;
  readonly limit: { readonly commits: number; readonly time: Duration.Duration };
}): Effect.fn.Return<Snapshot, Refused | Fails, Repository.Repository | FileSystem.FileSystem> {
  yield* Effect.annotateCurrentSpan({ "vcs.ref.base.revision": from.parent });

  const snapshot = yield* contents(from.bundle, from.parent, from.limit.commits).pipe(
    // A span of a call below would hold its own failure, with what git said.
    Effect.withTracerEnabled(false),
    Effect.timeoutOrElse({
      duration: from.limit.time,
      orElse: () => Effect.fail(new Repository.TimedOut({ after: from.limit.time })),
    }),
    one.withPermit,
  );

  yield* Effect.annotateCurrentSpan({ "kalfa.git.commits": snapshot.commits.length });

  return snapshot;
});
