// T14 and T13, the types of an access grant: what a grant gives and needs, that a program with no guard does not run, what an answer must carry, and the
// mistakes the plan names. They are
// checked by the compiler (`tsc`, and the root `typecheck`), not by a test run: each `@ts-expect-error` below is a mistake, and it must stay a compile
// error. The helper holds the law's lines and its `it` only names it, so the file also runs under vitest by path.
import { expectTypeOf, it } from "@effect/vitest";
import {
  Context,
  Effect,
  type Exit,
  type Fiber,
  Layer,
  type ManagedRuntime,
  Redacted,
  Schema,
  Stream,
} from "effect";

import { proven, StandInProof } from "./AccessGrant.test-support.ts";
import * as AccessGrant from "./AccessGrant.ts";
import type * as CodeHost from "./CodeHost.ts";
import type * as Errors from "./Errors.ts";
import type { RepositoryPath } from "./RepositoryPath.ts";
import type * as Settings from "./Settings.ts";

/** A key whose proof has no `object`: not a proof a grant can read. */
class NoObject extends Context.Service<NoObject, { readonly subject: string }>()(
  "@kalfa/codehost/test/NoObject",
) {}

/** A key whose proof names its object and no actions: not a proof a grant can read either. */
class NoActions extends Context.Service<NoActions, { readonly object: string }>()(
  "@kalfa/codehost/test/NoActions",
) {}

/**
 * The module's exports that are a function from an ask to its proof key: there must be none. The name list in T14 catches a new export of any shape;
 * this catches an existing name retyped into a reader, such as `exactly` made `<I>(ask: Ask<I>) => readProof(ask)`.
 */
type ProofReaders = {
  [K in keyof typeof AccessGrant]: (typeof AccessGrant)[K] extends (
    ask: AccessGrant.Ask<StandInProof>,
  ) => Context.Key<StandInProof, AccessGrant.Proof>
    ? K
    : never;
}[keyof typeof AccessGrant];

/** True for `any`, which could hold anything: the walk skips it, since Effect's own types hold some. */
type IsAny<T> = 0 extends 1 & T ? true : false;

/** One step less: `Less[4]` is 3. The walk stops when no step is left, at 0. */
type Less = [never, 0, 1, 2, 3];

/** `Path` when `V` is a key whose service a grant reads as a proof: a `Context.Key` whose service fits `Proof` and is not `never` or `any`. */
type KeyHere<V, Path extends string> =
  V extends Context.Key<unknown, infer S>
    ? [S] extends [never]
      ? never
      : IsAny<S> extends true
        ? never
        : [S] extends [AccessGrant.Proof]
          ? Path
          : never
    : never;

/**
 * The returns of `V`'s last four call signatures, each apart. `infer` pairs signatures from the end, so fewer than four repeat the first. A union
 * would fold a reader's key into a sibling's `any`, so they stay a tuple.
 */
type Returns<V> = V extends {
  (...args: infer _A1): infer R1;
  (...args: infer _A2): infer R2;
  (...args: infer _A3): infer R3;
  (...args: infer _A4): infer R4;
}
  ? [R1, R2, R3, R4]
  : [];

/**
 * `Path()` when some call signature of `V` returns a key whose service is a proof. Each signature is read on its own, so a sibling that returns
 * `any`, `never` or a `never`-service key hides nothing. Slot 4, the last signature, is also read by the walk's own function branch in `PathsBelow`.
 * Known gap: only the last four signatures, and only their direct return.
 */
type ReaderHere<V, Path extends string> = V extends (...args: never) => unknown
  ? Returns<V> extends [infer R1, infer R2, infer R3, infer R4]
    ? | KeyHere<R1, `${Path}()`>
      | KeyHere<R2, `${Path}()`>
      | KeyHere<R3, `${Path}()`>
      | KeyHere<R4, `${Path}()`>
    : never
  : never;

/**
 * `V`'s last four call signatures, each apart, as plain functions. A generic signature's type parameters read as `unknown`, so this loses what
 * the whole-value check sees through a generic return, such as a run's bare value.
 */
type Signatures<V> = V extends {
  (...args: infer A1): infer R1;
  (...args: infer A2): infer R2;
  (...args: infer A3): infer R3;
  (...args: infer A4): infer R4;
}
  ? [(...args: A1) => R1, (...args: A2) => R2, (...args: A3) => R3, (...args: A4) => R4]
  : [];

/** The probe's own need: a type no real key has, so whatever drops it from a program's needs would drop any key's. */
declare const filled: unique symbol;
type Filled = typeof filled;

/** What the probe program gives: a fill must keep it. */
interface Probe {
  readonly probe: true;
}

/** A program that needs the probe's key, as an Effect and a Stream at once, so a function of either takes it. */
type Needs = Effect.Effect<Probe, never, Filled> & Stream.Stream<Probe, never, Filled>;

/**
 * Any need but the probe's. A real need is a service's type, an object, or at worst a primitive; the probe's is a `unique symbol`, so a program
 * whose needs fit this one has dropped it, whatever else it needs. Known gap: a filler whose own added need is a symbol type is not seen.
 */
type NotFilled = object | string | number | bigint | boolean | null | undefined;

/**
 * A program with the probe's need gone, or the run of one, its value `A`: as a program (an `Exit` is one), a Stream, a `Fiber`, a `Promise`, or a
 * `Promise` of an `Exit`. The bare value is in `Gives`, since it cannot be read as "any value".
 */
type Ran<A> =
  | Effect.Effect<A, unknown, NotFilled>
  | Stream.Stream<A, unknown, NotFilled>
  | Fiber.Fiber<A, unknown>
  | Promise<A>
  | Promise<Exit.Exit<A, unknown>>;

/** What holds the probe's key: a layer or a context that provides it. A `Layer<never>` or `Context<never>` does not fit, since both are contravariant in what they provide. */
type Holds = Layer.Layer<Filled, unknown, unknown> | Context.Context<Filled>;

/** A function of the program that drops its need, whatever it gives back: what it does with the program is its own business. */
type Drops = (self: Needs) => Ran<unknown>;

/**
 * A function that can be called with no program, so it never ran one, such as a runtime's `dispose`. A return of `any` or `never` fits it too, and so
 * does a program's own `pipe`, so this also keeps those out.
 */
type Ignores = () => Ran<unknown>;
type IgnoresWithin = Ignores | ((...args: ReadonlyArray<Handed>) => Ignores);

/**
 * All a call is handed, in every place at once: an ask for the probe's key and a program that needs it. So parameter order does not matter. An ask
 * also fits `Proof` (it has `object` and `actions`), so a parameter typed `Proof` takes it too; if `Ask` lost those keys, the fixtures that take a
 * proof would go red.
 */
type Handed = AccessGrant.Ask<Filled> & Needs;

/** The same, with no ask, and a proof in its place. */
type HandedNoAsk = Needs & AccessGrant.Proof;

/**
 * What one call may give back to count, `A` being the run's value: what holds the key, a program that yields it, a function of the program that drops
 * its need, the program run, or the run's bare value, which must be the probe's. Or one more call to any of them.
 */
type Gives<A> = Holds | Effect.Effect<Holds, unknown, unknown> | Drops | Ran<A> | Probe;
type GivesWithin<A> = Gives<A> | ((...args: ReadonlyArray<Handed>) => Gives<A>);

/** True when `V`, handed `H` in every place, gives back a `T`. By assignability, so a generic `I` is set from the ask, not read as `unknown`. */
type Calls<V, H, T> = V extends (...args: ReadonlyArray<H>) => T ? true : false;

/**
 * The run value a call of `V` must give back to count. Any, when it takes the program (it cannot be called with an ask alone): whatever it gives,
 * it ran that program. Else the probe's own, so a call that makes up a program of its own (`Effect.succeed(1)`, the proof it was handed) is no fill.
 */
type Value<V> = Calls<V, AccessGrant.Ask<Filled>, unknown> extends true ? Probe : unknown;

/**
 * `Path(ask) fills` when `V`, called with an ask, fills its key within two calls. Not when what it gives back fits `Ignores` (a function that takes
 * no program, `any` or `never`), and not when it does as much with no ask: then the ask is not what it fills, as with Effect's own `provideService`.
 */
type FillHere<V, Path extends string> =
  Calls<V, Handed, GivesWithin<Value<V>>> extends true
    ? Calls<V, Handed, IgnoresWithin> extends true
      ? never
      : Calls<V, HandedNoAsk, GivesWithin<Value<V>>> extends true
        ? never
        : `${Path}(ask) fills`
    : never;

/**
 * `FillHere` on each signature apart, so a sibling that fits `Ignores` or fills with no ask hides nothing. Beside the whole-value `FillHere`, not
 * in its place. Only when the whole value, handed an ask and a program, gives back what may count with any run value: some signature must, so the
 * rest of Effect's tree skips the split. Known gap: only the last four signatures, and a bare-value run overloaded beside such a sibling.
 */
type FillsHere<V, Path extends string> =
  Calls<V, Handed, GivesWithin<unknown>> extends true
    ? Signatures<V> extends [infer S1, infer S2, infer S3, infer S4]
      ? FillHere<S1, Path> | FillHere<S2, Path> | FillHere<S3, Path> | FillHere<S4, Path>
      : never
    : never;

/** True when some parameter of `V` is an ask, read with its `I` as `unknown`, and none is `any`. */
type TakesAsk<V> = V extends (...args: infer P) => any
  ? IsAny<P[number]> extends true
    ? false
    : [Extract<P[number], AccessGrant.Ask<any>>] extends [never]
      ? false
      : true
  : false;

/**
 * `Path fills` for a place below a call that took an ask. There `infer` has read `I` as `unknown`, so a fill of the ask's key reads as a fill of
 * every need, `Filled` too. A function must also take the program: not fit `Ignores`, which keeps out `pipe`.
 */
type HeldHere<V, Path extends string> = V extends Holds
  ? `${Path} fills`
  : V extends Drops
    ? V extends Ignores
      ? never
      : `${Path} fills`
    : never;

/** The path of one key of a value: its name, or `[symbol]`. */
type Step<Path extends string, K> = K extends string | number ? `${Path}.${K}` : `${Path}.[symbol]`;

/**
 * The paths at or below `V` where a proof key sits or is filled, `D` more steps down: `V` itself, what it returns when called, and each of its keys.
 * `Took` is true below a call that took an ask, where `HeldHere` looks.
 */
type PathsBelow<V, Path extends string, D, Took extends boolean> =
  IsAny<V> extends true
    ? never
    : | KeyHere<V, Path>
      | ReaderHere<V, Path>
      | FillHere<V, Path>
      | FillsHere<V, Path>
      | (Took extends true ? HeldHere<V, Path> : never)
      | ([D] extends [0]
          ? never
          : | (V extends (...args: any) => infer R
                ? PathsBelow<
                    R,
                    `${Path}()`,
                    Less[D & number],
                    Took extends true ? true : TakesAsk<V>
                  >
                : never)
            | (V extends object ? Members<V, Path, Less[D & number], keyof V, Took> : never));

// A distributive conditional over the keys, not a mapped type: a mapped type over a tuple such as `ACTIONS` keeps it a tuple, and indexing that by
// `keyof` drags in the array's methods as junk paths.
type Members<V, Path extends string, D, K, Took extends boolean> = K extends keyof V
  ? PathsBelow<V[K], Step<Path, K>, D, Took>
  : never;

/**
 * Every path in a module to a proof key, or to a fill of one, down to four steps below each export: the export itself, its statics and `prototype`
 * (so its instance members and getters), a function's own properties, symbol keys, and what anything callable returns. A fill is a place that, handed
 * an ask, drops the ask's key from a program's needs. It reads shapes, never Effect's names, so an Effect upgrade that adds or renames a static
 * cannot turn it red. There must be none in `AccessGrant.ts`.
 */
type ProofKeyPaths<M> = Members<M, "", 4, keyof M, false>;

/** A type that must be `never`: when it is not, the compiler's error prints it, so a red line names each path it found. */
type MustBeNever<T extends never> = T;

/** A reader of an ask's proof key, the shape `readProof` has. */
type Reader = <I>(ask: AccessGrant.Ask<I>) => Context.Key<I, AccessGrant.Proof>;

/** A symbol key a reader could hang on. */
declare const leak: unique symbol;

/** A real `Schema.Class` with a reader as a static: the walk passes through every Effect static and reaches it. */
class SchemaFixture extends Schema.Class<SchemaFixture, { readonly brand: unique symbol }>(
  "@kalfa/codehost/test/SchemaFixture",
)({ name: Schema.String }) {
  declare static readonly key: Reader;
}

/** A real `Context.Service` with a reader as a static: a key itself whose service is no proof, so the walk goes past it into its members. */
class ServiceFixture extends Context.Service<ServiceFixture, { readonly name: string }>()(
  "@kalfa/codehost/test/ServiceFixture",
) {
  declare static readonly read: Reader;
}

/** A plain class whose instance method returns the key wrapped in an object: the step-4 path, `.prototype.leak().key`. */
declare class MethodFixture {
  leak<I>(ask: AccessGrant.Ask<I>): { readonly key: Context.Key<I, AccessGrant.Proof> };
}

/** A function with two call signatures, the reader first: a return read by `infer` sees only the last one. */
interface Overloaded {
  <I>(ask: AccessGrant.Ask<I>): Context.Key<I, AccessGrant.Proof>;
  (asked: AccessGrant.Actions): AccessGrant.Actions;
}

/** One place for each way to hang a reader, so the walk is seen to find each, and only those. */
interface Fixtures {
  readonly f: Reader;
  readonly u: (ask: AccessGrant.Ask<unknown>) => Context.Key<unknown, AccessGrant.Proof>;
  readonly o: <I>(ask: AccessGrant.Ask<I>) => { readonly key: Context.Key<I, AccessGrant.Proof> };
  readonly h: { readonly read: Reader };
  readonly s: { readonly key: Reader; readonly prototype: { readonly name: string } };
  readonly e: typeof SchemaFixture;
  readonly v: typeof ServiceFixture;
  readonly p: ((repository: string) => string) & { readonly key: Reader };
  readonly i: typeof MethodFixture;
  readonly g: { get key(): Context.Key<StandInProof, AccessGrant.Proof> };
  readonly y: { readonly [leak]: Reader };
  readonly ov: Overloaded;
  readonly n: { readonly deep: Overloaded };
  readonly k: { readonly 0: Reader };
  // A reader overloaded beside a junk signature, one step down: each signature's return is read on its own.
  readonly oa: { readonly deep: { <I>(ask: Ask<I>): Context.Key<I, Proof>; (x: string): any } };
  readonly on: { readonly deep: { <I>(ask: Ask<I>): Context.Key<I, Proof>; (x: string): never } };
  readonly ok: {
    readonly deep: {
      <I>(ask: Ask<I>): Context.Key<I, Proof>;
      (x: string): Context.Key<string, never>;
    };
  };
  readonly ol: { readonly deep: { (x: string): any; <I>(ask: Ask<I>): Context.Key<I, Proof> } };
  readonly os: {
    readonly deep: { <I>(ask: Ask<I>): Context.Key<I, Proof>; (ask: Ask<unknown>): any };
  };
  // The reader in the middle of three: TS fills slots 1 to 3 from the first signature onward, so this one sits in slot 3.
  readonly om: {
    readonly deep: { (x: string): any; <I>(ask: Ask<I>): Context.Key<I, Proof>; (y: number): any };
  };
  // The reader first, then second, of four signatures: slots 1 and 2.
  readonly p1: {
    readonly deep: {
      <I>(ask: Ask<I>): Context.Key<I, Proof>;
      (x: string): any;
      (y: number): any;
      (z: boolean): any;
    };
  };
  readonly p2: {
    readonly deep: {
      (x: string): any;
      <I>(ask: Ask<I>): Context.Key<I, Proof>;
      (y: number): any;
      (z: boolean): any;
    };
  };
}

/**
 * What must not count: `any`, a key with an `any` or `never` service, a key whose service is no proof, what yielding a key gives, and a function
 * from an ask that returns `any`, `never` or a key with a `never` service.
 */
interface LookAlikes {
  readonly a: any;
  readonly sa: Context.Key<unknown, any>;
  readonly sn: Context.Key<unknown, never>;
  readonly w: typeof AccessGrant.AccessGrants;
  readonly x: typeof NoObject;
  readonly r: Effect.Effect<AccessGrant.Proof, never, StandInProof>;
  readonly fa: (ask: AccessGrant.Ask<StandInProof>) => any;
  readonly fn: (ask: AccessGrant.Ask<StandInProof>) => never;
  readonly fk: (ask: AccessGrant.Ask<StandInProof>) => Context.Key<StandInProof, never>;
}

type Ask<I> = AccessGrant.Ask<I>;
type Proof = AccessGrant.Proof;

/** What `Effect.provideService` gives with a key and a service: a function that drops the key from a program's needs. */
type Pipe<I> = <A, E, R>(self: Effect.Effect<A, E, R>) => Effect.Effect<A, E, Exclude<R, I>>;

/** One place for each way to fill an ask's key, so the walk is seen to find each, and only those. */
interface FillFixtures {
  readonly pf: <I>(ask: Ask<I>, proof: Proof) => Pipe<I>;
  readonly la: <I>(ask: Ask<I>, proof: Proof) => Layer.Layer<I>;
  readonly cx: <I>(ask: Ask<I>, proof: Proof) => Context.Context<I>;
  readonly cu: <I>(ask: Ask<I>) => (proof: Proof) => Pipe<I>;
  readonly df: <I, A, E, R>(
    ask: Ask<I>,
    proof: Proof,
    self: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E, Exclude<R, I>>;
  readonly sf: <A, E, R, I>(
    self: Effect.Effect<A, E, R>,
    ask: Ask<I>,
    proof: Proof,
  ) => Effect.Effect<A, E, Exclude<R, I>>;
  readonly ru: <I, A, E>(ask: Ask<I>, proof: Proof, self: Effect.Effect<A, E, I>) => Promise<A>;
  readonly ec: <I>(ask: Ask<I>, proof: Proof) => Effect.Effect<Context.Context<I>>;
  readonly wr: <I>(ask: Ask<I>, proof: Proof) => { readonly layer: Layer.Layer<I> };
  readonly un: (ask: Ask<unknown>, proof: Proof) => Layer.Layer<unknown>;
  readonly st: { readonly fill: <I>(ask: Ask<I>, proof: Proof) => Pipe<I> };
  // Runs, the value bare or wrapped.
  readonly rs: <I, A, E>(ask: Ask<I>, proof: Proof, self: Effect.Effect<A, E, I>) => A;
  readonly re: <I, A, E>(
    ask: Ask<I>,
    proof: Proof,
    self: Effect.Effect<A, E, I>,
  ) => Exit.Exit<A, E>;
  readonly rx: <I, A, E>(
    ask: Ask<I>,
    proof: Proof,
    self: Effect.Effect<A, E, I>,
  ) => Promise<Exit.Exit<A, E>>;
  readonly rf: <I, A, E>(
    ask: Ask<I>,
    proof: Proof,
    self: Effect.Effect<A, E, I>,
  ) => Fiber.Fiber<A, E>;
  // Data-first, and the value dropped: it takes the program, so any value counts.
  readonly dv: <I, A, E, R>(
    ask: Ask<I>,
    proof: Proof,
    self: Effect.Effect<A, E, R>,
  ) => Effect.Effect<void, E, Exclude<R, I>>;
  // Curried, the run's value in a promise of an exit: the outer call takes no program, so the value must be the probe's.
  readonly cr: <I>(
    ask: Ask<I>,
  ) => <A, E>(proof: Proof, self: Effect.Effect<A, E, I>) => Promise<Exit.Exit<A, E>>;
  // A function of the program that drops the value, wraps it, or adds a need of its own.
  readonly av: <I>(
    ask: Ask<I>,
    proof: Proof,
  ) => <A, E, R>(self: Effect.Effect<A, E, R>) => Effect.Effect<void, E, Exclude<R, I>>;
  readonly ex: <I>(
    ask: Ask<I>,
    proof: Proof,
  ) => <A, E, R>(
    self: Effect.Effect<A, E, R>,
  ) => Effect.Effect<Exit.Exit<A, E>, never, Exclude<R, I>>;
  readonly tp: <I>(
    ask: Ask<I>,
    proof: Proof,
  ) => <A, E, R>(
    self: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E, Exclude<R, I> | AccessGrant.AccessGrants>;
  // A fill overloaded beside a junk signature, one step down: each signature is also read on its own.
  readonly oa: {
    readonly deep: { <I>(ask: Ask<I>, proof: Proof): Pipe<I>; (ask: Ask<unknown>): any };
  };
  readonly on: {
    readonly deep: { <I>(ask: Ask<I>, proof: Proof): Pipe<I>; (ask: Ask<unknown>): never };
  };
  readonly oi: {
    readonly deep: {
      <I>(ask: Ask<I>, proof: Proof): Pipe<I>;
      (ask: Ask<unknown>): () => Promise<void>;
    };
  };
  readonly op: {
    readonly deep: { <I>(ask: Ask<I>, proof: Proof): Pipe<I>; (proof: Proof): Pipe<unknown> };
  };
  readonly ol: {
    readonly deep: { (ask: Ask<unknown>): any; <I>(ask: Ask<I>, proof: Proof): Pipe<I> };
  };
  // A fill of a Stream: as a function of the stream, and data-first.
  readonly sm: <I>(
    ask: Ask<I>,
    proof: Proof,
  ) => <A, E, R>(self: Stream.Stream<A, E, R>) => Stream.Stream<A, E, Exclude<R, I>>;
  readonly sd: <I, A, E, R>(
    ask: Ask<I>,
    proof: Proof,
    self: Stream.Stream<A, E, R>,
  ) => Stream.Stream<A, E, Exclude<R, I>>;
}

/** A runtime built with the ask's key: found through Effect's own member names, which are not pinned, so an Effect upgrade cannot turn it red. */
interface RuntimeFixture {
  readonly mr: <I>(ask: Ask<I>, proof: Proof) => ManagedRuntime.ManagedRuntime<I, never>;
}

/** What must not count as a fill, each past every earlier check and stopped by one. */
interface FillLookAlikes {
  // A grant's shape: it needs the key, it does not drop it.
  readonly gr: <I>(ask: Ask<I>) => Effect.Effect<AccessGrant.AccessGrant, never, I>;
  // Needs nothing, but is not the probe's value.
  readonly su: (ask: Ask<unknown>) => Effect.Effect<number>;
  // Gives back only the proof it was handed.
  readonly po: <I>(ask: Ask<I>, proof: Proof) => Effect.Effect<Proof>;
  // A return of `never` or `any`: stopped by `Ignores`.
  readonly dn: <I>(ask: Ask<I>) => never;
  readonly an: <I>(ask: Ask<I>) => any;
  // Provides nothing, or another key than the ask's.
  readonly ln: <I>(ask: Ask<I>) => Layer.Layer<never>;
  readonly cn: <I>(ask: Ask<I>) => Context.Context<never>;
  readonly lo: <I>(ask: Ask<I>) => Layer.Layer<StandInProof>;
  // Keeps the need, or adds it.
  readonly kp: <I>(
    ask: Ask<I>,
  ) => <A, E, R>(self: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
  readonly ad: <I>(
    ask: Ask<I>,
  ) => <A, E, R>(self: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R | I>;
  // No ask: an `any` parameter is no ask either.
  readonly na: (
    proof: Proof,
  ) => <A, E, R>(self: Effect.Effect<A, E, R>) => Effect.Effect<A, E, never>;
  readonly ay: (x: any) => Context.Context<unknown>;
  // A function that takes no program, though what it gives needs nothing: it ran none.
  readonly ig: <I>(ask: Ask<I>, proof: Proof) => () => Promise<void>;
  // The same, one call further in.
  readonly ic: <I>(ask: Ask<I>) => (proof: Proof) => () => Promise<void>;
  // Effect's own fillers take a key, not an ask.
  readonly ps: typeof Effect.provideService;
  readonly ls: typeof Layer.succeed;
  readonly cm: typeof Context.make;
  // Effect's own Stream filler takes a key; a Stream function that keeps or adds the need; a Stream made from an ask that is not the probe's
  // value; a run of the Stream that keeps the need.
  readonly sp: typeof Stream.provideService;
  readonly sk: <I>(
    ask: Ask<I>,
  ) => <A, E, R>(self: Stream.Stream<A, E, R>) => Stream.Stream<A, E, R>;
  readonly sa: <I>(
    ask: Ask<I>,
  ) => <A, E, R>(self: Stream.Stream<A, E, R>) => Stream.Stream<A, E, R | I>;
  readonly ss: (ask: Ask<unknown>) => Stream.Stream<number>;
  readonly sr: <I>(
    ask: Ask<I>,
  ) => <A, E, R>(self: Stream.Stream<A, E, R>) => Effect.Effect<void, E, R>;
}

// T14. Plant: give `grant` `R = never` (take the proof with `Effect.orDie` or as a plain argument); make `Ask`'s constructor public; add `TooMany`
// to `GrantError`; make `Proof.actions` optional (the no-actions line compiles); give `make` a default `gives` (the no-gives line compiles); keep
// `get proof()` on `Ask` or add any public member that returns the key; export `readProof` by `export let`, `export default` or `export * from` a new
// file; drop or rename any export. Each of these turns the module's walk red with its path: hang the reader as a static on `AccessGrant`, `Given`,
// `Asked` or `AccessGrants`, as a static getter, under a symbol key, or in an object static; put it on `object` as a property; give `AccessGrant` a
// method that returns the key, or the key wrapped in an object; add a static that wraps it, or one that takes `Ask<unknown>`; retype `exactly` into a
// reader, or into an overload whose first signature is a reader, or give `Given` such an overloaded static; retype `exactly` into an overload of a
// reader and a signature that returns `any`, `never` or a `never`-service key, or give `Given` such a static, plain or in an object static, the
// reader first or last (`ProofReaders` also catches `exactly`). Each fill of `readProof(ask)` turns the module's walk red with its path too:
// `Effect.provideService(readProof(ask), proof)` as a static on `Given`, curried on `AccessGrants`, data-first with the program first or last, or in
// an object static, or `Stream.provideService` of it as a static on `Given`; such a fill overloaded beside a signature that returns `any`, `never` or a function of no program, or one that takes only a
// proof, plain or in an object static, the fill first or last; `Layer.succeed` or `Context.make` of the key as a static, one taking `Ask<unknown>`, or a method's `{ layer }`; a static that
// gives `Effect.succeed` of the context, or a `ManagedRuntime` of the layer; a static that runs the filled program with `runPromise`, `runSync`,
// `runSyncExit`, `runPromiseExit` or `runFork`, curried or not; one that gives it back through `Effect.asVoid` or `Effect.exit`, data-first or as a
// function of the program; one that fills it and adds a need with `Effect.tap(..., () => Effect.service(...))`. Break the walk (no function branch,
// the returns not read one signature at a time (only the last, only the first, or all four as one union), no symbol or number keys, no `any` or
// `never` guard; no `FillHere` or `HeldHere`, the fills not also read one signature at a time, `Took` always false or always true, the ask's key read by `infer`, no no-ask guard, no `Ignores` guard
// in either, `Value` always the probe's or always any, `Drops` wanting the probe's value, no bare value, no `Fiber`, `Promise` or `Promise` of an
// `Exit`, `NotFilled` as `unknown` or `never`, no `any` check in `TakesAsk`, `Needs` not also a Stream, no Stream in `Ran`) and the fixtures' or look-alikes' line goes red.
const grantTypes = (
  repository: RepositoryPath,
  grants: AccessGrant.AccessGrants["Service"],
  give: AccessGrant.Give,
  settings: Settings.GrantValues,
) => {
  const ask = AccessGrant.ask(repository, ["read", "comment"], { proof: StandInProof });

  expectTypeOf(ask).toEqualTypeOf<AccessGrant.Ask<StandInProof>>();
  expectTypeOf(grants.grant(ask)).toEqualTypeOf<
    Effect.Effect<AccessGrant.AccessGrant, Errors.GrantError, StandInProof>
  >();

  const program = AccessGrant.AccessGrants.use((service) => service.grant(ask));

  expectTypeOf(program).toEqualTypeOf<
    Effect.Effect<
      AccessGrant.AccessGrant,
      Errors.GrantError,
      AccessGrant.AccessGrants | StandInProof
    >
  >();

  const given = program.pipe(
    proven(ask.object, grants.gives(ask.actions)),
    Effect.provideService(AccessGrant.AccessGrants, grants),
  );

  // What the host gives is known from the service, before it is asked, as actions.
  expectTypeOf(grants.gives(ask.actions)).toEqualTypeOf<AccessGrant.Actions>();
  expectTypeOf(AccessGrant.make({ give, gives: AccessGrant.exactly }, settings)).toEqualTypeOf<
    AccessGrant.AccessGrants["Service"]
  >();

  expectTypeOf(given).toEqualTypeOf<Effect.Effect<AccessGrant.AccessGrant, Errors.GrantError>>();

  // The grant is its own service: neither the reading one nor a writing one can ask for it.
  expectTypeOf<keyof CodeHost.CodeHost["Service"]>().toEqualTypeOf<"get" | "watch">();
  expectTypeOf<keyof CodeHost.CommitWriter["Service"]>().toEqualTypeOf<"write">();
  expectTypeOf<keyof CodeHost.CommentWriter["Service"]>().toEqualTypeOf<"write">();
  expectTypeOf<keyof AccessGrant.AccessGrants["Service"]>().toEqualTypeOf<"gives" | "grant">();

  // The proof key is the module's own: no member of an ask, no static of `Ask` and no export of the module gives it back, so only the app, which
  // made the key, can fill it.
  expectTypeOf<keyof AccessGrant.Ask<StandInProof>>().toEqualTypeOf<
    "repository" | "actions" | "object" | "attributes"
  >();
  expectTypeOf<keyof typeof AccessGrant.Ask>().toEqualTypeOf<"prototype" | "make">();
  // The module's values, by name: a new export of any shape changes this list, so it needs a deliberate look. Type-only exports carry nothing at run
  // time and are not in it.
  expectTypeOf<keyof typeof AccessGrant>().toEqualTypeOf<
    | "ACTIONS"
    | "AccessGrant"
    | "AccessGrants"
    | "Action"
    | "Actions"
    | "Answered"
    | "Ask"
    | "Asked"
    | "Fresh"
    | "Given"
    | "RepositoryId"
    | "ask"
    | "exactly"
    | "make"
    | "object"
  >();
  // The walk itself finds a proof key in each place it can hang, and only there; then it finds none in the module.
  expectTypeOf<ProofKeyPaths<Fixtures>>().toEqualTypeOf<
    | ".f()"
    | ".u()"
    | ".o().key"
    | ".h.read()"
    | ".s.key()"
    | ".e.key()"
    | ".v.read()"
    | ".p.key()"
    | ".i.prototype.leak().key"
    | ".g.key"
    | ".y.[symbol]()"
    | ".ov()"
    | ".n.deep()"
    | ".k.0()"
    | ".oa.deep()"
    | ".on.deep()"
    | ".ok.deep()"
    | ".ol.deep()"
    | ".os.deep()"
    | ".om.deep()"
    | ".p1.deep()"
    | ".p2.deep()"
  >();
  expectTypeOf<MustBeNever<ProofKeyPaths<LookAlikes>>>().toEqualTypeOf<never>();
  // The same walk finds a fill of an ask's key in each form, and only there: a place that, handed an ask, drops its key from a program's needs.
  expectTypeOf<ProofKeyPaths<FillFixtures>>().toEqualTypeOf<
    | ".pf(ask) fills"
    | ".pf() fills"
    | ".la(ask) fills"
    | ".la() fills"
    | ".cx(ask) fills"
    | ".cx() fills"
    | ".cu(ask) fills"
    | ".cu()() fills"
    | ".df(ask) fills"
    | ".sf(ask) fills"
    | ".ru(ask) fills"
    | ".ec(ask) fills"
    | ".wr().layer fills"
    | ".un(ask) fills"
    | ".un() fills"
    | ".st.fill(ask) fills"
    | ".st.fill() fills"
    | ".rs(ask) fills"
    | ".re(ask) fills"
    | ".rx(ask) fills"
    | ".rf(ask) fills"
    | ".dv(ask) fills"
    | ".cr(ask) fills"
    | ".av(ask) fills"
    | ".av() fills"
    | ".ex(ask) fills"
    | ".ex() fills"
    | ".tp(ask) fills"
    | ".tp() fills"
    | ".oa.deep(ask) fills"
    | ".on.deep(ask) fills"
    | ".oi.deep(ask) fills"
    | ".op.deep(ask) fills"
    | ".ol.deep(ask) fills"
    | ".ol.deep() fills"
    | ".sm(ask) fills"
    | ".sm() fills"
    | ".sd(ask) fills"
  >();
  expectTypeOf<ProofKeyPaths<RuntimeFixture>>().not.toBeNever();
  expectTypeOf<MustBeNever<ProofKeyPaths<FillLookAlikes>>>().toEqualTypeOf<never>();
  expectTypeOf<MustBeNever<ProofKeyPaths<typeof AccessGrant>>>().toEqualTypeOf<never>();
  expectTypeOf<MustBeNever<ProofReaders>>().toEqualTypeOf<never>();

  // The failures of a grant: a refusal and the three host failures, no list's TooMany and no write's WriteMayHaveApplied.
  expectTypeOf<Errors.GrantError>().toEqualTypeOf<
    Errors.GrantRefused | Errors.HostUnavailable | Errors.HostRefused | Errors.HostUnreadable
  >();
  expectTypeOf<Extract<Errors.GrantError, { readonly _tag: "TooMany" }>>().toEqualTypeOf<never>();
  expectTypeOf<
    Extract<Errors.GrantError, { readonly _tag: "WriteMayHaveApplied" }>
  >().toEqualTypeOf<never>();

  // An object made first and passed after, so no check of an object literal's extra keys hides the real one.
  const forged = {
    repository,
    actions: ask.actions,
    object: ask.object,
    attributes: ask.attributes,
  };

  const refused = [
    // @ts-expect-error a program with no guard keeps the proof key in its needs, so it does not run
    // @effect-diagnostics-next-line missingEffectContext:off -- the compiler error on this line is the law
    Effect.runPromise(program.pipe(Effect.provideService(AccessGrant.AccessGrants, grants))),
    // @ts-expect-error an object with every public key of an ask is no ask: only `ask` makes one
    grants.grant(forged),
    // @ts-expect-error the proof key is the module's own: code outside it cannot read it from an ask
    ask.proof,
    // @ts-expect-error the constructor is private: a caller cannot make an ask with `new`
    new AccessGrant.Ask(repository, ask.actions, StandInProof),
    // @ts-expect-error an ask names at least one action
    AccessGrant.ask(repository, [], { proof: StandInProof }),
    // @ts-expect-error a key whose proof has no object is no proof a grant can read
    AccessGrant.ask(repository, ["read"], { proof: NoObject }),
    // @ts-expect-error a key whose proof names no actions is no proof a grant can read
    AccessGrant.ask(repository, ["read"], { proof: NoActions }),
    // @ts-expect-error an adapter states what its host gives: `make` has no default
    AccessGrant.make({ give }, settings),
    // @ts-expect-error an action is one of the glossary's eight
    AccessGrant.ask(repository, ["merge"], { proof: StandInProof }),
  ];

  return [given, refused];
};

it("T14 type: a grant gives an AccessGrant, fails GrantError and needs the proof key, what the host gives is actions known from the service, a program with no guard does not run, the grant is on neither CodeHost nor a writer, no export, and no member, static, property or return of one down to four steps, holds the proof key or fills it, the module exports exactly its fifteen names, and a forged ask, no action, a key with no object or no actions, make with no gives, TooMany and ask.proof do not compile", () => {
  // type: checked by tsc; the helper holds the lines.
  expectTypeOf(grantTypes).toBeFunction();
});

// T13. Plant: make `revoke` optional (the no-revoke line compiles); give it `R = any` (the service line compiles); give it `GrantError` as its error
// (the GrantRefused line compiles).
const answerTypes = (answer: AccessGrant.Answer, refusal: Errors.GrantRefused) => {
  expectTypeOf(answer.revoke).toEqualTypeOf<
    Effect.Effect<void, Errors.HostUnavailable | Errors.HostRefused | Errors.HostUnreadable>
  >();

  const { revoke: _revoke, ...rest } = answer;
  const takes = (each: AccessGrant.Answer) => each;
  const needsService = StandInProof.use(() => Effect.void);
  const mayRefuse = Effect.fail(refusal);

  const refused = [
    // @ts-expect-error an answer with no revoke is no answer: every adapter says how its secret ends
    takes(rest),
    // @ts-expect-error a revoke that needs a service is no answer's: the core runs it with none
    // @effect-diagnostics-next-line missingEffectContext:off -- the compiler error on this line is the law
    takes({ ...rest, revoke: needsService }),
    // @ts-expect-error a revoke that may fail GrantRefused is no answer's: a revoke never changes the refusal
    // @effect-diagnostics-next-line missingEffectError:off -- the compiler error on this line is the law
    takes({ ...rest, revoke: mayRefuse }),
  ];

  return refused;
};

it("T13 type: an Answer needs a revoke, one that fails only with the three host failures and needs no service; an answer with no revoke, a revoke that needs a service, or one that may fail GrantRefused does not compile", () => {
  // type: checked by tsc; the helper holds the lines.
  expectTypeOf(answerTypes).toBeFunction();
});

// T1 of the plan for ticket 3958. Plant: `Fresh` extends with `Schema.optionalKey(RepositoryId)` (the grant's id line fails); `AccessGrant.given`
// typed `Given` (the same line fails, and the Given line compiles); `Given`'s id made required (the `| undefined` line fails).
const freshTypes = (
  given: AccessGrant.Given,
  fresh: AccessGrant.Fresh,
  grant: AccessGrant.AccessGrant,
) => {
  // A grant the core just made always names its repository by the host's own number.
  expectTypeOf(grant.given.repositoryId).toEqualTypeOf<AccessGrant.RepositoryId>();
  expectTypeOf<AccessGrant.Fresh["repositoryId"]>().toEqualTypeOf<AccessGrant.RepositoryId>();
  // A record reads back as a Given, and one made before the id was kept has none.
  expectTypeOf<AccessGrant.Given["repositoryId"]>().toEqualTypeOf<
    AccessGrant.RepositoryId | undefined
  >();
  // A Fresh is a Given, so a record keeps it as one.
  expectTypeOf(fresh).toExtend<AccessGrant.Given>();

  // @ts-expect-error a grant holds a Fresh: a Given, whose id may be missing, is no grant's
  const built = new AccessGrant.AccessGrant({ given, secret: Redacted.make("a secret") });

  return built;
};

it("T1 type: a grant's given is a Fresh, whose repository id is required; a Given's id may be missing, a Fresh is a Given, and a grant of a Given does not compile", () => {
  // type: checked by tsc; the helper holds the lines.
  expectTypeOf(freshTypes).toBeFunction();
});

// T2 of the plan for ticket 3958. Plant: make `id` optional in the listed entry (the no-id line compiles); leave `repositoryId?` on `Answer`
// (its key line fails).
const answerShape = (answer: AccessGrant.Answer, path: RepositoryPath) => {
  const { repositories: _repositories, ...rest } = answer;
  const takes = (each: AccessGrant.Answer) => each;

  // The id rides with its path, not beside the list.
  expectTypeOf<Extract<keyof AccessGrant.Answer, "repositoryId">>().toEqualTypeOf<never>();

  // @ts-expect-error a listed repository with no id is no answer's: the host names each repository it lists
  return takes({ ...rest, repositories: [{ path }] });
};

it("T2 type: an Answer lists each repository with its id and has no repositoryId beside the list; a listed repository with no id does not compile", () => {
  // type: checked by tsc; the helper holds the lines.
  expectTypeOf(answerShape).toBeFunction();
});
