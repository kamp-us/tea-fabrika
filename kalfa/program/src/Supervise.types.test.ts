// ST1 to ST3, the types of a supervised program: what `Program.supervise` takes, what it gives, and what takes it. They are checked by the compiler
// (`tsc`, and the root `typecheck`), and the file also runs under vitest by path: the lines that must compile run for real in the helpers, and each
// line that must not compile sits in a thunk the helper never calls, with its `@ts-expect-error` above it, so a refusal that stops being a compile
// error fails `tsc` as an unused directive. Every refusal is one line, so the directive sits on the line the compiler blames. The programs are made up.
import { expectTypeOf, it } from "@effect/vitest";
import { Context, Effect, Schedule, Schema, Stream, Layer } from "effect";

import { Journal, Process, Program, State, Supervisor } from "./index.ts";
import { SupervisorMemory } from "./SupervisorMemory.ts";

const Seen = State.make("seen", { schema: Schema.Finite, defaultValue: () => 0 });

class InitRefused extends Schema.TaggedError<InitRefused, { readonly brand: unique symbol }>()(
  "InitRefused",
  {},
) {}

class Oops extends Schema.TaggedError<Oops, { readonly brand: unique symbol }>()("Oops", {}) {}

/** A service only the restart Schedule uses. */
class Pace extends Context.Service<Pace, { readonly tick: Effect.Effect<void> }>()("Pace") {}

const counter = Program.make("counter", { args: Schema.Struct({ start: Schema.Finite }) }).pipe(
  Program.init(function* ({ args }) {
    if (args.start < 0) {
      return yield* new InitRefused();
    }

    yield* Seen.set(args.start);
  }),
  Program.inputs(Schema.Finite, function* (by) {
    yield* Seen.update((n) => n + by);
  }),
  Program.outputs(Schema.Finite, function* () {
    return yield* Seen;
  }),
);

const restart = Schedule.recurs(3);

// ST1. Plant: leave `Supervisor` out of the stream's requirements, and the `Supervisor` line is red and the "only the journal" refusal compiles; keep only
// the data-last form, and the data-first line is red.
const dualTypes = () => {
  const first = Program.supervise(counter, { restart });
  const last = counter.pipe(Program.supervise({ restart }));

  expectTypeOf(first).toEqualTypeOf(last);

  const stream = Stream.make(1, 2).pipe(first({ start: 1 }));

  expectTypeOf<Stream.Success<typeof stream>>().toEqualTypeOf<number>();
  expectTypeOf<Stream.Error<typeof stream>>().toEqualTypeOf<InitRefused>();
  expectTypeOf<Stream.Services<typeof stream>>().toEqualTypeOf<Journal | Supervisor>();

  const handed = Stream.make(Program.deliver(1, {}), 2).pipe(first({ start: 1 }));

  expectTypeOf<Stream.Success<typeof handed>>().toEqualTypeOf<number>();

  const failing = Stream.make(1).pipe(Stream.concat(Stream.fail(new Oops())), last({ start: 1 }));

  expectTypeOf<Stream.Error<typeof failing>>().toEqualTypeOf<Oops | InitRefused>();

  const paced = Program.supervise(counter, {
    restart: Schedule.recurs(3).pipe(Schedule.tap(() => Effect.flatMap(Pace, (pace) => pace.tick))),
  });
  const pacedStream = Stream.make(1).pipe(paced({ start: 1 }));

  expectTypeOf<Stream.Services<typeof pacedStream>>().toEqualTypeOf<Journal | Supervisor | Pace>();

  const provided = stream.pipe(
    Stream.runDrain,
    Effect.provide(Journal.layerMemory.pipe(Layer.provideMerge(SupervisorMemory.layer))),
  );

  expectTypeOf<Effect.Services<typeof provided>>().toEqualTypeOf<never>();

  const drained = stream.pipe(Stream.runDrain, Effect.provide(Journal.layerMemory));

  // @ts-expect-error running it with only the journal provided
  // @effect-diagnostics-next-line missingEffectContext:off -- the compiler error on this line is the law
  const noSupervisor = () => Effect.runPromise(drained);

  return [noSupervisor];
};

// ST2. Plant: make `Supervised` extend `Program`, and the four refusals compile.
const finalTypes = () => {
  const supervised = Program.supervise(counter, { restart });
  const bump = function* () {
    yield* Seen.update((n) => n + 1);
  };

  // @ts-expect-error a second supervise
  const twice = () => Program.supervise(supervised, { restart });
  // @ts-expect-error inputs after supervise
  const inputs = () => supervised.pipe(Program.inputs(Schema.Finite, bump));
  const showSeen = Program.outputs(Schema.Finite, function* () {
    return yield* Seen;
  });

  // @ts-expect-error outputs after supervise
  const outputs = () => supervised.pipe(showSeen);
  // @ts-expect-error init after supervise
  const init = () => supervised.pipe(Program.init(bump));

  return [twice, inputs, outputs, init];
};

// ST3. Plant: type `restart` as `Schedule<unknown, unknown, unknown, RS>`, and the string line compiles.
const scheduleTypes = () => {
  const fits = Program.supervise(counter, { restart: Schedule.spaced("1 second") });
  const both = Program.supervise(counter, {
    restart: Schedule.max([Schedule.spaced("1 second"), Schedule.recurs(3)]),
  });
  const byString = Schedule.recurs(3).pipe(Schedule.setInputType<string>());
  const canFail = Schedule.recurs(3).pipe(Schedule.tap(() => Effect.fail(new Oops())));

  // @ts-expect-error a Schedule whose input is a string
  const stringInput = () => Program.supervise(counter, { restart: byString });
  // @ts-expect-error a Schedule that can fail
  const failing = () => Program.supervise(counter, { restart: canFail });

  return [fits, both, stringInput, failing];
};

it("ST1 type: supervise is dual, both forms give the same type; it takes plain and delivered messages, as the program does; its stream's error is the input's and the init's, and its requirements add Supervisor and the Schedule's own", () => {
  expectTypeOf(dualTypes).toBeFunction();
  dualTypes();
});

it("ST2 type: a supervised program is final: inputs, init, outputs and a second supervise do not take it", () => {
  expectTypeOf(finalTypes).toBeFunction();
  finalTypes();
});

it("ST3 type: the restart Schedule takes a defect's Cause: a Schedule of any input fits, one whose input is a string does not, and one that can fail does not", () => {
  expectTypeOf(scheduleTypes).toBeFunction();
  scheduleTypes();
});

// O11. Plant: leave `TakenOver` out of `Entry`, and the record line is red; let `Process.Down`'s reason hold `taken_over`, and the down line is red.
const takeoverTypes = () => {
  expectTypeOf<(typeof Supervisor.Entry.Type)["_tag"]>().toEqualTypeOf<
    "restart" | "stop" | "taken_over"
  >();
  expectTypeOf<
    Extract<typeof Supervisor.Entry.Type, { readonly _tag: "taken_over" }>
  >().toEqualTypeOf<typeof Supervisor.TakenOver.Type>();
  expectTypeOf<
    Pick<typeof Journal.TakenOver.Type, "_tag" | "key" | "open" | "newest">
  >().toEqualTypeOf<{
    readonly _tag: "TakenOver";
    readonly key: string;
    readonly open: number;
    readonly newest: number;
  }>();
  expectTypeOf<
    Extract<(typeof Process.Down.Type)["reason"], { readonly _tag: "taken_over" }>
  >().toEqualTypeOf<never>();
  expectTypeOf<
    Extract<typeof Process.ExitReason.Type, { readonly _tag: "taken_over" }>
  >().not.toEqualTypeOf<never>();
};

it("O11 type: a Supervisor record is restart, stop or taken_over; Journal.TakenOver names its key, its open and the newest open; a down message's reason never says taken_over, while an exit reason may", () => {
  expectTypeOf(takeoverTypes).toBeFunction();
  takeoverTypes();
});
