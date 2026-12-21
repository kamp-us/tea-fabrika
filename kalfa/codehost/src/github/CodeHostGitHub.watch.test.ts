// The watch laws on GitHub: the shared ones, over a fake GitHub that answers from cells and polls at a drawn interval, and the laws of a
// polled watch, CW9 and CW10, which count the requests the layer sends while the test clock moves. No law reaches real GitHub.
import { expect, it } from "@effect/vitest";
import { Arbitrary, DateTime, Duration, Effect, Fiber, Option, Result, Stream } from "effect";
import { TestClock } from "effect/testing";

import type * as Check from "../Check.ts";
import { between, failureWord, SEED, turns, withMost } from "../CodeHost.test-support.ts";
import * as CodeHost from "../CodeHost.ts";
import { lawsRun, WATCH_LAWS, watches } from "../CodeHostTest.test-support.ts";
import { Read } from "../Read.ts";
import { check, plainChecks, reviewCheckScene } from "../ReviewCheck.test-support.ts";
import { sent } from "./CodeHostGitHub.test-support.ts";
import { grantOf } from "./Grants.test-support.ts";
import { grantedEvery, hostEvery, subject } from "./Watch.test-support.ts";

const suite = "github watches";
watches(suite, subject, { runs: 100, timeout: 60_000 });

it("scenario: the GitHub watch suite ran every shared law", () => {
  expect(lawsRun(suite)).toEqual(WATCH_LAWS);
});

const run = { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 };
const watch = <A>(read: Read<A>) =>
  Stream.unwrap(CodeHost.CodeHost.useSync((host) => host.watch(read)));
const count = Effect.map(sent, (requests) => requests.length);

// (q) What the host does inside one interval: nothing, one change, two different changes, or a change and its revert.
const INTERVAL_CLASSES = ["none", "one", "two", "revert"] as const;
type IntervalClass = (typeof INTERVAL_CLASSES)[number];
const intervals = Arbitrary.array(between(0, INTERVAL_CLASSES.length - 1), {
  minLength: 0,
  maxLength: 10,
}).pipe(
  Arbitrary.map((picks) => {
    const drawn = picks.map((pick) => INTERVAL_CLASSES[pick] ?? "none");
    // Every class at least once.
    return [...drawn, ...INTERVAL_CLASSES.filter((kind) => !drawn.includes(kind))];
  }),
);
/** The fiber's answer, once it has one: a law never waits on a pull the clock did not finish. */
const finished = <A, E>(fiber: Fiber.Fiber<A, E>, label: string) =>
  Effect.suspend(() => {
    expect(fiber.pollUnsafe(), `${label}: it has its answer`).not.toBe(undefined);
    return Fiber.join(fiber);
  });
const STATES: ReadonlyArray<Check.CheckState> = ["Pending", "Passed", "Failed", "None"];

// CW9. Plant: wait one interval before the first read (`Stream.tick(every)` then read); tick eagerly with `Stream.buffer`, so a slow consumer
// gets old answers; poll at `Schedule.spaced(Duration.divide(every, 2))`.
it.effect.prop(
  "CW9 a polled watch reads at once, sends nothing before its interval, reads once per interval while pulled, gives only the later of two changes and nothing for a change and its revert, and gives a consumer back from a pause one fresh read, not old answers",
  { world: reviewCheckScene, seconds: between(1, 3600), plan: intervals },
  ({ world, seconds, plan }) => {
    const { seed, repository, head, marker } = world;
    const every = Duration.seconds(seconds);
    const read = Read.checks(repository, head);
    const set = (state: Check.CheckState) =>
      subject.setCheck(repository, head, check(marker, state));
    const shown = (answer: ReadonlyArray<Check.CheckSet>) =>
      answer.map((each) => plainChecks(each.checks));
    return Effect.gen(function* () {
      expect(new Set(plan), "the generator reaches every class").toEqual(new Set(INTERVAL_CLASSES));
      yield* set("Pending");
      let state: Check.CheckState = "Pending";
      const other = (...not: ReadonlyArray<Check.CheckState>) =>
        STATES.find((each) => !not.includes(each)) ?? "None";
      yield* Effect.scoped(
        Effect.gen(function* () {
          const pull = yield* Stream.toPull(watch(read).pipe(Stream.rechunk(1)));
          const first = yield* Effect.forkChild(pull, { startImmediately: true });
          yield* turns;
          expect(
            shown(yield* finished(first, "the first answer comes with the clock unmoved")),
          ).toEqual([plainChecks([check(marker, "Pending")])]);
          const perRead = yield* count;
          expect(perRead, "one read sends its requests").toBeGreaterThan(0);

          let waiting = yield* Effect.forkChild(pull, { startImmediately: true });
          let pending = true;
          yield* TestClock.adjust(Duration.subtract(every, Duration.millis(1)));
          expect(yield* count, "nothing is sent before the interval").toBe(perRead);
          yield* TestClock.adjust(Duration.millis(1));
          expect(yield* count, "one read when the interval ends").toBe(2 * perRead);
          expect(waiting.pollUnsafe(), "an equal answer gives nothing").toBe(undefined);

          let reads = 2;
          for (const kind of plan as ReadonlyArray<IntervalClass>) {
            if (!pending) {
              waiting = yield* Effect.forkChild(pull, { startImmediately: true });
              pending = true;
            }
            const given = (
              {
                none: () => Effect.succeed(Option.none<Check.CheckState>()),
                one: () => {
                  const next = other(state);
                  return Effect.as(set(next), Option.some(next));
                },
                two: () => {
                  const middle = other(state);
                  const last = other(state, middle);
                  return Effect.as(Effect.andThen(set(middle), set(last)), Option.some(last));
                },
                revert: () =>
                  Effect.as(Effect.andThen(set(other(state)), set(state)), Option.none()),
              } satisfies Record<
                IntervalClass,
                () => Effect.Effect<Option.Option<Check.CheckState>, never, unknown>
              >
            )[kind];
            const gives = yield* given();
            yield* TestClock.adjust(every);
            reads += 1;
            expect(yield* count, `${kind}: exactly one read for each interval`).toBe(
              reads * perRead,
            );
            if (Option.isSome(gives)) {
              state = gives.value;
              expect(shown(yield* finished(waiting, kind)), kind).toEqual([
                plainChecks([check(marker, state)]),
              ]);
              pending = false;
            } else {
              expect(waiting.pollUnsafe(), `${kind}: gives nothing`).toBe(undefined);
            }
          }

          // A consumer that stops pulling: nothing is read while it does not pull, and its next pull gives one fresh answer.
          if (pending) {
            state = other(state);
            yield* set(state);
            yield* TestClock.adjust(every);
            reads += 1;
            expect(shown(yield* finished(waiting, "the last change"))).toEqual([
              plainChecks([check(marker, state)]),
            ]);
          }
          for (const _ of [1, 2, 3, 4, 5]) {
            state = other(state);
            yield* set(state);
            yield* TestClock.adjust(every);
          }
          expect(yield* count, "nothing is read while the consumer does not pull").toBe(
            reads * perRead,
          );
          const back = yield* Effect.forkChild(pull, { startImmediately: true });
          yield* TestClock.adjust(every);
          expect(yield* count, "one read when it pulls again").toBe((reads + 1) * perRead);
          expect(shown(yield* finished(back, "back")), "the answer now, not the old ones").toEqual([
            plainChecks([check(marker, state)]),
          ]);
        }),
      );
    }).pipe(Effect.provide(hostEvery(every)(seed, withMost(10))));
  },
  run,
);

// (g) When the grant runs out: before the first read (no read passes), or after a drawn number of reads pass, part way into the next
// interval.
const timings = Arbitrary.all({
  seconds: between(1, 3600),
  passing: between(0, 4),
  // How far into the interval, in thousandths of it, never at either end.
  into: between(1, 999),
});

// CW10. Plant: hand `make` a fixed `Duration.seconds(30)`; check the grant once when the watch starts.
it.effect.prop(
  "CW10 GitHub's watch asks again every GitHub.poll of the service its layer got, and each read passes the grant's check: a grant that runs out before the first read or between two reads fails the next read HostRefused expired, with no request sent after it ran out",
  { world: reviewCheckScene, timing: timings },
  ({ world, timing: { seconds, passing, into } }) => {
    const { seed, repository, head } = world;
    const every = Duration.seconds(seconds);
    const lasts = Duration.sum(
      Duration.times(every, Math.max(0, passing - 1)),
      Duration.millis(Math.max(1, Math.floor((Duration.toMillis(every) * into) / 1000))),
    );
    return Effect.gen(function* () {
      const grant = yield* grantOf(
        repository,
        ["read"],
        DateTime.addDuration(yield* DateTime.now, lasts),
      );
      yield* Effect.gen(function* () {
        // Before the first read: the grant ran out before the watch starts.
        if (passing === 0) yield* TestClock.adjust(lasts);
        const pull = yield* Stream.toPull(watch(Read.checks(repository, head)));
        const failing = Effect.gen(function* () {
          for (;;) yield* pull;
        }).pipe(Effect.flip);
        const failure = yield* Effect.forkChild(failing, { startImmediately: true });
        const perRead = yield* count;
        for (const read of Array.from({ length: passing }, (_, index) => index + 1)) {
          expect(yield* count, `read ${read} was sent`).toBe(read * perRead);
          yield* TestClock.adjust(every);
        }
        const error = yield* finished(failure, "the read after the grant ran out");
        expect(failureWord(error)).toBe("HostRefused expired");
        expect(yield* count, "no request after the grant ran out").toBe(passing * perRead);
        expect(Result.isFailure(yield* Effect.result(pull)), "the watch stays failed").toBe(true);
      }).pipe(Effect.scoped, Effect.provide(grantedEvery(every, grant)(seed, withMost(10))));
    });
  },
  run,
);

// CW7, GitHub's part: the core's tests do not import this adapter, so it is checked here.
it.effect(
  "CW7 scenario: GitHub's layer and a grant's layer each give a CodeHost whose watch is a function",
  () =>
    Effect.gen(function* () {
      const [world] = yield* Arbitrary.sampleEffect(reviewCheckScene, { count: 1, seed: SEED });
      if (world === undefined) return yield* Effect.die("the world was not drawn");
      const plain = yield* CodeHost.CodeHost.pipe(
        Effect.provide(hostEvery(Duration.seconds(30))(world.seed, withMost(10))),
      );
      expect(plain.watch).toBeTypeOf("function");
      const grant = yield* grantOf(
        world.repository,
        ["read"],
        DateTime.addDuration(yield* DateTime.now, Duration.hours(1)),
      );
      const granted = yield* CodeHost.CodeHost.pipe(
        Effect.provide(grantedEvery(Duration.seconds(30), grant)(world.seed, withMost(10))),
      );
      expect(granted.watch).toBeTypeOf("function");
    }),
);
