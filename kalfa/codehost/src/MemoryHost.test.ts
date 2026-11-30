// M1 to M3: the memory host. M1 is its own value and controls for change requests, M3 for commits; M2 runs both suites of `/test` on it. They run in
// memory on every pull request.
import { expect, it } from "@effect/vitest";
import type { CommitId } from "@kalfa/git/CommitId";
import { Effect, HashMap, Option, Result } from "effect";
import type * as ChangeRequest from "./ChangeRequest.ts";
import { byId, listing, plain, scene, SEED, withMost, worldFrom } from "./CodeHost.test-support.ts";
import * as CodeHost from "./CodeHost.ts";
import * as CodeHostTest from "./CodeHostTest.ts";
import { HostRefused } from "./Errors.ts";
import {
  COMMIT_REACHED,
  commitScene,
  commitWorld,
  reachedCommits,
  type Seed,
  type Trouble,
} from "./HostCommit.test-support.ts";
import * as HostCommit from "./HostCommit.ts";
import * as MemoryHost from "./MemoryHost.ts";
import type { RepositoryPath } from "./RepositoryPath.ts";
import * as Write from "./Write.ts";

const RUNS = { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 };

/** A host holding these change requests, built through `add`. */
const holding = (held: ReadonlyArray<ChangeRequest.ChangeRequest>): MemoryHost.Host =>
  held.reduce((host, each) => Result.getOrThrow(MemoryHost.add(host, each)), MemoryHost.empty);

/** The held change requests of a host as plain data, in order of number: what a host value shows. */
const shownBy = (host: MemoryHost.Host) =>
  [...host.changeRequests]
    .map(([, each]) => each)
    .toSorted(byId)
    .map(plain);

// M1. Plant: let `add` replace a held change request; let `change` add one that is not held; change the host's map in place, so a value read before an
// `update` shows the step.
it.effect.prop(
  "M1 the memory host: add of a held id and change of an id not held fail BadHost with their reason and change nothing, and a host value read before an update is unchanged after it",
  { drawn: scene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = worldFrom(drawn);
      const [first, ...rest] = world.held;
      const [extra] = listing(world, world.empty, 1, drawn.number);

      if (first === undefined || extra === undefined) {
        return yield* Effect.die("the world holds change requests");
      }

      const host = holding(world.held);

      const twice = MemoryHost.add(host, first);
      const unheld = MemoryHost.change(host, extra);

      expect(Result.isFailure(twice) ? twice.failure.reason : undefined, "add of a held id: held").toBe("held");
      expect(Result.isFailure(unheld) ? unheld.failure.reason : undefined, "change of an id not held: not held").toBe(
        "not held",
      );
      expect(shownBy(host), "and the host is what it was").toEqual(world.held.toSorted(byId).map(plain));
      expect(rest.length, "the world holds more than one").toBeGreaterThan(0);

      const added = MemoryHost.add(host, extra);

      expect(Result.isSuccess(added), "add of an id not held is a host").toBe(true);
      expect(shownBy(host), "adding to a value leaves the value as it was").toEqual(shownBy(holding(world.held)));

      // The failing reads are a value too: a step on it makes another and leaves the first as it was.
      const refused = MemoryHost.fail(host, "changeRequest", new HostRefused({}));

      expect([...host.failing], "a value before fail has no failing read").toEqual([]);
      expect(
        [...refused.failing].map(([name]) => name),
        "and the value after has one",
      ).toEqual(["changeRequest"]);
      expect([...MemoryHost.answer(refused, "changeRequest").failing], "answer takes it off").toEqual([]);
      expect(
        [...refused.failing].map(([name]) => name),
        "and leaves the value it was given",
      ).toEqual(["changeRequest"]);

      const seen = yield* Effect.gen(function* () {
        const controls = yield* MemoryHost.MemoryHost;
        const before = yield* controls.get;
        const shown = shownBy(before);

        yield* controls.update((each) => MemoryHost.add(each, extra));

        const failed = yield* Effect.result(controls.update((each) => MemoryHost.add(each, first)));
        const after = yield* controls.get;

        return { before, shown, failed, after, afterShown: shownBy(after) };
      }).pipe(Effect.provide(MemoryHost.layer(holding(world.held), world.settings)));

      expect(shownBy(seen.before), "a host value read before an update is unchanged after it").toEqual(seen.shown);
      expect(seen.afterShown.length, "the update added one").toBe(seen.shown.length + 1);
      expect(
        Result.isFailure(seen.failed) ? seen.failed.failure._tag : undefined,
        "a step that fails fails the update",
      ).toBe("BadHost");
      expect(shownBy(seen.after), "and changes nothing").toEqual(seen.afterShown);
    }),
  RUNS,
);

// M2. Plant: leave the suite call out of this file, so no C law runs and the tally below fails.
CodeHostTest.suite(
  "memory",
  {
    host: (held, settings) => MemoryHost.layer(holding(held), settings),
    change: (changeRequest) =>
      MemoryHost.MemoryHost.use((controls) => controls.update((host) => MemoryHost.change(host, changeRequest))).pipe(
        Effect.orDie,
      ),
    fail: (name, error) =>
      MemoryHost.MemoryHost.use((controls) =>
        controls.update((host) =>
          Result.succeed(
            Option.match(error, {
              onNone: () => MemoryHost.answer(host, name),
              onSome: (each) => MemoryHost.fail(host, name, each),
            }),
          ),
        ),
      ).pipe(Effect.orDie),
  },
  { runs: 100, timeout: 60_000 },
);

/** A host holding a seed, built through `hold` and `point`. */
const seeded = (seed: Seed): MemoryHost.Host =>
  seed.repositories.reduce((host, { repository, commits, branches }) => {
    const held = commits.reduce(
      (each, { id, ...commit }) => Result.getOrThrow(MemoryHost.hold(each, repository, id, commit)),
      host,
    );

    return branches.reduce(
      (each, [branch, at]) => Result.getOrThrow(MemoryHost.point(each, repository, branch, Option.some(at))),
      held,
    );
  }, MemoryHost.empty);

const store = (host: MemoryHost.Host, repository: RepositoryPath) => HashMap.get(host.repositories, repository);

/** What a host holds of commits, as plain data: each repository's commit ids and branches, the troubles, and how many it made. */
const shownCommits = (host: MemoryHost.Host) => ({
  repositories: [...HashMap.toEntries(host.repositories)]
    .map(([repository, each]) => ({
      repository,
      commits: [...HashMap.toEntries(each.commits)]
        .map(([id, commit]) => `${id} ${commit.parents.join(",")} ${commit.files.size}`)
        .toSorted(),
      branches: [...HashMap.toEntries(each.branches)].map(([branch, at]) => `${branch} ${at}`).toSorted(),
    }))
    .toSorted((a, b) => (a.repository < b.repository ? -1 : 1)),
  troubles: [...host.troubles].map(([name, trouble]) => `${name} ${trouble._tag}`),
  made: host.made,
});

const heldCount = (host: MemoryHost.Host): number =>
  [...HashMap.values(host.repositories)].reduce((sum, each) => sum + HashMap.size(each.commits), 0);

const toMemory = (trouble: Trouble): MemoryHost.Trouble =>
  trouble._tag === "Unclear" ? new MemoryHost.Unclear({ applies: trouble.applies }) : trouble;

// M3. Plant: change the troubles map in place, so a value read before `trouble` shows the step; give the first new id `000…01` while a seed holds it;
// keep the ask's own byte array in the new commit; keep the seed's own byte arrays in `hold`.
it.effect.prop(
  "M3 the memory host's commits: commit, hold, point, trouble and clear leave the host they were given as it was, hold and point fail BadHost with their reason, a caller's bytes changed after a write or a hold change nothing held, a failed write leaves the held commits as they were, and a new id is never a seeded one",
  { drawn: commitScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = commitWorld(drawn);
      expect(reachedCommits(world), "the generator reaches every class").toBe(COMMIT_REACHED);

      const host = seeded(world.seed);
      const view = shownCommits(host);
      const seededIds: ReadonlyArray<CommitId> = [world.c0, world.c1, world.cf];

      const made = MemoryHost.commit(host, world.asks.a);
      expect(Result.isSuccess(made), "the commit is made").toBe(true);

      const id = Result.isSuccess(made) ? made.success[1] : undefined;
      expect(
        seededIds,
        "a new id is never a seeded one, though a seed holds the first a host could make",
      ).not.toContain(id);
      expect(world.cf, "the seed holds the first id a host could make").toBe(`${"0".repeat(39)}1`);
      expect(shownCommits(host), "commit leaves the host it was given as it was").toEqual(view);

      const next = Result.isSuccess(made) ? made.success[0] : host;
      expect(heldCount(next), "and the host it gives holds one more").toBe(heldCount(host) + 1);
      expect(next.made, "and has made one").toBe(host.made + 1);

      const other = Result.isSuccess(made) ? MemoryHost.commit(next, world.asks.newFresh) : made;
      expect(Result.isSuccess(other) ? [...seededIds, id] : [], "the next new id is new too").not.toContain(
        Result.isSuccess(other) ? other.success[1] : id,
      );

      const steps: ReadonlyArray<readonly [string, () => unknown]> = [
        [
          "hold",
          () =>
            MemoryHost.hold(host, world.repository, world.cf, {
              parents: [world.c1],
              message: world.message,
              files: world.files1,
            }),
        ],
        ["point", () => MemoryHost.point(host, world.repository, world.branches.x, Option.none())],
        [
          "point to a new branch",
          () => MemoryHost.point(host, world.repository, world.branches.fresh, Option.some(world.c0)),
        ],
        ["trouble", () => MemoryHost.trouble(host, "commit", new HostRefused({}))],
        ["clear", () => MemoryHost.clear(MemoryHost.trouble(host, "commit", new HostRefused({})), "commit")],
      ];

      for (const [label, step] of steps) {
        step();
        expect(shownCommits(host), `${label} leaves the host it was given as it was`).toEqual(view);
      }

      const troubled = MemoryHost.trouble(host, "commit", new MemoryHost.Unclear({ applies: true }));
      expect(shownCommits(troubled).troubles, "trouble sets one").toEqual(["commit Unclear"]);
      expect(shownCommits(MemoryHost.clear(troubled, "commit")).troubles, "clear takes it off").toEqual([]);
      expect(shownCommits(troubled).troubles, "and leaves the value it was given").toEqual(["commit Unclear"]);

      const reason = (result: Result.Result<MemoryHost.Host, MemoryHost.BadHost>) =>
        Result.isFailure(result) ? result.failure.reason : "a host";

      expect(
        reason(MemoryHost.hold(host, world.repository, world.c0, { parents: [], message: "x", files: new Map() })),
        "hold of an id held in that repository: held",
      ).toBe("held");
      expect(
        reason(
          MemoryHost.hold(host, world.repository, world.cf, { parents: [world.cf], message: "x", files: new Map() }),
        ),
        "hold of a commit whose parent is not held there: not held",
      ).toBe("not held");
      expect(
        reason(MemoryHost.point(host, world.repository, world.branches.x, Option.some(world.cf))),
        "point to a commit not held there: not held",
      ).toBe("not held");
      expect(
        reason(
          MemoryHost.hold(host, world.repository, world.cf, { parents: [world.c1], message: "x", files: new Map() }),
        ),
        "the fork's id is free in this repository",
      ).toBe("a host");

      // The host keeps bytes of its own: a caller that changes its arrays after a write or a hold changes nothing the host holds.
      const written = new HostCommit.HostCommit({
        repository: world.repository,
        on: world.asks.a.on,
        changes: new Map([[world.paths.doc, world.contents.main.slice()]]),
        message: world.message,
      });

      const afterWrite = MemoryHost.commit(host, written);
      expect(Result.isSuccess(afterWrite), "the write of the caller's bytes is made").toBe(true);
      const callers = written.changes.get(world.paths.doc);
      const seededBytes = world.contents.main.slice();

      const afterHold = MemoryHost.hold(host, world.repository, world.cf, {
        parents: [world.c1],
        message: world.message,
        files: new Map([[world.paths.doc, { mode: "100755", bytes: seededBytes }]]),
      });

      for (const array of [callers, seededBytes]) {
        if (array !== undefined && array !== "absent") {
          array.fill(7);
        }
      }

      const heldBytes = (next: Result.Result<MemoryHost.Host, unknown>, id: CommitId) =>
        Result.isSuccess(next)
          ? Option.getOrUndefined(
              Option.flatMap(store(next.success, world.repository), (each) => HashMap.get(each.commits, id)),
            )?.files.get(world.paths.doc)?.bytes
          : undefined;

      const writtenId = Result.isSuccess(afterWrite) ? afterWrite.success[1] : world.c0;

      expect(
        [
          ...(heldBytes(
            Result.map(afterWrite, ([next]) => next),
            writtenId,
          ) ?? []),
        ],
        "a caller's array changed after the write leaves the held commit as written",
      ).toEqual([...world.contents.main]);
      expect(
        [...(heldBytes(afterHold, world.cf) ?? [])],
        "a seed's array changed after hold leaves the held commit as seeded",
      ).toEqual([...world.contents.main]);

      const seen = yield* Effect.gen(function* () {
        const controls = yield* MemoryHost.MemoryHost;
        const writer = yield* CodeHost.Writer;
        const before = heldCount(yield* controls.get);
        const failed = yield* Effect.result(writer.write(Write.Write.commit(world.asks.staleBack)));
        const afterFailed = yield* controls.get;
        yield* controls.update((each) => Result.succeed(MemoryHost.trouble(each, "commit", new HostRefused({}))));
        const refused = yield* Effect.result(writer.write(Write.Write.commit(world.asks.a)));
        const afterRefused = yield* controls.get;

        return { before, failed, afterFailed, refused, afterRefused };
      }).pipe(Effect.provide(MemoryHost.layer(host, withMost(1000))));

      expect(Result.isFailure(seen.failed), "a stale write fails").toBe(true);
      expect(heldCount(seen.afterFailed), "and leaves the held commits as they were").toBe(seen.before);
      expect(shownCommits(seen.afterFailed), "and the whole host").toEqual(view);
      expect(Result.isFailure(seen.refused), "a refused write fails").toBe(true);
      expect(heldCount(seen.afterRefused), "and leaves the held commits as they were").toBe(seen.before);
    }),
  RUNS,
);

// M2, the host commit laws. Plant: leave this call out, so no H law runs and the tally below fails.
CodeHostTest.hostCommits(
  "memory",
  {
    host: (seed) => MemoryHost.layer(seeded(seed), withMost(1000)),
    branch: (repository, name) =>
      Effect.map(
        MemoryHost.MemoryHost.use((controls) => controls.get),
        (host) => Option.flatMap(store(host, repository), (each) => HashMap.get(each.branches, name)),
      ),
    commit: (repository, id) =>
      Effect.map(
        MemoryHost.MemoryHost.use((controls) => controls.get),
        (host) => Option.flatMap(store(host, repository), (each) => HashMap.get(each.commits, id)),
      ),
    point: (repository, name, to) =>
      MemoryHost.MemoryHost.use((controls) =>
        controls.update((host) => MemoryHost.point(host, repository, name, to)),
      ).pipe(Effect.orDie),
    trouble: (trouble) =>
      MemoryHost.MemoryHost.use((controls) =>
        controls.update((host) =>
          Result.succeed(
            Option.match(trouble, {
              onNone: () => MemoryHost.clear(host, "commit"),
              onSome: (each) => MemoryHost.trouble(host, "commit", toMemory(each)),
            }),
          ),
        ),
      ).pipe(Effect.orDie),
  },
  { runs: 100, timeout: 60_000 },
);

// Vitest runs the tests of a file in order, so this one runs after every law the suite calls above made.
it("M2 scenario: both suites ran every law they hold to their end on the memory host", () => {
  // scenario: the suites' own tally; no generated input says which laws a suite names.
  expect(CodeHostTest.lawsRun("memory"), "every law of both shared suites ran to its end on /memory").toEqual(
    [...CodeHostTest.LAWS, ...CodeHostTest.COMMIT_LAWS].toSorted(),
  );
});
