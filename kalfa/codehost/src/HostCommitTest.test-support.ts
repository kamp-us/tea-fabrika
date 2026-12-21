// The host commit laws every code host adapter passes, H1 to H11, run through `CodeHostTest.test-support.ts`'s `hostCommits`. A runner gives a
// `CommitSubject`: how to make a host that holds some commits and branches, how to read a branch and a commit back, how a person moves a branch,
// and how the next commit writes fail. Each law draws a scene, makes the world it describes (every class of the plan's Generators section), puts
// it in a new host for each case and asks the service.
import { describe, expect, it } from "@effect/vitest";
import type { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import { Effect, type Layer, Option, Predicate, Result } from "effect";

import { SEED, shown, traced } from "./CodeHost.test-support.ts";
import * as CodeHost from "./CodeHost.ts";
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
import { MOVES, tampered } from "./Moves.test-support.ts";
import type { RepositoryPath } from "./RepositoryPath.ts";
import * as Write from "./Write.ts";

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
  readonly commit: (
    repository: RepositoryPath,
    id: CommitId,
  ) => Effect.Effect<Option.Option<Held>, never, R>;
  /** A person moves, makes or removes a branch, with no lease. */
  readonly point: (
    repository: RepositoryPath,
    name: Ref.BranchName,
    to: Option.Option<CommitId>,
  ) => Effect.Effect<void, never, R>;
  /** The next commit writes fail with this trouble, or answer again with none. */
  readonly trouble: (trouble: Option.Option<Trouble>) => Effect.Effect<void, never, R>;
}

/** A kind of trouble a subject can make its next commit writes meet. */
export type TroubleKind = Trouble["_tag"];

export interface CommitSuiteOptions {
  /** How many drawn scenes each law checks. */
  readonly runs: number;
  /** The most one law may take, in milliseconds. */
  readonly timeout: number;
  /**
   * The troubles the subject can make, all four when left out. A host that never answers one of them on its own (a local host never
   * refuses a commit for a reason of its own) leaves it out, and H8 to H10 draw the others.
   */
  readonly troubles?: ReadonlyArray<TroubleKind>;
}

/** The ids of the host commit laws every suite holds. */
export const COMMIT_LAWS: ReadonlyArray<string> = [
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "H7",
  "H8",
  "H9",
  "H10",
  "H11",
];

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

const FIELDS = ["id", "path", "holds", "ref", "other", "at"] as const;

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

export const hostCommitSuite = <R>(
  name: string,
  subject: CommitSubject<R>,
  options: CommitSuiteOptions,
  done: (id: string) => Effect.Effect<void>,
): void => {
  const run = { arbitrary: { runs: options.runs, seed: SEED }, timeout: options.timeout };
  const makes = new Set<TroubleKind>(
    options.troubles ?? ["HostUnavailable", "HostRefused", "HostUnreadable", "Unclear"],
  );
  /** The world's definite troubles this subject can make. */
  const troublesOf = (world: CommitWorld) => world.troubles.filter((each) => makes.has(each._tag));
  /** The world's unclear troubles, when this subject can make them. */
  const unclearOf = (world: CommitWorld) => (makes.has("Unclear") ? world.unclear : []);

  /** Each case runs on a new host of the world's seed. */
  const onHost = <A, E>(
    world: CommitWorld,
    effect: Effect.Effect<A, E, CodeHost.CommitWriter | R>,
  ) => effect.pipe(Effect.provide(subject.host(world.seed)));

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

  /** A write that must fail and move nothing: its outcome, the branches before and after, and where the asked branch is after. */
  const refused = (world: CommitWorld, ask: HostCommit.HostCommit) =>
    onHost(
      world,
      Effect.gen(function* () {
        const before = yield* branches(world);
        const answer = yield* commitOf(ask);
        const after = yield* branches(world);
        const at = yield* subject.branch(ask.repository, ask.on.branch);

        return { answer, before, after, at };
      }),
    );

  /** A write that must make a commit, on the host in context: the answer, where the asked branch is after, what the host holds at the answer, and the branches before and after. */
  const madeHere = (world: CommitWorld, ask: HostCommit.HostCommit) =>
    Effect.gen(function* () {
      const before = yield* branches(world);
      const answer = yield* commitOf(ask);
      const after = yield* branches(world);
      const at = yield* subject.branch(ask.repository, ask.on.branch);

      const held = Result.isSuccess(answer)
        ? yield* subject.commit(ask.repository, answer.success)
        : Option.none<Held>();

      return { answer, at, held, before, after };
    });

  /** `madeHere` on a new host of the world's seed. */
  const made = (world: CommitWorld, ask: HostCommit.HostCommit) =>
    onHost(world, madeHere(world, ask));

  /** A refused lease: the branch's ref, and where the test reads the branch, none when it is gone. */
  const refMoved = (branch: Ref.BranchName, at: Option.Option<CommitId>) => ({
    _tag: "RefMoved",
    ref: Ref.toRef(branch),
    at,
  });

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
      each.repository === ask.repository && each.branch === ask.on.branch
        ? { ...each, at: id }
        : each,
    );

  /** Checks one made commit whole: its id, the branch, its one parent, its message and its files by the rule. */
  const checkMade = (
    world: CommitWorld,
    label: string,
    ask: HostCommit.HostCommit,
    seen: Effect.Success<ReturnType<typeof madeHere>>,
  ): void => {
    expect(outcome(seen.answer), `${label}: a commit`).toBe("a commit");

    if (Result.isFailure(seen.answer)) {
      return;
    }

    const id = seen.answer.success;
    const held = Option.getOrUndefined(seen.held);
    const { parent } = ask.on;
    const files = parent === world.c1 ? world.files1 : world.files0;

    expect([world.c0, world.c1, world.cf], `${label}: a new id, never a seeded one`).not.toContain(
      id,
    );
    expect(Option.getOrUndefined(seen.at), `${label}: the branch is at the new commit`).toBe(id);
    expect(held, `${label}: the host holds the new commit`).toBeDefined();
    expect(held?.parents, `${label}: one parent, the one asked`).toEqual([parent]);
    expect(held?.message, `${label}: the message, byte for byte`).toBe(ask.message);
    expect(
      plainFiles(held?.files ?? new Map()),
      `${label}: the files the rule gives, modes included`,
    ).toEqual(plainFiles(expectedFiles(files, ask.changes)));
    expect(seen.after, `${label}: only the asked branch moved, in the asked repository`).toEqual(
      movedOnly(seen.before, ask, id),
    );
  };

  /** Checks one refused write: its failure, and that no branch moved anywhere. */
  const checkRefused = (
    label: string,
    seen: Effect.Success<ReturnType<typeof refused>>,
    failure: unknown,
  ): void => {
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

    // Plant: move the branch when the new commit is a fast-forward of where it is (j); let NewBranch move an existing branch at its parent (l);
    // answer `at` from the ask's parent, or none always.
    it.effect.prop(
      "H2 the lease: each stale OnBranch and each NewBranch on a branch that exists fails RefMoved naming the branch's ref and where the branch is, none when it is gone, and moves nothing, and a second write from the same old commit fails so, at the first write's commit, while the branch keeps it",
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
            const seen = yield* refused(world, ask);
            checkRefused(label, seen, refMoved(ask.on.branch, seen.at));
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
          expect(
            outcome(twice.second),
            "(j) the same ask again: the branch is at a newer commit, the first write's",
          ).toEqual(
            refMoved(world.branches.x, Option.fromNullishOr(Result.getOrUndefined(twice.first))),
          );
          expect(
            Option.getOrUndefined(twice.at),
            "and the branch keeps the first write's commit",
          ).toBe(Result.getOrUndefined(twice.first));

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

          checkMade(
            world,
            "(k) a new branch",
            world.asks.newFresh,
            yield* made(world, world.asks.newFresh),
          );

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

          checkRefused(
            "(n) a commit of the fork only",
            yield* refused(world, world.asks.unknownParent),
            {
              _tag: "NoSuchCommit",
              id: world.cf,
            },
          );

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

            expect(
              Result.isFailure(seen.answer) ? seen.answer.failure._tag : "a commit",
              label,
            ).toBe(fails);
            expect(seen.after, `${label}: no branch moved`).toEqual(seen.before);
          }

          yield* done("H7");
        }),
      run,
    );

    // Plant: apply the commit and then fail; keep failing after none; map `HostUnreadable` to `HostUnavailable`.
    it.effect.prop(
      "H8 host failures: each of HostUnavailable, HostRefused and HostUnreadable the subject can make, set on commit writes, fails the write with that error and moves nothing, and after none the same ask makes its commit",
      { drawn: commitScene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = commitWorld(drawn);
          expect(reachedCommits(world), "the generator reaches every class").toBe(COMMIT_REACHED);

          for (const trouble of troublesOf(world)) {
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

            expect(outcome(seen.failing), `${trouble._tag}: the write fails with it`).toEqual({
              _tag: trouble._tag,
            });
            expect(seen.between, `${trouble._tag}: nothing moved`).toEqual(seen.before);
            expect(
              outcome(seen.again),
              `${trouble._tag}: after none, the same ask makes its commit`,
            ).toBe("a commit");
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

          for (const applies of unclearOf(world)) {
            const label = `applies ${applies}`;

            const seen = yield* onHost(
              world,
              Effect.gen(function* () {
                yield* subject.trouble(Option.some({ _tag: "Unclear", applies }));
                const before = yield* branches(world);
                const stale = yield* commitOf(world.asks.staleBack);
                const afterStale = yield* branches(world);
                const backAt = yield* subject.branch(world.repository, world.branches.back);
                const unclear = yield* commitOf(world.asks.a);
                const at = Option.getOrUndefined(
                  yield* subject.branch(world.repository, world.branches.x),
                );
                const held =
                  at === undefined
                    ? Option.none<Held>()
                    : yield* subject.commit(world.repository, at);
                yield* subject.trouble(Option.none());
                const retry = yield* commitOf(world.asks.a);
                const last = Option.getOrUndefined(
                  yield* subject.branch(world.repository, world.branches.x),
                );
                const lastHeld =
                  last === undefined
                    ? Option.none<Held>()
                    : yield* subject.commit(world.repository, last);

                return {
                  before,
                  stale,
                  afterStale,
                  backAt,
                  unclear,
                  at,
                  held,
                  retry,
                  last,
                  lastHeld,
                };
              }),
            );

            expect(
              outcome(seen.stale),
              `${label}: an ask that would fail RefMoved fails RefMoved`,
            ).toEqual(refMoved(world.branches.back, seen.backAt));
            expect(seen.afterStale, `${label}: and moves nothing`).toEqual(seen.before);
            expect(
              outcome(seen.unclear),
              `${label}: an ask that would succeed may have applied`,
            ).toEqual({
              _tag: "WriteMayHaveApplied",
            });

            if (applies) {
              expect(seen.at, `${label}: the branch is at a new commit`).not.toBe(world.c1);
              expect(
                Option.getOrUndefined(seen.held)?.parents,
                `${label}: whose one parent is the old`,
              ).toEqual([world.c1]);
              expect(outcome(seen.retry), `${label}: a retry is refused by the lease`).toEqual(
                refMoved(world.branches.x, Option.fromNullishOr(seen.at)),
              );
              expect(seen.last, `${label}: and the branch keeps the one new commit`).toBe(seen.at);
            } else {
              expect(seen.at, `${label}: the branch is at the old commit`).toBe(world.c1);
              expect(outcome(seen.retry), `${label}: a retry makes the commit`).toBe("a commit");
              expect(seen.last, `${label}: and the branch is at it`).toBe(
                Result.getOrUndefined(seen.retry),
              );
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
            {
              label: "(k) a new branch",
              ask: world.asks.newFresh,
              trouble: Option.none<Trouble>(),
            },
            {
              label: "(j) a stale branch",
              ask: world.asks.staleBack,
              trouble: Option.none<Trouble>(),
            },
            ...world.asks.notAFile.map((each) => ({ ...each, trouble: Option.none<Trouble>() })),
            ...troublesOf(world).map((each) => ({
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

            expect(attributes["kalfa.codehost.repository"], `${label}: the repository`).toBe(
              ask.repository,
            );
            expect(attributes["vcs.ref.head.name"], `${label}: the branch`).toBe(ask.on.branch);
            expect(attributes["vcs.ref.base.revision"], `${label}: the parent`).toBe(ask.on.parent);
            expect(
              attributes["kalfa.codehost.branch.new"],
              `${label}: whether the branch is new`,
            ).toBe(String(ask.on._tag === "NewBranch"));
            expect(attributes["kalfa.codehost.changes"], `${label}: how many paths`).toBe(
              String(ask.changes.size),
            );
            expect(
              attributes["vcs.ref.head.revision"],
              `${label}: the new commit, only on success`,
            ).toBe(Result.getOrUndefined(answer));

            // The span holds these attributes and no other, so nothing else can ride on it in any form.
            expect(
              Object.keys(attributes).toSorted(),
              `${label}: exactly the attributes the rule names`,
            ).toEqual(
              [
                ...SPAN_KEYS,
                ...(Result.isSuccess(answer) ? ["vcs.ref.head.revision"] : []),
              ].toSorted(),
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

    // Plant: hand out `{ ...writerOf("commit", ...) }` in the adapter (every move red); `Object.seal` in place of `Object.freeze` in `writerOf`;
    // hand out a frozen stand-in that answers the ask's parent and writes nothing (the freeze checks green, "a new id" red).
    it.effect.prop(
      "H11 the commit writer is frozen: on a new host of the world, each move a program could make on the host's commit writer is refused and leaves every key, its value and its prototype as they were, and each ask H1 makes still makes its commit after it, as H1 says",
      { drawn: commitScene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = commitWorld(drawn);
          expect(reachedCommits(world), "the generator reaches every class").toBe(COMMIT_REACHED);

          // A forger's writer answers as a host would, and asks the host nothing.
          const forged = { write: () => Effect.succeed(world.c0) };

          // Every ask meets every move, each on a new host, so no class of ask is left out of a move.
          for (const move of MOVES) {
            for (const { label, ask } of world.commits) {
              yield* onHost(
                world,
                Effect.gen(function* () {
                  const writer = yield* CodeHost.CommitWriter;

                  yield* tampered(
                    `(o8) ${name} commit writer, ${label}`,
                    writer,
                    forged,
                    move,
                    Effect.map(madeHere(world, ask), (seen) =>
                      checkMade(world, `(o8) ${label}, ${move.label}`, ask, seen),
                    ),
                  );
                }),
              );
            }
          }

          yield* done("H11");
        }),
      run,
    );
  });
};
