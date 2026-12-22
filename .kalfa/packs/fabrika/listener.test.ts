// RQ2, LW4's shell half, LW8, LW9 and LW10: the real listener, bound as the start file summons it, on one memory journal and Effect's
// TestClock, with a recording stand-in Reader. A life is one run of a finite input on the same opened journal; the next run is the
// restart. The memory journal keeps a step's events out of a law's sight, so LW8's events are held in listener.watches.test.ts.
import { expect, expectTypeOf, it } from "@effect/vitest";
import { Journal, Program, Tool } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Context, Duration, Effect, Layer, Result, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";

import * as listener from "./listener.fab.ts";
import {
  at,
  between,
  everies,
  MINUTE,
  pick,
  REPO,
  requestOf,
  SEED,
  subjectIn,
} from "./listener.test-support.ts";
import pack from "./package.json" with { type: "json" };

const check = (fast: number, full: number) => ({
  arbitrary: { runs: runsFor({ fast, full }), seed: SEED },
});

const program = Result.getOrThrow(
  Program.bind(
    { declaration: listener.declaration, implementation: listener.implementation },
    { name: "/packs/fabrika/listener" },
  ),
);

type Call = typeof listener.read.input.Type;
type Input = Stream.Success<Parameters<ReturnType<typeof program>>[0]>;
type Shown = {
  readonly watches: Record<string, { readonly checked?: unknown; readonly due?: unknown }>;
};

const argsOf = (minimum: Duration.Duration, catchUp: Duration.Duration) => ({
  repo: REPO,
  "min-watch-interval": minimum,
  "catch-up-every": catchUp,
});

/** One opened memory journal, a recording Reader, and lives run on both. */
const lab = (args: ReturnType<typeof argsOf>) =>
  Effect.gen(function* () {
    const opened = yield* Journal.use((journal) => journal.open("listener")).pipe(
      Effect.provide(Journal.layerMemory),
    );
    const journal = Layer.succeed(Journal, Journal.of({ open: () => Effect.succeed(opened) }));
    const calls: Array<Call> = [];
    const reader = listener.Reader.of({
      contract: listener.read,
      call: (input) =>
        Effect.sync(() => {
          calls.push(input);
        }),
    });
    /** One life: its outputs, after its late timers and its messages. */
    const life = (messages: ReadonlyArray<Input>) =>
      Stream.fromIterable(messages).pipe(
        program(args),
        Stream.runCollect,
        Effect.provide(journal),
        Effect.provideService(listener.Reader, reader),
        Effect.map((outputs): Shown | undefined => outputs.at(-1)),
      );
    return { calls, life };
  });

const watchOf = (id: string, data: typeof listener.WatchRequest.Type) =>
  Program.deliver({ _tag: "watch", data } as const, { id: Program.DeliveryId.make(id) });

const replyOf = (call: Call, answer: Schema.Json) => ({
  _tag: "@read" as const,
  data: Tool.succeed(call.token, { read: call.read, answer }),
});

/** The distinct reads asked, by token: a read sent again after a restart keeps its token. */
const tokens = (calls: ReadonlyArray<Call>) => [...new Set(calls.map((call) => call.token.id))];

// LW10. Plant: rename `min-watch-interval` to `minWatchInterval`, and the start file's line no longer fits.
it.effect(
  "LW10 scenario: the declaration has the start file's three args, `watch`, `cancel` and `catch_up` with their actions, `@read` with none, the events `answered`, `refused` and `canceled`, and one need, the Reader; the pack exports it and uses `process`; a missing or wrong Reader fails `service` before any read",
  () =>
    Effect.gen(function* () {
      const description = yield* Effect.fromResult(Program.inspect(listener.declaration));
      expect(description.name).toBe("listener");
      // format: the flags of `.kalfa/etc/start.fab`'s line, `summon listener --repo ... --min-watch-interval 10sec
      // --catch-up-every 5min as changes`, which `kalfa/os`'s start laws decode by these names.
      expect(Object.keys(description.args), "the start file's args").toEqual([
        "repo",
        "min-watch-interval",
        "catch-up-every",
      ]);
      expect(
        Object.fromEntries(
          Object.entries(description.inputs).map(([name, input]) => [name, input.actions]),
        ),
      ).toEqual({ watch: ["watch"], cancel: ["watch"], catch_up: ["catch_up"], "@read": [] });
      expect(Object.keys(description.events).toSorted()).toEqual([
        "answered",
        "canceled",
        "refused",
      ]);
      expect(description.needs.map((need) => [need.role, need.operation])).toEqual([
        ["codehost", "read"],
      ]);
      expect(pack.exports["./listener"]).toBe("./listener.fab.ts");
      expect(pack.kalfa.uses).toContain("process");

      const args = argsOf(Duration.seconds(10), Duration.minutes(5));
      const { calls } = yield* lab(args);
      const good = listener.Reader.of({
        contract: listener.read,
        call: (input) =>
          Effect.sync(() => {
            calls.push(input);
          }),
      });
      const run = Stream.make(
        watchOf("w", { subject: { _tag: "checks", repository: REPO, commit: "a1" } }),
      ).pipe(program(args), Stream.runDrain, Effect.provide(Journal.layerMemory));
      for (const provider of [
        undefined,
        { ...good, contract: { ...good.contract } },
        { ...good, contract: { ...good.contract, input: Schema.Int } },
      ]) {
        const answer = yield* Effect.result(
          Effect.provide(
            run,
            Layer.succeed(Context.Service<listener.Reader, unknown>(listener.Reader.key), provider),
          ),
        );
        expect(Result.isFailure(answer) && answer.failure.reason).toBe("service");
        expect(calls).toEqual([]);
      }
      yield* run.pipe(Effect.provideService(listener.Reader, good));
      expect(calls.length, "the good Reader is asked once").toBe(1);
    }).pipe(Effect.scoped),
);

// RQ2. Plant: keep `subject` beside `request` in the read's parameters, and the message has a fourth key.
it("RQ2 type: a read message is exactly `read`, `request` and `token`, and `request` is a whole watch request", () => {
  expectTypeOf<keyof Call>().toEqualTypeOf<"read" | "request" | "token">();
  expectTypeOf<Call["request"]>().toEqualTypeOf<listener.WatchRequest>();
  expect(Object.keys(listener.read.input.fields).toSorted()).toEqual(["read", "request", "token"]);
});

// RQ2. Plant: send the shell's read without `every`.
it.effect.prop(
  "RQ2 property: the shell sends the Reader exactly `read`, `request` and `token`, and the request that opened the watch comes back whole, from the request and from a timer after a restart",
  { subject: subjectIn(REPO), every: everies },
  ({ subject, every }) =>
    Effect.gen(function* () {
      const { calls, life } = yield* lab(argsOf(Duration.seconds(10), Duration.minutes(5)));
      const request = requestOf(subject, every);
      yield* life([watchOf("w", request)]);
      const first = calls.splice(0);
      yield* life([replyOf(first[0]!, null)]);
      calls.splice(0);
      yield* TestClock.adjust(Duration.minutes(11));
      yield* life([]);
      const late = calls.splice(0);
      for (const [by, asked] of [
        ["the request", first],
        ["a timer", late],
      ] as const) {
        expect(asked.length, `reads asked by ${by}`).toBe(1);
        expect(Object.keys(asked[0]!).toSorted(), `the message ${by} sent`).toEqual([
          "read",
          "request",
          "token",
        ]);
        expect(asked[0]!.request, `the request ${by} sent`).toEqual(request);
      }
    }).pipe(Effect.scoped),
  check(10, 60),
);

// LW4, the shell half. Plant: take the minimum from a fixed 10 seconds, or from `catch-up-every`, and a drawn minimum is not held.
it.effect.prop(
  "LW4 property: the shell holds the minimum the process was started with: an `every` one millisecond below it asks no read and saves no watch, one equal to it asks one read",
  {
    minimum: between(1, 600),
    more: between(1, 600),
    below: Arbitrary.schema(Schema.Boolean),
    subject: subjectIn(REPO),
  },
  ({ minimum, more, below, subject }) =>
    Effect.gen(function* () {
      const least = Duration.seconds(minimum);
      const { calls, life } = yield* lab(argsOf(least, Duration.seconds(minimum + more)));
      const every = below ? Duration.millis(minimum * 1000 - 1) : least;
      const shown = yield* life([watchOf("w", { subject, every })]);
      expect(calls.length, "reads asked").toBe(below ? 0 : 1);
      expect(Object.keys(shown?.watches ?? {}), "watches saved").toEqual(below ? [] : ["w"]);
    }).pipe(Effect.scoped),
  check(10, 60),
);

// LW9. Plant: key a watch by a fresh id per step, and the second delivery makes a second watch and a second read.
it.effect.prop(
  "LW9 property: one watch request delivered twice with one delivery id, in one life or in the next, is one watch and one read",
  {
    subject: subjectIn(REPO),
    every: pick([undefined, 10, 60] as const),
    again: pick(["same life", "next life"] as const),
  },
  ({ subject, every, again }) =>
    Effect.gen(function* () {
      const { calls, life } = yield* lab(argsOf(Duration.seconds(10), Duration.minutes(5)));
      const request = watchOf(
        "w",
        every === undefined ? { subject } : { subject, every: Duration.seconds(every) },
      );
      const shown =
        again === "same life"
          ? yield* life([request, request])
          : yield* Effect.andThen(life([request]), life([request]));
      expect(tokens(calls).length, "one read").toBe(1);
      expect(Object.keys(shown?.watches ?? {}), "one watch").toEqual(["w"]);
    }).pipe(Effect.scoped),
  check(10, 60),
);

// LW8. Plant: on a deadline, read every idle watch, and the shared watch is renewed by the early watch's timer.
it.effect.prop(
  "LW8 scenario: the ticket's trace on one memory journal: two watches answered at 0, a stop, a restart with both timers late in a drawn order; each late timer fires once and asks only its own reads, a read in flight across a restart is sent again with its token, the early watch is renewed by its unchanged answer, the shared watch stays unchecked until its own reply, and an old reply changes nothing",
  {
    order: pick(["deadlineFirst", "catchUpFirst"] as const),
    replies: pick(["earlyFirst", "sharedFirst"] as const),
    down: between(0, 10 * MINUTE),
  },
  ({ order, replies, down }) =>
    Effect.gen(function* () {
      const { calls, life } = yield* lab(argsOf(Duration.seconds(10), Duration.minutes(5)));
      // (a 30 second deadline falls before the 5 minute catch-up; a 6 minute one after it)
      const every = order === "deadlineFirst" ? Duration.seconds(30) : Duration.minutes(6);
      const r0 = { reviews: [] };
      const r1 = { reviews: [{ by: "ada", state: "approved" }] };
      yield* life([
        watchOf("w41", { subject: { _tag: "reviews", repository: REPO, number: 41 } }),
        watchOf("w42", { subject: { _tag: "reviews", repository: REPO, number: 42 }, every }),
      ]);
      const first = calls.splice(0);
      const firstOf = (watch: string) => first.find((call) => call.read.watch === watch)!;
      const answeredAtZero = yield* life([
        replyOf(firstOf("w41"), r0),
        replyOf(firstOf("w42"), r0),
      ]);
      calls.splice(0);
      expect(answeredAtZero?.watches).toMatchObject({
        w41: { checked: at(0) },
        w42: { checked: at(0) },
      });

      const restart = 6 * MINUTE + down;
      yield* TestClock.adjust(restart);
      yield* life([]);
      const late = calls.splice(0);
      expect(tokens(late).length, "one read for each watch, no more").toBe(2);
      expect(late.map((call) => call.read.watch).toSorted()).toEqual(["w41", "w42"]);
      const steps = new Set(late.map((call) => call.read.step));
      expect(steps.size, "each read by the timer that asked it").toBe(
        order === "deadlineFirst" ? 2 : 1,
      );
      const lateOf = (watch: string) => late.find((call) => call.read.watch === watch)!;

      const early = [replyOf(lateOf("w42"), { reviews: [] }), replyOf(firstOf("w42"), r1)];
      const shared = [replyOf(lateOf("w41"), r1), replyOf(lateOf("w41"), r1)];
      const [one, two] = replies === "earlyFirst" ? [early, shared] : [shared, early];
      const half = yield* life(one);
      expect(
        tokens(calls.splice(0)),
        "the reads in flight are sent again with their tokens",
      ).toEqual(tokens(late));
      const checkedAt = at(restart);
      const zero = at(0);
      expect(half?.watches.w41?.checked, "41 waits for its own reply").toEqual(
        replies === "sharedFirst" ? checkedAt : zero,
      );
      expect(half?.watches.w42?.checked, "42 is renewed by its own reply alone").toEqual(
        replies === "earlyFirst" ? checkedAt : zero,
      );
      const end = yield* life(two);
      expect(end?.watches).toMatchObject({
        w41: { checked: checkedAt },
        w42: { checked: checkedAt },
      });
      expect(
        calls.filter((call) => !tokens(late).includes(call.token.id)),
        "no new read",
      ).toEqual([]);
    }).pipe(Effect.scoped),
  check(10, 40),
);
