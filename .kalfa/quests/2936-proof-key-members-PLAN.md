# Plan: no member of `AccessGrant.ts`'s exports gives an ask's proof key back (ticket 2936)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2936. Version: today's tooling, `kalfa/codehost` only. Found
while planning https://github.com/kamp-us/tea-fabrika/issues/2919. Paths and lines are checked against main at
`de68197`. Installed: effect 4.1.3 (with the repo's patch), TypeScript 7.0.2 through `@effect/tsgo`, `expect-type`
1.4.0 under `@effect/vitest`.

**Doubt first (80%).** The design is a type that walks every export, its members and what its functions return, a
few steps deep, and names each place a proof key sits. I am sure it is sound by reading. I am less sure of two things
only a compile can show: that `tsgo` gives the walk's answer with no false hit on Effect's own types, and that it does
not slow the typecheck in a way we notice. Each has a law or a measured step below, and a fallback.

```ts
// The whole idea, a sketch. Today T7 checks only the module's top level: a reader hung one step down stays green.
class Given extends Schema.Class<Given, { readonly brand: unique symbol }>("...")({ ... }) {
  static key = readProof; // a planted leak: T7's name list and `ProofReaders` do not see it
}

// After: a walk over the module names every path to a proof key, and must name none.
type Leaks = ProofKeyPaths<typeof AccessGrant>; // with the plant: "Given.key()"
expectTypeOf<Leaks>().toEqualTypeOf<never>();   // red, and the error names the path
```

## The answer

- **One types law, by shape, never by Effect's names (80%).** A recursive type, `ProofKeyPaths`, walks each export
  of `AccessGrant.ts`: the value itself, each of its keys (statics, `prototype`, a function's own properties, symbol
  keys too) and the return of anything callable, down to four steps. At each step it asks one question: is this a
  `Context.Key` whose service is shaped like a `Proof`? It names each hit as a path, such as `"Given.key()"`. T7
  asserts the module's paths are `never`. It never lists an Effect static, so an Effect upgrade that adds, drops or
  renames one cannot turn it red.
- **A second line keeps the walk honest (90%).** A walk that finds nothing passes. So the same file runs the walk
  over a small set of test-only fixtures, one per way to hang a reader (a real `Schema.Class`, a real
  `Context.Service`, a plain class, a function's property, an instance method, a getter, a symbol key, a wrapped
  return, `Ask<unknown>`), and pins the exact set of paths it finds, plus `never` for the look-alikes that must not
  count. If an Effect upgrade ever made the walk blind or noisy, this line goes red and names the path.
- **`ProofReaders` goes; the walk does its job and more (85%).** Every plant of `ProofReaders` (an export retyped into
  a reader) is step zero of the walk. The name list from https://github.com/kamp-us/tea-fabrika/pull/2935 and the
  pin on `Ask`'s keys and statics stay as they are.
- **Only `AccessGrant.types.test.ts` changes.** No product line. `AccessGrant.ts` needs nothing: the walk reads its
  types as they are. This keeps clear of the other lanes in `@kalfa/codehost` (see "Overlap").

## What I read

- `kalfa/codehost/src/AccessGrant.ts` whole. `readProof` is a module `let` (line 64) set in `Ask`'s static block
  (line 102), so any code in the file can hang it on any value it exports. The value exports are the thirteen names
  T7 pins: three Effect schemas re-exported (`ACTIONS`, `Action`, `Actions`, and `Answered` from
  `internal/answered.ts`), two `Schema.Class`es (`Asked`, `Given`), one `Context.Service` class (`AccessGrants`), two
  plain classes (`Ask`, `AccessGrant`) and four functions (`object`, `ask`, `exactly`, `make`).
- `kalfa/codehost/src/AccessGrant.types.test.ts` whole. `ProofReaders` (lines 20-30) checks only a top-level export
  whose type is a function from `Ask<StandInProof>` to `Context.Key<StandInProof, Proof>`. T7's assertions on `Ask`
  (keys and statics) and the export-name list are at lines 75-97.
- `kalfa/codehost/src/AccessGrant.test-support.ts`: `StandInProof` is a `Context.Service<StandInProof, Proof>`.
- `node_modules/effect/src/Context.ts` (4.1.3): `interface Key<out Identifier, out Shape> extends Effect<Shape, never,
  Identifier>` with `[ServiceTypeId]`, `Service`, `Identifier`, `key` (line 68). Both parameters are `out`, so
  `X extends Context.Key<unknown, infer S>` matches every key and reads its service type. `Service` and
  `ServiceClass` extend `Key` (lines 103, 129).
- `.kalfa/quests/2888-ask-proof-private-PLAN.md` (the reader and T7's first checks), and the 2919 ticket and its
  https://github.com/kamp-us/tea-fabrika/pull/2935 (the name list; it named this hole and filed this ticket).
- Open lanes: https://github.com/kamp-us/tea-fabrika/pull/2924 (no AccessGrant file),
  https://github.com/kamp-us/tea-fabrika/pull/2942 (`AccessGrant.test.ts`, `Frozen.test.ts`),
  https://github.com/kamp-us/tea-fabrika/pull/2945 (plan only so far: it adds `Answer.revoke` to `AccessGrant.ts` and
  a new T13 at the end of this same test file).

### Settled notes searched

`rg -il` over `.kalfa/decisions`, `.kalfa/patterns`, `.kalfa/glossary`, `.kalfa/runbooks` for "proof key",
"readProof", "static member"; then "type-level", "types law", "mapped type". Hits read:

- `.kalfa/patterns/effect-services-and-layers.md`: no static member on a service class (line 37). So a static on
  `AccessGrants` is already against the pattern, but nothing checks it (see Findings): the walk is the first check.
- `.kalfa/patterns/a-law-watches-calls-with-a-recorder.md`: about run-time laws, nothing on type laws.
- Decision 0057 (a proof is checked by its object) and 0104 (the proof carries the allowed actions) are why a proof
  is `{ object, actions }`, the shape the walk looks for. Unchanged.

No note rules on how a type law walks a module. Calls below are the code's own pick.

## How others do it

- **Elm: the module's exposing list is the whole surface.** An opaque type's insides are not exported, and nothing a
  module exports can be reached into further except by what it exposes
  (https://package.elm-lang.org/help/design-guidelines, "opaque types"). TypeScript has no such wall: a class's
  statics and a function's properties are surface too. 2919 pinned the exposing list; this ticket checks one step
  further down, by shape.
- **Erlang/OTP: a capability is handed over, never read back.** A `make_ref()` reference cannot be built from data,
  only passed (https://www.erlang.org/doc/system/data_types.html, "Reference"). Same aim: the key reaches only the app
  that made it.
- **TypeScript's own tools for this.** `expect-type`'s `toEqualTypeOf<never>()` (already used in T7). A walk with a
  depth counter is the usual way to keep a recursive conditional type finite, for example type-fest's `Paths` and its
  `maxRecursionDepth` option (https://github.com/sindresorhus/type-fest/blob/main/source/paths.d.ts, read from
  memory: type-fest is not installed here). `0 extends 1 & T` is the usual test for `any` (type-fest's `IsAny`).
  `infer` on a function with several call signatures reads only the last one (TypeScript handbook, "Conditional
  Types", inferring within conditional types).
- **Effect** has no sealed key (2888's reading still holds), so the fix stays "never hand the key out", and the law
  checks that no exported path hands it out.

## The options weighed

1. **Pin every class's statics by name, as `Ask`'s are.** Rejected: `Given`, `Asked` and `AccessGrants` carry
   Effect's statics, which change between Effect versions. The ticket rules this out.
2. **Pin only each class's own statics: its keys minus those of a twin built in the test** (a fresh `Schema.Class`, a
   fresh `Context.Service`). Sound and upgrade-safe, since both sides move together, and it catches a new static of
   any shape by name. But it needs a twin per Effect constructor, it misses instance methods and wrapped returns, and
   every harmless new static would need a test edit. Not picked; worth adding later only if the owner wants "any new
   member needs a look" here too.
3. **Walk the module by shape (picked, 80%).** One mechanism for every place: statics, instance members through
   `prototype`, a function's properties, symbol keys, wrapped returns, and the top level that `ProofReaders` covered.
   It names no Effect static. Its weak points are named under "What this plan cannot tell".

## The shape

`kalfa/codehost/src/AccessGrant.types.test.ts` only. A sketch; the builder may rename and reshape inside the file:

```ts
/** True for `any`, which could hold anything: the walk skips it, since every Effect type has some. */
type IsAny<T> = 0 extends 1 & T ? true : false;

/** One step less: `Less[4]` is 3, `Less[0]` is never, which ends the walk. */
type Less = [never, 0, 1, 2, 3];

/** `Path` when `V` is a key whose service a grant reads as a proof: any `Context.Key` whose service is a `Proof`, and not `never` or `any`. */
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

/** The path of one key of a value: its name, or `[symbol]`. */
type Step<Path extends string, K> = K extends string | number ? `${Path}.${K}` : `${Path}.[symbol]`;

/** The paths below `V` where a proof key sits, `D` more steps down: `V` itself, what it returns when called, and each of its keys. */
type PathsBelow<V, Path extends string, D> =
  IsAny<V> extends true
    ? never
    : | KeyHere<V, Path>
      | ([D] extends [never]
          ? never
          : | (V extends (...args: any) => infer R
                ? PathsBelow<R, `${Path}()`, Less[D & number]>
                : never)
            | (V extends object ? Members<V, Path, Less[D & number], keyof V> : never));

// A distributive conditional over the keys, not a mapped type: a mapped type over a tuple such as `ACTIONS` keeps it a
// tuple, and indexing that by `keyof` drags in the array's methods as junk paths.
type Members<V, Path extends string, D, K> = K extends keyof V
  ? PathsBelow<V[K], Step<Path, K>, D>
  : never;

/** Every path in a module to a proof key, four steps below each export. */
type ProofKeyPaths<M> = Members<M, "", 4, keyof M>; // paths start with ".": the builder may trim it
```

Calls, each the code's own pick:

- **What counts as a leak: a `Context.Key` whose service fits `Proof` (90%).** That is what `ask` takes
  (`options.proof: Context.Key<I, Proof>`), and both of `Key`'s parameters are `out`, so `Key<StandInProof, Proof>`
  and a generic reader's `Key<unknown, Proof>` both match. `AccessGrants` is a key too, but its service is
  `{ gives, grant }`, which is no `Proof`, so it is not a hit. A service type of `never` fits every shape and `any`
  fits too, so both are skipped.
- **`any` is skipped, not flagged (80%).** Effect's own types hold `any` (in `pipe` and in variance markers); flagging
  it would make the law depend on Effect's insides, which is what the ticket forbids. A leak typed `any` or
  `unknown` beats any types law; see "What this plan cannot tell".
- **Four steps below each export (75%).** The deepest plant below, an instance method that wraps the key in an
  object, sits at step 4: `AccessGrant.prototype.leak().key`. Four reaches it; three does not. If the typecheck slows
  in a way we notice (see Size), drop that plant's class to "named, not checked" and the depth to 3, and say so.
- **Return types read through `infer R` on `(...args: any) => infer R`** (the same as the standard `ReturnType`),
  so a generic reader `<I>(ask: Ask<I>) => Key<I, Proof>` reads as `Key<unknown, Proof>`, and a parameter type of
  `Ask<unknown>` or anything else does not matter.
- **Keys of every kind, symbols too.** `keyof` of a class's type holds its statics and `prototype`; of a function
  type, its own properties; of `prototype`, the instance's members and getters. `#proof` is never in `keyof`, so the
  walk does not see it (the right answer: no outside code can read it either).
- **`ProofReaders` is deleted**, its comment's job moving to `ProofKeyPaths`'s. T7's plant comment and its `it` title
  say "no export, and no member, static, property or return of one, down to four steps, holds a proof key".

The two T7 lines, a sketch:

```ts
// The walk itself, over fixtures that hang a reader every way the plan names: it finds each, and only those.
expectTypeOf<ProofKeyPaths<Fixtures>>().toEqualTypeOf<
  | ".f()"
  | ".u()"
  | ".o().key"
  | ".h.read()"
  | ".s.key()"
  | ".e.key()"
  | ".v.key()"
  | ".p.key()"
  | ".i.prototype.leak()"
  | ".g.key"
  | ".y.[symbol]()"
>();
expectTypeOf<ProofKeyPaths<LookAlikes>>().toEqualTypeOf<never>();

// The module: no path to a proof key.
expectTypeOf<ProofKeyPaths<typeof AccessGrant>>().toEqualTypeOf<never>();
```

The fixtures are types plus at most a few test-only classes with `declare static` members, so nothing in them runs
when vitest loads the file by path. `Fixtures` and `LookAlikes` are the `## Generators` classes below; a sketch:

```ts
type Reader = <I>(ask: AccessGrant.Ask<I>) => Context.Key<I, AccessGrant.Proof>;

class SchemaFixture extends Schema.Class<SchemaFixture, { readonly brand: unique symbol }>(
  "@kalfa/codehost/test/SchemaFixture",
)({ name: Schema.String }) {
  declare static readonly key: Reader;
}

class ServiceFixture extends Context.Service<ServiceFixture, { readonly name: string }>()(
  "@kalfa/codehost/test/ServiceFixture",
) {
  declare static readonly key: Reader;
}

interface Fixtures {
  f: Reader;
  u: (ask: AccessGrant.Ask<unknown>) => Context.Key<unknown, AccessGrant.Proof>;
  o: <I>(ask: AccessGrant.Ask<I>) => { readonly key: Context.Key<I, AccessGrant.Proof> };
  h: { readonly read: Reader };
  s: { readonly key: Reader; readonly prototype: { readonly name: string } };
  e: typeof SchemaFixture;
  v: typeof ServiceFixture;
  p: ((repository: string) => string) & { readonly key: Reader };
  i: { readonly prototype: { leak: Reader } }; // the builder may make this a real `declare class` instead
  g: { get key(): Context.Key<StandInProof, AccessGrant.Proof> };
  y: { readonly [leak]: Reader };
}

interface LookAlikes {
  a: any; // skipped
  sa: Context.Key<unknown, any>; // skipped: any service
  sn: Context.Key<unknown, never>; // skipped: never service
  w: typeof AccessGrant.AccessGrants; // a key whose service is no proof
  x: typeof NoObject; // the T7 key whose proof has no object
  e: Effect.Effect<AccessGrant.Proof, never, StandInProof>; // what yielding a key gives: the proof, not the key
}
```

(`leak` is a `declare const leak: unique symbol` or a real local `Symbol`.)

## One value traced through

The plant `static key = readProof` added to `Given` in `AccessGrant.ts`.

1. `ProofKeyPaths<typeof AccessGrant>` takes key `"Given"`: `V = typeof Given`, path `".Given"`, 4 steps left.
2. `typeof Given` is not `any`, not a `Context.Key`, and not callable (a class has only a construct signature), so
   the function branch is `never`. It is an object, so the walk takes each key: Effect's statics (`make`, `fields`,
   `annotate`, `pipe`, ...), `prototype`, and `key`.
3. Effect's statics, 3 steps left each: none is a key with a proof-shaped service, and none returns one within three
   more steps. Each gives `never`. `prototype` is a `Given` instance: its fields (`account`, `repository`, `gives`,
   `actions`, `expires`) give `never`.
4. `key`: `V = <I>(ask: Ask<I>) => Context.Key<I, Proof>`, path `".Given.key"`. Not a key itself. Callable:
   `infer R` gives `Context.Key<unknown, Proof>`, path `".Given.key()"`.
5. `KeyHere`: `infer S` gives `Proof`, not `never`, not `any`, fits `Proof`: the path `".Given.key()"`.
6. T7's line reads `expectTypeOf<".Given.key()">().toEqualTypeOf<never>()`: a compile error that names the path.
   Remove the plant and every branch gives `never` again: green.

## Generators

No values are drawn: `tsc` checks types, which have no inputs. The classes below are the fixtures of the walk's own
line, each a place a reader could hang. Each id appears in a plant below.

- **(f)** an export that is a generic reader, `<I>(ask: Ask<I>) => Key<I, Proof>` (the old `ProofReaders` case).
- **(u)** a reader that takes `Ask<unknown>` and returns `Key<unknown, Proof>`.
- **(o)** a function that returns the key wrapped in an object.
- **(h)** an object that holds a reader.
- **(s)** a static on a plain class (`AccessGrant`).
- **(e)** a static on an Effect `Schema.Class` (`Given`, `Asked`): passes through every Effect static and reaches ours.
- **(v)** a static on a `Context.Service` class (`AccessGrants`): a key itself whose service is no proof, so the walk
  must go past it into its members and reach ours.
- **(p)** a property on an exported function (`object`, `exactly`, `ask`, `make`).
- **(i)** an instance method, reached through `prototype`.
- **(g)** a getter.
- **(y)** a symbol key.
- **(n)** the look-alikes that must give `never`: `any`, a key with an `any` or `never` service, `AccessGrants`,
  `NoObject`, and an `Effect` of a proof (what yielding a key gives).

## Laws

| Law                                                                                                                                             | Kind | Generated inputs                                       | Plant (product change that turns it red)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **T7, the walk over fixtures**: `ProofKeyPaths<Fixtures>` is exactly the eleven paths of (f) to (y); `ProofKeyPaths<LookAlikes>` is `never` (n) | type | No: types have no inputs; the fixtures are the classes | None in product code: this line keeps the module line from passing by finding nothing. Seen red by hand on the walk: drop the function branch (f), (u), (o) go missing; drop the symbol case (y) goes missing; drop the `any` guard (n) gives paths; drop the `never` guard (n) gives `.sn`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| **T7, the module**: `ProofKeyPaths<typeof AccessGrant>` is `never`                                                                              | type | No, as above                                           | In `AccessGrant.ts`: (s) `static key = readProof` on `AccessGrant`; (e) the same on `Given`, then on `Asked`; (v) the same on `AccessGrants`; (p) `export const object = Object.assign(<P extends string>(r: P) => ..., { key: readProof })`; (i) a method `leak<I>(ask: Ask<I>) { return readProof(ask); }` on `AccessGrant`; (o) `static parts = <I>(ask: Ask<I>) => ({ key: readProof(ask) })` on `Given`; (u) `static keyFor = (ask: Ask<unknown>): Context.Key<unknown, Proof> => readProof(ask)` on `Asked`; (g) a static getter that hands out the reader, `static get read() { return readProof; }` on `Given`; (i)+(o) a method on `AccessGrant` that returns `{ key: readProof(ask) }`, the step-4 path `.AccessGrant.prototype.leak().key`; (y) `static [Symbol.for("kalfa.proof")] = readProof` on `Given`; (f) retype `exactly` into a reader; (h) `static internals = { read: readProof }` on `AccessGrant`. Each turns the line red and names its path |
| **T7, as on main**: the export-name list, `Ask`'s keys and statics, the `@ts-expect-error` lines                                                | type | No                                                     | As on main (a new export; a public member or static on `Ask`; ...). Unchanged                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Every run-time law of `@kalfa/codehost`                                                                                                         | test | As today                                               | No change: no product line moves                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

Lint, type or test? Type. A lint rule would have to know which values carry a proof key, which is type information
oxlint's own rules do not read; and the check is about one file's exports, which `tsc` already sees whole. A run-time
test cannot call an unknown static to see what it returns.

The builder plants each of (s), (e) on `Given` and on `Asked`, (v), (p), (i), (o), (i)+(o), (u), (g), (y), (f), (h) by hand
once, sees the module line go red with the right path, and undoes it.

## Files

| File                                           | What changes                                                                                                                                                                                                                                                                                      | Product lines expected         |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `kalfa/codehost/src/AccessGrant.types.test.ts` | `ProofReaders` replaced by `IsAny`, `Less`, `KeyHere`, `Step`, `PathsBelow`, `Members`, `ProofKeyPaths`; the fixtures (two small Effect classes, `Fixtures`, `LookAlikes`); in T7 the `ProofReaders` line becomes the three lines above; the plant comment and the `it` title name the new plants | 0 (about +80 / -12 test lines) |

Not changed: `AccessGrant.ts`, `AccessGrant.test-support.ts`, `AccessGrant.test.ts`, `README.md`, `GLOSSARY.md`,
and every other file.

### Overlap

- https://github.com/kamp-us/tea-fabrika/pull/2945 (ticket 2711, revoke) plans T13 at the end of this file and
  `Answer.revoke` in `AccessGrant.ts`. `Answer` is a type-only export, so the walk never sees it. Our edits are the
  helper types near the top and T7's body: a different hunk from an append at the end. If 2945 ever adds a value
  export, the name list (from 2935) needs its edit anyway; the walk needs none.
- https://github.com/kamp-us/tea-fabrika/pull/2942 and https://github.com/kamp-us/tea-fabrika/pull/2924 touch no line
  of this file.
- https://github.com/kamp-us/tea-fabrika/issues/2944 (two laws both named T7) may rename this law. If it lands first,
  this plan's "T7" means the access grant's types law under its new id.

## Size

1. One slice, one pull request, `Closes #2936`: the one file above. About 1 agent hour, most of it the hand plants.
   Before and after the change, run `pnpm exec tsc --noEmit --extendedDiagnostics -p kalfa/codehost` (or the `tsgo`
   the repo's `typecheck` script runs) and put the "Check time" and "Instantiations" of both in the pull request. If
   check time grows by more than about a second, take the depth to 3 and drop the (i)+(o) plant, as the depth call says. Checks: `pnpm format`, `pnpm lint`,
   `nice -n 15 pnpm exec vitest run kalfa/codehost/src/AccessGrant.types.test.ts`,
   `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/codehost`, then the end checks `AGENTS.md` names.

## Glossary

No new domain word. `ProofKeyPaths` is a test-only type name.

## What this plan cannot tell

- **Whether `tsgo` agrees by reading.** The walk relies on `infer` over a generic function giving `unknown` for its
  type parameter, on `Key`'s `out` parameters, and on a distributive conditional over keys. All are long-standing
  TypeScript behavior, but TypeScript 7 is a new compiler. The fixture line is the proof: if any of these differ, it
  goes red.
- **The cost.** Four steps through Effect's types touches many members. The measure in Size decides.
- **Leaks no types law can see.** A reader typed `any` or `unknown`, cast to some other type, set with
  `Object.defineProperty`, or hidden in a call signature that is not the last overload. Each needs someone to hide it
  on purpose, as with 2919's shapes. Deeper than four steps is not walked either.
- **Other ways around the guard.** A static that fills the proof itself (`(ask, proof) =>
  Effect.provideService(readProof(ask), proof)`) returns an `Effect`, not a key, so the walk does not see it. It is a
  different leak from this ticket's ("returns the proof key"). A one-line follow-up check could name it if the lead
  wants; see the questions.

## Open questions

None for the owner. Every call picks how the law does what the ticket's "Done when" says. For the lead:

- Also catch a member that _fills_ the proof (returns an `Effect` with the key provided)? My lean: no, own ticket if
  wanted (70%).
- Option 2 (own statics pinned by name against a twin) on top? My lean: no (75%).

## Findings

- **The pattern cites a lint rule that no longer exists.** `.kalfa/patterns/effect-services-and-layers.md:37-38` says
  "No static member on a service class ... (`fabrika/no-static-layer`, `oxlint-plugins/no-static-layer.ts`)". There is
  no `oxlint-plugins/` folder, `rg -l no-static-layer` outside `node_modules` finds only that pattern and three old
  quest plans, and `.oxlintrc.json` names no such rule. So nothing checks the pattern's rule today; a static on
  `AccessGrants` would pass lint. Either the pattern drops the rule's name or the rule comes back in
  `kalfa/quality/src/oxlint/`. Not fixed here.
