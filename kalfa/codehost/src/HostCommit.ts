/**
 * A host commit: one commit the host makes on a branch from an edit, with the branch moved to it only if the branch is where the caller saw it, or made when the caller says it is new.
 *
 * **Details**
 *
 * The ask names a repository, the branch with where the caller saw it (`OnBranch`) or the commit a new branch starts from (`NewBranch`), git's own `Edit` and a message. There is no author, committer or time: the host makes the commit as the account that holds the access, at its own clock.
 *
 * Every adapter follows one rule, in this order, and the package's shared laws pin it:
 *
 * 1. `on.parent` is a commit of `repository`, else `NoSuchCommit`. A commit held only in another repository is not one.
 * 2. Each changed path is one `CommitEdit.check` accepts over the parent's files: `NotAFile`, then `PathInTheWay`, each naming the first path by UTF-8 bytes.
 * 3. The files after the edit are the parent's with each change applied: a replaced file keeps its mode, a new file is `100644`, a folder left with no file goes, and `"absent"` on a path that holds nothing is no change. The same files as the parent's, an empty edit included, is `NoChange`.
 * 4. For `OnBranch` the branch is at `parent`, else `RefMoved` (it is elsewhere, or gone). For `NewBranch` the branch does not exist, else `RefMoved`, and no branch is in its way, else `RefInTheWay`.
 * 5. One new commit with the one parent `parent`, those files and the message byte for byte; the branch points at it, and the write answers its id.
 *
 * A failure in steps 1 to 4 changes nothing. A host may also fail `HostUnavailable`, `HostRefused` or `HostUnreadable`, each changing
 * nothing, or `WriteMayHaveApplied`.
 */
import type { NoChange } from "@kalfa/git/CommitEdit";
import { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import type {
  NoSuchCommit,
  NotAFile,
  PathInTheWay,
  RefInTheWay,
  RefMoved,
} from "@kalfa/git/Repository";
import { Path } from "@kalfa/git/Tree";
import { Schema } from "effect";

import { RepositoryPath } from "./RepositoryPath.ts";

/**
 * The branch is at `parent` now, and moves to the new commit.
 *
 * @category models
 */
export class OnBranch extends Schema.TaggedClass<OnBranch, { readonly brand: unique symbol }>()(
  "OnBranch",
  {
    branch: Ref.BranchName,
    parent: CommitId,
  },
) {}

/**
 * The branch does not exist yet, and is made at the new commit, whose parent is `parent`.
 *
 * @category models
 */
export class NewBranch extends Schema.TaggedClass<NewBranch, { readonly brand: unique symbol }>()(
  "NewBranch",
  {
    branch: Ref.BranchName,
    parent: CommitId,
  },
) {}

/**
 * Schema for the branch of an ask: one it is on, or one it makes.
 *
 * @category models
 */
export const Branch = Schema.Union([OnBranch, NewBranch]);

/**
 * Schema for git's edit: each path to new bytes, or to `"absent"`, the word for a file that should not exist. Its type is exactly `Repository.Edit`.
 *
 * @category models
 */
export const Changes = Schema.ReadonlyMap(
  Path,
  Schema.Union([Schema.Uint8Array, Schema.Literal("absent")]),
);

/**
 * Schema for a commit message: not empty, no NUL, which git's commit format cannot hold, and no lone surrogate (half of a character), which UTF-8 cannot hold. It is kept byte for byte and never trimmed.
 *
 * @category models
 */
export const Message = Schema.String.check(
  Schema.isNonEmpty(),
  Schema.isPattern(/^[^\0\p{Cs}]*$/u, { title: "a message with no NUL and no lone surrogate" }),
);

/**
 * A host commit to make: one commit on `on.parent` with the edit applied, and the branch moved to it or made at it.
 *
 * @category models
 */
export class HostCommit extends Schema.Class<HostCommit, { readonly brand: unique symbol }>(
  "@kalfa/codehost/HostCommit",
)({
  repository: RepositoryPath,
  on: Branch,
  changes: Changes,
  message: Message,
}) {}

/**
 * Every failure of a host commit of its own, in the order of the rule. Each means nothing changed.
 *
 * @category errors
 */
export type Failure = NoSuchCommit | NotAFile | PathInTheWay | NoChange | RefMoved | RefInTheWay;
