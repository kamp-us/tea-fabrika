/**
 * Declares one setting with a pipe: its name, its schema and, beside them, a default, a description, the files that may set it, whether a running process sees a change, whether a list is joined across the repo's nested files, and how a value written in a nested repo file is counted from the repo's root.
 *
 * **Details**
 *
 * `make` starts a setting and each combinator hands back the same type it was given, so the order in a pipe never matters. Only `live` and `fileOnly` change the type, each by turning its own mark on. A live setting is read by the group as a `Live` to yield, where a restart setting reads as its plain value, and a file-only setting has no flag. A `Setting` is not an Effect. It is read only through its group, so nothing reads it from the environment alone and skips the files.
 */
import type * as Brand from "effect/Brand";
import * as Option from "effect/Option";
import type { Pipeable } from "effect/Pipeable";
import * as PipeableModule from "effect/Pipeable";
import type * as Schema from "effect/Schema";

/**
 * Schema for a length of time a setting holds as text, finite and above zero, such as `"10 seconds"` or `"1.5 hours"`.
 *
 * **Details**
 *
 * A number above zero, white space and a unit from nanos to weeks, singular or plural. Nanos take a whole number, a fraction has at most three places, and a number has a whole part of at most 15 digits. Every text it takes, `Schema.DurationFromString` reads as finite and above zero: decode it with that where it is read. It is one pattern, so `SettingGroup.jsonSchema` writes it exactly.
 *
 * @category schemas
 */
export { DurationText } from "./internal/duration.ts";

/**
 * One of the two settings files: the repo configuration or the user configuration.
 *
 * @category models
 */
export type File = "repo" | "user";

/**
 * The files a setting may be set in, at least one.
 *
 * @category models
 */
export type Files = readonly [File, ...Array<File>];

/**
 * One declared setting of type `A`, named `N`, live when `L` is true and file-only when `F` is true.
 *
 * **Details**
 *
 * `name` is the dotted name a person writes, as `instance.port`. `default` is none for a required setting. `description` is the sentence a person reads, empty until `withDescription` gives one, and a group refuses a setting with an empty one. `files` is the file scope, both files unless `files` says less. `fileOnly` marks a setting that only a file may set. `joined` marks a list that is every file's list put together, not the nearest file's alone. `relative` is how a value written in a repo file is counted from the repo's root, or none.
 *
 * @category models
 */
export interface Setting<
  N extends string,
  A,
  L extends boolean = false,
  F extends boolean = false,
> extends Pipeable {
  readonly name: N;
  readonly schema: Schema.Codec<A, unknown>;
  readonly default: Option.Option<A>;
  readonly description: string;
  readonly files: Files;
  readonly live: L;
  readonly fileOnly: F;
  readonly joined: boolean;
  readonly relative: Option.Option<(value: A, folder: string) => A>;
}

/**
 * Any setting, whatever its name, type or mark.
 *
 * @category models
 */
export type Any = Setting<string, any, boolean, boolean>;

/**
 * The type of a setting's value.
 *
 * @category models
 */
export type Type<S extends Any> = S extends Setting<string, infer A, boolean, boolean> ? A : never;

type Fields = Omit<Any, keyof Pipeable>;

// A setting is its fields on the one prototype that gives `.pipe`. A combinator builds a new one from the old fields
// with its change on top, so the setting it was given never changes.
const build = <T extends Any>(...fields: ReadonlyArray<Partial<Fields>>): T =>
  Object.assign(Object.create(PipeableModule.Prototype), ...fields);

// Whether two types are the same type, not only assignable one way.
type Same<A, B> =
  (<X>() => X extends A ? 1 : 2) extends <X>() => X extends B ? 1 : 2 ? true : false;

// Whether `T` was met before on this path, so a recursive type is checked once and not forever.
type Met<Seen, T> = true extends (Seen extends unknown ? Same<Seen, T> : never) ? true : false;

/**
 * The parts of a value's type that are not plain data, or `never` when all of it is.
 *
 * **Details**
 *
 * Plain data is text, numbers, booleans, and arrays and records of those, branded or not. A `Date`, a `Duration`, a `Map`, a class instance, `null` and `undefined` are named whole, wherever they sit. A type written as an `interface` is refused too, since the type cannot tell it from a class: write it as a `type`.
 *
 * @category models
 */
export type NotPlain<T, Seen = never> = 0 extends 1 & T
  ? T
  : Met<Seen, T> extends true
    ? never
    : T extends string | number | boolean
      ? never
      : T extends Brand.Brand<any>
        ? NotPlain<Brand.Brand.Unbranded<T>, Seen>
        : T extends ReadonlyArray<infer E>
          ? NotPlain<E, Seen | T>
          : T extends { readonly [key: string]: unknown }
            ? { [K in keyof T]-?: NotPlain<T[K], Seen | T> }[keyof T]
            : T;

/**
 * What a caller reads in the compiler's message: the part that is not plain data.
 *
 * @category models
 */
export interface NotPlainData<A> {
  readonly "a setting's value must be plain data: text, numbers, booleans, and arrays and records of those": A;
}

/**
 * The schema as given when its value is plain data, else a type no schema meets that names the part.
 *
 * @category models
 */
export type PlainSchema<C extends Schema.Codec<any, unknown>> = [NotPlain<C["Type"]>] extends [
  never,
]
  ? C
  : C & NotPlainData<NotPlain<C["Type"]>>;

/**
 * Starts a setting from its dotted name and the schema of its value.
 *
 * **Details**
 *
 * The setting has no default, no description, both files for its scope and no marks yet, so it is a required restart setting until a combinator says otherwise. Its value is plain data only: a schema that decodes a `Date`, a `Duration`, a `Map` or a class does not compile. Declare a length of time or an address as text, and decode it where it is read.
 *
 * @category constructors
 */
export function make<const N extends string, C extends Schema.Codec<any, unknown>>(
  name: N,
  schema: PlainSchema<C>,
): Setting<N, C["Type"]>;
export function make(name: string, schema: Schema.Codec<any, unknown>): Setting<string, any> {
  return build({
    name,
    schema,
    default: Option.none(),
    description: "",
    files: ["repo", "user"],
    live: false,
    fileOnly: false,
    joined: false,
    relative: Option.none(),
  });
}

/**
 * Gives a setting the value it has when no source gives one.
 *
 * **Details**
 *
 * The value's type comes from the setting in the pipe, so a default of the wrong type does not compile.
 *
 * @category combinators
 */
export const withDefault =
  <S extends Any>(value: Type<S>) =>
  (self: S): S =>
    build(self, { default: Option.some(value) });

/**
 * Gives a setting the sentence a person reads.
 *
 * @category combinators
 */
export const withDescription =
  (text: string) =>
  <S extends Any>(self: S): S =>
    build(self, { description: text });

/**
 * Names the files that may set a setting. Both files may, unless this says less.
 *
 * @category combinators
 */
export const files =
  (files: Files) =>
  <S extends Any>(self: S): S =>
    build(self, { files });

/**
 * Marks a setting that only a file may set: no flag is made for it, and a flag or an environment variable that names it stops the start.
 *
 * **Details**
 *
 * It turns the file-only mark on and keeps the live mark as it was. A setting cannot be made file-only twice.
 *
 * @category combinators
 */
export const fileOnly = <N extends string, A, L extends boolean>(
  self: Setting<N, A, L, false>,
): Setting<N, A, L, true> => build(self, { fileOnly: true });

/**
 * Turns the live mark on: a running process sees a new value of the setting without a restart.
 *
 * **Details**
 *
 * It keeps the file-only mark as it was, and a setting cannot be made live twice.
 *
 * @category combinators
 */
export const live = <N extends string, A, F extends boolean>(
  self: Setting<N, A, false, F>,
): Setting<N, A, true, F> => build(self, { live: true });

/**
 * Marks a list setting as joined: where the repo has a configuration file in more than one folder, its value is every file's list put together, the user file's first, then the root's, then each nearer file's.
 *
 * **Details**
 *
 * A setting that is not joined takes the nearest file's value alone. A flag or a variable still sets a joined list whole. Only a setting whose value is a list can be joined, so a joined number does not compile. It keeps the setting's type and marks.
 *
 * @category combinators
 */
export const joined = <
  N extends string,
  A extends ReadonlyArray<unknown>,
  L extends boolean,
  F extends boolean,
>(
  self: Setting<N, A, L, F>,
): Setting<N, A, L, F> => build(self, { joined: true });

/**
 * Marks a setting whose value, in a repo file, is written from that file's folder: the folder that holds its `.<app>/`, as `fabrikalfa/app/`, or an empty text at the root. The group counts it from the repo's root with `rebase` before the value is used or joined.
 *
 * **Details**
 *
 * `rebase` gets the value as the file wrote it and that folder, which ends in `/` and is never an absolute path, and gives the value counted from the root. What it gives is checked again against the setting's type, so a faulty result stops the start at the file that held the value. A joined list is rebased file by file, then put together and checked whole. A flag, a variable and the user file set the value as written, with no rebase. It keeps the setting's type and marks.
 *
 * @category combinators
 */
export const relative =
  <A>(rebase: (value: A, folder: string) => A) =>
  <N extends string, L extends boolean, F extends boolean>(
    self: Setting<N, A, L, F>,
  ): Setting<N, A, L, F> =>
    build(self, { relative: Option.some(rebase) });
