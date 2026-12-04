/**
 * What an issue is: a numbered item on a repository where people track work, that is not a change request, and this package's id of one,
 * its two states, the filter an issue read takes, and the page it gives.
 *
 * **Details**
 *
 * Some hosts number issues and change requests in one list, and some in two. These words never assume either: an `IssueNumber` is not a `ChangeNumber`, and an `IssueId` is not a `ChangeRequestId`, so a caller always says which kind it means.
 *
 * An issue is `Open` or `Closed`, one class each, told apart by `_tag`. Only a `Closed` holds why and when it was closed. An issue read gives one `Page` at a time, oldest update first, and says where the next one starts with a `Since`: a time, and the issues of that very second an earlier page already gave. `Since.admits` and `Page.cut` are the one rule the core and every host share.
 */
import { DateTime, Option, Schema } from "effect";
import { HostAccount } from "./HostAccount.ts";
import { RepositoryPath } from "./RepositoryPath.ts";

/**
 * Schema for the number the host gave an issue in its repository: a whole number above 0. It is not a `ChangeNumber`.
 *
 * @category models
 */
export const IssueNumber = Schema.Int.check(Schema.isGreaterThan(0)).pipe(Schema.brand("@kalfa/codehost/IssueNumber"));

export type IssueNumber = typeof IssueNumber.Type;

/**
 * This package's own id of an issue: the repository path and the number. Two are equal when their fields are.
 *
 * @category models
 */
export class IssueId extends Schema.Class<IssueId, { readonly brand: unique symbol }>("@kalfa/codehost/IssueId")({
  repository: RepositoryPath,
  number: IssueNumber,
}) {}

/**
 * Schema for a label's name, exact text: "bug" and "Bug" are two labels here, though GitHub's filter takes them as one.
 *
 * @category models
 */
export const Label = Schema.NonEmptyString.pipe(Schema.brand("@kalfa/codehost/Label"));

export type Label = typeof Label.Type;

/**
 * Schema for the number the host gave a milestone in its repository: a whole number above 0.
 *
 * @category models
 */
export const MilestoneNumber = Schema.Int.check(Schema.isGreaterThan(0)).pipe(
  Schema.brand("@kalfa/codehost/MilestoneNumber"),
);

export type MilestoneNumber = typeof MilestoneNumber.Type;

/**
 * A named goal on a repository that issues are grouped under. Its number says which one it is; its title is only shown.
 *
 * @category models
 */
export class Milestone extends Schema.Class<Milestone, { readonly brand: unique symbol }>("@kalfa/codehost/Milestone")({
  number: MilestoneNumber,
  title: Schema.String,
}) {}

// The fields both classes have. Labels and assignees are in host order.
const fields = {
  id: IssueId,
  title: Schema.String,
  labels: Schema.Array(Label),
  milestone: Schema.OptionFromNullOr(Milestone),
  assignees: Schema.Array(HostAccount),
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
};

/**
 * An issue that is not closed.
 *
 * @category models
 */
export class Open extends Schema.TaggedClass<Open, { readonly brand: unique symbol }>("@kalfa/codehost/IssueOpen")(
  "Open",
  fields,
) {}

/**
 * Schema for why an issue was closed: completed, not planned, or a duplicate of another.
 *
 * @category models
 */
export const ClosedAs = Schema.Literals(["Completed", "NotPlanned", "Duplicate"]);

export type ClosedAs = typeof ClosedAs.Type;

/**
 * An issue that is closed, why, and when.
 *
 * @category models
 */
export class Closed extends Schema.TaggedClass<Closed, { readonly brand: unique symbol }>(
  "@kalfa/codehost/IssueClosed",
)("Closed", { ...fields, closedAs: ClosedAs, closedAt: Schema.DateTimeUtc }) {}

/**
 * Schema for an issue in either of its two states.
 *
 * @category models
 */
export const Issue = Schema.Union([Open, Closed]);

export type Issue = typeof Issue.Type;

/**
 * Schema for the two states, as the tags of the classes.
 *
 * @category models
 */
export const State = Schema.Literals(["Open", "Closed"]);

/**
 * Where an issue read starts: issues updated after `at`, and those updated exactly at `at` whose numbers are not in `given`.
 *
 * **Details**
 *
 * `given` holds the issues an earlier page gave at that very second, so the next read neither repeats nor skips one. A host lists
 * the issues of one second in no promised order, so a count to skip could skip one it never gave: the numbers say which.
 *
 * @category models
 */
export class Since extends Schema.Class<Since, { readonly brand: unique symbol }>("@kalfa/codehost/IssueSince")({
  at: Schema.DateTimeUtc,
  given: Schema.UniqueArray(IssueNumber),
}) {
  /** A first read from a time: every issue updated at or after it. */
  static from(at: DateTime.Utc): Since {
    return new Since({ at, given: [] });
  }

  /** Whether a read from here gives this issue: updated after `at`, or exactly at `at` and not given yet. */
  admits(issue: Issue): boolean {
    return (
      DateTime.isGreaterThan(issue.updatedAt, this.at) ||
      (DateTime.Equivalence(issue.updatedAt, this.at) && !this.given.includes(issue.id.number))
    );
  }
}

/**
 * Which issues of one repository an issue read gives. A key left out lets everything through.
 *
 * @category models
 */
export class Filter extends Schema.Class<Filter, { readonly brand: unique symbol }>("@kalfa/codehost/IssueFilter")({
  states: Schema.optionalKey(Schema.NonEmptyArray(State)),
  labels: Schema.optionalKey(Schema.NonEmptyArray(Label)),
  milestone: Schema.optionalKey(MilestoneNumber),
  updatedSince: Schema.optionalKey(Since),
}) {
  /**
   * Whether an issue passes: its state is listed, or no states are; it has every label, by exact text, or none are named; its milestone
   * has this number, or none is named; and `updatedSince` admits it, or there is none.
   */
  matches(issue: Issue): boolean {
    const { states, labels, milestone, updatedSince } = this;

    return (
      (states === undefined || states.includes(issue._tag)) &&
      (labels === undefined || labels.every((label) => issue.labels.includes(label))) &&
      (milestone === undefined || Option.exists(issue.milestone, (each) => each.number === milestone)) &&
      (updatedSince === undefined || updatedSince.admits(issue))
    );
  }
}

/**
 * One page of an issue read, oldest update first, and where to read from next: none when the read reached the end.
 *
 * @category models
 */
export class Page extends Schema.Class<Page, { readonly brand: unique symbol }>("@kalfa/codehost/IssuePage")({
  issues: Schema.Array(Issue),
  next: Schema.OptionFromNullOr(Since),
}) {
  /**
   * The page of `sorted`, admitted issues in update order: its first `most`, and where to read from next only when one more was there.
   *
   * **Details**
   *
   * The next point is the last given issue's time, with the number of every given issue of that time. When the time did not move
   * from `from`, one second held more than a page, and the numbers `from` gave join them.
   */
  static cut(from: Since | undefined, sorted: ReadonlyArray<Issue>, most: number): Page {
    const issues = sorted.slice(0, most);
    const last = issues.at(-1);

    if (sorted.length <= most || last === undefined) {
      return new Page({ issues, next: Option.none() });
    }

    const at = last.updatedAt;
    const here = issues.filter((each) => DateTime.Equivalence(each.updatedAt, at)).map((each) => each.id.number);
    const before = from !== undefined && DateTime.Equivalence(from.at, at) ? from.given : [];
    const given = [...new Set([...before, ...here])].toSorted((a, b) => a - b);

    return new Page({ issues, next: Option.some(new Since({ at, given })) });
  }
}
