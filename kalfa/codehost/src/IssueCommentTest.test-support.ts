// The issue comment read laws every code host adapter passes, IC1 to IC7, run through `issueComments` of `CodeHostTest.test-support.ts`. A
// runner gives an `IssueCommentSubject`: how to make a host that holds some issues, change requests and comments, how a person posts or
// edits a comment, and how the comment read is made to fail. Each law draws a world (`IssueComment.test-support.ts`), puts it in a new
// host for each run and asks the service, so a host that passes reads comments as every other one does.
import { describe, expect, it } from "@effect/vitest";
import { Effect, type Layer, Option, type Tracer } from "effect";

import {
  accountTexts,
  failureWord,
  forms,
  hostErrors,
  SEED,
  shown,
  traced,
  withMost,
} from "./CodeHost.test-support.ts";
import type { SuiteOptions } from "./CodeHostTest.test-support.ts";
import {
  CodeHost,
  Comment,
  type Errors,
  type Issue,
  Read,
  type RepositoryPath,
  type Settings,
} from "./index.ts";
import {
  before,
  byUpdate,
  changesAt,
  filterOf,
  hereOf,
  ISSUE_COMMENT_REACHED,
  type IssueCommentHeld,
  issueCommentWorlds,
  type IssueCommentWorld,
  latest,
  modelComments,
  passesComment,
  plainComments,
  reachedIssueComments,
  second,
  secondsOf,
  startsOf,
} from "./IssueComment.test-support.ts";

export type { IssueCommentHeld } from "./IssueComment.test-support.ts";

/** A kind of code host adapter, as the issue comment laws reach it. */
export interface IssueCommentSubject<R> {
  /** A new host holding these issues, change requests and comments, with these settings: one for each run of each law. */
  readonly host: (
    held: IssueCommentHeld,
    settings: Settings.Values,
  ) => Layer.Layer<CodeHost.CodeHost | R>;
  /** A person posts a comment (a new id) or edits one (a held id, a later update time). */
  readonly change: (comment: Comment.Comment) => Effect.Effect<void, never, R>;
  /** The comment read fails from now on with this error, or answers again with none. */
  readonly fail: (error: Option.Option<Errors.ReadError>) => Effect.Effect<void, never, R>;
}

export const ISSUE_COMMENT_LAWS = ["IC1", "IC2", "IC3", "IC4", "IC5", "IC6", "IC7"] as const;

const ask = <A>(read: Read.Read<A>) => CodeHost.CodeHost.use((host) => host.get(read));

const pageOf = (repository: RepositoryPath.RepositoryPath, filter: Comment.Filter) =>
  ask(Read.Read.issueComments(repository, filter));

/** What a whole read gave: its pages, the last of each id across them, and whether it reached the end. */
interface Whole {
  readonly pages: ReadonlyArray<Comment.Page>;
  readonly last: ReadonlyMap<number, Comment.Comment>;
  readonly ended: boolean;
}

/**
 * The caller's loop: from `from`, read a page with `updatedSince` set to where the last one said, until none, keeping the last of each
 * id. It stops past `bound` pages, so a host whose read never ends fails the bound and does not hang. `between` runs after each page,
 * as a person posting or editing while the read goes on.
 */
const whole = <R = never>(
  repository: RepositoryPath.RepositoryPath,
  issue: Issue.IssueNumber | undefined,
  from: Comment.Since,
  bound: number,
  between: (page: Comment.Page, count: number) => Effect.Effect<void, never, R> = () => Effect.void,
) =>
  Effect.gen(function* () {
    const pages: Array<Comment.Page> = [];
    const last = new Map<number, Comment.Comment>();
    let since = Option.some(from);

    while (Option.isSome(since) && pages.length <= bound) {
      const page = yield* pageOf(repository, filterOf(issue, since.value));
      pages.push(page);
      for (const each of page.comments) last.set(each.id, each);
      yield* between(page, pages.length);
      since = page.next;
    }

    return { pages, last, ended: Option.isNone(since) } satisfies Whole;
  });

/** The most reads a whole read of `count` comments takes, `most` at a time: one per page, and two to spare. */
const boundFor = (count: number, most: number): number => Math.ceil(count / most) + 2;

/** The held comments with these changes made: an edit replaces the comment of its id, a new one is added. */
const withChanges = (
  held: ReadonlyArray<Comment.Comment>,
  changes: ReadonlyArray<Comment.Comment>,
) => [
  ...held.map((each) => changes.find((one) => one.id === each.id) ?? each),
  ...changes.filter((one) => !held.some((each) => each.id === one.id)),
];

export const issueCommentSuite = <R>(
  name: string,
  subject: IssueCommentSubject<R>,
  options: SuiteOptions,
  done: (id: string) => Effect.Effect<void>,
): void => {
  const run = { arbitrary: { runs: options.runs, seed: SEED }, timeout: options.timeout };
  const draws = { world: issueCommentWorlds };
  const hostOf = (world: IssueCommentWorld, most = world.most) =>
    subject.host(world.held, withMost(most));

  describe(`${name}: issue comment read laws`, () => {
    // Plant: the memory read ignores the repository (b); the GitHub drop of `/pull/` rows removed (d); the core skips its `OnIssue`
    // check (d, drawn over a stand-in adapter in Read.test.ts).
    it.effect.prop(
      "IC1 each page: at most the limit, oldest update first, every comment on an issue of the asked repository and passing the filter; no comment on a change request ever comes back",
      draws,
      ({ world }) =>
        Effect.gen(function* () {
          expect(reachedIssueComments(world), "the generator reaches every class").toBe(
            ISSUE_COMMENT_REACHED,
          );

          for (const repository of [world.repository, world.other, world.empty]) {
            for (const [label, issue] of world.issues) {
              const read = yield* whole(
                repository,
                issue,
                before(world),
                world.held.comments.length + 2,
              );

              for (const page of read.pages) {
                expect(page.comments.length, `${label}: at most the limit`).toBeLessThanOrEqual(
                  world.most,
                );
                const times = page.comments.map((each) => secondsOf(each.updatedAt));
                expect(times, `${label}: oldest update first`).toEqual(
                  times.toSorted((a, b) => a - b),
                );

                for (const each of page.comments) {
                  expect(each.on._tag, `${label}: on an issue`).toBe("OnIssue");
                  expect(each.on.id.repository, `${label}: the asked repository`).toBe(repository);
                  expect(
                    world.held.issues.some(
                      (one) =>
                        one.id.repository === repository && one.id.number === each.on.id.number,
                    ),
                    `${label}: ${each.id} is on a number held as an issue, never a change request's`,
                  ).toBe(true);
                  expect(
                    passesComment(repository, filterOf(issue, before(world)), each),
                    `${label}: ${each.id} passes`,
                  ).toBe(true);
                }
              }
            }
          }
          yield* done("IC1");
        }).pipe(Effect.provide(hostOf(world))),
      run,
    );

    // Plant: `next` from the `most + 1`th (h: one missed); a ghost read as an account (a); the per-issue read sends no `since` and the
    // core's admit dropped (e).
    it.effect.prop(
      "IC2 the loop: from a start point, reading from where each page says until none gives exactly the held issue comments the filter passes, each field equal, within one read per page and two",
      draws,
      ({ world }) =>
        Effect.gen(function* () {
          const reads = [
            ...world.issues.map(([label, issue]) => [label, issue, before(world)] as const),
            ...startsOf(world).map(([label, since]) => [label, undefined, since] as const),
          ];

          for (const [label, issue, from] of reads) {
            const expected = modelComments(
              world.held.comments,
              world.repository,
              filterOf(issue, from),
            );
            const bound = boundFor(expected.length, world.most);
            const read = yield* whole(world.repository, issue, from, bound);

            expect(read.ended, `${label}: the read ends`).toBe(true);
            expect(read.pages.length, `${label}: within ${bound} reads`).toBeLessThanOrEqual(bound);
            expect(
              plainComments(read.last.values()),
              `${label}: every comment the filter passes`,
            ).toEqual(plainComments(expected));
            expect(
              read.pages.reduce((sum, page) => sum + page.comments.length, 0),
              `${label}: no comment twice`,
            ).toBe(expected.length);
          }
          yield* done("IC2");
        }).pipe(Effect.provide(hostOf(world))),
      run,
    );

    // Plant: the memory edit keeps the old update time (f); `admits` with `>` (g: a comment at exactly the start missed).
    it.effect.prop(
      "IC3 catch-up: after a whole read, edits and a new comment; a read from the earliest new time gives the changed ones as they are now, and every comment held at or after that time",
      draws,
      ({ world }) =>
        Effect.gen(function* () {
          yield* whole(world.repository, undefined, before(world), world.held.comments.length + 2);

          // The earliest new time is the latest held second, so a comment already there at that second ties with the changes.
          const at = latest(world.held.comments);
          const here = hereOf(world).toSorted(byUpdate);
          const changes = changesAt(
            world,
            [here[0], here[here.length - 2]].flatMap((each) => (each ? [each] : [])),
            at,
          );
          for (const each of changes) yield* subject.change(each);

          const now = withChanges(world.held.comments, changes);
          const from = Comment.Since.from(second(at));

          for (const [label, issue] of world.issues) {
            const read = yield* whole(
              world.repository,
              issue,
              from,
              world.held.comments.length + 4,
            );
            const expected = modelComments(now, world.repository, filterOf(issue, from));

            expect(read.ended, `${label}: the read ends`).toBe(true);
            expect(
              plainComments(read.last.values()),
              `${label}: the changed ones and those at or after the time`,
            ).toEqual(plainComments(expected));
            for (const each of changes.filter((one) =>
              passesComment(world.repository, filterOf(issue, from), one),
            )) {
              expect(read.last.has(each.id), `${label}: ${each.id} changed`).toBe(true);
            }
          }
          yield* done("IC3");
        }).pipe(Effect.provide(hostOf(world))),
      run,
    );

    // Plant: `next` taken as the newest time held rather than the page's last (f: an unread comment skipped).
    it.effect.prop(
      "IC4 changes between pages: a comment already given and one not yet given are edited, and one is posted, while the read goes on; it still ends with each comment once, in its newest form",
      draws,
      ({ world }) =>
        Effect.gen(function* () {
          const here = hereOf(world);
          const at = latest(world.held.comments) + 1;
          const changes: Array<Comment.Comment> = [];
          const changeOnce = (page: Comment.Page, count: number) =>
            Effect.gen(function* () {
              if (count !== 1 || Option.isNone(page.next)) return;
              const givenOne = page.comments[0];
              const notYet = here.find((each) => !page.comments.some((one) => one.id === each.id));
              const picks = [givenOne, notYet].flatMap((each) => (each ? [each] : []));
              for (const each of changesAt(world, picks, at)) {
                changes.push(each);
                yield* subject.change(each);
              }
            });

          const read = yield* whole(
            world.repository,
            undefined,
            before(world),
            world.held.comments.length + 6,
            changeOnce,
          );
          const now = modelComments(
            withChanges(world.held.comments, changes),
            world.repository,
            filterOf(undefined, before(world)),
          );

          expect(changes.length, "two edits and a new comment landed in one second").toBe(3);
          expect(read.ended, "the read ends").toBe(true);
          expect(plainComments(read.last.values()), "every comment, as it is now").toEqual(
            plainComments(now),
          );
          yield* done("IC4");
        }).pipe(Effect.provide(hostOf(world))),
      run,
    );

    // Plant: `Read.issueComments` reuses the list reads' `TooMany` check.
    it.effect.prop(
      "IC5 more held than the limit never fails TooMany: every page answers, the limit from 1 to 4",
      draws,
      ({ world }) =>
        Effect.gen(function* () {
          const count = hereOf(world).length;

          for (const most of [1, 2, 3, 4]) {
            expect(count, "more held than the limit").toBeGreaterThan(most);
            const read = yield* Effect.result(
              whole(world.repository, undefined, before(world), boundFor(count, most)).pipe(
                Effect.provide(hostOf(world, most)),
              ),
            );
            expect(
              read._tag === "Success" ? "answered" : failureWord(read.failure),
              `limit ${most}`,
            ).toBe("answered");
            if (read._tag === "Success") {
              for (const page of read.success.pages)
                expect(page.comments.length).toBeLessThanOrEqual(most);
              expect(read.success.last.size, `limit ${most}: every comment`).toBe(count);
            }
          }
          yield* done("IC5");
        }),
      run,
    );

    // Plant: the memory comment read ignores `failing`; GitHub's 503 on the per-issue route read as an empty page.
    it.effect.prop(
      "IC6 each failure set on the comment read fails it with that failure, the whole repository and one issue alike, never an empty page; after none, it answers",
      draws,
      ({ world }) =>
        Effect.gen(function* () {
          const word = <A, E extends { readonly _tag: string }>(
            effect: Effect.Effect<A, E, CodeHost.CodeHost>,
          ) => effect.pipe(Effect.match({ onFailure: failureWord, onSuccess: () => "answered" }));
          const reads = world.issues.map(
            ([label, issue]) =>
              [label, pageOf(world.repository, filterOf(issue, before(world)))] as const,
          );

          for (const error of hostErrors) {
            yield* subject.fail(Option.some(error));
            for (const [label, read] of reads)
              expect(yield* word(read), `${label}: ${error._tag}`).toBe(failureWord(error));
            yield* subject.fail(Option.none());
            for (const [label, read] of reads)
              expect(yield* word(read), `${label}: answers again`).toBe("answered");
          }
          expect(
            (yield* pageOf(world.repository, filterOf(undefined, before(world)))).comments.length,
          ).toBe(world.most);
          yield* done("IC6");
        }).pipe(Effect.provide(hostOf(world))),
      run,
    );

    // Plant: the core annotates the author's name or the link.
    it.effect.prop(
      "IC7 the span: each read ends one span codehost.get with its read, repository, the issue number only when named, count and more, and no span, attribute or event holds a text, an author's name or a link",
      draws,
      ({ world }) =>
        Effect.gen(function* () {
          const reads = [];
          for (const [label, issue] of world.issues) {
            const { answer, spans } = yield* traced(
              pageOf(world.repository, filterOf(issue, before(world))),
            );
            reads.push({ label, issue, answer, spans });
          }

          const attributesFrom = (spans: ReadonlyArray<Tracer.NativeSpan>) => {
            const named = spans.filter((span) => span.name === "codehost.get");
            expect(named.length, "one span codehost.get").toBe(1);
            expect(named[0]?.status._tag, "the span ended").toBe("Ended");
            return Object.fromEntries(
              [...(named[0]?.attributes ?? [])].map(([key, value]) => [key, String(value)]),
            );
          };

          for (const each of reads) {
            const attributes = attributesFrom(each.spans);
            expect(attributes["kalfa.codehost.read"], each.label).toBe("issueComments");
            expect(attributes["kalfa.codehost.repository"], each.label).toBe(world.repository);
            expect(attributes["kalfa.codehost.issue.id"], each.label).toBe(
              each.issue === undefined ? undefined : String(each.issue),
            );
            expect(attributes["kalfa.codehost.count"], each.label).toBe(
              String(each.answer.comments.length),
            );
            expect(attributes["kalfa.codehost.more"], each.label).toBe(
              String(Option.isSome(each.answer.next)),
            );
          }

          const needles = [
            world.marker,
            ...world.held.comments.flatMap((each) => [
              ...forms(each.text),
              ...accountTexts(each.author),
              each.link,
            ]),
          ];
          for (const span of reads.flatMap((each) => each.spans)) {
            for (const text of shown(span)) {
              expect(
                needles.filter((needle) => text.includes(needle)),
                `no text, author name or link in a span: ${span.name}`,
              ).toEqual([]);
            }
          }
          yield* done("IC7");
        }).pipe(Effect.provide(hostOf(world))),
      run,
    );
  });
};
