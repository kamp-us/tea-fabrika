/**
 * A state: one named value a process remembers between steps, declared with its schema and its first value.
 *
 * Yield it to read. `set`, `update`, `modify` and `clear` write, and need `Write`, which only a step has.
 * It is stored under (process id, name). The name is all of its identity.
 */
import { Effect, Effectable, type Schema, type Types } from "effect";

import { inStep } from "./internal/buffer.ts";

declare const TypeId: unique symbol;
declare const WriteTypeId: unique symbol;

/** The right to change states and to say events. A step has it. Read-only code does not. */
export interface Write {
  readonly [WriteTypeId]: typeof WriteTypeId;
}

/** A codec that needs no service, so the kernel can run it anywhere. */
export type Codec<A> = Schema.Codec<A, any, never, never>;

export interface Options<A> {
  readonly schema: Codec<A>;
  /** The value before the first write. It is not stored. */
  readonly defaultValue: () => A;
  /** The version of the saved shape. Raise it when `schema` stops reading what older code saved. Starts at 1. */
  readonly version?: number;
  /** For each older version: a codec from what that version saved to today's value. */
  readonly older?: Readonly<Record<number, Codec<A>>>;
  /** Names this state had before. A value under one of them is read, and moved at the next write. */
  readonly formerly?: ReadonlyArray<string>;
}

export interface State<in out Name extends string, in out A>
  extends Effect.Effect<A, never, State<Name, A>>,
    Required<Options<A>> {
  readonly [TypeId]: { readonly name: Types.Invariant<Name>; readonly value: Types.Invariant<A> };
  readonly name: Name;
  readonly set: (value: A) => Effect.Effect<void, never, State<Name, A> | Write>;
  readonly update: (f: (value: A) => A) => Effect.Effect<void, never, State<Name, A> | Write>;
  readonly modify: <B>(
    f: (value: A) => readonly [B, A],
  ) => Effect.Effect<B, never, State<Name, A> | Write>;
  /** Back to the first value: the stored value goes away. */
  readonly clear: Effect.Effect<void, never, State<Name, A> | Write>;
}

// biome-ignore lint/suspicious/noExplicitAny: the value type is invariant, so only `any` fits every state
export type Any = State<any, any>;

export { Duplicate, Newer, Unreadable } from "./internal/errors.ts";

class Declaration<Name extends string, A> extends Effectable.Class<A, never, State<Name, A>> {
  declare readonly [TypeId]: State<Name, A>[typeof TypeId];
  readonly version: number;
  readonly older: Readonly<Record<number, Codec<A>>>;
  readonly formerly: ReadonlyArray<string>;
  readonly schema: Codec<A>;
  readonly defaultValue: () => A;
  readonly name: Name;
  constructor(name: Name, options: Options<A>) {
    super();
    this.name = name;
    this.schema = options.schema;
    this.defaultValue = options.defaultValue;
    this.version = options.version ?? 1;
    this.older = options.older ?? {};
    this.formerly = options.formerly ?? [];
  }
  asEffect(): Effect.Effect<A, never, State<Name, A>> {
    return inStep((buffer) => buffer.read(this.self));
  }
  readonly set = (value: A): Effect.Effect<void, never, State<Name, A> | Write> =>
    inStep((buffer) => buffer.write(this.self, value));
  readonly modify = <B>(f: (value: A) => readonly [B, A]): Effect.Effect<B, never, State<Name, A> | Write> =>
    inStep((buffer) =>
      Effect.flatMap(buffer.read(this.self), (value) => {
        const [result, next] = f(value);
        return Effect.as(buffer.write(this.self, next), result);
      }),
    );
  readonly update = (f: (value: A) => A) => this.modify((value) => [undefined, f(value)] as const);
  readonly clear: Effect.Effect<void, never, State<Name, A> | Write> = inStep((buffer) =>
    buffer.put(this.name, undefined),
  );
  private get self(): State<Name, A> {
    return this as unknown as State<Name, A>;
  }
}

/** Declares a state. */
export const make = <const Name extends string, S extends Codec<any>>(
  name: Name,
  options: Options<S["Type"]> & { readonly schema: S },
): State<Name, S["Type"]> => new Declaration(name, options) as unknown as State<Name, S["Type"]>;

/**
 * Declares one state per key, such as one per watched path. The same key gives the same declaration, so a state made
 * in a loop or in a branch is the same state every time.
 */
export const family = <const Name extends string, S extends Codec<any>>(
  name: Name,
  options: Options<S["Type"]> & { readonly schema: S },
): ((key: string) => State<`${Name}/${string}`, S["Type"]>) => {
  const made = new Map<string, State<`${Name}/${string}`, S["Type"]>>();
  return (key) => {
    const found = made.get(key);
    if (found !== undefined) return found;
    const formerly = (options.formerly ?? []).map((old) => `${old}/${encodeURIComponent(key)}`);
    const state = make(`${name}/${encodeURIComponent(key)}`, { ...options, formerly });
    made.set(key, state);
    return state;
  };
};
