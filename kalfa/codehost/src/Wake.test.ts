// K2 to K5: a polled watch that a host can wake. On a hand-built `Reads` and `Wakes` through `CodeHost.make`, with the test clock: a
// sign reads at once and starts the wait again (K2), signs before a read are one read and none is lost (K3), nothing is read while
// nobody pulls (K4), and a stopped watch lets go of its signs while an ended sign stream leaves the poll (K5). No adapter is used.
import { expect, it } from "@effect/vitest";
import {
  Arbitrary,
  Deferred,
  Duration,
  Effect,
  Fiber,
  Option,
  PubSub,
  Ref,
  Scope,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

import {
  between,
  finished,
  SEED,
  truthfulReads,
  turns,
  withMost,
} from "./CodeHost.test-support.ts";
import * as CodeHost from "./CodeHost.ts";
import * as Read from "./Read.ts";
import * as Review from "./Review.ts";
import { reviewCheckScene } from "./ReviewCheck.test-support.ts";

const run = { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 };

/** What the stand-in host holds and counts: the answer its read gives now, how many reads ran, and a gate a read waits on when set. */
interface Stand {
  readonly answer: Ref.Ref<ReadonlyArray<Review.Review>>;
  readonly reads: Ref.Ref<number>;
  readonly gate: Ref.Ref<Option.Option<Deferred.Deferred<void>>>;
  /** The wake's own scope opened and closed, and its sign stream started and let go, each counted. */
  readonly opened: Ref.Ref<number>;
  readonly closed: Ref.Ref<number>;
  readonly started: Ref.Ref<number>;
  readonly letGo: Ref.Ref<number>;
  readonly hub: PubSub.PubSub<void>;
}

const stand = Effect.gen(function* () {
  return {
    answer: yield* Ref.make<ReadonlyArray<Review.Review>>([]),
    reads: yield* Ref.make(0),
    gate: yield* Ref.make(Option.none<Deferred.Deferred<void>>()),
    opened: yield* Ref.make(0),
    closed: yield* Ref.make(0),
    started: yield* Ref.make(0),
    letGo: yield* Ref.make(0),
    hub: yield* PubSub.unbounded<void>(),
  } satisfies Stand;
});

/** An adapter whose review read counts itself, waits on the gate when one is set, and answers what the cell holds. */
const readsOf = (held: Stand): Read.Reads => ({
  ...truthfulReads([]),
  reviews: () =>
    Effect.gen(function* () {
      yield* Ref.update(held.reads, (count) => count + 1);
      const gate = yield* Ref.get(held.gate);
      if (Option.isSome(gate)) yield* Deferred.await(gate.value);
      return yield* Ref.get(held.answer);
    }),
});

/**
 * Signs from the hub, subscribed when the effect runs. The subscription lives in `outer`, a scope the test holds, so only the watch
 * itself can let go of the sign stream; the wake's own part of the watch's scope is counted. With `ends`, the stream ends after that
 * many signs.
 */
const wakeOf = (held: Stand, outer: Scope.Scope, ends: Option.Option<number>): Read.Wake =>
  Effect.gen(function* () {
    yield* Effect.acquireRelease(
      Ref.update(held.opened, (count) => count + 1),
      () => Ref.update(held.closed, (count) => count + 1),
    );
    const subscription = yield* Scope.provide(PubSub.subscribe(held.hub), outer);
    const signs = Stream.fromSubscription(subscription).pipe(
      Stream.onStart(Ref.update(held.started, (count) => count + 1)),
      Stream.ensuring(Ref.update(held.letGo, (count) => count + 1)),
    );
    return Option.match(ends, {
      onNone: () => signs,
      onSome: (count) => Stream.take(signs, count),
    });
  });

/** Every kind of read wakes on the same signs: these laws watch one kind. */
const wakesOf = (wake: Read.Wake): Read.Wakes => ({
  hostSettings: () => wake,
  changeRequest: () => wake,
  changeRequests: () => wake,
  reviews: () => wake,
  checks: () => wake,
  issue: () => wake,
  issues: () => wake,
  issueComments: () => wake,
  closingIssues: () => wake,
});

const sign = (held: Stand) => PubSub.publish(held.hub, undefined);
const reads = (held: Stand) => Ref.get(held.reads);

/** A watch of one review read on the stand-in, polled every `every` and woken by the hub. */
const watching = (
  held: Stand,
  every: Duration.Duration,
  outer: Scope.Scope,
  read: Read.Read<Review.ReviewList>,
  ends: Option.Option<number> = Option.none(),
) =>
  CodeHost.make(
    readsOf(held),
    withMost(10),
    CodeHost.Watching.Polled(every, wakesOf(wakeOf(held, outer, ends))),
  ).watch(read);

// (c) The interval in whole seconds and where in it a sign comes, in thousandths of the interval; the edges, 1 ms and 1 ms short of the
// interval, are run on every draw.
const timing = Arbitrary.all({ seconds: between(1, 3600), into: between(1, 999) });
const offsets = (every: Duration.Duration, into: number): ReadonlyArray<Duration.Duration> => {
  const millis = Duration.toMillis(every);
  return [1, Math.max(1, Math.floor((millis * into) / 1000)), millis - 1].map(Duration.millis);
};
const shown = (answer: ReadonlyArray<Review.ReviewList>) => answer.map((each) => each.reviews);

// K2. Plant: ignore signs (sleep only); keep a fixed grid (`Schedule.fixed`); read on the sign but keep the old timer (an extra read at
// the old tick).
it.effect.prop(
  "K2 a sign reads at once, gives a changed answer at that instant, and starts the wait again: the next timed read comes one interval after the sign, not at the old tick",
  { world: reviewCheckScene, timing },
  ({ world, timing: { seconds, into } }) => {
    const every = Duration.seconds(seconds);
    const read = Read.Read.reviews(world.id);
    return Effect.forEach(
      offsets(every, into),
      (offset) =>
        Effect.scoped(
          Effect.gen(function* () {
            const held = yield* stand;
            const outer = yield* Effect.scope;
            const pull = yield* Stream.toPull(
              watching(held, every, outer, read).pipe(Stream.rechunk(1)),
            );
            expect(shown(yield* pull)).toEqual([[]]);
            expect(yield* reads(held), "the first read").toBe(1);
            const waiting = yield* Effect.forkChild(pull, { startImmediately: true });
            yield* TestClock.adjust(offset);
            expect(yield* reads(held), "nothing before the sign").toBe(1);
            yield* Ref.set(held.answer, [world.approval]);
            yield* sign(held);
            yield* turns;
            expect(yield* reads(held), "the sign reads at once").toBe(2);
            expect(
              shown(yield* finished(waiting, "the woken read")),
              "the changed answer, at the sign",
            ).toEqual([[world.approval]]);
            const after = yield* Effect.forkChild(pull, { startImmediately: true });
            yield* TestClock.adjust(Duration.subtract(every, Duration.millis(1)));
            expect(
              yield* reads(held),
              "no read at the old tick, nor before one interval after the sign",
            ).toBe(2);
            yield* TestClock.adjust(Duration.millis(1));
            expect(yield* reads(held), "the timed read, one interval after the sign").toBe(3);
            expect(after.pollUnsafe(), "an equal answer gives nothing").toBe(undefined);
          }),
        ),
      { discard: true },
    );
  },
  run,
);

// K3. Plant: an unbounded queue of signs (k reads); subscribe after the first read; clear the pending sign after each read.
it.effect.prop(
  "K3 signs before a read are one read, and none is lost: k signs during one read give exactly one more read, right after it, and a sign during the first read gives a second read at once",
  { world: reviewCheckScene, timing, k: between(1, 5) },
  ({ world, timing: { seconds, into }, k }) => {
    const every = Duration.seconds(seconds);
    const read = Read.Read.reviews(world.id);
    const [, offset = Duration.millis(1)] = offsets(every, into);
    const during = Effect.scoped(
      Effect.gen(function* () {
        const held = yield* stand;
        const outer = yield* Effect.scope;
        const pull = yield* Stream.toPull(
          watching(held, every, outer, read).pipe(Stream.rechunk(1)),
        );
        expect(shown(yield* pull)).toEqual([[]]);
        const waiting = yield* Effect.forkChild(pull, { startImmediately: true });
        yield* TestClock.adjust(offset);
        const gate = yield* Deferred.make<void>();
        yield* Ref.set(held.gate, Option.some(gate));
        yield* sign(held);
        yield* turns;
        expect(yield* reads(held), "the woken read is held").toBe(2);
        for (const _ of Array.from({ length: k })) yield* sign(held);
        yield* turns;
        yield* Ref.set(held.gate, Option.none());
        yield* Deferred.succeed(gate, undefined);
        yield* turns;
        expect(yield* reads(held), `${k} signs during a read are one more read, at once`).toBe(3);
        yield* TestClock.adjust(Duration.subtract(every, Duration.millis(1)));
        expect(yield* reads(held), "and no other until the wait ends").toBe(3);
        expect(waiting.pollUnsafe(), "equal answers give nothing").toBe(undefined);
      }),
    );
    const first = Effect.scoped(
      Effect.gen(function* () {
        const held = yield* stand;
        const outer = yield* Effect.scope;
        const gate = yield* Deferred.make<void>();
        yield* Ref.set(held.gate, Option.some(gate));
        const pull = yield* Stream.toPull(
          watching(held, every, outer, read).pipe(Stream.rechunk(1)),
        );
        const opening = yield* Effect.forkChild(pull, { startImmediately: true });
        yield* turns;
        expect(yield* reads(held), "the first read is held").toBe(1);
        yield* Ref.set(held.answer, [world.request]);
        yield* sign(held);
        yield* turns;
        yield* Ref.set(held.gate, Option.none());
        yield* Deferred.succeed(gate, undefined);
        yield* turns;
        expect(
          shown(yield* finished(opening, "the first answer")),
          "the answer of the held read",
        ).toEqual([[world.request]]);
        const next = yield* Effect.forkChild(pull, { startImmediately: true });
        yield* turns;
        expect(yield* reads(held), "a sign during the first read is a second read, at once").toBe(
          2,
        );
        expect(next.pollUnsafe(), "its answer is equal").toBe(undefined);
      }),
    );
    return Effect.andThen(during, first);
  },
  run,
);

// K4. Plant: read in a forked fiber on each sign; buffer answers.
it.effect.prop(
  "K4 no read while nobody pulls: signs while the caller holds the watch but does not pull send nothing, however many and however far the clock moves short of the interval, and the next pull reads once, at once, the answer now",
  { world: reviewCheckScene, timing, signs: between(1, 5) },
  ({ world, timing: { seconds, into }, signs }) => {
    const every = Duration.seconds(seconds);
    const read = Read.Read.reviews(world.id);
    return Effect.forEach(
      offsets(every, into),
      (offset) =>
        Effect.scoped(
          Effect.gen(function* () {
            const held = yield* stand;
            const outer = yield* Effect.scope;
            const pull = yield* Stream.toPull(
              watching(held, every, outer, read).pipe(Stream.rechunk(1)),
            );
            expect(shown(yield* pull)).toEqual([[]]);
            for (const index of Array.from({ length: signs }, (_, each) => each)) {
              yield* Ref.set(held.answer, index % 2 === 0 ? [world.approval] : [world.request]);
              yield* sign(held);
              yield* turns;
            }
            yield* TestClock.adjust(offset);
            expect(yield* reads(held), "nothing is read while nobody pulls").toBe(1);
            yield* Ref.set(held.answer, [world.request, world.approval]);
            const back = yield* Effect.forkChild(pull, { startImmediately: true });
            yield* turns;
            expect(yield* reads(held), "one read when the caller pulls again").toBe(2);
            expect(
              shown(yield* finished(back, "the pull after the signs")),
              "the answer now",
            ).toEqual([[world.request, world.approval]]);
          }),
        ),
      { discard: true },
    );
  },
  run,
);

// K5. Plant: fork the sign forwarder as a daemon (`Effect.forkDaemon`); end the watch when the signs end (a merge that halts on either
// side).
it.effect.prop(
  "K5 a stopped watch lets go of its signs, on take and on interruption, and later signs read nothing; a sign stream that ends leaves timed reads at the interval; with no wakes the reads are at 0, one interval and two",
  { world: reviewCheckScene, timing, ends: between(0, 3), taken: between(1, 3) },
  ({ world, timing: { seconds }, ends, taken }) => {
    const every = Duration.seconds(seconds);
    const read = Read.Read.reviews(world.id);
    const answers = [[world.approval], [world.request], [world.request, world.approval]] as const;
    const released = (held: Stand, label: string) =>
      Effect.gen(function* () {
        expect(yield* Ref.get(held.opened), `${label}: the wake was opened once`).toBe(1);
        expect(yield* Ref.get(held.closed), `${label}: its scope closed`).toBe(1);
        yield* turns;
        expect(yield* Ref.get(held.letGo), `${label}: a sign stream that started was let go`).toBe(
          yield* Ref.get(held.started),
        );
        const before = yield* reads(held);
        yield* sign(held);
        yield* turns;
        expect(yield* reads(held), `${label}: a later sign reads nothing`).toBe(before);
      });
    const onTake = Effect.scoped(
      Effect.gen(function* () {
        const held = yield* stand;
        const outer = yield* Effect.scope;
        const taking = yield* watching(held, every, outer, read).pipe(
          Stream.take(taken),
          Stream.runCollect,
          Effect.forkChild({ startImmediately: true }),
        );
        for (const answer of answers.slice(0, taken - 1)) {
          yield* turns;
          yield* Ref.set(held.answer, answer);
          yield* sign(held);
        }
        yield* turns;
        expect(shown(yield* finished(taking, "the taken answers"))).toHaveLength(taken);
        yield* released(held, "take");
      }),
    );
    const onInterrupt = Effect.scoped(
      Effect.gen(function* () {
        const held = yield* stand;
        const outer = yield* Effect.scope;
        const running = yield* watching(held, every, outer, read).pipe(
          Stream.runDrain,
          Effect.forkChild({ startImmediately: true }),
        );
        yield* turns;
        yield* Fiber.interrupt(running);
        yield* released(held, "interruption");
      }),
    );
    const ended = Effect.scoped(
      Effect.gen(function* () {
        const held = yield* stand;
        const outer = yield* Effect.scope;
        const pull = yield* Stream.toPull(
          watching(held, every, outer, read, Option.some(ends)).pipe(Stream.rechunk(1)),
        );
        expect(shown(yield* pull)).toEqual([[]]);
        let count = 1;
        let waiting = yield* Effect.forkChild(pull, { startImmediately: true });
        for (const answer of answers.slice(0, ends)) {
          yield* Ref.set(held.answer, answer);
          yield* sign(held);
          yield* turns;
          count += 1;
          expect(yield* reads(held), "a sign before the stream ends reads").toBe(count);
          expect(shown(yield* finished(waiting, "a woken answer"))).toEqual([answer]);
          waiting = yield* Effect.forkChild(pull, { startImmediately: true });
        }
        yield* sign(held);
        yield* turns;
        expect(yield* reads(held), "a sign after the stream ended reads nothing").toBe(count);
        for (const _ of [1, 2]) {
          yield* TestClock.adjust(Duration.subtract(every, Duration.millis(1)));
          expect(yield* reads(held), "nothing before the interval").toBe(count);
          yield* TestClock.adjust(Duration.millis(1));
          count += 1;
          expect(yield* reads(held), "the poll goes on after the signs end").toBe(count);
        }
        expect(waiting.pollUnsafe(), "the watch has not ended").toBe(undefined);
      }),
    );
    const unwoken = Effect.scoped(
      Effect.gen(function* () {
        const held = yield* stand;
        const pull = yield* Stream.toPull(
          CodeHost.make(readsOf(held), withMost(10), CodeHost.Watching.Polled(every))
            .watch(read)
            .pipe(Stream.rechunk(1)),
        );
        expect(shown(yield* pull)).toEqual([[]]);
        const waiting = yield* Effect.forkChild(pull, { startImmediately: true });
        yield* sign(held);
        yield* turns;
        expect(yield* reads(held), "with no wakes, one read at 0").toBe(1);
        yield* TestClock.adjust(every);
        expect(yield* reads(held), "one at one interval").toBe(2);
        yield* TestClock.adjust(every);
        expect(yield* reads(held), "one at two").toBe(3);
        expect(waiting.pollUnsafe()).toBe(undefined);
      }),
    );
    return Effect.all([onTake, onInterrupt, ended, unwoken], { discard: true });
  },
  run,
);
