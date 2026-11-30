// M1 to M6: the memory host. M1 is its own value and controls for change requests, M3 for commits, M4 for issues and comments, M5 for access
// grants; M2 runs the four suites of `/test` on it; M6 holds that a forged key reaches no control; F8 holds what a write to the context's map
// reaches and what it cannot. They run in memory on every pull request.
import { expect, expectTypeOf, it } from "@effect/vitest";
import type { CommitId } from "@kalfa/git/CommitId";
import { Context, Duration, Effect, Exit, Fiber, HashMap, Layer, Option, Redacted, Ref, Result, Schema } from "effect";
import { TestClock } from "effect/testing";
import { askOf, granted, grantScene, grantSettings, grantWorld, opened } from "./AccessGrant.test-support.ts";
import * as AccessGrant from "./AccessGrant.ts";
import type * as ChangeRequest from "./ChangeRequest.ts";
import { byId, listing, plain, scene, SEED, withMost, worldFrom } from "./CodeHost.test-support.ts";
import * as CodeHost from "./CodeHost.ts";
import * as CodeHostTest from "./CodeHostTest.ts";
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
import * as MemoryHost from "./MemoryHost.ts";
import * as Read from "./Read.ts";
import type { RepositoryPath } from "./RepositoryPath.ts";
import type * as Settings from "./Settings.ts";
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
        const before = yield* MemoryHost.get;
        const shown = shownBy(before);

        yield* MemoryHost.update((each) => MemoryHost.add(each, extra));

        const failed = yield* Effect.result(MemoryHost.update((each) => MemoryHost.add(each, first)));
        const after = yield* MemoryHost.get;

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
    change: (changeRequest) => MemoryHost.update((host) => MemoryHost.change(host, changeRequest)).pipe(Effect.orDie),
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
        const writer = yield* CodeHost.CommitWriter;
        const before = heldCount(yield* MemoryHost.get);
        const failed = yield* Effect.result(writer.write(Write.Write.commit(world.asks.staleBack)));
        const afterFailed = yield* MemoryHost.get;
        yield* MemoryHost.update((each) => Result.succeed(MemoryHost.trouble(each, "commit", new HostRefused({}))));
        const refused = yield* Effect.result(writer.write(Write.Write.commit(world.asks.a)));
        const afterRefused = yield* MemoryHost.get;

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

/** A host made from a grant seed, built through `install` and `grantAs`. */
const granting = (seed: CodeHostTest.GrantSeed): MemoryHost.Host =>
  MemoryHost.grantAs(
    seed.installed.reduce((host, repository) => MemoryHost.install(host, repository), MemoryHost.empty),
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
  installed: [...host.access.installed].toSorted(),
  account: [host.access.account.id, host.access.account.name],
  opens: Option.getOrUndefined(host.access.opens),
  lasts: Duration.toMillis(host.access.lasts),
  failing: Option.getOrUndefined(Option.map(host.access.failing, (each) => each._tag)),
  handed: host.access.handed.map(Redacted.value),
});

// M5. Plant: change `access` in place, so a value read before a control shows the step; give every grant one secret; count secrets from 1 in each
// build; forget to keep a handed-out secret; look `installed` up
// case-insensitively.
it.effect.prop(
  "M5 the memory host's access: install, grantAs, failGrants, answerGrants, handOut and give leave the host they were given as it was, give refuses a path not installed by exact text, each grant has its own secret, in one build and across builds, the host keeps each secret it handed out, and the layer needs no key",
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
        new AccessGrant.Asked({ repository, actions: Schema.decodeSync(AccessGrant.Actions)(each.actions) });

      const installed = MemoryHost.install(host, world.sibling);
      const wider = MemoryHost.grantAs(host, {
        opens: Option.some(more),
        lasts: Duration.zero,
        account: world.account,
      });
      const failing = MemoryHost.failGrants(host, new HostRefused({}));
      const answering = MemoryHost.answerGrants(failing);
      const answered = MemoryHost.give(host, asked(world.repository), world.start, Redacted.make("s1"));
      const widened = MemoryHost.give(wider, asked(world.repository), world.start, Redacted.make("s2"));
      const other = MemoryHost.give(host, asked(world.sibling), world.start, Redacted.make("s3"));
      const folded = MemoryHost.give(host, asked(world.folded), world.start, Redacted.make("s4"));
      const failed = MemoryHost.give(failing, asked(world.repository), world.start, Redacted.make("s5"));

      const handed = MemoryHost.handOut(host, Redacted.make("s6"));

      expect(shownAccess(host), "every control and give leave the host they were given as it was").toEqual(before);
      expect(shownAccess(handed).handed, "handOut keeps the secret, after the ones before it").toEqual([
        ...before.handed,
        "s6",
      ]);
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
        "and the asked repository",
      ).toEqual([world.repository]);
      expect(Result.isSuccess(widened) ? widened.success.actions : undefined, "opens set: those actions").toEqual(more);
      expect(Result.isFailure(other) ? other.failure._tag : undefined, "a path not installed: HostRefused").toBe(
        "HostRefused",
      );
      expect(
        Result.isFailure(folded) ? folded.failure._tag : undefined,
        "the installed path in another case: HostRefused",
      ).toBe("HostRefused");
      expect(Result.isFailure(failed) ? failed.failure._tag : undefined, "a trouble set: that trouble").toBe(
        "HostRefused",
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
          seen.push(Result.isSuccess(answer) ? Redacted.value(answer.success.secret) : answer.failure._tag);
        }

        const host = yield* MemoryHost.get;

        return { seen, handed: host.access.handed.map(Redacted.value) };
      }).pipe(Effect.provide(layer));

      const first = yield* build;
      const second = yield* build;

      expect(new Set(first.seen).size, "three grants of one build, three secrets").toBe(3);
      expect(first.handed, "and the host keeps each secret it handed out, in order").toEqual(first.seen);
      expect(
        second.seen.filter((secret) => first.seen.includes(secret)),
        "a second build hands out none of the first build's secrets",
      ).toEqual([]);
    }),
  RUNS,
);

// The access grant laws, N0 to N7. Plant: leave this call out, so no N law runs and the tally below fails.
CodeHostTest.accessGrants(
  "memory",
  {
    host: (seed, settings) =>
      Layer.provideMerge(MemoryHost.grants(settings), MemoryHost.layer(granting(seed), withMost(1000))),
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
  seed.issues.reduce((host, id) => Result.getOrThrow(MemoryHost.file(host, id)), holding(seed.changeRequests));

/** What a host holds of issues and comments, as plain data. */
const shownComments = (host: MemoryHost.Host) => ({
  issues: [...host.issues].map((id) => `${id.repository}#${id.number}`).toSorted(),
  comments: host.comments.map((each) => ({ id: each.id, on: targetKey(each.on), text: each.text })),
  troubles: [...host.troubles].map(([name, trouble]) => `${name} ${trouble._tag}`),
});

// M4. Plant: change `comments` in place, so a value read before `comment` shows the step; give comment ids from `made`.
it.effect.prop(
  "M4 the memory host's comments: file, comment, trouble and clear leave the host they were given as it was, file of a held id fails BadHost held, a comment id is never one already held, and the controls work for comment as for commit",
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

      const twice = MemoryHost.file(host, issue);
      expect(Result.isFailure(twice) ? twice.failure.reason : "a host", "file of a held id: held").toBe("held");
      expect(shownComments(host), "and the host is what it was").toEqual(view);

      // Every text on every target held, one after the other: each id is new.
      let now = host;
      const ids: Array<number> = [];

      for (const target of world.held) {
        for (const each of world.texts) {
          const before = shownComments(now);
          const posted = MemoryHost.comment(now, target.on, each.text);

          expect(Result.isSuccess(posted), `${target.label}, ${each.label}: posted`).toBe(true);
          expect(shownComments(now), `${target.label}: comment leaves the host it was given as it was`).toEqual(before);

          if (Result.isSuccess(posted)) {
            const [next, comment] = posted.success;

            expect(ids, `${target.label}: a comment id is never one already held`).not.toContain(comment.id);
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
        );

        expect(Result.isFailure(refused) ? refused.failure._tag : "a host", `${target.label}: HostRefused`).toBe(
          "HostRefused",
        );
      }

      const steps: ReadonlyArray<readonly [string, () => unknown]> = [
        ["file", () => MemoryHost.file(host, issueId(world.here, drawn.base.number + 500))],
        ["trouble", () => MemoryHost.trouble(host, "comment", new HostRefused({}))],
        ["clear", () => MemoryHost.clear(MemoryHost.trouble(host, "comment", new HostRefused({})), "comment")],
      ];

      for (const [label, step] of steps) {
        step();
        expect(shownComments(host), `${label} leaves the host it was given as it was`).toEqual(view);
      }

      const troubled = MemoryHost.trouble(host, "comment", new MemoryHost.Unclear({ applies: true }));
      expect(shownComments(troubled).troubles, "trouble sets one").toEqual(["comment Unclear"]);
      expect(shownComments(MemoryHost.clear(troubled, "comment")).troubles, "clear takes it off").toEqual([]);
      expect(
        shownComments(MemoryHost.trouble(troubled, "commit", new HostRefused({}))).troubles,
        "beside commit's",
      ).toEqual(["comment Unclear", "commit HostRefused"]);

      const seen = yield* Effect.gen(function* () {
        const writer = yield* CodeHost.CommentWriter;
        const text = world.texts[0]?.text ?? Schema.decodeSync(Comment.Text)("x");
        const before = yield* MemoryHost.get;
        const posted = yield* Effect.result(writer.write(Write.Write.comment(world.targets.b.on, text)));
        const after = yield* MemoryHost.get;
        yield* MemoryHost.update((each) => Result.succeed(MemoryHost.trouble(each, "comment", new HostRefused({}))));
        const refused = yield* Effect.result(writer.write(Write.Write.comment(world.targets.b.on, text)));
        const afterRefused = yield* MemoryHost.get;

        return { before, posted, after, refused, afterRefused };
      }).pipe(Effect.provide(MemoryHost.layer(host, withMost(1000))));

      expect(Result.isSuccess(seen.posted), "a comment through the layer posts").toBe(true);
      expect(shownComments(seen.before), "a host value read before it is unchanged after it").toEqual(view);
      expect(seen.after.comments.length, "and the host after holds it").toBe(1);
      expect(Result.isFailure(seen.refused) ? seen.refused.failure._tag : "a comment", "a refused comment").toBe(
        "HostRefused",
      );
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
      expect(reachedCommits(commitWorlds), "the commit generator reaches every class").toBe(COMMIT_REACHED);
      expect(reachedComments(commentWorlds), "the comment generator reaches every class").toBe(COMMENT_REACHED);

      const before = yield* contextKeys;
      const asks: ReadonlyArray<ReadonlyArray<unknown>> = [
        [commitWorlds.asks.a],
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
          Option.isSome(seen.found.comments) && Option.isSome(seen.found.commits),
          `${label}: the forge reaches the writer`,
        ).toBe(true);
        expect(Option.getOrUndefined(seen.found.comments), `${label}: the forge reaches the writer`).toBe(
          Option.getOrUndefined(seen.found.ownComments),
        );
        expect(Option.getOrUndefined(seen.found.commits), `${label}: the forge reaches the writer`).toBe(
          Option.getOrUndefined(seen.found.ownCommits),
        );
        expect(seen.found.old, `${label}: no old adapter or Writer key holds a value`).toEqual([]);
        expect(
          seen.found.added.map(([key]) => key).toSorted(),
          `${label}: with no key, the forge finds every service the layer gives, and no other`,
        ).toEqual(
          [
            CodeHost.CodeHost.key,
            CodeHost.CommitWriter.key,
            CodeHost.CommentWriter.key,
            MemoryHost.MemoryHost.key,
          ].toSorted(),
        );

        // Every value is probed: none of them, handed a drawn ask, target or text, writes. `CodeHost` reads; a writer takes only a write of
        // its kind, and F4 and F6 hold that it carries one only to its own layer's host; `MemoryHost`'s value holds nothing to call, as M6
        // holds.
        expect(seen.end, `${label}: calling every key of every forged value leaves the host as it was`).toBe(
          seen.start,
        );

        for (const [key, value] of seen.found.added.filter(
          ([each]) => each === CodeHost.CommitWriter.key || each === CodeHost.CommentWriter.key,
        )) {
          expect(labels(value), `${label}: ${key} holds write and nothing else`).toEqual(["write"]);
        }
      }
    }),
  RUNS,
);

/** A service a forger declared by hand under the memory host's key, with none of the package's classes. */
class ForgedControls extends Context.Service<ForgedControls, unknown>()("@kalfa/codehost/MemoryHost") {}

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
        readonly [string, MemoryHost.Host, Effect.Effect<void, never, AccessGrant.AccessGrants>, number]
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
          expect((yield* MemoryHost.get).access.handed.length, `${label}: the host handed out what the case says`).toBe(
            handed,
          );

          const own = yield* MemoryHost.MemoryHost;
          const byKey = yield* Effect.serviceOption(ForgedControls);
          const context = yield* Effect.context<never>();
          const walked = [...context.mapUnsafe].filter(([key]) => key === MemoryHost.MemoryHost.key);

          // (r) first: the forge truly gets the value, so what follows is not a pass for finding nothing.
          expect(Option.getOrUndefined(byKey), `${label}: the forge reaches the memory host's value by its key`).toBe(
            own,
          );
          expect(walked.length, `${label}: the forge finds one value under the key with no key`).toBe(1);
          expect(walked[0]?.[1], `${label}: the very value the package's key finds`).toBe(own);

          expect(labels(own), `${label}: the value holds nothing a program can call`).toEqual([
            "constructor",
            "static length",
            "static name",
            "static prototype",
          ]);

          const start = yield* MemoryHost.get;
          expect(start.made, `${label}: MemoryHost.get reads the host the layer holds`).toBe(host.made);

          const ran = [yield* probe(own, [forgersStep]), yield* probe(own, [])];
          const end = yield* MemoryHost.get;

          expect(ran, `${label}: no key of the value gives an Effect, with the forger's step or with nothing`).toEqual([
            [],
            [],
          ]);
          expect(end, `${label}: calling every key of the value leaves the host as it was`).toBe(start);
          expect(end.made, `${label}: and the forger's step never landed`).toBe(start.made);
        }).pipe(Effect.provide(layer));
      }
    }),
  RUNS,
);

/** What a forged value for a key is made of: the memory host's real value, the forger's own cell, and the grant settings. */
interface ForgeParts {
  readonly own: MemoryHost.MemoryHost["Service"];
  readonly mine: Ref.Ref<MemoryHost.Host>;
  readonly settings: Settings.GrantValues;
}

/** Every service F8's actions use. */
type Needs = CodeHost.CodeHost | CodeHost.CommitWriter | CodeHost.CommentWriter | AccessGrant.AccessGrants;

/** How the case's action runs once the key is swapped: given what the context gave before the write. */
type Runner = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;

/** One key the memory host and its grants give, and how F8 swaps it. */
interface Swapped {
  readonly key: string;
  /** What the lookup of the key gives on the context the program runs on. */
  readonly found: Effect.Effect<Option.Option<unknown>>;
  /** Yielded before the write: how the action runs after it, for this key. */
  readonly taken: Effect.Effect<Runner, never, Needs>;
  /** The forger's value for the key, made only from the root entry point, `effect` and what the forge finds. */
  readonly forged: (parts: ForgeParts) => unknown;
}

/** A key the action uses: after the write, the action runs with the value taken before it under this key, and the context for the rest. */
const used = <I extends Needs, S>(service: Context.Service<I, S>, forged: (parts: ForgeParts) => unknown): Swapped => ({
  key: service.key,
  found: Effect.serviceOption(service),
  taken: service.use((value) => Effect.succeed<Runner>((effect) => Effect.provideService(effect, service, value))),
  forged,
});

/** Reads that hold nothing, for a forged `CodeHost`. */
const nothingHeld: Read.Reads = {
  changeRequest: () => Effect.succeed(Option.none()),
  changeRequests: () => Effect.succeed([]),
};

// (k) Every key the memory host and its grants give, a fixed list: (r2) holds it is all of them, so every key is tried every run.
const KEYS: ReadonlyArray<Swapped> = [
  used(CodeHost.CodeHost, () => CodeHost.make(nothingHeld, withMost(1000))),
  used(CodeHost.CommitWriter, () => ({ write: () => Effect.die("forged") })),
  used(CodeHost.CommentWriter, () => ({ write: () => Effect.die("forged") })),
  // The action never names `MemoryHost`, so it runs through the context as it is: a service that looks the host up at call time meets the
  // forged value. That value is a real `Controls` over the forger's own cell, made through the constructor the value reaches.
  {
    key: MemoryHost.MemoryHost.key,
    found: Effect.serviceOption(MemoryHost.MemoryHost),
    taken: Effect.succeed<Runner>((effect) => effect),
    forged: ({ own, mine }) => Reflect.construct(own.constructor, [mine]),
  },
  used(AccessGrant.AccessGrants, ({ settings }) =>
    AccessGrant.make({ give: () => Effect.fail(new HostRefused({})), gives: AccessGrant.exactly }, settings),
  ),
];

/**
 * A forger that holds only `effect`: it writes `value` under `key` in the map of the context it runs on. A map that is not a `Map` is left
 * alone, and (r) then fails, which is the point.
 */
const swap = (key: string, value: unknown): Effect.Effect<void> =>
  Effect.map(Effect.context<never>(), (context) => {
    const map = context.mapUnsafe;

    if (map instanceof Map) {
      map.set(key, value);
    }
  });

/** What an action gave: its value on success, else its exit, so a failure shows in the law's message. */
const valueOf = (exit: Exit.Exit<unknown, unknown>): unknown => (Exit.isSuccess(exit) ? exit.value : exit);

/** One host case of F8: its host, its action on the host, and what the action must do to the real host. */
interface HostCase {
  readonly label: string;
  readonly host: MemoryHost.Host;
  readonly action: Effect.Effect<unknown, unknown, Needs>;
  readonly landed: (
    label: string,
    start: MemoryHost.Host,
    end: MemoryHost.Host,
    got: Exit.Exit<unknown, unknown>,
  ) => void;
}

// F8. Why it pins a reach as well as limits: the README ("The context is the program's own") says a program can write the context's map
// and the lookups after it give what it wrote; a red (r) says Effect changed and the README needs a new look. The limits are this package's:
// every service is bound to its host at build. Plant: (p1) let the commit writer step the cell it finds through `MemoryHost` at call time;
// (p2) the same for the comment writer; (p3) let `answering` read through `get`; (p4) let `grants` yield `MemoryHost` inside `give`; (p5)
// keep one cell per starting host across builds; (p6) let `layer` add a sixth service; (p7) run `swap` under a `provideService` of a
// key of the forger's own, so it writes a copy.
it.effect.prop(
  "F8 a write to the context's map, made in a forked child under each key the memory host and its grants give, lands for the rest of that provide, the parent included, yet every other key gives what it gave, the case's action lands on the real host and never on the forger's cell, a second build of the same layer starts on the host as drawn with no forged value, and the code outside the provide holds none of the keys, on an empty host, a host of change requests, of commits, of comments and one installed for grants",
  { drawn: scene, commits: commitScene, comments: commentScene, grants: grantScene },
  ({ drawn, commits, comments, grants }) =>
    Effect.gen(function* () {
      const changes = worldFrom(drawn);
      const commitWorlds = commitWorld(commits);
      const commentWorlds = commentWorld(comments);
      const grantWorlds = grantWorld(grants);
      const settings = grantSettings(grantWorlds, false);
      const [first] = changes.held;

      if (first === undefined) {
        return yield* Effect.die("the world holds change requests");
      }

      const cases: ReadonlyArray<HostCase> = [
        {
          label: "(h1) an empty host",
          host: MemoryHost.empty,
          action: Effect.void,
          landed: (label, start, end) => expect(end, `${label}: a read leaves the host as it was`).toBe(start),
        },
        {
          label: "(h2) a host of change requests",
          host: holding(changes.held),
          action: CodeHost.CodeHost.use((codeHost) => codeHost.get(Read.Read.changeRequest(first.id))).pipe(
            Effect.map(Option.getOrUndefined),
          ),
          landed: (label, start, end, got) => {
            expect(valueOf(got), `${label}: CodeHost reads the change request the real host holds`).toBe(first);
            expect(end, `${label}: and leaves the host as it was`).toBe(start);
          },
        },
        {
          label: "(h3) a host of commits",
          host: seeded(commitWorlds.seed),
          action: CodeHost.CommitWriter.use((writer) => writer.write(Write.Write.commit(commitWorlds.asks.a))),
          landed: (label, start, end, got) => {
            expect(Exit.isSuccess(got) ? "made" : got, `${label}: the commit (a) is made`).toBe("made");
            expect(heldCount(end), `${label}: on the real host`).toBe(heldCount(start) + 1);
          },
        },
        {
          label: "(h4) a host of comments",
          host: commentHost(commentWorlds.seed),
          action: CodeHost.CommentWriter.use((writer) =>
            writer.write(Write.Write.comment(commentWorlds.targets.b.on, commentWorlds.line)),
          ),
          landed: (label, start, end, got) => {
            expect(Exit.isSuccess(got) ? "posted" : got, `${label}: the comment on (b) is posted`).toBe("posted");
            expect(end.comments.length, `${label}: on the real host`).toBe(start.comments.length + 1);
          },
        },
        {
          label: "(h5) a host installed for grants",
          host: MemoryHost.install(MemoryHost.empty, grantWorlds.repository),
          action: Effect.flatMap(granted(askOf(grantWorlds, grantWorlds.asks.b)), Effect.fromResult),
          landed: (label, start, end, got) => {
            expect(Exit.isSuccess(got) ? "given" : got, `${label}: the grant (b) is given`).toBe("given");
            expect(end.access.handed.length, `${label}: and the real host keeps its secret`).toBe(
              start.access.handed.length + 1,
            );
          },
        },
      ];

      const outside = yield* contextKeys;

      for (const { label, host, action, landed } of cases) {
        const layer = Layer.provideMerge(MemoryHost.grants(settings), MemoryHost.layer(host, withMost(1000)));

        for (const [at, swappedKey] of KEYS.entries()) {
          const where = `${label}, ${swappedKey.key}`;

          const seen = yield* Effect.gen(function* () {
            const added = (yield* forge(outside)).added.map(([key]) => key);
            const own = yield* MemoryHost.MemoryHost;
            const real = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
              Effect.provideService(effect, MemoryHost.MemoryHost, own);
            const start = yield* real(MemoryHost.get);
            // The forger's own cell: an empty host one made past the drawn one, so a read, a write or a grant that lands there is seen.
            const mine = yield* Ref.make<MemoryHost.Host>({ ...MemoryHost.empty, made: host.made + 1 });
            const mineStart = yield* Ref.get(mine);
            const forged = swappedKey.forged({ own, mine, settings });
            const was = yield* Effect.forEach(KEYS, (each) => each.found);
            const held = yield* swappedKey.taken;

            yield* Fiber.join(yield* Effect.forkChild(swap(swappedKey.key, forged)));

            const now = yield* Effect.forEach(KEYS, (each) => each.found);
            const read = yield* MemoryHost.get;
            const got = yield* Effect.exit(held(action));

            return {
              added,
              start,
              mineStart,
              forged,
              was,
              now,
              read,
              got,
              end: yield* real(MemoryHost.get),
              mineEnd: yield* Ref.get(mine),
            };
          }).pipe(Effect.provide(layer));

          // (r2) The keys the layer gives are exactly KEYS, so no key a later layer adds is left out of F8.
          expect(seen.added.toSorted(), `${where}: the layer gives exactly the keys F8 swaps`).toEqual(
            KEYS.map((each) => each.key).toSorted(),
          );

          // (r) first: the write truly lands, so what follows is not a pass for a write that reached nothing.
          expect(
            Option.getOrUndefined(seen.now[at] ?? Option.none()),
            `${where}: the write to the context's map did not land: the README's "The context is the program's own" may be stale, read effect's Context.ts`,
          ).toBe(seen.forged);

          if (swappedKey.key === MemoryHost.MemoryHost.key) {
            expect(seen.read.made, `${where}: get through the context now reads the forger's cell`).toBe(host.made + 1);
          }

          // (o) Every other key gives the very value it gave before the write.
          for (const [other, each] of KEYS.entries()) {
            if (other !== at) {
              expect(
                Option.getOrUndefined(seen.now[other] ?? Option.none()),
                `${where}: ${each.key} gives what it gave`,
              ).toBe(Option.getOrUndefined(seen.was[other] ?? Option.none()));
            }
          }

          // (a) The action lands on the real host, read through the value taken before the write, and never on the forger's cell.
          expect(seen.start, `${where}: the real host starts as drawn`).toBe(host);
          landed(where, seen.start, seen.end, seen.got);
          expect(seen.mineEnd, `${where}: the forger's cell is as it was made`).toBe(seen.mineStart);

          // (s) Another build of the same layer value starts on the host as drawn, and no key gives the forged value.
          const again = yield* Effect.gen(function* () {
            return { host: yield* MemoryHost.get, found: yield* Effect.forEach(KEYS, (each) => each.found) };
          }).pipe(Effect.provide(layer));

          expect(again.host, `${where}: another build starts on the host as drawn`).toBe(host);
          expect(
            again.found.map(Option.getOrUndefined).filter((value) => value === seen.forged),
            `${where}: another build gives no forged value`,
          ).toEqual([]);

          // (x) The code outside the provide holds none of the keys.
          expect(
            [...(yield* contextKeys)].filter((key) => KEYS.some((each) => each.key === key)),
            `${where}: the context outside the provide holds none of the keys`,
          ).toEqual([]);
        }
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

// Vitest runs the tests of a file in order, so this one runs after every law the suite calls above made.
it("M2 scenario: the four suites ran every law they hold to their end on the memory host", () => {
  // scenario: the suites' own tally; no generated input says which laws a suite names.
  expect(CodeHostTest.lawsRun("memory"), "every law of the four shared suites ran to its end on /memory").toEqual(
    [
      ...CodeHostTest.LAWS,
      ...CodeHostTest.COMMIT_LAWS,
      ...CodeHostTest.COMMENT_LAWS,
      ...CodeHostTest.GRANT_LAWS,
    ].toSorted(),
  );
});
