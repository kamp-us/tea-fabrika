// R11, R12, R14, K12, K13, T4 and D9, the types of processes: what a start takes and needs, what ending and finding a process can fail with, that a step never reads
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

class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()(
  "Refused",
  {},
) {}

const Tick = Schema.TaggedStruct("tick", {});

const plain = Program.make("plain").pipe(
  Program.inputs(Tick, () => Effect.flatMap(Desk, (desk) => desk.note)),
);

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
  const wrong = () =>
    // @ts-expect-error args of the wrong type
    process.startChild({ name, program: withArgs, args: { start: "1" } }, { id: "g" });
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
  const guard = <A, E, R>(call: Effect.Effect<A, E, R>) =>
    Effect.andThen(Effect.fail(new Refused()), call);
  const guarded = guard(Process.startChild({ name, program: withArgs, args: { start: 1 } }));

  expectTypeOf<Effect.Error<typeof guarded>>().toEqualTypeOf<Refused>();

  return guarded;
};

// K12. Plant: type the in-step link's or exit's error as `unknown`, and the guard's error lines are red.
const linkGuardTypes = () => {
  const guard = <A, E, R>(call: Effect.Effect<A, E, R>) =>
    Effect.andThen(Effect.fail(new Refused()), call);
  const linked = guard(Process.link(name));
  const sent = guard(Process.exit(Process.Pid.make("pid-1"), "kill"));

  expectTypeOf<Effect.Error<typeof linked>>().toEqualTypeOf<Refused>();
  expectTypeOf<Effect.Error<typeof sent>>().toEqualTypeOf<Refused>();

  return [linked, sent];
};

const Exit = Process.Exit;

type LinkAnswer = typeof Process.LinkAnswer.Type;

// K13. Plant: add a `trap?: boolean` to `ChildSpec`, and the trap refusal compiles; widen the signal to `string`, and the signal refusal
// compiles; type `link`'s answer as `unknown`, and the answer line is red; tag the exit message `EXIT`, and the tag line is red.
const linkTypes = Effect.gen(function* () {
  const process = yield* Process;
  const pid = Process.Pid.make("pid-1");
  const linked = Process.link(name);
  const unlinked = Process.unlink(pid);
  const sent = Process.exit(pid, "shutdown");

  expectTypeOf<typeof linked>().toEqualTypeOf<Effect.Effect<LinkAnswer, never, Process>>();
  expectTypeOf<typeof unlinked>().toEqualTypeOf<Effect.Effect<void, never, Process>>();
  expectTypeOf<typeof sent>().toEqualTypeOf<Effect.Effect<void, never, Process>>();
  expectTypeOf<Effect.Success<ReturnType<typeof process.link>>>().toEqualTypeOf<LinkAnswer>();
  expectTypeOf<(typeof Exit.Type)["_tag"]>().toEqualTypeOf<"exit">();

  const reads = Program.make("reads").pipe(
    Program.inputs(Schema.Union([Tick, Exit]), (message) => {
      if (message._tag === "exit") {
        expectTypeOf(message).toEqualTypeOf<typeof Exit.Type>();
        expectTypeOf(message.pid).toEqualTypeOf<typeof Process.Pid.Type | undefined>();
        expectTypeOf(message.reason).toEqualTypeOf<typeof Process.ExitReason.Type>();
      }

      return Effect.void;
    }),
  );

  // @ts-expect-error an exit signal is `shutdown` or `kill`, nothing else
  const stop = () => Process.exit(pid, "stop");
  // @ts-expect-error the plain exit takes an exit signal, not any string
  const anySignal = () => process.exit(pid, "normal", { id: "a" });
  // @ts-expect-error there is no trap flag: listing the exit message is the trap
  const flag = () => process.startChild({ name, program: plain, trap: true }, { id: "t" });
  // @ts-expect-error inputs takes a schema and a step, and no third argument
  const third = () => Program.inputs(Tick, () => Effect.void, { trap: true });

  return [reads, stop, anySignal, flag, third];
});

// T4. Plant: widen the send's error to `unknown`, and the error lines are red; make `id` optional, and the no-id refusal compiles.
const sendTypes = Effect.gen(function* () {
  const process = yield* Process;

  const plainSend = process.send(name, Tick.make({}), { id: "a" });
  const inStep = Process.send(name, Tick.make({}));

  expectTypeOf<Effect.Success<typeof plainSend>>().toEqualTypeOf<void>();
  expectTypeOf<Effect.Error<typeof plainSend>>().toEqualTypeOf<
    typeof Process.NoProcess.Type | typeof Process.SendConflict.Type
  >();
  expectTypeOf<Effect.Services<typeof plainSend>>().toEqualTypeOf<never>();
  expectTypeOf(inStep).toEqualTypeOf<
    Effect.Effect<void, typeof Process.NoProcess.Type | typeof Process.SendConflict.Type, Process>
  >();
  expectTypeOf(Process.NoProcess).toExtend<Schema.Top>();

  // @ts-expect-error outside a step, a send needs an id
  const noId = () => process.send(name, Tick.make({}), {});
  // @ts-expect-error a send's name is a process name, not any string
  const anyName = () => Process.send("child:1", Tick.make({}));

  return [noId, anyName];
});

// D9. Plant: type the in-step send's error as `unknown`, and the guard's error line is red.
const sendGuardTypes = () => {
  const guard = <A, E, R>(call: Effect.Effect<A, E, R>) =>
    Effect.andThen(Effect.fail(new Refused()), call);
  const guarded = guard(Process.send(name, Tick.make({})));

  expectTypeOf<Effect.Error<typeof guarded>>().toEqualTypeOf<
    Refused | typeof Process.NoProcess.Type | typeof Process.SendConflict.Type
  >();

  return guarded;
};

it("T4 type: `Process.send` is `Effect<void, NoProcess | SendConflict, Process>`; the plain service's send needs an id and fails with `NoProcess` or `SendConflict`; `Process.NoProcess` is a schema", () => {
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

it("K12 type: a guard piped onto a link or an exit in a step shows its own error on the call", () => {
  expectTypeOf(linkGuardTypes).toBeFunction();
  expectTypeOf(linkGuardTypes()).not.toBeAny();
});

it("K13 type: link answers `linked` or `noproc` and needs only Process in a step; an exit signal is `shutdown` or `kill`; a program that lists the exit message reads it typed; there is no trap flag on a child spec or on inputs", () => {
  expectTypeOf(linkTypes).not.toBeAny();
});

it("R12 type: a guard piped onto a start shows its own error on the call", () => {
  expectTypeOf(guardTypes).toBeFunction();
  expectTypeOf(guardTypes()).not.toBeAny();
});

it("I1 type: an id is distinct from a name, a pid and a delivery, and a group keeps every requirement", () => {
  type Id = typeof Process.Id.Type;
  type Other = typeof Process.Name.Type | typeof Process.Pid.Type | typeof Program.DeliveryId.Type;
  expectTypeOf<Id>().not.toExtend<Other>();
  expectTypeOf<Extract<Other, Id>>().toEqualTypeOf<never>();
  const group = Process.startChildren([
    { name, program: supervised },
    { name, program: withArgs, args: { start: 1 } },
  ]);
  expectTypeOf<Effect.Services<typeof group>>().toEqualTypeOf<
    Process | Journal | Desk | Pace | Supervisor
  >();
  const invalid = () =>
    Process.startChildren([
      // @ts-expect-error a group must check each program's args
      { name, program: withArgs },
    ]);
  expectTypeOf(invalid).toBeFunction();
});
