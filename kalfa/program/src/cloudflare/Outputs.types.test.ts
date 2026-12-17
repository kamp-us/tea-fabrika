// O9, the types of the output writer (ticket 3226): a booted life's `present` is the program's erased output, read as an Option, and the writer
// takes the package's `Labelled` ends only, so a raw output value does not compile in their place. It is checked by the compiler (`tsc`, and the
// root `typecheck`), and runs under vitest by path: each line that must not compile sits in a thunk no one calls, with its `@ts-expect-error`
// above it, so a refusal that stops being a compile error fails `tsc` as an unused directive.
import { expectTypeOf, it } from "@effect/vitest";
import type { Effect, Option } from "effect";

import type { bootLife, Labelled } from "../internal/process.ts";
import type { Outputs } from "./internal/outputs.ts";

type Life = Effect.Success<ReturnType<typeof bootLife>>;

// O9. Plant: type `write`'s input as `unknown` (the raw value line compiles, and its directive is unused).
it("O9 type: Life.present is an Option of the erased output; Outputs.write takes Labelled ends only", () => {
  // type: the shapes are fixed; no generated input says what compiles.
  expectTypeOf<Life["present"]>().toEqualTypeOf<
    Effect.Effect<Option.Option<unknown>, unknown, unknown>
  >();
  expectTypeOf<Parameters<Outputs["write"]>[0]>().toEqualTypeOf<ReadonlyArray<Labelled>>();

  const refused = (outputs: Outputs) => [
    // @ts-expect-error: a raw output value is no Labelled end
    () => outputs.write([{ total: 1 }]),
    // @ts-expect-error: one end alone is no list of them
    () => outputs.write({ _tag: "shown", answers: "a", value: 1 }),
  ];

  expectTypeOf(refused).toBeFunction();
});
