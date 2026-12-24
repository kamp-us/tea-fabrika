// The two private sockets between the project and the agents process (ticket 4422), over a wire in memory. Real processes and files are in
// the integration laws. Time is the test's own, so nothing here waits.
import { inspect } from "node:util";

import { expect, it } from "@effect/vitest";
import { NoSession } from "@kalfa/agents";
import { runsFor } from "@kalfa/quality/vitest";
import {
  Arbitrary,
  Cause,
  Clock,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Logger,
  References,
  Result,
  Schedule,
  Schema,
  Scope,
  Tracer,
} from "effect";

import { version } from "./AgentsCalls.ts";
import {
  ask,
  type Call,
  calls,
  every,
  pass,
  sample,
  serve,
  settle,
  type Side,
  until,
  wire,
} from "./AgentsSocket.test-support.ts";
import { askProject } from "./AgentsSocket.ts";

const AGAIN = "AgentsUnavailable";
const tagOf = <A>(got: Result.Result<A, { readonly _tag: string }>) =>
  Result.isFailure(got) ? got.failure._tag : "answered";
type Wire = Effect.Success<typeof wire>;

class Broken extends Schema.TaggedError<Broken>()("Broken", { message: Schema.String }) {}

const nothing = { answer: () => Effect.succeed([{ x: 1 }]) };
/** What can go wrong. `before` runs with nothing asked yet, `during` while the other side works on the call. */
const troubles: Readonly<
  Record<
    string,
    {
      readonly before?: (on: Wire) => void;
      readonly during?: (on: Wire, stop: Effect.Effect<void>) => Effect.Effect<unknown>;
      /** The call reaches the other side, which then does this. */
      readonly answer?: () => Effect.Effect<unknown, unknown>;
    }
  >
> = {
  "no connection yet": { before: (on) => (on.up = false) },
  "the connection goes while the other side works": { during: (on) => Effect.sync(on.cut) },
  "the other side stops": { during: (_on, stop) => stop },
  "the other side is there and says nothing more": {
    during: (on) =>
      Effect.gen(function* () {
        on.asked = on.answered = () => {};
        yield* pass(20);
      }),
  },
  ...Object.fromEntries(
    [1, 0.5, 0.01].map((part) => [
      `the answer is cut after ${part * 100}% of it`,
      {
        during: (on: Wire) =>
          Effect.sync(() => {
            on.answered = (line, on, cut) => {
              on(line.slice(0, Math.floor((line.length - 1) * part)));
              cut();
            };
          }),
      },
    ]),
  ),
  ...Object.fromEntries(
    (
      [
        ["no JSON", () => "%%%\n"],
        ["an answer to nothing", () => '{"jsonrpc":"2.0"}\n{"half":\n'],
        [
          "of another shape",
          (line: string) => line.replace(/"result":.*\}/u, '"result":[{"x":1}]}'),
        ],
        [
          "an unknown failure",
          (line: string) => line.replace(/"result":.*\}/u, '"error":{"code":1,"message":"no"}}'),
        ],
      ] as const
    ).map(([what, change]) => [
      `the answer is ${what}`,
      {
        during: (on: Wire) =>
          Effect.sync(() => {
            on.answered = (line, on) => on(change(line));
          }),
      },
    ]),
  ),
  "a defect at the other end": { answer: () => Effect.die(new Error("broken")) },
  "a throw at the other end": {
    answer: () => {
      throw new Error("thrown");
    },
  },
  "a failure at the other end": { answer: () => Effect.fail(new Broken({ message: "no" })) },
  "a failure that only looks like a no": { answer: () => Effect.fail("no") },
  "a defect that is a NoSession": { answer: () => Effect.die(new NoSession()) },
  "the other end gave up by itself": { answer: () => Effect.interrupt },
  "an answer that is none": nothing,
};

/** One asking and one answering end, where the other side holds each call until the law lets it answer. */
const pair = Effect.fnUntraced(function* (
  side: Side,
  answer: () => Effect.Effect<unknown, unknown>,
) {
  const on = yield* wire;
  const served = yield* Scope.make();
  yield* Effect.addFinalizer(() => Scope.close(served, Exit.void));
  const reached = yield* Deferred.make<void>();
  const go = yield* Deferred.make<void>();
  const seen: unknown[] = [];
  const start = serve(side, (_name, input) =>
    Effect.gen(function* () {
      seen.push(input);
      yield* Deferred.succeed(reached, undefined);
      yield* Deferred.await(go);
      return yield* answer();
    }),
  ).pipe(on.server);
  yield* Scope.provide(start, served);
  return { on, reached, go, seen, start, stop: Scope.close(served, Exit.void) };
});

// Plants: answer `NoSession` when the connection is lost; take an unreadable answer as an empty one; take a defect for a no; ask for a change
// only once.
for (const [what, trouble] of Object.entries(troubles))
  it.effect.prop(
    "W1 trouble is never a no: " + what,
    every,
    (given) =>
      Effect.gen(function* () {
        for (const call of calls)
          yield* Effect.scoped(
            Effect.gen(function* () {
              const { input, answer } = given[call.name];
              // A call that answers with nothing takes anything for it.
              if (trouble === nothing && answer === undefined) return;
              let broken = true;
              const { on, reached, go, seen, start, stop } = yield* pair(call.side, () =>
                broken && trouble.answer ? trouble.answer() : Effect.succeed(answer),
              );
              trouble.before?.(on);
              const asks = yield* ask(call.side).pipe(on.client);
              const asking = yield* Effect.forkChild(Effect.result(asks(call.name, input)));
              if (!trouble.before)
                yield* Effect.raceFirst(Deferred.await(reached), Fiber.await(asking));
              yield* trouble.during?.(on, stop) ?? Effect.void;
              yield* Deferred.succeed(go, undefined);
              // `changed` only waits, so trouble is no answer to it either.
              if (call.name === "changed") {
                yield* settle;
                expect(asking.pollUnsafe(), "changed is still waiting").toBeUndefined();
              } else expect(tagOf(yield* Fiber.join(asking)), call.name).toBe(AGAIN);

              broken = false;
              on.up = true;
              on.asked = on.answered = (line, on) => on(line);
              if (trouble.during) yield* start;
              const next = yield* until(asks(call.name, input));
              expect(next, call.name + " afterwards").toEqual(Result.succeed(answer));
              if (call.name === "changed") {
                yield* pass(10);
                expect(asking.pollUnsafe()).toEqual(Exit.succeed(Result.succeed(answer)));
              }
              for (const got of seen) expect(got).toEqual(input);
            }),
          );
      }),
    { arbitrary: { runs: runsFor({ fast: 3, full: 30 }) } },
  );

const Asked = Schema.Struct({
  call: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: calls.length - 1 })),
  /** Whether the other side says no, where the call has one. */
  no: Schema.Boolean,
  /** Answers go out in the order of these numbers. */
  turn: Schema.Natural,
});

// Plants: give each answer to the oldest open call; read a no as "ask again"; drop a key from an answer.
it.effect.prop(
  "W2 many calls at once, answered in any order: each gets its own answer or its own no, as it was given",
  {
    // Each draws only for its own call: drawing for every call throws too many draws away.
    asked: Arbitrary.array(
      Arbitrary.schema(Asked).pipe(
        Arbitrary.flatMap((one) =>
          Arbitrary.map(every[calls[one.call]!.name], (given) => [one, given] as const),
        ),
      ),
      { minLength: 1, maxLength: 12 },
    ),
  },
  ({ asked }) =>
    Effect.gen(function* () {
      const open = yield* Effect.forEach(asked, ([{ call, no, turn }, given]) =>
        Effect.map(Deferred.make<void>(), (gate) => ({
          ...calls[call]!,
          ...given,
          says: no && calls[call]!.no,
          turn,
          gate,
        })),
      );
      const seen: Record<string, number> = {};
      const all = { arrived: 0 };
      const asks = {} as Record<Side, Effect.Success<ReturnType<typeof ask>>>;
      for (const side of ["project", "agents"] as const) {
        const on = yield* wire;
        yield* serve(side, (name, input) =>
          Effect.gen(function* () {
            // The calls of one name arrive in the order they were made.
            const nth = seen[name] ?? 0;
            seen[name] = nth + 1;
            all.arrived++;
            const mine = open.filter((one) => one.name === name)[nth]!;
            expect(input).toEqual(mine.input);
            yield* Deferred.await(mine.gate);
            return mine.says ? yield* new NoSession() : mine.answer;
          }),
        ).pipe(on.server);
        asks[side] = yield* ask(side).pipe(on.client);
      }
      const asking = yield* Effect.forEach(open, ({ side, name, input }) =>
        Effect.forkChild(Effect.result(asks[side](name, input)), { startImmediately: true }),
      );
      for (let i = 0; i < 50 && all.arrived < open.length; i++) yield* settle;
      expect(all.arrived).toBe(open.length);
      for (const { gate } of [...open].sort((a, b) => a.turn - b.turn)) {
        yield* Deferred.succeed(gate, undefined);
        yield* settle;
      }
      for (const [i, { says, answer, name }] of open.entries()) {
        const got = yield* Fiber.join(asking[i]!);
        if (says) expect(tagOf(got), name).toBe("NoSession");
        else expect(got, name).toEqual(Result.succeed(answer));
      }
    }),
  { arbitrary: { runs: runsFor({ fast: 40, full: 400 }) } },
);

const Phase = Schema.Literals(["same", "one", "two"]);
// Plants: leave out the check of the build; tell on every connection.
it.effect.prop(
  "W4 two builds that differ: every call is asked again and none arrives, and the process hears it once",
  {
    phases: Arbitrary.array(Arbitrary.schema(Phase), { minLength: 1, maxLength: 6 }),
    every: Arbitrary.all(every),
  },
  ({ phases, every: given }) =>
    Effect.gen(function* () {
      for (const side of ["project", "agents"] as const) {
        const on = yield* wire;
        let told = 0;
        const seen: string[] = [];
        yield* serve(side, (name) =>
          Effect.sync(() => {
            seen.push(name);
            return given[name].answer;
          }),
        ).pipe(on.server);
        const mine = calls.filter((call) => call.side === side);
        let asks: Effect.Success<ReturnType<typeof ask>> | undefined;
        let expected = 0;
        let differs = false;
        for (const phase of phases) {
          // Another build says another name for itself. Only a new connection can bring one.
          const name = { same: version, one: "1".repeat(64), two: "2".repeat(64) }[phase];
          on.asked = on.answered = (line, on) => on(line.replaceAll(version, name));
          if (phase !== "same" && !differs) expected++;
          differs = phase !== "same";
          const links = on.links;
          on.cut();
          asks ??= yield* ask(
            side,
            Effect.sync(() => {
              told++;
            }),
          ).pipe(on.client);
          for (let i = 0; i < 20 && on.links === links; i++) yield* pass(1);
          yield* settle;
          expect(told).toBe(expected);
          for (const call of mine) {
            if (call.name === "changed" && differs) {
              const waits = yield* Effect.forkChild(asks("changed", given.changed.input));
              yield* settle;
              expect(waits.pollUnsafe()).toBeUndefined();
              yield* Fiber.interrupt(waits);
              continue;
            }
            const got = yield* Effect.result(asks(call.name, given[call.name].input));
            if (differs) expect(tagOf(got), call.name).toBe(AGAIN);
            else expect(got).toEqual(Result.succeed(given[call.name].answer));
          }
          expect(seen.splice(0)).toEqual(differs ? [] : mine.map(({ name }) => name));
        }
        expect(told).toBe(expected);
      }
    }),
  { arbitrary: { runs: runsFor({ fast: 15, full: 150 }) } },
);

const Move = Schema.Literals(["cut", "stop", "another build", "same build"]);
// Plants: say it at each try; say it for a cut that is mended at once; keep the other build as known while nobody is there.
it.effect.prop(
  "W4 a project that is not there: the agents process hears it once, not for a cut that is mended at once, and hears of another build again after it",
  { moves: Arbitrary.array(Arbitrary.schema(Move), { maxLength: 6 }) },
  ({ moves }) =>
    Effect.gen(function* () {
      const on = yield* wire;
      const heard: string[] = [];
      const hears = (what: string) => Effect.sync(() => void heard.push(what));
      yield* askProject(hears("other"), hears("away")).pipe(on.client);
      yield* pass(3);
      const expected = ["away"];
      let there = false;
      let differs = false;
      yield* serve("project", () => Effect.never).pipe(on.server);
      // Each run ends with the two that follow each other in one life of a project and the next.
      const end = ["another build", "stop", "another build", "stop"] as const;
      for (const move of [...moves, ...end]) {
        const links = on.links;
        if (move === "stop") {
          if (there) expected.push("away");
          there = false;
          differs = false;
          on.up = false;
          on.cut();
          yield* pass(3);
        } else {
          if (move !== "cut" || !there) on.up = true;
          const another: boolean = move === "cut" ? differs : move === "another build";
          const name = another ? "1".repeat(64) : version;
          on.answered = (line, on) => on(line.replaceAll(version, name));
          if (another && !differs) expected.push("other");
          differs = another;
          there = true;
          on.cut();
          for (let i = 0; i < 20 && on.links === links; i++) yield* pass(1);
          yield* pass(2);
        }
        expect(heard, moves.join()).toEqual(expected);
      }
    }),
  { arbitrary: { runs: runsFor({ fast: 15, full: 150 }) } },
);

/** The agents process's end of a wire, and what its person hears of the project, in the order it came. */
const listening = Effect.gen(function* () {
  const on = yield* wire;
  const heard: string[] = [];
  const hears = (what: string) => Effect.sync(() => void heard.push(what));
  const project = yield* askProject(hears("other"), hears("away"), hears("stuck")).pipe(on.client);
  const lookup = (session: string) =>
    project.lookup({
      agent: "scout",
      delivery: "d1",
      reference: uuid.replaceAll("1", session),
      _tag: "prompt",
    } as any);
  const asks = {
    "lookup a": lookup("a"),
    "lookup b": lookup("b"),
    summoned: project.summoned({ agent: "scout" } as any),
  };
  return { on, heard, asks, project };
});
const Call = Schema.Literals(["lookup a", "lookup b", "summoned"]);
const Asks = Schema.Struct({
  /** `main` is the call that this run is about, so that its tries come close to each other. */
  call: Schema.Literals(["main", "main", "main", "main", ...Call.literals]),
  /** Whether it gets an answer: a no for a lookup, and a yes for the other. */
  good: Schema.Literals([false, false, true]),
  /** Seconds since the move before. */
  later: Schema.Literals([5, 30, 30, 60, 119, 121]),
});
const Turn = Schema.Struct({
  project: Schema.Literals(["same", "other", "away"]),
  /** The next one is there before anybody misses the one before. */
  quick: Schema.Boolean,
});
const stretch = Arbitrary.all([
  Arbitrary.array(Arbitrary.schema(Asks), { minLength: 4, maxLength: 7 }),
  Arbitrary.schema(Turn),
]);
/** Some calls, then a turn in the project's life, and so on. */
const lives = Arbitrary.map(
  Arbitrary.all([Arbitrary.schema(Call), Arbitrary.array(stretch, { minLength: 2, maxLength: 4 })]),
  ([main, parts]) =>
    parts.flatMap(([asks, turn]) => [
      ...asks.map(({ call, ...ask }) => ({ ...ask, call: call === "main" ? main : call })),
      turn,
    ]),
);
// Plants: say it at the first "again"; say it at each one after a minute; let one call's answer count for another; count what was
// asked while the project was away or another build; count two troubles with a long quiet time between them as one.
it.effect.prop(
  "W4 a project that is there and gives a call no answer for a minute: the agents process hears it once while that goes on, and not of one that is away or another build",
  { moves: lives },
  ({ moves }) =>
    Effect.gen(function* () {
      const { on, heard, asks } = yield* listening;
      let answers = false;
      yield* serve("project", (name) =>
        !answers
          ? Effect.fail("unreadable")
          : name === "lookup"
            ? Effect.fail(new NoSession())
            : Effect.succeedNone,
      ).pipe(on.server);
      yield* pass(2);
      const expected: string[] = [];
      let is = "same";
      /** The times at which each call failed, with nothing good and no other line since. */
      let fails: Record<string, number[]> = {};
      const lasts = (times: number[]) => times.at(-1)! - times[0]! >= 60_000;
      let known: string[] = [];
      for (const move of moves) {
        if ("project" in move) {
          const { project, quick } = move;
          if (!quick || project === "away") {
            on.up = false;
            on.cut();
            yield* pass(3);
            if (is !== "away") expected.push("away");
            is = "away";
            fails = {};
            known = [];
          }
          if (project !== "away") {
            const name = project === "other" ? "1".repeat(64) : version;
            on.asked = on.answered = (line, on) => on(line.replaceAll(version, name));
            on.up = true;
            on.cut();
            if (project === "other" && is !== "other") {
              expected.push("other");
              fails = {};
              known = [];
            }
            is = project;
          }
          yield* pass(3);
        } else {
          const { call, good, later } = move;
          yield* pass(later);
          const now = yield* Clock.currentTimeMillis;
          answers = good;
          const got = tagOf(yield* Effect.result<unknown, any, never>(asks[call]));
          const yes = call === "summoned" ? "answered" : "NoSession";
          expect(got).toBe(is === "same" && good ? yes : AGAIN);
          if (is === "same") {
            const over = (one: string) => {
              delete fails[one];
              known = known.filter((other) => other !== one);
            };
            if (good) over(call);
            else {
              // What nobody asked for longer than two minutes is over.
              for (const [one, times] of Object.entries(fails))
                if (now - times.at(-1)! > 120_000) over(one);
              const times = (fails[call] ??= []);
              times.push(now);
              if (lasts(times)) {
                if (known.length === 0) expected.push("stuck");
                known.push(call);
              }
            }
          }
        }
        expect(heard).toEqual(expected);
      }
    }),
  { arbitrary: { runs: runsFor({ fast: 60, full: 300 }) }, timeout: 60_000 },
);
// Plant: count only an "again" that arrived.
it.effect(
  "scenario: W4 a project that cannot read a row, and one that is connected and says nothing: each is heard once in five minutes, and a short one never",
  () =>
    Effect.gen(function* () {
      for (const silent of [false, true])
        for (const [seconds, expected] of [
          [300, ["stuck"]],
          [silent ? 25 : 55, []],
        ] as const)
          yield* Effect.scoped(
            Effect.gen(function* () {
              const { on, heard, asks } = yield* listening;
              yield* serve("project", () => Effect.fail("unreadable")).pipe(on.server);
              yield* pass(2);
              if (silent) on.asked = () => {};
              yield* Effect.ignore(asks["lookup a"]).pipe(
                Effect.andThen(Effect.sleep("5 seconds")),
                Effect.forever,
                Effect.forkScoped,
              );
              yield* pass(seconds);
              expect({ silent, heard }).toEqual({ silent, heard: expected });
            }),
          );
    }),
);

// Plant: keep the trouble as known while the project is another build.
it.effect(
  "scenario: W4 a project that was another build for a moment, and still gives no answer after it, is heard again",
  () =>
    Effect.gen(function* () {
      const { on, heard, asks } = yield* listening;
      yield* serve("project", () => Effect.fail("unreadable")).pipe(on.server);
      yield* Effect.ignore(asks["lookup a"]).pipe(
        Effect.andThen(Effect.sleep("5 seconds")),
        Effect.forever,
        Effect.forkScoped,
      );
      yield* pass(70);
      for (const name of ["1".repeat(64), version]) {
        on.asked = on.answered = (line, on) => on(line.replaceAll(version, name));
        on.cut();
        yield* pass(10);
      }
      yield* pass(70);
      expect(heard).toEqual(["stuck", "other", "stuck"]);
    }),
);

const Gap = Schema.Literals([35, 60, 90, 119]);
// Plants: count a try that was open for long; leave the count of an earlier short one as it was.
it.effect.prop(
  "W4 a call that waits at a project that is fine: cuts of the connection far apart are not heard as no answer, and many close together are",
  { gaps: Arbitrary.array(Arbitrary.schema(Gap), { minLength: 1, maxLength: 5 }) },
  ({ gaps }) =>
    Effect.gen(function* () {
      const given = yield* sample("cuts");
      for (const name of ["changed", "admit"] as const)
        for (const [cuts, expected] of [
          // Some cuts come right after a call.
          [[2, ...gaps], []],
          [[...gaps.flatMap((gap) => [2, gap]), 2], []],
          [Array.from({ length: 12 }, () => 10), ["stuck"]],
        ] as const)
          yield* Effect.scoped(
            Effect.gen(function* () {
              const { on, heard, project } = yield* listening;
              yield* serve("project", () => Effect.never).pipe(on.server);
              yield* pass(2);
              const asking: Effect.Effect<unknown, unknown> = (project[name] as any)(
                given[name].input,
              );
              yield* asking.pipe(Effect.retry(Schedule.spaced("1 second")), Effect.forkScoped);
              for (const gap of cuts) {
                yield* pass(gap);
                on.cut();
              }
              yield* pass(3);
              expect(heard, `${name} ${cuts.join()}`).toEqual(expected);
            }),
          );
    }),
  { arbitrary: { runs: runsFor({ fast: 15, full: 150 }) } },
);

const secrets = ["the-prompt-of-ada", "person-ada", "room-secret", "job-secret"] as const;
const [text, person, room, job] = secrets;
const uuid = "11111111-1111-4111-8111-111111111111";
const work = { starter: person, room, agent: "scout", role: "builder", job };
const origin = { start: uuid, work, caller: JSON.stringify(work) };
const token = { tool: "agents.prompt", id: uuid };
/** Every call that takes a prompt, a person, a room or a job, or answers with one. */
const telling: ReadonlyArray<readonly [Call["name"], unknown]> = [
  ["lookup", { agent: "scout", delivery: "d1", reference: uuid, _tag: "prompt" }],
  ["files", { start: uuid, work }],
  [
    "send",
    {
      receipt: { ...origin, reference: uuid, turn: "t1", token, delivery: "d1", outcome: "stuck" },
      message: {
        _tag: "ended",
        data: {
          _tag: "tool_answer",
          token,
          result: { _tag: "success", value: { reference: uuid, outcome: "stuck" } },
        },
      },
    },
  ],
  ["issue", { origin, request: { _tag: "prompt", text } }],
  [
    "read",
    {
      origin,
      command: ["/bin/sh", "-c", text],
      limit: { bytes: 1, milliseconds: 1 },
      stdin: new TextEncoder().encode(text),
    },
  ],
];
const said = inspect(origin) + text;
/** Each way a side can fail with all of it in hand. */
const faults: Readonly<Record<string, (on: Wire) => Effect.Effect<unknown, unknown>>> = {
  "a defect": () => Effect.die(new Error(said)),
  "a defect and a stop": () =>
    Effect.andThen(Effect.interrupt, Effect.void).pipe(
      Effect.ensuring(Effect.die(new Error(said))),
    ),
  "a failure": () => Effect.fail(new Broken({ message: said })),
  "a throw": () => {
    throw new Error(said);
  },
  "an answer that cannot be sent": () =>
    Effect.succeed({ ...origin, work: { ...work, agent: said }, _tag: said }),
  "a lost connection": (on) => Effect.andThen(Effect.sync(on.cut), Effect.never),
};
// Plants: send the fault's own text; let the answering side trace; let Effect report an answer it could not send.
it.effect.each(Object.entries(faults))(
  "W5 nothing private is in an error, a trace, a log or a refused answer: %s",
  ([, fault]) =>
    Effect.gen(function* () {
      const kept: unknown[] = [];
      let heard = 0;
      const watch = Layer.mergeAll(
        Logger.layer([Logger.make(({ message, cause }) => kept.push(message, cause))]),
        Layer.succeed(References.MinimumLogLevel, "All"),
        Layer.succeed(
          Tracer.Tracer,
          Tracer.make({
            span: (options) => {
              const span = new Tracer.NativeSpan(options);
              kept.push(span);
              return span;
            },
          }),
        ),
      );
      yield* Effect.gen(function* () {
        for (const [name, input] of telling)
          for (const sent of [input, { ...(input as object), start: said, request: { text } }]) {
            const { side } = calls.find((call) => call.name === name)!;
            const on = yield* wire;
            yield* serve(
              side,
              (_name, got) =>
                Effect.withSpan(
                  Effect.suspend(() => fault(on)),
                  inspect(got, { depth: null }),
                ),
              (cause) =>
                Effect.sync(() => {
                  heard++;
                  expect(cause.reasons.length).toBeGreaterThan(0);
                }),
            ).pipe(on.server);
            const asks = yield* ask(side).pipe(on.client);
            // The caller has a span of its own, and logs what it got.
            const got = yield* asks(name, sent).pipe(Effect.withSpan("caller"), Effect.exit);
            expect(tagOf(yield* Effect.result(got)), name).toBe(AGAIN);
            if (Exit.isFailure(got)) {
              const error = Cause.squash(got.cause);
              kept.push(got, String(error), JSON.stringify(error), Cause.pretty(got.cause));
              yield* Effect.logError("refused", got.cause);
            }
            kept.push(on.answers);
          }
      }).pipe(Effect.provide(watch));
      expect(kept.length).toBeGreaterThan(telling.length);
      const all = inspect(kept, { depth: null, maxStringLength: null, maxArrayLength: null });
      for (const secret of secrets) expect(all).not.toContain(secret);
      expect(all).toContain("caller");
      // The side with the trouble hears it, or a fault would leave nothing behind.
      if (fault !== faults["a lost connection"] && fault !== faults["a defect and a stop"])
        expect(heard).toBeGreaterThan(0);
    }),
);

// Plant: name a call by every byte it has.
it.effect("vector: W6 a program that is given 64 MB is asked again like any other call", () =>
  Effect.gen(function* () {
    const on = yield* wire;
    on.up = false;
    const asks = yield* ask("agents").pipe(on.client);
    const stdin = new Uint8Array(64 * 1024 * 1024);
    const limit = { bytes: 1, milliseconds: 1 };
    const asking = yield* Effect.forkChild(
      Effect.result(asks("read", { origin, command: ["/bin/cat"], limit, stdin })),
    );
    yield* pass(3);
    expect(tagOf(yield* Fiber.join(asking))).toBe(AGAIN);
  }),
);
