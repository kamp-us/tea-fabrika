// The laws every code host adapter passes, exported as `/test`: C1 to C7 for reads, H1 to H10 for host commits, W1 to W6 for comments. For reads a runner gives a `Subject`:
// how to make a host that holds some change requests, how the host changes one as a person would, and how one kind of read is made to fail. For host
// commits it gives a `CommitSubject`: how to make a host that holds some commits and branches, how to read a branch and a commit back, how a person moves
// a branch, and how the next commit writes fail. For comments it gives a `CommentSubject`: how to make a host that holds some change requests and
// issues, how to read its comments back, and how the next comment writes fail. Each suite draws a scene, makes the world it describes (every class of the plan's Generators section),
// puts it in a new host for each run and asks the service. A host that passes these answers as every other one does.
import { describe, expect, it } from "@effect/vitest";
import type { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import { Effect, Equal, type Layer, Option, Predicate, Result, type Tracer } from "effect";
import { type GrantSubject, type GrantSuiteOptions, grantSuite } from "./AccessGrantTest.ts";
import * as ChangeRequest from "./ChangeRequest.ts";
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
import type * as Comment from "./Comment.ts";
import type * as Errors from "./Errors.ts";
import {
  COMMIT_REACHED,
  type CommitWorld,
  commitScene,
  commitWorld,
  expectedFiles,
  type Held,
  leakForms,
  plainFiles,
  reachedCommits,
  type Seed,
  type Trouble,
} from "./HostCommit.test-support.ts";
import type * as HostCommit from "./HostCommit.ts";
import * as Read from "./Read.ts";
import type { RepositoryPath } from "./RepositoryPath.ts";
import type * as Settings from "./Settings.ts";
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

/** The ids of the laws of the suite named `name` that have run to their end, in order. */
export const lawsRun = (name: string): ReadonlyArray<string> => [...(finished.get(name) ?? [])].toSorted();

/** The ids of the laws every suite holds. */
export const LAWS: ReadonlyArray<string> = ["C1", "C2", "C3", "C4", "C5", "C6", "C7"];

export { GRANT_LAWS, type GrantSeed, type GrantSubject, type GrantTrouble } from "./AccessGrantTest.ts";

/** Runs the access grant laws, N0 to N7, on a subject: they write to the same tally `lawsRun` reads, under the suite's name. */
export const accessGrants = <R>(name: string, subject: GrantSubject<R>, options: GrantSuiteOptions): void =>
  grantSuite(name, subject, options, (id) =>
    Effect.sync(() => {
      finished.set(name, (finished.get(name) ?? new Set<string>()).add(id));
    }),
  );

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

  const done = (id: string) =>
    Effect.sync(() => {
      finished.set(name, (finished.get(name) ?? new Set<string>()).add(id));
    });

  const hostWith = (world: World) => subject.host(world.held, world.settings);

  describe(`${name}: the shared laws of a code host adapter`, () => {
    // Plant: answer by number alone (f); answer by repository alone (g); lose `mergedAs` in the held value (c); give a fork's source the target's
    // repository (e); read a `Draft` as `Open` (a); read an `Open` as `Draft` (b); `/github` fails a gone fork or author (e2, l2), or reads a
    // gone fork as the asked repository (e2).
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

    // Plant: `/memory` ignores `states` (p); it compares the source's name only (q); `matches` takes a gone repository as any (q2).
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

          const names: ReadonlyArray<Read.Name> = ["changeRequest", "changeRequests"];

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
// Host commits: H1 to H10
// ---------------------------------------------------------------------------------------------------------

/** A kind of code host adapter, as the host commit laws reach it: how to seed a host, read it back as a test does, and change it as a person would. */
export interface CommitSubject<R> {
  /** A new host whose repositories hold these commits and branches: one for each case of each run. */
  readonly host: (seed: Seed) => Layer.Layer<CodeHost.CommitWriter | R>;
  /** Where a branch is now, read as a test reads the host, never through product code. */
  readonly branch: (
    repository: RepositoryPath,
    name: Ref.BranchName,
  ) => Effect.Effect<Option.Option<CommitId>, never, R>;
  /** A commit the host holds, with its parents, message and files (with modes), or none. */
  readonly commit: (repository: RepositoryPath, id: CommitId) => Effect.Effect<Option.Option<Held>, never, R>;
  /** A person moves, makes or removes a branch, with no lease. */
  readonly point: (
    repository: RepositoryPath,
    name: Ref.BranchName,
    to: Option.Option<CommitId>,
  ) => Effect.Effect<void, never, R>;
  /** The next commit writes fail with this trouble, or answer again with none. */
  readonly trouble: (trouble: Option.Option<Trouble>) => Effect.Effect<void, never, R>;
}

/** The ids of the host commit laws every suite holds. */
export const COMMIT_LAWS: ReadonlyArray<string> = ["H1", "H2", "H3", "H4", "H5", "H6", "H7", "H8", "H9", "H10"];

/** The attributes of a `codehost.commit` span, but the new commit, which only a success has. */
const SPAN_KEYS = [
  "kalfa.codehost.repository",
  "vcs.ref.head.name",
  "vcs.ref.base.revision",
  "kalfa.codehost.branch.new",
  "kalfa.codehost.changes",
] as const;

const commitOf = (ask: HostCommit.HostCommit) =>
  Effect.result(CodeHost.CommitWriter.use((writer) => writer.write(Write.Write.commit(ask))));

type Answer = Result.Result<CommitId, Write.Failure<"commit"> | Errors.WriteError>;

const FIELDS = ["id", "path", "holds", "ref", "other"] as const;

/** A failure as plain data, its tag and the fields a law reads, or the word for a commit. */
const outcome = (answer: Answer): unknown =>
  Result.isSuccess(answer)
    ? "a commit"
    : {
        _tag: answer.failure._tag,
        ...Object.fromEntries(
          FIELDS.flatMap((key) =>
            Predicate.hasProperty(answer.failure, key) ? [[key, answer.failure[key]] as const] : [],
          ),
        ),
      };

export const hostCommits = <R>(name: string, subject: CommitSubject<R>, options: SuiteOptions): void => {
  const run = { arbitrary: { runs: options.runs, seed: SEED }, timeout: options.timeout };

  const done = (id: string) =>
    Effect.sync(() => {
      finished.set(name, (finished.get(name) ?? new Set<string>()).add(id));
    });

  /** Each case runs on a new host of the world's seed. */
  const onHost = <A, E>(world: CommitWorld, effect: Effect.Effect<A, E, CodeHost.CommitWriter | R>) =>
    effect.pipe(Effect.provide(subject.host(world.seed)));

  /** Where every branch the world names is, in both repositories, as plain data. */
  const branches = (world: CommitWorld) =>
    Effect.forEach(
      [world.repository, world.fork].flatMap((repository) =>
        Object.values(world.branches).map((branch) => [repository, branch] as const),
      ),
      ([repository, branch]) =>
        Effect.map(subject.branch(repository, branch), (at) => ({
          repository,
          branch,
          at: Option.getOrUndefined(at),
        })),
    );

  /** A write that must fail and move nothing: its outcome, and the branches before and after. */
  const refused = (world: CommitWorld, ask: HostCommit.HostCommit) =>
    onHost(
      world,
      Effect.gen(function* () {
        const before = yield* branches(world);
        const answer = yield* commitOf(ask);
        const after = yield* branches(world);

        return { answer, before, after };
      }),
    );

  /** A write that must make a commit: the answer, where the asked branch is after, what the host holds at the answer, and the branches before and after. */
  const made = (world: CommitWorld, ask: HostCommit.HostCommit) =>
    onHost(
      world,
      Effect.gen(function* () {
        const before = yield* branches(world);
        const answer = yield* commitOf(ask);
        const after = yield* branches(world);
        const at = yield* subject.branch(ask.repository, ask.on.branch);

        const held = Result.isSuccess(answer)
          ? yield* subject.commit(ask.repository, answer.success)
          : Option.none<Held>();

        return { answer, at, held, before, after };
      }),
    );

  const refMoved = (branch: Ref.BranchName) => ({ _tag: "RefMoved", ref: Ref.toRef(branch) });

  /** The branches after a commit: each where it was, but the asked one in the asked repository, which is at the new commit. */
  const movedOnly = (
    before: ReadonlyArray<{
      readonly repository: RepositoryPath;
      readonly branch: Ref.BranchName;
      readonly at: unknown;
    }>,
    ask: HostCommit.HostCommit,
    id: CommitId,
  ) =>
    before.map((each) =>
      each.repository === ask.repository && each.branch === ask.on.branch ? { ...each, at: id } : each,
    );

  /** Checks one made commit whole: its id, the branch, its one parent, its message and its files by the rule. */
  const checkMade = (
    world: CommitWorld,
    label: string,
    ask: HostCommit.HostCommit,
    seen: Effect.Success<ReturnType<typeof made>>,
  ): void => {
    expect(outcome(seen.answer), `${label}: a commit`).toBe("a commit");

    if (Result.isFailure(seen.answer)) {
      return;
    }

    const id = seen.answer.success;
    const held = Option.getOrUndefined(seen.held);
    const { parent } = ask.on;
    const files = parent === world.c1 ? world.files1 : world.files0;

    expect([world.c0, world.c1, world.cf], `${label}: a new id, never a seeded one`).not.toContain(id);
    expect(Option.getOrUndefined(seen.at), `${label}: the branch is at the new commit`).toBe(id);
    expect(held, `${label}: the host holds the new commit`).toBeDefined();
    expect(held?.parents, `${label}: one parent, the one asked`).toEqual([parent]);
    expect(held?.message, `${label}: the message, byte for byte`).toBe(ask.message);
    expect(plainFiles(held?.files ?? new Map()), `${label}: the files the rule gives, modes included`).toEqual(
      plainFiles(expectedFiles(files, ask.changes)),
    );
    expect(seen.after, `${label}: only the asked branch moved, in the asked repository`).toEqual(
      movedOnly(seen.before, ask, id),
    );
  };

  /** Checks one refused write: its failure, and that no branch moved anywhere. */
  const checkRefused = (label: string, seen: Effect.Success<ReturnType<typeof refused>>, failure: unknown): void => {
    expect(outcome(seen.answer), `${label}: the failure`).toEqual(failure);
    expect(seen.after, `${label}: no branch moved in either repository`).toEqual(seen.before);
  };

  describe(`${name}: the host commit laws of a code host adapter`, () => {
    // Plant: give a replaced file 100644 (b); keep an empty folder (d); key branches by name only (o); trim the message (g); give the commit no parent.
    it.effect.prop(
      "H1 a commit: each ask of (a) to (h) answers a new id, the branch is at it, the host holds it with one parent, the ask's message and the files the rule gives, and the other repository's branch is where it was",
      { drawn: commitScene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = commitWorld(drawn);
          expect(reachedCommits(world), "the generator reaches every class").toBe(COMMIT_REACHED);

          for (const { label, ask } of world.commits) {
            checkMade(world, label, ask, yield* made(world, ask));
          }

          yield* done("H1");
        }),
      run,
    );

    // Plant: move the branch when the new commit is a fast-forward of where it is (j); let NewBranch move an existing branch at its parent (l).
    it.effect.prop(
      "H2 the lease: each stale OnBranch and each NewBranch on a branch that exists fails RefMoved naming the branch's ref and moves nothing, and a second write from the same old commit fails so while the branch keeps the first write's commit",
      { drawn: commitScene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = commitWorld(drawn);
          expect(reachedCommits(world), "the generator reaches every class").toBe(COMMIT_REACHED);

          const stale = [
            { label: "(j) the branch is older than the parent", ask: world.asks.staleBack },
            { label: "(j) the branch was removed", ask: world.asks.staleGone },
            ...world.asks.newExisting,
          ];

          for (const { label, ask } of stale) {
            checkRefused(label, yield* refused(world, ask), refMoved(ask.on.branch));
          }

          const twice = yield* onHost(
            world,
            Effect.gen(function* () {
              const first = yield* commitOf(world.asks.a);
              const second = yield* commitOf(world.asks.a);
              const at = yield* subject.branch(world.repository, world.branches.x);

              return { first, second, at };
            }),
          );

          expect(outcome(twice.first), "(j) the first write makes its commit").toBe("a commit");
          expect(outcome(twice.second), "(j) the same ask again: the branch is at a newer commit").toEqual(
            refMoved(world.branches.x),
          );
          expect(Option.getOrUndefined(twice.at), "and the branch keeps the first write's commit").toBe(
            Result.getOrUndefined(twice.first),
          );

          yield* done("H2");
        }),
      run,
    );

    // Plant: make the branch at the parent and not the new commit (k); skip the in-the-way check (m); name the last branch in the way, not the first by
    // UTF-8 bytes (m); order the branches in the way by UTF-16 code units (m).
    it.effect.prop(
      "H3 a new branch: NewBranch on a missing branch makes it at the new commit, whose parent is the one asked, and a branch in the way fails RefInTheWay with its ref and the first branch in the way by UTF-8 bytes, and makes no branch",
      { drawn: commitScene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = commitWorld(drawn);
          expect(reachedCommits(world), "the generator reaches every class").toBe(COMMIT_REACHED);

          checkMade(world, "(k) a new branch", world.asks.newFresh, yield* made(world, world.asks.newFresh));

          for (const { label, ask, other } of world.asks.inTheWay) {
            checkRefused(label, yield* refused(world, ask), {
              _tag: "RefInTheWay",
              ref: Ref.toRef(ask.on.branch),
              other: Ref.toRef(other),
            });
          }

          yield* done("H3");
        }),
      run,
    );

    // Plant: compare paths only, not bytes (i); count "absent" on nothing as a change (e).
    it.effect.prop(
      "H4 no change: the empty edit, a file replaced with its own bytes and absent on nothing alone each fail NoChange, and no branch moved in either repository",
      { drawn: commitScene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = commitWorld(drawn);
          expect(reachedCommits(world), "the generator reaches every class").toBe(COMMIT_REACHED);

          for (const { label, ask } of world.asks.noChange) {
            checkRefused(label, yield* refused(world, ask), { _tag: "NoChange" });
          }

          yield* done("H4");
        }),
      run,
    );

    // Plant: let "absent" remove a folder (p); replace a link (q); refuse a file made a folder (r).
    it.effect.prop(
      "H5 paths refused: a change at a folder or a link, or through a link, fails NotAFile with the path and what it holds, a new file in the way fails PathInTheWay with both paths, a file made a folder is a commit, and nothing moved on a failure",
      { drawn: commitScene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = commitWorld(drawn);
          expect(reachedCommits(world), "the generator reaches every class").toBe(COMMIT_REACHED);

          for (const { label, ask, path, holds } of world.asks.notAFile) {
            checkRefused(label, yield* refused(world, ask), { _tag: "NotAFile", path, holds });
          }

          for (const { label, ask, path, other } of world.asks.pathInTheWay) {
            checkRefused(label, yield* refused(world, ask), { _tag: "PathInTheWay", path, other });
          }

          const folder = world.commits.filter((each) => each.label.startsWith("(r)"));
          expect(folder.length, "the world asks a file made a folder").toBe(1);

          for (const { label, ask } of folder) {
            checkMade(world, label, ask, yield* made(world, ask));
          }

          yield* done("H5");
        }),
      run,
    );

    // Plant: look the parent up in every repository (n).
    it.effect.prop(
      "H6 an unknown parent: a parent held only in the other repository fails NoSuchCommit naming it, and nothing moved",
      { drawn: commitScene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = commitWorld(drawn);
          expect(reachedCommits(world), "the generator reaches every class").toBe(COMMIT_REACHED);

          checkRefused("(n) a commit of the fork only", yield* refused(world, world.asks.unknownParent), {
            _tag: "NoSuchCommit",
            id: world.cf,
          });

          yield* done("H6");
        }),
      run,
    );

    // Plant: check the branch before the edit (s).
    it.effect.prop(
      "H7 which failure: an ask that breaks two rules fails with the earlier one, NoSuchCommit, then NotAFile and PathInTheWay, then NoChange, then RefMoved",
      { drawn: commitScene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = commitWorld(drawn);
          expect(reachedCommits(world), "the generator reaches every class").toBe(COMMIT_REACHED);

          for (const { label, ask, fails } of world.asks.twoRules) {
            const seen = yield* refused(world, ask);

            expect(Result.isFailure(seen.answer) ? seen.answer.failure._tag : "a commit", label).toBe(fails);
            expect(seen.after, `${label}: no branch moved`).toEqual(seen.before);
          }

          yield* done("H7");
        }),
      run,
    );

    // Plant: apply the commit and then fail; keep failing after none; map `HostUnreadable` to `HostUnavailable`.
    it.effect.prop(
      "H8 host failures: HostUnavailable, HostRefused and HostUnreadable set on commit writes fail the write with that error and move nothing, and after none the same ask makes its commit",
      { drawn: commitScene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = commitWorld(drawn);
          expect(reachedCommits(world), "the generator reaches every class").toBe(COMMIT_REACHED);

          for (const trouble of world.troubles) {
            const seen = yield* onHost(
              world,
              Effect.gen(function* () {
                yield* subject.trouble(Option.some(trouble));
                const before = yield* branches(world);
                const failing = yield* commitOf(world.asks.a);
                const between = yield* branches(world);
                yield* subject.trouble(Option.none());
                const again = yield* commitOf(world.asks.a);
                const at = yield* subject.branch(world.repository, world.branches.x);

                return { before, failing, between, again, at };
              }),
            );

            expect(outcome(seen.failing), `${trouble._tag}: the write fails with it`).toEqual({ _tag: trouble._tag });
            expect(seen.between, `${trouble._tag}: nothing moved`).toEqual(seen.before);
            expect(outcome(seen.again), `${trouble._tag}: after none, the same ask makes its commit`).toBe("a commit");
            expect(Option.getOrUndefined(seen.at), `${trouble._tag}: and the branch is at it`).toBe(
              Result.getOrUndefined(seen.again),
            );
          }

          yield* done("H8");
        }),
      run,
    );

    // Plant: answer WriteMayHaveApplied for an ask that fails its own rule (u); keep the commit when applies is false (u).
    it.effect.prop(
      "H9 unclear: an ask that would succeed fails WriteMayHaveApplied and the branch is at the old commit or at one new commit on it, a retry then makes the commit or fails RefMoved so the branch never holds two new commits, and an ask that would fail RefMoved fails RefMoved",
      { drawn: commitScene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = commitWorld(drawn);
          expect(reachedCommits(world), "the generator reaches every class").toBe(COMMIT_REACHED);

          for (const applies of world.unclear) {
            const label = `applies ${applies}`;

            const seen = yield* onHost(
              world,
              Effect.gen(function* () {
                yield* subject.trouble(Option.some({ _tag: "Unclear", applies }));
                const before = yield* branches(world);
                const stale = yield* commitOf(world.asks.staleBack);
                const afterStale = yield* branches(world);
                const unclear = yield* commitOf(world.asks.a);
                const at = Option.getOrUndefined(yield* subject.branch(world.repository, world.branches.x));
                const held = at === undefined ? Option.none<Held>() : yield* subject.commit(world.repository, at);
                yield* subject.trouble(Option.none());
                const retry = yield* commitOf(world.asks.a);
                const last = Option.getOrUndefined(yield* subject.branch(world.repository, world.branches.x));
                const lastHeld =
                  last === undefined ? Option.none<Held>() : yield* subject.commit(world.repository, last);

                return { before, stale, afterStale, unclear, at, held, retry, last, lastHeld };
              }),
            );

            expect(outcome(seen.stale), `${label}: an ask that would fail RefMoved fails RefMoved`).toEqual(
              refMoved(world.branches.back),
            );
            expect(seen.afterStale, `${label}: and moves nothing`).toEqual(seen.before);
            expect(outcome(seen.unclear), `${label}: an ask that would succeed may have applied`).toEqual({
              _tag: "WriteMayHaveApplied",
            });

            if (applies) {
              expect(seen.at, `${label}: the branch is at a new commit`).not.toBe(world.c1);
              expect(Option.getOrUndefined(seen.held)?.parents, `${label}: whose one parent is the old`).toEqual([
                world.c1,
              ]);
              expect(outcome(seen.retry), `${label}: a retry is refused by the lease`).toEqual(
                refMoved(world.branches.x),
              );
              expect(seen.last, `${label}: and the branch keeps the one new commit`).toBe(seen.at);
            } else {
              expect(seen.at, `${label}: the branch is at the old commit`).toBe(world.c1);
              expect(outcome(seen.retry), `${label}: a retry makes the commit`).toBe("a commit");
              expect(seen.last, `${label}: and the branch is at it`).toBe(Result.getOrUndefined(seen.retry));
            }

            expect(
              Option.getOrUndefined(seen.lastHeld)?.parents,
              `${label}: one new commit on the old, never two`,
            ).toEqual([world.c1]);
          }

          yield* done("H9");
        }),
      run,
    );

    // Plant: annotate the message (w); annotate the paths (w); annotate a content as its byte numbers (w); annotate the paths in base64 (w); annotate
    // one more harmless attribute; name the span `codehost.write`; annotate the new commit before the answer, so a failure carries one.
    it.effect.prop(
      "H10 the span: each write ends one span codehost.commit with its repository, branch, parent, whether the branch is new, how many paths, and the new commit only on success, and no span, attribute or event holds a path, a message or file content",
      { drawn: commitScene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = commitWorld(drawn);
          expect(reachedCommits(world), "the generator reaches every class").toBe(COMMIT_REACHED);

          const needles = leakForms(world);

          const cases = [
            { label: "(a) a commit", ask: world.asks.a, trouble: Option.none<Trouble>() },
            { label: "(k) a new branch", ask: world.asks.newFresh, trouble: Option.none<Trouble>() },
            { label: "(j) a stale branch", ask: world.asks.staleBack, trouble: Option.none<Trouble>() },
            ...world.asks.notAFile.map((each) => ({ ...each, trouble: Option.none<Trouble>() })),
            ...world.troubles.map((each) => ({
              label: `(t) ${each._tag}`,
              ask: world.asks.a,
              trouble: Option.some<Trouble>(each),
            })),
          ];

          for (const { label, ask, trouble } of cases) {
            const { answer, spans } = yield* onHost(
              world,
              Effect.andThen(subject.trouble(trouble), traced(commitOf(ask))),
            );

            const named = spans.filter((span) => span.name === "codehost.commit");

            expect(named.length, `${label}: one span codehost.commit`).toBe(1);
            expect(named[0]?.status._tag, `${label}: the span ended`).toBe("Ended");

            const attributes = Object.fromEntries(
              [...(named[0]?.attributes ?? [])].map(([key, value]) => [key, String(value)]),
            );

            expect(attributes["kalfa.codehost.repository"], `${label}: the repository`).toBe(ask.repository);
            expect(attributes["vcs.ref.head.name"], `${label}: the branch`).toBe(ask.on.branch);
            expect(attributes["vcs.ref.base.revision"], `${label}: the parent`).toBe(ask.on.parent);
            expect(attributes["kalfa.codehost.branch.new"], `${label}: whether the branch is new`).toBe(
              String(ask.on._tag === "NewBranch"),
            );
            expect(attributes["kalfa.codehost.changes"], `${label}: how many paths`).toBe(String(ask.changes.size));
            expect(attributes["vcs.ref.head.revision"], `${label}: the new commit, only on success`).toBe(
              Result.getOrUndefined(answer),
            );

            // The span holds these attributes and no other, so nothing else can ride on it in any form.
            expect(Object.keys(attributes).toSorted(), `${label}: exactly the attributes the rule names`).toEqual(
              [...SPAN_KEYS, ...(Result.isSuccess(answer) ? ["vcs.ref.head.revision"] : [])].toSorted(),
            );

            for (const span of spans) {
              for (const shownText of shown(span)) {
                expect(
                  needles.filter((needle) => shownText.includes(needle)),
                  `${label}: no path, message or content in a span, as text, JSON, byte numbers, base64 or hex: ${span.name}`,
                ).toEqual([]);
              }
            }
          }

          yield* done("H10");
        }),
      run,
    );
  });
};

// ---------------------------------------------------------------------------------------------------------
// Comments: W1 to W6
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
export const COMMENT_LAWS: ReadonlyArray<string> = ["W1", "W2", "W3", "W4", "W5", "W6"];

const commentOn = (on: Comment.Target, text: Comment.Text) =>
  Effect.result(CodeHost.CommentWriter.use((writer) => writer.write(Write.Write.comment(on, text))));

type CommentAnswer = Result.Result<Comment.Comment, Errors.HostUnreadable | Errors.WriteError>;

/** What a comment gave, as a law compares it: the word for a comment, or its failure's tag and a refusal's reason. */
const said = (answer: CommentAnswer): string => (Result.isSuccess(answer) ? "a comment" : failureWord(answer.failure));

export const comments = <R>(name: string, subject: CommentSubject<R>, options: SuiteOptions): void => {
  const run = { arbitrary: { runs: options.runs, seed: SEED }, timeout: options.timeout };

  const done = (id: string) =>
    Effect.sync(() => {
      finished.set(name, (finished.get(name) ?? new Set<string>()).add(id));
    });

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
  });
};
