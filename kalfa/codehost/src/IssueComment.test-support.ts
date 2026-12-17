// The values and generators the issue comment laws share: a scene drawn from the core's own scene, the world of issues, change requests
// and comments it makes (classes (a) to (h) of the plan's Generators section), the issue filters, the model of what a read must give,
// written here by its rule and not by `Filter.matches` or `Since.admits`, and the edits a person makes. `IssueCommentTest.test-support.ts`
// and this package's own laws both read them, so a host adapter passes the same laws as `/memory` does.
//
// Times are whole seconds from a small window, so comments of one second are common. Comment ids are drawn in an order that is not the
// time order, so a host that sorts by id and one that sorts by time give two different lists. `reachedIssueComments` names the classes,
// each read off the drawn world itself, so a class dropped from the generator fails loudly.
import { Arbitrary, DateTime, Schema } from "effect";

import * as Author from "./Author.ts";
import type * as ChangeRequest from "./ChangeRequest.ts";
import { between, listing, scene, worldFrom } from "./CodeHost.test-support.ts";
import { commentText, OTHER_SPACE, onChangeRequest, onIssue } from "./Comment.test-support.ts";
import * as Comment from "./Comment.ts";
import * as HostAccount from "./HostAccount.ts";
import { issueIdOf, openIssue, second, secondsOf } from "./Issue.test-support.ts";
import * as Issue from "./Issue.ts";
import type { RepositoryPath } from "./RepositoryPath.ts";

export { second, secondsOf } from "./Issue.test-support.ts";

// ---------------------------------------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------------------------------------

const commentId = (value: number): Comment.CommentId =>
  Schema.decodeUnknownSync(Comment.CommentId)(value);

export const issueNumber = (value: number): Issue.IssueNumber =>
  Schema.decodeUnknownSync(Issue.IssueNumber)(value);

/** A comment's link as GitHub writes it: on the issue's or the pull request's page, with the id. */
const linkFor = (on: Comment.Target, id: number): Comment.Link =>
  Schema.decodeSync(Comment.Link)(
    `https://github.com/${on.id.repository}/${on._tag === "OnIssue" ? "issues" : "pull"}/${on.id.number}#issuecomment-${id}`,
  );

/** Everything a comment is made of, as plain parts. */
interface CommentSpec {
  readonly id: number;
  readonly on: Comment.Target;
  readonly author: Author.Author;
  readonly text: Comment.Text;
  readonly created: number;
  readonly at: number;
}

export const commentOf = (spec: CommentSpec): Comment.Comment =>
  new Comment.Comment({
    id: commentId(spec.id),
    on: spec.on,
    link: linkFor(spec.on, spec.id),
    author: spec.author,
    text: spec.text,
    createdAt: second(spec.created),
    updatedAt: second(spec.at),
  });

/** The comment as a person edits it at a later second: another text, the same id, target, author and first time. */
export const editedComment = (comment: Comment.Comment, at: number): Comment.Comment =>
  new Comment.Comment({
    ...comment,
    text: commentText(`${comment.text} edited`),
    updatedAt: second(at),
  });

/** A comment as plain data, whole: `Equal` on an account looks at its id only, so a law that must see a name too compares this. */
export const plainRead = (comment: Comment.Comment) => Schema.encodeSync(Comment.Comment)(comment);

/** Comments as plain data, by id, so two sets compare whole with `toEqual`. */
export const plainComments = (comments: Iterable<Comment.Comment>) =>
  [...comments].toSorted((a, b) => a.id - b.id).map(plainRead);

// ---------------------------------------------------------------------------------------------------------
// The model: what a read must give, by its rule
// ---------------------------------------------------------------------------------------------------------

/** Whether a read from `since` gives the comment, by the rule: a later second, or the same second and an id not given. */
export const admittedComment = (since: Comment.Since, comment: Comment.Comment): boolean => {
  const at = DateTime.toEpochMillis(since.at);
  const updated = DateTime.toEpochMillis(comment.updatedAt);

  return updated > at || (updated === at && !since.given.includes(comment.id));
};

/** Whether a read of `repository` with `filter` gives the comment, by its rule: on an issue of that repository, the one named, admitted. */
export const passesComment = (
  repository: RepositoryPath,
  filter: Comment.Filter,
  comment: Comment.Comment,
): boolean =>
  comment.on._tag === "OnIssue" &&
  comment.on.id.repository === repository &&
  (filter.issue === undefined || comment.on.id.number === filter.issue) &&
  admittedComment(filter.updatedSince, comment);

/** The held comments a whole read of `repository` with `filter` gives, by id. */
export const modelComments = (
  held: ReadonlyArray<Comment.Comment>,
  repository: RepositoryPath,
  filter: Comment.Filter,
): ReadonlyArray<Comment.Comment> =>
  held.filter((each) => passesComment(repository, filter, each)).toSorted((a, b) => a.id - b.id);

/** A filter of this issue, or none, reading from `since`. */
export const filterOf = (
  issue: Issue.IssueNumber | undefined,
  since: Comment.Since,
): Comment.Filter =>
  new Comment.Filter({ ...(issue === undefined ? {} : { issue }), updatedSince: since });

/** Comments in update order, and by id in one second: one order a host may give. */
export const byUpdate = (a: Comment.Comment, b: Comment.Comment): number =>
  DateTime.toEpochMillis(a.updatedAt) - DateTime.toEpochMillis(b.updatedAt) || a.id - b.id;

// ---------------------------------------------------------------------------------------------------------
// The scene and the world it makes
// ---------------------------------------------------------------------------------------------------------

/** One drawn comment past the fixed ones: its second in the window, its target among the issues, and whether it was edited. */
const extra = Arbitrary.all({
  offset: between(0, 8),
  target: between(0, 3),
  edited: between(0, 1),
});

/** Everything an issue comment world is made of, as plain drawn values. */
const issueCommentScene = Arbitrary.all({
  base: scene,
  start: between(1_600_000_000, 1_900_000_000),
  first: between(1, 4000),
  most: between(1, 4),
  ids: between(1_000_000, 9_000_000),
  order: Arbitrary.array(between(0, 999), { minLength: 40, maxLength: 40 }),
  extras: Arbitrary.array(extra, { minLength: 0, maxLength: 6 }),
});

type IssueCommentScene = typeof issueCommentScene extends Arbitrary.Arbitrary<infer A> ? A : never;

/** What a host holds for the issue comment laws: issues, change requests (numbers never shared with an issue), and comments on both. */
export interface IssueCommentHeld {
  readonly issues: ReadonlyArray<Issue.Issue>;
  readonly changeRequests: ReadonlyArray<ChangeRequest.ChangeRequest>;
  readonly comments: ReadonlyArray<Comment.Comment>;
}

export interface IssueCommentWorld {
  readonly held: IssueCommentHeld;
  /** The repository the laws read. */
  readonly repository: RepositoryPath;
  /** Another repository that holds issues of the same numbers, with comments (b). */
  readonly other: RepositoryPath;
  /** A repository that holds nothing. */
  readonly empty: RepositoryPath;
  /** The page size this world is read with. */
  readonly most: number;
  /** The first second a comment is at. */
  readonly start: number;
  /** The word every text and account name holds, and no span may. */
  readonly marker: string;
  /** The issue filters the laws read with (e): none, issues with and without comments, a change request's number, a number held as nothing. */
  readonly issues: ReadonlyArray<readonly [label: string, issue: Issue.IssueNumber | undefined]>;
  /** The largest id held: a new comment takes one past it. */
  readonly topId: number;
}

/** The texts a comment takes in turn (a), each holding the marker. */
const textsOf = (marker: string, word: string): ReadonlyArray<Comment.Text> => [
  commentText(`${marker} ${word} done`),
  commentText(`## ${marker}\n\n- one\n- ${word}\n\n\`\`\`ts\nconst a = 1;\n\`\`\``),
  commentText(`${marker} \u{1F600}\u{1F44D}\u{1F3FD} é ñ שלום 设 ${word}`),
  commentText(` \t${marker}\r\n${word}\rend \n `),
  commentText(`${marker}${OTHER_SPACE.join("")}${word}`),
];

/**
 * The world of a scene. Issues `first` to `first + 4` of the repository (the last with no comment), change requests `first + 10` and
 * `first + 11`, and the first two issue numbers again in `other`. Comment seconds, from `start`: a run of `most + 1` (c, at the start),
 * one alone, a run of `most + 2` (c, inside), then two, one, one, and the drawn ones. A change request comment sits in the first, a tie,
 * and the last second (d); the other repository's comments in the same seconds (b).
 */
const issueCommentWorld = (drawn: IssueCommentScene): IssueCommentWorld => {
  const base = worldFrom(drawn.base);
  const { repository, other, empty, marker } = base;
  const { start, most, first } = drawn;
  const texts = textsOf(marker, drawn.base.words[0].trim() || "word");
  const person = new Author.Account({
    account: new HostAccount.HostAccount({
      id: HostAccount.AccountId.make(drawn.base.account),
      name: `${marker} one`,
    }),
  });
  const authors: ReadonlyArray<Author.Author> = [person, Author.ghost];

  const issues = [0, 1, 2, 3, 4].map((index) => openIssue(issueIdOf(repository, first + index)));
  const thereIssues = [0, 1].map((index) => openIssue(issueIdOf(other, first + index)));
  const changeRequests = [
    ...listing(base, repository, 2, first + 10),
    ...listing(base, other, 1, first + 10),
  ];

  const seconds = [
    ...Array.from({ length: most + 1 }, () => start),
    start + 2,
    ...Array.from({ length: most + 2 }, () => start + 4),
    start + 6,
    start + 6,
    start + 7,
    start + 8,
  ];
  const onHere = (index: number) => onIssue(repository, first + (index % 4));
  const parts: ReadonlyArray<{
    readonly on: Comment.Target;
    readonly at: number;
    readonly edited: boolean;
  }> = [
    ...seconds.map((at, index) => ({ on: onHere(index), at, edited: index % 3 === 1 })),
    ...drawn.extras.map((each) => ({
      on: onHere(each.target),
      at: start + each.offset,
      edited: each.edited === 1,
    })),
    { on: onChangeRequest(repository, first + 10), at: start, edited: false },
    { on: onChangeRequest(repository, first + 11), at: start + 4, edited: true },
    { on: onChangeRequest(repository, first + 10), at: start + 8, edited: false },
    { on: onIssue(other, first), at: start, edited: false },
    { on: onIssue(other, first + 1), at: start + 4, edited: true },
    { on: onChangeRequest(other, first + 10), at: start + 6, edited: false },
  ];
  // Ids in a drawn order, spread apart, so the id order is not the time order.
  const order = drawn.order
    .map((value, index) => [value, index] as const)
    .toSorted((a, b) => a[0] - b[0] || a[1] - b[1]);
  const drawnIds = parts.map((_, index) => drawn.ids + 3 * (order[index]?.[1] ?? index + 40));
  // The first comment, at the first second, takes the larger id of it and the one alone at `start + 2`, so the id order is never the time order.
  const [early, late] = [drawnIds[0] ?? 0, drawnIds[most + 1] ?? 0];
  const idAt = (index: number) =>
    index === 0
      ? Math.max(early, late)
      : index === most + 1
        ? Math.min(early, late)
        : (drawnIds[index] ?? 0);

  const comments = parts.map((part, index) =>
    commentOf({
      id: idAt(index),
      on: part.on,
      author: authors[index % authors.length] ?? person,
      text: texts[index % texts.length] ?? texts[0] ?? commentText(marker),
      created: part.edited ? part.at - 100 : part.at,
      at: part.at,
    }),
  );

  return {
    held: { issues: [...issues, ...thereIssues], changeRequests, comments },
    repository,
    other,
    empty,
    most,
    start,
    marker,
    issues: [
      ["the whole repository", undefined],
      ["an issue with comments", issueNumber(first)],
      ["another issue with comments", issueNumber(first + 1)],
      ["an issue with no comment", issueNumber(first + 4)],
      ["a change request's number", issueNumber(first + 10)],
      ["a number held as nothing", issueNumber(first + 50)],
    ],
    topId: Math.max(...comments.map((each) => each.id)),
  };
};

export const issueCommentWorlds: Arbitrary.Arbitrary<IssueCommentWorld> = issueCommentScene.pipe(
  Arbitrary.map(issueCommentWorld),
);

/** The comments a whole read of the world's repository gives: those on its issues. */
export const hereOf = (world: IssueCommentWorld): ReadonlyArray<Comment.Comment> =>
  world.held.comments.filter(
    (each) => each.on._tag === "OnIssue" && each.on.id.repository === world.repository,
  );

/** The last second any comment is at. */
export const latest = (comments: ReadonlyArray<Comment.Comment>): number =>
  Math.max(...comments.map((each) => secondsOf(each.updatedAt)));

/** A start before every comment. */
export const before = (world: IssueCommentWorld): Comment.Since =>
  Comment.Since.from(second(world.start - 1));

/**
 * The start points (g) and the exact rests (h) of a whole read of the world's repository: before every comment, exactly at a tie
 * second, after every comment, and a `Since` that leaves exactly `most`, and `most + 1`.
 */
export const startsOf = (
  world: IssueCommentWorld,
): ReadonlyArray<readonly [label: string, since: Comment.Since]> => {
  const sorted = hereOf(world).toSorted(byUpdate);
  const leaving = (count: number): Comment.Since => {
    const head = sorted[sorted.length - count];
    if (head === undefined) return before(world);
    const given = sorted
      .slice(0, sorted.length - count)
      .filter((each) => DateTime.Equivalence(each.updatedAt, head.updatedAt))
      .map((each) => each.id)
      .toSorted((a, b) => a - b);

    return new Comment.Since({ at: head.updatedAt, given });
  };

  return [
    ["before every comment", before(world)],
    ["at a tie second", Comment.Since.from(second(world.start + 4))],
    ["after every comment", Comment.Since.from(second(latest(world.held.comments) + 1))],
    ["exactly most left", leaving(world.most)],
    ["most and one left", leaving(world.most + 1)],
  ];
};

/**
 * The changes a person makes between pages or before a catch-up (f): an edit to a comment, an edit to another, and a new comment, all
 * in one later second, `at`.
 */
export const changesAt = (
  world: IssueCommentWorld,
  picks: ReadonlyArray<Comment.Comment>,
  at: number,
): ReadonlyArray<Comment.Comment> => [
  ...picks.map((each) => editedComment(each, at)),
  commentOf({
    id: world.topId + 7,
    on: onIssue(world.repository, world.held.issues[2]?.id.number ?? 1),
    author: Author.ghost,
    text: commentText(`${world.marker} new`),
    created: at,
    at,
  }),
];

// ---------------------------------------------------------------------------------------------------------
// Reach
// ---------------------------------------------------------------------------------------------------------

/** How many comments each second holds. */
const perSecond = (comments: ReadonlyArray<Comment.Comment>): ReadonlyMap<number, number> => {
  const counts = new Map<number, number>();
  for (const each of comments)
    counts.set(secondsOf(each.updatedAt), (counts.get(secondsOf(each.updatedAt)) ?? 0) + 1);
  return counts;
};

/** The classes of the plan's Generators section a world reaches, (a) to (e), (g) and (h), each read off the world, in order. */
export const reachedIssueComments = (world: IssueCommentWorld): string => {
  const here = hereOf(world);
  const all = world.held.comments;
  const counts = perSecond(here);
  const earliest = Math.min(...counts.keys());
  const onChange = all.filter(
    (each) => each.on._tag === "OnChangeRequest" && each.on.id.repository === world.repository,
  );
  const there = all.filter(
    (each) => each.on.id.repository === world.other && each.on._tag === "OnIssue",
  );
  const numbers = (kind: Comment.Target["_tag"], repository: RepositoryPath): ReadonlySet<number> =>
    new Set(
      all
        .filter((each) => each.on._tag === kind && each.on.id.repository === repository)
        .map((each) => each.on.id.number),
    );
  const issueNumbers: ReadonlySet<number> = new Set(
    world.held.issues
      .filter((each) => each.id.repository === world.repository)
      .map((each) => each.id.number),
  );
  const changeNumbers: ReadonlySet<number> = new Set(
    world.held.changeRequests
      .filter((each) => each.id.repository === world.repository)
      .map((each) => each.id.number),
  );
  const ids = all.map((each) => each.id);
  const sortedByTime = here.toSorted(byUpdate).map((each) => each.id);
  const starts = startsOf(world);
  const rest = (since: Comment.Since) => here.filter((each) => admittedComment(since, each)).length;
  const named = world.issues.map(([, issue]) => issue);

  const classes: ReadonlyArray<readonly [string, boolean]> = [
    [
      "a",
      here.some((each) => each.author._tag === "Account") &&
        here.some((each) => each.author._tag === "Ghost") &&
        here.some((each) => DateTime.Equivalence(each.createdAt, each.updatedAt)) &&
        here.some((each) => DateTime.isLessThan(each.createdAt, each.updatedAt)) &&
        new Set(here.map((each) => each.text)).size >= 5 &&
        new Set(ids).size === ids.length &&
        sortedByTime.join() !== sortedByTime.toSorted((a, b) => a - b).join(),
    ],
    [
      "b",
      there.length > 0 &&
        [...numbers("OnIssue", world.other)].some((n) =>
          numbers("OnIssue", world.repository).has(n),
        ),
    ],
    [
      "c",
      (counts.get(earliest) ?? 0) > world.most &&
        [...counts].some(([at, count]) => at !== earliest && count > world.most),
    ],
    [
      "d",
      onChange.some((each) => counts.has(secondsOf(each.updatedAt))) &&
        [...issueNumbers].every((n) => !changeNumbers.has(n)),
    ],
    [
      "e",
      named.includes(undefined) &&
        named.some((n) => n !== undefined && numbers("OnIssue", world.repository).has(n)) &&
        named.some(
          (n) =>
            n !== undefined && issueNumbers.has(n) && !numbers("OnIssue", world.repository).has(n),
        ) &&
        named.some((n) => n !== undefined && changeNumbers.has(n)) &&
        named.some((n) => n !== undefined && !issueNumbers.has(n) && !changeNumbers.has(n)),
    ],
    [
      "g",
      starts.some(([, since]) => rest(since) === here.length) &&
        starts.some(
          ([, since]) => (counts.get(secondsOf(since.at)) ?? 0) > 1 && rest(since) < here.length,
        ) &&
        starts.some(([, since]) => rest(since) === 0),
    ],
    [
      "h",
      starts.some(([, since]) => rest(since) === world.most) &&
        starts.some(([, since]) => rest(since) === world.most + 1),
    ],
  ];

  return classes.flatMap(([id, yes]) => (yes ? [id] : [])).join(" ");
};

/** What `reachedIssueComments` must give for every world. */
export const ISSUE_COMMENT_REACHED = "a b c d e g h";

/** A comment's whole target as text, for a label. */
export const where = (comment: Comment.Comment): string =>
  `${comment.on._tag} ${comment.on.id.repository}#${comment.on.id.number} c${comment.id}`;
