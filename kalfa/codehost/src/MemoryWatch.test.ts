import { expect, it } from "@effect/vitest";
import { Deferred, Effect, Fiber, Option, PubSub, Result, Stream } from "effect";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { vi } from "vitest";
import { path, withMost } from "./CodeHost.test-support.ts";
import { lawsRun, WATCH_LAWS, watches, type ReviewCheckSeed, type WatchSubject } from "./CodeHostTest.ts";
import { HostRefused } from "./Errors.ts";
import { ChangeRequest } from "./index.ts";
import * as MemoryHost from "./MemoryHost.ts";
import { Read } from "./Read.ts";

vi.mock("effect/SubscriptionRef", { spy: true });

const hold = (seed: ReviewCheckSeed): MemoryHost.Host => {
  const requests = seed.changeRequests.reduce(
    (host, row) => Result.getOrThrow(MemoryHost.add(host, row)),
    MemoryHost.empty,
  );
  return seed.commits.reduce(
    (host, { repository, commit }) =>
      Result.getOrThrow(
        MemoryHost.hold(host, repository, commit, {
          files: new Map(),
          message: "seed",
          parents: [],
        }),
      ),
    requests,
  );
};

const update = (step: Parameters<typeof MemoryHost.update>[0]) => Effect.orDie(MemoryHost.update(step));
const subject: WatchSubject<MemoryHost.MemoryHost> = {
  host: (seed, settings) => MemoryHost.layer(hold(seed), settings),
  watch: (read) => MemoryHost.watch(read),
  add: (row) => update((host) => MemoryHost.add(host, row)),
  change: (row) => update((host) => MemoryHost.change(host, row)),
  addReview: (id, row) => update((host) => MemoryHost.addReview(host, id, row)),
  dismissReview: (id, index) => update((host) => MemoryHost.dismissReview(host, id, index)),
  setCheck: (repository, commit, row) => update((host) => MemoryHost.setCheck(host, repository, commit, row)),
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

const suite = "memory watches";
watches(suite, subject, { runs: 100, timeout: 5000 });

it("scenario: the memory watch suite ran every shared law", () => {
  expect(lawsRun(suite)).toEqual(WATCH_LAWS);
});

it.effect("CW5 scenario: take, failure and interruption release the memory subscription", () =>
  Effect.gen(function* () {
    const ask = Read.changeRequests(path("Ab/c"), new ChangeRequest.Filter({}));
    const watch = subject.watch(ask);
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
      expect(yield* PubSub.size(cell.pubsub), mode).toBe(0);
    }
  }).pipe(Effect.provide(MemoryHost.layer(MemoryHost.empty, withMost(10)))),
);
