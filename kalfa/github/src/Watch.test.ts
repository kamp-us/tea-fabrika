import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Cause, Clock, DateTime, Deferred, Duration, Effect, Exit, Fiber, Queue, Stream } from "effect";
import { TestClock } from "effect/testing";
import {
  between,
  CancelRunUnread,
  failure,
  json,
  observedWith,
  reasonHeld,
  recordedRun,
  refusedInput,
  SEED,
  untyped,
  Zen,
  ZenUnread,
} from "./GitHub.test-support.ts";
import * as GitHub from "./GitHub.ts";
import * as TestGitHub from "./TestGitHub.ts";
import {
  badAnswer,
  cadence,
  CheckRuns,
  checkWatchSpans,
  ids,
  rendered,
  snapshot,
  watchFixture,
  watchLive,
} from "./Watch.test-support.ts";

const runs = { arbitrary: { seed: SEED, runs: runsFor({ fast: 12, full: 100 }) } };
const every = "1 second";
const immediate = { startImmediately: true };
const runOne = <A, E, R>(watch: Stream.Stream<A, E, R>) => watch.pipe(Stream.take(1), Stream.runCollect);

it.effect.prop(
  "W2 property: a forced write, invalid effective interval or bad input sends nothing",
  { n: ids },
  ({ n }) =>
    Effect.gen(function* () {
      const { input, markers } = watchFixture(n);
      const written = yield* observedWith(
        runOne(
          GitHub.watch<typeof CheckRuns>(
            untyped(CancelRunUnread),
            untyped({
              params: { ...input.params, run_id: n },
            }),
          ),
        ),
        () => Effect.succeed(json({})),
      );
      expect(written.requests).toEqual([]);
      expect(Exit.isFailure(written.exit) && Cause.hasDies(written.exit.cause)).toBe(true);
      expect(rendered(written.exit)).not.toContain(markers[0]);

      const invalid = `not-a-duration-${n}`;
      for (const each of [0, -n, Infinity, invalid]) {
        const refused = yield* observedWith(runOne(GitHub.watch(CheckRuns, input, { every: untyped(each) })), () =>
          Effect.succeed(json(snapshot(n))),
        );
        expect(refused.requests, `invalid interval ${each}`).toEqual([]);
        expect(Exit.isFailure(refused.exit) && Cause.hasDies(refused.exit.cause), `invalid interval ${each}`).toBe(
          true,
        );
        expect(rendered(refused.exit)).not.toContain(invalid);
      }

      const sent: Array<unknown> = [];
      const invalidPoll = TestGitHub.layer(
        [
          TestGitHub.answer(Zen, (request) => {
            sent.push(request);
            return "answer";
          }),
        ],
        { poll: Duration.zero },
      );
      const invalidDefault = yield* Effect.exit(runOne(GitHub.watch(Zen, {})).pipe(Effect.provide(invalidPoll)));
      expect(sent).toEqual([]);
      expect(Exit.isFailure(invalidDefault) && Cause.hasDies(invalidDefault.cause)).toBe(true);

      const refused = yield* observedWith(
        runOne(
          GitHub.watch(
            CheckRuns,
            {
              ...input,
              query: { check_name: untyped(n) },
            },
            { every },
          ),
        ),
        () => Effect.succeed(json(snapshot(n))),
      );
      expect(refused.requests).toEqual([]);
      expect(refusedInput(refused.exit, CheckRuns.route)).toBe(true);
    }),
  runs,
);

it.effect.prop(
  "W3 property: the untouched clock gives the first decoded answer, then only adjacent changes",
  { n: ids },
  ({ n }) =>
    Effect.gen(function* () {
      const { input, markers, wires } = watchFixture(n);
      const clock = yield* Clock.Clock;
      const sent: Array<number> = [];
      const values: Array<GitHub.Success<typeof CheckRuns>> = [];
      let current: (typeof wires)[number] = wires[0];
      const fake = TestGitHub.layer([
        TestGitHub.answer(CheckRuns, () => {
          sent.push(clock.currentTimeMillisUnsafe());
          return current;
        }),
      ]);
      const stream = GitHub.watch(CheckRuns, input, { every });
      expect(sent).toEqual([]);
      const reading = stream.pipe(
        Stream.take(3),
        Stream.runForEach((value) =>
          Effect.sync(() => {
            values.push(value);
          }),
        ),
      );
      const fiber = yield* Effect.forkScoped(recordedRun(reading.pipe(Effect.provide(fake))), immediate);
      expect(sent).toEqual([0]);
      expect(values).toEqual([snapshot(n)]);

      for (const [i, next] of [wires[1], wires[2], wires[3], wires[0]].entries()) {
        current = next;
        yield* TestClock.adjust(every);
        expect(sent).toEqual(Array.from({ length: i + 2 }, (_, j) => j * 1000));
        expect(values).toEqual([snapshot(n), ...(i >= 1 ? [snapshot(n + 1)] : []), ...(i === 3 ? [snapshot(n)] : [])]);
      }

      const { exit, spans } = yield* Fiber.join(fiber);
      expect(Exit.isSuccess(exit)).toBe(true);
      checkWatchSpans(
        spans,
        CheckRuns,
        sent.map(() => ({ status: 200 })),
        false,
        markers,
      );
    }),
  runs,
);

it.effect("W3 scenario: a watch with no declared success emits its first undefined", () =>
  Effect.gen(function* () {
    const run = observedWith(runOne(GitHub.watch(ZenUnread, {})), () => Effect.succeed(json({})));
    const fiber = yield* Effect.forkScoped(run, immediate);
    expect(fiber.pollUnsafe()).toBeDefined();
    const { exit, requests } = yield* Fiber.join(fiber);
    expect(exit).toEqual(Exit.succeed([undefined]));
    expect(requests).toHaveLength(1);
  }),
);

const boundary = (milliseconds: number, sent: ReadonlyArray<number>, before: ReadonlyArray<number>, at: number) =>
  Effect.gen(function* () {
    yield* TestClock.adjust(Duration.millis(milliseconds - 1));
    expect(sent).toEqual(before);
    yield* TestClock.adjust(Duration.millis(1));
    expect(sent).toEqual([...before, at]);
  });

const fakeCadence = (seconds: number, poll?: Duration.Input, override?: Duration.Input) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(0);
    const clock = yield* Clock.Clock;
    const sent: Array<number> = [];
    const layer = TestGitHub.layer(
      [
        TestGitHub.answer(Zen, () => {
          sent.push(clock.currentTimeMillisUnsafe());
          return `answer ${sent.length}`;
        }),
      ],
      poll === undefined ? undefined : { poll },
    );
    const watch = GitHub.watch(Zen, {}, override === undefined ? undefined : { every: override });
    const run = watch.pipe(Stream.take(2), Stream.runCollect, Effect.provide(layer));
    const fiber = yield* Effect.forkScoped(run, immediate);
    expect(sent).toEqual([0]);
    const wake = seconds * 1000;
    yield* boundary(wake, sent, [0], wake);
    expect(fiber.pollUnsafe()).toEqual(Exit.succeed(["answer 1", "answer 2"]));
    yield* TestClock.adjust(Duration.seconds(seconds));
    expect(sent).toEqual([0, wake]);
  });

const liveCadence = (seconds: number, extraMillis: number) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(0);
    const sent: Array<number> = [];
    const release = yield* Deferred.make<void>();
    const values = yield* Queue.unbounded<string>();
    const run = GitHub.watch(Zen, {}).pipe(
      Stream.take(3),
      Stream.runForEach((value) => Queue.offer(values, value)),
      Effect.provide(watchLive(seconds, sent, Deferred.await(release))),
    );
    const fiber = yield* Effect.forkScoped(run, immediate);
    expect(sent).toEqual([0]);
    expect(yield* Queue.take(values)).toBe("answer 1");
    const wake = seconds * 1000;
    yield* boundary(wake, sent, [0], wake);

    yield* TestClock.adjust(Duration.millis(wake + extraMillis));
    expect(sent).toEqual([0, wake]);
    expect(yield* Queue.size(values)).toBe(0);
    yield* Deferred.succeed(release, undefined);
    expect(yield* Queue.take(values)).toBe("answer 2");
    const next = 3 * wake + extraMillis;
    yield* boundary(wake, sent, [0, wake], next);
    expect(yield* Queue.take(values)).toBe("answer 3");
    yield* Fiber.join(fiber);
    yield* TestClock.adjust(Duration.seconds(seconds));
    expect(sent).toEqual([0, wake, next]);
  });

it.effect.prop(
  "W4 property: the interval comes from the layer or every, starts after each read and stops with take",
  { draw: cadence },
  ({ draw }) =>
    Effect.gen(function* () {
      yield* fakeCadence(30);
      yield* fakeCadence(draw.first, Duration.seconds(draw.first));
      yield* fakeCadence(draw.second, Duration.seconds(draw.first), Duration.seconds(draw.second));
      yield* liveCadence(draw.first, draw.extraMillis);
      yield* liveCadence(draw.second, draw.extraMillis);
    }),
  runs,
);

it.effect.prop(
  "W5 property: a failed repeat ends with its typed failure and makes no later read",
  { n: ids, before: between(1, 5) },
  ({ n, before }) =>
    Effect.gen(function* () {
      const { input, markers } = watchFixture(n);
      const refused = json({ message: "Not Found", unused: markers[2] }, 404);
      const limited = new GitHub.RateLimited({
        operation: CheckRuns.route,
        limit: "secondary",
        until: DateTime.makeUnsafe((before + 1) * 1000),
        resource: "core",
      });
      for (const ending of ["client", "decoder", "limit"] as const) {
        yield* TestClock.setTime(0);
        const values: Array<GitHub.Success<typeof CheckRuns>> = [];
        const sent: Array<number> = [];
        const run = GitHub.watch(CheckRuns, input, { every }).pipe(
          Stream.runForEach((value) =>
            Effect.sync(() => {
              values.push(value);
            }),
          ),
        );
        const watch = observedWith(run, (_request, index) =>
          Effect.gen(function* () {
            sent.push(yield* Clock.currentTimeMillis);
            return index === before
              ? ending === "limit"
                ? yield* limited
                : ending === "client"
                  ? refused
                  : badAnswer(n)
              : json(snapshot(n + index));
          }),
        );
        const fiber = yield* Effect.forkScoped(watch, immediate);
        expect(values).toEqual([snapshot(n)]);
        for (let i = 1; i <= before; i++) {
          yield* TestClock.adjust(every);
        }
        expect(values).toEqual(Array.from({ length: before }, (_, i) => snapshot(n + i)));
        expect(fiber.pollUnsafe(), ending).toBeDefined();
        const { exit, requests, spans } = yield* Fiber.join(fiber);
        const status = ending === "limit" ? undefined : ending === "client" ? 404 : 200;
        if (ending === "limit") {
          expect(failure(exit)).toBe(limited);
        } else {
          expect(reasonHeld(exit)).toMatchObject({
            operation: CheckRuns.route,
            reason:
              ending === "client"
                ? { _tag: "ClientError", status: 404, message: "Not Found" }
                : { _tag: "Undecodable", side: "answer" },
          });
        }
        expect(requests).toHaveLength(before + 1);
        yield* TestClock.adjust("3 seconds");
        expect(sent).toEqual(Array.from({ length: before + 1 }, (_, i) => i * 1000));
        checkWatchSpans(
          spans,
          CheckRuns,
          [...Array.from({ length: before }, () => ({ status: 200 })), { status, failed: true }],
          true,
          markers,
        );
      }
    }),
  runs,
);

it.effect.prop(
  "W6 property: each logical read ends a direct call child, but input refusal has none",
  { n: ids },
  ({ n }) =>
    Effect.gen(function* () {
      const { input, markers } = watchFixture(n);
      const fake = TestGitHub.layer([TestGitHub.answer(CheckRuns, () => watchFixture(n).wires[0])]);
      const bounded = yield* recordedRun(runOne(GitHub.watch(CheckRuns, input)).pipe(Effect.provide(fake)));
      expect(bounded.exit).toEqual(Exit.succeed([snapshot(n)]));
      checkWatchSpans(bounded.spans, CheckRuns, [{ status: 200 }], false, markers);

      const { owner, repo } = input.params;
      const invalid = { ...input, params: untyped({ owner, repo }) };
      const refused = yield* recordedRun(runOne(GitHub.watch(CheckRuns, invalid)).pipe(Effect.provide(fake)));
      expect(refusedInput(refused.exit, CheckRuns.route)).toBe(true);
      checkWatchSpans(refused.spans, CheckRuns, [], true, markers);
    }),
  runs,
);
