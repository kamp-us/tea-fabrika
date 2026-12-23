/**
 * What a change request is: a request on the host to bring the commits of one branch into another, in one of four states, and the ids, branches and filter around it.
 *
 * **Details**
 *
 * A change request is `Draft`, `Open`, `Merged` or `Closed`, one class each, told apart by `_tag`. Only a `Merged` holds the commit it was merged as. The target branch sits in the id's repository, and a source branch says which repository it is in, since a fork's is not the target's, or that it is gone. Every class is equal to another by its fields.
 *
 * A part the host no longer has is gone, and an `Option` that is none: the repository of a source branch. A gone part is a fact of the answer, never a failure. It encodes as `null`.
 *
 * An author the host no longer has is the ghost, a case of `Author` of its own, never none.
 */
import { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import { Array as Arr, Equal, Order, Schema } from "effect";

import * as Author from "./Author.ts";
import { HostAccount } from "./HostAccount.ts";
import * as Issue from "./Issue.ts";
import { RepositoryPath } from "./RepositoryPath.ts";

/**
 * Schema for the number the host gave a change request in its repository: a whole number above 0.
 *
 * @category models
 */
export const ChangeNumber = Schema.Int.check(Schema.isGreaterThan(0)).pipe(
  Schema.brand("@kalfa/codehost/ChangeNumber"),
);

export type ChangeNumber = typeof ChangeNumber.Type;

/**
 * This package's own id of a change request: the repository path and the number. Delivery and Incidents name a change request by it.
 *
 * @category models
 */
export class ChangeRequestId extends Schema.Class<
  ChangeRequestId,
  { readonly brand: unique symbol }
>("@kalfa/codehost/ChangeRequestId")({ repository: RepositoryPath, number: ChangeNumber }) {}

/**
 * The branches and text for a new change request. The source repository must be known.
 *
 * @category models
 */
export class OpenAsk extends Schema.Class<OpenAsk, { readonly brand: unique symbol }>(
  "@kalfa/codehost/OpenAsk",
)({
  source: Schema.Struct({ repository: RepositoryPath, name: Ref.BranchName }),
  target: Ref.BranchName,
  title: Schema.String,
  description: Schema.String,
  draft: Schema.Boolean,
}) {}

/**
 * The branch a change request wants to bring in, and the repository it is in: a fork's is another than the target's. The repository is none
 * when it is gone: the host deleted it, and still names the branch.
 *
 * @category models
 */
export class SourceBranch extends Schema.Class<SourceBranch, { readonly brand: unique symbol }>(
  "@kalfa/codehost/SourceBranch",
)({ repository: Schema.OptionFromNullOr(RepositoryPath), name: Ref.BranchName }) {
  /** Git's full ref of the branch, `refs/heads/<name>`. */
  get ref(): Ref.RefName {
    return Ref.toRef(this.name);
  }
}

// The fields every class has. The target branch sits in the id's repository.
const fields = {
  id: ChangeRequestId,
  source: SourceBranch,
  target: Ref.BranchName,
  newest: CommitId,
  title: Schema.String,
  // The empty text when the host has none.
  description: Schema.String,
  // Who opened it: an account, or the ghost when the host no longer has that account.
  author: Author.Author,
};

/**
 * A change request its author does not yet call done.
 *
 * @category models
 */
export class Draft extends Schema.TaggedClass<Draft, { readonly brand: unique symbol }>()(
  "Draft",
  fields,
) {}

/**
 * A change request that is not a draft and is neither merged nor closed.
 *
 * @category models
 */
export class Open extends Schema.TaggedClass<Open, { readonly brand: unique symbol }>()(
  "Open",
  fields,
) {}

/**
 * A change request the host shows as brought in, and the commit it was merged as.
 *
 * @category models
 */
export class Merged extends Schema.TaggedClass<Merged, { readonly brand: unique symbol }>()(
  "Merged",
  {
    ...fields,
    mergedAs: CommitId,
  },
) {}

/**
 * A change request closed without being brought in.
 *
 * @category models
 */
export class Closed extends Schema.TaggedClass<Closed, { readonly brand: unique symbol }>()(
  "Closed",
  fields,
) {}

/**
 * Schema for a change request in any of its four states.
 *
 * @category models
 */
export const ChangeRequest = Schema.Union([Draft, Open, Merged, Closed]);

export type ChangeRequest = typeof ChangeRequest.Type;

/**
 * Schema for the four states, as the tags of the classes.
 *
 * @category models
 */
export const State = Schema.Literals(["Draft", "Open", "Merged", "Closed"]);

/**
 * Which change requests of one repository a list read gives. A key left out lets everything through.
 *
 * @category models
 */
export class Filter extends Schema.Class<Filter, { readonly brand: unique symbol }>(
  "@kalfa/codehost/Filter",
)({
  states: Schema.optionalKey(Schema.NonEmptyArray(State)),
  source: Schema.optionalKey(SourceBranch),
  author: Schema.optionalKey(Author.Author),
}) {
  /**
   * Whether a change request passes: its state is listed, or no states are; its source is the filter's (the same repository, or both
   * gone, and the same name), or none is; and its author is the filter's (the same account by id, or both the ghost), or none is.
   */
  matches(changeRequest: ChangeRequest): boolean {
    return (
      (this.states === undefined || this.states.includes(changeRequest._tag)) &&
      (this.source === undefined || Equal.equals(this.source, changeRequest.source)) &&
      (this.author === undefined || Equal.equals(this.author, changeRequest.author))
    );
  }
}

/**
 * A change request in the host's merge queue: the host will merge it by itself, at this one commit, while its rule allows it. `request` is
 * the id of the write that queued it.
 *
 * @category models
 */
export class QueueEntry extends Schema.Class<QueueEntry, { readonly brand: unique symbol }>(
  "@kalfa/codehost/QueueEntry",
)({ change: ChangeRequestId, commit: CommitId, request: Schema.NonEmptyString }) {}

/**
 * What came of asking for an entry to be taken out of the queue. `Out`: it is out and never merges, taken by `account`, which is none when
 * the host does not say. `Merged`: it was too late, and the target branch holds the merge `as`. `Pending`: its merge is on its way and may
 * still land, so the host settles it later; ask again to learn which it became.
 *
 * @category models
 */
export const Withdrawal = Schema.TaggedUnion({
  Out: { account: Schema.Option(HostAccount) },
  Pending: {},
  Merged: { as: CommitId },
});

export type Withdrawal = typeof Withdrawal.Type;

/** Issues in order: the repository path as exact text, then the number. */
const byPathThenNumber: Order.Order<Issue.IssueId> = Order.combine(
  Order.mapInput(Order.String, (issue: Issue.IssueId) => issue.repository),
  Order.mapInput(Order.Number, (issue: Issue.IssueId) => issue.number),
);

/**
 * The issues one change request closes: the host closes them when it merges the change request. An issue may sit in another repository.
 * `issues` is sorted by repository path, as exact text, then number, with no id twice. It is not a change request: it holds only the id.
 *
 * @category models
 */
export class ClosingIssues extends Schema.Class<ClosingIssues, { readonly brand: unique symbol }>(
  "@kalfa/codehost/ClosingIssues",
)({ id: ChangeRequestId, issues: Schema.Array(Issue.IssueId) }) {
  /** Sorts the issues and drops repeats, so every host's answer reads the same whatever order it gave. */
  static of(id: ChangeRequestId, issues: ReadonlyArray<Issue.IssueId>): ClosingIssues {
    const once = Arr.dedupeAdjacentWith(
      Arr.sort(issues, byPathThenNumber),
      (a, b) => byPathThenNumber(a, b) === 0,
    );

    return new ClosingIssues({ id, issues: once });
  }
}
