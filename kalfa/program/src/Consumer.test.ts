import { expect, expectTypeOf, it } from "@effect/vitest";
import { Journal, Program, State } from "@kalfa/program";
import { Context, Duration, Effect, Layer, Result, Schema, Stream } from "effect";

const contract = {
  role: "changes",
  path: ["lookup"],
  operation: "read",
  version: "1",
  input: Schema.Struct({ ticket: Schema.Int }),
  answer: Schema.Struct({ count: Schema.Int }),
  events: {},
  age: { _tag: "fixed", value: Duration.seconds(3) },
} as const;
class Reads extends Context.Service<Reads, Program.Provider<typeof contract>>()("consumer/reads") {}
class Extra extends Context.Service<Extra, number>()("consumer/extra") {}
class StartRefused extends Schema.TaggedError<StartRefused>()("StartRefused", {}) {}
class StepRefused extends Schema.TaggedError<StepRefused>()("StepRefused", {}) {}
const Total = State.make("total", { schema: Schema.Int, defaultValue: () => 0 });

const declaration = Program.make("counter", {
  args: { initial: Schema.Int },
  inputs: {
    add: Schema.Struct({ by: Schema.Int }).annotate({ actions: [] }),
    clear: Schema.Struct({}).annotate({ actions: [] }),
  },
  events: {},
  outputs: { total: Schema.Int },
  startup: { actions: [] },
  needs: [{ service: Reads, contract }],
});

// `Counter` and `Started` are written out in full: a type derived from the program under test would go wrong along with
// it. The type of a program does not compare its services, so the stream it starts holds those.
type Counter = Program.Program<
  "counter",
  { readonly initial: number },
  | { readonly _tag: "add"; readonly data: { readonly by: number } }
  | { readonly _tag: "clear"; readonly data: {} },
  { readonly total: number },
  StepRefused,
  Reads,
  Program.HasInit<StartRefused | Program.InvalidProgram>
>;
type Bound = Result.Result<Counter, Program.InvalidProgram>;
type Started = Result.Result<
  Stream.Stream<{ readonly total: number }, StartRefused | Program.InvalidProgram, Journal | Reads>,
  Program.InvalidProgram
>;

/** Each callback logs its name when it is called, so a call whose Effect never runs shows up too. */
const separate = (log: Array<string>) =>
  ({
    init: ({ args }) => {
      expectTypeOf(args).toEqualTypeOf<{ readonly initial: number }>();
      log.push("init");
      return args.initial === 100 ? Effect.fail(new StartRefused()) : Total.set(args.initial);
    },
    inputs: {
      add: ({ by }, { args }) => {
        expectTypeOf(by).toEqualTypeOf<number>();
        expectTypeOf(args).toEqualTypeOf<{ readonly initial: number }>();
        log.push("add");
        return Effect.gen(function* () {
          const { count } = yield* (yield* Reads).call({ ticket: by });
          yield* Total.update((total) => total + count);
        });
      },
      clear: (_, { args }) => {
        log.push("clear");
        return args.initial === 100 ? Effect.fail(new StepRefused()) : Total.set(0);
      },
    },
    outputs: () => {
      log.push("outputs");
      return Effect.map(Total, (total) => ({ total }));
    },
  }) satisfies Program.Setup<typeof declaration>;

const int = Schema.Int.check(Schema.isBetween({ minimum: -50, maximum: 50 }));

it("C1, C2, C3 type: a separate setup, an inline one and one with the caller's own data bind to one exact type and start one exact stream", () => {
  const messages = Stream.make({ _tag: "clear", data: {} } as const);
  const handlers = separate([]);
  const plain = Program.bind({
    declaration,
    implementation: Program.implement(declaration, handlers),
  });
  expectTypeOf(plain).toEqualTypeOf<Bound>();
  const plainStarted = Result.map(plain, (counter) => messages.pipe(counter({ initial: 0 })));
  expectTypeOf(plainStarted).toEqualTypeOf<Started>();
  const inlineSetup = Program.implement(declaration, {
    init: ({ args }) =>
      args.initial === 100 ? Effect.fail(new StartRefused()) : Total.set(args.initial),
    inputs: {
      add: ({ by }) => Effect.flatMap(Reads, (reads) => Effect.asVoid(reads.call({ ticket: by }))),
      clear: (_, { args }) =>
        args.initial === 100 ? Effect.fail(new StepRefused()) : Total.set(0),
    },
    outputs: () => Effect.map(Total, (total) => ({ total })),
  });
  const inline = Program.bind({ declaration, implementation: inlineSetup });
  expectTypeOf(inline).toEqualTypeOf<Bound>();
  const inlineStarted = Result.map(inline, (counter) => messages.pipe(counter({ initial: 0 })));
  expectTypeOf(inlineStarted).toEqualTypeOf<Started>();
  const setup = { ...handlers, states: ["idle", "busy"] };
  const labeled = Program.bind({
    declaration,
    implementation: Program.implement(declaration, setup),
  });
  expectTypeOf(labeled).toEqualTypeOf<Bound>();
  const labeledStarted = Result.map(labeled, (counter) => messages.pipe(counter({ initial: 0 })));
  expectTypeOf(labeledStarted).toEqualTypeOf<Started>();
});

it.effect.prop(
  "C4, C5, C6 property: a separate setup, with the caller's own data or without, runs the same, binds without a callback and needs every handler",
  { initial: int, by: int, states: Schema.Tuple([Schema.String, Schema.String]) },
  ({ initial, by, states }) =>
    Effect.gen(function* () {
      const log: Array<string> = [];
      const handlers = separate(log);
      const setup = { ...handlers, states };
      yield* Effect.fromResult(Program.inspect(declaration));
      const plain = yield* Effect.fromResult(
        Program.bind({ declaration, implementation: Program.implement(declaration, handlers) }),
      );
      const labeled = yield* Effect.fromResult(
        Program.bind({ declaration, implementation: Program.implement(declaration, setup) }),
      );
      const { clear: _clear, ...inputs } = setup.inputs;
      const missing = Program.implement(declaration, { ...setup, inputs } as never);
      const refusal = yield* Effect.flip(
        Effect.fromResult(Program.bind({ declaration, implementation: missing })),
      );
      expect(refusal.reason).toBe("handler");
      expect(refusal.path).toEqual(["inputs", "clear"]);
      expect(log).toEqual([]);

      const live = Layer.merge(
        Journal.layerMemory,
        Layer.succeed(Reads, { contract, call: ({ ticket }) => Effect.succeed({ count: ticket }) }),
      );
      for (const counter of [plain, labeled]) {
        log.length = 0;
        const shown = yield* Stream.make(
          { _tag: "add", data: { by } } as const,
          { _tag: "clear", data: {} } as const,
        ).pipe(counter({ initial }), Stream.runCollect, Effect.provide(live));
        expect(shown).toEqual([{ total: initial + by }, { total: 0 }]);
        expect(log).toEqual(["init", "add", "outputs", "clear", "outputs"]);
      }
    }),
  { arbitrary: { runs: 30 } },
);

it("C7 type: a separate setup that breaks its declaration is refused", () => {
  const refused = () => {
    const good = separate([]);
    const { clear: _clear, ...inputs } = good.inputs;
    const missing = { ...good, inputs };
    const add = ({ by }: { readonly by: string }) => Effect.asVoid(Effect.succeed(by));
    const wrongInput = { ...good, inputs: { ...good.inputs, add } };
    const init = ({ args }: { readonly args: { readonly initial: string } }) =>
      Effect.asVoid(Effect.succeed(args.initial));
    const wrongArgs = { ...good, init };
    const wrongOutput = { ...good, outputs: () => Effect.succeed({ total: "wrong" }) };
    const clear = () => Effect.asVoid(Extra);
    const undeclared = { ...good, inputs: { ...good.inputs, clear } };
    Program.implement(declaration, good);
    // @ts-expect-error Each input needs its own handler.
    Program.implement(declaration, missing);
    // @ts-expect-error An input callback's argument is determined by its schema.
    Program.implement(declaration, wrongInput);
    // @ts-expect-error The start arguments are determined by the declaration.
    Program.implement(declaration, wrongArgs);
    // @ts-expect-error A projection must show the declared output type.
    Program.implement(declaration, wrongOutput);
    // @ts-expect-error A handler's service requirement must also appear in the declaration.
    // @effect-diagnostics-next-line missingEffectContext:off -- the compiler error on this line is the law
    Program.implement(declaration, undeclared);
  };
  expectTypeOf(refused).toEqualTypeOf<() => void>();
});
