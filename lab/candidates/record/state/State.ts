/**
 * A state is one named, saved value. Declaring one makes nothing: it is a key, as a `Context.Reference` is, and every
 * journal holds a value of its own under it. It is read and written as a `Ref` is. Its name is its whole identity.
 */
import { Context, Effect, Schema } from "effect";
import { dual } from "effect/Function";
import { Current } from "./internal.ts";

/** The requirement of code that reads the state `Name`. A journal provides it for the states it lists, and no others. */
export interface Read<out Name extends string> {
  readonly "~kalfa/State/Read": Name;
}
/** The requirement of code that writes the state `Name`. Only a step provides it. */
export interface Write<out Name extends string> {
  readonly "~kalfa/State/Write": Name;
}

export interface State<out Name extends string, in out A> extends Declaration {
  readonly name: Name;
  readonly key: Schema.Json | undefined;
  readonly "~value": (_: A) => A;
  /** Says a fact about this state to the libraries that look for it, such as {@link ForwardOnly}. */
  readonly annotate: <I, S>(key: Context.Key<I, S>, value: S) => State<Name, A>;
}

/** One state for each key: `told("src/a.ts")`. The key is kept beside the name, never joined to it. */
export interface Family<out Name extends string, in out K, in out A> extends Declaration {
  (key: K): State<Name, A>;
  readonly name: Name;
  readonly keySchema: Schema.Codec<K, any>;
  readonly annotate: <I, S>(key: Context.Key<I, S>, value: S) => Family<Name, K, A>;
}

/** What a journal needs to know of a state before the first step. */
export interface Declaration {
  readonly name: string;
  readonly schema: Schema.Codec<any, any>;
  readonly defaultValue: () => unknown;
  /** How many times the meaning or the kept data changed on purpose: the number of `migrate` steps. */
  readonly version: number;
  readonly migrate: ReadonlyArray<(saved: any) => unknown>;
  readonly annotations: Context.Context<never>;
  /** The declaration this state came from: itself, or its family. */
  readonly declaration: Declaration;
}

/**
 * This state only ever moves forward: a counter that hands out ids, the time of a next run, a use that was counted.
 * A library that takes steps back leaves such a state alone. The default is `false`.
 */
export const ForwardOnly = Context.Reference<boolean>("@kalfa/state/State/ForwardOnly", { defaultValue: () => false });

export interface Options<S extends Schema.Codec<any, any>> {
  readonly schema: S;
  /** What is read before the first write. It is not saved. Left out, the state is `undefined` until it is written. */
  readonly defaultValue?: () => S["Type"];
  /**
   * What to do with values saved before the data was dropped or changed its meaning, oldest change first. Each takes the
   * saved JSON and gives the next one: `migrate: [(euros) => euros * 100]`. Add one for each such change, and never take
   * one away. Older code stops. A new field with a default, or a schema that reads the old shape, needs none.
   */
  readonly migrate?: ReadonlyArray<(saved: any) => unknown>;
}
/** A misspelled option would be passed over in silence. So it does not compile. */
type Known<O, K extends string = never> = { readonly [Name in Exclude<keyof O, keyof Options<any> | K>]: never };
type ValueOf<O extends Options<any>> = O extends { readonly defaultValue: () => any } ? O["schema"]["Type"] : O["schema"]["Type"] | undefined;

const describe = (name: string, options: Options<any>, annotations: Context.Context<never>) => ({
  schema: options.schema,
  defaultValue: options.defaultValue ?? (() => undefined),
  version: options.migrate?.length ?? 0,
  migrate: options.migrate ?? [],
  annotations,
});

export const make = <const Name extends string, const O extends Options<any>>(name: Name, options: O & Known<O>): State<Name, ValueOf<O>> => {
  const build = (annotations: Context.Context<never>): State<Name, any> => {
    const self: any = {
      name,
      key: undefined,
      ...describe(name, options, annotations),
      annotate: (key: any, value: any) => build(Context.add(annotations, key, value) as never),
    };
    self.declaration = self;
    return self;
  };
  return build(Context.empty());
};

/** Declares one state for each key. Keys are text, unless `key` says otherwise. */
export const family = <const Name extends string, const O extends Options<any>, K = string>(
  name: Name,
  options: O & { readonly key?: Schema.Codec<K, any> } & Known<O, "key">,
): Family<Name, K, ValueOf<O>> => {
  const keySchema: Schema.Codec<any, any> = options.key ?? Schema.String;
  const encodeKey = Schema.encodeUnknownSync(Schema.toCodecJson(keySchema));
  const build = (annotations: Context.Context<never>): any => {
    const facts = describe(name, options, annotations);
    const self: any = (key: unknown) => ({ name, key: encodeKey(key), ...facts, declaration: self });
    Object.defineProperty(self, "name", { value: name });
    return Object.assign(self, facts, {
      keySchema,
      declaration: self,
      annotate: (key: any, value: any) => build(Context.add(annotations, key, value) as never),
    });
  };
  return build(Context.empty());
};

/** Reads a state. Inside a step it sees what the step has written so far. */
export const get = <Name extends string, A>(self: State<Name, A>): Effect.Effect<A, never, Read<Name>> =>
  Effect.map(Current, (step) => step.get(self)) as any;

/** Reads every key of a family that holds a saved value, in the order they were first written. */
export const entries = <Name extends string, K, A>(
  self: Family<Name, K, A>,
): Effect.Effect<ReadonlyArray<readonly [K, Exclude<A, undefined>]>, never, Read<Name>> =>
  Effect.map(Current, (step) => step.entries(self)) as any;

/** Changes a state with a function that also computes a result. */
export const modify: {
  <A, B>(f: (value: A) => readonly [B, A]): <Name extends string>(self: State<Name, A>) => Effect.Effect<B, never, Write<Name>>;
  <Name extends string, A, B>(self: State<Name, A>, f: (value: A) => readonly [B, A]): Effect.Effect<B, never, Write<Name>>;
} = dual(2, (self: State<string, any>, f: (value: any) => readonly [any, any]) =>
  Effect.map(Current, (step) => {
    const [result, next] = f(step.get(self));
    step.set(self, next);
    return result;
  }),
);

export const set: {
  <A>(value: A): <Name extends string>(self: State<Name, A>) => Effect.Effect<void, never, Write<Name>>;
  <Name extends string, A>(self: State<Name, A>, value: NoInfer<A>): Effect.Effect<void, never, Write<Name>>;
} = dual(2, (self: State<string, any>, value: any) => Effect.map(Current, (step) => step.set(self, value)));

export const update: {
  <A>(f: (value: A) => A): <Name extends string>(self: State<Name, A>) => Effect.Effect<void, never, Write<Name>>;
  <Name extends string, A>(self: State<Name, A>, f: (value: A) => A): Effect.Effect<void, never, Write<Name>>;
} = dual(2, (self: State<string, any>, f: (value: any) => any) => modify(self, (value) => [undefined, f(value)] as const));

/** Takes the saved value away, so that the state reads its default again. */
export const remove = <Name extends string, A>(self: State<Name, A>): Effect.Effect<void, never, Write<Name>> =>
  Effect.map(Current, (step) => step.remove(self)) as any;

/** What can be listed where states are listed: a state, a family, or anything that brings its own, as a library does. */
export type Source = Declaration | { readonly states: ReadonlyArray<Declaration> };

/** The names of every state in a list of sources. */
export type NamesOf<S> = S extends { readonly states: ReadonlyArray<infer D> }
  ? D extends { readonly name: infer N extends string } ? N : never
  : S extends { readonly declaration: Declaration; readonly name: infer N extends string } ? N : never;
