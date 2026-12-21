// DT2 and DT5, the types of a declared program's own timers. They are checked by the compiler (`tsc`, and the root `typecheck`), and the file
// also runs under vitest by path. Each line that must not compile sits in a thunk nobody calls, with its `@ts-expect-error` above it, so a
// refusal that stops being a compile error fails `tsc` as an unused directive. The programs are made up.
import { expect, expectTypeOf, it } from "@effect/vitest";
import { Clock, DateTime, Duration, Effect, Result, Schema, Stream } from "effect";

import { Journal, Process, Program } from "./index.ts";

type Timeout = typeof Process.Timeout.Type;

class Late extends Schema.TaggedError<Late>()("Late", {}) {}

const Poke = Schema.Struct({ after: Schema.Int }).annotate({ actions: [] });

const declaration = Program.make("typed-alarm", {
  args: {},
  inputs: { poke: Poke, stop: Schema.Struct({}).annotate({ actions: [] }) },
  events: {},
  outputs: {},
  startup: { actions: [] },
  needs: [],
});

/** The typed errors of a program's steps. */
type ErrorOf<P> =
  P extends Program.Program<infer _N, infer _A, infer _I, infer _O, infer E, infer _R, infer _X>
    ? E
    : never;

const sets = (after: number) => Effect.asVoid(Process.startTimer(after));

const cancels = Process.cancelTimer(Process.Ref.make("a-ref"));

// DT2. Plant: put `Listed<Process.Timeout>` in every setup's work, and the no-handler refusals compile: a program with no handler would die at
// its first timer.
const declaredTypes = () => {
  const implementation = Program.implement(declaration, {
    init: () => sets(1),
    inputs: { poke: ({ after }) => sets(after), stop: () => cancels },
    timeout: (timeout) => {
      expectTypeOf(timeout).toEqualTypeOf<Timeout>();
      return Effect.andThen(sets(1), Effect.fail(new Late()));
    },
  });
  const bound = Program.bind({ declaration, implementation });
  if (Result.isFailure(bound)) throw bound.failure;
  const run = Stream.make({ _tag: "poke", data: { after: 1 } } as const).pipe(bound.success());
  expectTypeOf<Stream.Services<typeof run>>().toEqualTypeOf<Journal>();
  expectTypeOf<ErrorOf<typeof bound.success>>().toEqualTypeOf<Late>();

  const plain = { poke: () => Effect.void, stop: () => Effect.void };
  const setsInInit = { init: () => sets(1), inputs: plain };
  const setsInInput = { inputs: { ...plain, poke: () => sets(1) } };
  const cancelsInInput = { inputs: { ...plain, stop: () => cancels } };
  const takesNarrower = {
    inputs: plain,
    timeout: (timeout: { readonly ref: "only" }) => Effect.asVoid(Effect.succeed(timeout.ref)),
  };
  // @ts-expect-error with no `timeout` handler, an init cannot set a timer
  const inInit = () => Program.implement(declaration, setsInInit);
  // @ts-expect-error with no `timeout` handler, an input handler cannot set a timer
  const inInput = () => Program.implement(declaration, setsInInput);
  // @ts-expect-error with no `timeout` handler, an input handler cannot cancel a timer
  const cancel = () => Program.implement(declaration, cancelsInInput);
  // @ts-expect-error a `timeout` handler takes a `Process.Timeout`, nothing narrower
  const narrow = () => Program.implement(declaration, takesNarrower);

  return [inInit, inInput, cancel, narrow];
};

it("DT2 type: with a `timeout` handler, `Process.startTimer` and `cancelTimer` compile in `init`, in every input handler and in the handler itself, whose argument is exactly `Process.Timeout`, and the bound program needs only its `Journal` and carries the handler's typed errors; without the handler none compiles", () => {
  expectTypeOf(declaredTypes).toBeFunction();
});

// DT5. Plant: export a local wrapper in place of effect's module, and the identity lines are red.
it("DT5 type: `Program.Clock`, `Program.DateTime` and `Program.Duration` are effect's own modules", () => {
  expect(Program.Clock).toBe(Clock);
  expect(Program.DateTime).toBe(DateTime);
  expect(Program.Duration).toBe(Duration);
  expectTypeOf(Program.Duration.seconds).toEqualTypeOf(Duration.seconds);
  expectTypeOf(Program.DateTime.add).toEqualTypeOf(DateTime.add);
  expectTypeOf(Program.Clock.currentTimeMillis).toEqualTypeOf(Clock.currentTimeMillis);
});
