// DT1 to DT5, the types of a step's delivery: where `Program.Step` can be read, what it leaves in the run's requirements, and what `Program.deliver`
// and the run call take. They are checked by the compiler (`tsc`, and the root `typecheck`), and the file also runs under vitest by path, in the form
// of `Program.types.test.ts`: the lines that must compile run for real in the helpers, and each line that must not compile sits in a thunk the helper
// never calls, with its `@ts-expect-error` above it, so a refusal that stops being a compile error fails `tsc` as an unused directive. The programs
// are made up.
import { expectTypeOf, it } from "@effect/vitest";
import { Context, Effect, Layer, Result, Schema, Stream } from "effect";
import { HttpClient } from "effect/http";

import { Journal, Process, Program, State } from "./index.ts";

const Refresh = Schema.TaggedStruct("refresh", {});

const Other = Schema.TaggedStruct("other", {});

const Seen = State.make("seen", { schema: Schema.Finite, defaultValue: () => 0 });

/** A client that answers nothing: no law here sends a request. */
const silent = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make(() => Effect.die("no request is sent")),
);

/** The input stream's own requirement and error, so a law sees them pass through. */
class Source extends Context.Service<Source, { readonly name: string }>()("test/Source") {}

class Torn extends Schema.TaggedError<Torn, { readonly brand: unique symbol }>()("Torn", {}) {}

/** An input stream with an error and a requirement of its own. */
const input: Stream.Stream<typeof Refresh.Type, Torn, Source> = Stream.make(Refresh.make({}));

const step = { id: Program.DeliveryId.make("press-7f3a"), metadata: { identity: { name: "a" } } };

/** A step that reads its delivery, a state and a service, as a generator. */
const board = Program.make("board").pipe(
  Program.inputs(Refresh, function* () {
    const delivery = yield* Program.Step;

    expectTypeOf(delivery.id).toEqualTypeOf<Program.DeliveryId>();
    expectTypeOf(delivery.metadata).toEqualTypeOf<Program.Metadata>();
    yield* HttpClient.HttpClient;
    yield* Seen.update((n) => n + 1);
  }),
  Program.outputs(Schema.Finite, function* () {
    return yield* Seen;
  }),
);

/** The same step, as a function that gives an Effect. */
const boardAsEffect = Program.make("board").pipe(
  Program.inputs(Refresh, () =>
    Effect.gen(function* () {
      yield* Program.Step;
      yield* HttpClient.HttpClient;
      yield* Seen.update((n) => n + 1);
    }),
  ),
);

// DT1. Plant: take `Step` out at the run call (`Exclude<R, State.Any | State.Write | Step>`) and not at `inputs`, and DT2's refusal compiles; leave it
// in at `inputs`, and the requirement lines are red.
const stepTypes = () => {
  const stream = input.pipe(board());
  const asEffect = input.pipe(boardAsEffect());
  const provided = Stream.make(Refresh.make({})).pipe(
    board(),
    Stream.runDrain,
    Effect.provide(Journal.layerMemory.pipe(Layer.provideMerge(silent))),
  );

  expectTypeOf<Stream.Services<typeof stream>>().toEqualTypeOf<
    Source | HttpClient.HttpClient | Journal
  >();
  expectTypeOf<Stream.Services<typeof asEffect>>().toEqualTypeOf<
    Source | HttpClient.HttpClient | Journal
  >();
  expectTypeOf<Effect.Services<typeof provided>>().toEqualTypeOf<never>();
};

const readsInInit = Program.make("board").pipe(
  Program.init(function* () {
    yield* Program.Step;
  }),
  Program.inputs(Refresh, function* () {
    yield* Seen.update((n) => n + 1);
  }),
);

// DT2. Plant: exclude `Step` at the run call, and the init's `Program.Step` leaves the stream: both lines red.
const initTypes = () => {
  const stream = Stream.make(Refresh.make({})).pipe(readsInInit());
  const drained = stream.pipe(Stream.runDrain);

  expectTypeOf<Stream.Services<typeof stream>>().toEqualTypeOf<Program.Step | Journal>();

  // @ts-expect-error an init that reads Program.Step, run with only the journal provided
  // @effect-diagnostics-next-line missingEffectContext:off -- the compiler error on this line is the law
  const journalOnly = () => Effect.runPromise(drained.pipe(Effect.provide(Journal.layerMemory)));

  return [journalOnly];
};

const readsInOutputs = function* () {
  yield* Program.Step;

  return 1;
};

// DT3. Plant: widen `outputs`' body to `State.Any | Step`, and the refusal compiles.
const outputTypes = () => {
  // @ts-expect-error Program.Step inside outputs
  // @effect-diagnostics-next-line missingEffectContext:off -- the compiler error on this line is the law
  const shown = () => Program.make("p").pipe(Program.outputs(Schema.Finite, readsInOutputs));

  return [shown];
};

// DT4. Plant: make `Step` a `Context.Reference` with a default, and the refusal compiles.
const outsideTypes = () => {
  const provided = Effect.service(Program.Step).pipe(Effect.provideService(Program.Step, step));

  expectTypeOf<Effect.Services<typeof provided>>().toEqualTypeOf<never>();

  // @ts-expect-error Program.Step outside a program, with nothing provided
  // @effect-diagnostics-next-line missingEffectContext:off -- the compiler error on this line is the law
  const alone = () => Effect.runPromise(Effect.service(Program.Step));

  return [alone];
};

const notJson = { when: new Date(0) };

const withFunction = { call: () => 1 };

// DT5. Plant: type `id` as `string`, and the plain-string line compiles; type `metadata` as `Record<string, unknown>`, and the two slot lines compile;
// take `Stream<unknown>` in the run call, and the `Other` line compiles.
const deliveryTypes = () => {
  const delivered = Program.deliver(Refresh.make({}), { id: step.id, metadata: step.metadata });
  const metadataOnly = Program.deliver(Refresh.make({}), { metadata: {} });
  const mixed = input.pipe(
    Stream.map((message) => (message._tag === "refresh" ? delivered : metadataOnly)),
  );
  const both: Stream.Stream<
    typeof Refresh.Type | Program.Delivery<typeof Refresh.Type>,
    Torn,
    Source
  > = mixed;
  const plain = input.pipe(board());
  const fed = both.pipe(board());

  expectTypeOf(delivered).toEqualTypeOf<Program.Delivery<{ readonly _tag: "refresh" }>>();
  expectTypeOf<Stream.Error<typeof fed>>().toEqualTypeOf<Torn>();
  expectTypeOf<Stream.Error<typeof plain>>().toEqualTypeOf<Torn>();
  expectTypeOf<Stream.Services<typeof fed>>().toEqualTypeOf<Stream.Services<typeof plain>>();
  expectTypeOf<Stream.Success<typeof fed>>().toEqualTypeOf<Stream.Success<typeof plain>>();

  // @ts-expect-error a plain string as a delivery id
  const text = () => Program.deliver(Refresh.make({}), { id: "press-7f3a" });
  // @ts-expect-error a metadata slot holding a function
  const fn = () => Program.deliver(Refresh.make({}), { metadata: withFunction });
  // @ts-expect-error a metadata slot holding a Date
  const date = () => Program.deliver(Refresh.make({}), { metadata: notJson });
  // @ts-expect-error a delivery of another program's message
  const other = () => Stream.make(Program.deliver(Other.make({}), {})).pipe(board());

  return [text, fn, date, other];
};

// DT6. Plant: export `type InitError` from `Program.ts`, and the refusal compiles.
const rootTypes = () => {
  // @ts-expect-error the root names no type for an init's errors: C11 adds no public name beyond Step, DeliveryId, Metadata, deliver and Delivery
  const leaked = () => expectTypeOf<Program.InitError<never>>().toBeNever();

  return [leaked];
};

// The positive lines run once when the file loads, so vitest by path runs them for real; each refusal is a thunk, kept and never called, since its line
// is the compile error.
const refusals = [initTypes(), outputTypes(), outsideTypes(), deliveryTypes(), rootTypes()];

stepTypes();

it("DT1 type: a step's read is the run's: a step that reads Program.Step, a state and HttpClient gives a run whose requirements are exactly the input's, HttpClient and Journal, in both forms, and it runs with those provided", () => {
  expectTypeOf(stepTypes).toBeFunction();
});

it("DT2 type: init has no step: an init that reads Program.Step leaves it in the run's requirements, and providing only the journal does not compile", () => {
  expectTypeOf(initTypes).toBeFunction();
});

it("DT3 type: outputs have no step: Program.Step inside outputs does not compile", () => {
  expectTypeOf(outputTypes).toBeFunction();
});

it("DT4 type: outside a program Program.Step is missing: running it alone does not compile, and with it provided it does", () => {
  expectTypeOf(outsideTypes).toBeFunction();
});

it("DT5 type: deliveries are typed: a plain string id, a metadata slot holding a function or a Date, and another message's delivery do not compile; a stream of messages and their deliveries gives the plain stream's types", () => {
  expectTypeOf(refusals).toBeArray();
});

it("DT6 type: the root adds no type name beyond the plan's: Program.InitError does not compile", () => {
  expectTypeOf(rootTypes).toBeFunction();
});

it("N1 type: only input handlers discharge the Step needed by finish", () => {
  expectTypeOf(Process.finish).toEqualTypeOf<Effect.Effect<void, never, Program.Step>>();
  const direct = Program.make("direct").pipe(Program.inputs(Refresh, () => Process.finish));
  const generator = Program.make("generator").pipe(
    Program.inputs(Refresh, function* () {
      yield* Process.finish;
    }),
  );
  const init = Program.make("init").pipe(Program.init(() => Process.finish));
  const declaration = Program.make("bound", {
    args: {},
    inputs: { refresh: Schema.Struct({}).annotate({ actions: [] }) },
    outputs: {},
    events: {},
    startup: { actions: [] },
    needs: [],
  });
  const bound = Result.getOrThrow(
    Program.bind({
      declaration,
      implementation: Program.implement(declaration, { inputs: { refresh: () => Process.finish } }),
    }),
  );
  const a = Stream.make(Refresh.make({})).pipe(direct());
  const b = Stream.make(Refresh.make({})).pipe(generator());
  const c = Stream.empty.pipe(bound());
  const d = Stream.empty.pipe(init());
  expectTypeOf<Stream.Services<typeof a>>().toEqualTypeOf<Journal>();
  expectTypeOf<Stream.Services<typeof b>>().toEqualTypeOf<Journal>();
  expectTypeOf<Stream.Services<typeof c>>().toEqualTypeOf<Journal>();
  expectTypeOf<Stream.Services<typeof d>>().toEqualTypeOf<Journal | Program.Step>();
  const output = function* () {
    yield* Process.finish;
    return 1;
  };
  const invalid = () => {
    // @ts-expect-error Output projections have no step.
    // @effect-diagnostics-next-line missingEffectContext:off -- the compiler refusal is the law
    Program.make("projection").pipe(Program.outputs(Schema.Int, output));
    // @ts-expect-error A standalone Effect cannot supply the step.
    // @effect-diagnostics-next-line missingEffectContext:off -- the compiler refusal is the law
    Effect.runPromise(Process.finish);
  };
  expectTypeOf(invalid).toBeFunction();
});
