// The issue read laws every code host adapter passes, I1 to I8, run through `issueReads` of `CodeHostTest.test-support.ts`. A runner gives an
// `IssueSubject`: how to make a host that holds some issues, how a person edits one, and how one of the two issue reads is made to
// fail. Each law draws a world (`Issue.test-support.ts`), puts it in a new host for each run and asks the service, so a host that
// passes reads issues as every other one does.
import { describe, expect, it } from "@effect/vitest";
import { Effect, type Layer, Option, type Tracer } from "effect";

import {
  failureWord,
  forms,
  hostErrors,
  SEED,
  shown,
  traced,
  withMost,
} from "./CodeHost.test-support.ts";
import type { SuiteOptions } from "./CodeHostTest.test-support.ts";
import { CodeHost, type Errors, Issue, Read, type RepositoryPath, type Settings } from "./index.ts";
import {
  admitted,
  edited,
  fromSince,
  hereOf,
  ISSUE_REACHED,
  issueIdOf,
  issueWorlds,
  type IssueWorld,
  latest,
  modelIssues,
  passes,
  plainIssue,
  plainSet,
  reachedIssues,
  second,
  secondsOf,
  startsOf,
} from "./Issue.test-support.ts";

/** A kind of code host adapter, as the issue laws reach it. */
export interface IssueSubject<R> {
  /** A new host holding these issues, with these settings: one for each run of each law. */
  readonly host: (
    held: ReadonlyArray<Issue.Issue>,
    settings: Settings.Values,
  ) => Layer.Layer<CodeHost.CodeHost | R>;
  /** A person edits a held issue: the new one, with a later update time, replaces it. */
  readonly change: (issue: Issue.Issue) => Effect.Effect<void, never, R>;
  /** One of the two issue reads fails from now on with this error, or answers again with none. */
  readonly fail: (
    name: "issue" | "issues",
    error: Option.Option<Errors.ReadError>,
  ) => Effect.Effect<void, never, R>;
}

export const ISSUE_LAWS = ["I1", "I2", "I3", "I4", "I5", "I6", "I7", "I8"] as const;

const ask = <A>(read: Read.Read<A>) => CodeHost.CodeHost.use((host) => host.get(read));

const readOne = (repository: RepositoryPath.RepositoryPath, number: number) =>
  ask(Read.Read.issue(issueIdOf(repository, number)));

/** What a whole read gave: its pages, the last of each number across them, and whether it reached the end. */
interface Whole {
  readonly pages: ReadonlyArray<Issue.Page>;
  readonly last: ReadonlyMap<number, Issue.Issue>;
  readonly ended: boolean;
}

/**
 * The caller's loop: from `from`, read a page with `updatedSince` set to where the last one said, until none, keeping the last of
 * each number. It stops past `bound` pages, so a host whose read never ends fails the bound and does not hang. `between` runs after
 * each page, as a person editing while the read goes on.
 */
const whole = <R = never>(
  repository: RepositoryPath.RepositoryPath,
  filter: Issue.Filter,
  from: Issue.Since,
  bound: number,
  between: (page: Issue.Page, count: number) => Effect.Effect<void, never, R> = () => Effect.void,
) =>
  Effect.gen(function* () {
    const pages: Array<Issue.Page> = [];
    const last = new Map<number, Issue.Issue>();
    let since = Option.some(from);

    while (Option.isSome(since) && pages.length <= bound) {
      const page = yield* ask(Read.Read.issues(repository, fromSince(filter, since.value)));
      pages.push(page);
      for (const each of page.issues) last.set(each.id.number, each);
      yield* between(page, pages.length);
      since = page.next;
    }

    return { pages, last, ended: Option.isNone(since) } satisfies Whole;
  });

/** The most reads a whole read of `count` issues takes, `most` at a time: one per page, and two to spare. */
const boundFor = (count: number, most: number): number => Math.ceil(count / most) + 2;

const before = (world: IssueWorld): Issue.Since => Issue.Since.from(second(world.start - 1));

export const issueSuite = <R>(
  name: string,
  subject: IssueSubject<R>,
  options: SuiteOptions,
  done: (id: string) => Effect.Effect<void>,
): void => {
  const run = { arbitrary: { runs: options.runs, seed: SEED }, timeout: options.timeout };
  const draws = { world: issueWorlds };
  const hostOf = (world: IssueWorld, most = world.most) => subject.host(world.held, withMost(most));

  describe(`${name}: issue read laws`, () => {
    // Plant: the memory read ignores the repository (b); the same with the core's id check dropped (b).
    it.effect.prop(
      "I1 one issue: each held issue of each class reads back whole; a number not held, and a held number in another repository, give none; after an edit, the new one",
      draws,
      ({ world }) =>
        Effect.gen(function* () {
          expect(reachedIssues(world), "the generator reaches every class").toBe(ISSUE_REACHED);

          for (const each of world.held) {
            const found = yield* readOne(each.id.repository, each.id.number);
            expect(
              Option.map(found, plainIssue),
              `${each.id.repository}#${each.id.number}`,
            ).toEqual(Option.some(plainIssue(each)));
          }

          for (const [repository, number] of [
            [world.repository, world.unheld],
            [world.other, world.onlyHere],
            [world.empty, world.onlyHere],
          ] as const) {
            expect(
              Option.isNone(yield* readOne(repository, number)),
              `${repository}#${number}: none`,
            ).toBe(true);
          }

          const [first] = hereOf(world);
          if (first === undefined) return yield* Effect.die("the world holds issues");
          const after = edited(first, latest(world.held) + 1);
          yield* subject.change(after);
          expect(
            Option.map(yield* readOne(first.id.repository, first.id.number), plainIssue),
          ).toEqual(Option.some(plainIssue(after)));
          yield* done("I1");
        }).pipe(Effect.provide(hostOf(world))),
      run,
    );

    // Plant: the core skips its sort and the memory read answers newest first; the core skips its `matches` check and the memory read
    // ignores the repository. The core's part alone is drawn in Read.test.ts, over a stand-in adapter.
    it.effect.prop(
      "I2 each page: at most the limit, oldest update first, every issue of the asked repository and passing the filter",
      draws,
      ({ world }) =>
        Effect.gen(function* () {
          for (const repository of [world.repository, world.other, world.empty]) {
            for (const [label, filter] of world.filters) {
              const read = yield* whole(repository, filter, before(world), world.held.length + 2);

              for (const page of read.pages) {
                expect(page.issues.length, `${label}: at most the limit`).toBeLessThanOrEqual(
                  world.most,
                );
                const times = page.issues.map((each) => secondsOf(each.updatedAt));
                expect(times, `${label}: oldest update first`).toEqual(
                  times.toSorted((a, b) => a - b),
                );

                for (const each of page.issues) {
                  expect(each.id.repository, `${label}: the asked repository`).toBe(repository);
                  expect(passes(filter, each), `${label}: #${each.id.number} passes`).toBe(true);
                }
              }
            }
          }
          yield* done("I2");
        }).pipe(Effect.provide(hostOf(world))),
      run,
    );

    // Plant: `given` not joined when the time did not move (c: the loop never ends); `given` leaves out the page's own issues (c: the
    // loop never ends); on GitHub, `since` sent as the point's own second (with strict "after", issues missed).
    it.effect.prop(
      "I3 the loop: from a start point, reading from where each page says until none gives exactly the held issues the filter passes, within one read per page and two",
      draws,
      ({ world }) =>
        Effect.gen(function* () {
          const reads = [
            ...world.filters.map(([label, filter]) => [label, filter, before(world)] as const),
            ...startsOf(world).map(
              ([label, since]) => [label, new Issue.Filter({}), since] as const,
            ),
          ];

          for (const [label, filter, from] of reads) {
            const expected = modelIssues(world.held, world.repository, fromSince(filter, from));
            const bound = boundFor(expected.length, world.most);
            const read = yield* whole(world.repository, filter, from, bound);

            expect(read.ended, `${label}: the read ends`).toBe(true);
            expect(read.pages.length, `${label}: within ${bound} reads`).toBeLessThanOrEqual(bound);
            expect(plainSet(read.last.values()), `${label}: every issue the filter passes`).toEqual(
              plainSet(expected),
            );
            expect(
              read.pages.reduce((sum, page) => sum + page.issues.length, 0),
              `${label}: no issue twice`,
            ).toBe(expected.length);
          }
          yield* done("I3");
        }).pipe(Effect.provide(hostOf(world))),
      run,
    );

    // Plant: the memory edit keeps the old update time (g); `admits` with `>` (h: an issue at exactly the start missed).
    it.effect.prop(
      "I4 catch-up: after a whole read and some edits, a read from the earliest new time gives the edited issues as they are now, and every issue held at or after that time",
      draws,
      ({ world }) =>
        Effect.gen(function* () {
          const everything = new Issue.Filter({});
          yield* whole(world.repository, everything, before(world), world.held.length + 2);

          const at = latest(world.held);
          const here = hereOf(world);
          const changed = [here[0], here[here.length - 2]].flatMap((each, index) =>
            each === undefined ? [] : [edited(each, at + index)],
          );
          for (const each of changed) yield* subject.change(each);

          const now = world.held.map(
            (each) =>
              changed.find(
                (one) =>
                  one.id.number === each.id.number && one.id.repository === each.id.repository,
              ) ?? each,
          );
          const from = Issue.Since.from(second(at));
          const read = yield* whole(world.repository, everything, from, world.held.length + 2);
          const expected = now.filter(
            (each) => each.id.repository === world.repository && admitted(from, each),
          );

          expect(read.ended, "the read ends").toBe(true);
          expect(
            plainSet(read.last.values()),
            "the edited ones and those held at or after the time",
          ).toEqual(plainSet(expected));
          for (const each of changed)
            expect(read.last.has(each.id.number), `#${each.id.number} edited`).toBe(true);
          yield* done("I4");
        }).pipe(Effect.provide(hostOf(world))),
      run,
    );

    // Plant: the memory edit keeps the old update time (an issue already given is never read again as it is now).
    it.effect.prop(
      "I5 edits between pages: an issue already given and one not yet given are edited to a later second while the read goes on, and it still ends with every issue once, each as it is now",
      draws,
      ({ world }) =>
        Effect.gen(function* () {
          const everything = new Issue.Filter({});
          const here = hereOf(world);
          const at = latest(world.held) + 1;
          const edits: Array<Issue.Issue> = [];
          const editOnce = (page: Issue.Page, count: number) =>
            Effect.gen(function* () {
              if (count !== 1 || Option.isNone(page.next)) return;
              const givenOne = page.issues[0];
              const notYet = here.find(
                (each) => !page.issues.some((one) => one.id.number === each.id.number),
              );
              for (const each of [givenOne, notYet]) {
                if (each === undefined) continue;
                const after = edited(each, at);
                edits.push(after);
                yield* subject.change(after);
              }
            });

          const read = yield* whole(
            world.repository,
            everything,
            before(world),
            world.held.length + 4,
            editOnce,
          );
          const now = here.map(
            (each) => edits.find((one) => one.id.number === each.id.number) ?? each,
          );

          expect(edits.length, "two edits landed in one second").toBe(2);
          expect(read.ended, "the read ends").toBe(true);
          expect(plainSet(read.last.values()), "every issue, as it is now").toEqual(plainSet(now));
          yield* done("I5");
        }).pipe(Effect.provide(hostOf(world))),
      run,
    );

    // Plant: `Read.issues` reuses the list reads' `TooMany` check.
    it.effect.prop(
      "I6 more held than the limit never fails TooMany: every page answers, the limit from 1 to 4",
      draws,
      ({ world }) =>
        Effect.gen(function* () {
          const everything = new Issue.Filter({});
          const count = hereOf(world).length;

          for (const most of [1, 2, 3, 4]) {
            expect(count, "more held than the limit").toBeGreaterThan(most);
            const read = yield* Effect.result(
              whole(world.repository, everything, before(world), boundFor(count, most)).pipe(
                Effect.provide(hostOf(world, most)),
              ),
            );
            expect(
              read._tag === "Success" ? "answered" : failureWord(read.failure),
              `limit ${most}`,
            ).toBe("answered");
            if (read._tag === "Success") {
              for (const page of read.success.pages)
                expect(page.issues.length).toBeLessThanOrEqual(most);
              expect(read.success.last.size, `limit ${most}: every issue`).toBe(count);
            }
          }
          yield* done("I6");
        }),
      run,
    );

    // Plant: the memory issue read ignores `failing`; GitHub's 503 read as an empty page.
    it.effect.prop(
      "I7 a failure set on one issue read fails that read with it, never an empty page; the other answers; after none, both answer",
      draws,
      ({ world }) =>
        Effect.gen(function* () {
          const [first] = hereOf(world);
          if (first === undefined) return yield* Effect.die("the world holds issues");
          const one = readOne(world.repository, first.id.number);
          const page = ask(
            Read.Read.issues(world.repository, new Issue.Filter({ updatedSince: before(world) })),
          );
          const word = <A, E extends { readonly _tag: string }>(
            effect: Effect.Effect<A, E, CodeHost.CodeHost>,
          ) => effect.pipe(Effect.match({ onFailure: failureWord, onSuccess: () => "answered" }));

          for (const error of hostErrors) {
            yield* subject.fail("issue", Option.some(error));
            expect(yield* word(one), `issue: ${error._tag}`).toBe(failureWord(error));
            expect(yield* word(page), `issues answers while issue fails`).toBe("answered");
            yield* subject.fail("issue", Option.none());
            yield* subject.fail("issues", Option.some(error));
            expect(yield* word(page), `issues: ${error._tag}`).toBe(failureWord(error));
            expect(yield* word(one), `issue answers while issues fails`).toBe("answered");
            yield* subject.fail("issues", Option.none());
            expect(yield* word(one)).toBe("answered");
            expect((yield* page).issues.length).toBe(world.most);
          }
          yield* done("I7");
        }).pipe(Effect.provide(hostOf(world))),
      run,
    );

    // Plant: the core annotates the title, or a label.
    it.effect.prop(
      "I8 the span: each read ends one span codehost.get with its read, repository, issue number or count and more, found and state, and no span, attribute or event holds a title, label, milestone title or account name",
      draws,
      ({ world }) =>
        Effect.gen(function* () {
          const [first] = hereOf(world);
          if (first === undefined) return yield* Effect.die("the world holds issues");
          const ones = [
            {
              number: first.id.number,
              issue: Option.some(first),
              ...(yield* traced(readOne(world.repository, first.id.number))),
            },
            {
              number: world.unheld,
              issue: Option.none(),
              ...(yield* traced(readOne(world.repository, world.unheld))),
            },
          ];
          const pages = [];
          for (const [label, filter] of world.filters) {
            const { answer, spans } = yield* traced(
              ask(Read.Read.issues(world.repository, fromSince(filter, before(world)))),
            );
            pages.push({ label, answer, spans });
          }

          const attributesFrom = (spans: ReadonlyArray<Tracer.NativeSpan>) => {
            const named = spans.filter((span) => span.name === "codehost.get");
            expect(named.length, "one span codehost.get").toBe(1);
            expect(named[0]?.status._tag, "the span ended").toBe("Ended");
            return Object.fromEntries(
              [...(named[0]?.attributes ?? [])].map(([key, value]) => [key, String(value)]),
            );
          };

          for (const each of ones) {
            const attributes = attributesFrom(each.spans);
            expect(attributes["kalfa.codehost.read"]).toBe("issue");
            expect(attributes["kalfa.codehost.repository"]).toBe(world.repository);
            expect(attributes["kalfa.codehost.issue.id"]).toBe(String(each.number));
            expect(attributes["kalfa.codehost.found"]).toBe(String(Option.isSome(each.answer)));
            expect(attributes["kalfa.codehost.issue.state"]).toBe(
              Option.match(each.issue, {
                onNone: () => undefined,
                onSome: (issue) => issue._tag.toLowerCase(),
              }),
            );
          }

          for (const each of pages) {
            const attributes = attributesFrom(each.spans);
            expect(attributes["kalfa.codehost.read"], each.label).toBe("issues");
            expect(attributes["kalfa.codehost.repository"], each.label).toBe(world.repository);
            expect(attributes["kalfa.codehost.count"], each.label).toBe(
              String(each.answer.issues.length),
            );
            expect(attributes["kalfa.codehost.more"], each.label).toBe(
              String(Option.isSome(each.answer.next)),
            );
          }

          const needles = [
            world.marker,
            ...world.held.flatMap((each) => [
              ...forms(each.title),
              ...each.labels.flatMap(forms),
              ...Option.match(each.milestone, {
                onNone: () => [],
                onSome: (one) => forms(one.title),
              }),
              ...each.assignees.flatMap((one) => forms(one.name)),
            ]),
          ];
          for (const span of [...ones, ...pages].flatMap((each) => each.spans)) {
            for (const text of shown(span)) {
              expect(
                needles.filter((needle) => text.includes(needle)),
                `no title, label, milestone title or account name in a span: ${span.name}`,
              ).toEqual([]);
            }
          }
          yield* done("I8");
        }).pipe(Effect.provide(hostOf(world))),
      run,
    );
  });
};
