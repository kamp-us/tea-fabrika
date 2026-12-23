import { expect, it } from "@effect/vitest";
import { Arbitrary, Deferred, Effect, Fiber, Option, PubSub, Result, Stream } from "effect";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { vi } from "vitest";

import { changeScene, changeWorld } from "./ChangeRequest.test-support.ts";
import { path, SEED, withMost } from "./CodeHost.test-support.ts";
import { lawsRun, WATCH_LAWS, watches, type WatchSubject } from "./CodeHostTest.test-support.ts";
import { HostRefused, type ReadError, WriteMayHaveApplied } from "./Errors.ts";
import { ChangeRequest, ChangeRequests, Check, CodeHost } from "./index.ts";
import { changeHost } from "./MemoryChangeRequests.test-support.ts";
import * as MemoryHost from "./MemoryHost.ts";
import { holdReviewCheckSeed } from "./MemoryReviewCheck.test-support.ts";
import { Read } from "./Read.ts";
import { check, plainChecks } from "./ReviewCheck.test-support.ts";

vi.mock("effect/SubscriptionRef", { spy: true });

const update = (step: Parameters<typeof MemoryHost.update>[0]) =>
  Effect.orDie(MemoryHost.update(step));
const subject: WatchSubject<MemoryHost.MemoryHost> = {
  host: (seed, settings) => MemoryHost.layer(holdReviewCheckSeed(seed), settings),
  // The memory host pushes each change, so a watcher has it at once.
  settle: Effect.void,
  // The memory host holds the error it was made to fail with, so a watch fails with that very object.
  sameFailure: (watched, got) => expect(watched).toBe(got),
  add: (row) => update((host) => MemoryHost.add(host, row)),
  change: (row) => update((host) => MemoryHost.change(host, row)),
  addReview: (id, row) => update((host) => MemoryHost.addReview(host, id, row)),
  dismissReview: (id, index) => update((host) => MemoryHost.dismissReview(host, id, index)),
  setCheck: (repository, commit, row) =>
    update((host) => MemoryHost.setCheck(host, repository, commit, row)),
  fail: (name, error) =>
    update((host) =>
      Result.succeed(
        Option.match(error, {
          onNone: () => MemoryHost.answer(host, name),
          onSome: (failure) => MemoryHost.fail(host, name, failure),
        }),
      ),
    ),
};

/** A watch through the root service, as a program over any host makes it. */
const rootWatch = <A>(read: Read<A>): Stream.Stream<A, ReadError, CodeHost.CodeHost> =>
  Stream.unwrap(CodeHost.CodeHost.useSync((host) => host.watch(read)));
/** The two ways to watch the memory host: its own entry point's, and the root service's. */
const watchers: ReadonlyArray<
  readonly [
    string,
    <A>(read: Read<A>) => Stream.Stream<A, ReadError, MemoryHost.MemoryHost | CodeHost.CodeHost>,
  ]
> = [
  ["memory entry point", MemoryHost.watch],
  ["root service", rootWatch],
];

const suite = "memory watches";
watches(suite, subject, { runs: 100, timeout: 5000 });

it("scenario: the memory watch suite ran every shared law", () => {
  expect(lawsRun(suite)).toEqual(WATCH_LAWS);
});

it.effect("CW5 scenario: take, failure and interruption release the memory subscription", () =>
  Effect.gen(function* () {
    const ask = Read.changeRequests(path("Ab/c"), new ChangeRequest.Filter({}));
    for (const [label, watching] of watchers) {
      const watch = watching(ask);
      // The pinned source subscribes in scope. Only a live subscriber retains subsequent writes, not replay.
      const changes = vi.mocked(SubscriptionRef.changes);
      const error = new HostRefused({ reason: "denied" });
      for (const mode of ["take", "failure", "interrupt"]) {
        changes.mockClear();
        if (mode === "take") {
          expect(yield* Stream.runCollect(watch.pipe(Stream.take(1)))).toEqual([[]]);
        } else {
          const ready = yield* Deferred.make<void>();
          const fiber = yield* watch.pipe(
            Stream.tap(() => Deferred.succeed(ready, undefined)),
            Stream.runDrain,
            Effect.forkChild({ startImmediately: true }),
          );
          yield* Deferred.await(ready);
          if (mode === "failure") {
            yield* subject.fail(ask.name, Option.some(error));
            expect(yield* Effect.flip(Fiber.join(fiber))).toBe(error);
          } else {
            yield* Fiber.interrupt(fiber);
          }
        }
        const cell = changes.mock.calls[0]?.[0];
        if (cell === undefined) return yield* Effect.die("the watch did not use the memory source");
        yield* subject.fail(ask.name, Option.none());
        expect(yield* PubSub.size(cell.pubsub), `${label} ${mode}`).toBe(0);
      }
    }
  }).pipe(Effect.provide(MemoryHost.layer(MemoryHost.empty, withMost(10)))),
);

it.effect(
  "CW5 scenario: a failed pull releases its subscription before the caller exits scope",
  () =>
    Effect.gen(function* () {
      const ask = Read.changeRequests(path("Ab/c"), new ChangeRequest.Filter({}));
      for (const [label, watching] of watchers) {
        const changes = vi.mocked(SubscriptionRef.changes);
        changes.mockClear();
        const pull = yield* Stream.toPull(watching(ask));
        expect(yield* pull).toEqual([[]]);
        const cell = changes.mock.calls[0]?.[0];
        if (cell === undefined) return yield* Effect.die("the watch did not use the memory source");

        const error = new HostRefused({ reason: "denied" });
        yield* subject.fail(ask.name, Option.some(error));
        yield* subject.fail(ask.name, Option.none());
        expect(yield* PubSub.size(cell.pubsub), label).toBeGreaterThan(0);
        expect(yield* Effect.flip(pull)).toBe(error);
        yield* subject.fail(ask.name, Option.some(error));
        expect(yield* PubSub.size(cell.pubsub), label).toBe(0);
        yield* subject.fail(ask.name, Option.none());
      }
    }).pipe(Effect.provide(MemoryHost.layer(MemoryHost.empty, withMost(10)))),
);

// CW8. Plant: make the memory host `Polled`, so the idle consumer gets only the last change.
it.effect.prop(
  "CW8 a memory watcher that has not pulled still gets each change in order when it pulls",
  { drawn: changeScene },
  ({ drawn }) => {
    const world = changeWorld(drawn);
    const { repository, newest, marker } = world;
    const host = changeHost({
      branches: world.branches,
      author: world.author.account,
      changeRequests: [],
      issues: [],
    });
    return Effect.gen(function* () {
      const states = [
        check(marker, "Pending"),
        check(marker, "Passed"),
        check(marker, "Failed"),
        check(marker, "None"),
      ];
      for (const [label, watching] of watchers) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const pull = yield* Stream.toPull(
              watching(Read.checks(repository, newest)).pipe(Stream.rechunk(1)),
            );
            yield* pull;
            for (const row of states) yield* subject.setCheck(repository, newest, row);
            for (const row of states) {
              expect(
                (yield* pull).map((set) => plainChecks(set.checks)),
                label,
              ).toEqual([plainChecks([row])]);
            }
          }),
        );
      }
    }).pipe(Effect.provide(MemoryHost.layer(host, withMost(10))));
  },
  { arbitrary: { runs: 100, seed: SEED } },
);

it.effect("CW2 scenario: open, close and post-check writers publish only applied changes", () =>
  Effect.gen(function* () {
    const [draw] = yield* Arbitrary.sampleEffect(changeScene, { count: 1, seed: SEED });
    if (draw === undefined) return yield* Effect.die("the world was not drawn");
    const world = changeWorld(draw);
    const { repository, newest } = world;
    const reads = Read.changeRequests(repository, new ChangeRequest.Filter({}));
    const checks = Read.checks(repository, newest);
    const stop = new HostRefused({ reason: "denied" });
    const trouble = (writer: "open" | "close" | "postCheck", applies: boolean) =>
      update((host) =>
        Result.succeed(MemoryHost.trouble(host, writer, new MemoryHost.Unclear({ applies }))),
      );
    const clear = (writer: "open" | "close" | "postCheck") =>
      update((host) => Result.succeed(MemoryHost.clear(host, writer)));
    const host = changeHost({
      branches: world.branches,
      author: world.author.account,
      changeRequests: [],
      issues: [],
    });
    yield* Effect.gen(function* () {
      const pull = yield* Stream.toPull(rootWatch(reads).pipe(Stream.rechunk(1)));
      expect(yield* pull).toEqual([[]]);
      yield* trouble("open", false);
      expect(yield* Effect.flip(ChangeRequests.open(repository, world.asks[1]))).toEqual(
        new WriteMayHaveApplied({}),
      );
      yield* clear("open");
      const opened = yield* ChangeRequests.open(repository, world.asks[0]);
      const edited = new ChangeRequest.Draft({
        ...opened,
        _tag: "Draft",
        title: `${world.marker} edited`,
      });
      // A distinct state after each write prevents a later publication from hiding a missed one.
      yield* subject.change(edited);
      yield* trouble("close", false);
      expect(yield* Effect.flip(ChangeRequests.close(opened.id))).toEqual(
        new WriteMayHaveApplied({}),
      );
      yield* trouble("close", true);
      expect(yield* Effect.flip(ChangeRequests.close(opened.id))).toEqual(
        new WriteMayHaveApplied({}),
      );
      const closed = new ChangeRequest.Closed({ ...edited, _tag: "Closed" });
      const closedSentinel = new ChangeRequest.Closed({
        ...closed,
        title: `${world.marker} closed`,
      });
      yield* subject.change(closedSentinel);
      yield* clear("close");
      yield* trouble("open", true);
      expect(yield* Effect.flip(ChangeRequests.open(repository, world.asks[1]))).toEqual(
        new WriteMayHaveApplied({}),
      );
      const forked = new ChangeRequest.Open({
        ...world.remote,
        id: new ChangeRequest.ChangeRequestId({
          repository,
          number: ChangeRequest.ChangeNumber.make(2),
        }),
        source: new ChangeRequest.SourceBranch({
          repository: Option.some(world.other),
          name: world.asks[1].source.name,
        }),
        target: world.asks[1].target,
        newest: world.forkCommit,
      });
      const closedFork = yield* ChangeRequests.close(forked.id);
      yield* subject.fail(reads.name, Option.some(stop));
      for (const rows of [
        [opened],
        [edited],
        [closed],
        [closedSentinel],
        [closedSentinel, forked],
        [closedSentinel, closedFork],
      ]) {
        expect(yield* Effect.option(pull)).toEqual(Option.some([rows]));
      }
      expect(yield* Effect.flip(pull)).toBe(stop);

      const pullChecks = yield* Stream.toPull(rootWatch(checks).pipe(Stream.rechunk(1)));
      expect((yield* pullChecks).map((set) => set.checks)).toEqual([[]]);
      const pending = check(world.marker, "Pending");
      const passed = check(world.marker, "Passed");
      const sentinel = check(world.marker, "None");
      const post = ({ name, state }: Check.Check) =>
        Check.postCheck(repository, newest, { name, state });
      const beforePassed = check(world.marker, "Failed");
      expect(yield* post(pending)).toEqual(pending);
      yield* subject.setCheck(repository, newest, beforePassed);
      yield* trouble("postCheck", true);
      expect(yield* Effect.flip(post(passed))).toEqual(new WriteMayHaveApplied({}));
      yield* subject.setCheck(repository, newest, pending);
      yield* trouble("postCheck", false);
      expect(yield* Effect.flip(post(check(world.marker, "Failed")))).toEqual(
        new WriteMayHaveApplied({}),
      );
      yield* clear("postCheck");
      expect(yield* post(sentinel)).toEqual(sentinel);
      yield* subject.fail(checks.name, Option.some(stop));
      for (const row of [pending, beforePassed, passed, pending, sentinel]) {
        const answer = yield* Effect.option(pullChecks);
        expect(Option.map(answer, (chunk) => chunk.map((set) => plainChecks(set.checks)))).toEqual(
          Option.some([plainChecks([row])]),
        );
      }
      expect(yield* Effect.flip(pullChecks)).toBe(stop);
    }).pipe(Effect.provide(MemoryHost.layer(host, withMost(10))));
  }),
);
