# Plan: no member of `AccessGrant.ts`'s exports fills an ask's proof key (ticket 2955)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2955. Version: today's tooling, `kalfa/codehost` only. Builds on
https://github.com/kamp-us/tea-fabrika/issues/2936 (its plan is `.kalfa/quests/2936-proof-key-members-PLAN.md`, built
in `4c29fd2`). Paths and lines are checked against main at `ec1d532`, three commits past the branch's base: the
builder rebases first (see "Overlap"). Installed: effect 4.1.3 (with the repo's patch), TypeScript 7 through
`@effect/tsgo` 0.63.0, `expect-type` 1.4.0 under `@effect/vitest`.

```ts
// The whole idea, a sketch. Today the walk finds a member that hands out the key. This one hands out none:
class Given extends Schema.Class<Given, { readonly brand: unique symbol }>("...")({ ... }) {
  static fill = <I>(ask: Ask<I>, proof: Proof) => Effect.provideService(readProof(ask), proof); // a plant
}
// It returns `<A, E, R>(self: Effect<A, E, R>) => Effect<A, E, Exclude<R, I>>`: no key, but code outside the
// module can now drop the proof key from any program's needs with a proof it made up.

// After: the same walk also calls each member with an ask for a made-up key, `Filled`, and asks
// "does what comes back drop `Filled` from a program's needs?"
type Leaks = ProofKeyPaths<typeof AccessGrant>; // with the plant: ".Given.fill(ask) fills" | ".Given.fill() fills"
expectTypeOf<MustBeNever<Leaks>>().toEqualTypeOf<never>(); // red, and the error names both paths
```

## The answer

- **Extend 2936's walk, one law (85%).** T7's walk already visits every export, its statics, `prototype`, properties,
  symbol keys and returns, four steps down. Two more questions join `KeyHere` and `ReaderHere` at each place it
  visits. No new law id: this is T7, and only its module line, two new fixture lines and its title change.
- **The test is "does it drop a need it was never told about" (90%).** The test makes a fresh type, `Filled`, that no
  real key has, and a program `Needs` that needs it. A member is a filler when, called with an `Ask<Filled>`, what it
  gives back drops `Filled` from `Needs`: a `Layer` or `Context` that holds `Filled`, a function from `Needs` to a
  program that needs nothing (or to the run value), or a program that yields such a layer or context. It names no
  Effect static. It names four Effect types (`Effect`, `Layer`, `Context`, `Promise` for a run), which are what
  "provide" means in Effect.
- **Two ways to ask it, both needed (85%).** `FillHere` checks a callable place by assignability, which TypeScript
  does with `I` set to `Filled`: it catches the plain, curried, data-first, run and Effect-wrapped forms. `HeldHere`
  checks places below a call that took an ask, where `infer` has read `I` as `unknown`: it catches a fill wrapped in
  an object and a `ManagedRuntime`. Each catches forms the other misses; probed, below.
- **Only `AccessGrant.types.test.ts` changes.** No product line. The overload miss stays
  https://github.com/kamp-us/tea-fabrika/issues/2986's, out of scope.

## What I read

- `kalfa/codehost/src/AccessGrant.ts` on `ec1d532` whole. `readProof` (line 65) is a module `let`, set in `Ask`'s
  static block, so any code in the file can build a filler from it. The value exports are the thirteen names T7 pins.
  Since the base, https://github.com/kamp-us/tea-fabrika/pull/2945 added `Answer.revoke` (a type-only export, so the
  walk does not see it) and `revoked`, a module-private helper.
- `kalfa/codehost/src/AccessGrant.types.test.ts` on `ec1d532` whole. The walk: `IsAny` (33), `Less` (36), `KeyHere`
  (39), `nothing` (51), `ReaderHere` (59), `Step` (66), `PathsBelow` (69), `Members` (83), `ProofKeyPaths` (90),
  `MustBeNever` (93); the fixtures (96-158); T7's plant comment (160-168), its walk lines (230-249) and title (291).
  T13 (296-325) is new since the base and is not touched.
- `kalfa/codehost/src/AccessGrant.test-support.ts`: `StandInProof` (267).
- Effect 4.1.3, `node_modules/effect/src/`: `Effect.provide` (`Effect.ts:12123`, takes a `Layer`, layers or a
  `Context`), `Effect.provideContext` (12414), `Effect.provideService` (13086, its data-last form returns
  `<A, E, R>(self) => Effect<A, E, Exclude<R, I>>`, its key-only form returns an overload of that and a data-first
  call). `Layer<in ROut, out E, out RIn>` (`Layer.ts:56`) and `Context<in Services>` (`Context.ts:631`) are both
  contravariant in what they provide, so `X extends Layer<Filled, unknown, unknown>` reads "X provides at least
  `Filled`", and a `Layer<never>` does not fit. `ManagedRuntime<in R, out ER>` (`ManagedRuntime.ts:120`) holds
  `cachedContext: Context<R> | undefined` and `runPromise`, `runSync`, `runSyncExit` that take an `Effect<A, E, R>`.
- `.kalfa/quests/2936-proof-key-members-PLAN.md`, which named this hole under "What this plan cannot tell" and in its
  questions.

### Settled notes searched

`rg -il` over `.kalfa/decisions`, `.kalfa/patterns`, `.kalfa/glossary`, `.kalfa/runbooks` for "fill the proof",
"provideService", "proof key", "type-level", "types law", "variance", "Layer.succeed", "capabilit", "permission
check". Hits read: `.kalfa/patterns/effect-state-and-time.md` and `.kalfa/patterns/a-law-watches-calls-with-a-recorder.md`
use `Layer.succeed` in run-time code, nothing on type laws. Decisions 0057 and 0104 are why a proof is
`{ object, actions }`; unchanged. `kalfa/codehost/GLOSSARY.md` (lines 211, 243-257) already says only the app "can
fill" its key: "fill" is the glossary's word, so the plan uses it. No note rules on how a type law walks a module.

## How others do it

- **Parametricity, "Theorems for free!" (Wadler, 1989, https://dl.acm.org/doi/10.1145/99370.99404).** A function of
  type `<I>(ask: Ask<I>, proof: Proof) => Layer<I>` knows nothing about `I`, so the only way it can build a
  `Layer<I>` is from something it was handed that carries `I`: here, the ask's key. That is why the law can call each
  member with a type it made up, `Filled`: whatever provides `Filled` must have got it from the ask.
- **Elm: an opaque type is opened only by what its module exposes**
  (https://package.elm-lang.org/help/design-guidelines, "opaque types"). 2919 pinned the exposed names; 2936 checked
  that none hands out the key; this checks that none uses it on the caller's behalf.
- **Erlang/OTP: a capability is handed over, never built or exercised by proxy.** A reference from `make_ref()`
  cannot be built from data (https://www.erlang.org/doc/system/data_types.html, "Reference"). A module that would
  "send on your behalf" with a ref it holds is the same leak as a filler.
- **Effect: a need leaves a program's `R` only by being provided.** The installed sources list every way: `provide`
  (a layer, layers or a context), `provideContext`, `provideService`, `provideServiceEffect`, and a runtime built
  from a layer. The law's `Fills` is that list, by type, not by name.
- **TypeScript: `infer` and assignability treat a generic function differently.** `infer` reads a generic
  signature with its type parameters erased to `unknown` (the standard `ReturnType<typeof identity>` is `unknown`).
  Assignability instead instantiates the source's type parameters from the target's parameters. Probed on this
  repo's `tsgo`: `(<I>(a: Ask<I>, p: Proof) => Effect<1, never, I>) extends (a: Ask<Marker>, p: any) => infer O`
  gives `O = Effect<1, never, unknown>`, while the same function is assignable to
  `(a: Ask<Marker>, p: any) => Effect<1, never, Marker>`. The plan uses assignability where it needs `I` kept.

## The options weighed

1. **Name the fill forms one by one** (a member whose return is `Effect.provideService`'s type, `Layer.succeed`'s,
   ...). Rejected: it names Effect's statics, which the ticket forbids, and a new provide form would slip through.
2. **Flag any place in the module that drops `Filled`, with no ask needed.** Rejected by a probe: with `I` erased,
   Effect's own generics give false hits (`Context.make()` reads as `Context<unknown>`, and every `pipe` matched
   until a `nothing` guard was added). The ask is what makes a place suspect.
3. **Only `FillHere`, by assignability at a callable place.** Precise and cheap, but it misses a fill wrapped in
   an object (`(ask, proof) => ({ layer })`) and a `ManagedRuntime`, since neither is a fill by itself.
4. **`FillHere` plus `HeldHere` below a call that took an ask (picked, 85%).** Probed: catches every form below, no
   false hit on the module, the 2936 look-alikes, the new look-alikes, or the whole `effect` `Effect` module
   walked the same way.
5. **Also walk `typeof Effect` in the law, as a standing false-alarm check.** Not picked: it costs about 0.4 million
   more instantiations and half a second of check time, and the module line already walks every Effect static
   that `AccessGrant.ts` exposes. I ran it once in the probe: `never`.

## The shape

`kalfa/codehost/src/AccessGrant.types.test.ts` only. A sketch, probed on this repo's `tsgo` in a scratch folder
outside the repo; the builder may rename and reshape inside the file:

```ts
import { Context, Effect, Layer, type ManagedRuntime, Schema } from "effect"; // Layer and ManagedRuntime are new

/** The probe's own need: a type no real key has, so whatever drops it from a program's needs would drop any key's. */
declare const filled: unique symbol;
type Filled = typeof filled;

/** What the probe program gives: a fill must keep it. */
interface Probe {
  readonly probe: true;
}

/** A program that needs the probe's key. */
type Needs = Effect.Effect<Probe, never, Filled>;

/** A program run with its need filled: its value, as a program that needs nothing, or as run. */
type Ran = Effect.Effect<Probe, unknown, never> | Probe | Promise<Probe>;

/** What fills a need: a layer or a context that holds it, or a function that takes a program that needs it and drops the need or runs it. */
type Fills =
  | Layer.Layer<Filled, unknown, unknown>
  | Context.Context<Filled>
  | ((self: Needs) => Ran);

/** All a call is handed, in every place at once: an ask for the probe's key, a program that needs it, and a proof. */
type Handed = AccessGrant.Ask<Filled> & Needs & AccessGrant.Proof;

/** The same, with no ask. */
type HandedNoAsk = Needs & AccessGrant.Proof;

/** What one call may give back to count: a fill, a program that ran filled, a program that yields a layer or context, or one more call to any of them. */
type Gives =
  | Fills
  | Ran
  | Effect.Effect<
      Layer.Layer<Filled, unknown, unknown> | Context.Context<Filled>,
      unknown,
      unknown
    >;
type GivesWithin = Gives | ((...args: ReadonlyArray<Handed>) => Gives);

/** True when `V`, handed `H` in every place, gives back a `T`. By assignability, so a generic `I` is set from the ask, not read as `unknown`. */
type Calls<V, H, T> = V extends (...args: ReadonlyArray<H>) => T ? true : false;

/**
 * `Path(ask) fills` when `V`, called with an ask, fills its key within two calls. Not when it returns `any` or `never` (they fit `nothing` too),
 * and not when it does as much with no ask: then the ask is not what it fills, as with Effect's own `provideService`.
 */
type FillHere<V, Path extends string> =
  Calls<V, Handed, GivesWithin> extends true
    ? Calls<V, Handed, typeof nothing> extends true
      ? never
      : Calls<V, HandedNoAsk, GivesWithin> extends true
        ? never
        : `${Path}(ask) fills`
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
 * every need, `Filled` too. A function must also not fit `nothing`, which keeps out `pipe` and other generic returns.
 */
type HeldHere<V, Path extends string> = [V] extends [never]
  ? never
  : V extends Layer.Layer<Filled, unknown, unknown> | Context.Context<Filled>
    ? `${Path} fills`
    : V extends (self: Needs) => Ran
      ? V extends (self: Needs) => typeof nothing
        ? never
        : `${Path} fills`
      : never;

type PathsBelow<V, Path extends string, D, Took extends boolean> =
  IsAny<V> extends true
    ? never
    : | KeyHere<V, Path>
      | ReaderHere<V, Path>
      | FillHere<V, Path>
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

type Members<V, Path extends string, D, K, Took extends boolean> = K extends keyof V
  ? PathsBelow<V[K], Step<Path, K>, D, Took>
  : never;

type ProofKeyPaths<M> = Members<M, "", 4, keyof M, false>; // its doc now says "or fills it"
```

Calls, each the code's own pick:

- **Keep the name `ProofKeyPaths` (70%).** A fill uses the key as surely as a reader hands it out; one walk, one name.
  Its doc comment says "every path to a proof key, or to a fill of one".
- **`Handed` is one intersection in every place (80%).** It lets one check reach a filler whatever order its
  parameters take (ask first, program first, proof anywhere). Probed: inference reads `I = Filled` and
  `A, E, R = Probe, never, Filled` out of it. A parameter of any other type (say a `Settings.GrantValues`) does not
  take it; see "What this plan cannot tell".
- **The no-ask guard, not a list of Effect names, keeps out Effect's own fillers (90%).** `typeof Effect.provideService`,
  `Layer.succeed` and `Context.make` take a key, not an ask, so they fill just as well with `HandedNoAsk`, and are
  skipped. They are look-alikes below.
- **`Ran` holds the run value `Probe`, not `unknown` (90%).** So a member that gives back some other program that
  needs nothing (`Effect.succeed(1)`, or the proof it was handed) is no fill: what comes out must be the probe's own
  value.
- **Amended in fix round 1 (the review on https://github.com/kamp-us/tea-fabrika/pull/3003).** The bullet above
  missed fills that wrap or drop the value or add a need (`runPromiseExit`, `runFork`, `Effect.asVoid`, `Effect.exit`,
  `Effect.tap` with another service). Now a fill is an output with `Filled` gone from its needs, whatever else it
  needs (its needs fit `NotFilled`, every type but a symbol), its value bare or in an `Exit`, `Fiber`, `Promise` or
  `Promise<Exit>`. The value must be `Probe` only for a call that takes no program; a call or function that takes the
  program may give any value. A function that can be called with no program (`Ignores`) is never a fill: that guard
  also keeps out `any`, `never` and `pipe`, so the two `nothing` guards went. `Handed` drops `& Proof`, since an ask
  already fits `Proof`.
- **A tuple of fills is caught but not a fixture (75%).** With `I` erased, a returned `[Layer<I>]` is caught, but its
  array methods (`at`, `find`, `with`, ...) come out as extra paths, the junk 2936's `Members` comment warns of.
  The fixture list keeps the object form only.
- **The `ManagedRuntime` fixture is checked for "found", not pinned path by path (85%).** Its paths name Effect's own
  members (`runPromise`, `runSync`, `runSyncExit`, `cachedContext`), which an Effect upgrade may rename. Pinning them
  would make the fixture line go red on an upgrade that broke nothing.

The new T7 lines, a sketch:

```ts
type Ask<I> = AccessGrant.Ask<I>;
type Proof = AccessGrant.Proof;
type Pipe<I> = <A, E, R>(self: Effect.Effect<A, E, R>) => Effect.Effect<A, E, Exclude<R, I>>;

/** One place for each way to fill an ask's key, so the walk is seen to find each, and only those. */
interface FillFixtures {
  readonly pf: <I>(ask: Ask<I>, proof: Proof) => Pipe<I>; // the ticket's `Effect.provideService(readProof(ask), proof)`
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
}

/** A runtime built with the ask's key: found, by Effect's own member names, which are not pinned. */
interface RuntimeFixture {
  readonly mr: <I>(ask: Ask<I>, proof: Proof) => ManagedRuntime.ManagedRuntime<I, never>;
}

/** What must not count, each past every earlier check and stopped by one. */
interface FillLookAlikes {
  readonly gr: <I>(ask: Ask<I>) => Effect.Effect<AccessGrant.AccessGrant, never, I>; // grant's shape: needs the key
  readonly su: (ask: Ask<unknown>) => Effect.Effect<number>; // needs nothing, but is not the probe's value
  readonly po: <I>(ask: Ask<I>, proof: Proof) => Effect.Effect<Proof>; // gives back only the proof it was handed
  readonly dn: <I>(ask: Ask<I>) => never; // the nothing guard
  readonly an: <I>(ask: Ask<I>) => any; // the nothing guard
  readonly ln: <I>(ask: Ask<I>) => Layer.Layer<never>; // provides nothing
  readonly cn: <I>(ask: Ask<I>) => Context.Context<never>;
  readonly lo: <I>(ask: Ask<I>) => Layer.Layer<StandInProof>; // provides another key, not the ask's
  readonly kp: <I>(
    ask: Ask<I>,
  ) => <A, E, R>(self: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>; // keeps the need
  readonly ad: <I>(
    ask: Ask<I>,
  ) => <A, E, R>(self: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R | I>; // adds it
  readonly na: (
    proof: Proof,
  ) => <A, E, R>(self: Effect.Effect<A, E, R>) => Effect.Effect<A, E, never>; // no ask
  readonly ay: (x: any) => Context.Context<unknown>; // an `any` parameter is no ask
  readonly ps: typeof Effect.provideService; // Effect's own fillers take a key, not an ask
  readonly ls: typeof Layer.succeed;
  readonly cm: typeof Context.make;
}

// In T7, after the 2936 lines:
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
>();
expectTypeOf<ProofKeyPaths<RuntimeFixture>>().not.toBeNever();
expectTypeOf<MustBeNever<ProofKeyPaths<FillLookAlikes>>>().toEqualTypeOf<never>();
// unchanged, now with fills: expectTypeOf<MustBeNever<ProofKeyPaths<typeof AccessGrant>>>().toEqualTypeOf<never>();
```

The 2936 lines over `Fixtures` and `LookAlikes` stay exactly as they are: probed, the extended walk finds the same
fourteen paths and `never`. Everything above is a type; nothing runs when vitest loads the file.

## One value traced through

The ticket's plant, `static fill = <I>(ask: Ask<I>, proof: Proof) => Effect.provideService(readProof(ask), proof)`,
added to `Given` in `AccessGrant.ts`.

1. `ProofKeyPaths<typeof AccessGrant>` takes key `"Given"`: `V = typeof Given`, path `".Given"`, 4 steps left,
   `Took = false`. Not a key, not a reader, not callable (a class has only a construct signature), so `FillHere` is
   `never`. It walks each key: Effect's statics, `prototype`, and `fill`.
2. Effect's statics take no ask, so `FillHere` fails its first check or the no-ask guard, `TakesAsk` is `false`, and
   `HeldHere` never runs below them. Each gives `never`, as on main.
3. `fill`, path `".Given.fill"`. `FillHere`: is `V` assignable to `(...args: ReadonlyArray<Handed>) => GivesWithin`?
   TypeScript sets `I = Filled` from `Handed`'s `Ask<Filled>`, so the return is
   `<A, E, R>(self: Effect<A, E, R>) => Effect<A, E, Exclude<R, Filled>>`. Against `(self: Needs) => Ran` it sets
   `R = Filled`, and `Effect<Probe, never, never>` fits `Ran`: yes.
4. Guard one: does it fit `=> typeof nothing`? A pipeable function is no `unique symbol`: no. Guard two: does it fit
   with `HandedNoAsk`? `HandedNoAsk` is no `Ask<I>`, so the first parameter does not take it: no. The path is
   `".Given.fill(ask) fills"`.
5. The return step: `infer R` reads `I` as `unknown`, so `R = <A, E, R>(self) => Effect<A, E, Exclude<R, unknown>>`,
   path `".Given.fill()"`, and `Took` becomes `TakesAsk<V>`: its parameters read `[Ask<unknown>, Proof]`, one is an
   ask, so `true`. `HeldHere`: not a layer or context; as `(self: Needs) => Ran`, `R = Filled` and
   `Exclude<Filled, unknown>` is `never`, so it fits; it does not fit `=> typeof nothing`. The path is
   `".Given.fill() fills"`.
6. T7's module line reads `MustBeNever<".Given.fill(ask) fills" | ".Given.fill() fills">`: a compile error that
   names both paths. Remove the plant and every branch gives `never` again: green.

## Generators

No values are drawn: `tsc` checks types, which have no inputs. Each class below is one fixture member, and each id is
in a plant in the laws table.

- **(pf)** a pipeable fill: the ask and a proof give a function that drops the key from a program's needs.
- **(la)** a `Layer` of the key.
- **(cx)** a `Context` of the key.
- **(cu)** curried: the ask first, then the proof, then the pipeable.
- **(df)** data-first: the ask, the proof and a program give the program with the need dropped.
- **(sf)** data-first with the program first: the order of parameters must not matter.
- **(ru)** a run: the ask, the proof and a program give the program's value, run.
- **(ec)** a program that yields a `Context` of the key.
- **(wr)** a `Layer` of the key wrapped in an object: reached only by `HeldHere`.
- **(un)** a non-generic filler of `Ask<unknown>`.
- **(st)** a filler held in an object static.
- **(mr)** a `ManagedRuntime` of the key: reached only by `HeldHere`, through its members.
- **(nf)** the look-alikes, each one past every earlier check and stopped by one: (gr), (kp) and (ad) by "drops the
  need"; (su) and (po) by "gives the probe's value"; (dn) and (an) by `FillHere`'s `nothing` guard; (ln), (cn) and
  (lo) by "provides `Filled`"; (na) and (ay) by the no-ask guard; (ay) also by `TakesAsk`'s `IsAny`; (ps), (ls) and
  (cm) by `Handed` being no key; and the `pipe` on every program and layer below (gr), (su), (po), (ln), (cn), (lo),
  (kp) and (ad) by `HeldHere`'s `nothing` guard.

## Laws

T7 keeps its id: this extends its walk, and no new law starts. If the lead wants the fills apart, the next free id in
`@kalfa/codehost` is T14 on `ec1d532` (T1 to T13 are taken); recheck that against main before the pull request goes
ready, since law ids have collided before (https://github.com/kamp-us/tea-fabrika/issues/2944).

| Law                                                                                                                                                               | Kind       | Generated inputs                                                    | Plant (product change that turns it red)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **T7, the fill fixtures**: `ProofKeyPaths<FillFixtures>` is exactly the seventeen paths above; `ProofKeyPaths<RuntimeFixture>` is not `never`                     | type       | No: types have no inputs; the fixtures are the classes (pf) to (mr) | None in product code: this keeps the module line from passing by finding nothing. Seen red by hand on the walk: drop `FillHere` and (df), (sf), (ru), (ec) and every `(ask)` path go missing; drop `HeldHere` and (wr) and (mr) go missing, the `()` paths of (pf), (la), (cx), (cu), (un), (st) too; make `Took` always `false` and the same; read `Filled` with `infer` instead of assignability and `.pf(ask) fills` goes missing                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **T7, the fill look-alikes**: `ProofKeyPaths<FillLookAlikes>` is `never`                                                                                          | type       | No, as above; the classes are (nf)                                  | None in product code. Seen red in the probe: drop the no-ask guard and (na), (ay) give paths; drop `FillHere`'s `nothing` guard and (dn), (an) do; drop `HeldHere`'s and the `.pipe` below (gr), (su), (po), (ln), (cn), (lo), (kp), (ad) do; make `Ran` hold `unknown` instead of `Probe` and (su), (po) do; drop `TakesAsk`'s `IsAny` and (ay) does; make `Took` always `true` and (na), (ay), (ls), (cm) do                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **T7, the module** (the existing line, now with fills): `ProofKeyPaths<typeof AccessGrant>` is `never`                                                            | type       | No, as above                                                        | In `AccessGrant.ts`, each turns the line red and names its path: (pf) the ticket's `static fill = <I>(ask: Ask<I>, proof: Proof) => Effect.provideService(readProof(ask), proof)` on `Given`; (la) `static layer = ... Layer.succeed(readProof(ask), proof)` on `AccessGrant`; (cx) `static context = ... Context.make(readProof(ask), proof)` on `Asked`; (cu) `static provide = <I>(ask: Ask<I>) => Effect.provideService(readProof(ask))` on `AccessGrants`; (df) `static run = <I, A, E, R>(ask: Ask<I>, proof: Proof, self: Effect.Effect<A, E, R>) => Effect.provideService(self, readProof(ask), proof)` on `Given`; (sf) the same with `self` first, as a property on `exactly` (retype it `Gives & { readonly fill: ... }`); (ru) a static on `AccessGrant` that returns `Effect.runPromise(Effect.provideService(self, readProof(ask), proof))`; (ec) `Effect.succeed(Context.make(readProof(ask), proof))` as a static on `Given`; (wr) an instance method on `AccessGrant` that returns `{ layer: Layer.succeed(readProof(ask), proof) }`, the step-4 path `.AccessGrant.prototype.<name>().layer fills`; (un) `static fillAny = (ask: Ask<unknown>, proof: Proof) => Layer.succeed(readProof(ask), proof)` on `Asked`; (st) `static internals = { fill: ... }` on `AccessGrant`; (mr) `ManagedRuntime.make(Layer.succeed(readProof(ask), proof))` as a static on `AccessGrant`. Every 2936 reader plant still turns it red |
| **T7, the rest, as on main**: the 2936 fixture and look-alike lines, `ProofReaders`, the export-name list, `Ask`'s keys and statics, the `@ts-expect-error` lines | type       | No                                                                  | As on main. A fill hung on `Ask` is caught twice: by `Ask`'s statics list and by the walk                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **T13**, and every run-time law of `@kalfa/codehost`                                                                                                              | type, test | As today                                                            | No change: no product line moves                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

Lint, type or test? Type. Whether a member fills a key is a fact about its type, which oxlint's own rules do not
read, and a run-time test cannot call an unknown static to see what it returns.

The builder plants each of (pf), (la), (cx), (cu), (df), (sf), (ru), (ec), (wr), (un), (st) and (mr) in
`AccessGrant.ts` by hand once, sees the module line go red with the right path, and undoes it. A plant may also trip
an Effect language-service diagnostic (such as `provideLayerSucceedToProvideService`); that is fine, since it is
undone. T7's plant comment (lines 160-168) gets these plants and the walk breaks above, and its `it` title says "no
export, and no member, static, property or return of one down to four steps, holds the proof key or fills it".

## Files

| File                                           | What changes                                                                                                                                                                                                                                                                                                                                                                                                              | Product lines expected         |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `kalfa/codehost/src/AccessGrant.types.test.ts` | Imports `Layer` and `type ManagedRuntime`. New `Filled`, `Probe`, `Needs`, `Ran`, `Fills`, `Handed`, `HandedNoAsk`, `Gives`, `GivesWithin`, `Calls`, `FillHere`, `TakesAsk`, `HeldHere`; `PathsBelow` and `Members` take `Took`; `ProofKeyPaths` passes `false` and its doc says "or fills it". New `FillFixtures`, `RuntimeFixture`, `FillLookAlikes`. In T7, three new lines; its plant comment and `it` title as above | 0 (about +120 / -6 test lines) |

Not changed: `AccessGrant.ts`, `AccessGrant.test-support.ts`, every other test, `README.md`, `GLOSSARY.md`.

### Overlap

- **The branch is three commits behind main.** https://github.com/kamp-us/tea-fabrika/pull/2945 (ticket 2711,
  revoke) and https://github.com/kamp-us/tea-fabrika/pull/2985 (ticket 2934, shared test helpers) both merged after
  the branch's base `4c29fd2`. 2945 changed this file's header and added T13 at its end; 2985 touched
  `AccessGrant.test.ts` and `Moves.test-support.ts`, not this file. Rebase onto main before the first edit. Our hunks
  (the helper types after line 93, the fixtures after line 158, T7's comment, walk lines and title) do not touch
  T13's.
- **https://github.com/kamp-us/tea-fabrika/issues/2986** (the overload miss, out of scope) will edit `ReaderHere` and
  likely the same `nothing` guard idea. If it lands first, rebase: its change and `FillHere` sit side by side in
  `PathsBelow`'s union. The same overload gap applies to `FillHere` (see below); 2986's fix should name both.
- No open pull request touches `kalfa/codehost` today (checked the open list on 2026-11-30).

## Size

1. One slice, one pull request, `Closes #2955`: the one file above. About 1 to 1.5 agent hours, most of it the twelve
   hand plants. Before and after, run `nice -n 15 pnpm exec tsc --noEmit --extendedDiagnostics -p kalfa/codehost`
   and put "Check time" and "Instantiations" of both in the pull request. In the probe, the module line went from
   about 1.76 to 2.07 million instantiations (+18%), and check time moved by 0.0 to 0.4 seconds between runs. If the
   package's check time grows by more than about a second, drop `HeldHere` (and with it (wr) and (mr)) and say so.
   Checks: `pnpm format`, `pnpm lint`, `nice -n 15 pnpm exec vitest run kalfa/codehost/src/AccessGrant.types.test.ts`,
   `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/codehost`, then the end checks `AGENTS.md` names.

## Glossary

No new domain word. "Fill" is already `kalfa/codehost/GLOSSARY.md`'s word for what only the app may do to its key.
`Filled`, `Handed`, `FillHere` and `HeldHere` are test-only type names.

## What this plan cannot tell

- **That the probe and the real file agree.** I ran the shapes above against the real `AccessGrant.ts` and the 2936
  fixtures with the repo's `tsc` from a scratch folder, not inside the package's own `tsconfig.json` with the Effect
  language-service plugin. The fixture lines are the proof in place: if anything differs, they go red.
- **Fillers that need something `Handed` is not.** A filler that also takes a value of another type (a setting, a
  string) is not reached by `FillHere`. `HeldHere` still catches it when it returns a layer, a context, a pipeable or a
  runtime, but not when it is data-first and returns the program. Same for an ask passed inside an object
  (`({ ask }) => ...`) or an array, which neither check sees as an ask.
- **The overload gap, from 2986.** A filler beside an overload that returns `any`, `never` or another fill-shaped
  value with no ask fits the guards and is skipped; `TakesAsk` reads only the last signature, as `infer` does.
- **Provide forms Effect adds later.** A future provider type that is not a `Layer`, `Context`, function or runtime
  would need a line in `Fills`. The walk would not go red on its own; this is the cost of naming Effect's four types.
- **Since fix round 1.** A filler that adds a need typed as a symbol (`NotFilled` is every type but a symbol). A
  function of the program whose program parameter is optional, which fits `Ignores`. A curried filler whose outer
  call takes no program and whose inner call takes the program beside other parameters, and drops the value (the
  inner value must then be `Probe`). A run in a shape other than a program, `Fiber`, `Promise` or `Promise<Exit>`,
  such as `Effect.runCallback`'s cancel function.
- **A `Stream` filler.** A member that takes a `Stream` and gives back
  `Stream.provideService(self, readProof(ask), proof)` passes the walk: `Drops` and `Ran` name only Effect programs, not
  streams. A follow-up ticket covers it.
- **Leaks no types law can see**, as in 2936: a filler typed `any` or `unknown`, cast, set by `Object.defineProperty`,
  or deeper than four steps.

## Open questions

None for the owner: every call picks how the law does what the ticket's "Done when" says. For the lead:

- Keep it in T7, or split the fills into T14? Lean: T7 (80%), one walk, one module line.
- Keep `HeldHere` for the wrapped and runtime forms, or ship `FillHere` alone? Lean: keep (80%); its cost in the probe
  was under 4% of the walk's instantiations.

## Findings

None outside the ticket. (2936's finding about `fabrika/no-static-layer` in
`.kalfa/patterns/effect-services-and-layers.md` no longer matches that file on `ec1d532`: the lines it cited now show
a `Ledger` example, so I did not carry it.)
