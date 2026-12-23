// The local host's laws, L1 to L8, L10, L11 and L15, on stand-ins: memory repositories for Git and `node:sqlite` in memory for the store. L9, with real Git
// and a real file in separate processes, is `LocalHost.integration.test.ts`.
import { describe, expect, it } from "@effect/vitest";
import { Setting, SettingGroup } from "@kalfa/config";
import type { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import {
  Arbitrary,
  ConfigProvider,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Layer,
  Option,
  Path,
  Predicate,
  Result,
  Schema,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

import * as ChangeRequest from "../ChangeRequest.ts";
import * as ChangeRequests from "../ChangeRequests.ts";
import * as Check from "../Check.ts";
import {
  accountId,
  between,
  failureWord,
  finished,
  SEED,
  turns,
  withMost,
} from "../CodeHost.test-support.ts";
import * as CodeHost from "../CodeHost.ts";
import {
  COMMIT_LAWS,
  hostCommits,
  lawsRun,
  POST_CHECK_LAWS,
  postChecks,
} from "../CodeHostTest.test-support.ts";
import type * as Errors from "../Errors.ts";
import { HostUnavailable } from "../Errors.ts";
import { HostAccount } from "../HostAccount.ts";
import type { Seed } from "../HostCommit.test-support.ts";
import * as HostCommit from "../HostCommit.ts";
import { noted, plainNoted, postCheckScene, summaryText } from "../PostCheck.test-support.ts";
import { Read } from "../Read.ts";
import type { RepositoryPath } from "../RepositoryPath.ts";
import * as Review from "../Review.ts";
import { plainChecks } from "../ReviewCheck.test-support.ts";
import { Write } from "../Write.ts";
import {
  type ChangeWorld,
  changeScene,
  changeWorld,
  EDITS,
  reachedChanges,
} from "./Change.test-support.ts";
import * as Local from "./index.ts";
import {
  allRefs,
  bot,
  branchAt,
  byBot,
  changeRow,
  commitIn,
  host,
  localSettings,
  newRequest,
  hostAndWorld,
  pointBranch,
  setRawRef,
  setRefs,
  snapshot,
  sql,
  storedChecks,
  World,
  world as worldOf,
} from "./LocalHost.test-support.ts";

// As many drawn scenes as every other suite of this package: its tests read no depth setting.
const runs = 100;
const run = { arbitrary: { runs, seed: SEED }, timeout: 120_000 };
const settings = localSettings(withMost(1000));

// ---------------------------------------------------------------------------------------------------------
// L1 and L2: the shared laws every host passes
// ---------------------------------------------------------------------------------------------------------

// L1. Plant: move the ref before the edit check; map `moveRef`'s `TimedOut` to `HostUnavailable`; record a patch set before the lease holds.
hostCommits(
  "local",
  {
    host: (seed) => hostAndWorld(seed, settings),
    branch: branchAt,
    commit: commitIn,
    point: pointBranch,
    trouble: (trouble) => World.use((held) => held.hook({ trouble })),
  },
  {
    runs,
    timeout: 120_000,
    // The local host never refuses a commit for a reason of its own.
    troubles: ["HostUnavailable", "HostUnreadable", "Unclear"],
  },
);

it("L1 scenario: the local host ran every host commit law", () => {
  expect(lawsRun("local")).toEqual(COMMIT_LAWS.toSorted());
});

/** A post check seed as a host commit seed: each repository holds its commits, with no files and no parents. */
const postSeed = (
  seed: ReadonlyArray<{ readonly repository: RepositoryPath; readonly commit: CommitId }>,
): Seed => ({
  repositories: [...new Set(seed.map((each) => each.repository))].map((repository) => ({
    repository,
    commits: seed
      .filter((each) => each.repository === repository)
      .map((each) => ({ id: each.commit, parents: [], message: "seed\n", files: new Map() })),
    branches: [],
  })),
});

// L2. Plant: key checks by commit alone, so another repository's check leaks; append a row instead of replacing the one of its name.
postChecks(
  "local post checks",
  {
    host: (seed, values) => hostAndWorld(postSeed(seed), localSettings(values)),
    stored: storedChecks,
    trouble: (trouble) => World.use((held) => held.hook({ storeFailing: Option.isSome(trouble) })),
    childSpans: (path) => [
      { name: "git.readCommit", parent: 0, attributes: {} },
      ...(path === "missing" ? [] : [{ name: "codehost.local.store", parent: 0, attributes: {} }]),
    ],
  },
  {
    runs,
    timeout: 120_000,
    // A post is one SQLite transaction, all or nothing, and the host never refuses one for a reason of its own.
    troubles: ["HostUnavailable"],
  },
);

it("L2 scenario: the local host ran every post check law", () => {
  expect(lawsRun("local post checks")).toEqual([...POST_CHECK_LAWS]);
});

// L2 for the rows of before a check had a summary (V1 of ticket 3842). Plant: ask every stored check for a summary.
it.effect.prop(
  "L2 a check saved before summaries still reads, takes a summary that a fresh layer reads whole, and is saved in the old form again without one",
  { world: postCheckScene, text: summaryText },
  ({ world: { repository, head, name, seed }, text }) =>
    Effect.gen(function* () {
      const old = JSON.stringify({ repository, commit: head, check: { name, state: "Failed" } });
      const row = Effect.map(snapshot, ({ rows }) => rows["checks"]?.map((each) => each["row"]));
      const seen = Effect.map(read(Read.checks(repository, head)), ({ checks }) =>
        plainChecks(checks),
      ).pipe(Effect.provide(host(settings)));
      const post = (summary?: string) =>
        Check.postCheck(repository, head, noted(name, "Failed", summary)).pipe(
          Effect.provide(host(settings)),
        );
      // The first layer makes the tables.
      expect(yield* seen).toEqual([]);
      yield* sql(
        "INSERT INTO checks(repository, revision, name, row) VALUES(?, ?, ?, ?)",
        repository,
        head,
        name,
        old,
      );
      expect(yield* seen).toEqual([plainNoted(name, "Failed")]);
      yield* post(text);
      expect(yield* seen).toEqual([plainNoted(name, "Failed", text)]);
      yield* post();
      expect(yield* seen).toEqual([plainNoted(name, "Failed")]);
      expect(yield* row).toEqual([old]);
    }).pipe(Effect.provide(worldOf(postSeed(seed)))),
  run,
);

// ---------------------------------------------------------------------------------------------------------
// Steps every change law takes
// ---------------------------------------------------------------------------------------------------------

const commitOf = (ask: HostCommit.HostCommit) =>
  Effect.result(CodeHost.CommitWriter.use((writer) => writer.write(Write.commit(ask))));

const ask = (
  world: ChangeWorld,
  on: HostCommit.OnBranch | HostCommit.NewBranch,
  changes: HostCommit.HostCommit["changes"],
  repository: RepositoryPath = world.repository,
) =>
  new HostCommit.HostCommit({
    repository,
    on,
    changes,
    // A commit message holds no NUL, so the drawn title gives it everything else.
    message: `change ${world.title.replaceAll("\0", "")}\n`,
  });

/** Makes the drawn commits on a new source branch from the base, each on the one before, and answers them oldest first. */
const commitsOn = (
  world: ChangeWorld,
  source: Ref.BranchName,
  edits: ReadonlyArray<(typeof EDITS)[number]> = world.scene.edits,
  from = 0,
) =>
  Effect.gen(function* () {
    const made: Array<CommitId> = [];

    for (const [index, kind] of edits.entries()) {
      const parent = made.at(-1);
      const on =
        parent === undefined
          ? new HostCommit.NewBranch({ branch: source, parent: world.base })
          : new HostCommit.OnBranch({ branch: source, parent });
      made.push(Result.getOrThrow(yield* commitOf(ask(world, on, world.edit(from + index, kind)))));
    }

    return made;
  });

/** One more commit on a branch where the test reads it now. */
const commitOnHead = (world: ChangeWorld, source: Ref.BranchName, n: number) =>
  Effect.gen(function* () {
    const head = yield* branchAt(world.repository, source);
    const on = Option.match(head, {
      onNone: () => new HostCommit.NewBranch({ branch: source, parent: world.base }),
      onSome: (parent) => new HostCommit.OnBranch({ branch: source, parent }),
    });

    return yield* commitOf(ask(world, on, world.edit(n, "new file")));
  });

const openAsk = (
  world: ChangeWorld,
  source: Ref.BranchName,
  options: { readonly repository?: RepositoryPath; readonly target?: Ref.BranchName } = {},
) =>
  new ChangeRequest.OpenAsk({
    source: { repository: options.repository ?? world.repository, name: source },
    target: options.target ?? world.target,
    title: world.title,
    description: world.description,
    draft: world.scene.draft,
  });

const open = (
  world: ChangeWorld,
  source: Ref.BranchName,
  options?: Parameters<typeof openAsk>[2],
) => Effect.result(ChangeRequests.open(world.repository, openAsk(world, source, options)));

const read = <A>(question: Read<A>) => CodeHost.CodeHost.use((codehost) => codehost.get(question));

const patchSets = (id: ChangeRequest.ChangeRequestId) =>
  Local.PatchSets.use((sets) => sets.read(id));

/** Patch sets as plain data: number and commit. */
const plainSets = (sets: Option.Option<ReadonlyArray<Local.PatchSet>>) =>
  Option.map(sets, (each) => each.map(({ number, commit }) => ({ set: number, commit })));

const tagOf = (answer: Result.Result<unknown, { readonly _tag: string }>) =>
  Result.isSuccess(answer) ? "answered" : answer.failure._tag;

const FIELDS = ["path", "holds", "ref", "at"] as const;

/** A failure as plain data: its tag and the fields a law reads, or the word for a commit. */
const outcome = (answer: Result.Result<unknown, object & { readonly _tag: string }>): unknown =>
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

const everything = new ChangeRequest.Filter({});

/** How an open is cut off: its process dies, and the source opens again as it was or with one more commit, or its branch is deleted. */
const CUTS = ["killed", "killed, then a new commit", "branch deleted"] as const;

// ---------------------------------------------------------------------------------------------------------
// L3: open
// ---------------------------------------------------------------------------------------------------------

describe("local host: change requests", () => {
  // L3. Plant: number patch sets per repository; record the first commit; open a
  // fork source.
  it.effect.prop(
    "L3 open records patch set 1 at the source's newest commit, and Git's walk from it excluding the base is the made commits in order; a second open of one source is AlreadyOpen, also when two race; two opens of two sources at once both open; a fork source or a missing branch writes nothing",
    { drawn: changeScene },
    ({ drawn }) =>
      Effect.gen(function* () {
        const world = changeWorld(drawn);
        expect(reachedChanges(world), "the generator reaches every class").toBe("");
        const held = yield* World;
        const git = held.repositories.get(world.repository)?.repository;

        if (git === undefined) {
          return yield* Effect.die("the world holds its repository");
        }

        const made = yield* commitsOn(world, world.source);
        const last = made.at(-1);
        const opened = Result.getOrThrow(yield* open(world, world.source));

        expect(opened._tag, "Draft when asked, else Open").toBe(drawn.draft ? "Draft" : "Open");
        expect(opened.newest, "the newest commit is the last one made").toBe(last);
        expect(opened.id.number, "the first change request is number 1").toBe(1);
        expect(opened.title, "the title, exactly").toBe(world.title);
        expect(opened.description, "the description, exactly").toBe(world.description);
        expect(opened.author, "opened by the host's writer").toEqual(byBot);
        expect(Option.getOrUndefined(opened.source.repository)).toBe(world.repository);
        expect(plainSets(yield* patchSets(opened.id)), "patch set 1 at the newest commit").toEqual(
          Option.some([{ set: 1, commit: last }]),
        );
        expect(yield* setRefs(opened.id), "the one ref of patch set 1").toEqual([
          { set: 1, commit: last },
        ]);

        const walked = yield* git.walk({ include: [last ?? world.base], exclude: [world.base] });
        expect(
          walked.map((each) => each.id),
          "the commits that produced patch set 1, in order",
        ).toEqual(made);

        expect(
          Option.getOrUndefined(yield* read(Read.changeRequest(opened.id))),
          "the read answers what open did",
        ).toEqual(opened);

        // A second change in the same repository numbers its own patch sets from 1.
        const [other] = yield* commitsOn(world, world.second, ["new file"], 10);
        const second = Result.getOrThrow(yield* open(world, world.second));
        expect(second.id.number, "the next number").toBe(2);
        expect(plainSets(yield* patchSets(second.id)), "its own patch set 1").toEqual(
          Option.some([{ set: 1, commit: other }]),
        );
        expect(
          (yield* read(Read.changeRequests(world.repository, everything))).map(
            (each) => each.id.number,
          ),
        ).toEqual([1, 2]);

        // Opening the same source again writes nothing.
        const before = yield* snapshot;
        expect(tagOf(yield* open(world, world.source)), "a second open").toBe("AlreadyOpen");
        expect(yield* snapshot, "a second open writes nothing").toEqual(before);

        // A fork source, a missing source and a missing target write nothing.
        for (const [label, options, source, failure] of [
          ["a fork source", { repository: world.fork }, world.source, "HostRefused"],
          ["a missing source", {}, world.missing, "NoSuchBranch"],
          ["a missing target", { target: world.missing }, world.source, "NoSuchBranch"],
        ] as const) {
          const answer = yield* open(world, source, options);
          expect(tagOf(answer), label).toBe(failure);

          if (Result.isFailure(answer) && answer.failure._tag === "HostRefused") {
            expect(answer.failure.reason, label).toBe("denied");
          }

          expect(yield* snapshot, `${label}: nothing written`).toEqual(before);
        }

        // Races: every repository call lets the other fiber run first.
        const [racer, left, right] = world.racers;
        yield* commitsOn(world, racer, ["new file"], 20);
        yield* commitsOn(world, left, ["new file"], 30);
        yield* commitsOn(world, right, ["new file"], 40);
        yield* held.hook({ turns: true });

        const same = yield* Effect.all([open(world, racer), open(world, racer)], {
          concurrency: "unbounded",
        });
        expect(same.map(tagOf).toSorted(), "two opens of one source: one opens").toEqual([
          "AlreadyOpen",
          "answered",
        ]);

        const two = yield* Effect.all([open(world, left), open(world, right)], {
          concurrency: "unbounded",
        });
        expect(two.map(tagOf), "two opens of two sources: both open").toEqual([
          "answered",
          "answered",
        ]);
        expect(
          two
            .flatMap((each) => (Result.isSuccess(each) ? [each.success.id.number] : []))
            .toSorted(),
          "each its own number",
        ).toEqual([4, 5]);

        for (const each of [...same, ...two]) {
          if (Result.isSuccess(each)) {
            expect(
              plainSets(yield* patchSets(each.success.id)),
              "each its own patch set 1",
            ).toEqual(Option.some([{ set: 1, commit: each.success.newest }]));
          }
        }
      }).pipe(Effect.provide(hostAndWorld(changeWorld(drawn).seed, settings))),
    run,
  );

  // L4. Plant: catch up before the lease; answer `at` from the ask.
  it.effect.prop(
    "L4 a wrong expected parent on a change's source leaves the branch, every patch set ref and every row as they were and answers RefMoved at the actual head, and of two writes from one parent exactly one wins, the other told the winner's commit",
    { drawn: changeScene },
    ({ drawn }) =>
      Effect.gen(function* () {
        const world = changeWorld(drawn);
        expect(reachedChanges(world), "the generator reaches every class").toBe("");
        const held = yield* World;
        const made = yield* commitsOn(world, world.source);
        const last = made.at(-1) ?? world.base;
        const opened = Result.getOrThrow(yield* open(world, world.source));

        // A person moves the branch back to the base with plain Git, and no read has recorded it.
        yield* pointBranch(world.repository, world.source, Option.some(world.base));
        const before = yield* snapshot;
        const ref = Ref.toRef(world.source);
        const refused = { _tag: "RefMoved", ref, at: Option.some(world.base) };

        for (const [label, on] of [
          ["a stale parent", new HostCommit.OnBranch({ branch: world.source, parent: last })],
          [
            "a new branch that exists",
            new HostCommit.NewBranch({ branch: world.source, parent: last }),
          ],
        ] as const) {
          const answer = yield* commitOf(ask(world, on, world.edit(50, "new file")));
          expect(outcome(answer), `${label}: refused, at the actual head`).toEqual(refused);
          expect(yield* snapshot, `${label}: nothing moved and no row changed`).toEqual(before);
        }

        // Two writers from the head at once: Git's lease lets one through.
        yield* held.hook({ turns: true });
        const raced = yield* Effect.all(
          [60, 61].map((n) =>
            commitOf(
              ask(
                world,
                new HostCommit.OnBranch({ branch: world.source, parent: world.base }),
                world.edit(n, "new file"),
              ),
            ),
          ),
          { concurrency: "unbounded" },
        );
        const winners = raced.filter(Result.isSuccess);
        expect(winners.length, "exactly one of two writes from one parent wins").toBe(1);
        const winner = winners[0]?.success;

        for (const lost of raced.filter(Result.isFailure)) {
          expect(outcome(lost), "the other is told where the branch is").toEqual({
            _tag: "RefMoved",
            ref,
            at: Option.fromNullishOr(winner),
          });
        }

        expect(Option.getOrUndefined(yield* branchAt(world.repository, world.source))).toBe(winner);
        expect(
          (yield* setRefs(opened.id)).at(-1)?.commit,
          "the winner's commit is the current patch set",
        ).toBe(winner);
      }).pipe(Effect.provide(hostAndWorld(changeWorld(drawn).seed, settings))),
    run,
  );

  // L5. Plant: read the head before the last set (the stale reader records out of order); skip the catch-up after the host's own commit;
  // create the set ref over one that is there (no lease of none); record the writer's commit instead of reading the head again.
  it.effect.prop(
    "L5 recorded patch sets are the heads seen, in true time order: numbered from 1 with no gap, no two in a row equal, each after the one before in the branch's history; a host commit that is still the head at its catch-up is recorded, an outside move is recorded by the next read, and the current set is where the branch is, a read paused between its two reads and a host commit's catch-up paused while a person moves the branch included",
    { drawn: changeScene },
    ({ drawn }) =>
      Effect.gen(function* () {
        const world = changeWorld(drawn);
        expect(reachedChanges(world), "the generator reaches every class").toBe("");
        const held = yield* World;
        const made = yield* commitsOn(world, world.source);
        const opened = Result.getOrThrow(yield* open(world, world.source));
        const id = opened.id;
        // Every commit the branch was at, in the order it was there.
        const history: Array<CommitId> = [...made];
        const known: Array<CommitId> = [world.base, ...made];
        let n = 100;

        const recorded = setRefs(id);

        /** The sets are numbered from 1, no two in a row are equal, and each comes after the one before in the history. */
        const checkOrder = (label: string) =>
          Effect.gen(function* () {
            const sets = yield* recorded;
            expect(
              sets.map((each) => each.set),
              `${label}: numbered from 1, no gap`,
            ).toEqual(sets.map((_, index) => index + 1));
            expect(
              sets.some((each, index) => index > 0 && sets[index - 1]?.commit === each.commit),
              `${label}: no two in a row are equal`,
            ).toBe(false);
            let at = 0;

            for (const each of sets) {
              const found = history.indexOf(each.commit, at);
              expect(
                found,
                `${label}: set ${each.set} is a head seen after the one before`,
              ).not.toBe(-1);
              at = found + 1;
            }

            return sets;
          });

        const hostCommit = Effect.gen(function* () {
          n += 1;
          const answer = yield* commitOnHead(world, world.source, n);
          const commit = Result.getOrThrow(answer);
          history.push(commit);
          known.push(commit);

          return commit;
        });

        for (const [move, pick] of drawn.moves) {
          const label = `${move} ${pick}`;

          switch (move) {
            case "commit": {
              const commit = yield* hostCommit;
              const sets = yield* checkOrder(label);
              expect(sets.at(-1)?.commit, `${label}: the host's own move is recorded`).toBe(commit);
              break;
            }
            case "outside": {
              const to = known[pick % known.length] ?? world.base;
              yield* pointBranch(world.repository, world.source, Option.some(to));
              history.push(to);
              yield* checkOrder(label);
              break;
            }
            case "delete": {
              yield* pointBranch(world.repository, world.source, Option.none());
              yield* checkOrder(label);
              break;
            }
            case "read": {
              const sets = yield* patchSets(id);
              const head = yield* branchAt(world.repository, world.source);
              const stored = yield* checkOrder(label);
              expect(plainSets(sets), `${label}: the read answers the refs`).toEqual(
                Option.some(stored),
              );

              if (Option.isSome(head)) {
                expect(
                  stored.at(-1)?.commit,
                  `${label}: an outside move is recorded by the read`,
                ).toBe(head.value);
              }

              break;
            }
            case "stale": {
              const pause = {
                paused: yield* Deferred.make<void>(),
                resume: yield* Deferred.make<void>(),
              };
              yield* held.hook({ pause: Option.some(pause) });
              const reader = yield* Effect.forkChild(patchSets(id));
              yield* Deferred.await(pause.paused);
              yield* hostCommit;
              const commit = yield* hostCommit;
              yield* Deferred.succeed(pause.resume, undefined);
              yield* Fiber.join(reader);
              const sets = yield* checkOrder(label);
              expect(sets.at(-1)?.commit, `${label}: the newest head is the current set`).toBe(
                commit,
              );
              break;
            }
            case "stale commit": {
              const pause = {
                paused: yield* Deferred.make<void>(),
                resume: yield* Deferred.make<void>(),
              };
              yield* held.hook({ pause: Option.some(pause) });
              n += 1;
              // The host's write moves the branch, and its catch-up stops after reading the sets.
              const writer = yield* Effect.forkChild(commitOnHead(world, world.source, n));
              yield* Deferred.await(pause.paused);
              const written = Option.getOrThrow(yield* branchAt(world.repository, world.source));
              history.push(written);
              known.push(written);
              // A person points the branch elsewhere, at a commit that is not the last set, and a read records it.
              const last = (yield* recorded).at(-1)?.commit;
              const choices = known.filter((each) => each !== written && each !== last);
              const to = choices[pick % choices.length] ?? world.base;
              yield* pointBranch(world.repository, world.source, Option.some(to));
              history.push(to);
              yield* patchSets(id);
              yield* Deferred.succeed(pause.resume, undefined);
              expect(
                Result.getOrUndefined(yield* Fiber.join(writer)),
                `${label}: the write landed`,
              ).toBe(written);
              const sets = yield* checkOrder(label);
              expect(
                sets.at(-1)?.commit,
                `${label}: the current set is where the branch is, not the commit the host wrote`,
              ).toBe(to);
              break;
            }
          }
        }

        yield* checkOrder("at the end");
        expect(Option.getOrUndefined(yield* read(Read.changeRequest(id)))?.newest).toBe(
          (yield* recorded).at(-1)?.commit,
        );
      }).pipe(Effect.provide(hostAndWorld(changeWorld(drawn).seed, settings))),
    run,
  );

  // The change whose open was cut off. Plant: save the row before patch set 1 is recorded.
  it.effect.prop(
    "an open whose source branch is deleted before patch set 1 is recorded leaves every other change readable",
    { drawn: changeScene },
    ({ drawn }) =>
      Effect.gen(function* () {
        const world = changeWorld(drawn);
        const held = yield* World;
        yield* commitsOn(world, world.second, ["new file"], 10);
        const healthy = Result.getOrThrow(yield* open(world, world.second));
        yield* commitsOn(world, world.source, ["new file"]);

        const pause = {
          paused: yield* Deferred.make<void>(),
          resume: yield* Deferred.make<void>(),
        };
        yield* held.hook({ pause: Option.some(pause) });
        const opening = yield* Effect.forkChild(open(world, world.source));
        yield* Deferred.await(pause.paused);
        // The open has read the source's head. A person deletes the branch before the open records it.
        yield* pointBranch(world.repository, world.source, Option.none());
        yield* Deferred.succeed(pause.resume, undefined);
        const opened = yield* Fiber.join(opening);

        const listed = yield* Effect.result(
          read(Read.changeRequests(world.repository, everything)),
        );
        expect(tagOf(listed), `the list, after the open answered ${tagOf(opened)}`).toBe(
          "answered",
        );
        expect(
          Result.getOrThrow(listed).some((each) => each.id.number === healthy.id.number),
          "the other change is listed",
        ).toBe(true);
      }).pipe(Effect.provide(hostAndWorld(changeWorld(drawn).seed, settings))),
    run,
  );

  // Plant: save the row before patch set 1 is recorded; take a ref that is there at another commit as patch set 1; never take one that is there.
  it.effect.prop(
    "an open cut off after any of its Git calls, killed or with its source branch deleted under it, leaves no change or one that reads with the commit the open checked; every other change is listed and found, another source opens, and the same source opens again, at the same commit or a new one, as one live change with only its own patch sets",
    { drawn: changeScene, cut: Arbitrary.schema(Schema.Literals(CUTS)) },
    ({ drawn, cut }) =>
      Effect.gen(function* () {
        const world = changeWorld(drawn);
        const killed = cut !== "branch deleted";
        const moved = cut === "killed, then a new commit";

        /** Cuts one open after its n-th Git call, and says whether the open made that many. The row is saved between the third and the fourth. */
        const cutAt = (after: number) =>
          Effect.gen(function* () {
            const label = `${cut} after Git call ${after}`;
            const held = yield* World;
            const pause = {
              paused: yield* Deferred.make<void>(),
              resume: yield* Deferred.make<void>(),
            };
            const { healthy, checked, opened, stopped } = yield* Effect.gen(function* () {
              yield* commitsOn(world, world.second, ["new file"], 10);
              const other = Result.getOrThrow(yield* open(world, world.second));
              const [commit = world.base] = yield* commitsOn(world, world.source, ["new file"]);
              // The cut counts from here.
              yield* held.calls;
              yield* held.hook({
                cut: Option.some({
                  at: after,
                  run: Effect.andThen(
                    Deferred.succeed(pause.paused, undefined),
                    Deferred.await(pause.resume),
                  ),
                }),
              });
              const opening = yield* Effect.forkChild(open(world, world.source));
              const reached = yield* Effect.raceFirst(
                Effect.as(Deferred.await(pause.paused), true),
                Effect.as(Fiber.await(opening), false),
              );
              yield* held.hook({ cut: Option.none() });
              yield* pointBranch(world.repository, world.source, Option.none());

              if (killed && reached) {
                yield* Fiber.interrupt(opening);

                return {
                  healthy: other,
                  checked: commit,
                  opened: Option.none(),
                  stopped: reached,
                };
              }

              yield* Deferred.succeed(pause.resume, undefined);

              return {
                healthy: other,
                checked: commit,
                opened: Result.getSuccess(yield* Fiber.join(opening)),
                stopped: reached,
              };
            }).pipe(Effect.provide(host(settings)));

            // A process that knows nothing of the cut looks next.
            yield* Effect.gen(function* () {
              const looked = yield* Effect.result(
                read(Read.changeRequests(world.repository, everything)),
              );
              expect(tagOf(looked), `${label}: the list`).toBe("answered");
              const listed = Result.getOrThrow(looked);
              const left = listed.filter((each) => each.source.name === world.source);
              expect(
                listed.filter((each) => each.source.name !== world.source),
                `${label}: the other change is listed`,
              ).toEqual([healthy]);
              expect(
                left.map((each) => each.newest),
                `${label}: no change, or one with the commit the open checked`,
              ).toEqual(left.length === 0 ? [] : [checked]);

              for (const each of left) {
                expect(
                  Option.getOrUndefined(yield* read(Read.changeRequest(each.id))),
                  `${label}: the change reads as listed`,
                ).toEqual(each);
              }

              if (Option.isSome(opened)) {
                expect(left, `${label}: an open that answered is there`).toEqual([opened.value]);
              }

              expect(
                yield* ChangeRequests.openOrFind(world.repository, openAsk(world, world.second)),
                `${label}: the other change is found`,
              ).toEqual(healthy);

              // The person puts the branch back, at the same commit or with one more on it.
              yield* pointBranch(world.repository, world.source, Option.some(checked));
              const head = moved
                ? Result.getOrThrow(yield* commitOnHead(world, world.source, 30))
                : checked;
              const again = yield* ChangeRequests.openOrFind(
                world.repository,
                openAsk(world, world.source),
              );
              expect(again.newest, `${label}: opened again at the branch's commit`).toBe(head);
              const own =
                left.length === 0 || !moved
                  ? [{ set: 1, commit: head }]
                  : [
                      { set: 1, commit: checked },
                      { set: 2, commit: head },
                    ];
              expect(
                plainSets(yield* patchSets(again.id)),
                `${label}: only its own patch sets`,
              ).toEqual(Option.some(own));
              expect(
                (yield* read(Read.changeRequests(world.repository, everything))).filter(
                  (each) => each.source.name === world.source,
                ),
                `${label}: one change for the source`,
              ).toEqual([again]);

              if (!moved) {
                expect(
                  again.id.number,
                  `${label}: a cut open leaves no gap for the same open`,
                ).toBe(healthy.id.number + 1);
              }

              const [third] = world.racers;
              const [commit] = yield* commitsOn(world, third, ["new file"], 20);
              const another = Result.getOrThrow(yield* open(world, third));
              expect(
                plainSets(yield* patchSets(another.id)),
                `${label}: another source opens, with only its own patch set`,
              ).toEqual(Option.some([{ set: 1, commit }]));
            }).pipe(Effect.provide(host(settings)));

            return stopped;
          }).pipe(Effect.provide(worldOf(world.seed)));

        let after = 1;

        while (yield* cutAt(after)) {
          after += 1;
        }

        // Two branch reads, the patch set's ref and the catch-up's three reads.
        expect(after - 1, "the open was cut after every Git call").toBeGreaterThanOrEqual(6);
      }),
    run,
  );

  // Plant: save a row without asking, in its transaction, whether its number is still free.
  it.effect.prop(
    "two sources at one commit opened at once both open, each with its own number and its own patch set 1",
    { drawn: changeScene },
    ({ drawn }) =>
      Effect.gen(function* () {
        const world = changeWorld(drawn);
        const held = yield* World;
        const [, left, right] = world.racers;
        yield* pointBranch(world.repository, left, Option.some(world.stray));
        yield* pointBranch(world.repository, right, Option.some(world.stray));
        yield* held.hook({ turns: true });

        const both = yield* Effect.all([open(world, left), open(world, right)], {
          concurrency: "unbounded",
        });
        expect(both.map(tagOf), "both open").toEqual(["answered", "answered"]);
        const ids = both.map((each) => Result.getOrThrow(each).id);
        expect(ids.map((id) => id.number).toSorted(), "each its own number").toEqual([1, 2]);

        for (const id of ids) {
          expect(plainSets(yield* patchSets(id)), "each its own patch set 1").toEqual(
            Option.some([{ set: 1, commit: world.stray }]),
          );
        }
      }).pipe(Effect.provide(hostAndWorld(changeWorld(drawn).seed, settings))),
    run,
  );

  // L6. Plant: stamp a review with the current set's commit; refuse a review on an older set; skip the membership check; read the reviews of
  // an unknown change without asking for the change.
  it.effect.prop(
    "L6 each review and check keeps its own commit: after patch set 2 a review at patch set 1 still reads at its commit, checks cross no commit or repository, a review at a commit outside the change is refused, an unknown change is NoSuchChangeRequest and an ended one ChangeRequestEnded, each writing nothing, and the reviews of an unknown change read as missing",
    { drawn: changeScene },
    ({ drawn }) =>
      Effect.gen(function* () {
        const world = changeWorld(drawn);
        expect(reachedChanges(world), "the generator reaches every class").toBe("");
        const [first] = yield* commitsOn(world, world.source, ["new file"]);
        const opened = Result.getOrThrow(yield* open(world, world.source));
        const id = opened.id;
        const one = first ?? world.base;
        const add = (review: Review.Review, to = id) =>
          Effect.result(Local.Reviews.use((reviews) => reviews.add(to, review, newRequest())));
        const approve = (commit: CommitId) =>
          new Review.Approve({ reviewer: world.reviewer, commit });
        const changes = (commit: CommitId) =>
          new Review.AskForChanges({ reviewer: world.reviewer, commit });

        expect(tagOf(yield* add(approve(one))), "a review at patch set 1").toBe("answered");
        const two = Result.getOrThrow(yield* commitOnHead(world, world.source, 70));
        expect(tagOf(yield* add(changes(one))), "a review at an older patch set").toBe("answered");
        expect(tagOf(yield* add(approve(two))), "a review at the current patch set").toBe(
          "answered",
        );
        expect(
          (yield* read(Read.reviews(id))).reviews,
          "each review at its own commit, in order",
        ).toEqual([approve(one), changes(one), approve(two)]);

        const before = yield* snapshot;
        const refusedOf = (
          answer: Result.Result<
            void,
            Errors.WriteError | Errors.NoSuchChangeRequest | Errors.ChangeRequestEnded
          >,
        ) =>
          Result.isFailure(answer) && answer.failure._tag === "HostRefused"
            ? `HostRefused ${answer.failure.reason}`
            : tagOf(answer);

        expect(
          refusedOf(yield* add(approve(world.stray))),
          "a commit of the repository, not of the change",
        ).toBe("HostRefused missing");
        expect(refusedOf(yield* add(approve(world.absent))), "a commit no repository holds").toBe(
          "HostRefused missing",
        );
        const unknown = new ChangeRequest.ChangeRequestId({
          repository: world.repository,
          number: ChangeRequest.ChangeNumber.make(id.number + 40),
        });
        expect(refusedOf(yield* add(approve(one), unknown)), "an unknown change").toBe(
          "NoSuchChangeRequest",
        );
        const readRefused = (answer: Result.Result<unknown, Errors.ReadError>) =>
          Result.isFailure(answer) && answer.failure._tag === "HostRefused"
            ? `HostRefused ${answer.failure.reason}`
            : tagOf(answer);
        expect(
          readRefused(yield* Effect.result(read(Read.reviews(unknown)))),
          "the reviews of an unknown change are missing, never an empty list",
        ).toBe("HostRefused missing");
        expect(
          readRefused(yield* Effect.result(read(Read.checks(world.repository, world.absent)))),
          "the checks of a commit the repository lacks are missing, never an empty set",
        ).toBe("HostRefused missing");
        expect(yield* snapshot, "a refused review writes nothing").toEqual(before);

        // An ended change, as a later merge would leave its row.
        const ended = new ChangeRequest.ChangeRequestId({
          repository: world.repository,
          number: ChangeRequest.ChangeNumber.make(id.number + 1),
        });
        yield* sql(
          "INSERT INTO changes(repository, number, row) VALUES(?, ?, ?)",
          world.repository,
          ended.number,
          changeRow(
            new ChangeRequest.Merged({
              id: ended,
              source: opened.source,
              target: opened.target,
              newest: two,
              title: opened.title,
              description: opened.description,
              author: opened.author,
              mergedAs: two,
            }),
          ),
        );
        const withEnded = yield* snapshot;
        expect(refusedOf(yield* add(approve(one), ended)), "an ended change").toBe(
          "ChangeRequestEnded",
        );
        expect(yield* snapshot, "and writes nothing").toEqual(withEnded);

        // Checks: each on its own commit of its own repository.
        const post = (
          repository: RepositoryPath,
          commit: CommitId,
          name: string,
          state: Check.CheckState,
        ) => Check.postCheck(repository, commit, { name: Check.CheckName.make(name), state });
        yield* post(world.repository, one, "ci", "Passed");
        yield* post(world.repository, two, "ci", "Failed");
        yield* post(world.repository, one, "review", "Pending");
        yield* post(world.fork, world.base, "ci", "Pending");
        const names = (repository: RepositoryPath, commit: CommitId) =>
          Effect.map(read(Read.checks(repository, commit)), (set) =>
            set.checks.map((each) => `${each.name} ${each.state}`),
          );
        expect(yield* names(world.repository, one)).toEqual(["ci Passed", "review Pending"]);
        expect(yield* names(world.repository, two)).toEqual(["ci Failed"]);
        expect(yield* names(world.fork, world.base)).toEqual(["ci Pending"]);
        expect(yield* names(world.repository, world.base)).toEqual([]);
      }).pipe(Effect.provide(hostAndWorld(changeWorld(drawn).seed, settings))),
    run,
  );

  // L7. Plant: keep patch sets in memory; read a decode error as none; skip the key check; take the highest set without checking for gaps;
  // skip a check row's name against its column; skip the table check of a used file.
  it.effect.prop(
    "L7 a fresh layer over the same database and repositories answers every read the same, broken stored data is HostUnreadable, never absence, and a file that lacks the host's tables fails the layer HostUnreadable while one with an app's table beside them opens",
    { drawn: changeScene },
    ({ drawn }) =>
      Effect.gen(function* () {
        const world = changeWorld(drawn);
        expect(reachedChanges(world), "the generator reaches every class").toBe("");

        /** Two change requests with two patch sets, a review and a check each, made on a host of the world. */
        const build = Effect.gen(function* () {
          const [one] = yield* commitsOn(world, world.source, ["new file"]);
          const first = Result.getOrThrow(yield* open(world, world.source));
          const two = Result.getOrThrow(yield* commitOnHead(world, world.source, 80));
          const [other] = yield* commitsOn(world, world.second, ["replace"], 90);
          const second = Result.getOrThrow(yield* open(world, world.second));

          for (const [id, commit] of [
            [first.id, one ?? world.base],
            [second.id, other ?? world.base],
          ] as const) {
            yield* Local.Reviews.use((reviews) =>
              reviews.add(
                id,
                new Review.Approve({ reviewer: world.reviewer, commit }),
                newRequest(),
              ),
            );
          }

          yield* Check.postCheck(world.repository, two, {
            name: Check.CheckName.make("ci"),
            state: "Passed",
          });
          yield* Check.postCheck(world.fork, world.base, {
            name: Check.CheckName.make("ci"),
            state: "Failed",
          });
          // The base is in both repositories: a check of it in one must never read in the other.
          yield* Check.postCheck(world.repository, world.base, {
            name: Check.CheckName.make("review"),
            state: "Pending",
          });

          return { first: first.id, second: second.id, two };
        });

        /** Every read of the host, each as a result: a failure is the law's to read. */
        const everyRead = (ids: {
          readonly first: ChangeRequest.ChangeRequestId;
          readonly second: ChangeRequest.ChangeRequestId;
          readonly two: CommitId;
        }) =>
          Effect.all({
            first: Effect.result(read(Read.changeRequest(ids.first))),
            second: Effect.result(read(Read.changeRequest(ids.second))),
            list: Effect.result(read(Read.changeRequests(world.repository, everything))),
            sets: Effect.result(Effect.map(patchSets(ids.first), plainSets)),
            otherSets: Effect.result(Effect.map(patchSets(ids.second), plainSets)),
            reviews: Effect.result(read(Read.reviews(ids.first))),
            otherReviews: Effect.result(read(Read.reviews(ids.second))),
            checks: Effect.result(read(Read.checks(world.repository, ids.two))),
            forkChecks: Effect.result(read(Read.checks(world.fork, world.base))),
            baseChecks: Effect.result(read(Read.checks(world.repository, world.base))),
          });

        const reopened = Effect.gen(function* () {
          const ids = yield* build.pipe(Effect.provide(host(settings)));
          const seen = yield* everyRead(ids).pipe(Effect.provide(host(settings)));
          const again = yield* everyRead(ids).pipe(Effect.provide(host(settings)));

          const refs = yield* setRefs(ids.first).pipe(Effect.provide(host(settings)));
          expect(
            refs.map((each) => each.set),
            "two patch sets",
          ).toEqual([1, 2]);
          expect(Result.getOrUndefined(seen.sets), "read as the refs say").toEqual(
            Option.some(refs),
          );
          expect(again, "a reopened host answers every read the same").toEqual(seen);
          expect(
            Object.entries(seen).flatMap(
              ([name, answer]: readonly [string, Result.Result<unknown, unknown>]) =>
                Result.isFailure(answer) ? [name] : [],
            ),
            "every read answers",
          ).toEqual([]);

          return ids;
        }).pipe(Effect.provide(worldOf(world.seed)));

        yield* reopened;

        // Each fault on a world of its own: it passes every earlier check and reaches its own.
        const faults: ReadonlyArray<
          readonly [
            label: string,
            fault: (ids: Effect.Success<typeof build>) => Effect.Effect<unknown, never, World>,
            reads: ReadonlyArray<keyof Effect.Success<ReturnType<typeof everyRead>>>,
          ]
        > = [
          [
            "broken row JSON",
            (ids) => sql("UPDATE changes SET row = '{' WHERE number = ?", ids.first.number),
            ["first", "list", "sets"],
          ],
          [
            "an excess field",
            (ids) =>
              sql(
                "UPDATE changes SET row = json_set(row, '$.extra', 1) WHERE number = ?",
                ids.first.number,
              ),
            ["first", "list", "sets"],
          ],
          [
            "a valid row under another key",
            (ids) =>
              sql(
                "UPDATE changes SET row = (SELECT row FROM changes WHERE number = ?) WHERE number = ?",
                ids.first.number,
                ids.second.number,
              ),
            ["second", "list", "otherSets"],
          ],
          [
            "a patch set ref that is no number",
            (ids) =>
              setRawRef(
                world.repository,
                `refs/changes/${ids.first.number}/x`,
                Option.some(ids.two),
              ),
            ["first", "list", "sets"],
          ],
          [
            "a gap in the patch sets",
            (ids) =>
              Effect.gen(function* () {
                yield* setRawRef(
                  world.repository,
                  `refs/changes/${ids.first.number}/3`,
                  Option.some(ids.two),
                );
                yield* setRawRef(
                  world.repository,
                  `refs/changes/${ids.first.number}/2`,
                  Option.none(),
                );
              }),
            ["first", "list", "sets"],
          ],
          [
            "a patch set whose commit the repository lacks",
            (ids) =>
              setRawRef(
                world.repository,
                `refs/changes/${ids.first.number}/2`,
                Option.some(world.absent),
              ),
            ["first", "list", "sets"],
          ],
          [
            "a review row of another change",
            (ids) =>
              sql(
                "UPDATE reviews SET number = ? WHERE number = ?",
                ids.second.number,
                ids.first.number,
              ),
            ["otherReviews"],
          ],
          [
            "a check row of another repository",
            () =>
              sql(
                "UPDATE checks SET repository = ? WHERE repository = ? AND revision = ?",
                world.fork,
                world.repository,
                world.base,
              ),
            ["forkChecks"],
          ],
          [
            "a check row under another name",
            () =>
              sql(
                "UPDATE checks SET name = 'ci' WHERE repository = ? AND revision = ? AND name = 'review'",
                world.repository,
                world.base,
              ),
            ["baseChecks"],
          ],
        ];

        for (const [label, fault, reads] of faults) {
          const seen = yield* Effect.gen(function* () {
            const ids = yield* build.pipe(Effect.provide(host(settings)));
            yield* fault(ids);

            return yield* everyRead(ids).pipe(Effect.provide(host(settings)));
          }).pipe(Effect.provide(worldOf(world.seed)));

          for (const name of reads) {
            const answer: Result.Result<unknown, Errors.ReadError> = seen[name];
            expect(
              Result.isFailure(answer) ? answer.failure._tag : "answered",
              `${label}: ${name} is unreadable, never absent`,
            ).toBe("HostUnreadable");
          }
        }

        // A database file that is not a host's store: the layer fails HostUnreadable, never opening to fail each read as unavailable.
        // A host's store with another table of the app's beside its own opens and answers.
        const opening = (statements: ReadonlyArray<string>, before: boolean) =>
          Effect.gen(function* () {
            const held = yield* World;

            if (before) {
              yield* build.pipe(Effect.provide(host(settings)));
            }

            for (const statement of statements) {
              held.db.exec(statement);
            }

            return yield* Effect.scoped(
              Effect.result(
                Layer.build(
                  Local.layer({
                    database: held.database,
                    repositories: new Map(
                      [...held.repositories].map(([path, each]) => [path, each.repository]),
                    ),
                    writer: bot,
                    settings,
                  }),
                ),
              ),
            );
          }).pipe(Effect.provide(worldOf(world.seed)));

        for (const [label, statements, before, outcome] of [
          ["another app's file", ["CREATE TABLE notes(text TEXT)"], false, "HostUnreadable"],
          [
            "a file with one of the host's tables alone",
            ["CREATE TABLE changes(repository TEXT, number INTEGER, row TEXT)"],
            false,
            "HostUnreadable",
          ],
          [
            "a host's store beside an app's table",
            ["CREATE TABLE notes(text TEXT)"],
            true,
            "opened",
          ],
        ] as const) {
          const opened = yield* opening(statements, before);
          expect(Result.isSuccess(opened) ? "opened" : opened.failure._tag, label).toBe(outcome);
        }
      }),
    run,
  );

  // L8. Plant: write the file over the folder; commit a deletion of a missing file; replace the link.
  it.effect.prop(
    "L8 on a change's source, a settings file the edit adds where none exists is a new 100644 file in the next patch set; a folder or a link at the path is NotAFile with what it holds, and absent on a missing file alone is NoChange, each leaving the branch, the refs and the rows as they were",
    { drawn: changeScene },
    ({ drawn }) =>
      Effect.gen(function* () {
        const world = changeWorld(drawn);
        expect(reachedChanges(world), "the generator reaches every class").toBe("");
        const made = yield* commitsOn(world, world.source, ["new file"]);
        const opened = Result.getOrThrow(yield* open(world, world.source));
        const head = made.at(-1) ?? world.base;
        const on = new HostCommit.OnBranch({ branch: world.source, parent: head });
        const bytes = new TextEncoder().encode(`[settings]\n${drawn.title}\n`);
        const before = yield* snapshot;

        for (const [label, changes, failure] of [
          [
            "a folder where a file is expected",
            new Map([[world.paths.folder, bytes]]),
            { _tag: "NotAFile", path: world.paths.folder, holds: "folder" },
          ],
          [
            "a folder removed",
            new Map([[world.paths.folder, "absent" as const]]),
            { _tag: "NotAFile", path: world.paths.folder, holds: "folder" },
          ],
          [
            "a link where a file is expected",
            new Map([[world.paths.link, bytes]]),
            { _tag: "NotAFile", path: world.paths.link, holds: "link" },
          ],
          [
            "absent on a missing file alone",
            new Map([[world.paths.nothing, "absent" as const]]),
            { _tag: "NoChange" },
          ],
        ] as const) {
          const answer = yield* commitOf(ask(world, on, changes));
          expect(outcome(answer), label).toEqual(failure);
          expect(
            yield* snapshot,
            `${label}: the branch, the refs and the rows as they were`,
          ).toEqual(before);
        }

        const added = Result.getOrThrow(
          yield* commitOf(ask(world, on, new Map([[world.paths.settings, bytes]]))),
        );
        const files = Option.getOrUndefined(yield* commitIn(world.repository, added))?.files;
        const file = files?.get(world.paths.settings);
        expect(file?.mode, "a new file is 100644").toBe("100644");
        expect([...(file?.bytes ?? [])], "with the bytes asked").toEqual([...bytes]);
        expect(plainSets(yield* patchSets(opened.id)), "it is the next patch set").toEqual(
          Option.some([
            { set: 1, commit: head },
            { set: 2, commit: added },
          ]),
        );
        expect((yield* allRefs).length).toBe(2);
      }).pipe(Effect.provide(hostAndWorld(changeWorld(drawn).seed, settings))),
    run,
  );

  // L15. Plant: read a stored review whose reviewer has no `kind` as unreadable; store an account without its `kind`.
  it.effect.prop(
    "L15 rows stored before accounts had a kind read as they did, an account with none is still stored as that same text, and a kind the host was given is stored and read back",
    { drawn: changeScene },
    ({ drawn }) =>
      Effect.gen(function* () {
        const world = changeWorld(drawn);
        yield* commitsOn(world, world.source, ["new file"]);
        const opened = Result.getOrThrow(yield* open(world, world.source));
        const { id, newest } = opened;
        const { reviewer } = world;
        const add = (review: Review.Review) =>
          Local.Reviews.use((reviews) => reviews.add(id, review, newRequest()));
        const reviewText = (account: Record<string, unknown>) =>
          JSON.stringify({
            id: { repository: id.repository, number: id.number },
            review: { _tag: "Approve", reviewer: account, commit: newest },
          });
        const stored = World.use((held) =>
          Effect.sync(() =>
            held.db
              .prepare("SELECT row FROM reviews ORDER BY position")
              .all()
              .map((each) => each["row"]),
          ),
        );
        const old = { id: reviewer.id, name: reviewer.name };
        // The same account's same answer again adds nothing, so the one added now is another's.
        const other = { id: accountId(reviewer.id + 1), name: reviewer.name };

        yield* sql(
          "INSERT INTO reviews(repository, number, row) VALUES(?, ?, ?)",
          id.repository,
          id.number,
          reviewText(old),
        );
        yield* sql(
          "UPDATE changes SET row = json_set(row, '$.author', json(?)) WHERE number = ?",
          JSON.stringify({ _tag: "Account", account: { id: bot.id, name: bot.name } }),
          id.number,
        );

        const [before, ...others] = (yield* read(Read.reviews(id))).reviews;
        expect(others, "one review").toEqual([]);
        expect(before, "the older review reads as it did").toEqual(
          new Review.Approve({ reviewer, commit: newest }),
        );
        expect(before && Object.hasOwn(before.reviewer, "kind"), "with no kind guessed").toBe(
          false,
        );
        expect(yield* read(Read.changeRequest(id)), "and so does its change request").toEqual(
          Option.some(opened),
        );

        yield* add(new Review.Approve({ reviewer: new HostAccount(other), commit: newest }));
        yield* add(
          new Review.Approve({
            reviewer: new HostAccount({ ...old, kind: "person" }),
            commit: newest,
          }),
        );
        expect(yield* stored, "the text each account is stored as").toEqual([
          reviewText(old),
          reviewText(other),
          reviewText({ ...old, kind: "person" }),
        ]);
        expect(
          (yield* read(Read.reviews(id))).reviews.map((each) => each.reviewer.kind),
          "each kind as it was given",
        ).toEqual([undefined, undefined, "person"]);
      }).pipe(Effect.provide(hostAndWorld(changeWorld(drawn).seed, settings))),
    run,
  );
});

// ---------------------------------------------------------------------------------------------------------
// L10 and L11: a watch over the local host
// ---------------------------------------------------------------------------------------------------------

/** A group joined with the setting, started on an environment held in memory and no file at all. */
const started = (env: Readonly<Record<string, string>>) => {
  const pollGroup = SettingGroup.make("demo", Local.pollInterval);
  return pollGroup.pipe(
    Effect.provide(
      SettingGroup.layer(pollGroup, { version: "1.0.0", repo: "/work" }).pipe(
        Layer.provideMerge(
          Layer.merge(
            Layer.succeed(FileSystem.FileSystem)(
              FileSystem.makeNoop({ exists: () => Effect.succeed(false) }),
            ),
            Path.layer,
          ),
        ),
        Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromEnv({ env: { ...env } }))),
      ),
    ),
    Effect.exit,
  );
};

// (p) Poll intervals: whole seconds from 1 to 3600.
const seconds = between(1, 3600);

// L10. Plant: default to "30 seconds"; give it a schema of its own; leave it off `/local`.
it.effect.prop(
  "L10 the setting: codehost.local.poll-interval is on /local, defaults to 1 second, has a description, is duration text by Setting.DurationText itself, and a group joined with it gives it as pollInterval",
  { seconds },
  ({ seconds }) =>
    Effect.gen(function* () {
      const { pollInterval } = Local;
      expect(pollInterval.name).toBe("codehost.local.poll-interval");
      expect(Option.getOrUndefined(pollInterval.default), "1 second at first").toBe("1 second");
      expect(pollInterval.description?.length ?? 0, "a description").toBeGreaterThan(0);
      expect(pollInterval.schema, "duration text, by the one rule").toBe(Setting.DurationText);
      const defaults = yield* started({});
      expect(Exit.isSuccess(defaults) ? defaults.value.pollInterval : undefined).toBe("1 second");
      const text = `${seconds} seconds`;
      const set = yield* started({ DEMO_CODEHOST_LOCAL_POLL_INTERVAL: text });
      expect(Exit.isSuccess(set) ? set.value.pollInterval : undefined).toBe(text);
    }),
  run,
);

// L11. Plant: ignore `options.settings.pollInterval` (decode a constant); hand `make` a `Pushed` watch that never gives.
it.effect.prop(
  "L11 a watch over the local host: a check posted, a review added and a source branch moved with plain Git each reach a watcher one interval after the pull and not before, and a repository that cannot be read fails the watch with the error get gives",
  { drawn: changeScene, seconds },
  ({ drawn, seconds }) => {
    const world = changeWorld(drawn);
    const every = Duration.seconds(seconds);
    const watch = <A>(question: Read<A>) =>
      Stream.toPull(
        Stream.unwrap(CodeHost.CodeHost.useSync((codehost) => codehost.watch(question))).pipe(
          Stream.rechunk(1),
        ),
      );
    /** The first answer at once, then the write's answer one interval after the pull, and not a moment before. */
    const arrives = <A, B>(
      question: Read<A>,
      show: (answer: A) => B,
      write: Effect.Effect<unknown, unknown, Local.Reviews | CodeHost.PostCheckWriter | World>,
      label: string,
    ) =>
      Effect.scoped(
        Effect.gen(function* () {
          const pull = yield* watch(question);
          const first = yield* Effect.forkChild(pull, { startImmediately: true });
          yield* turns;
          const before = (yield* finished(first, `${label}: the first answer`)).map(show);
          expect(before).toEqual([show(yield* read(question))]);
          const next = yield* Effect.forkChild(pull, { startImmediately: true });
          yield* write;
          const after = show(yield* read(question));
          expect(after, `${label}: the write changed the answer`).not.toEqual(before[0]);
          yield* TestClock.adjust(Duration.subtract(every, Duration.millis(1)));
          expect(next.pollUnsafe(), `${label}: nothing before the interval`).toBe(undefined);
          yield* TestClock.adjust(Duration.millis(1));
          expect((yield* finished(next, label)).map(show)).toEqual([after]);
        }),
      );
    return Effect.gen(function* () {
      yield* commitsOn(world, world.source, ["new file"]);
      const opened = Result.getOrThrow(yield* open(world, world.source));
      const { id, newest } = opened;
      yield* arrives(
        Read.checks(world.repository, newest),
        (set) => set.checks.map((each) => `${each.name} ${each.state}`),
        Check.postCheck(world.repository, newest, {
          name: Check.CheckName.make("ci"),
          state: "Passed",
        }),
        "a posted check",
      );
      yield* arrives(
        Read.reviews(id),
        (list) => list.reviews.length,
        Local.Reviews.use((reviews) =>
          reviews.add(
            id,
            new Review.Approve({ reviewer: world.reviewer, commit: newest }),
            newRequest(),
          ),
        ),
        "an added review",
      );
      yield* arrives(
        Read.changeRequest(id),
        (row) => Option.map(row, (each) => each.newest),
        pointBranch(world.repository, world.source, Option.some(world.base)),
        "a branch moved with plain Git",
      );

      // A failed read: the repository cannot be read, so the next read of the checks fails.
      yield* Effect.scoped(
        Effect.gen(function* () {
          const held = yield* World;
          const question = Read.checks(world.repository, newest);
          const pull = yield* watch(question);
          yield* pull;
          const failing = yield* Effect.forkChild(Effect.flip(pull), { startImmediately: true });
          yield* held.hook({ trouble: Option.some(new HostUnavailable({})) });
          yield* TestClock.adjust(every);
          const error = yield* finished(failing, "a failed read");
          const failed = yield* Effect.flip(read(question));
          expect(failureWord(error)).toBe("HostUnavailable");
          expect(error).toEqual(failed);
          yield* held.hook({ trouble: Option.none() });
        }),
      );
    }).pipe(
      Effect.provide(hostAndWorld(world.seed, localSettings(withMost(1000), `${seconds} seconds`))),
    );
  },
  run,
);
