// LB1, the type of the package's own run call `labelled` (ticket 2146): it takes every program, with its args only and exactly when the program
// declares them, as the public run call does. It is checked by the compiler (`tsc`, and the root `typecheck`), and the file also runs under vitest
// by path: each line that must not compile sits in a thunk no one calls, with its `@ts-expect-error` above it, so a refusal that stops being a
// compile error fails `tsc` as an unused directive. The programs are made up.
import { expectTypeOf, it } from "@effect/vitest";
import { Effect, Schema, Stream } from "effect";

import type { Journal } from "./index.ts";
import { Program, State } from "./index.ts";
import { labelled } from "./internal/Labelled.test-support.ts";
import type { Labelled } from "./internal/process.ts";

const Args = Schema.Struct({ label: Schema.String });

/** What the program with args shows. */
const Shown = State.make("shown", { schema: Schema.String, defaultValue: () => "" });

/** A program with args. */
const withArgs = Program.make("with-args", { args: Args }).pipe(
  Program.inputs(Schema.Finite, () => Effect.void),
  Program.outputs(Schema.String, function* () {
    return yield* Shown;
  }),
);

/** A program with none. */
const without = Program.make("without").pipe(Program.inputs(Schema.Finite, () => Effect.void));

/** A program with args and an init that fails typed. */
class NoLabel extends Schema.TaggedError<NoLabel, { readonly brand: unique symbol }>()(
  "NoLabel",
  {},
) {}

const withInit = Program.make("with-init", { args: Args }).pipe(
  Program.inputs(Schema.Finite, () => Effect.void),
  Program.init(({ args }) => (args.label === "" ? Effect.fail(new NoLabel()) : Effect.void)),
);

// LB1. Plant: revert `labelled` to take `Program<Name, never, ...>` only (the args line stops compiling).
it("LB1 type: labelled takes a program with its args, a program with none without, and refuses args for a program with none or none for a program with args", () => {
  // type: three fixed programs cover the three arms.
  const input = Stream.make(1, 2);

  expectTypeOf(labelled(withArgs, { label: "a" })(input)).toEqualTypeOf<
    Stream.Stream<Labelled<string>, never, Journal>
  >();
  expectTypeOf(labelled(without)(input)).toEqualTypeOf<
    Stream.Stream<Labelled<never>, never, Journal>
  >();
  expectTypeOf(labelled(withInit, { label: "a" })(input)).toEqualTypeOf<
    Stream.Stream<Labelled<never>, NoLabel, Journal>
  >();

  const refused = [
    // @ts-expect-error: a program with args needs them
    () => labelled(withArgs)(input),
    // @ts-expect-error: a program with none takes none
    () => labelled(without, { label: "a" })(input),
    // @ts-expect-error: args of the wrong shape
    () => labelled(withArgs, { label: 1 })(input),
  ];

  expectTypeOf(refused).toBeArray();
});
