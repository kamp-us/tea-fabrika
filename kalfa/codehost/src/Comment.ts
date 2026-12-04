/**
 * What a comment is: text a host account posts on a change request or an issue, which the host shows under it with its own id and link.
 *
 * **Details**
 *
 * A comment's target says which kind it is on, `OnChangeRequest` or `OnIssue`, since some hosts keep the two in two number lists. Its text is Markdown, kept byte for byte, and holds a character that is not white space. Posting the same text again posts a second comment: a comment has no key the host could tell a retry by. A comment write answers a posted comment: its id and link.
 */
import { Schema } from "effect";
import * as ChangeRequest from "./ChangeRequest.ts";
import * as Issue from "./Issue.ts";

// A character outside the Unicode White_Space property: a text of white space alone, or no text, is blank.
const VISIBLE = /[^\p{White_Space}]/u;

/**
 * Schema for a comment's text: Markdown, kept byte for byte and never trimmed, with at least one character that is not white space (the Unicode White_Space property). The core sets no length limit: a host's own limit is the host's to refuse.
 *
 * @category models
 */
export const Text = Schema.String.check(Schema.isPattern(VISIBLE)).pipe(Schema.brand("@kalfa/codehost/CommentText"));

export type Text = typeof Text.Type;

/**
 * Schema for the host's own number of a comment: a whole number above 0.
 *
 * @category models
 */
export const CommentId = Schema.Int.check(Schema.isGreaterThan(0)).pipe(Schema.brand("@kalfa/codehost/CommentId"));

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
export class OnChangeRequest extends Schema.TaggedClass<OnChangeRequest, { readonly brand: unique symbol }>()(
  "OnChangeRequest",
  { id: ChangeRequest.ChangeRequestId },
) {}

/**
 * A comment's target: the issue of this id.
 *
 * @category models
 */
export class OnIssue extends Schema.TaggedClass<OnIssue, { readonly brand: unique symbol }>()("OnIssue", {
  id: Issue.IssueId,
}) {}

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
export class Posted extends Schema.Class<Posted, { readonly brand: unique symbol }>("@kalfa/codehost/CommentPosted")({
  id: CommentId,
  link: Link,
}) {}
