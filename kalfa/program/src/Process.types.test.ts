// R11, R12, R14, T4 and D9, the types of processes: what a start takes and needs, what ending and finding a process can fail with, that a step never reads
// its own place, and that a guard's error shows on the call. They are checked by the compiler (`tsc`, and the root `typecheck`), and the file
// also runs under vitest by path: the lines that must compile run for real in the helpers, and each line that must not compile sits in a thunk
// the helper never calls, with its `@ts-expect-error` above it, so a refusal that stops being a compile error fails `tsc` as an unused
// directive. Every refusal is one line, so the directive sits on the line the compiler blames. The programs are made up.
import { expectTypeOf, it } from "@effect/vitest";
import { Context, Effect, type Option, Schedule, Schema } from "effect";
import { type Journal, Process, Program, type Supervisor } from "./index.ts";

/** A service only the child's step uses. */
class Desk extends Context.Service<Desk, { readonly note: Effect.Effect<void> }>()("Desk") {}

/** A service only a restart policy uses. */
class Pace extends Context.Service<Pace, { readonly tick: Effect.Effect<void> }>()("Pace") {}

class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()("Refused", {}) {}

const Tick = Schema.TaggedStruct("tick", {});

const plain = Program.make("plain").pipe(Program.inputs(Tick, () => Effect.flatMap(Desk, (desk) => desk.note)));

const withArgs = Program.make("with-args", { args: Schema.Struct({ start: Schema.Finite }) }).pipe(
  Program.inputs(Tick, () => Effect.void),
);

const supervised = Program.supervise(plain, {
  restart: Schedule.recurs(3).pipe(Schedule.tap(() => Effect.flatMap(Pace, (pace) => pace.tick))),
});

const name = Process.Name.make("child:1");

type StartAnswer = typeof Process.StartAnswer.Type;

type Where = typeof Process.Where.Type;

// R14. Plant: widen `args` to `unknown`, and the wrong-args and no-args-given refusals compile; drop `Journal` from the requirements, and the
// requirement lines are red.
const startTypes = Effect.gen(function* () {
  const process = yield* Process;

  const one = process.startChild({ name, program: plain }, { id: "a" });
  const two = process.startChild({ name, program: withArgs, args: { start: 1 } }, { id: "b" });
  const three = process.startChild({ name, program: supervised }, { id: "c" });

  expectTypeOf<Effect.Success<typeof one>>().toEqualTypeOf<StartAnswer>();
  expectTypeOf<Effect.Error<typeof one>>().toEqualTypeOf<never>();
  expectTypeOf<Effect.Services<typeof one>>().toEqualTypeOf<Desk | Journal>();
  expectTypeOf<Effect.Services<typeof two>>().toEqualTypeOf<Journal>();
  expectTypeOf<Effect.Services<typeof three>>().toEqualTypeOf<Desk | Pace | Journal | Supervisor>();

  const inStep = Process.startChild({ name, program: plain });

  expectTypeOf<Effect.Services<typeof inStep>>().toEqualTypeOf<Process | Desk | Journal>();

  const ended = process.terminateChild(name, { id: "d" });
  const endedInStep = Process.terminateChild(name);

  expectTypeOf<Effect.Error<typeof ended>>().toEqualTypeOf<typeof Process.NotChild.Type>();
  expectTypeOf<Effect.Error<typeof endedInStep>>().toEqualTypeOf<typeof Process.NotChild.Type>();
  expectTypeOf<Effect.Services<typeof endedInStep>>().toEqualTypeOf<Process>();

  const found = process.whereis(name);

  expectTypeOf<Effect.Success<typeof found>>().toEqualTypeOf<Option.Option<Where>>();
  expectTypeOf<Effect.Error<typeof found>>().toEqualTypeOf<never>();

  // @ts-expect-error args for a program that declares none
  const extra = () => process.startChild({ name, program: plain, args: { start: 1 } }, { id: "e" });
  // @ts-expect-error no args for a program that declares them
  const missing = () => process.startChild({ name, program: withArgs }, { id: "f" });
  // @ts-expect-error args of the wrong type
  const wrong = () => process.startChild({ name, program: withArgs, args: { start: "1" } }, { id: "g" });
  // @ts-expect-error outside a step, the plain service needs an id
  const noId = () => process.startChild({ name, program: plain }, {});
  // @ts-expect-error outside a step, ending needs an id
  const noEndId = () => process.terminateChild(name, {});
  // @ts-expect-error a name is a process name, not any string
  const anyName = () => process.whereis("child:1");
  // @ts-expect-error a value that is no program
  const notProgram = () => process.startChild({ name, program: { name: "plain" } }, { id: "h" });

  return [extra, missing, wrong, noId, noEndId, anyName, notProgram];
});

// R11. Plant: add a `place` member to the service, and the refusal compiles.
const placeTypes = Effect.gen(function* () {
  const process = yield* Process;

  // @ts-expect-error a step reads no place: the service has none
  const place = () => process.place;

  return [place];
});

// R12. Plant: type the in-step start's error as `unknown`, and the guard's error line is red.
const guardTypes = () => {
  const guard = <A, E, R>(call: Effect.Effect<A, E, R>) => Effect.andThen(Effect.fail(new Refused()), call);
  const guarded = guard(Process.startChild({ name, program: withArgs, args: { start: 1 } }));

  expectTypeOf<Effect.Error<typeof guarded>>().toEqualTypeOf<Refused>();

  return guarded;
};

// T4. Plant: widen the send's error to `unknown`, and the error lines are red; make `id` optional, and the no-id refusal compiles.
const sendTypes = Effect.gen(function* () {
  const process = yield* Process;

  const plainSend = process.send(name, Tick.make({}), { id: "a" });
  const inStep = Process.send(name, Tick.make({}));

  expectTypeOf<Effect.Success<typeof plainSend>>().toEqualTypeOf<void>();
  expectTypeOf<Effect.Error<typeof plainSend>>().toEqualTypeOf<typeof Process.NoProcess.Type>();
  expectTypeOf<Effect.Services<typeof plainSend>>().toEqualTypeOf<never>();
  expectTypeOf(inStep).toEqualTypeOf<Effect.Effect<void, typeof Process.NoProcess.Type, Process>>();
  expectTypeOf(Process.NoProcess).toExtend<Schema.Top>();

  // @ts-expect-error outside a step, a send needs an id
  const noId = () => process.send(name, Tick.make({}), {});
  // @ts-expect-error a send's name is a process name, not any string
  const anyName = () => Process.send("child:1", Tick.make({}));

  return [noId, anyName];
});

// D9. Plant: type the in-step send's error as `unknown`, and the guard's error line is red.
const sendGuardTypes = () => {
  const guard = <A, E, R>(call: Effect.Effect<A, E, R>) => Effect.andThen(Effect.fail(new Refused()), call);
  const guarded = guard(Process.send(name, Tick.make({})));

  expectTypeOf<Effect.Error<typeof guarded>>().toEqualTypeOf<Refused | typeof Process.NoProcess.Type>();

  return guarded;
};

it("T4 type: `Process.send` is `Effect<void, NoProcess, Process>`; the plain service's send needs an id and fails only `NoProcess`; `Process.NoProcess` is a schema", () => {
  expectTypeOf(sendTypes).not.toBeAny();
});

it("D9 type: a guard piped onto a send shows its own error on the call, beside `NoProcess`", () => {
  expectTypeOf(sendGuardTypes).toBeFunction();
  expectTypeOf(sendGuardTypes()).not.toBeAny();
});

it("R14 type: startChild takes args only and exactly when the program declares them, typed by them; a supervised program fits; the call needs the Journal and the child's needs, and Process in a step; terminateChild fails only NotChild; outside a step each call that changes the table needs an id", () => {
  expectTypeOf(startTypes).not.toBeAny();
});

it("R11 type: no member of the service gives a step its own place", () => {
  expectTypeOf(placeTypes).not.toBeAny();
});

it("R12 type: a guard piped onto a start shows its own error on the call", () => {
  expectTypeOf(guardTypes).toBeFunction();
  expectTypeOf(guardTypes()).not.toBeAny();
});
