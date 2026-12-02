// The laws every code host adapter passes, exported as `/test`: C1 to C7 for reads, H1 to H11 for host commits, W1 to W7 for comments. For reads a runner gives a `Subject`:
// how to make a host that holds some change requests, how the host changes one as a person would, and how one kind of read is made to fail. For host
// commits it gives a `CommitSubject`: how to make a host that holds some commits and branches, how to read a branch and a commit back, how a person moves
// a branch, and how the next commit writes fail. For comments it gives a `CommentSubject`: how to make a host that holds some change requests and
// issues, how to read its comments back, and how the next comment writes fail. Each suite draws a scene, makes the world it describes (every class of the plan's Generators section),
// puts it in a new host for each run and asks the service. A host that passes these answers as every other one does.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Equal, type Layer, Option, Predicate, Result, Schema, type Tracer } from "effect";
import { type GrantSubject, type GrantSuiteOptions, grantSuite } from "./AccessGrantTest.ts";
import * as Author from "./Author.ts";
import * as ChangeRequest from "./ChangeRequest.ts";
import { changeRequestSuite, type ChangeRequestSubject } from "./ChangeRequestTest.ts";
import {
  accountTexts,
  byNumber,
  failureWord,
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
import {
  COMMENT_REACHED,
  type CommentSeed,
  type CommentWorld,
  commentScene,
  commentWorld,
  type HeldComment,
  plainComment,
  reachedComments,
  targetKey,
} from "./Comment.test-support.ts";
import * as Comment from "./Comment.ts";
import type * as Errors from "./Errors.ts";
import type { Trouble } from "./HostCommit.test-support.ts";
import { type CommitSubject, type CommitSuiteOptions, hostCommitSuite } from "./HostCommitTest.ts";
import { hostSettingsSuite, type HostSettingsSubject } from "./HostSettingsTest.ts";
import { MOVES, tampered } from "./Moves.test-support.ts";
import { postCheckSuite, type PostCheckSubject } from "./PostCheckTest.ts";
import { putHostSettingsSuite, type PutHostSettingsSubject } from "./PutHostSettingsTest.ts";
import * as Read from "./Read.ts";
import { reviewCheckSuite, type ReviewCheckSubject } from "./ReviewCheckTest.ts";
import type * as Settings from "./Settings.ts";
import { watchSuite, type WatchSubject } from "./WatchTest.ts";
import * as Write from "./Write.ts";

export type { CommentSeed, HeldComment } from "./Comment.test-support.ts";
export type { File, Held, Seed, SeedCommit, SeedRepository, Trouble } from "./HostCommit.test-support.ts";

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
  readonly fail: (name: Read.Name, error: Option.Option<Errors.ReadError>) => Effect.Effect<void, never, R>;
}

export interface SuiteOptions {
  /** How many drawn scenes each law checks. */
  readonly runs: number;
  /** The most one law may take, in milliseconds. */
  readonly timeout: number;
}

/** The laws that finished a run, by the name the suite was given: a runner's own file checks that every one of them ran. */
const finished = new Map<string, Set<string>>();

const recordLaw = (name: string) => (id: string) =>
  Effect.sync(() => {
    finished.set(name, (finished.get(name) ?? new Set<string>()).add(id));
  });

/** The ids of the laws of the suite named `name` that have run to their end, in order. */
export const lawsRun = (name: string): ReadonlyArray<string> => [...(finished.get(name) ?? [])].toSorted();

/** The ids of the laws every suite holds. */
export const LAWS: ReadonlyArray<string> = ["C1", "C2", "C3", "C4", "C5", "C6", "C7"];

export { GRANT_LAWS, type GrantSeed, type GrantSubject, type GrantTrouble } from "./AccessGrantTest.ts";
export { COMMIT_LAWS, type CommitSubject } from "./HostCommitTest.ts";

/** Runs the host commit laws, H1 to H11, on a subject: they write to the same tally `lawsRun` reads, under the suite's name. */
export const hostCommits = <R>(name: string, subject: CommitSubject<R>, options: CommitSuiteOptions): void =>
  hostCommitSuite(name, subject, options, recordLaw(name));

/** Runs the access grant laws, N0 to N7 and N9, on a subject: they write to the same tally `lawsRun` reads, under the suite's name. */
export const accessGrants = <R>(name: string, subject: GrantSubject<R>, options: GrantSuiteOptions): void =>
  grantSuite(name, subject, options, recordLaw(name));

export { CHANGE_REQUEST_LAWS, type ChangeRequestSeed, type ChangeRequestSubject } from "./ChangeRequestTest.ts";

/** Runs the change request write laws and adds their IDs to the tally for this suite. */
export const changeRequests = <R>(name: string, subject: ChangeRequestSubject<R>, options: SuiteOptions): void =>
  changeRequestSuite(name, subject, options, recordLaw(name));

export { REVIEW_CHECK_LAWS, type ReviewCheckSeed, type ReviewCheckSubject } from "./ReviewCheckTest.ts";

/** Runs the review and check laws and adds their IDs to the tally for this suite. */
export const reviewChecks = <R>(name: string, subject: ReviewCheckSubject<R>, options: SuiteOptions): void =>
  reviewCheckSuite(name, subject, options, recordLaw(name));

export { WATCH_LAWS, type WatchSubject } from "./WatchTest.ts";

/** Runs the watch laws and adds their IDs to the tally for this suite. */
export const watches = <R>(name: string, subject: WatchSubject<R>, options: SuiteOptions): void =>
  watchSuite(name, subject, options, recordLaw(name));

export { POST_CHECK_LAWS, type PostCheckSubject } from "./PostCheckTest.ts";

/** Runs the post check laws and adds their IDs to the tally for this suite. */
export const postChecks = <R>(name: string, subject: PostCheckSubject<R>, options: SuiteOptions): void =>
  postCheckSuite(name, subject, options, recordLaw(name));

export { HOST_SETTINGS_LAWS, type HostSettingsSubject } from "./HostSettingsTest.ts";

/** Runs the host settings laws and adds their IDs to the tally for this suite. */
export const hostSettings = <R>(name: string, subject: HostSettingsSubject<R>, options: SuiteOptions): void =>
  hostSettingsSuite(name, subject, options, recordLaw(name));

export { PUT_HOST_SETTINGS_LAWS, type PutHostSettingsSubject } from "./PutHostSettingsTest.ts";
export type { HostSettingsPutSeed } from "./HostSettings.test-support.ts";
/** Runs the synthetic settings put laws and records their completion. */
export const putHostSettings = <R>(name: string, subject: PutHostSettingsSubject<R>, options: SuiteOptions): void =>
  putHostSettingsSuite(name, subject, options, recordLaw(name));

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
  expect(found.map(plain), `${place}: the change requests, whole, in order of number`).toEqual(expected.map(plain));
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

          expect(answers.here.pipe(Result.getOrElse(() => [])).length, "the repository holds several").toBeGreaterThan(
            2,
          );
          expect(answers.empty.pipe(Result.getOrElse(() => [{}])), "and the empty one is empty").toEqual([]);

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

            const answer = yield* list(world.repository, everything).pipe(Effect.provide(subject.host(held, settings)));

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
          expect(sizes.get("draft and open"), "a state filter leaves some out").toBeLessThan(sizes.get("no key") ?? 0);
          expect(sizes.get("the source here"), "the source here is one change request").toBe(1);
          expect(sizes.get("the fork's source with the same name"), "and the fork's is another").toBe(1);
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

          expect(sizes.get("a by another name"), "an account under another name gives every one by its id").toBe(
            byA.length,
          );
          expect(byA.length, "and there are several").toBeGreaterThan(1);
          expect(sizes.get("the ghost"), "the ghost is the author of one").toBe(1);
          expect(sizes.get("draft here by the ghost"), "and a state, a source and the ghost together give it").toBe(1);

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
            changeRequests: Effect.result(ask(Read.Read.changeRequests(world.repository, everything))),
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
          expect(seen(outcomes.before.changeRequests), "a list read answers before").toBe("answers");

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
          const nextHeld = world.held.map((each) => (Equal.equals(each.id, changed.id) ? next : each));

          const answers = yield* Effect.gen(function* () {
            const one = (id: ChangeRequest.ChangeRequestId) => ask(Read.Read.changeRequest(id));
            const many = list(world.repository, everything);

            const before = { one: yield* one(changed.id), many: yield* many };

            yield* subject.change(next);

            return { before, one: yield* one(changed.id), many: yield* many };
          }).pipe(Effect.provide(hostWith(world)));

          expect(next._tag, "the change is another class").not.toBe(changed._tag);
          expect(Option.map(answers.before.one, plain), "before, the held one").toEqual(Option.some(plain(changed)));

          const found = Option.getOrUndefined(answers.one);

          expect(found === undefined ? undefined : plain(found), "after, a one read gives the new one").toEqual(
            plain(next),
          );
          expect(Result.isSuccess(answers.many), "after, a list read answers").toBe(true);

          if (Result.isSuccess(answers.many)) {
            sameList(answers.many.success, modelList(nextHeld, world.repository, everything), "after the change");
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

          const one = (id: ChangeRequest.ChangeRequestId) => traced(ask(Read.Read.changeRequest(id)));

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

            return Object.fromEntries([...(named[0]?.attributes ?? [])].map(([key, value]) => [key, String(value)]));
          };

          for (const { held, answer, spans } of seen.ones) {
            const attributes = attributesFrom(spans);
            const asked = held?.id ?? world.unheld.g;

            expect(attributes["kalfa.codehost.read"], "the kind of read").toBe("changeRequest");
            expect(attributes["kalfa.codehost.repository"], "the repository, as written").toBe(asked.repository);
            expect(attributes["vcs.change.id"], "the number").toBe(String(asked.number));
            expect(attributes["kalfa.codehost.found"], "whether it was found").toBe(String(Option.isSome(answer)));

            if (held === undefined) {
              expect(Object.keys(attributes), "no state for a change request that is not there").not.toContain(
                "vcs.change.state",
              );
            } else {
              expect(attributes["vcs.change.state"], `the state of a ${held._tag}`).toBe(stateWord(held._tag));
            }
          }

          for (const [place, repository, each] of [
            ["a list", world.repository, seen.here],
            ["an empty list", world.empty, seen.empty],
          ] as const) {
            const attributes = attributesFrom(each.spans);

            expect(attributes["kalfa.codehost.read"], `${place}: the kind of read`).toBe("changeRequests");
            expect(attributes["kalfa.codehost.repository"], `${place}: the repository`).toBe(repository);
            expect(attributes["kalfa.codehost.count"], `${place}: the count`).toBe(String(each.answer.length));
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

          const spans = [...seen.ones.flatMap((each) => each.spans), ...seen.here.spans, ...seen.empty.spans];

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

// ---------------------------------------------------------------------------------------------------------
// Comments: W1 to W7
// ---------------------------------------------------------------------------------------------------------

/** A kind of code host adapter, as the comment laws reach it: how to seed a host, read its comments back as a test does, and make its comments fail. */
export interface CommentSubject<R> {
  /** A new host holding these change requests and issues, and no comment: one for each case of each run. */
  readonly host: (seed: CommentSeed) => Layer.Layer<CodeHost.CommentWriter | R>;
  /** Every comment the host holds, in the order posted, read as a test reads the host, never through product code. */
  readonly comments: Effect.Effect<ReadonlyArray<HeldComment>, never, R>;
  /** The next comment writes fail with this trouble, or answer again with none. */
  readonly trouble: (trouble: Option.Option<Trouble>) => Effect.Effect<void, never, R>;
}

/** The ids of the comment laws every suite holds. */
export const COMMENT_LAWS: ReadonlyArray<string> = ["W1", "W2", "W3", "W4", "W5", "W6", "W7"];

const commentOn = (on: Comment.Target, text: Comment.Text) =>
  Effect.result(CodeHost.CommentWriter.use((writer) => writer.write(Write.Write.comment(on, text))));

type CommentAnswer = Result.Result<Comment.Comment, Errors.HostUnreadable | Errors.WriteError>;

/** What a comment gave, as a law compares it: the word for a comment, or its failure's tag and a refusal's reason. */
const said = (answer: CommentAnswer): string => (Result.isSuccess(answer) ? "a comment" : failureWord(answer.failure));

export const comments = <R>(name: string, subject: CommentSubject<R>, options: SuiteOptions): void => {
  const run = { arbitrary: { runs: options.runs, seed: SEED }, timeout: options.timeout };

  const done = recordLaw(name);

  /** Each case runs on a new host of the world's seed. */
  const onHost = <A, E>(world: CommentWorld, effect: Effect.Effect<A, E, CodeHost.CommentWriter | R>) =>
    effect.pipe(Effect.provide(subject.host(world.seed)));

  /** The held comments as plain data, with no id: what a law can know of a comment whose answer it never saw. */
  const asked = (held: ReadonlyArray<HeldComment>) => held.map((each) => ({ on: targetKey(each.on), text: each.text }));

  describe(`${name}: the comment laws of a code host adapter`, () => {
    // Plant: trim the text in `/github`'s payload (t4); post on Y's target (c); give every comment id 1.
    it.effect.prop(
      "W1 a comment: each text on each target of (a), (b) and (c) answers a Comment, the host then holds one more comment, on that target only, with the very text, and no two comments share an id",
      { drawn: commentScene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = commentWorld(drawn);
          expect(reachedComments(world), "the generator reaches every class").toBe(COMMENT_REACHED);

          const asks = world.held.flatMap((target) =>
            world.texts.map((each) => ({ label: `${target.label}, ${each.label}`, on: target.on, text: each.text })),
          );

          const seen = yield* onHost(
            world,
            Effect.gen(function* () {
              const steps = [];

              for (const ask of asks) {
                const answer = yield* commentOn(ask.on, ask.text);
                steps.push({ ask, answer, held: yield* subject.comments });
              }

              return steps;
            }),
          );

          const expected: Array<ReturnType<typeof plainComment>> = [];

          for (const { ask, answer, held } of seen) {
            expect(said(answer), `${ask.label}: a comment`).toBe("a comment");

            if (Result.isSuccess(answer)) {
              expected.push({ id: answer.success.id, on: targetKey(ask.on), text: ask.text });
            }

            expect(
              held.map(plainComment),
              `${ask.label}: one more comment, on that target only, with the very text`,
            ).toEqual(expected);
          }

          const ids = expected.map((each) => each.id);
          expect(new Set(ids).size, "no two comments share an id").toBe(ids.length);

          yield* done("W1");
        }),
      run,
    );

    // Plant: `/memory` keeps one comment per target and text.
    it.effect.prop(
      "W2 twice: the same text on the same target twice posts two comments with two ids, and a comment is never deduplicated",
      { drawn: commentScene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = commentWorld(drawn);
          expect(reachedComments(world), "the generator reaches every class").toBe(COMMENT_REACHED);

          const [first] = world.texts;

          if (first === undefined) {
            return yield* Effect.die("the world holds texts");
          }

          const { on } = world.targets.b;

          const seen = yield* onHost(
            world,
            Effect.gen(function* () {
              const one = yield* commentOn(on, first.text);
              const two = yield* commentOn(on, first.text);

              return { one, two, held: yield* subject.comments };
            }),
          );

          expect([said(seen.one), said(seen.two)], "(b) twice: two comments").toEqual(["a comment", "a comment"]);
          expect(
            Result.isSuccess(seen.one) && Result.isSuccess(seen.two) && seen.one.success.id !== seen.two.success.id,
            "with two ids",
          ).toBe(true);
          expect(seen.held.map(plainComment), "the host holds both").toEqual(
            [seen.one, seen.two].flatMap((each) =>
              Result.isSuccess(each) ? [{ id: each.success.id, on: targetKey(on), text: first.text }] : [],
            ),
          );

          yield* done("W2");
        }),
      run,
    );

    // Plant: `/github` skips the check ((w) red); `/memory` looks a number up in every repository ((m) red); `Unclear` hides the rule's failure
    // ((y) red); `/memory` gives `missing` for every target it does not hold ((w) red); `/github` drops the read after the pulls route's 404.
    it.effect.prop(
      "W3 a target that is not there: a target not held as its kind in its repository fails HostRefused, kind for one held as the other kind and missing for one not held, and posts nothing anywhere, under no trouble and under an unclear one that applies",
      { drawn: commentScene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = commentWorld(drawn);
          expect(reachedComments(world), "the generator reaches every class").toBe(COMMENT_REACHED);

          for (const trouble of [Option.none<Trouble>(), Option.some<Trouble>({ _tag: "Unclear", applies: true })]) {
            const seen = yield* onHost(
              world,
              Effect.gen(function* () {
                yield* subject.trouble(trouble);
                const answers = [];

                for (const target of world.unheld) {
                  answers.push({ target, answer: yield* commentOn(target.on, world.line) });
                }

                return { answers, held: yield* subject.comments };
              }),
            );

            const under = Option.isSome(trouble) ? "under an unclear trouble" : "under no trouble";

            for (const { target, answer } of seen.answers) {
              expect(said(answer), `${target.label}, ${under}: refused`).toBe(`HostRefused ${target.refused}`);
            }

            expect(asked(seen.held), `${under}: nothing posted anywhere`).toEqual([]);
          }

          yield* done("W3");
        }),
      run,
    );

    // Plant: `/memory` posts before it checks the trouble, or maps `HostUnreadable` to `HostRefused`; `/github` refuses a 403 as `login`.
    it.effect.prop(
      "W4 host failures: HostUnavailable, HostRefused and HostUnreadable set on comment writes fail a comment on (a) and (b) with that error, a refusal with its reason, and post nothing, and after none the same comment posts",
      { drawn: commentScene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = commentWorld(drawn);
          expect(reachedComments(world), "the generator reaches every class").toBe(COMMENT_REACHED);

          const [text] = world.texts;

          if (text === undefined) {
            return yield* Effect.die("the world holds texts");
          }

          for (const target of [...world.targets.a, world.targets.b]) {
            for (const trouble of world.troubles) {
              const label = `${target.label}, ${trouble._tag}`;

              const seen = yield* onHost(
                world,
                Effect.gen(function* () {
                  yield* subject.trouble(Option.some(trouble));
                  const failing = yield* commentOn(target.on, text.text);
                  const between = yield* subject.comments;
                  yield* subject.trouble(Option.none());
                  const again = yield* commentOn(target.on, text.text);

                  return { failing, between, again, held: yield* subject.comments };
                }),
              );

              expect(said(seen.failing), `${label}: fails with it`).toBe(said(Result.fail(trouble)));
              expect(asked(seen.between), `${label}: nothing posted`).toEqual([]);
              expect(said(seen.again), `${label}: after none, the same comment posts`).toBe("a comment");
              expect(asked(seen.held), `${label}: and the host holds it`).toEqual([
                { on: targetKey(target.on), text: text.text },
              ]);
            }
          }

          yield* done("W4");
        }),
      run,
    );

    // Plant: map `Unclear` to `HostUnavailable`; keep the comment on (z).
    it.effect.prop(
      "W5 unclear: a comment on (a) and (b) under an unclear trouble fails WriteMayHaveApplied, and read back, the host holds the comment exactly when it applied",
      { drawn: commentScene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = commentWorld(drawn);
          expect(reachedComments(world), "the generator reaches every class").toBe(COMMENT_REACHED);

          const [text] = world.texts;

          if (text === undefined) {
            return yield* Effect.die("the world holds texts");
          }

          for (const target of [...world.targets.a, world.targets.b]) {
            for (const applies of world.unclear) {
              const label = `${target.label}, applies ${applies}`;

              const seen = yield* onHost(
                world,
                Effect.gen(function* () {
                  yield* subject.trouble(Option.some({ _tag: "Unclear", applies }));
                  const answer = yield* commentOn(target.on, text.text);

                  return { answer, held: yield* subject.comments };
                }),
              );

              expect(said(seen.answer), `${label}: may have applied`).toBe("WriteMayHaveApplied");
              expect(asked(seen.held), `${label}: held exactly when it applied`).toEqual(
                applies ? [{ on: targetKey(target.on), text: text.text }] : [],
              );
            }
          }

          yield* done("W5");
        }),
      run,
    );

    // Plant: annotate the text; annotate the comment id before the answer, so a failure carries one; add any extra harmless attribute to
    // `Write.comment`'s attributes.
    it.effect.prop(
      "W6 the span: each comment ends one span codehost.comment with its repository, the target's kind and number, the text's length, and the comment's id and link only on success, and no span, attribute or event holds the text",
      { drawn: commentScene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = commentWorld(drawn);
          expect(reachedComments(world), "the generator reaches every class").toBe(COMMENT_REACHED);

          const [text] = world.texts;

          if (text === undefined) {
            return yield* Effect.die("the world holds texts");
          }

          const cases = [
            ...world.held.flatMap((target) =>
              world.texts.map((each) => ({
                label: `${target.label}, ${each.label}`,
                on: target.on,
                text: each.text,
                trouble: Option.none<Trouble>(),
              })),
            ),
            ...world.unheld.map((target) => ({ ...target, text: text.text, trouble: Option.none<Trouble>() })),
            ...[...world.targets.a, world.targets.b].flatMap((target) =>
              [...world.troubles, ...world.unclear.map((applies) => ({ _tag: "Unclear" as const, applies }))].map(
                (trouble) => ({
                  label: `${target.label}, ${trouble._tag}`,
                  on: target.on,
                  text: text.text,
                  trouble: Option.some<Trouble>(trouble),
                }),
              ),
            ),
          ];

          for (const { label, on, text: asked, trouble } of cases) {
            const { answer, spans } = yield* onHost(
              world,
              Effect.andThen(subject.trouble(trouble), traced(commentOn(on, asked))),
            );

            const named = spans.filter((span) => span.name === "codehost.comment");

            expect(named.length, `${label}: one span codehost.comment`).toBe(1);
            expect(named[0]?.status._tag, `${label}: the span ended`).toBe("Ended");

            const attributes = Object.fromEntries(
              [...(named[0]?.attributes ?? [])].map(([key, value]) => [key, String(value)]),
            );
            const issue = on._tag === "OnIssue";
            const comment = Result.getOrUndefined(answer);

            expect(attributes["kalfa.codehost.repository"], `${label}: the repository`).toBe(on.id.repository);
            expect(attributes["kalfa.codehost.target"], `${label}: the target's kind`).toBe(
              issue ? "issue" : "change_request",
            );
            expect(attributes["kalfa.codehost.issue.id"], `${label}: the issue's number`).toBe(
              issue ? String(on.id.number) : undefined,
            );
            expect(attributes["vcs.change.id"], `${label}: the change request's number`).toBe(
              issue ? undefined : String(on.id.number),
            );
            expect(attributes["kalfa.codehost.comment.length"], `${label}: the length in code points`).toBe(
              String([...asked].length),
            );
            expect(attributes["kalfa.codehost.comment.id"], `${label}: the comment's id, only on success`).toBe(
              comment === undefined ? undefined : String(comment.id),
            );
            expect(attributes["kalfa.codehost.comment.link"], `${label}: the comment's link, only on success`).toBe(
              comment?.link,
            );

            // The span holds these attributes and no other, so nothing else can ride on it in any form.
            expect(Object.keys(attributes).toSorted(), `${label}: exactly the attributes the rule names`).toEqual(
              [
                "kalfa.codehost.repository",
                "kalfa.codehost.target",
                issue ? "kalfa.codehost.issue.id" : "vcs.change.id",
                "kalfa.codehost.comment.length",
                ...(comment === undefined ? [] : ["kalfa.codehost.comment.id", "kalfa.codehost.comment.link"]),
              ].toSorted(),
            );

            for (const span of spans) {
              for (const shownText of shown(span)) {
                expect(
                  forms(world.mark).filter((needle) => shownText.includes(needle)),
                  `${label}: no text in a span: ${span.name}`,
                ).toEqual([]);
              }
            }
          }

          yield* done("W6");
        }),
      run,
    );

    // Plant: hand out `{ ...writerOf("comment", ...) }` in the adapter (every move red); hand out a frozen stand-in that answers a made-up
    // Comment and posts nothing (the freeze checks green, "the host holds it, and only it" red).
    it.effect.prop(
      "W7 the comment writer is frozen: on a new host of the world, each move a program could make on the host's comment writer is refused and leaves every key, its value and its prototype as they were, and a comment on each held target after it posts, and the host then holds that one comment with the answer's id, on that target, with the line",
      { drawn: commentScene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = commentWorld(drawn);
          expect(reachedComments(world), "the generator reaches every class").toBe(COMMENT_REACHED);

          // A forger's writer answers as a host would, and posts nothing.
          const forged = {
            write: () =>
              Effect.succeed(
                new Comment.Comment({
                  id: Schema.decodeSync(Comment.CommentId)(drawn.id),
                  link: Schema.decodeSync(Comment.Link)(`https://host.invalid/${world.here}/issues/1#c-${drawn.id}`),
                }),
              ),
          };

          // Every held target meets every move, each on a new host, so no class of target is left out of a move.
          for (const move of MOVES) {
            for (const target of world.held) {
              yield* onHost(
                world,
                Effect.gen(function* () {
                  const writer = yield* CodeHost.CommentWriter;
                  const label = `(o9) ${target.label}, ${move.label}`;

                  yield* tampered(
                    `(o9) ${name} comment writer, ${target.label}`,
                    writer,
                    forged,
                    move,
                    Effect.gen(function* () {
                      const answer = yield* commentOn(target.on, world.line);
                      const held = yield* subject.comments;

                      expect(said(answer), `${label}: a comment`).toBe("a comment");
                      expect(held.map(plainComment), `${label}: the host holds it, and only it`).toEqual(
                        Result.isSuccess(answer)
                          ? [{ id: answer.success.id, on: targetKey(target.on), text: world.line }]
                          : [],
                      );
                    }),
                  );
                }),
              );
            }
          }

          yield* done("W7");
        }),
      run,
    );
  });
};
