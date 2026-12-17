// T10, the types of timers: what `startTimer` and `cancelTimer` take and need, how a program meets that need by listing `Process.Timeout`
// among its inputs, and what does not compile. They are checked by the compiler (`tsc`, and the root `typecheck`), and the file also runs
// under vitest by path: the lines that must compile run for real in the helpers, and each line that must not compile sits in a thunk the
// helper never calls, with its `@ts-expect-error` above it, so a refusal that stops being a compile error fails `tsc` as an unused
// directive. Every refusal is one line, so the directive sits on the line the compiler blames. The programs are made up.
import { expectTypeOf, it } from "@effect/vitest";
import { type DateTime, type Duration, Effect, Schema, Stream } from "effect";

import { Journal, Process, Program, State } from "./index.ts";

type Ref = typeof Process.Ref.Type;

type Timeout = typeof Process.Timeout.Type;

const Nudge = Schema.TaggedStruct("nudge", { after: Schema.Finite });

const Refs = State.make("refs", {
  schema: Schema.Array(Process.Ref),
  defaultValue: (): ReadonlyArray<Ref> => [],
});

/** A message another call answers with, as 2138's `Down` will: its `Listed` is not met by listing a `Timeout`. */
type Down = { readonly _tag: "down" };

declare const monitor: Effect.Effect<void, never, Program.Listed<Down>>;

/** A step that sets a timer and keeps its ref. */
const nudge = (message: typeof Nudge.Type | Timeout) =>
  Effect.gen(function* () {
    if (message._tag === "nudge") {
      const ref = yield* Process.startTimer(message.after);

      yield* Refs.update((refs) => [...refs, ref]);
    }
  });

// T10. Plant: drop the `Exclude` in `inputs`, and the listed lines are red; drop it in `init`, and the init-after-inputs line is red; add a
// `name` parameter, and the no-name refusals compile.
const callTypes = () => {
  const start = Process.startTimer("5 minutes");
  const cancel = Process.cancelTimer(Process.Ref.make("a-ref"));

  expectTypeOf(Process.startTimer).parameters.toEqualTypeOf<
    [when: DateTime.DateTime | Duration.Input]
  >();
  expectTypeOf(Process.cancelTimer).parameters.toEqualTypeOf<[ref: Ref]>();
  expectTypeOf<Effect.Success<typeof start>>().toEqualTypeOf<Ref>();
  expectTypeOf<Effect.Error<typeof start>>().toEqualTypeOf<never>();
  expectTypeOf<Effect.Services<typeof start>>().toEqualTypeOf<Program.Listed<Timeout>>();
  expectTypeOf<Effect.Success<typeof cancel>>().toEqualTypeOf<void>();
  expectTypeOf<Effect.Services<typeof cancel>>().toEqualTypeOf<Program.Listed<Timeout>>();

  // @ts-expect-error a start takes no process name
  const named = () => Process.startTimer(1, Process.Name.make("other"));
  // @ts-expect-error a cancel takes no pid
  const byPid = () => Process.cancelTimer(Process.Ref.make("a-ref"), Process.Pid.make("pid"));
  // @ts-expect-error the service has no timer of its own
  const onService = () => Effect.flatMap(Process.asEffect(), (process) => process.startTimer(1));

  return [named, byPid, onService];
};

const listedTypes = () => {
  const listed = Program.make("listed").pipe(
    Program.inputs(Schema.Union([Nudge, Process.Timeout]), nudge),
  );
  const initFirst = Program.make("init-first").pipe(
    Program.init(() => Effect.asVoid(Process.startTimer("1 hour"))),
    Program.inputs(Schema.Union([Nudge, Process.Timeout]), nudge),
  );
  const initAfter = Program.make("init-after").pipe(
    Program.inputs(Schema.Union([Nudge, Process.Timeout]), nudge),
    Program.init(() => Effect.asVoid(Process.startTimer("1 hour"))),
  );
  const other = Program.make("other").pipe(
    Program.inputs(Schema.Union([Nudge, Process.Timeout]), (message) =>
      Effect.andThen(nudge(message), monitor),
    ),
  );
  const unlisted = Program.make("unlisted").pipe(
    Program.inputs(Nudge, (message) => Effect.asVoid(Process.startTimer(message.after))),
  );
  const input = Stream.make(Nudge.make({ after: 1 }));

  const runs = {
    listed: input.pipe(listed()),
    initFirst: input.pipe(initFirst()),
    initAfter: input.pipe(initAfter()),
    other: input.pipe(other()),
    unlisted: input.pipe(unlisted()),
  };

  expectTypeOf<Stream.Services<typeof runs.listed>>().toEqualTypeOf<Journal>();
  expectTypeOf<Stream.Services<typeof runs.initFirst>>().toEqualTypeOf<Journal>();
  expectTypeOf<Stream.Services<typeof runs.initAfter>>().toEqualTypeOf<Journal>();
  expectTypeOf<Stream.Services<typeof runs.other>>().toEqualTypeOf<
    Program.Listed<Down> | Journal
  >();
  expectTypeOf<Stream.Services<typeof runs.unlisted>>().toEqualTypeOf<
    Program.Listed<Timeout> | Journal
  >();

  const drained = runs.unlisted.pipe(Stream.runDrain, Effect.provide(Journal.layerMemory));

  // @ts-expect-error a program that sets a timer and does not list Process.Timeout cannot run
  // @effect-diagnostics-next-line missingEffectContext:off -- the compiler error on this line is the law
  const run = () => Effect.runPromise(drained);
  const setsTimer = function* () {
    yield* Process.startTimer(1);

    return 1;
  };
  // @ts-expect-error an outputs body cannot set a timer
  // @effect-diagnostics-next-line missingEffectContext:off -- the compiler error on this line is the law
  const outputs = () => Program.outputs(Schema.Finite, setsTimer);

  return [run, outputs];
};

it("T10 type: `startTimer` and `cancelTimer` need `Listed<Timeout>`, which a program loses by listing `Process.Timeout` among its inputs, with `init` before or after `inputs`; another `Listed` stays; one that sets a timer and does not list it does not run; the service has no timer method, neither call takes a name or a pid, and an outputs body cannot call them", () => {
  expectTypeOf(callTypes).toBeFunction();
  expectTypeOf(listedTypes).toBeFunction();
});
