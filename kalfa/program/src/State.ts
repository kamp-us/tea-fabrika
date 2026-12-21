/**
 * A state: one named thing a process remembers between messages, declared once with its schema and its first value.
 *
 * **Details**
 *
 * A declaration is its own requirement, as a `Context.Service` key is. Reading it (`yield* Seen`) adds the declaration to the step's
 * requirements, and `set` and `update` add `Write` as well, which only a step provides, so a program's outputs cannot write. The run takes
 * them all out of the program's requirements, so the app provides nothing per state. Each process has its own value.
 */
import type { Context } from "effect";
import { Effect, Effectable, type Schema, type Types } from "effect";

import { readState, updateState, writeState } from "./internal/step.ts";

/** Marks a declaration, with its name and value type as invariants, so two declarations of one name and different types stay two. */
declare const StateTypeId: unique symbol;

/** Marks `Write`. */
declare const WriteTypeId: unique symbol;

/**
 * What a step provides and an output does not: the right to change states. It sits in the requirements of `set` and `update`, and in no
 * read's.
 *
 * @category models
 */
export interface Write {
  readonly [WriteTypeId]: typeof WriteTypeId;
}

/**
 * One named state. Yielding it reads its value.
 *
 * @category models
 */
export interface State<Name extends string, A> extends Effect.Effect<A, never, State<Name, A>> {
  readonly [StateTypeId]: {
    readonly name: Types.Invariant<Name>;
    readonly value: Types.Invariant<A>;
  };
  readonly name: Name;
  /** How the value is saved. It needs no service, so any journal can encode it. */
  readonly schema: Schema.Codec<A, unknown, never, never>;
  /** The value before the first write, which is not saved until a step writes it. */
  readonly defaultValue: () => A;
  /** Writes a value. It is kept when the step ends well. */
  set(value: A): Effect.Effect<void, never, State<Name, A> | Write>;
  /** Writes a function of the value the step sees now, a write made earlier in the same step included. */
  update(f: (value: A) => A): Effect.Effect<void, never, State<Name, A> | Write>;
}

/**
 * Any state, whatever its name and value.
 *
 * @category models
 */
// biome-ignore lint: the loosest state is the only one every declaration fits, since its value type is invariant.
export type Any = State<any, any>;

/** A name written in code: one literal word, not a plain text, not a text pattern such as `x${string}` and not a union of words. */
type Literal<N extends string> =
  Record<never, never> extends Record<N, 1> ? never : Types.IsUnion<N> extends true ? never : N;

const declarations = new WeakSet<object>();
/** Whether this value is an actual declaration made by this package. */
export const isState = (value: unknown): value is Any =>
  typeof value === "object" && value !== null && declarations.has(value);

class Declaration<Name extends string, A>
  extends Effectable.Class<A, never, State<Name, A>>
  implements State<Name, A>
{
  declare readonly [StateTypeId]: {
    readonly name: Types.Invariant<Name>;
    readonly value: Types.Invariant<A>;
  };
  readonly name: Name;
  readonly schema: Schema.Codec<A, unknown, never, never>;
  readonly defaultValue: () => A;

  constructor(name: Name, schema: Schema.Codec<A, unknown, never, never>, defaultValue: () => A) {
    super();
    declarations.add(this);
    this.name = name;
    this.schema = schema;
    this.defaultValue = defaultValue;
  }

  asEffect(): Effect.Effect<A, never, State<Name, A>> {
    return Effect.contextWith((context: Context.Context<State<Name, A>>) =>
      readState(this, context),
    );
  }

  readonly set = (value: A): Effect.Effect<void, never, State<Name, A> | Write> =>
    Effect.contextWith((context: Context.Context<State<Name, A> | Write>) =>
      writeState(this, value, context),
    );

  readonly update = (f: (value: A) => A): Effect.Effect<void, never, State<Name, A> | Write> =>
    Effect.contextWith((context: Context.Context<State<Name, A> | Write>) =>
      updateState(this, f, context),
    );
}

/**
 * Declares a state, once, as a library would. Its type is its own requirement.
 *
 * @category constructors
 */
export const make = <const Name extends string, S extends Schema.Codec<any, any, never, never>>(
  name: Name & Literal<Name>,
  options: { readonly schema: S; readonly defaultValue: () => S["Type"] },
): State<Name, S["Type"]> =>
  new Declaration<Name, S["Type"]>(name, options.schema, options.defaultValue);
