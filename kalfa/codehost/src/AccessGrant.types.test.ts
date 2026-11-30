// T7 and T13, the types of an access grant: what a grant gives and needs, that a program with no guard does not run, what an answer must carry, and the
// mistakes the plan names. They are
// checked by the compiler (`tsc`, and the root `typecheck`), not by a test run: each `@ts-expect-error` below is a mistake, and it must stay a compile
// error. The helper holds the law's lines and its `it` only names it, so the file also runs under vitest by path.
import { expectTypeOf, it } from "@effect/vitest";
import { Context, Effect, Schema } from "effect";
import { proven, StandInProof } from "./AccessGrant.test-support.ts";
import * as AccessGrant from "./AccessGrant.ts";
import type * as CodeHost from "./CodeHost.ts";
import type * as Errors from "./Errors.ts";
import type { RepositoryPath } from "./RepositoryPath.ts";
import type * as Settings from "./Settings.ts";

/** A key whose proof has no `object`: not a proof a grant can read. */
class NoObject extends Context.Service<NoObject, { readonly subject: string }>()("@kalfa/codehost/test/NoObject") {}

/** A key whose proof names its object and no actions: not a proof a grant can read either. */
class NoActions extends Context.Service<NoActions, { readonly object: string }>()("@kalfa/codehost/test/NoActions") {}

/**
 * The module's exports that are a function from an ask to its proof key: there must be none. The name list in T7 catches a new export of any shape;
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

/** A type nothing real has: a return that fits a key of it is `any`, `never` or a key with a `never` or `any` service, so it is no reader. */
declare const nothing: unique symbol;

/**
 * `Path()` when some call signature of `V` returns a key whose service is a proof. Read by assignability, which tries every signature: `infer`
 * reads only the last one, so a reader in an earlier overload would hide. Known gap: a value with a reader signature beside one that returns
 * `any`, `never` or a `never`-service key fits the `nothing` check too and is skipped. `ProofReaders` catches that at the top level; below it, it
 * is https://github.com/kamp-us/tea-fabrika/issues/2986.
 */
type ReaderHere<V, Path extends string> = V extends (...args: never) => Context.Key<unknown, AccessGrant.Proof>
  ? V extends (...args: never) => Context.Key<unknown, typeof nothing>
    ? never
    : `${Path}()`
  : never;

/** The path of one key of a value: its name, or `[symbol]`. */
type Step<Path extends string, K> = K extends string | number ? `${Path}.${K}` : `${Path}.[symbol]`;

/** The paths at or below `V` where a proof key sits, `D` more steps down: `V` itself, what it returns when called, and each of its keys. */
type PathsBelow<V, Path extends string, D> =
  IsAny<V> extends true
    ? never
    :
        | KeyHere<V, Path>
        | ReaderHere<V, Path>
        | ([D] extends [0]
            ? never
            :
                | (V extends (...args: any) => infer R ? PathsBelow<R, `${Path}()`, Less[D & number]> : never)
                | (V extends object ? Members<V, Path, Less[D & number], keyof V> : never));

// A distributive conditional over the keys, not a mapped type: a mapped type over a tuple such as `ACTIONS` keeps it a tuple, and indexing that by
// `keyof` drags in the array's methods as junk paths.
type Members<V, Path extends string, D, K> = K extends keyof V ? PathsBelow<V[K], Step<Path, K>, D> : never;

/**
 * Every path in a module to a proof key, down to four steps below each export: the export itself, its statics and `prototype` (so its instance
 * members and getters), a function's own properties, symbol keys, and what anything callable returns. It reads shapes, never Effect's names, so an
 * Effect upgrade that adds or renames a static cannot turn it red. There must be none in `AccessGrant.ts`.
 */
type ProofKeyPaths<M> = Members<M, "", 4, keyof M>;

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

// T7. Plant: give `grant` `R = never` (take the proof with `Effect.orDie` or as a plain argument); make `Ask`'s constructor public; add `TooMany`
// to `GrantError`; make `Proof.actions` optional (the no-actions line compiles); give `make` a default `gives` (the no-gives line compiles); keep
// `get proof()` on `Ask` or add any public member that returns the key; export `readProof` by `export let`, `export default` or `export * from` a new
// file; drop or rename any export. Each of these turns the module's walk red with its path: hang the reader as a static on `AccessGrant`, `Given`,
// `Asked` or `AccessGrants`, as a static getter, under a symbol key, or in an object static; put it on `object` as a property; give `AccessGrant` a
// method that returns the key, or the key wrapped in an object; add a static that wraps it, or one that takes `Ask<unknown>`; retype `exactly` into a
// reader, or into an overload whose first signature is a reader, or give `Given` such an overloaded static. Retype `exactly` into an overload of a
// reader and a signature that returns `any`, `never` or a `never`-service key, and `ProofReaders` goes red. Break the walk (no function branch, no
// reader read by assignability, no symbol or number keys, no `any` or `never` guard) and the fixtures' or look-alikes' line goes red.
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
    Effect.Effect<AccessGrant.AccessGrant, Errors.GrantError, AccessGrant.AccessGrants | StandInProof>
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
  expectTypeOf<keyof CodeHost.CodeHost["Service"]>().toEqualTypeOf<"get">();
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
    | "Given"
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
  >();
  expectTypeOf<MustBeNever<ProofKeyPaths<LookAlikes>>>().toEqualTypeOf<never>();
  expectTypeOf<MustBeNever<ProofKeyPaths<typeof AccessGrant>>>().toEqualTypeOf<never>();
  expectTypeOf<MustBeNever<ProofReaders>>().toEqualTypeOf<never>();

  // The failures of a grant: a refusal and the three host failures, no list's TooMany and no write's WriteMayHaveApplied.
  expectTypeOf<Errors.GrantError>().toEqualTypeOf<
    Errors.GrantRefused | Errors.HostUnavailable | Errors.HostRefused | Errors.HostUnreadable
  >();
  expectTypeOf<Extract<Errors.GrantError, { readonly _tag: "TooMany" }>>().toEqualTypeOf<never>();
  expectTypeOf<Extract<Errors.GrantError, { readonly _tag: "WriteMayHaveApplied" }>>().toEqualTypeOf<never>();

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

it("T7 type: a grant gives an AccessGrant, fails GrantError and needs the proof key, what the host gives is actions known from the service, a program with no guard does not run, the grant is on neither CodeHost nor a writer, no export, and no member, static, property or return of one down to four steps, holds the proof key, the module exports exactly its thirteen names, and a forged ask, no action, a key with no object or no actions, make with no gives, TooMany and ask.proof do not compile", () => {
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
