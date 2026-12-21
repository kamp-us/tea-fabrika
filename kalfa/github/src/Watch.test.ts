// W2 to W6 (ticket 1948): `GitHub.watch`, one GET read again every interval, giving its first answer and then each change. These
// laws run on the fake (`GitHubTest.layer`), the recording stand-in for `send` and services made by hand, on `TestClock`. The
// types are in Watch.types.test.ts; the live Layer's conditional repeats in GitHubLive.watch.test.ts.
import { beforeEach, expect, it } from "@effect/vitest";
import {
  Cause,
  Clock,
  Duration,
  Effect,
  Exit,
  Fiber,
  Option,
  Predicate,
  Result,
  Schema,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

import {
  CancelRunUnread,
  failure,
  json,
  observedWith,
  recordedRun,
  refusedInput,
  rendered,
  SEED,
  untyped,
  Zen,
} from "./GitHub.test-support.ts";
import * as GitHub from "./GitHub.ts";
import { liveSettings, reply } from "./GitHubLive.test-support.ts";
import { resetBounded, waitedLive, waitedService } from "./GitHubLive.wire.test-support.ts";
import * as Settings from "./Settings.ts";
import * as GitHubTest from "./TestGitHub.ts";
import {
  badAnswer,
  cadence,
  CheckRuns,
  checkWatchSpans,
  Contributors,
  endings,
  handBuilt,
  ids,
  inTurn,
  millis,
  now,
  snapshot,
  watchFixture,
} from "./Watch.test-support.ts";

beforeEach(resetBounded);

// A fixed count, as the package's other laws use: the package may not import `@kalfa/quality` (boundary B12).
const runs = { arbitrary: { seed: SEED, runs: 50 } };
const every = "1 second";
const immediate = { startImmediately: true };
const runOne = <A, E, R>(watch: Stream.Stream<A, E, R>) =>
  watch.pipe(Stream.take(1), Stream.runCollect);

/**
 * The text a run died with, when it died of one text and nothing else, as the watch's own guards die. A thrown error (a guard
 * that is missing, so the code past it breaks), a failure or a success gives a text that names no route.
 */
const dieText = (exit: Exit.Exit<unknown, unknown>): string => {
  const defect =
    Exit.isFailure(exit) && exit.cause.reasons.length === 1
      ? Cause.findDefect(exit.cause)
      : undefined;

  return defect !== undefined && Result.isSuccess(defect) && Predicate.isString(defect.success)
    ? defect.success
    : "no die of the watch's own";
};

// W2. Plants: drop the GET guard (the write sends); drop the guard for an interval that does not parse (it dies of a TypeError,
// not the watch's own text); drop the route from a die text; accept a zero or infinite interval, or fall back to `poll` when `every` is
// bad (that interval's row sends); read `poll` only when it is positive and fall back to 30 s (the hand-built row sends); swallow
// the input failure (no `Undecodable` input).
it.effect.prop(
  "W2 property: a forced write, a bad interval and bad input each end the watch before anything is sent",
  { n: ids },
  ({ n }) =>
    Effect.gen(function* () {
      const { input, markers } = watchFixture(n);
      const answered = () => Effect.succeed(json(snapshot(n)));

      const written = yield* observedWith(
        runOne(
          GitHub.watch<typeof CheckRuns>(
            untyped(CancelRunUnread),
            untyped({ params: { ...input.params, run_id: n } }),
          ),
        ),
        answered,
      );

      expect(written.requests, "a forced write").toEqual([]);
      expect(dieText(written.exit), "a forced write").toContain(CancelRunUnread.route);
      expect(rendered(written.exit)).not.toContain(markers[0]);

      const unparsable = `not-a-duration-${n}`;

      for (const each of [0, -n, Infinity, unparsable]) {
        const refused = yield* observedWith(
          runOne(GitHub.watch(CheckRuns, input, { every: untyped(each) })),
          answered,
        );

        expect(refused.requests, `interval ${each}`).toEqual([]);
        expect(dieText(refused.exit), `interval ${each}`).toContain(CheckRuns.route);
        expect(rendered(refused.exit), `interval ${each}`).not.toContain(unparsable);
        expect(rendered(refused.exit), `interval ${each}`).not.toContain(markers[0]);
      }

      const sent: Array<GitHub.Request> = [];
      const zeroPoll = handBuilt(Duration.zero, (request) => {
        sent.push(request);

        return answered();
      });
      const fromPoll = yield* Effect.exit(
        runOne(GitHub.watch(CheckRuns, input)).pipe(Effect.provide(zeroPoll)),
      );

      expect(sent, "a service whose poll is zero").toEqual([]);
      expect(dieText(fromPoll), "a service whose poll is zero").toContain(CheckRuns.route);

      const badInput = yield* observedWith(
        runOne(GitHub.watch(CheckRuns, { ...input, query: { check_name: untyped(n) } }, { every })),
        answered,
      );

      expect(badInput.requests, "bad input").toEqual([]);
      expect(refusedInput(badInput.exit, CheckRuns.route), "bad input").toBe(true);
    }),
  runs,
);

// W3. Plants: delay the first read by one interval (nothing comes out before the clock moves); compare by reference or by the
// raw body (the equal replies come out); drop every value seen before, not only the last (the final A is dropped); drop the
// first value.
it.effect.prop(
  "W3 property: on an untouched clock the first answer comes out, then only an answer that differs from the one before",
  { n: ids },
  ({ n }) =>
    Effect.gen(function* () {
      yield* TestClock.setTime(0);
      const { input, wires } = watchFixture(n);
      const sent: Array<number> = [];
      const values: Array<GitHub.Success<typeof CheckRuns>> = [];
      let current: (typeof wires)[number] = wires[0];
      const clock = yield* Clock.Clock;
      const fake = GitHubTest.layer([
        GitHubTest.answer(CheckRuns, () => {
          sent.push(clock.currentTimeMillisUnsafe());

          return current;
        }),
      ]);
      const watch = GitHub.watch(CheckRuns, input, { every });

      expect(sent, "building the stream sends nothing").toEqual([]);

      const reading = watch.pipe(
        Stream.take(3),
        Stream.runForEach((value) => Effect.sync(() => values.push(value))),
        Effect.provide(fake),
      );
      const fiber = yield* Effect.forkScoped(reading, immediate);

      expect(sent).toEqual([0]);
      expect(values).toEqual([snapshot(n)]);

      // A, equal A, B, equal B, A: the watch gives A, B, A.
      const expected = [
        [snapshot(n)],
        [snapshot(n), snapshot(n + 1)],
        [snapshot(n), snapshot(n + 1)],
      ];

      for (const [index, next] of [wires[1], wires[2], wires[3]].entries()) {
        current = next;
        yield* TestClock.adjust(every);
        expect(values, `after reply ${index + 2}`).toEqual(expected[index]);
      }

      current = wires[0];
      yield* TestClock.adjust(every);
      expect(values).toEqual([snapshot(n), snapshot(n + 1), snapshot(n)]);
      expect(Exit.isSuccess(yield* Fiber.await(fiber))).toBe(true);

      // An `Option` answer: none, none, some x, some x, none gives none, some x, none.
      const login = `login-${n}`;
      const optional: Array<Option.Option<ReadonlyArray<{ readonly login: string }>>> = [];
      const turns = inTurn(Contributors.route, [
        { status: 204, headers: {}, body: "" },
        { status: 204, headers: {}, body: "" },
        json([{ login, id: n }]),
        json([{ id: n + 1, login }]),
        { status: 204, headers: {}, body: "" },
      ]);
      const contributors = yield* Effect.forkScoped(
        GitHub.watch(Contributors, { params: { owner: "o", repo: `r-${n}` } }, { every }).pipe(
          Stream.take(3),
          Stream.runForEach((value) => Effect.sync(() => optional.push(value))),
          Effect.provide(GitHubTest.layer([turns])),
        ),
        immediate,
      );

      for (let read = 2; read <= 5; read++) {
        yield* TestClock.adjust(every);
      }

      expect(yield* Fiber.await(contributors)).toEqual(Exit.void);
      expect(optional).toEqual([Option.none(), Option.some([{ login }]), Option.none()]);
    }),
  runs,
);

/** Moves the clock to one ms before `at` and sees no new send, then to `at` and sees it. */
const boundary = (at: number, sent: ReadonlyArray<number>, before: ReadonlyArray<number>) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(at - 1);
    expect(sent, `just before ${at}`).toEqual(before);
    yield* TestClock.setTime(at);
    expect(sent, `at ${at}`).toEqual([...before, at]);
  });

/** Two reads on the fake: the first at 0, the second exactly `seconds` later, and none after the stream stops. */
const fakeCadence = (seconds: number, poll?: Duration.Input, given?: Duration.Input) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(0);
    const clock = yield* Clock.Clock;
    const sent: Array<number> = [];
    const fake = GitHubTest.layer(
      [
        GitHubTest.answer(Zen, () => {
          sent.push(clock.currentTimeMillisUnsafe());

          return `answer ${sent.length}`;
        }),
      ],
      poll === undefined ? undefined : { poll },
    );
    const watch = GitHub.watch(Zen, {}, given === undefined ? undefined : { every: given });
    const fiber = yield* Effect.forkScoped(
      watch.pipe(Stream.take(2), Stream.runCollect, Effect.provide(fake)),
      immediate,
    );
    const wake = seconds * 1000;

    expect(sent).toEqual([0]);
    yield* boundary(wake, sent, [0]);
    expect(yield* Fiber.await(fiber)).toEqual(Exit.succeed(["answer 1", "answer 2"]));
    yield* TestClock.adjust(Duration.seconds(10 * seconds));
    expect(sent, "after the stream stopped").toEqual([0, wake]);
  });

// W4. Plants: hard-code 30 s (the drawn rows wake at 30 s); ignore `every` (the third row wakes at `first`); read the live
// setting wrong (the live row); use `Schedule.fixed` (the held read's next send comes at once); read in a forked fiber on a timer
// (the held row's third send comes at 2I); keep reading after the consumer stops (a send after the stream ended).
it.effect.prop(
  "W4 property: the interval is every, else the service's poll, and starts when the last read ends; reads stop with the stream",
  { draw: cadence },
  ({ draw }) =>
    Effect.gen(function* () {
      yield* fakeCadence(30);
      yield* fakeCadence(draw.first, Duration.seconds(draw.first));
      yield* fakeCadence(draw.second, Duration.seconds(draw.first), Duration.seconds(draw.second));

      // The live Layer reads `github.poll-interval` as text.
      yield* TestClock.setTime(0);
      const interval = draw.first * 1000;
      const live = yield* waitedLive(
        GitHub.watch(Zen, {}).pipe(Stream.take(3), Stream.runCollect),
        {
          login: "",
          settings: {
            ...liveSettings({}),
            pollInterval: Schema.decodeSync(Settings.PollInterval)(`${draw.first} seconds`),
          },
        },
        (_seen, index) => reply(`answer ${index + 1}`, 200, { "content-type": "text/plain" }),
      );

      expect(live.exit).toEqual(Exit.succeed(["answer 1", "answer 2", "answer 3"]));
      expect(live.sent.map(({ at }) => at)).toEqual([0, interval, 2 * interval]);
      expect(live.slept).toEqual([interval, interval]);

      // A read held past the interval: the next one waits a whole interval from when it ended.
      yield* TestClock.setTime(0);
      const hold = interval + draw.extraMillis;
      const sent: Array<number> = [];
      const held = handBuilt(Duration.millis(interval), (_request, index) =>
        Effect.gen(function* () {
          sent.push(yield* now);

          if (index === 1) {
            yield* Effect.sleep(Duration.millis(hold));
          }

          return { status: 200, headers: {}, body: `answer ${index + 1}` };
        }),
      );
      const waited = yield* waitedService(
        GitHub.watch(Zen, {}).pipe(Stream.take(3), Stream.runCollect),
        held,
      );

      expect(waited.exit).toEqual(Exit.succeed(["answer 1", "answer 2", "answer 3"]));
      expect(sent).toEqual([0, interval, 2 * interval + hold]);
      expect(waited.slept).toEqual([interval, hold, interval]);
    }),
  runs,
);

// W5. Plants: retry at the watch level (a send after the failure); swallow the failure and keep polling (no failure, more
// sends); turn it into a die (no typed failure); give the last good value again (one value too many).
it.effect.prop(
  "W5 property: a failed read ends the watch with the failure call gives, keeps the values given before, and sends no more",
  { draw: endings },
  ({ draw }) =>
    Effect.gen(function* () {
      const { n, before, refused } = draw;
      const { input, markers } = watchFixture(n);
      const failures: ReadonlyArray<readonly [string, GitHub.Reply]> = [
        [
          "client",
          GitHubTest.refuse(CheckRuns, { status: refused, message: markers[2] }).reply(untyped({})),
        ],
        ["undecodable", badAnswer(n)],
        ["server", json({ message: markers[2] }, 502)],
        ["limited", json({ message: markers[2] }, 429)],
      ];

      for (const [name, failed] of failures) {
        yield* TestClock.setTime(0);
        const clock = yield* Clock.Clock;
        const sent: Array<number> = [];
        const values: Array<GitHub.Success<typeof CheckRuns>> = [];
        const good = Array.from({ length: before }, (_, index) => json(snapshot(n + index)));
        const turns = inTurn(CheckRuns.route, [...good, failed, json(snapshot(n + before))], () =>
          sent.push(clock.currentTimeMillisUnsafe()),
        );
        const fake = GitHubTest.layer([turns], { longestWait: "0 seconds" });
        const fiber = yield* Effect.forkScoped(
          GitHub.watch(CheckRuns, input, { every }).pipe(
            Stream.runForEach((value) => Effect.sync(() => values.push(value))),
            Effect.provide(fake),
          ),
          immediate,
        );

        for (let read = 2; read <= before + 1; read++) {
          yield* TestClock.adjust(every);
        }

        expect(fiber.pollUnsafe(), `${name}: the watch ended at the failed read`).toBeDefined();
        const exit = yield* Fiber.await(fiber);

        // What `call` gives for the same reply, at the same time.
        const called = yield* Effect.exit(
          GitHub.call(CheckRuns, input).pipe(
            Effect.provide(
              GitHubTest.layer([inTurn(CheckRuns.route, [failed])], { longestWait: "0 seconds" }),
            ),
          ),
        );

        expect(failure(exit), name).toBeDefined();
        expect(failure(exit), name).toEqual(failure(called));
        expect(values, name).toEqual(good.map((_, index) => snapshot(n + index)));
        yield* TestClock.adjust("1 minute");
        expect(sent, name).toEqual(Array.from({ length: before + 1 }, (_, index) => index * 1000));
      }
    }),
  runs,
);

// W6. Plants: put `Stream.withSpan` in place of the status-only root (the root keeps its cause); read with `Effect.fn("github.call")`
// (a child keeps its value); span only the reads that give a value (a dropped read has no child); make reads siblings of the root;
// put the filled path in an attribute (a marker in a span); count `kalfa.github.read` from 0.
it.effect.prop(
  "W6 property: one github.watch span and one direct github.call child per read, each ending with its status only",
  { draw: endings },
  ({ draw }) =>
    Effect.gen(function* () {
      const { n, before, refused } = draw;
      const { input, markers, wires } = watchFixture(n);

      // Ended by `take`: A, equal A, B; three reads, the root ends with success.
      yield* TestClock.setTime(0);
      const taken = yield* Effect.forkScoped(
        recordedRun(
          GitHub.watch(CheckRuns, input, { every }).pipe(
            Stream.take(2),
            Stream.runCollect,
            Effect.provide(
              GitHubTest.layer([
                inTurn(CheckRuns.route, [json(wires[0]), json(wires[1]), json(wires[2])]),
              ]),
            ),
          ),
        ),
        immediate,
      );

      yield* TestClock.adjust(every);
      yield* TestClock.adjust(every);

      expect(taken.pollUnsafe(), "the watch ended at its third read").toBeDefined();
      const ended = yield* Fiber.join(taken);

      expect(ended.exit).toEqual(Exit.succeed([snapshot(n), snapshot(n + 1)]));
      checkWatchSpans(ended.spans, {
        operation: CheckRuns,
        every: millis(every),
        exit: ended.exit,
        reads: [{ status: 200 }, { status: 200 }, { status: 200 }],
        markers,
      });

      // Ended by a failed read: `before` good reads, then a refusal whose message is a marker.
      yield* TestClock.setTime(0);
      const good = Array.from({ length: before }, (_, index) => json(snapshot(n + index)));
      const refusal = GitHubTest.refuse(CheckRuns, { status: refused, message: markers[2] }).reply(
        untyped({}),
      );
      const failing = yield* Effect.forkScoped(
        recordedRun(
          GitHub.watch(CheckRuns, input, { every }).pipe(
            Stream.runDrain,
            Effect.provide(GitHubTest.layer([inTurn(CheckRuns.route, [...good, refusal])])),
          ),
        ),
        immediate,
      );

      for (let read = 2; read <= before + 1; read++) {
        yield* TestClock.adjust(every);
      }

      expect(failing.pollUnsafe(), "the watch ended at the failed read").toBeDefined();
      const failed = yield* Fiber.join(failing);

      expect(Exit.isFailure(failed.exit)).toBe(true);
      checkWatchSpans(failed.spans, {
        operation: CheckRuns,
        every: millis(every),
        exit: failed.exit,
        reads: [...good.map(() => ({ status: 200 })), { status: refused, failed: true }],
        markers,
      });

      // Refused before any send: the root ends failed, with no child.
      const { owner, repo } = input.params;
      const refusedBefore = yield* recordedRun(
        runOne(
          GitHub.watch(CheckRuns, { ...input, params: untyped({ owner, repo }) }, { every }),
        ).pipe(Effect.provide(GitHubTest.layer([inTurn(CheckRuns.route, [json(wires[0])])]))),
      );

      expect(refusedInput(refusedBefore.exit, CheckRuns.route)).toBe(true);
      checkWatchSpans(refusedBefore.spans, {
        operation: CheckRuns,
        every: millis(every),
        exit: refusedBefore.exit,
        reads: [],
        markers,
      });
    }),
  runs,
);
