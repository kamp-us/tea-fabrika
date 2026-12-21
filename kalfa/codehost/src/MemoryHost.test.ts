// M1 to M6: the memory host. M1 is its own value and controls for change requests, M3 for commits, M4 for issues and comments, M5 for access
// grants; M2 runs the four suites of `/test` on it; M6 holds that a forged key reaches no control. They run in memory on every pull request.
import { expect, expectTypeOf, it } from "@effect/vitest";
import type { CommitId } from "@kalfa/git/CommitId";
import {
  Context,
  DateTime,
  Duration,
  Effect,
  HashMap,
  Layer,
  Option,
  Redacted,
  Result,
  Schema,
} from "effect";
import { TestClock } from "effect/testing";

import {
  askOf,
  granted,
  grantScene,
  grantSettings,
  grantWorld,
  opened,
} from "./AccessGrant.test-support.ts";
import * as AccessGrant from "./AccessGrant.ts";
import type * as ChangeRequest from "./ChangeRequest.ts";
import {
  byId,
  failureWord,
  listing,
  plain,
  scene,
  SEED,
  withMost,
  worldFrom,
} from "./CodeHost.test-support.ts";
import * as CodeHost from "./CodeHost.ts";
import * as CodeHostTest from "./CodeHostTest.test-support.ts";
import {
  COMMENT_REACHED,
  type CommentSeed,
  commentScene,
  commentWorld,
  issueId,
  reachedComments,
  targetKey,
} from "./Comment.test-support.ts";
import * as Comment from "./Comment.ts";
import { HostRefused } from "./Errors.ts";
import * as HostAccount from "./HostAccount.ts";
import {
  COMMIT_REACHED,
  commitScene,
  commitWorld,
  reachedCommits,
  type Seed,
  type Trouble,
} from "./HostCommit.test-support.ts";
import * as HostCommit from "./HostCommit.ts";
import { openIssue } from "./Issue.test-support.ts";
import { changeHost } from "./MemoryChangeRequests.test-support.ts";
import * as MemoryHost from "./MemoryHost.ts";
import type { RepositoryPath } from "./RepositoryPath.ts";
import { contextKeys, forge, labels, probe } from "./Write.test-support.ts";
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

      expect(
        Result.isFailure(twice) ? twice.failure.reason : undefined,
        "add of a held id: held",
      ).toBe("held");
      expect(
        Result.isFailure(unheld) ? unheld.failure.reason : undefined,
        "change of an id not held: not held",
      ).toBe("not held");
      expect(shownBy(host), "and the host is what it was").toEqual(
        world.held.toSorted(byId).map(plain),
      );
      expect(rest.length, "the world holds more than one").toBeGreaterThan(0);

      const added = MemoryHost.add(host, extra);

      expect(Result.isSuccess(added), "add of an id not held is a host").toBe(true);
      expect(shownBy(host), "adding to a value leaves the value as it was").toEqual(
        shownBy(holding(world.held)),
      );

      // The failing reads are a value too: a step on it makes another and leaves the first as it was.
      const refused = MemoryHost.fail(host, "changeRequest", new HostRefused({ reason: "denied" }));

      expect([...host.failing], "a value before fail has no failing read").toEqual([]);
      expect(
        [...refused.failing].map(([name]) => name),
        "and the value after has one",
      ).toEqual(["changeRequest"]);
      expect(
        [...MemoryHost.answer(refused, "changeRequest").failing],
        "answer takes it off",
      ).toEqual([]);
      expect(
        [...refused.failing].map(([name]) => name),
        "and leaves the value it was given",
      ).toEqual(["changeRequest"]);

      const seen = yield* Effect.gen(function* () {
        const before = yield* MemoryHost.get;
        const shown = shownBy(before);

        yield* MemoryHost.update((each) => MemoryHost.add(each, extra));

        const failed = yield* Effect.result(
          MemoryHost.update((each) => MemoryHost.add(each, first)),
        );
        const after = yield* MemoryHost.get;

        return { before, shown, failed, after, afterShown: shownBy(after) };
      }).pipe(Effect.provide(MemoryHost.layer(holding(world.held), world.settings)));

      expect(
        shownBy(seen.before),
        "a host value read before an update is unchanged after it",
      ).toEqual(seen.shown);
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
      MemoryHost.update((host) => MemoryHost.change(host, changeRequest)).pipe(Effect.orDie),
    fail: (name, error) =>
      MemoryHost.update((host) =>
        Result.succeed(
          Option.match(error, {
            onNone: () => MemoryHost.answer(host, name),
            onSome: (each) => MemoryHost.fail(host, name, each),
          }),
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
      (each, [branch, at]) =>
        Result.getOrThrow(MemoryHost.point(each, repository, branch, Option.some(at))),
      held,
    );
  }, MemoryHost.empty);

const store = (host: MemoryHost.Host, repository: RepositoryPath) =>
  HashMap.get(host.repositories, repository);

/** What a host holds of commits, as plain data: each repository's commit ids and branches, the troubles, and how many it made. */
const shownCommits = (host: MemoryHost.Host) => ({
  repositories: [...HashMap.toEntries(host.repositories)]
    .map(([repository, each]) => ({
      repository,
      commits: [...HashMap.toEntries(each.commits)]
        .map(([id, commit]) => `${id} ${commit.parents.join(",")} ${commit.files.size}`)
        .toSorted(),
      branches: [...HashMap.toEntries(each.branches)]
        .map(([branch, at]) => `${branch} ${at}`)
        .toSorted(),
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
      expect(
        Result.isSuccess(other) ? [...seededIds, id] : [],
        "the next new id is new too",
      ).not.toContain(Result.isSuccess(other) ? other.success[1] : id);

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
          () =>
            MemoryHost.point(host, world.repository, world.branches.fresh, Option.some(world.c0)),
        ],
        [
          "trouble",
          () => MemoryHost.trouble(host, "commit", new HostRefused({ reason: "denied" })),
        ],
        [
          "clear",
          () =>
            MemoryHost.clear(
              MemoryHost.trouble(host, "commit", new HostRefused({ reason: "denied" })),
              "commit",
            ),
        ],
      ];

      for (const [label, step] of steps) {
        step();
        expect(shownCommits(host), `${label} leaves the host it was given as it was`).toEqual(view);
      }

      const troubled = MemoryHost.trouble(
        host,
        "commit",
        new MemoryHost.Unclear({ applies: true }),
      );
      expect(shownCommits(troubled).troubles, "trouble sets one").toEqual(["commit Unclear"]);
      expect(
        shownCommits(MemoryHost.clear(troubled, "commit")).troubles,
        "clear takes it off",
      ).toEqual([]);
      expect(shownCommits(troubled).troubles, "and leaves the value it was given").toEqual([
        "commit Unclear",
      ]);

      const reason = (result: Result.Result<MemoryHost.Host, MemoryHost.BadHost>) =>
        Result.isFailure(result) ? result.failure.reason : "a host";

      expect(
        reason(
          MemoryHost.hold(host, world.repository, world.c0, {
            parents: [],
            message: "x",
            files: new Map(),
          }),
        ),
        "hold of an id held in that repository: held",
      ).toBe("held");
      expect(
        reason(
          MemoryHost.hold(host, world.repository, world.cf, {
            parents: [world.cf],
            message: "x",
            files: new Map(),
          }),
        ),
        "hold of a commit whose parent is not held there: not held",
      ).toBe("not held");
      expect(
        reason(MemoryHost.point(host, world.repository, world.branches.x, Option.some(world.cf))),
        "point to a commit not held there: not held",
      ).toBe("not held");
      expect(
        reason(
          MemoryHost.hold(host, world.repository, world.cf, {
            parents: [world.c1],
            message: "x",
            files: new Map(),
          }),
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
              Option.flatMap(store(next.success, world.repository), (each) =>
                HashMap.get(each.commits, id),
              ),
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
        const writer = yield* CodeHost.CommitWriter;
        const before = heldCount(yield* MemoryHost.get);
        const failed = yield* Effect.result(writer.write(Write.Write.commit(world.asks.staleBack)));
        const afterFailed = yield* MemoryHost.get;
        yield* MemoryHost.update((each) =>
          Result.succeed(MemoryHost.trouble(each, "commit", new HostRefused({ reason: "denied" }))),
        );
        const refused = yield* Effect.result(writer.write(Write.Write.commit(world.asks.a)));
        const afterRefused = yield* MemoryHost.get;

        return { before, failed, afterFailed, refused, afterRefused };
      }).pipe(Effect.provide(MemoryHost.layer(host, withMost(1000))));

      expect(Result.isFailure(seen.failed), "a stale write fails").toBe(true);
      expect(heldCount(seen.afterFailed), "and leaves the held commits as they were").toBe(
        seen.before,
      );
      expect(shownCommits(seen.afterFailed), "and the whole host").toEqual(view);
      expect(Result.isFailure(seen.refused), "a refused write fails").toBe(true);
      expect(heldCount(seen.afterRefused), "and leaves the held commits as they were").toBe(
        seen.before,
      );
    }),
  RUNS,
);

/** A host made from a grant seed, built through `install` and `grantAs`. */
const granting = (seed: CodeHostTest.GrantSeed): MemoryHost.Host =>
  MemoryHost.grantAs(
    seed.installed.reduce(
      (host, repository) => MemoryHost.install(host, repository),
      MemoryHost.empty,
    ),
    {
      account: new HostAccount.HostAccount({
        id: HostAccount.AccountId.make(seed.account.id),
        name: seed.account.name,
      }),
      opens: seed.opens,
      lasts: seed.lasts,
    },
  );

/** What a host holds of access, as plain data. */
const shownAccess = (host: MemoryHost.Host) => ({
  installed: [...HashMap.keys(host.access.installed)].toSorted(),
  account: [host.access.account.id, host.access.account.name],
  opens: Option.getOrUndefined(host.access.opens),
  lasts: Duration.toMillis(host.access.lasts),
  failing: Option.getOrUndefined(Option.map(host.access.failing, (each) => each._tag)),
  handed: host.access.handed.map(Redacted.value),
  revoked: host.access.revoked.map(Redacted.value),
});

// M5. Plant: change `access` in place, so a value read before a control shows the step; give every grant one secret; count secrets from 1 in each
// build; forget to keep a handed-out secret; look `installed` up case-insensitively; drop earlier revoked secrets; `give` answers `Effect.void` in
// place of the revoke it is handed; number a path again when it is installed again (size + 1 with no "already held" check); fold letter case
// when numbering.
it.effect.prop(
  "M5 the memory host's access: install, grantAs, failGrants, answerGrants, handOut, revoke and give leave the host they were given as it was, revoke keeps each secret after the ones before it, a second revoke of one secret too, give answers the revoke it is handed, give refuses a path not installed by exact text, missing, or letter_case when it is installed in another case, install numbers new paths from 1 in install order, keeps a held path's number when it is installed again, and gives the path in another letter case its own number, give answers the path with its number, each grant has its own secret, in one build and across builds, the host keeps each secret it handed out, and the layer needs no key",
  { drawn: grantScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = grantWorld(drawn);
      const each = world.asks.b;
      const more = opened(world, each).w;

      if (more === undefined) {
        return yield* Effect.die("the world has a wider answer");
      }

      const host = MemoryHost.install(MemoryHost.empty, world.repository);
      const before = shownAccess(host);
      const asked = (repository: RepositoryPath) =>
        new AccessGrant.Asked({
          repository,
          actions: Schema.decodeSync(AccessGrant.Actions)(each.actions),
        });

      const installed = MemoryHost.install(host, world.sibling);
      const wider = MemoryHost.grantAs(host, {
        opens: Option.some(more),
        lasts: Duration.zero,
        account: world.account,
      });
      const failing = MemoryHost.failGrants(host, new HostRefused({ reason: "denied" }));
      const answering = MemoryHost.answerGrants(failing);
      const ending = Effect.void.pipe(Effect.withSpan("a stand-in revoke"));
      const answered = MemoryHost.give(
        host,
        asked(world.repository),
        world.start,
        Redacted.make("s1"),
        ending,
      );
      const widened = MemoryHost.give(
        wider,
        asked(world.repository),
        world.start,
        Redacted.make("s2"),
        Effect.void,
      );
      const other = MemoryHost.give(
        host,
        asked(world.sibling),
        world.start,
        Redacted.make("s3"),
        Effect.void,
      );
      const folded = MemoryHost.give(
        host,
        asked(world.folded),
        world.start,
        Redacted.make("s4"),
        Effect.void,
      );
      const failed = MemoryHost.give(
        failing,
        asked(world.repository),
        world.start,
        Redacted.make("s5"),
        Effect.void,
      );

      const handed = MemoryHost.handOut(host, Redacted.make("s6"));
      const revokedOnce = MemoryHost.revoke(handed, Redacted.make("s6"));
      const revokedTwice = MemoryHost.revoke(
        MemoryHost.revoke(revokedOnce, Redacted.make("s7")),
        Redacted.make("s6"),
      );

      expect(
        shownAccess(host),
        "every control and give leave the host they were given as it was",
      ).toEqual(before);
      expect(
        shownAccess(handed).handed,
        "handOut keeps the secret, after the ones before it",
      ).toEqual([...before.handed, "s6"]);
      expect(shownAccess(handed), "revoke leaves the host it was given as it was").toEqual({
        ...before,
        handed: [...before.handed, "s6"],
      });
      expect(shownAccess(revokedOnce).revoked, "revoke keeps the secret").toEqual([
        ...before.revoked,
        "s6",
      ]);
      expect(
        shownAccess(revokedTwice).revoked,
        "revoke keeps each secret after the ones before it, a second revoke of one secret too",
      ).toEqual([...before.revoked, "s6", "s7", "s6"]);
      expect(
        Result.isSuccess(answered) ? answered.success.revoke : undefined,
        "give answers the very revoke it is handed",
      ).toBe(ending);
      expect(
        Result.isSuccess(answered) ? Redacted.value(answered.success.secret) : undefined,
        "give answers the secret it is handed",
      ).toBe("s1");
      expect(shownAccess(failing).failing, "failGrants sets the failure").toBe("HostRefused");
      expect(shownAccess(answering), "answerGrants takes it off").toEqual(before);
      expect(shownAccess(installed).installed, "install adds the path").toEqual(
        [world.repository, world.sibling].toSorted(),
      );
      expect(shownAccess(wider), "grantAs sets what it is given").toEqual({
        ...before,
        account: [world.account.id, world.account.name],
        opens: more,
        lasts: 0,
      });
      expect(
        Result.isSuccess(answered) ? answered.success.actions : undefined,
        "an installed path: the asked actions",
      ).toEqual(each.actions);
      expect(
        Result.isSuccess(answered) ? answered.success.repositories : undefined,
        "and the asked repository, with its number",
      ).toEqual([{ path: world.repository, id: 1 }]);
      expect(
        Result.isSuccess(widened) ? widened.success.actions : undefined,
        "opens set: those actions",
      ).toEqual(more);
      expect(
        Result.isFailure(other) ? failureWord(other.failure) : undefined,
        "a path not installed: missing",
      ).toBe("HostRefused missing");
      expect(
        Result.isFailure(folded) ? failureWord(folded.failure) : undefined,
        "the installed path in another case: letter_case",
      ).toBe("HostRefused letter_case");
      expect(
        Result.isFailure(failed) ? failureWord(failed.failure) : undefined,
        "a trouble set: that trouble",
      ).toBe("HostRefused denied");

      // (m) numbering: the asked path, another, the asked path again, then the asked path in another letter case.
      const installedBefore = shownAccess(installed);
      const numbered = MemoryHost.install(
        MemoryHost.install(MemoryHost.install(installed, world.repository), world.folded),
        world.sibling,
      );
      const numberOf = (repository: RepositoryPath) => {
        const answer = MemoryHost.give(
          numbered,
          asked(repository),
          world.start,
          Redacted.make("s8"),
          Effect.void,
        );

        return Result.isSuccess(answer) ? answer.success.repositories : undefined;
      };

      expect(numberOf(world.repository), "(m) the first path installed: number 1").toEqual([
        { path: world.repository, id: 1 },
      ]);
      expect(
        numberOf(world.sibling),
        "(m) the second: number 2, kept when installed again",
      ).toEqual([{ path: world.sibling, id: 2 }]);
      expect(numberOf(world.folded), "(m) the path in another letter case: its own number").toEqual(
        [{ path: world.folded, id: 3 }],
      );
      expect(shownAccess(installed), "(m) install leaves the host it was given as it was").toEqual(
        installedBefore,
      );

      const layer = Layer.provideMerge(
        MemoryHost.grants(grantSettings(world, false)),
        MemoryHost.layer(host, withMost(1000)),
      );

      expectTypeOf(MemoryHost.grants(grantSettings(world, false))).toEqualTypeOf<
        Layer.Layer<AccessGrant.AccessGrants, never, MemoryHost.MemoryHost>
      >();

      /** Three grants on one build, and what the host says it handed out. */
      const build = Effect.gen(function* () {
        yield* TestClock.setTime(drawn.start);
        const seen: Array<string> = [];

        for (const _ of [1, 2, 3]) {
          const answer = yield* granted(askOf(world, each));
          seen.push(
            Result.isSuccess(answer) ? Redacted.value(answer.success.secret) : answer.failure._tag,
          );
        }

        const host = yield* MemoryHost.get;

        return { seen, handed: host.access.handed.map(Redacted.value) };
      }).pipe(Effect.provide(layer));

      const first = yield* build;
      const second = yield* build;

      expect(new Set(first.seen).size, "three grants of one build, three secrets").toBe(3);
      expect(first.handed, "and the host keeps each secret it handed out, in order").toEqual(
        first.seen,
      );
      expect(
        second.seen.filter((secret) => first.seen.includes(secret)),
        "a second build hands out none of the first build's secrets",
      ).toEqual([]);
    }),
  RUNS,
);

// The access grant laws, N0 to N7 and N9. Plant: leave this call out, so no N law runs and the tally below fails.
CodeHostTest.accessGrants(
  "memory",
  {
    host: (seed, settings) =>
      Layer.provideMerge(
        MemoryHost.grants(settings),
        MemoryHost.layer(granting(seed), withMost(1000)),
      ),
    fail: (trouble) =>
      MemoryHost.update((host) =>
        Result.succeed(
          Option.match(trouble, {
            onNone: () => MemoryHost.answerGrants(host),
            onSome: (each) => MemoryHost.failGrants(host, each),
          }),
        ),
      ).pipe(Effect.orDie),
    secrets: Effect.map(MemoryHost.get, (host) => host.access.handed),
    revoked: Effect.map(MemoryHost.get, (host) => host.access.revoked),
  },
  { runs: 100, timeout: 60_000 },
);

// M2, the host commit laws. Plant: leave this call out, so no H law runs and the tally below fails.
CodeHostTest.hostCommits(
  "memory",
  {
    host: (seed) => MemoryHost.layer(seeded(seed), withMost(1000)),
    branch: (repository, name) =>
      Effect.map(MemoryHost.get, (host) =>
        Option.flatMap(store(host, repository), (each) => HashMap.get(each.branches, name)),
      ),
    commit: (repository, id) =>
      Effect.map(MemoryHost.get, (host) =>
        Option.flatMap(store(host, repository), (each) => HashMap.get(each.commits, id)),
      ),
    point: (repository, name, to) =>
      MemoryHost.update((host) => MemoryHost.point(host, repository, name, to)).pipe(Effect.orDie),
    trouble: (trouble) =>
      MemoryHost.update((host) =>
        Result.succeed(
          Option.match(trouble, {
            onNone: () => MemoryHost.clear(host, "commit"),
            onSome: (each) => MemoryHost.trouble(host, "commit", toMemory(each)),
          }),
        ),
      ).pipe(Effect.orDie),
  },
  { runs: 100, timeout: 60_000 },
);

/** A host holding a comment seed, built through `add` and `file`. */
const commentHost = (seed: CommentSeed): MemoryHost.Host =>
  seed.issues.reduce(
    (host, id) => Result.getOrThrow(MemoryHost.file(host, openIssue(id))),
    holding(seed.changeRequests),
  );

/** What a host holds of issues and comments, as plain data. */
const shownComments = (host: MemoryHost.Host) => ({
  issues: [...HashMap.keys(host.issues)].map((id) => `${id.repository}#${id.number}`).toSorted(),
  comments: host.comments.map((each) => ({ id: each.id, on: targetKey(each.on), text: each.text })),
  troubles: [...host.troubles].map(([name, trouble]) => `${name} ${trouble._tag}`),
});

// M4. Plant: change `comments` in place, so a value read before `comment` shows the step; give comment ids from `made`.
it.effect.prop(
  "M4 the memory host's comments: file, comment, trouble and clear leave the host they were given as it was, file of a held id fails BadHost held, a target not held fails HostRefused kind or missing as W3 says, a comment id is never one already held, and the controls work for comment as for commit",
  { drawn: commentScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = commentWorld(drawn);
      expect(reachedComments(world), "the generator reaches every class").toBe(COMMENT_REACHED);

      const host = commentHost(world.seed);
      const view = shownComments(host);
      const [issue] = world.seed.issues;

      if (issue === undefined) {
        return yield* Effect.die("the seed holds issues");
      }

      const twice = MemoryHost.file(host, openIssue(issue));
      expect(
        Result.isFailure(twice) ? twice.failure.reason : "a host",
        "file of a held id: held",
      ).toBe("held");
      expect(shownComments(host), "and the host is what it was").toEqual(view);

      // Every text on every target held, one after the other: each id is new.
      let now = host;
      const ids: Array<number> = [];

      for (const target of world.held) {
        for (const each of world.texts) {
          const before = shownComments(now);
          const posted = MemoryHost.comment(now, target.on, each.text, DateTime.makeUnsafe(0));

          expect(Result.isSuccess(posted), `${target.label}, ${each.label}: posted`).toBe(true);
          expect(
            shownComments(now),
            `${target.label}: comment leaves the host it was given as it was`,
          ).toEqual(before);

          if (Result.isSuccess(posted)) {
            const [next, comment] = posted.success;

            expect(ids, `${target.label}: a comment id is never one already held`).not.toContain(
              comment.id,
            );
            ids.push(comment.id);
            now = next;
          }
        }
      }

      expect(
        now.comments.map((each) => each.id),
        "the host holds each id once",
      ).toEqual(ids);

      for (const target of world.unheld) {
        const refused = MemoryHost.comment(
          now,
          target.on,
          world.texts[0]?.text ?? Schema.decodeSync(Comment.Text)("x"),
          DateTime.makeUnsafe(0),
        );

        expect(
          Result.isFailure(refused) ? failureWord(refused.failure) : "a host",
          `${target.label}: HostRefused`,
        ).toBe(`HostRefused ${target.refused}`);
      }

      const steps: ReadonlyArray<readonly [string, () => unknown]> = [
        [
          "file",
          () => MemoryHost.file(host, openIssue(issueId(world.here, drawn.base.number + 500))),
        ],
        [
          "trouble",
          () => MemoryHost.trouble(host, "comment", new HostRefused({ reason: "denied" })),
        ],
        [
          "clear",
          () =>
            MemoryHost.clear(
              MemoryHost.trouble(host, "comment", new HostRefused({ reason: "denied" })),
              "comment",
            ),
        ],
      ];

      for (const [label, step] of steps) {
        step();
        expect(shownComments(host), `${label} leaves the host it was given as it was`).toEqual(
          view,
        );
      }

      const troubled = MemoryHost.trouble(
        host,
        "comment",
        new MemoryHost.Unclear({ applies: true }),
      );
      expect(shownComments(troubled).troubles, "trouble sets one").toEqual(["comment Unclear"]);
      expect(
        shownComments(MemoryHost.clear(troubled, "comment")).troubles,
        "clear takes it off",
      ).toEqual([]);
      expect(
        shownComments(MemoryHost.trouble(troubled, "commit", new HostRefused({ reason: "denied" })))
          .troubles,
        "beside commit's",
      ).toEqual(["comment Unclear", "commit HostRefused"]);

      const seen = yield* Effect.gen(function* () {
        const writer = yield* CodeHost.CommentWriter;
        const text = world.texts[0]?.text ?? Schema.decodeSync(Comment.Text)("x");
        const before = yield* MemoryHost.get;
        const posted = yield* Effect.result(
          writer.write(Write.Write.comment(world.targets.b.on, text)),
        );
        const after = yield* MemoryHost.get;
        yield* MemoryHost.update((each) =>
          Result.succeed(
            MemoryHost.trouble(each, "comment", new HostRefused({ reason: "denied" })),
          ),
        );
        const refused = yield* Effect.result(
          writer.write(Write.Write.comment(world.targets.b.on, text)),
        );
        const afterRefused = yield* MemoryHost.get;

        return { before, posted, after, refused, afterRefused };
      }).pipe(Effect.provide(MemoryHost.layer(host, withMost(1000))));

      expect(Result.isSuccess(seen.posted), "a comment through the layer posts").toBe(true);
      expect(
        shownComments(seen.before),
        "a host value read before it is unchanged after it",
      ).toEqual(view);
      expect(seen.after.comments.length, "and the host after holds it").toBe(1);
      expect(
        Result.isFailure(seen.refused) ? failureWord(seen.refused.failure) : "a comment",
        "a refused comment",
      ).toBe("HostRefused denied");
      expect(seen.afterRefused.comments.length, "posts nothing").toBe(1);
    }),
  RUNS,
);

// F1. Plant: give a memory writer a public field that holds its adapter function; let a writer take a bare ask where a write goes; keep the
// old `Commits` and `Comments` adapter services in the layer beside the writers.
it.effect.prop(
  "F1 a forger over the memory host: a service declared by hand under each writer's key, and every value the layer adds found with no key, reach the very values the package's keys find, no old adapter or Writer key holds a value, calling every key of each, statics included, with a drawn ask or a drawn target and text leaves the host as it was, and each writer holds only write",
  { commits: commitScene, comments: commentScene },
  ({ commits, comments }) =>
    Effect.gen(function* () {
      const commitWorlds = commitWorld(commits);
      const commentWorlds = commentWorld(comments);
      expect(reachedCommits(commitWorlds), "the commit generator reaches every class").toBe(
        COMMIT_REACHED,
      );
      expect(reachedComments(commentWorlds), "the comment generator reaches every class").toBe(
        COMMENT_REACHED,
      );

      const before = yield* contextKeys;
      const asks: ReadonlyArray<ReadonlyArray<unknown>> = [
        [commitWorlds.asks.a],
        [
          {
            repository: commitWorlds.repository,
            branch: commitWorlds.branches.x,
            expected: commitWorlds.c1,
          },
        ],
        [commitWorlds.repository, commitWorlds.branches.x, commitWorlds.c1],
        [{ on: commentWorlds.targets.b.on, text: commentWorlds.line }],
        [commentWorlds.targets.b.on, commentWorlds.line],
      ];
      const hosts = [
        ["a host of commits, asked (a)", seeded(commitWorlds.seed)],
        ["a host of comments, asked (b) and (t1)", commentHost(commentWorlds.seed)],
      ] as const;

      for (const [label, host] of hosts) {
        const seen = yield* Effect.gen(function* () {
          const found = yield* forge(before);
          const start = yield* MemoryHost.get;

          for (const [, value] of [
            ["forged DeleteBranchWriter", Option.getOrUndefined(found.deletions)],
            ["forged CommitWriter", Option.getOrUndefined(found.commits)],
            ["forged CommentWriter", Option.getOrUndefined(found.comments)],
            ...found.added,
          ] as const) {
            for (const args of asks) {
              yield* probe(value, args);
            }
          }

          return { found, start, end: yield* MemoryHost.get };
        }).pipe(Effect.provide(MemoryHost.layer(host, withMost(1000))));

        // (r) first: the forge truly gets the writers, so what follows is not a pass for finding nothing.
        expect(
          Option.isSome(seen.found.deletions) &&
            Option.isSome(seen.found.comments) &&
            Option.isSome(seen.found.commits),
          `${label}: the forge reaches the writer`,
        ).toBe(true);
        expect(
          Option.getOrUndefined(seen.found.comments),
          `${label}: the forge reaches the writer`,
        ).toBe(Option.getOrUndefined(seen.found.ownComments));
        expect(
          Option.getOrUndefined(seen.found.commits),
          `${label}: the forge reaches the writer`,
        ).toBe(Option.getOrUndefined(seen.found.ownCommits));
        expect(Option.getOrUndefined(seen.found.deletions), label).toBe(
          Option.getOrUndefined(seen.found.ownDeletions),
        );
        expect(seen.found.old, `${label}: no old adapter or Writer key holds a value`).toEqual([]);
        expect(
          seen.found.added.map(([key]) => key).toSorted(),
          `${label}: with no key, the forge finds every service the layer gives, and no other`,
        ).toEqual(
          [
            CodeHost.CodeHost.key,
            CodeHost.CommitWriter.key,
            CodeHost.DeleteBranchWriter.key,
            CodeHost.CommentWriter.key,
            CodeHost.OpenWriter.key,
            CodeHost.CloseWriter.key,
            CodeHost.CloseNoteWriter.key,
            CodeHost.PostCheckWriter.key,
            MemoryHost.MemoryHost.key,
          ].toSorted(),
        );

        // Every value is probed: none of them, handed a drawn ask, target or text, writes. `CodeHost` reads; a writer takes only a write of
        // its kind, and F4 and F6 hold that it carries one only to its own layer's host; `MemoryHost`'s value holds nothing to call, as M6
        // holds.
        expect(
          seen.end,
          `${label}: calling every key of every forged value leaves the host as it was`,
        ).toBe(seen.start);

        const writerKeys = new Set<string>([
          CodeHost.CommitWriter.key,
          CodeHost.DeleteBranchWriter.key,
          CodeHost.CommentWriter.key,
          CodeHost.OpenWriter.key,
          CodeHost.CloseWriter.key,
          CodeHost.CloseNoteWriter.key,
          CodeHost.PostCheckWriter.key,
        ]);
        for (const [key, value] of seen.found.added.filter(([each]) => writerKeys.has(each))) {
          expect(labels(value), `${label}: ${key} holds write and nothing else`).toEqual(["write"]);
        }
      }
    }),
  RUNS,
);

/** A service a forger declared by hand under the memory host's key, with none of the package's classes. */
class ForgedControls extends Context.Service<ForgedControls, unknown>()(
  "@kalfa/codehost/MemoryHost",
) {}

/** The forger's step, handed to every function it reaches: a new host with a new `made` for every host, so a step that lands is seen. */
const forgersStep = (host: MemoryHost.Host): Result.Result<MemoryHost.Host, MemoryHost.BadHost> =>
  Result.succeed({ ...host, made: host.made + 1 });

// M6. Plant: put `get` and `update` back as members of the value; keep the cell in a public `readonly cell`; give `Controls` a public `static
// open`; make `get` a getter on `Controls`'s prototype; let `layer` add the `Ref` itself under the key.
it.effect.prop(
  "M6 a forger over the memory host's controls: a service declared by hand under MemoryHost's key, and the value under that key found by walking the context, reach the very value the package's key finds, a value with no key but its class's constructor and no static but length, name and prototype, and calling every key of it with a drawn step leaves the host as it was, on an empty host, a host of change requests, of commits, of comments and of handed-out grants",
  { drawn: scene, commits: commitScene, comments: commentScene, grants: grantScene },
  ({ drawn, commits, comments, grants }) =>
    Effect.gen(function* () {
      const changes = worldFrom(drawn);
      const commitWorlds = commitWorld(commits);
      const commentWorlds = commentWorld(comments);
      const grantWorlds = grantWorld(grants);
      const handOne = Effect.asVoid(granted(askOf(grantWorlds, grantWorlds.asks.b)));
      // Each case: its host, what runs on it first, and how many secrets the host has handed out after that.
      const cases: ReadonlyArray<
        readonly [
          string,
          MemoryHost.Host,
          Effect.Effect<void, never, AccessGrant.AccessGrants>,
          number,
        ]
      > = [
        ["(h1) an empty host", MemoryHost.empty, Effect.void, 0],
        ["(h2) a host of change requests", holding(changes.held), Effect.void, 0],
        ["(h3) a host of commits", seeded(commitWorlds.seed), Effect.void, 0],
        ["(h4) a host of comments", commentHost(commentWorlds.seed), Effect.void, 0],
        [
          "(h5) a host that handed out a grant",
          MemoryHost.install(MemoryHost.empty, grantWorlds.repository),
          handOne,
          1,
        ],
      ];

      for (const [label, host, before, handed] of cases) {
        const layer = Layer.provideMerge(
          MemoryHost.grants(grantSettings(grantWorlds, false)),
          MemoryHost.layer(host, withMost(1000)),
        );

        yield* Effect.gen(function* () {
          yield* before;

          // `granted` keeps a refused grant as a result, so a grant that failed would leave (h5) an empty host unseen.
          expect(
            (yield* MemoryHost.get).access.handed.length,
            `${label}: the host handed out what the case says`,
          ).toBe(handed);

          const own = yield* MemoryHost.MemoryHost;
          const byKey = yield* Effect.serviceOption(ForgedControls);
          const context = yield* Effect.context<never>();
          const walked = [...context.mapUnsafe].filter(
            ([key]) => key === MemoryHost.MemoryHost.key,
          );

          // (r) first: the forge truly gets the value, so what follows is not a pass for finding nothing.
          expect(
            Option.getOrUndefined(byKey),
            `${label}: the forge reaches the memory host's value by its key`,
          ).toBe(own);
          expect(
            walked.length,
            `${label}: the forge finds one value under the key with no key`,
          ).toBe(1);
          expect(walked[0]?.[1], `${label}: the very value the package's key finds`).toBe(own);

          expect(labels(own), `${label}: the value holds nothing a program can call`).toEqual([
            "constructor",
            "static length",
            "static name",
            "static prototype",
          ]);

          const start = yield* MemoryHost.get;
          expect(start.made, `${label}: MemoryHost.get reads the host the layer holds`).toBe(
            host.made,
          );

          const ran = [yield* probe(own, [forgersStep]), yield* probe(own, [])];
          const end = yield* MemoryHost.get;

          expect(
            ran,
            `${label}: no key of the value gives an Effect, with the forger's step or with nothing`,
          ).toEqual([[], []]);
          expect(end, `${label}: calling every key of the value leaves the host as it was`).toBe(
            start,
          );
          expect(end.made, `${label}: and the forger's step never landed`).toBe(start.made);
        }).pipe(Effect.provide(layer));
      }
    }),
  RUNS,
);

// M2, the comment laws. Plant: leave this call out, so no W law runs and the tally below fails.
CodeHostTest.comments(
  "memory",
  {
    host: (seed) => MemoryHost.layer(commentHost(seed), withMost(1000)),
    comments: Effect.map(MemoryHost.get, (host) => host.comments),
    trouble: (trouble) =>
      MemoryHost.update((host) =>
        Result.succeed(
          Option.match(trouble, {
            onNone: () => MemoryHost.clear(host, "comment"),
            onSome: (each) => MemoryHost.trouble(host, "comment", toMemory(each)),
          }),
        ),
      ).pipe(Effect.orDie),
  },
  { runs: 100, timeout: 60_000 },
);

CodeHostTest.changeRequests(
  "memory",
  {
    host: (seed, settings) => MemoryHost.layer(changeHost(seed), settings),
    branch: (repository, name) =>
      Effect.map(MemoryHost.get, (host) =>
        Option.flatMap(store(host, repository), (each) => HashMap.get(each.branches, name)),
      ),
    comments: Effect.map(MemoryHost.get, (host) => host.comments),
    trouble: (name, trouble) =>
      MemoryHost.update((host) =>
        Result.succeed(
          Option.match(trouble, {
            onNone: () => MemoryHost.clear(host, name),
            onSome: (each) => MemoryHost.trouble(host, name, toMemory(each)),
          }),
        ),
      ).pipe(Effect.orDie),
  },
  { runs: 100, timeout: 60_000 },
);

// Vitest runs the tests of a file in order, so this one runs after every law the suite calls above made.
it("M2 scenario: the five suites ran every law they hold to their end on the memory host", () => {
  // scenario: the suites' own tally; no generated input says which laws a suite names.
  expect(
    CodeHostTest.lawsRun("memory"),
    "every law of the five shared suites ran to its end on /memory",
  ).toEqual(
    [
      ...CodeHostTest.LAWS,
      ...CodeHostTest.COMMIT_LAWS,
      ...CodeHostTest.CHANGE_REQUEST_LAWS,
      ...CodeHostTest.COMMENT_LAWS,
      ...CodeHostTest.GRANT_LAWS,
    ].toSorted(),
  );
});
