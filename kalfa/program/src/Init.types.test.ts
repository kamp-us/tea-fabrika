// IT1 to IT6, the types of `Program.init`: what an init accepts at compile time, what it refuses, and what it adds to the stream's error and
// requirements. They are checked by the compiler (`tsc`, and the root `typecheck`), and the file also runs under vitest by path, in the form of
// `Program.types.test.ts`: the lines that must compile run for real in the helpers, and each line that must not compile sits in a thunk the helper
// never calls, with its `@ts-expect-error` above it, so a refusal that stops being a compile error fails `tsc` as an unused directive. The programs
// are made up.
import { expectTypeOf, it } from "@effect/vitest";
import { Effect, Schema, Stream } from "effect";
import { HttpClient } from "effect/http";

import { type Journal, Program, State } from "./index.ts";

/** The typed error an init fails with. */
class NoToken extends Schema.TaggedError<NoToken, { readonly brand: unique symbol }>()(
  "NoToken",
  {},
) {}

const Args = Schema.Struct({ start: Schema.Finite });

const Seen = State.make("seen", { schema: Schema.Finite, defaultValue: () => 0 });

/** The same name as `Seen`, and another type. */
const SeenText = State.make("seen", { schema: Schema.String, defaultValue: () => "" });

/** The step every program here takes: it adds the message to `Seen`. */
const adding = function* (n: number) {
  yield* Seen.update((value) => value + n);
};

/** The ticket's own program: an init that uses a service, may fail, and sets a state the steps read. */
const counter = Program.make("counter", { args: Args }).pipe(
  Program.init(function* ({ args }) {
    expectTypeOf(args).toEqualTypeOf<{ readonly start: number }>();
    yield* HttpClient.HttpClient;

    if (args.start < 0) {
      return yield* new NoToken();
    }

    yield* Seen.set(args.start);
  }),
  Program.inputs(Schema.Finite, adding),
  Program.outputs(Schema.Finite, function* () {
    return yield* Seen;
  }),
);

/** The same init written as a function that gives an Effect. */
const counterAsEffect = Program.make("counter", { args: Args }).pipe(
  Program.init(({ args }) =>
    Effect.gen(function* () {
      yield* HttpClient.HttpClient;

      if (args.start < 0) {
        return yield* new NoToken();
      }

      yield* Seen.set(args.start);
    }),
  ),
  Program.inputs(Schema.Finite, adding),
  Program.outputs(Schema.Finite, function* () {
    return yield* Seen;
  }),
);

/** A program whose init cannot fail. */
const calm = Program.make("calm").pipe(
  Program.init(function* () {
    yield* Seen.set(1);
  }),
  Program.inputs(Schema.Finite, adding),
);

/** The same program with no init. */
const bare = Program.make("calm").pipe(Program.inputs(Schema.Finite, adding));

/** An input stream that may fail with `"in"`. */
const failingInput = Stream.make(1).pipe(
  Stream.mapEffect((n) => (n > 0 ? Effect.succeed(n) : Effect.fail("in" as const))),
);

/** The error type parameter of a program: what its steps can fail with. */
type StepError<P> =
  P extends Program.Program<
    infer _Name,
    infer _Args,
    infer _In,
    infer _Out,
    infer E,
    infer _R,
    infer _I
  >
    ? E
    : "no program";

// IT1. Plant: type init's given as `{ args: Args }` always, and the no-args destructure line compiles.
const argsTypes = () => {
  expectTypeOf(counter).parameters.toEqualTypeOf<[args: { readonly start: number }]>();

  // @ts-expect-error `args` in the init of a program with no args
  const destructured = () => Program.make("n").pipe(Program.init(({ args: _a }) => Effect.void));

  return [destructured];
};

const initOnce = Program.make("p").pipe(
  Program.init(function* () {
    yield* Seen.set(1);
  }),
);

const initAfterInputs = Program.make("p").pipe(
  Program.inputs(Schema.Finite, adding),
  Program.init(function* () {
    yield* Seen.set(1);
  }),
);

const again = function* () {
  yield* Seen.set(2);
};

// IT2. Plant: take any init slot on `self` in place of `NoInit`, and both second-init lines compile.
const onceTypes = () => {
  expectTypeOf(initAfterInputs).not.toBeNever();
  expectTypeOf(Stream.make(1).pipe(initAfterInputs())).toEqualTypeOf<
    Stream.Stream<never, never, Journal>
  >();

  // @ts-expect-error a second init
  const second = () => initOnce.pipe(Program.init(again));
  // @ts-expect-error a second init, the first one after inputs
  const secondAfterInputs = () => initAfterInputs.pipe(Program.init(again));

  return [second, secondAfterInputs];
};

// IT3. Plant: drop `InitError<I>` from the run call, and the `NoToken` lines are red; add init's error to the program's step errors, and the
// step-error line is red.
const errorTypes = () => {
  const started = Stream.make(1).pipe(counter({ start: 1 }));
  const onFailingInput = failingInput.pipe(counter({ start: 1 }));
  const quiet = failingInput.pipe(calm());
  const none = failingInput.pipe(bare());

  expectTypeOf<Stream.Error<typeof started>>().toEqualTypeOf<NoToken>();
  expectTypeOf<Stream.Error<typeof onFailingInput>>().toEqualTypeOf<"in" | NoToken>();
  expectTypeOf<Stream.Error<typeof quiet>>().toEqualTypeOf<"in">();
  expectTypeOf<Stream.Error<typeof none>>().toEqualTypeOf<"in">();
  expectTypeOf<StepError<typeof counter>>().toEqualTypeOf<never>();
};

// IT4. Plant: leave init's requirements out of the program's, and the `HttpClient` line is red.
const needTypes = () => {
  const started = Stream.make(1).pipe(counter({ start: 1 }));
  const quiet = Stream.make(1).pipe(calm());

  expectTypeOf<Stream.Services<typeof started>>().toEqualTypeOf<HttpClient.HttpClient | Journal>();
  expectTypeOf<Stream.Services<typeof quiet>>().toEqualTypeOf<Journal>();
};

const textInInit = Program.make("p").pipe(
  Program.init(function* () {
    yield* SeenText.set("a");
  }),
  Program.inputs(Schema.Finite, adding),
);

const textInLateInit = Program.make("p").pipe(
  Program.inputs(Schema.Finite, adding),
  Program.init(function* () {
    yield* SeenText.set("a");
  }),
);

// IT5. Plant: leave init's requirements out of the clash check, and the refusal with init after inputs compiles (with init first, the inputs' own
// check still sees init's state).
const clashTypes = () => {
  // @ts-expect-error a state named `seen`, text in init and a number in a step
  const across = () => textInInit();
  // @ts-expect-error the same, with init after inputs
  const late = () => textInLateInit();

  return [across, late];
};

// IT6. Plant: keep only the generator overload, and the Effect lines fail.
const formTypes = () => {
  const fromGenerator = Stream.make(1).pipe(counter({ start: 1 }));
  const fromEffect = Stream.make(1).pipe(counterAsEffect({ start: 1 }));

  expectTypeOf<Stream.Error<typeof fromEffect>>().toEqualTypeOf<
    Stream.Error<typeof fromGenerator>
  >();
  expectTypeOf<Stream.Services<typeof fromEffect>>().toEqualTypeOf<
    Stream.Services<typeof fromGenerator>
  >();
  expectTypeOf<Stream.Error<typeof fromEffect>>().toEqualTypeOf<NoToken>();
};

// The positive lines run once when the file loads, so vitest by path runs them for real; each refusal is a thunk, kept and never called, since its line
// is the compile error.
const refusals = [argsTypes(), onceTypes(), clashTypes()];

errorTypes();

needTypes();

formTypes();

it("IT1 type: init gets `{ args }` typed by the args schema through `.pipe`, with no annotation, and a no-args program's init has no `args` to destructure", () => {
  expectTypeOf(refusals).toBeArray();
});

it("IT2 type: a program has one init: a second one does not compile, before or after inputs, and one init after inputs does", () => {
  expectTypeOf(onceTypes).toBeFunction();
});

it("IT3 type: init's typed error is the stream's: an init that fails with NoToken gives a stream of error `E2 | NoToken`, an init with no error and a program with no init give `E2` alone, and the program's step errors do not hold NoToken", () => {
  expectTypeOf(errorTypes).toBeFunction();
});

it("IT4 type: init's services are in the stream's requirements, and its states and the right to write are not", () => {
  expectTypeOf(needTypes).toBeFunction();
});

it("IT5 type: a state named `seen`, text in init and a number in a step, makes the run call not compile, with init before inputs or after", () => {
  expectTypeOf(clashTypes).toBeFunction();
});

it("IT6 type: a generator init and an init that gives an Effect, doing the same work, give the same stream error and requirements", () => {
  expectTypeOf(formTypes).toBeFunction();
});
