// T1 to T5, T7, T8, T10 and T11, a program's types: what a program, its inputs and its outputs accept at compile time and what they refuse. They are checked by
// the compiler (`tsc`, and the root `typecheck`), and the file also runs under vitest by path: the lines that must compile run for real in the
// helpers, and each line that must not compile sits in a thunk the helper never calls, with its `@ts-expect-error` above it, so a refusal that stops
// being a compile error fails `tsc` as an unused directive. Every refusal is one line, so the directive sits on the line the compiler blames; a body
// that must be refused is written on its own lines above the refusal, and the refusal hands it over. The programs are made up.
import { expectTypeOf, it } from "@effect/vitest";
import { Console, Effect, Layer, Schema, Stream } from "effect";
import { HttpClient } from "effect/http";

import { Journal, Program, State } from "./index.ts";

const Lookup = Schema.TaggedStruct("lookup", { user: Schema.String });

const Seen = State.make("seen", { schema: Schema.Finite, defaultValue: () => 0 });

/** The same name as `Seen`, and another type. */
const SeenText = State.make("seen", { schema: Schema.String, defaultValue: () => "" });

/** The same name as `Seen`, and a literal of its type. */
const SeenOne = State.make("seen", { schema: Schema.Literal(1), defaultValue: () => 1 as const });

/** A state whose value is a union of literals. */
const Phase = State.make("phase", {
  schema: Schema.Literals(["a", "b"]),
  defaultValue: () => "a" as const,
});

/** A client that answers nothing: no law here sends a request. */
const silent = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make(() => Effect.die("no request is sent")),
);

// ---- T1 and T2: what the run needs and what it leaves out

const github = Program.make("github").pipe(
  Program.inputs(Lookup, function* (message) {
    const res = yield* HttpClient.get(`https://api.github.com/users/${message.user}`);

    yield* Console.log(yield* res.json);
    yield* Seen.update((n) => n + 1);
  }),
);

const counter = Program.make("counter").pipe(
  Program.inputs(Schema.Finite, function* (by) {
    yield* Seen.update((n) => n + by);
  }),
);

// T1. Plant: drop `| Journal` from the run call's requirements, and the `Journal` line is red and the "does not compile" line compiles. A step's error
// no longer reaches the stream (T10), so its error line reads `never`.
const journalTypes = () => {
  const stream = Stream.make(Lookup.make({ user: "octocat" })).pipe(github());
  const drained = stream.pipe(Stream.runDrain);
  const provided = drained.pipe(
    Effect.provide(Journal.layerMemory.pipe(Layer.provideMerge(silent))),
  );

  expectTypeOf<Stream.Services<typeof stream>>().toEqualTypeOf<HttpClient.HttpClient | Journal>();
  expectTypeOf<Stream.Error<typeof stream>>().toEqualTypeOf<never>();
  expectTypeOf<Stream.Success<typeof stream>>().toEqualTypeOf<never>();
  expectTypeOf<Effect.Services<typeof provided>>().toEqualTypeOf<never>();

  // @ts-expect-error running it with only the HTTP client provided
  // @effect-diagnostics-next-line missingEffectContext:off -- the compiler error on this line is the law
  const noJournal = () => Effect.runPromise(drained.pipe(Effect.provide(silent)));

  return [noJournal];
};

// T2. Plant: return `R` without the `Exclude`, and the stream lines fail.
const stateTypes = () => {
  const step = Seen.update((n) => n + 1);
  const stream = Stream.make(1).pipe(counter());
  const provided = stream.pipe(Stream.runDrain, Effect.provide(Journal.layerMemory));

  expectTypeOf<Effect.Services<typeof step>>().toEqualTypeOf<
    State.State<"seen", number> | State.Write
  >();
  expectTypeOf<Stream.Services<typeof stream>>().toEqualTypeOf<Journal>();
  expectTypeOf<Effect.Services<typeof provided>>().toEqualTypeOf<never>();
};

// ---- T3: two states of one name

const Number1 = Schema.Finite;

const numberAndText = Program.make("p").pipe(
  Program.inputs(Number1, function* () {
    yield* Seen.update((n) => n);
    yield* SeenText.update((text) => text);
  }),
);

const literalAndNumber = Program.make("p").pipe(
  Program.inputs(Number1, function* () {
    yield* SeenOne.update((one) => one);
    yield* Seen.update((n) => n);
  }),
);

const stepThenOutput = Program.make("p").pipe(
  Program.inputs(Number1, function* () {
    yield* Seen.update((n) => n);
  }),
  Program.outputs(Schema.String, function* () {
    return yield* SeenText;
  }),
);

const phaseAlone = Program.make("p").pipe(
  Program.inputs(Number1, function* () {
    yield* Phase.set("a");
    yield* Phase.update((phase) => phase);
  }),
);

const twice = Program.make("p").pipe(
  Program.inputs(Number1, function* () {
    yield* Seen.update((n) => n);
    yield* Seen.update((n) => n + 1);
  }),
);

// T3. Plant: make the value type covariant, and the literal line compiles; delete the clash check, and all three lines compile.
const clashTypes = () => {
  // A state whose value is a union of literals compiles alone, and so does one declaration touched twice.
  const stream = Stream.make(1).pipe(phaseAlone());
  const again = Stream.make(1).pipe(twice());

  expectTypeOf<Stream.Services<typeof stream>>().toEqualTypeOf<Journal>();
  expectTypeOf<Stream.Services<typeof again>>().toEqualTypeOf<Journal>();

  // @ts-expect-error two declarations of one name, one a number and one a text
  const mixed = () => numberAndText();
  // @ts-expect-error two declarations of one name, one a literal and one a number
  const literal = () => literalAndNumber();
  // @ts-expect-error two declarations of one name, one in a step and one in the outputs
  const across = () => stepThenOutput();

  return [mixed, literal, across];
};

// ---- T4: outputs read and nothing else

const reading = function* () {
  return yield* Seen;
};

const setting = function* () {
  yield* Seen.set(1);

  return 1;
};

const updating = function* () {
  yield* Seen.update((n) => n);

  return 1;
};

const calling = function* () {
  yield* HttpClient.HttpClient;

  return 1;
};

const failing = function* () {
  yield* Effect.fail("no");

  return 1;
};

// T4. Plant: widen the outputs generator's bound to `Effect<any, any, any>`, and the four refusals compile; widen it to `Effect<any, never, any>`, and the
// service line compiles (the service it yields has no error, so only the requirement refuses it).
const outputTypes = () => {
  const shown = Program.make("p").pipe(Program.outputs(Schema.Finite, reading));

  const both = Program.make("p").pipe(
    Program.outputs(
      Schema.Struct({ seen: Schema.Finite, phase: Schema.Literals(["a", "b"]) }),
      function* () {
        return { seen: yield* Seen, phase: yield* Phase };
      },
    ),
  );

  expectTypeOf(Stream.empty.pipe(shown())).toEqualTypeOf<Stream.Stream<number, never, Journal>>();
  expectTypeOf(Stream.empty.pipe(both())).toEqualTypeOf<
    Stream.Stream<{ readonly seen: number; readonly phase: "a" | "b" }, never, Journal>
  >();

  // @ts-expect-error a set inside outputs
  // @effect-diagnostics-next-line missingEffectContext:off -- the compiler error on this line is the law
  const set = () => Program.make("p").pipe(Program.outputs(Schema.Finite, setting));
  // @ts-expect-error an update inside outputs
  // @effect-diagnostics-next-line missingEffectContext:off -- the compiler error on this line is the law
  const update = () => Program.make("p").pipe(Program.outputs(Schema.Finite, updating));
  // @ts-expect-error a service that is no state inside outputs
  // @effect-diagnostics-next-line missingEffectContext:off -- the compiler error on this line is the law
  const service = () => Program.make("p").pipe(Program.outputs(Schema.Finite, calling));
  // @ts-expect-error a typed failure inside outputs
  // @effect-diagnostics-next-line missingEffectError:off -- the compiler error on this line is the law
  const failure = () => Program.make("p").pipe(Program.outputs(Schema.Finite, failing));

  return [set, update, service, failure];
};

// ---- T5: args

const Token = Schema.Struct({ token: Schema.String });

const withArgs = Program.make("a", { args: Token }).pipe(
  Program.inputs(Schema.Finite, function* (_n, { args }) {
    expectTypeOf(args).toEqualTypeOf<{ readonly token: string }>();
    yield* Seen.set(args.token.length);
  }),
  Program.outputs(Schema.String, function* ({ args }) {
    expectTypeOf(args).toEqualTypeOf<{ readonly token: string }>();
    yield* Seen;

    return args.token;
  }),
);

const noArgs = Program.make("n").pipe(
  Program.inputs(Schema.Finite, function* (n) {
    yield* Seen.set(n);
  }),
);

// T5. Plant: type the second value as `{ args: Args }` always, and the destructure line compiles; type the run call as `(args?: Args)`, and the `{}` line
// compiles.
const argsTypes = () => {
  expectTypeOf(withArgs).parameters.toEqualTypeOf<[args: { readonly token: string }]>();
  expectTypeOf(noArgs).parameters.toEqualTypeOf<[]>();

  const stream = Stream.make(1).pipe(withArgs({ token: "x" }));

  expectTypeOf<Stream.Success<typeof stream>>().toEqualTypeOf<string>();

  // @ts-expect-error a program with no args called with some
  const given = () => noArgs({});
  // @ts-expect-error a program with args called with none
  const missing = () => withArgs();
  // @ts-expect-error a program with args called with another type
  const wrong = () => withArgs({ token: 1 });

  const destructured = () =>
    // @ts-expect-error `args` in the step of a program with no args
    Program.make("n").pipe(Program.inputs(Schema.Finite, (_n, { args: _a }) => Effect.void));

  return [given, missing, wrong, destructured];
};

// ---- T7: one inputs and one outputs

const inputsOnce = Program.make("p").pipe(
  Program.inputs(Schema.Finite, function* () {
    yield* Seen.set(1);
  }),
);

const outputsOnce = Program.make("p").pipe(Program.outputs(Schema.Finite, reading));

const nothing = function* () {
  yield* Seen.set(2);
};

// T7. Plant: drop the invariant markers, and the second-inputs and second-outputs lines compile.
const onceTypes = () => {
  expectTypeOf(
    Program.make("p").pipe(
      Program.inputs(Schema.Finite, nothing),
      Program.outputs(Schema.Finite, reading),
    ),
  ).not.toBeNever();
  expectTypeOf(
    Program.make("p").pipe(
      Program.outputs(Schema.Finite, reading),
      Program.inputs(Schema.Finite, nothing),
    ),
  ).not.toBeNever();

  // @ts-expect-error a second inputs
  const secondInputs = () => inputsOnce.pipe(Program.inputs(Schema.Finite, nothing));
  // @ts-expect-error a second outputs
  const secondOutputs = () => outputsOnce.pipe(Program.outputs(Schema.Finite, reading));

  return [secondInputs, secondOutputs];
};

// ---- T8: both step forms

const asGenerator = Program.make("p").pipe(
  Program.inputs(Schema.Finite, function* (n) {
    yield* Seen.update((value) => value + n);

    return yield* Effect.fail("no" as const);
  }),
);

const asEffect = Program.make("p").pipe(
  Program.inputs(Schema.Finite, (n) =>
    Effect.gen(function* () {
      yield* Seen.update((value) => value + n);

      return yield* Effect.fail("no" as const);
    }),
  ),
);

/** The error type parameter of a program: what its steps can fail with. */
type StepError<P> =
  P extends Program.Program<infer _Name, infer _Args, infer _In, infer _Out, infer E, infer _R>
    ? E
    : "no program";

// T8. Plant: keep only the generator overload, and the Effect line fails. The stream no longer carries a step's error, so the two programs' own error
// parameters are compared.
const formTypes = () => {
  const fromGenerator = Stream.make(1).pipe(asGenerator());
  const fromEffect = Stream.make(1).pipe(asEffect());

  expectTypeOf<StepError<typeof asEffect>>().toEqualTypeOf<StepError<typeof asGenerator>>();
  expectTypeOf<Stream.Services<typeof fromEffect>>().toEqualTypeOf<
    Stream.Services<typeof fromGenerator>
  >();
  expectTypeOf<StepError<typeof asEffect>>().toEqualTypeOf<"no">();
};

// ---- T10: the stream's error is the input's alone

/** An input stream that may fail with `"in"`. */
const failingInput = Stream.make(1).pipe(
  Stream.mapEffect((n) => (n > 0 ? Effect.succeed(n) : Effect.fail("in" as const))),
);

// T10. Plant: return `E | E2` from the run call, and both lines are red.
const streamErrorTypes = () => {
  const hackers = Stream.make(Lookup.make({ user: "octocat" })).pipe(github());
  const failing = failingInput.pipe(asGenerator());

  expectTypeOf<Stream.Error<typeof hackers>>().toEqualTypeOf<never>();
  expectTypeOf<Stream.Error<typeof failing>>().toEqualTypeOf<"in">();
};

// ---- T9: a journal's place cannot be made by hand

type Opened = Effect.Success<ReturnType<Journal["Service"]["open"]>>;

// T9. Plant: key `Opened` with a string again, and the literal line compiles.
const openedTypes = () => {
  expectTypeOf<Opened>().not.toBeAny();
  expectTypeOf<Opened>().not.toBeNever();

  // @ts-expect-error a literal with no key
  const empty = (): Opened => ({});
  // @ts-expect-error a literal with the key written as a string
  const written = (): Opened => ({ "~@kalfa/program/Opened": "~@kalfa/program/Opened" });
  // @ts-expect-error a literal with a symbol of its own as the key
  const own = (): Opened => ({ [Symbol("opened")]: true });

  return [empty, written, own];
};

// ---- T11: a program's step errors are covariant

/** A program of `asGenerator`'s shape whose steps may fail with `E`. */
type SeenProgram<E> = Program.Program<
  "p",
  never,
  number,
  never,
  E,
  State.State<"seen", number> | State.Write
>;

// T11. Plant: delete the `error` slot of the program's marker, and the refusal compiles; make it `Types.Invariant<E>`, and the wider line is red.
const errorTypes = () => {
  const wider: SeenProgram<"no" | "other"> = asGenerator;

  // @ts-expect-error a program whose step fails with "no" where a program whose steps never fail is wanted
  const narrower = (): SeenProgram<never> => asGenerator;

  return [wider, narrower];
};

// The positive lines run once when the file loads, so vitest by path runs them for real; each refusal is a thunk, kept and never called, since its line
// is the compile error.
const refusals = [
  journalTypes(),
  clashTypes(),
  outputTypes(),
  argsTypes(),
  onceTypes(),
  openedTypes(),
  errorTypes(),
];

stateTypes();

formTypes();

streamErrorTypes();

it("T1 type: a program run needs the journal and what its steps use, and with both provided needs nothing; with only the client it does not compile", () => {
  expectTypeOf(refusals).toBeArray();
});

it("T2 type: a state is in each step's requirements and leaves the stream's, so the app provides nothing per state", () => {
  expectTypeOf(stateTypes).toBeFunction();
});

it("T3 type: two declarations of one name and different types do not compile, in a step or across a step and the outputs, and a state of a union of literals compiles alone", () => {
  expectTypeOf(clashTypes).toBeFunction();
});

it("T4 type: outputs only read states: a set, an update, another service and a typed failure inside them do not compile, and reads do", () => {
  expectTypeOf(outputTypes).toBeFunction();
});

it("T5 type: a step and outputs get the args typed by the args schema, the run call takes exactly that type, and a program with no args takes none", () => {
  expectTypeOf(argsTypes).toBeFunction();
});

it("T7 type: a program has one inputs and one outputs, in either order, and a second of either does not compile", () => {
  expectTypeOf(onceTypes).toBeFunction();
});

it("T9 type: a journal's place cannot be made by hand: a literal with no key, with a string key or with a symbol of its own is no place", () => {
  expectTypeOf(openedTypes).toBeFunction();
});

it("T8 type: a generator step and a step that gives an Effect infer the same error and requirements", () => {
  expectTypeOf(formTypes).toBeFunction();
});

it("T11 type: a program's step errors are covariant: a program that fails with no fits where its error may be no or other, and not where its steps may never fail", () => {
  expectTypeOf(errorTypes).toBeFunction();
});

it("T10 type: the stream's error is the input's alone: the hacker's stream has error never, and a program whose step fails with no, run on an input of error in, gives a stream of error exactly in", () => {
  expectTypeOf(streamErrorTypes).toBeFunction();
});
