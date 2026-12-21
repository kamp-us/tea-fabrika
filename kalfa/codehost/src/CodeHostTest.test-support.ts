// The laws every code host adapter passes, the package's shared laws: C1 to C7 for reads, H1 to H11 for host commits, W1 to W7 for comments (`CommentTest.test-support.ts`). For reads a runner gives a `Subject`:
// how to make a host that holds some change requests, how the host changes one as a person would, and how one kind of read is made to fail. For host
// commits it gives a `CommitSubject`: how to make a host that holds some commits and branches, how to read a branch and a commit back, how a person moves
// a branch, and how the next commit writes fail. For comments it gives a `CommentSubject`: how to make a host that holds some change requests and
// issues, how to read its comments back, and how the next comment writes fail. Each suite draws a scene, makes the world it describes (every class of the plan's Generators section),
// puts it in a new host for each run and asks the service. A host that passes these answers as every other one does.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Equal, type Layer, Option, Predicate, Result, type Tracer } from "effect";

import {
  type GrantSubject,
  type GrantSuiteOptions,
  grantSuite,
} from "./AccessGrantTest.test-support.ts";
import * as Author from "./Author.ts";
import * as ChangeRequest from "./ChangeRequest.ts";
import { changeRequestSuite, type ChangeRequestSubject } from "./ChangeRequestTest.test-support.ts";
import {
  accountTexts,
  byNumber,
  hostErrors,
  modelList,
  plain,
  REACHED,
  reached,
  revised,
  scene,
  SEED,
  withMost,
  shown,
  stateWord,
  traced,
  forms,
  listing,
  filtersFor,
  type World,
  worldFrom,
} from "./CodeHost.test-support.ts";
import * as CodeHost from "./CodeHost.ts";
import { commentSuite, type CommentSubject } from "./CommentTest.test-support.ts";
import type * as Errors from "./Errors.ts";
import {
  type CommitSubject,
  type CommitSuiteOptions,
  hostCommitSuite,
} from "./HostCommitTest.test-support.ts";
import { hostSettingsSuite, type HostSettingsSubject } from "./HostSettingsTest.test-support.ts";
import { recordLaw } from "./internal/lawTally.test-support.ts";
import { issueCommentSuite, type IssueCommentSubject } from "./IssueCommentTest.test-support.ts";
import { issueSuite, type IssueSubject } from "./IssueTest.test-support.ts";
import {
  postCheckSuite,
  type PostCheckSubject,
  type PostCheckSuiteOptions,
} from "./PostCheckTest.test-support.ts";
import * as Read from "./Read.ts";
import { reviewCheckSuite, type ReviewCheckSubject } from "./ReviewCheckTest.test-support.ts";
import type * as Settings from "./Settings.ts";
import { watchSuite, type WatchSubject } from "./WatchTest.test-support.ts";

export type { CommentSeed, HeldComment } from "./Comment.test-support.ts";
export type {
  File,
  Held,
  Seed,
  SeedCommit,
  SeedRepository,
  Trouble,
} from "./HostCommit.test-support.ts";

/** A kind of code host adapter, as the laws reach it: how to make a host that holds change requests, and how a person or the host changes one. */
export interface Subject<R> {
  /** A new host holding these change requests, with these settings: one for each run of each law. */
  readonly host: (
    held: ReadonlyArray<ChangeRequest.ChangeRequest>,
    settings: Settings.Values,
  ) => Layer.Layer<CodeHost.CodeHost | R>;
  /** The host changes a change request it holds, as a person or the host itself would. */
  readonly change: (changeRequest: ChangeRequest.ChangeRequest) => Effect.Effect<void, never, R>;
  /** One kind of read fails from now on with this error, or answers again with none. */
  readonly fail: (
    name: Read.Name,
    error: Option.Option<Errors.ReadError>,
  ) => Effect.Effect<void, never, R>;
}

export interface SuiteOptions {
  /** How many drawn scenes each law checks. */
  readonly runs: number;
  /** The most one law may take, in milliseconds. */
  readonly timeout: number;
}

export { lawsRun } from "./internal/lawTally.test-support.ts";

/** The ids of the laws every suite holds. */
export const LAWS: ReadonlyArray<string> = ["C1", "C2", "C3", "C4", "C5", "C6", "C7"];

export {
  GRANT_LAWS,
  type GrantSeed,
  type GrantSubject,
  type GrantTrouble,
} from "./AccessGrantTest.test-support.ts";
export { COMMIT_LAWS, type CommitSubject } from "./HostCommitTest.test-support.ts";

/** Runs the host commit laws, H1 to H11, on a subject: they write to the same tally `lawsRun` reads, under the suite's name. */
export const hostCommits = <R>(
  name: string,
  subject: CommitSubject<R>,
  options: CommitSuiteOptions,
): void => hostCommitSuite(name, subject, options, recordLaw(name));

/** Runs the access grant laws, N0 to N7 and N9, on a subject: they write to the same tally `lawsRun` reads, under the suite's name. */
export const accessGrants = <R>(
  name: string,
  subject: GrantSubject<R>,
  options: GrantSuiteOptions,
): void => grantSuite(name, subject, options, recordLaw(name));

export {
  CHANGE_REQUEST_LAWS,
  type ChangeRequestSeed,
  type ChangeRequestSubject,
} from "./ChangeRequestTest.test-support.ts";
export {
  CLOSING_LAWS,
  type ClosingSeed,
  type ClosingSubject,
  closingIssues,
} from "./ClosingTest.test-support.ts";

/** Runs the change request write laws and adds their IDs to the tally for this suite. */
export const changeRequests = <R>(
  name: string,
  subject: ChangeRequestSubject<R>,
  options: SuiteOptions,
): void => changeRequestSuite(name, subject, options, recordLaw(name));

export {
  REVIEW_CHECK_LAWS,
  type ReviewCheckSeed,
  type ReviewCheckSubject,
} from "./ReviewCheckTest.test-support.ts";

/** Runs the review and check laws and adds their IDs to the tally for this suite. */
export const reviewChecks = <R>(
  name: string,
  subject: ReviewCheckSubject<R>,
  options: SuiteOptions,
): void => reviewCheckSuite(name, subject, options, recordLaw(name));

export { COMMENT_LAWS, type CommentSubject } from "./CommentTest.test-support.ts";

/** Runs the comment write laws, W1 to W7, and adds their IDs to the tally for this suite. */
export const comments = <R>(
  name: string,
  subject: CommentSubject<R>,
  options: SuiteOptions,
): void => commentSuite(name, subject, options, recordLaw(name));

export { ISSUE_LAWS, type IssueSubject } from "./IssueTest.test-support.ts";

/** Runs the issue read laws, I1 to I8, and adds their IDs to the tally for this suite. */
export const issueReads = <R>(
  name: string,
  subject: IssueSubject<R>,
  options: SuiteOptions,
): void => issueSuite(name, subject, options, recordLaw(name));

export {
  ISSUE_COMMENT_LAWS,
  type IssueCommentHeld,
  type IssueCommentSubject,
} from "./IssueCommentTest.test-support.ts";

/** Runs the issue comment read laws, IC1 to IC7, and adds their IDs to the tally for this suite. */
export const issueComments = <R>(
  name: string,
  subject: IssueCommentSubject<R>,
  options: SuiteOptions,
): void => issueCommentSuite(name, subject, options, recordLaw(name));

export { WATCH_LAWS, type WatchSubject } from "./WatchTest.test-support.ts";

/** Runs the watch laws and adds their IDs to the tally for this suite. */
export const watches = <R>(name: string, subject: WatchSubject<R>, options: SuiteOptions): void =>
  watchSuite(name, subject, options, recordLaw(name));

export { POST_CHECK_LAWS, type PostCheckSubject } from "./PostCheckTest.test-support.ts";

/** Runs the post check laws and adds their IDs to the tally for this suite. */
export const postChecks = <R>(
  name: string,
  subject: PostCheckSubject<R>,
  options: PostCheckSuiteOptions,
): void => postCheckSuite(name, subject, options, recordLaw(name));

export { HOST_SETTINGS_LAWS, type HostSettingsSubject } from "./HostSettingsTest.test-support.ts";

/** Runs the host settings laws and adds their IDs to the tally for this suite. */
export const hostSettings = <R>(
  name: string,
  subject: HostSettingsSubject<R>,
  options: SuiteOptions,
): void => hostSettingsSuite(name, subject, options, recordLaw(name));

const ask = <A>(read: Read.Read<A>) => CodeHost.CodeHost.use((host) => host.get(read));

const everything = new ChangeRequest.Filter({});

/** A list read of a repository with a filter, as a result: a failure is the law's to read, not a defect. */
const list = (repository: World["repository"], filter: ChangeRequest.Filter) =>
  Effect.result(ask(Read.Read.changeRequests(repository, filter)));

const sameList = (
  found: ReadonlyArray<ChangeRequest.ChangeRequest>,
  expected: ReadonlyArray<ChangeRequest.ChangeRequest>,
  place: string,
): void => {
  expect(found.map(plain), `${place}: the change requests, whole, in order of number`).toEqual(
    expected.map(plain),
  );
  expect(
    found.every((each, index) => {
      const that = expected[index];

      return that !== undefined && Equal.equals(each, that);
    }),
    `${place}: each is equal to what was held`,
  ).toBe(true);
};

export const suite = <R>(name: string, subject: Subject<R>, options: SuiteOptions): void => {
  const run = { arbitrary: { runs: options.runs, seed: SEED }, timeout: options.timeout };

  const done = recordLaw(name);

  const hostWith = (world: World) => subject.host(world.held, world.settings);

  describe(`${name}: the shared laws of a code host adapter`, () => {
    // Plant: answer by number alone (f); answer by repository alone (g); lose `mergedAs` in the held value (c); give a fork's source the target's
    // repository (e); read a `Draft` as `Open` (a); read an `Open` as `Draft` (b); `/github` fails a gone fork or a `user: null` (e2, l2), or reads a
    // gone fork as the asked repository (e2); `/github` writes the ghost as an account of the `ghost` login's shape, which `AccountId` refuses (l2).
    it.effect.prop(
      "C1 one read: each held change request of every class is read back equal to what was held, and an id not held gives none, never an error",
      { drawn: scene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = worldFrom(drawn);
          expect(reached(world), "the generator reaches every class").toBe(REACHED);

          const answers = yield* Effect.gen(function* () {
            const read = [];

            for (const held of world.held) {
              read.push([held, yield* ask(Read.Read.changeRequest(held.id))] as const);
            }

            return {
              read,
              none: [
                yield* ask(Read.Read.changeRequest(world.unheld.f)),
                yield* ask(Read.Read.changeRequest(world.unheld.g)),
              ],
            };
          }).pipe(Effect.provide(hostWith(world)));

          for (const [held, answer] of answers.read) {
            const found = Option.getOrUndefined(answer);

            expect(found, `${held.id.repository}#${held.id.number} is found`).toBeDefined();

            if (found !== undefined) {
              expect(found._tag, "its class is kept").toBe(held._tag);
              expect(plain(found), "its fields are kept, whole").toEqual(plain(held));
              expect(Equal.equals(found, held), "and it is equal to what was held").toBe(true);
            }
          }

          expect(
            answers.none.map(Option.isNone),
            "a held number in a repository that has none, and a number the repository does not hold, give none",
          ).toEqual([true, true]);

          yield* done("C1");
        }),
      run,
    );

    // Plant: give other repositories' change requests too (f); fail `HostUnavailable` on an empty repository (k); drop the sort in `Read.changeRequests`.
    it.effect.prop(
      "C2 a list: the held change requests of the repository asked and no other, ordered by number, and a repository with none gives an empty list",
      { drawn: scene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = worldFrom(drawn);
          expect(reached(world), "the generator reaches every class").toBe(REACHED);

          const answers = yield* Effect.gen(function* () {
            return {
              here: yield* list(world.repository, everything),
              there: yield* list(world.other, everything),
              empty: yield* list(world.empty, everything),
            };
          }).pipe(Effect.provide(hostWith(world)));

          for (const [place, repository, answer] of [
            ["the repository", world.repository, answers.here],
            ["the other repository", world.other, answers.there],
            ["a repository with none held", world.empty, answers.empty],
          ] as const) {
            expect(Result.isSuccess(answer), `${place}: a list, never an error`).toBe(true);

            if (Result.isSuccess(answer)) {
              sameList(answer.success, modelList(world.held, repository, everything), place);
            }
          }

          expect(
            answers.here.pipe(Result.getOrElse(() => [])).length,
            "the repository holds several",
          ).toBeGreaterThan(2);
          expect(
            answers.empty.pipe(Result.getOrElse(() => [{}])),
            "and the empty one is empty",
          ).toEqual([]);

          yield* done("C2");
        }),
      run,
    );

    // Plant: cut the list to `most` (i); check `>=` in place of `>` (h); give `most` from the default and not the settings (j).
    it.effect.prop(
      "C3 the limit: a list of exactly most is given whole, one longer fails with TooMany holding most, and a list is never cut",
      { drawn: scene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = worldFrom(drawn);
          const { most } = world.scene;
          const settings = withMost(most);

          const lists = [
            { place: "exactly most", count: most },
            { place: "most and one", count: most + 1 },
            { place: "three times most", count: 3 * most },
          ] as const;

          const answers = [];

          for (const each of lists) {
            const held = listing(world, world.repository, each.count, world.scene.number);

            const answer = yield* list(world.repository, everything).pipe(
              Effect.provide(subject.host(held, settings)),
            );

            answers.push({ ...each, held, answer });
          }

          for (const { place, count, held, answer } of answers) {
            if (count <= most) {
              expect(Result.isSuccess(answer), `${place}: given whole`).toBe(true);

              if (Result.isSuccess(answer)) {
                sameList(answer.success, held.toSorted(byNumber), place);
              }

              continue;
            }

            expect(Result.isFailure(answer), `${place}: never cut and never given`).toBe(true);

            if (Result.isFailure(answer)) {
              expect(answer.failure._tag, `${place}: too many`).toBe("TooMany");
              expect(
                Predicate.isTagged(answer.failure, "TooMany") ? answer.failure.most : undefined,
                `${place}: it holds most`,
              ).toBe(most);
            }
          }

          yield* done("C3");
        }),
      run,
    );

    // Plant: `/memory` ignores `states` (p); it compares the source's name only (q); `matches` takes a gone repository as any (q2); `matches` ignores
    // `author` (u2, u3), compares accounts by name (u) or takes the ghost as any author (u2); `/github` drops the author key before `matches` (u2).
    it.effect.prop(
      "C4 filters: a list read gives exactly the held change requests the filter passes, ordered by number",
      { drawn: scene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = worldFrom(drawn);
          expect(reached(world), "the generator reaches every class").toBe(REACHED);

          const filters = filtersFor(world);

          const answers = yield* Effect.gen(function* () {
            const read = [];

            for (const [label, filter] of filters) {
              read.push({ label, filter, answer: yield* list(world.repository, filter) });
            }

            return read;
          }).pipe(Effect.provide(hostWith(world)));

          const sizes = new Map<string, number>();

          for (const { label, filter, answer } of answers) {
            expect(Result.isSuccess(answer), `${label}: a list`).toBe(true);

            if (Result.isSuccess(answer)) {
              sizes.set(label, answer.success.length);
              sameList(answer.success, modelList(world.held, world.repository, filter), label);
            }
          }

          // The filters cut: a state filter leaves some out, and the same branch name in two repositories is two sources.
          expect(sizes.get("draft and open"), "a state filter leaves some out").toBeLessThan(
            sizes.get("no key") ?? 0,
          );
          expect(sizes.get("the source here"), "the source here is one change request").toBe(1);
          expect(
            sizes.get("the fork's source with the same name"),
            "and the fork's is another",
          ).toBe(1);
          expect(sizes.get("a source no one has"), "a source no one has gives none").toBe(0);

          // An account is named by its id, whatever its name, and the ghost is one author of its own.
          const byA = world.held.filter(
            (each) =>
              each.id.repository === world.repository &&
              Author.Author.match(each.author, {
                Account: ({ account }) => account.id === world.accounts.sameId[0].id,
                Ghost: () => false,
              }),
          );

          expect(
            sizes.get("a by another name"),
            "an account under another name gives every one by its id",
          ).toBe(byA.length);
          expect(byA.length, "and there are several").toBeGreaterThan(1);
          expect(sizes.get("the ghost"), "the ghost is the author of one").toBe(1);
          expect(
            sizes.get("draft here by the ghost"),
            "and a state, a source and the ghost together give it",
          ).toBe(1);

          yield* done("C4");
        }),
      run,
    );

    // Plant: answer an empty list or none while failing; fail both kinds; keep failing after `none`.
    it.effect.prop(
      "C5 failures: each of HostUnavailable, HostRefused and HostUnreadable set on one kind of read fails that read with that error and never an empty answer, the other kind still answers, and after none it answers again",
      { drawn: scene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = worldFrom(drawn);
          const [first] = world.held.filter((each) => each.id.repository === world.repository);

          if (first === undefined) {
            return yield* Effect.die("the world holds a change request in its repository");
          }

          const asks = {
            changeRequest: Effect.result(ask(Read.Read.changeRequest(first.id))),
            changeRequests: Effect.result(
              ask(Read.Read.changeRequests(world.repository, everything)),
            ),
          } as const;

          const names: ReadonlyArray<keyof typeof asks> = ["changeRequest", "changeRequests"];

          const seen = (answer: Result.Result<unknown, Errors.ReadError>) =>
            Result.isSuccess(answer) ? "answers" : answer.failure._tag;

          const outcomes = yield* Effect.gen(function* () {
            const found = [];

            const before = {
              changeRequest: yield* asks.changeRequest,
              changeRequests: yield* asks.changeRequests,
            };

            for (const name of names) {
              const other = name === "changeRequest" ? "changeRequests" : "changeRequest";

              for (const error of hostErrors) {
                yield* subject.fail(name, Option.some(error));

                const failing = yield* asks[name];
                const beside = yield* asks[other];

                yield* subject.fail(name, Option.none());

                const again = yield* asks[name];
                found.push({ name, error, failing, beside, again });
              }
            }

            return { before, found };
          }).pipe(Effect.provide(hostWith(world)));

          expect(seen(outcomes.before.changeRequest), "a one read answers before").toBe("answers");
          expect(seen(outcomes.before.changeRequests), "a list read answers before").toBe(
            "answers",
          );

          for (const { name, error, failing, beside, again } of outcomes.found) {
            expect(seen(failing), `${name}: fails with ${error._tag}`).toBe(error._tag);
            expect(seen(beside), `${name} fails and the other kind still answers`).toBe("answers");
            expect(seen(again), `${name} answers again after none`).toBe("answers");
            expect(again, `${name}: the same answer as before`).toEqual(outcomes.before[name]);
          }

          yield* done("C5");
        }),
      run,
    );

    // Plant: keep the first answer of each id.
    it.effect.prop(
      "C6 change: after the subject changes a held change request, the next read of either kind gives the new one",
      { drawn: scene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = worldFrom(drawn);

          const changed = world.held.find(
            (each) => Predicate.isTagged(each, "Open") && each.id.repository === world.repository,
          );

          if (changed === undefined) {
            return yield* Effect.die("the world holds an open change request in its repository");
          }

          const next = revised(changed, world);
          const nextHeld = world.held.map((each) =>
            Equal.equals(each.id, changed.id) ? next : each,
          );

          const answers = yield* Effect.gen(function* () {
            const one = (id: ChangeRequest.ChangeRequestId) => ask(Read.Read.changeRequest(id));
            const many = list(world.repository, everything);

            const before = { one: yield* one(changed.id), many: yield* many };

            yield* subject.change(next);

            return { before, one: yield* one(changed.id), many: yield* many };
          }).pipe(Effect.provide(hostWith(world)));

          expect(next._tag, "the change is another class").not.toBe(changed._tag);
          expect(Option.map(answers.before.one, plain), "before, the held one").toEqual(
            Option.some(plain(changed)),
          );

          const found = Option.getOrUndefined(answers.one);

          expect(
            found === undefined ? undefined : plain(found),
            "after, a one read gives the new one",
          ).toEqual(plain(next));
          expect(Result.isSuccess(answers.many), "after, a list read answers").toBe(true);

          if (Result.isSuccess(answers.many)) {
            sameList(
              answers.many.success,
              modelList(nextHeld, world.repository, everything),
              "after the change",
            );
          }

          yield* done("C6");
        }),
      run,
    );

    // Plant: annotate the title (r); annotate the author's name (r); write `draft` for a `Draft` (a); name the span `codehost.read`.
    it.effect.prop(
      "C7 the span: each get ends one span codehost.get with its read, repository, change id, found, state and count, and no span, attribute or event holds a title, description or account",
      { drawn: scene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = worldFrom(drawn);
          expect(reached(world), "the generator reaches every class").toBe(REACHED);

          const one = (id: ChangeRequest.ChangeRequestId) =>
            traced(ask(Read.Read.changeRequest(id)));

          const many = (repository: World["repository"]) =>
            traced(ask(Read.Read.changeRequests(repository, everything)));

          const seen = yield* Effect.gen(function* () {
            const ones = [];

            for (const held of [...world.held, undefined]) {
              ones.push({ held, ...(yield* one(held?.id ?? world.unheld.g)) });
            }

            return { ones, here: yield* many(world.repository), empty: yield* many(world.empty) };
          }).pipe(Effect.provide(hostWith(world)));

          const attributesFrom = (spans: ReadonlyArray<Tracer.NativeSpan>) => {
            const named = spans.filter((span) => span.name === "codehost.get");

            expect(named.length, "one span codehost.get").toBe(1);
            expect(named[0]?.status._tag, "the span ended").toBe("Ended");

            return Object.fromEntries(
              [...(named[0]?.attributes ?? [])].map(([key, value]) => [key, String(value)]),
            );
          };

          for (const { held, answer, spans } of seen.ones) {
            const attributes = attributesFrom(spans);
            const asked = held?.id ?? world.unheld.g;

            expect(attributes["kalfa.codehost.read"], "the kind of read").toBe("changeRequest");
            expect(attributes["kalfa.codehost.repository"], "the repository, as written").toBe(
              asked.repository,
            );
            expect(attributes["vcs.change.id"], "the number").toBe(String(asked.number));
            expect(attributes["kalfa.codehost.found"], "whether it was found").toBe(
              String(Option.isSome(answer)),
            );

            if (held === undefined) {
              expect(
                Object.keys(attributes),
                "no state for a change request that is not there",
              ).not.toContain("vcs.change.state");
            } else {
              expect(attributes["vcs.change.state"], `the state of a ${held._tag}`).toBe(
                stateWord(held._tag),
              );
            }
          }

          for (const [place, repository, each] of [
            ["a list", world.repository, seen.here],
            ["an empty list", world.empty, seen.empty],
          ] as const) {
            const attributes = attributesFrom(each.spans);

            expect(attributes["kalfa.codehost.read"], `${place}: the kind of read`).toBe(
              "changeRequests",
            );
            expect(attributes["kalfa.codehost.repository"], `${place}: the repository`).toBe(
              repository,
            );
            expect(attributes["kalfa.codehost.count"], `${place}: the count`).toBe(
              String(each.answer.length),
            );
          }

          // No text of a title, a description or an account is in a span, an attribute, an event or a name.
          const needles = [
            ...world.held.flatMap((each) => [
              ...forms(each.title),
              ...forms(each.description),
              ...accountTexts(each.author),
            ]),
            world.marker,
            world.scene.other,
          ];

          const spans = [
            ...seen.ones.flatMap((each) => each.spans),
            ...seen.here.spans,
            ...seen.empty.spans,
          ];

          for (const span of spans) {
            for (const text of shown(span)) {
              expect(
                needles.filter((needle) => text.includes(needle)),
                `no text of a title, a description or an account in a span: ${span.name}`,
              ).toEqual([]);
            }
          }

          yield* done("C7");
        }),
      run,
    );
  });
};
