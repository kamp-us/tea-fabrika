/**
 * Commits an edit, the commit that replaces or removes files of one commit, written with no working copy, and reads a commit back as an edit.
 *
 * **Details**
 *
 * Each is written once over the `Repository` service, as `MergeCommit.mergeCommit` is, so every adapter makes the same commit and the committer rule stays in `writeCommit`. Neither moves a ref: the caller points one at the commit, with `moveRef`, only if it is still where the caller read it.
 */
import { Effect, Predicate, type Result, Schema } from "effect";

import type * as Commit from "./Commit.ts";
import type { CommitId } from "./CommitId.ts";
import type { FileChange } from "./Diff.ts";
import * as Lookup from "./internal/lookup.ts";
import * as Repository from "./Repository.ts";

/**
 * What a tree holds at one path: a file (mode 100644 or 100755), a folder, a link or a submodule.
 *
 * @category models
 */
export type Kind = Lookup.Kind;

/**
 * What a base tree holds at a path, or nothing: the lookup an adapter gives `check`.
 *
 * @category models
 */
export type At = Lookup.At;

/**
 * Checks an edit against what a base tree holds, the way `editTree` does: `NotAFile` for the first changed path by UTF-8 bytes that holds no file or passes through a link, removal included, then `PathInTheWay`.
 *
 * **When to use**
 *
 * Use in an adapter of another package that edits a tree it does not hold as git, such as a code host's, so it refuses the same paths git does.
 *
 * **Details**
 *
 * It is the very check both git adapters run. A file removed and a file added below it is allowed, and `"absent"` on a path that holds nothing passes.
 *
 * @category constructors
 */
export const check: (
  changes: Repository.Edit,
  at: At,
) => Result.Result<void, Repository.NotAFile | Repository.PathInTheWay> = Lookup.check;

/**
 * The edit changes no file, so there is nothing to commit.
 *
 * @category errors
 */
export class NoChange extends Schema.TaggedError<NoChange, { readonly brand: unique symbol }>()(
  "NoChange",
  {},
) {}

/**
 * Writes the commit of an edit on `parent` and answers it.
 *
 * **When to use**
 *
 * Use to adopt a live value as a new commit: read a file at main, then commit the changed file on top of main and move a ref to the answer.
 *
 * **Details**
 *
 * The commit has one parent, the tree `editTree` makes, the caller's `author` and `message` as given, and the settings' committer at the clock's time. It fails `NoChange`, and writes nothing, when the edit changes no file: no blob is new and no folder is made again. `NoChange` comes before the message is checked, so a NUL in the message of an edit that changes nothing is still `NoChange`. An edit `editTree` refuses fails with its error. A failure after `editTree`, such as a NUL in the message, can leave the edit's unreachable objects behind, as a refused merge commit can.
 *
 * @category constructors
 */
export const commitEdit = Effect.fn("git.commitEdit")(function* (edit: {
  readonly parent: CommitId;
  readonly changes: Repository.Edit;
  readonly message: string;
  readonly author: Commit.Signature;
}) {
  yield* Effect.annotateCurrentSpan({
    "vcs.ref.base.revision": edit.parent,
    "kalfa.git.changes": edit.changes.size,
  });
  const repo = yield* Repository.Repository;
  const parent = yield* repo.readCommit(edit.parent);
  const tree = yield* repo.editTree(edit.parent, edit.changes);

  if (tree === parent.tree) {
    return yield* new NoChange();
  }

  const commit = yield* repo.writeCommit({
    tree,
    parents: [edit.parent],
    author: edit.author,
    message: edit.message,
  });

  yield* Effect.annotateCurrentSpan({ "kalfa.git.commit": commit.id });

  return commit;
});

/**
 * The commit adds an executable, changes a mode, or touches a link. An edit cannot carry that.
 *
 * @category errors
 */
export class NeedsMode extends Schema.TaggedError<NeedsMode, { readonly brand: unique symbol }>()(
  "NeedsMode",
  {},
) {}

// An edit makes a new file plain and keeps the mode of one it replaces, and it never touches a link.
const keepsModes = (file: FileChange): boolean => {
  const before = Predicate.isTagged(file, "New") ? "100644" : file.before.mode;
  const after = Predicate.isTagged(file, "Deleted") ? before : file.after.mode;

  return before === after && before !== "120000";
};

const changesOf = Effect.fnUntraced(function* (range: {
  readonly before: CommitId;
  readonly commit: CommitId;
}) {
  yield* Effect.annotateCurrentSpan({
    "vcs.ref.base.revision": range.before,
    "vcs.ref.head.revision": range.commit,
  });
  const repo = yield* Repository.Repository;
  const changed = yield* repo.diff(range.before, range.commit);

  if (!changed.every(keepsModes)) {
    return yield* new NeedsMode();
  }

  return changed;
});

/**
 * Reads which files `commit` changes on `before`, when an edit can carry them all.
 *
 * **When to use**
 *
 * Use to learn that an edit cannot carry a commit before any of its files is read, such as when several commits must all go or none.
 *
 * **Details**
 *
 * It asks for `diff` alone and answers what that does. It fails `NeedsMode` exactly when `readEdit` does, and with the failures of `diff`, `NotAFile` for a submodule among them. It cannot tell that a file is too large to read, or that `before` holds a folder where `commit` has a file.
 *
 * @category constructors
 */
export const readChanges = Effect.fn("git.readChanges")(function* (range: {
  readonly before: CommitId;
  readonly commit: CommitId;
}) {
  const changed = yield* changesOf(range);

  yield* Effect.annotateCurrentSpan({ "kalfa.git.changes": changed.length });

  return changed;
});

/**
 * Reads what `commit` changes on `before` as an edit: each file that differs, with its bytes in `commit`, or `"absent"` when `commit` does not hold it.
 *
 * **When to use**
 *
 * Use to send a commit that is already made somewhere that takes whole files, such as a code host's API.
 *
 * **Details**
 *
 * `before` need not be the parent of `commit`. The edit made on `before` holds the files of `commit`, so `editTree` gives `commit`'s own tree id, except for a tree another tool wrote with an old mode such as `100664`, which reads as a plain file's. `editTree` still refuses, with `NotAFile`, an edit that puts a file where `before` holds a folder.
 *
 * It asks for `diff` and then `readFiles`, and fails as they do: `NotUtf8` for a text file that is not UTF-8, `NotAFile` for a submodule. It fails `NeedsMode` after `diff` answered and before a file is read.
 *
 * @category constructors
 */
export const readEdit = Effect.fn("git.readEdit")(function* (range: {
  readonly before: CommitId;
  readonly commit: CommitId;
}) {
  const repo = yield* Repository.Repository;
  const changed = yield* changesOf(range);
  const kept = changed.filter((file) => !Predicate.isTagged(file, "Deleted"));
  const files = yield* repo.readFiles(
    range.commit,
    kept.map((file) => file.path),
  );

  // Each was in the commit a moment ago. One that is not there now is never taken as removed.
  if (files.size !== kept.length) {
    return yield* new Repository.GitUnavailable({
      reason: new Repository.Unreadable({ cause: new Error("a file of the commit is gone") }),
    });
  }

  const edit: Repository.Edit = new Map(
    changed.map((file) => [file.path, files.get(file.path) ?? "absent"] as const),
  );

  yield* Effect.annotateCurrentSpan({ "kalfa.git.changes": edit.size });

  return edit;
});
