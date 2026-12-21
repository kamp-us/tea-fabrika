/**
 * What a bot write changes on GitHub: its operation, its target, and the one ledger stream each target's attempts are kept on.
 *
 * **Details**
 *
 * A target names its repository twice: GitHub's repository id, which a rename keeps, and the path, kept for reading. Two targets are the same
 * when their repository ids and the rest are: so a target's stream is keyed by the repository id, never by the path, and a renamed
 * repository keeps its attempts. A pull request and an issue share GitHub's number space, so both are a `Numbered`.
 */
// oxlint-disable-next-line no-restricted-imports -- edge: a target reuses Code hosting's repository id schema; this file asks for no grant (X1)
import { AccessGrant } from "@kalfa/codehost";
import { ChangeRequest, RepositoryPath } from "@kalfa/codehost";
import { Schema } from "effect";

/**
 * The bot writes: opening a change request, closing one, its close note, an issue comment, and a host commit.
 *
 * @category models
 */
export const OPERATIONS = ["open", "close", "closeNote", "comment", "commit"] as const;

export const Operation = Schema.Literals(OPERATIONS);

export type Operation = typeof Operation.Type;

/** What the grant must open for each operation. Total: a sixth operation does not compile without a row. */
export const needs: { readonly [O in Operation]: AccessGrant.Action } = {
  open: "open",
  close: "close",
  closeNote: "close",
  comment: "comment",
  commit: "push",
};

/**
 * Which earlier unresolved operation on the same target holds a start of this one. An unresolved close holds the next close, a note the next
 * note, a commit the next commit on that branch. An open holds nothing, since opening is find-first on GitHub's side, and a comment holds
 * nothing, since a new comment is a new request and not a repeat.
 */
export const heldBy: { readonly [O in Operation]: ReadonlyArray<Operation> } = {
  open: [],
  close: ["close"],
  closeNote: ["closeNote"],
  comment: [],
  commit: ["commit"],
};

/**
 * A repository as a bot write names it: the host, GitHub's repository id, and the path for reading.
 *
 * @category models
 */
export class Repository extends Schema.Class<Repository, { readonly brand: unique symbol }>(
  "fabrikalfa/Target/Repository",
)({
  host: Schema.Literal("github.com"),
  id: AccessGrant.RepositoryId,
  path: RepositoryPath.RepositoryPath,
}) {}

const Branch = ChangeRequest.SourceBranch.fields.name;

/**
 * The GitHub object a bot write changes: a numbered pull request or issue, a branch pair for an open before a number exists, or a branch
 * for a host commit.
 *
 * @category models
 */
export const Target = Schema.TaggedUnion({
  Numbered: { repository: Repository, number: Schema.Int.check(Schema.isGreaterThan(0)) },
  Branches: { repository: Repository, source: Branch, target: Branch },
  Branch: { repository: Repository, branch: Branch },
});

export type Target = typeof Target.Type;

/**
 * The first part of every target's stream. Only a bot write's start and its result are kept under it.
 *
 * @category streams
 */
export const PREFIX = "fabrikalfa/targets/";

/**
 * The one stream of a target: `fabrikalfa/targets/github.com/<repository id>/number/7`, `.../branch/<name>`, or
 * `.../open/<source>/<target>`. Each branch name is URI-encoded, so a `/` in a name cannot make two targets one stream.
 *
 * @category streams
 */
export const streamOf = (target: Target): string => {
  const base = `${PREFIX}${target.repository.host}/${target.repository.id}`;
  switch (target._tag) {
    case "Numbered":
      return `${base}/number/${target.number}`;
    case "Branches":
      return `${base}/open/${encodeURIComponent(target.source)}/${encodeURIComponent(target.target)}`;
    case "Branch":
      return `${base}/branch/${encodeURIComponent(target.branch)}`;
  }
};
