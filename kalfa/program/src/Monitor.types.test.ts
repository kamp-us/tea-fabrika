// M10 and M11, the types of monitors: what `monitor` and `demonitor` answer and need, that the plain service needs a caller, that a down message
// listed among a program's inputs types its step's message, which reasons a down message carries, and that a guard's error shows on the call.
// They are checked by the compiler (`tsc`, and the root `typecheck`), and the file also runs under vitest by path: the lines that must compile
// run for real in the helpers, and each line that must not compile sits in a thunk the helper never calls, with its `@ts-expect-error` above it,
// so a refusal that stops being a compile error fails `tsc` as an unused directive. The programs are made up.
import { expectTypeOf, it } from "@effect/vitest";
import { Effect, Schema } from "effect";

import { Process, Program } from "./index.ts";

class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()(
  "Refused",
  {},
) {}

type Ref = typeof Process.Ref.Type;

type Down = typeof Process.Down.Type;

const name = Process.Name.make("land");

const ref = Process.Ref.make("ref-1");

const caller = { name: "lander", pid: Process.Pid.make("pid-1") };

const Watch = Schema.TaggedStruct("watch", { name: Process.Name });

// M11. Plant: make `caller` optional on the plain `monitor`, and the no-caller refusal compiles; widen the down message's reasons to every exit
// reason, and the `taken_over` refusal compiles; give the `noproc` case a pid, and the keys line is red.
const monitorTypes = Effect.gen(function* () {
  const process = yield* Process;

  const inStep = Process.monitor(name);
  const stopInStep = Process.demonitor(ref);

  expectTypeOf(inStep).toEqualTypeOf<Effect.Effect<Ref, never, Process>>();
  expectTypeOf(stopInStep).toEqualTypeOf<Effect.Effect<void, never, Process>>();

  const plain = process.monitor(name, { id: "m", caller });
  const stop = process.demonitor(ref, { caller });

  expectTypeOf(plain).toEqualTypeOf<Effect.Effect<Ref>>();
  expectTypeOf(stop).toEqualTypeOf<Effect.Effect<void>>();

  // @ts-expect-error the app has no mailbox: the plain monitor needs a caller
  const noCaller = () => process.monitor(name, { id: "m" });
  // @ts-expect-error the plain demonitor needs a caller
  const noStopCaller = () => process.demonitor(ref, {});
  // @ts-expect-error a name is a process name, not any string
  const anyName = () => Process.monitor("land");
  // @ts-expect-error a ref is a ref, not any string
  const anyRef = () => Process.demonitor("ref-1");

  return [noCaller, noStopCaller, anyName, anyRef];
});

const downTypes = () => {
  const lander = Program.make("lander").pipe(
    Program.inputs(Schema.Union([Watch, Process.Down]), function* (message) {
      expectTypeOf(message).toEqualTypeOf<typeof Watch.Type | Down>();

      if (message._tag === "down" && "pid" in message) {
        expectTypeOf(message.pid).toEqualTypeOf<typeof Process.Pid.Type>();
        expectTypeOf(message.reason._tag).toEqualTypeOf<
          "normal" | "shutdown" | "killed" | "defect"
        >();
      }

      yield* Effect.void;
    }),
  );

  const ended: Down = {
    _tag: "down",
    ref,
    process: name,
    pid: caller.pid,
    reason: { _tag: "killed" },
  };
  const noproc: Down = { _tag: "down", ref, process: name, reason: { _tag: "noproc" } };

  const takenOver: Down = {
    _tag: "down",
    ref,
    process: name,
    pid: caller.pid,
    // @ts-expect-error a takeover keeps the pid, so no down message carries `taken_over`
    reason: { _tag: "taken_over" },
  };
  // @ts-expect-error a down message for a pid that ended has its pid
  const noPid: Down = { _tag: "down", ref, process: name, reason: { _tag: "killed" } };

  // A `noproc` down message has no pid: its keys are the ref, the process and the reason.
  expectTypeOf<
    keyof Extract<Down, { readonly reason: { readonly _tag: "noproc" } }>
  >().toEqualTypeOf<"_tag" | "ref" | "process" | "reason">();

  return [lander, ended, noproc, takenOver, noPid];
};

// M10. Plant: type the in-step monitor's error as `unknown`, and the guard's error line is red.
const guardTypes = () => {
  const guard = <A, E, R>(call: Effect.Effect<A, E, R>) =>
    Effect.andThen(Effect.fail(new Refused()), call);
  const guarded = guard(Process.monitor(name));

  expectTypeOf<Effect.Error<typeof guarded>>().toEqualTypeOf<Refused>();

  return guarded;
};

it("M11 type: `Process.monitor(name)` is `Effect<Ref, never, Process>` and `Process.demonitor(ref)` is `Effect<void, never, Process>`; the plain calls need a caller; a name and a ref are their schemas' types", () => {
  expectTypeOf(monitorTypes).not.toBeAny();
});

it("M11 type: `Process.Down` in an inputs union types the step's message; a down message with `taken_over` does not compile; a `noproc` one has no pid, and an ended one has its pid", () => {
  expectTypeOf(downTypes).toBeFunction();
});

it("M10 type: a guard piped onto a monitor shows its own error on the call", () => {
  expectTypeOf(guardTypes).toBeFunction();
  expectTypeOf(guardTypes()).not.toBeAny();
});
