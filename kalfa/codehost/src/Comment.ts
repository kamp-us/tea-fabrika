/**
 * What a comment is: text a host account posts on a change request or an issue, which the host shows under it with its own id and link.
 *
 * **Details**
 *
 * A comment's target says which kind it is on, `OnChangeRequest` or `OnIssue`, since some hosts keep the two in two number lists. Its text is Markdown, kept byte for byte, and holds a character that is not white space. Posting the same text again posts a second comment: a comment has no key the host could tell a retry by. A comment write answers a posted comment, its id and link; a read answers the whole comment. A comment read gives one `Page` at a time, oldest update first, and says where the next one starts with a `Since`, by the same keyset rule an issue read keeps, its tie broken by the comment's id.
 */
import { type DateTime, Option, Schema } from "effect";

import * as Author from "./Author.ts";
import * as ChangeRequest from "./ChangeRequest.ts";
import * as Keyset from "./internal/keyset.ts";
import * as Issue from "./Issue.ts";

// A character outside the Unicode White_Space property: a text of white space alone, or no text, is blank.
const VISIBLE = /[^\p{White_Space}]/u;

/**
 * Schema for a comment's text: Markdown, kept byte for byte and never trimmed, with at least one character that is not white space (the Unicode White_Space property). The core sets no length limit: a host's own limit is the host's to refuse.
 *
 * @category models
 */
export const Text = Schema.String.check(Schema.isPattern(VISIBLE)).pipe(
  Schema.brand("@kalfa/codehost/CommentText"),
);

export type Text = typeof Text.Type;

/**
 * Schema for the host's own number of a comment: a whole number above 0.
 *
 * @category models
 */
export const CommentId = Schema.Int.check(Schema.isGreaterThan(0)).pipe(
  Schema.brand("@kalfa/codehost/CommentId"),
);

export type CommentId = typeof CommentId.Type;

/**
 * Schema for where a person opens a comment: an `https://` address with no white space.
 *
 * @category models
 */
export const Link = Schema.String.check(Schema.isPattern(/^https:\/\/\S+$/u)).pipe(
  Schema.brand("@kalfa/codehost/CommentLink"),
);

export type Link = typeof Link.Type;

/**
 * A comment's target: the change request of this id.
 *
 * @category models
 */
export class OnChangeRequest extends Schema.TaggedClass<
  OnChangeRequest,
  { readonly brand: unique symbol }
>()("OnChangeRequest", { id: ChangeRequest.ChangeRequestId }) {}

/**
 * A comment's target: the issue of this id.
 *
 * @category models
 */
export class OnIssue extends Schema.TaggedClass<OnIssue, { readonly brand: unique symbol }>()(
  "OnIssue",
  {
    id: Issue.IssueId,
  },
) {}

/**
 * Schema for a comment's target, told apart by `_tag`.
 *
 * @category models
 */
export const Target = Schema.Union([OnChangeRequest, OnIssue]);

export type Target = typeof Target.Type;

/**
 * What a comment write gets back: the posted comment's id and its link. Two are equal when their fields are.
 *
 * @category models
 */
export class Posted extends Schema.Class<Posted, { readonly brand: unique symbol }>(
  "@kalfa/codehost/CommentPosted",
)({
  id: CommentId,
  link: Link,
}) {}

/**
 * A comment as the host shows it: on what, by whom, its text, when it was posted and when last edited. Two are equal when their fields are.
 *
 * **Details**
 *
 * The author is the ghost when the host no longer has the account. `updatedAt` equals `createdAt` until an edit.
 *
 * @category models
 */
export class Comment extends Schema.Class<Comment, { readonly brand: unique symbol }>(
  "@kalfa/codehost/Comment",
)({
  id: CommentId,
  on: Target,
  link: Link,
  author: Author.Author,
  text: Text,
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
}) {}

// A comment's place in a read: its update time, and its id to break a tie.
const stampOf = (comment: Comment): Keyset.Stamp<CommentId> => ({
  at: comment.updatedAt,
  key: comment.id,
});

/**
 * Where a comment read starts: comments updated after `at`, and those updated exactly at `at` whose ids are not in `given`.
 *
 * **Details**
 *
 * `given` holds the comments an earlier page gave at that very second, so the next read neither repeats nor skips one.
 *
 * @category models
 */
export class Since extends Schema.Class<Since, { readonly brand: unique symbol }>(
  "@kalfa/codehost/CommentSince",
)({
  at: Schema.DateTimeUtc,
  given: Schema.UniqueArray(CommentId),
}) {
  /** A first read from a time: every comment updated at or after it. */
  static from(at: DateTime.Utc): Since {
    return new Since({ at, given: [] });
  }

  /** Whether a read from here gives this comment: updated after `at`, or exactly at `at` and not given yet. */
  admits(comment: Comment): boolean {
    return Keyset.admits(this, stampOf(comment));
  }
}

/**
 * Which comments a comment read gives: those on an issue, on the one named when `issue` is given, that `updatedSince` admits.
 *
 * **Details**
 *
 * `issue` is a number, not an id: the repository is the read's own, so the two cannot disagree.
 *
 * @category models
 */
export class Filter extends Schema.Class<Filter, { readonly brand: unique symbol }>(
  "@kalfa/codehost/CommentFilter",
)({
  issue: Schema.optionalKey(Issue.IssueNumber),
  updatedSince: Since,
}) {
  /** Whether a comment passes: it is on an issue, that issue when one is named, and `updatedSince` admits it. The repository is the core's check. */
  matches(comment: Comment): boolean {
    return (
      comment.on._tag === "OnIssue" &&
      (this.issue === undefined || comment.on.id.number === this.issue) &&
      this.updatedSince.admits(comment)
    );
  }
}

/**
 * One page of a comment read, oldest update first, and where to read from next: none when the read reached the end.
 *
 * @category models
 */
export class Page extends Schema.Class<Page, { readonly brand: unique symbol }>(
  "@kalfa/codehost/CommentPage",
)({
  comments: Schema.Array(Comment),
  next: Schema.OptionFromNullOr(Since),
}) {
  /**
   * The page of `sorted`, admitted comments in update order: its first `most`, and where to read from next only when one more was there.
   *
   * **Details**
   *
   * The next point is the last given comment's time, with the id of every given comment of that time. When the time did not move from
   * `from`, one second held more than a page, and the ids `from` gave join them.
   */
  static cut(from: Since, sorted: ReadonlyArray<Comment>, most: number): Page {
    const { taken, next } = Keyset.cut(from, sorted, most, stampOf);

    return new Page({ comments: taken, next: Option.map(next, (each) => new Since(each)) });
  }
}
