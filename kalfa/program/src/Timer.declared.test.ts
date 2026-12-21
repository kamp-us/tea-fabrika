// DT1, DT3 and DT4: a declared program's own timers. `Program.implement` takes a `timeout` handler, and a timer the program sets runs it
// as one step. They run in memory on every pull request: the memory journal and Effect's TestClock, which every law moves itself. DT2 and
// DT5 are in Timer.declared.types.test.ts.
import { expect, it } from "@effect/vitest";
import {
  Arbitrary,
  Cause,
  Clock,
  DateTime,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Queue,
  Result,
  Schema,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

import { Process, Program, State } from "./index.ts";
import { acceptsInput } from "./internal/addressed.ts";
import { Journal, type Opened } from "./Journal.ts";
import { between, pick } from "./laws/support.test-support.ts";
import { DAY, until } from "./laws/timers.test-support.ts";
import { memoryPlace, oneOf, SEED } from "./Timer.test-support.ts";

const check = (runs: number) => ({ arbitrary: { runs, seed: SEED } });

const now = Clock.currentTimeMillis;

/** Moves the TestClock, when there is anywhere to move. */
const adjust = (millis: number) => (millis > 0 ? TestClock.adjust(millis) : Effect.void);

type Ref = typeof Process.Ref.Type;

// ---- the declared program

/** When a timer is set for, as a message carries it: a length in millis, or a point by its epoch millis. */
const When = Schema.Union([
  Schema.TaggedStruct("after", { n: Schema.Int }),
  Schema.TaggedStruct("point", { at: Schema.Int }),
]);

type When = typeof When.Type;

const whenOf = (when: When): DateTime.DateTime | Duration.Duration =>
  when._tag === "after" ? Duration.millis(when.n) : DateTime.makeUnsafe(when.at);

/** The point a when names, made at `now`. */
const pointOf = (when: When, now: number): number =>
  when._tag === "after" ? now + when.n : when.at;

const Mark = State.make("declared-mark", { schema: Schema.Int, defaultValue: () => 0 });

const declaration = Program.make("alarm", {
  args: { first: When },
  inputs: {
    set: Schema.Struct({ when: When }).annotate({ actions: [] }),
    probe: Schema.Struct({ n: Schema.Int }).annotate({ actions: [] }),
  },
  events: {},
  outputs: { mark: Schema.Int },
  startup: { actions: [] },
  needs: [],
});

/** Which call set a timer: the init or the `set` step. */
type Label = "init" | "step";

/** What the program's handlers noted, in the law's own memory, across every life. */
interface Lab {
  readonly refs: Map<Label, Ref>;
  /** Every timeout handler run: its ref, its point and the delivery it ran under. */
  readonly fired: Array<{ readonly ref: Ref; readonly at: number; readonly delivery: string }>;
  /** Every handler run, in order: `init`, `set`, `probe-<n>`, `timeout-<ref>`. */
  readonly log: Array<string>;
}

const makeLab = (): Lab => ({ refs: new Map(), fired: [], log: [] });

const implementationFor = (lab: Lab) =>
  Program.implement(declaration, {
    init: ({ args }) =>
      Effect.gen(function* () {
        lab.log.push("init");
        const ref = yield* Process.startTimer(whenOf(args.first));
        if (!lab.refs.has("init")) lab.refs.set("init", ref);
      }),
    inputs: {
      set: ({ when }) =>
        Effect.gen(function* () {
          lab.log.push("set");
          const ref = yield* Process.startTimer(whenOf(when));
          if (!lab.refs.has("step")) lab.refs.set("step", ref);
        }),
      probe: ({ n }) =>
        Effect.gen(function* () {
          lab.log.push(`probe-${n}`);
          yield* Mark.set(n);
        }),
    },
    timeout: (timeout) =>
      Effect.gen(function* () {
        const step = yield* Program.Step;
        lab.log.push(`timeout-${timeout.ref}`);
        lab.fired.push({
          ref: timeout.ref,
          at: DateTime.toEpochMillis(timeout.at),
          delivery: step.id,
        });
      }),
    outputs: () => Effect.map(Mark, (mark) => ({ mark })),
  });

const boundFor = (lab: Lab) => {
  const bound = Program.bind({ declaration, implementation: implementationFor(lab) });
  if (Result.isFailure(bound)) throw bound.failure;
  return bound.success;
};

type Sent =
  | { readonly _tag: "set"; readonly data: { readonly when: When } }
  | { readonly _tag: "probe"; readonly data: { readonly n: number } };

/** A journal whose open hands back the one place the law opened. */
const on = (opened: Opened): Layer.Layer<Journal> =>
  Layer.succeed(Journal, Journal.of({ open: () => Effect.succeed(opened) }));

/**
 * One life of the declared program on a place, forked in the law's scope, with an input the law feeds. `probe` sends a probe and waits for
 * its mark to show; `cut` interrupts the life. A life that ends while a probe waits fails the probe.
 */
const life = (lab: Lab, opened: Opened, first: When, before: ReadonlyArray<Sent> = []) =>
  Effect.gen(function* () {
    const input = yield* Queue.unbounded<Sent, Cause.Done>();
    const outputs = yield* Queue.unbounded<{ readonly mark: number }>();
    yield* Queue.offerAll(input, before);
    const fiber = yield* Stream.fromQueue(input).pipe(
      boundFor(lab)({ first }),
      Stream.runForEach((output) => Queue.offer(outputs, output)),
      Effect.provide(on(opened)),
      Effect.forkScoped,
    );
    const ended = Effect.flatMap(Fiber.await(fiber), (exit) =>
      Effect.die(
        new Error(
          `the process ended while a law waited: ${Exit.isSuccess(exit) ? "well" : Cause.pretty(exit.cause)}`,
        ),
      ),
    );
    const shows = (n: number) =>
      Effect.raceFirst(
        Effect.gen(function* () {
          for (;;) if ((yield* Queue.take(outputs)).mark === n) return;
        }),
        ended,
      );
    return {
      send: (message: Sent) => Queue.offer(input, message),
      probe: (n: number) =>
        Effect.andThen(Queue.offer(input, { _tag: "probe", data: { n } }), shows(n)),
      shows,
      cut: Fiber.interrupt(fiber),
    };
  });

// ---- (t) timer lengths and points

/** A when drawn before the law knows `now`: a length of 0 or up to a day, or a point up to a day either side of `now`. */
const whens = Arbitrary.all({
  form: pick(["after", "point"] as const),
  n: oneOf(pick([0]), between(1, DAY)),
  offset: between(-DAY, DAY),
});

type Drawn = typeof whens extends Arbitrary.Arbitrary<infer A> ? A : never;

const whenAt = (drawn: Drawn, now: number): When =>
  drawn.form === "after"
    ? { _tag: "after", n: drawn.n }
    : { _tag: "point", at: now + drawn.offset };

// DT1. Plant: leave `Process.Timeout` out of `input` in `partsFrom`, and the fired timer dies: every line is red.
it.effect.prop(
  "DT1 property: a declared program with a `timeout` handler starts a timer from `init` and from an input handler; each fires once into `timeout`, with its ref, its point as `at` and the delivery id `timer:<ref>`; one that fell due while the process was down fires once, as a first step of the next life on the same memory journal, before its first new message; a declared program with no inputs and only a `timeout` handler fires its init's timer once too",
  {
    first: whens,
    second: whens,
    cut: oneOf<Label | number>(pick(["init", "step"] as const), between(0, 2 * DAY)),
    late: between(0, DAY),
  },
  ({ first, second, cut, late }) =>
    Effect.gen(function* () {
      const lab = makeLab();
      const opened = yield* memoryPlace;
      const zero = yield* now;
      const firstWhen = whenAt(first, zero);
      const secondWhen = whenAt(second, zero);
      const points: ReadonlyArray<readonly [Label, number]> = [
        ["init", pointOf(firstWhen, zero)],
        ["step", pointOf(secondWhen, zero)],
      ];
      const pointFor = (label: Label) => points.find(([one]) => one === label)?.[1] ?? 0;
      // (the restart comes before, at or after each point)
      const stop = typeof cut === "number" ? zero + cut : Math.max(zero, pointFor(cut));

      const one = yield* life(lab, opened, firstWhen);
      yield* one.send({ _tag: "set", data: { when: secondWhen } });
      yield* one.probe(1);
      yield* adjust(stop - zero);
      const dueBefore = points.filter(([, point]) => point <= stop).map(([label]) => label);
      yield* until(
        () => lab.fired.length >= dueBefore.length,
        "every timer due before the cut fired in the first life",
      );
      yield* one.probe(2);
      yield* one.cut;

      const labelOf = new Map([...lab.refs].map(([label, ref]) => [ref, label] as const));
      const firstLife = lab.fired.map((fired) => labelOf.get(fired.ref));
      expect(firstLife.toSorted(), "the first life fired each due timer once").toEqual(
        dueBefore.toSorted(),
      );

      // (the process is down while the rest fall due)
      const last = Math.max(...points.map(([, point]) => point));
      yield* adjust(last - (yield* now));
      yield* adjust(late);
      const fromSecond = lab.log.length;
      const two = yield* life(lab, opened, firstWhen, [{ _tag: "probe", data: { n: 3 } }]);
      yield* two.shows(3);
      // (a later message, after more time: no timeout comes again)
      yield* adjust(DAY);
      yield* two.probe(4);
      yield* two.cut;

      const rest = points
        .filter(([label]) => !dueBefore.includes(label))
        .toSorted(([, a], [, b]) => a - b)
        .map(([label]) => label);
      const secondLog = lab.log.slice(fromSecond);
      const timeoutsBeforeProbe = secondLog
        .slice(0, secondLog.indexOf("probe-3"))
        .filter((entry) => entry.startsWith("timeout-"));
      expect(
        timeoutsBeforeProbe.map((entry) => labelOf.get(Process.Ref.make(entry.slice(8)))),
        "the late timers fired in the next life, earliest first, before its first new message",
      ).toEqual(rest);
      expect(
        lab.fired.map((fired) => [labelOf.get(fired.ref), fired.at, fired.delivery]).toSorted(),
        "each timer fired once in all, with its ref, its point and its delivery id",
      ).toEqual(
        points.map(([label, point]) => [label, point, `timer:${lab.refs.get(label)}`]).toSorted(),
      );
      expect(lab.log.filter((entry) => entry === "set").length, "the step ran once").toBe(1);

      // (no inputs at all: the timer is the program's only step)
      const lone: Array<{ readonly ref: Ref; readonly at: number }> = [];
      const loneDeclaration = Program.make("lone-alarm", {
        args: { first: When },
        inputs: {},
        events: {},
        outputs: {},
        startup: { actions: [] },
        needs: [],
      });
      const loneBound = Program.bind({
        declaration: loneDeclaration,
        implementation: Program.implement(loneDeclaration, {
          init: ({ args }) => Effect.asVoid(Process.startTimer(whenOf(args.first))),
          inputs: {},
          timeout: (timeout) =>
            Effect.sync(() => {
              lone.push({ ref: timeout.ref, at: DateTime.toEpochMillis(timeout.at) });
            }),
        }),
      });
      if (Result.isFailure(loneBound)) throw loneBound.failure;
      const loneStart = yield* now;
      const loneWhen = whenAt(first, loneStart);
      const loneFiber = yield* Stream.never.pipe(
        loneBound.success({ first: loneWhen }),
        Stream.runDrain,
        Effect.provide(Journal.layerMemory),
        Effect.forkScoped,
      );
      yield* adjust(pointOf(loneWhen, loneStart) - loneStart);
      yield* until(() => lone.length > 0, "the lone program's init timer fired");
      yield* adjust(DAY);
      yield* Effect.yieldNow;
      expect(loneFiber.pollUnsafe(), "the lone program still runs").toBeUndefined();
      expect(
        lone.map((fired) => fired.at),
        "the lone program's timer fired once, at its point",
      ).toEqual([pointOf(loneWhen, loneStart)]);
    }).pipe(Effect.scoped),
  check(60),
);

// ---- DT3 and DT4: what `bind` checks, and what it shows

const blank = { args: {}, events: {}, outputs: {}, startup: { actions: [] }, needs: [] } as const;

const isInvalid = (result: Result.Result<unknown, unknown>, path: ReadonlyArray<string>) => {
  expect(Result.isFailure(result), "bind refuses it").toBe(true);
  if (Result.isFailure(result)) {
    expect(Schema.is(Program.InvalidProgram)(result.failure)).toBe(true);
    expect(result.failure).toMatchObject({ reason: "handler", path });
  }
};

const Poke = Schema.Struct({ n: Schema.Int }).annotate({ actions: [] });

// DT3. Plant: drop the name check in `partsFrom`, and the clash line is red; take any `timeout` that is not undefined, and the
// no-function line is red.
it.effect.prop(
  'DT3 property: a declaration with an input named `timeout` and a `timeout` handler, or a `timeout` that is no function, is `InvalidProgram` with reason `handler` at `["timeout"]` from `bind`, and no handler runs; an input named `timeout` with no `timeout` handler stays a plain declared input',
  { value: Arbitrary.schema(Schema.Json), n: between(-DAY, DAY) },
  ({ value, n }) =>
    Effect.gen(function* () {
      const log: Array<string> = [];
      const noted = (name: string) => () =>
        Effect.sync(() => {
          log.push(name);
        });
      const clash = Program.make("clash", {
        ...blank,
        inputs: { timeout: Poke, poke: Poke },
      });
      isInvalid(
        Program.bind({
          declaration: clash,
          implementation: Program.implement(clash, {
            inputs: { timeout: noted("input"), poke: noted("poke") },
            timeout: noted("timeout"),
          }),
        }),
        ["timeout"],
      );

      const plain = Program.make("plain", { ...blank, inputs: { poke: Poke } });
      isInvalid(
        Program.bind({
          declaration: plain,
          implementation: Program.implement(plain, {
            inputs: { poke: noted("poke") },
            timeout: value,
          } as never),
        }),
        ["timeout"],
      );
      expect(log, "no handler ran").toEqual([]);

      // (an input named `timeout`, and no handler: it is the program's own message)
      const kept = Program.bind({
        declaration: clash,
        implementation: Program.implement(clash, {
          inputs: { timeout: ({ n }) => noted(`input ${n}`)(), poke: noted("poke") },
        }),
      });
      if (Result.isFailure(kept)) throw kept.failure;
      yield* Stream.make({ _tag: "timeout", data: { n } } as const).pipe(
        kept.success(),
        Stream.runDrain,
        Effect.provide(Journal.layerMemory),
      );
      expect(log, "the declared `timeout` input ran its own handler").toEqual([`input ${n}`]);
    }),
  check(30),
);

// DT4. Plant: add a `timeout` input to the bound declaration's `inputs`, and the inspection line is red; let a raw timeout through the
// input check, and the addressed line is red.
it("DT4 scenario: `inspect` of a bound declaration is the same with and without a `timeout` handler; `acceptsInput` refuses an addressed raw timeout to it and takes its own input", () => {
  const lab = makeLab();
  const withTimeout = boundFor(lab);
  const without = Program.bind({
    declaration,
    implementation: Program.implement(declaration, {
      init: () => Effect.void,
      inputs: { set: () => Effect.void, probe: () => Effect.void },
      outputs: () => Effect.succeed({ mark: 0 }),
    }),
  });
  if (Result.isFailure(without)) throw without.failure;
  const declared = Program.inspect(declaration);
  expect(Result.isSuccess(declared)).toBe(true);
  for (const program of [withTimeout, without.success]) {
    const bound = Program.binding(program).declaration;
    expect(bound, "a bound program keeps its declaration").toBeDefined();
    if (bound !== undefined)
      expect(Program.inspect(bound), "the same inspection").toEqual(declared);
  }
  if (Result.isSuccess(declared)) {
    expect(Object.keys(declared.success.inputs), "no timer among the inputs").toEqual([
      "set",
      "probe",
    ]);
  }

  const raw = Schema.encodeSync(Schema.toCodecJson(Process.Timeout))(
    Process.Timeout.make({ ref: Process.Ref.make("a-ref"), at: DateTime.makeUnsafe(0) }),
  );
  expect(acceptsInput([withTimeout], "alarm", raw), "a raw timeout").toBe(false);
  expect(
    acceptsInput([withTimeout], "alarm", { _tag: "probe", data: { n: 1 } }),
    "its own input",
  ).toBe(true);
  expect(lab.log, "no handler ran").toEqual([]);
});
