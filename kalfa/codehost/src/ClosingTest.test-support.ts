// The closing-issues laws every code host adapter passes, CI1 to CI6, run through `CodeHostTest.test-support.ts`'s `closingIssues`. A runner gives a
// `ClosingSubject`: how to make a host that holds change requests, issues and what each change request closes, how a person changes what one
// closes, and how the read is made to fail. Each law draws a world (`Closing.test-support.ts`), puts it in a new host and asks the service.
import { describe, expect, it } from "@effect/vitest";
import { Effect, type Layer, Option, Result } from "effect";

import * as ChangeRequest from "./ChangeRequest.ts";
import {
  closingScene,
  type ClosingWorld,
  closingWorld,
  edited,
  everything,
  expectedAnswer,
  issueText,
  limitScene,
  limitWorld,
} from "./Closing.test-support.ts";
import {
  accountTexts,
  failureWord,
  filtersFor,
  forms,
  hostErrors,
  SEED,
  shown,
  traced,
  withMost,
} from "./CodeHost.test-support.ts";
import * as CodeHost from "./CodeHost.ts";
import type * as Errors from "./Errors.ts";
import { recordLaw } from "./internal/lawTally.test-support.ts";
import type * as Issue from "./Issue.ts";
import * as Read from "./Read.ts";
import type { RepositoryPath } from "./RepositoryPath.ts";
import type * as Settings from "./Settings.ts";

/** What a closing host starts with. */
export interface ClosingSeed {
  /** The repository the laws ask about: a runner that needs a grant asks it for this one. */
  readonly repository: RepositoryPath;
  readonly changeRequests: ReadonlyArray<ChangeRequest.ChangeRequest>;
  /** Every issue the host holds, each once. */
  readonly issues: ReadonlyArray<Issue.IssueId>;
  /** What each change request closes, as the seed writes it: out of order, an issue named twice. One left out closes none. */
  readonly closes: ReadonlyArray<
    readonly [ChangeRequest.ChangeRequestId, ReadonlyArray<Issue.IssueId>]
  >;
}

/** A kind of code host adapter, as the closing laws reach it. */
export interface ClosingSubject<R> {
  /** A new host holding the seed, with these settings: one for each run of each law. */
  readonly host: (
    seed: ClosingSeed,
    settings: Settings.Values,
  ) => Layer.Layer<CodeHost.CodeHost | R>;
  /** A person edits a description or a link: the change request now closes exactly these held issues. */
  readonly close: (
    id: ChangeRequest.ChangeRequestId,
    issues: ReadonlyArray<Issue.IssueId>,
  ) => Effect.Effect<void, never, R>;
  /** The closing read fails from now on with this error, or answers again with none. */
  readonly fail: (
    name: "closingIssues",
    error: Option.Option<Errors.ReadError>,
  ) => Effect.Effect<void, never, R>;
}

/** The ids of the closing laws. */
export const CLOSING_LAWS = ["CI1", "CI2", "CI3", "CI4", "CI5", "CI6"] as const;

const ask = (repository: RepositoryPath, filter: ChangeRequest.Filter) =>
  CodeHost.CodeHost.use((host) => host.get(Read.Read.closingIssues(repository, filter)));

/** An answer as plain data a law compares: each change request's number and its issues as text, in the order given. */
const plainAnswer = (answer: ReadonlyArray<ChangeRequest.ClosingIssues>) =>
  answer.map((each) => [each.id.number, each.issues.map(issueText)] as const);

const seedOf = (world: ClosingWorld): ClosingSeed => ({
  repository: world.repository,
  changeRequests: world.world.held,
  issues: world.issues,
  closes: world.closes,
});

/** Runs CI1 to CI6 and adds their ids to the tally `lawsRun` reads. */
export const closingIssues = <R>(
  name: string,
  subject: ClosingSubject<R>,
  options: { readonly runs: number; readonly timeout: number },
): void => {
  const run = { arbitrary: { runs: options.runs, seed: SEED }, timeout: options.timeout };
  const done = recordLaw(name);
  const hostOf = (world: ClosingWorld) => subject.host(seedOf(world), withMost(1000));

  describe(`${name}: the closing-issues laws of a code host adapter`, () => {
    // Plant: memory `closingOf` ignores the repository (a); GitHub drops a change request with no references (f).
    it.effect.prop(
      "CI1 exactly the held change requests of the asked repository that the filter passes come back, each once, by number, each with exactly the issues it closes, sorted, and one that closes none with an empty list",
      { drawn: closingScene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = closingWorld(drawn);
          const filters = filtersFor(world.world);
          const answers = yield* Effect.forEach(filters, ([, filter]) =>
            ask(world.repository, filter),
          ).pipe(Effect.provide(hostOf(world)));

          filters.forEach(([label, filter], index) => {
            expect(plainAnswer(answers[index] ?? []), label).toEqual(
              expectedAnswer(world.world.held, world.closes, world.repository, filter),
            );
          });
          const whole = plainAnswer(answers[0] ?? []);
          expect(whole.length, "every held change request of the repository").toBe(
            world.world.held.filter((each) => each.id.repository === world.repository).length,
          );
          expect(
            whole.find(([number]) => number === world.roles.none.number)?.[1],
            "one that closes none",
          ).toEqual([]);
          yield* done("CI1");
        }),
      run,
    );

    // Plant: GitHub stamps the asked path on every reference (c).
    it.effect.prop(
      "CI2 an issue of another repository with the number of one of the asked repository comes back with its own id, and the two are never merged",
      { drawn: closingScene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = closingWorld(drawn);
          const answer = yield* ask(world.repository, everything).pipe(
            Effect.provide(hostOf(world)),
          );
          const several = answer.find((each) => each.id.number === world.roles.several.number);
          const { here, there } = world.named;

          expect(here.number, "(c) the same number").toBe(there.number);
          expect(several?.issues.map(issueText), "both, each with its own repository").toEqual(
            expect.arrayContaining([issueText(here), issueText(there)]),
          );
          expect(
            several?.issues.filter((each) => each.number === here.number).length,
            "never merged",
          ).toBe(2);
          yield* done("CI2");
        }),
      run,
    );

    // Plant: memory `link` appends instead of replacing (e).
    it.effect.prop(
      "CI3 after a person replaces, empties or grows what a change request closes, the next read gives the new lists",
      { drawn: closingScene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = closingWorld(drawn);
          const { before, after } = yield* Effect.gen(function* () {
            const first = yield* ask(world.repository, everything);
            yield* Effect.forEach(world.edits, ([id, issues]) => subject.close(id, issues));

            return { before: first, after: yield* ask(world.repository, everything) };
          }).pipe(Effect.provide(hostOf(world)));

          expect(plainAnswer(before), "before").toEqual(
            expectedAnswer(world.world.held, world.closes, world.repository, everything),
          );
          expect(plainAnswer(after), "after the edits").toEqual(
            expectedAnswer(
              world.world.held,
              edited(world.closes, world.edits),
              world.repository,
              everything,
            ),
          );
          yield* done("CI3");
        }),
      run,
    );

    // Plant: GitHub's step 1 takes `most` rows, not `most + 1`, so `most + 1` matched pass as a cut list.
    it.effect.prop(
      "CI4 the limit: most + 1 matched change requests, or one closing most + 1 issues, fails TooMany, and exactly most of each answers",
      { drawn: limitScene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const { world, most, changeRequests, issues } = limitWorld(drawn);
          const [first] = changeRequests;
          const outcome = (held: typeof changeRequests, closing: typeof issues) =>
            ask(world.repository, everything).pipe(
              Effect.result,
              Effect.map(
                Result.match({ onSuccess: (each) => `${each.length}`, onFailure: failureWord }),
              ),
              Effect.provide(
                subject.host(
                  {
                    repository: world.repository,
                    changeRequests: held,
                    issues,
                    closes: first === undefined ? [] : [[first.id, closing]],
                  },
                  withMost(most),
                ),
              ),
            );

          expect(
            yield* outcome(changeRequests.slice(0, most), issues.slice(0, most)),
            "most of each",
          ).toBe(`${most}`);
          expect(yield* outcome(changeRequests, []), "most + 1 change requests").toBe("TooMany");
          expect(
            yield* outcome(changeRequests.slice(0, 1), issues),
            "one closing most + 1 issues",
          ).toBe("TooMany");
          yield* done("CI4");
        }),
      run,
    );

    // Plant: memory `closingIssues` ignores `failing`; GitHub's 503 read as an empty list.
    it.effect.prop(
      "CI5 each host failure set on the closing read fails it with that failure, and after none it answers",
      { drawn: closingScene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = closingWorld(drawn);
          const read = Effect.result(ask(world.repository, everything));
          const seen = yield* Effect.gen(function* () {
            const failures = [];
            for (const error of hostErrors) {
              yield* subject.fail("closingIssues", Option.some(error));
              failures.push(yield* read);
            }
            yield* subject.fail("closingIssues", Option.none());

            return { failures, after: yield* read };
          }).pipe(Effect.provide(hostOf(world)));

          expect(
            seen.failures.map((each) =>
              Result.isFailure(each) ? failureWord(each.failure) : "answered",
            ),
          ).toEqual(hostErrors.map(failureWord));
          expect(Result.map(seen.after, plainAnswer), "answers again").toEqual(
            Result.succeed(
              expectedAnswer(world.world.held, world.closes, world.repository, everything),
            ),
          );
          yield* done("CI5");
        }),
      run,
    );

    // Plant: the core annotates the issue numbers.
    it.effect.prop(
      "CI6 the span: one codehost.get with the read, the repository, the change request count and the issue count, and no title, account name or issue number on any span",
      { drawn: closingScene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = closingWorld(drawn);
          const { answer, spans } = yield* traced(ask(world.repository, everything)).pipe(
            Effect.provide(hostOf(world)),
          );
          const named = spans.filter((span) => span.name === "codehost.get");
          expect(named.length, "one span codehost.get").toBe(1);
          const attributes = Object.fromEntries(
            [...(named[0]?.attributes ?? [])].map(([key, value]) => [key, String(value)]),
          );
          expect(attributes).toMatchObject({
            "kalfa.codehost.read": "closingIssues",
            "kalfa.codehost.repository": world.repository,
            "kalfa.codehost.count": String(answer.length),
            "kalfa.codehost.issue.count": String(
              answer.reduce((sum, each) => sum + each.issues.length, 0),
            ),
          });
          const needles = [
            ...world.world.held.flatMap((each) => [
              ...forms(each.title),
              ...forms(each.description),
              ...accountTexts(each.author),
            ]),
            world.world.marker,
            ...world.issues.map((each) => String(each.number)),
          ];
          for (const span of spans) {
            for (const text of shown(span)) {
              expect(
                needles.filter((needle) => text.includes(needle)),
                `no title, account or issue number: ${span.name}`,
              ).toEqual([]);
            }
          }
          yield* done("CI6");
        }),
      run,
    );
  });
};
