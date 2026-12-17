// T6, a declaration's types: what `State.make` accepts at compile time and what it refuses. They are checked by the compiler (`tsc`, and the root
// `typecheck`), and the file also runs under vitest by path: the lines that must compile run for real in the helper, and each line that must not
// compile sits in a thunk the helper never calls, with its `@ts-expect-error` above it, so a refusal that stops being a compile error fails `tsc` as an
// unused directive. Every refusal is one line, so the directive sits on the line the compiler blames. The states are made up.
import { expectTypeOf, it } from "@effect/vitest";
import type { Effect } from "effect";
import { Schema } from "effect";

import { State } from "./index.ts";

/** A service a schema may need. */
interface Needs {
  readonly needs: true;
}

/** A schema that needs a service to decode, and one that needs it to encode: a journal that encodes anywhere cannot take either. */
type Decodes = Schema.Codec<number, number, Needs, never>;

type Encodes = Schema.Codec<number, number, never, Needs>;

// T6. Plant: accept a plain `string` name, and the string line compiles; drop `never` from the schema's decoding services, and the service line compiles.
const stateTypes = () => {
  const Seen = State.make("seen", { schema: Schema.Finite, defaultValue: () => 0 });
  const Mode = State.make("mode", {
    schema: Schema.Literals(["idle", "busy"]),
    defaultValue: () => "idle" as const,
  });

  // A declaration is its own requirement: a read is an Effect with no error that needs it, and a write needs it and `Write`.
  expectTypeOf(Seen).toEqualTypeOf<State.State<"seen", number>>();
  expectTypeOf<Effect.Success<typeof Seen>>().toEqualTypeOf<number>();
  expectTypeOf<Effect.Error<typeof Seen>>().toEqualTypeOf<never>();
  expectTypeOf<Effect.Services<typeof Seen>>().toEqualTypeOf<State.State<"seen", number>>();
  expectTypeOf<Effect.Services<ReturnType<typeof Seen.set>>>().toEqualTypeOf<
    State.State<"seen", number> | State.Write
  >();
  expectTypeOf<Effect.Services<ReturnType<typeof Seen.update>>>().toEqualTypeOf<
    State.State<"seen", number> | State.Write
  >();
  expectTypeOf<Effect.Success<ReturnType<typeof Seen.set>>>().toEqualTypeOf<void>();
  expectTypeOf<Effect.Error<ReturnType<typeof Seen.update>>>().toEqualTypeOf<never>();

  // The value type is the schema's own, a union of literals included, and the name is the literal.
  expectTypeOf(Mode).toEqualTypeOf<State.State<"mode", "idle" | "busy">>();
  expectTypeOf(Seen.name).toEqualTypeOf<"seen">();

  // A declaration's value type is invariant: a state of a literal is no state of its number.
  expectTypeOf<State.State<"seen", 1>>().not.toExtend<State.State<"seen", number>>();
  expectTypeOf<State.State<"seen", number>>().not.toExtend<State.State<"seen", 1>>();
  expectTypeOf<State.State<"seen", number>>().toExtend<State.Any>();

  // A name is one literal word: not a plain text, not a text pattern and not a union.
  const plain = (name: string) =>
    // @ts-expect-error a name typed as a plain text
    State.make(name, { schema: Schema.Finite, defaultValue: () => 0 });
  const startsWith = (name: `x${string}`) =>
    // @ts-expect-error a name typed as a text pattern with a literal start
    State.make(name, { schema: Schema.Finite, defaultValue: () => 0 });
  const uppercase = (name: Uppercase<string>) =>
    // @ts-expect-error a name typed as every uppercase text
    State.make(name, { schema: Schema.Finite, defaultValue: () => 0 });
  const union = (name: "left" | "right") =>
    // @ts-expect-error a name typed as a union of two words
    State.make(name, { schema: Schema.Finite, defaultValue: () => 0 });

  const options = { schema: Schema.Finite, defaultValue: () => 0 };
  // @ts-expect-error a plain text as an explicit type argument
  const explicit = () => State.make<string, typeof Schema.Finite>("seen", options);

  // The first value is the schema's type.
  // @ts-expect-error a first value of another type than the schema's
  const wrongDefault = () => State.make("n", { schema: Schema.Finite, defaultValue: () => "zero" });
  // @ts-expect-error a first value that is not a function
  const notAFunction = () => State.make("n", { schema: Schema.Finite, defaultValue: 0 });

  // A schema that needs a service to decode or to encode is no schema a journal can use anywhere.
  // @ts-expect-error a schema that needs a service to decode
  const decodeNeeds = (n: Decodes) => State.make("n", { schema: n, defaultValue: () => 0 });
  // @ts-expect-error a schema that needs a service to encode
  const encodeNeeds = (n: Encodes) => State.make("n", { schema: n, defaultValue: () => 0 });

  // A write takes the state's own value type.
  // @ts-expect-error a write of another type than the state's
  const wrongWrite = () => Seen.set("one");
  // @ts-expect-error an update whose function gives another type than the state's
  const wrongUpdate = () => Seen.update((value) => `${value}`);

  // A state has no reset and no delete.
  // @ts-expect-error a reset
  const reset = () => Seen.reset;
  // @ts-expect-error a delete
  const remove = () => Seen.delete;

  return [
    plain,
    startsWith,
    uppercase,
    union,
    explicit,
    wrongDefault,
    notAFunction,
    decodeNeeds,
    encodeNeeds,
    wrongWrite,
    wrongUpdate,
    reset,
    remove,
  ];
};

// The positive lines run once when the file loads, so vitest by path runs them for real; each refusal is a thunk, kept and never called, since its line
// is the compile error.
const refusals = stateTypes();

it("T6 type: a declaration's types: a read is an Effect of the value with the declaration as its requirement, a write adds Write, the value type is invariant, and a name that is no literal word, a first value of another type, a schema that needs a service, a reset and a delete are refused", () => {
  expectTypeOf(refusals).toBeArray();
});
