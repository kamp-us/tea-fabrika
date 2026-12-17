/**
 * The memory host's comments: how a host value posts one by its rule, holds one a person posted, changes one, and answers the issue
 * comment read, over any value that holds comments and their targets. `MemoryHost.ts` wraps them in its own controls and errors.
 *
 * @internal
 */
import { DateTime, HashMap, Match, Option, Result, Schema } from "effect";

import * as Author from "../Author.ts";
import type * as ChangeRequest from "../ChangeRequest.ts";
import * as Comment from "../Comment.ts";
import { HostRefused } from "../Errors.ts";
import type * as HostAccount from "../HostAccount.ts";
import type * as Issue from "../Issue.ts";
import type { RepositoryPath } from "../RepositoryPath.ts";
import type { Most } from "../Settings.ts";

/** A host value as far as its comments go: who it posts as, the targets it holds, and its comments in the order posted or added. */
interface HoldsComments {
  readonly access: { readonly account: HostAccount.HostAccount };
  readonly issues: HashMap.HashMap<Issue.IssueId, Issue.Issue>;
  readonly changeRequests: HashMap.HashMap<
    ChangeRequest.ChangeRequestId,
    ChangeRequest.ChangeRequest
  >;
  readonly comments: ReadonlyArray<Comment.Comment>;
}

// Why the host refuses a comment's target, or none when it holds it as the kind it names, in its repository: held as the other kind is
// `kind`, held as neither is `missing`.
const refusal = (host: HoldsComments, on: Comment.Target): Option.Option<"kind" | "missing"> => {
  const same = (each: { readonly repository: string; readonly number: number }) =>
    each.repository === on.id.repository && each.number === on.id.number;
  const [held, other] = Match.valueTags(on, {
    OnChangeRequest: ({ id }) =>
      [HashMap.has(host.changeRequests, id), [...HashMap.keys(host.issues)].some(same)] as const,
    OnIssue: ({ id }) =>
      [HashMap.has(host.issues, id), [...HashMap.keys(host.changeRequests)].some(same)] as const,
  });

  return held ? Option.none() : Option.some(other ? "kind" : "missing");
};

// Where a person opens a memory comment. `.invalid` is a name no host on the internet has.
const linkOf = (on: Comment.Target, id: number): Comment.Link =>
  Schema.decodeSync(Comment.Link)(
    `https://memory.invalid/${on.id.repository}/${on._tag === "OnIssue" ? "issues" : "change-requests"}/${on.id.number}#comment-${id}`,
  );

const sameTarget = (a: Comment.Target, b: Comment.Target): boolean =>
  a._tag === b._tag && a.id.repository === b.id.repository && a.id.number === b.id.number;

/**
 * Posts a comment by the rule, and answers the host after it and the posted comment. The target must be held as the kind it names, in
 * its repository, else `HostRefused`: `kind` when it is held as the other kind, `missing` when it is not held. The comment is by the
 * host's account, posted at `at`, and its id is one past the largest held, so it is never one already held.
 */
export const comment = <H extends HoldsComments>(
  host: H,
  on: Comment.Target,
  text: Comment.Text,
  at: DateTime.Utc,
): Result.Result<readonly [H, Comment.Posted], HostRefused> => {
  const refused = refusal(host, on);

  if (Option.isSome(refused)) {
    return Result.fail(new HostRefused({ reason: refused.value }));
  }

  const id = Schema.decodeSync(Comment.CommentId)(
    Math.max(0, ...host.comments.map((each) => each.id)) + 1,
  );
  const link = linkOf(on, id);
  const posted = new Comment.Comment({
    id,
    on,
    link,
    author: new Author.Account({ account: host.access.account }),
    text,
    createdAt: at,
    updatedAt: at,
  });

  return Result.succeed([
    { ...host, comments: [...host.comments, posted] },
    new Comment.Posted({ id, link }),
  ] as const);
};

/** The host holding a comment a person posted: `held` when its id is held, `not held` when its target is not held as that kind. */
export const added = <H extends HoldsComments>(
  host: H,
  posted: Comment.Comment,
): Result.Result<H, "held" | "not held"> =>
  host.comments.some((each) => each.id === posted.id)
    ? Result.fail("held")
    : Option.isSome(refusal(host, posted.on))
      ? Result.fail("not held")
      : Result.succeed({ ...host, comments: [...host.comments, posted] });

/** The host with a held comment replaced, as a person edits it: `not held` when no comment of that id is held on that target. */
export const changed = <H extends HoldsComments>(
  host: H,
  edit: Comment.Comment,
): Result.Result<H, "not held"> =>
  host.comments.some((each) => each.id === edit.id && sameTarget(each.on, edit.on))
    ? Result.succeed({
        ...host,
        comments: host.comments.map((each) => (each.id === edit.id ? edit : each)),
      })
    : Result.fail("not held");

/**
 * The held comments on the repository's issues the filter passes, by update time, the higher id first in one second, and at most `most`
 * and one. Any order in one second is allowed; this one is not GitHub's fake's, so a core that leans on one order shows.
 */
export const readComments = (
  host: HoldsComments,
  repository: RepositoryPath,
  filter: Comment.Filter,
  most: Most,
): ReadonlyArray<Comment.Comment> =>
  host.comments
    .filter((each) => each.on.id.repository === repository && filter.matches(each))
    .toSorted((a, b) => DateTime.Order(a.updatedAt, b.updatedAt) || b.id - a.id)
    .slice(0, most + 1);
