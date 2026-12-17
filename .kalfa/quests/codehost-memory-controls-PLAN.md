Plancheck-Version: 3

# Plan: @kalfa/codehost, the memory host's controls cannot be reached by a forged key (ticket 2726)

This is the kalfa packages (`kalfa/`), today's tooling: not today's frozen app and not `next/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2726, found while planning
https://github.com/kamp-us/tea-fabrika/issues/2703 (https://github.com/kamp-us/tea-fabrika/pull/2714). The pull
request says `Closes #2726`. One pull request, inside `kalfa/codehost` only: `src/MemoryHost.ts` and its README
section in product code, plus the tests that call the controls.

```ts
// The whole idea, a sketch. The memory host's cell sits in a `#` field of the service's value. Only `get` and
// `update`, two functions of `/memory`, open it, through a reader a static block hands to a `let` the file never
// exports. A forger still gets the value by its key string, or by walking the context, but it has nothing to call.
const forged = yield* Effect.serviceOption(Mine); // Mine keyed "@kalfa/codehost/MemoryHost": Some(the very value)
Reflect.ownKeys(forged.value); // []: no `get`, no `update`, no cell
keyof MemoryHost.MemoryHost["Service"]; // never

// A test that holds `/memory` reads and steps the host as before, through module functions:
const host = yield* MemoryHost.get; // Effect<Host, never, MemoryHost>
yield* MemoryHost.update((now) => MemoryHost.add(now, changeRequest)); // Effect<void, BadHost, MemoryHost>
```

## The calls

**Call 1, 85%: the `MemoryHost` service's value is a class, `Controls`, that holds the host's `Ref` in a `#cell`
field and has no other member. `get` and `update` leave the value and become functions of `/memory`
(`MemoryHost.get`, `MemoryHost.update(step)`). A static block in `Controls` hands its reader to a module `let`,
`open`, which the file never exports.** This is the shape 2703 used for the writes, now in
`src/internal/write.ts:118-196` (`#ask` and `static { commitAskOf = ... }`). Why: a `#` field is the one JS slot no
reflection reaches, and a class with a `#` field is nominal in TypeScript, so no object literal is one. A program
that holds only the root entry point cannot import `get` or `update`, so the value it forged its way to opens
nothing. Cost: about 35 product lines in `MemoryHost.ts`, and every test call site moves from `controls.get` to
`MemoryHost.get` (mechanical, about 45 test lines). Doubt (the 15%): the call sites read a little differently, and a
reviewer may ask why the static block is in a second file now; the answer is that it is the same tool for the same
problem, the precedent is in this package.

**Call 2, 80%: `Controls` is not exported, as a value or as a type.** No caller builds one: the layer builds it.
`MemoryHost["Service"]` names it where a type is needed. Exporting the value would add a name to K3's list and hand a
`/memory` importer a constructor it has no use for. The doubt: a future caller may want to name the type; adding
`export type` then is one line.

**Call 3, 85%: the names stay `get` and `update`.** They are today's member names, so the README's words and every
reader's habit carry over, and they are Effect's own `Ref` words. As module functions they read `MemoryHost.get` and
`MemoryHost.update(step)`, the same way Effect's test controls read `TestClock.adjust` (below).

**Call 4, 85%: the `grants` layer captures the value at build and runs `get` and `update` with
`Effect.provideService(MemoryHost, controls)`.** So the one rule for a step (a failed step changes nothing) lives in
`update` alone, and `open` is read in exactly two places. Today `grants` yields `MemoryHost` at build and calls the
value's methods inside `give`, because `give` runs in the caller's context, which may not hold `MemoryHost`; the new
shape keeps that.

**Call 5, 95%: not the README-only fallback.** The brief and the owner's rule ("make invalid states
unrepresentable") prefer a closed value over a sentence. The fallback stays in the README only as the honest line
about `/memory` itself (see "What this plan cannot tell").

**Call 6, 85%: this plan edits about 6 lines of `src/github/CodeHostGitHub.test.ts`, and builds after
https://github.com/kamp-us/tea-fabrika/pull/2762 lands.** That test file reads the memory host in F6
(`:850-858`) and F7 (`:1106-1118`) through `controls.get`, so it must move to `MemoryHost.get`. It is test code, not
the GitHub product code the 2665 lane owns. PR 2762 rewrites the very F7 hunk (its diff removes and re-adds
`controls.get` at `:1092` onward), so building on top of 2762 gives one clean change instead of a conflict. The 2665
lane (https://github.com/kamp-us/tea-fabrika/pull/2765, plan only so far) lists F6 and F7 as changed too; whichever of
2726 and 2665 lands second swaps any new `controls.get` for `MemoryHost.get`, a one-word rebase. No edit to
`src/internal/write.ts`, and none to any `src/github/*.ts` product file.

## How others do it

- **Elm: an opaque type.** A module exports a type and not its constructor, so only that module can make or open
  one (https://package.elm-lang.org/help/design-guidelines, "opaque types"). Here `/memory` is the module and the
  root entry point is "outside": the root can hold a `Controls` value (it finds it in the context) but has no
  function that opens it.
- **Erlang/OTP: you use only what you were handed.** A pid or a `make_ref()` reference cannot be built from data
  (https://www.erlang.org/doc/system/data_types.html, "Reference"). A service key is a string, so in Effect it is
  data and forgeable; the value behind it must carry the power, and the power must need a function the forger was
  not handed.
- **Effect: test controls are module functions over a service.** Effect 4.1.3's own `TestClock` gives
  `TestClock.adjust(duration)` and `TestClock.setTime(ts)` as functions that read the service and call it
  (`node_modules/effect/src/testing/TestClock.ts:608-686`, `testClockWith` and `adjust`). That is the call shape
  this plan takes. Effect leaves the methods public on the value too, since it does not guard against a forger;
  Effect ships no sealed or private service (`node_modules/effect/src/Context.ts`: a service is keyed by its string,
  `:72`, `:262`, and looked up by it, `:699-704`). So the closing is ours.
- **JavaScript: `#` fields and static blocks.** A private field is unreachable by `Object.keys`, `Reflect.ownKeys`,
  `getOwnPropertySymbols` or a `Proxy`
  (https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Classes/Private_properties). The TC39 static
  block proposal gives this exact use as its example, `let getX; class C { #x; static { getX = (obj) => obj.#x; } }`
  (https://github.com/tc39/proposal-class-static-block). `tsconfig.base.json` targets ES2023 and the package sets
  `erasableSyntaxOnly`; both are plain JavaScript, and `src/internal/write.ts` already passes lint with them.

### The forge paths

| #   | Path                                                                                                                       | Today                                     | After                                                                                                                           |
| --- | -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Declare `Context.Service<Mine, ...>()("@kalfa/codehost/MemoryHost")` and `yield*` it (Effect keys a service by its string) | the controls, `get` and `update` callable | a `Controls` with no own key and a prototype of only `constructor`                                                              |
| 2   | No key: `Effect.context<never>()` and walk `mapUnsafe`                                                                     | same as 1                                 | same as 1                                                                                                                       |
| 3   | `value.constructor`'s statics, or `new value.constructor(ref)`                                                             | (not a class today)                       | no static but a class's own `length`, `name`, `prototype`; a new `Controls` over the forger's own `Ref` reaches only that `Ref` |

Path 2 is why hiding the key (a random string, a symbol) cannot work: the context lists every value it holds. Only
the value itself can be closed.

## Searched first

- `rg -il` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` for "forge|forged",
  "static block|#private|private field|unforgeable|capabilit", and "test control|memory host|in-memory|test
  double|stand-in". The "forge" hits (0063, 0065, 0070, 0074, 0075, 0078, 0093) are about keys, admissions and
  verdicts, not this. "capabilit" hits 0044 and `GLOSSARY-MAP.md:253`, where "capability" is an Identity word, so
  this plan does not use it as a name. No note rules on test controls.
- `.kalfa/patterns/effect-services-and-layers.md` (a `next/` pattern, read as guidance): a service is a
  `Context.Service` with its type written out, and no static member on a service class. Call 1 keeps both: the
  static block sits on `Controls`, the value class, not on `MemoryHost`.
- `.kalfa/quests/codehost-unforgeable-writes-PLAN.md` (2703): the same problem for the writers, its forge table,
  its rejected shapes (a WeakMap gives no nominal type; a key-hiding fix fails path 2), and its "cannot tell" list.
  This plan follows it and does not reopen it.
- Code read on main at `0b1d5b5`: `src/MemoryHost.ts` (the service at `:542-548`, the layer at `:555-614`, `grants`
  at `:705-731`), `src/internal/write.ts`, `src/CodeHost.ts`, `src/index.ts`, `src/Write.test-support.ts`
  (`reachable`, `labels`, `probe`, `forge`), `src/MemoryHost.test.ts` (M1 to M5, F1), `src/Package.test.ts` (K3),
  `src/CodeHost.types.test.ts` (T4, T7), `src/Write.test.ts`, `src/github/CodeHostGitHub.test.ts` (F6, F7), and
  `README.md` ("The memory host").
- Users of the controls: `rg "codehost/memory"` finds only this package and an old plan. Inside the package,
  `controls.get`/`controls.update` or `MemoryHost.MemoryHost.use(...)` appear in `MemoryHost.ts`,
  `MemoryHost.test.ts` (39 lines), `Write.test.ts` (2), `CodeHostGitHub.test.ts` (6). No other package changes.
- Effect is `effect@4.1.3` with the repo's patch (`pnpm-lock.yaml:5809`); the patch does not touch `Context` or
  `TestClock`. `node_modules/effect/AGENTS.md` read for services.
- Open work beside this: PR 2762 (ticket 2741) touches `internal/write.ts`, `Write.ts`, `Write.test.ts`,
  `CodeHostGitHub.test.ts` and two README hunks (`:79`, `:124`), none in "The memory host". PR 2765 (ticket 2665) is
  a plan that says it leaves `MemoryHost.ts` alone.

## The shape

```ts
// Sketch. src/MemoryHost.ts, the service and its two functions. Everything else in the file stays.

// The reader of a value's cell. `Controls`'s static block sets it when the class is defined, before any value
// exists; the file never exports it.
let open: (controls: Controls) => Ref.Ref<Host>;

/** The memory host's cell, in a `#` field: no reflection reaches it, and no object literal is one. Not exported. */
class Controls {
  readonly #cell: Ref.Ref<Host>;

  constructor(cell: Ref.Ref<Host>) {
    this.#cell = cell;
  }

  static {
    open = (controls) => controls.#cell;
  }
}

/**
 * The memory host's controls, as a service. Its value holds nothing a program can call: only `get` and `update`
 * open it.
 *
 * @category services
 */
export class MemoryHost extends Context.Service<MemoryHost, Controls>()(
  "@kalfa/codehost/MemoryHost",
) {}

/**
 * Reads the host.
 *
 * @category controls
 */
export const get: Effect.Effect<Host, never, MemoryHost> = MemoryHost.use((controls) =>
  Ref.get(open(controls)),
);

/**
 * Takes one step on the host. A step that fails changes nothing.
 *
 * @category controls
 */
export const update = (
  step: (host: Host) => Result.Result<Host, BadHost>,
): Effect.Effect<void, BadHost, MemoryHost> =>
  MemoryHost.use((controls) =>
    Ref.modify(open(controls), (now): [Result.Result<void, BadHost>, Host] => {
      const next = step(now);

      return Result.isSuccess(next)
        ? [Result.succeed(undefined), next.success]
        : [Result.fail(next.failure), now];
    }).pipe(Effect.flatMap(Effect.fromResult)),
  );
```

```ts
// Sketch. In `layer`: the value is built over the same cell the reads and writers use.
return Context.make(CodeHost.CodeHost, CodeHost.make(reads, settings)).pipe(
  Context.add(CodeHost.CommitWriter, commits),
  Context.add(CodeHost.CommentWriter, comments),
  Context.add(MemoryHost, new Controls(cell)),
);

// In `grants`: captured at build, opened only through `get` and `update`.
const controls = yield * MemoryHost;
const here = Effect.provideService(MemoryHost, controls);
// ... inside give:
const host = yield * here(get);
yield * Effect.orDie(here(update((now) => Result.succeed(handOut(now, secret)))));
```

```ts
// Sketch. A test call site, before and after.
const controls = yield * MemoryHost.MemoryHost; // gone
const before = yield * controls.get; // becomes: yield* MemoryHost.get
MemoryHost.MemoryHost.use((controls) => controls.update(step)); // becomes: MemoryHost.update(step)
```

Rules the build keeps:

- **`open` is a `let` the file never exports,** set in the static block. K3 holds `/memory`'s export list: today's
  names plus `get` and `update`, and no `open` or `Controls`.
- **`Controls` has no public member.** No method, no getter, no public field, no static but what every class has.
- **The service's key string stays `"@kalfa/codehost/MemoryHost"`,** so the existing F1 key list holds as it is.
- **`layer`'s type does not change:** `Layer<CodeHost | CommitWriter | CommentWriter | MemoryHost>` (T4 holds it).
  `grants`'s type does not change: `Layer<AccessGrants, never, MemoryHost>`.
- **The file's header comment and `MemoryHost`'s doc comment drop "a program that forges `MemoryHost`'s key string
  reaches them"** and say the value holds nothing to call; only `get` and `update` of `/memory` open it.

## One value, traced

A test seeds a host with one change request, provides `MemoryHost.layer(host, values)`, and adds a second change
request. A forger runs beside it in the same context, holding only the root entry point and `effect`.

1. Loading `MemoryHost.ts` defines `Controls`; its static block runs and sets `open`. Nothing else can reach `open`.
2. The layer builds: `cell = Ref.make(host)`. Reads and both writers close over `cell`, as today. The context maps
   `"@kalfa/codehost/MemoryHost"` to `new Controls(cell)`; the `Ref` lands in `#cell`.
3. The test runs `MemoryHost.update((now) => MemoryHost.add(now, second))`. `MemoryHost.use` finds the value by its
   key, `open(value)` gives `cell`, `Ref.modify` runs the step: success, so the cell now holds the new host.
4. The test runs `MemoryHost.get`: the same path, `Ref.get(cell)`, gives the host with two change requests.
5. The forger declares `Mine` keyed `"@kalfa/codehost/MemoryHost"` and runs `Effect.serviceOption(Mine)`: it gets
   `Some(value)`, the very `Controls`. `Reflect.ownKeys(value)` is `[]`; the prototype holds `constructor` only; the
   class's own keys are `length`, `name`, `prototype`. It tries `value.update` and `value.get`: both `undefined`.
   `new value.constructor(myRef)` makes a `Controls` over its own `Ref`, which it still cannot open. Walking
   `Effect.context<never>().mapUnsafe` finds the same value and nothing more.
6. The test reads `MemoryHost.get` again: the same host object as in step 4. The forger changed nothing.

## Generators

M6 reuses the package's existing scenes, so every host class those reach is one the forge is tried on.

- `(h1)` an empty host, `MemoryHost.empty`
- `(h2)` a host of change requests, drawn from `scene` (`src/CodeHost.test-support.ts`)
- `(h3)` a host of commits and branches, drawn from `commitScene` and built with `seeded`
- `(h4)` a host of change requests, issues and comments, drawn from `commentScene` and built with `commentHost`
- `(h5)` a host installed on a drawn repository, with `grants` composed over the layer, after one grant was given
  (so `access.handed` holds a secret), drawn from `grantScene`
- `(k1)` a service declared by hand under `"@kalfa/codehost/MemoryHost"`, found with `Effect.serviceOption`
- `(k2)` no key: the value under that key in `Effect.context<never>().mapUnsafe`, found by walking it
- `(s)` the forger's step, handed to every function the probe reaches: `(host) => Result.succeed({ ...host, made:
  host.made + 1 })`. It gives a new object with a new `made` for every host class, so a step that lands is seen by
  `toBe` and by value. (A step like `() => Result.succeed(MemoryHost.empty)` would pass unseen on `(h1)`, which is
  why `(s)` always changes `made`.)
- `(r)` reaches the check: the value `(k1)` and `(k2)` find is `toBe` the value `Effect.serviceOption(
  MemoryHost.MemoryHost)` finds in the same context, and `MemoryHost.get` on it works. Without `(r)` M6 could pass
  because the forge found nothing.

M6 runs `(r)` first and fails with "the forge reaches the memory host's value" when it does not hold.

## Laws

The helpers are the existing ones in `src/Write.test-support.ts` (`labels`, `probe`); no change to that file. The
hand-declared service lives in `MemoryHost.test.ts`, so no shared test file grows.

| Law            | Kind                             | File                                                     | Inputs                                         | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Plant that turns it red                                                                                                                                                                                                                                                                                                                     |
| -------------- | -------------------------------- | -------------------------------------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M6             | test, `it.effect.prop`           | `src/MemoryHost.test.ts`                                 | `(h1)` to `(h5)`, `(k1)`, `(k2)`, `(s)`, `(r)` | over each host class, `(k1)` and `(k2)` reach the very value (`(r)`); its `labels` are exactly `constructor`, `static length`, `static name`, `static prototype`; `probe(value, [s])` and `probe(value, [])` run no Effect (answer `[]`); `MemoryHost.get` before and after is the same object (`toBe`), and its `made` is unchanged                                                                                                                                                                 | (p1) put `get` and `update` back as members of the value, today's main shape (so M6 is red on main); (p2) `Controls` keeps the `Ref` in a public `readonly cell`; (p3) a public `static open(controls)` on `Controls`; (p4) `get` as a getter on `Controls`'s prototype; (p5) `layer` adds the `Ref` itself under the key, not a `Controls` |
| M1, M3, M4, M5 | test, existing                   | `src/MemoryHost.test.ts`                                 | as today                                       | the controls still read and step the host, now through `MemoryHost.get` and `MemoryHost.update`; a failed step changes nothing                                                                                                                                                                                                                                                                                                                                                                       | as today, plus (p6) `update` ignores a step's failure and sets the host anyway (M1's "a step that fails changes nothing" line turns red)                                                                                                                                                                                                    |
| M2             | test, existing                   | `src/MemoryHost.test.ts`                                 | as today                                       | the four shared suites, whose subjects now call `MemoryHost.get` and `MemoryHost.update`, run every law to its end                                                                                                                                                                                                                                                                                                                                                                                   | (p7) `get` reads a fresh `Ref` instead of the layer's cell (every write suite reads back an empty host)                                                                                                                                                                                                                                     |
| T9             | type                             | `src/CodeHost.types.test.ts`                             | none: types are fixed                          | `keyof MemoryHost.MemoryHost["Service"]` is `never`; `@ts-expect-error` an object literal `{ get, update }` as `MemoryHost.MemoryHost["Service"]`; `MemoryHost.get` is `Effect<Host, never, MemoryHost>`; `MemoryHost.update` is `(step: (host: Host) => Result<Host, BadHost>) => Effect<void, BadHost, MemoryHost>`; a program that yields a hand `Mine` keyed `"@kalfa/codehost/MemoryHost"` keeps `Mine` in its requirements over `MemoryHost.layer` (`@ts-expect-error` on `Effect.runPromise`) | (p1); (p8) `Controls` becomes an `interface` with a `cell` field, so the object literal compiles; (p9) `update` typed with `R = never` by a cast                                                                                                                                                                                            |
| K3             | test, existing, one list changed | `src/Package.test.ts`                                    | none: an export list is one fixed value        | `/memory`'s names are today's plus `get` and `update`, with no `open` and no `Controls`                                                                                                                                                                                                                                                                                                                                                                                                              | (p10) `export { open }`; (p11) `export class Controls`                                                                                                                                                                                                                                                                                      |
| F1             | test, existing                   | `src/MemoryHost.test.ts`                                 | as today                                       | unchanged in what it holds; its comment drops "the README says a forged key reaches them", and its `controls.get` reads become `MemoryHost.get`                                                                                                                                                                                                                                                                                                                                                      | as today                                                                                                                                                                                                                                                                                                                                    |
| F4, F6, F7     | test, existing                   | `src/Write.test.ts`, `src/github/CodeHostGitHub.test.ts` | as today                                       | unchanged; only the host read moves to `MemoryHost.get`                                                                                                                                                                                                                                                                                                                                                                                                                                              | as today                                                                                                                                                                                                                                                                                                                                    |

Why T9 and K3 use no generated input: a type and a module's export list are each one fixed thing.

Every other law of the package (C1 to C7, H1 to H10, W1 to W6, N0 to N8, G, J, P, Q, S, V, K1, K2, K4, T1 to T8) runs
unchanged and stays green: they are the proof that nothing a caller of the root writes changed.

No host-only law: everything runs in memory.

## Files

| File                                               | What changes                                                                                                                                                                                                                                                                                            | Product lines expected                   |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `kalfa/codehost/src/MemoryHost.ts`                 | `Controls` with `#cell` and its static block, the `open` `let`, `MemoryHost`'s value type, `get` and `update` as module functions, `layer` adds `new Controls(cell)`, `grants` uses `get`/`update` through `provideService`, header and service doc comments                                            | about 35 (about 15 moved out of `layer`) |
| `kalfa/codehost/README.md`                         | the "Read" example's comment unchanged; "The memory host": `MemoryHost.get` reads the host and `MemoryHost.update(step)` takes one step; the service's value holds nothing a program can call, so a forged key or a walk of the context gets a value with no member; only `/memory`'s functions open it | prose, about 8                           |
| `kalfa/codehost/src/MemoryHost.test.ts`            | M6 (new), the hand service `ForgedControls`; every `controls.get`/`controls.update` and `MemoryHost.MemoryHost.use(...)` becomes `MemoryHost.get`/`MemoryHost.update(...)`; F1's comment                                                                                                                | test, about 70 new and 40 changed        |
| `kalfa/codehost/src/CodeHost.types.test.ts`        | T9 (new)                                                                                                                                                                                                                                                                                                | test, about 30                           |
| `kalfa/codehost/src/Package.test.ts`               | K3: `get`, `update` added to `/memory`'s list; plant comment                                                                                                                                                                                                                                            | test, about 3                            |
| `kalfa/codehost/src/Write.test.ts`                 | two host reads become `MemoryHost.get`                                                                                                                                                                                                                                                                  | test, 2                                  |
| `kalfa/codehost/src/github/CodeHostGitHub.test.ts` | F6 and F7's host reads become `MemoryHost.get` (test only; see call 6)                                                                                                                                                                                                                                  | test, about 6                            |
| `kalfa/codehost/src/internal/write.ts`             | none                                                                                                                                                                                                                                                                                                    | 0                                        |
| `kalfa/codehost/src/github/*.ts` (product)         | none                                                                                                                                                                                                                                                                                                    | 0                                        |
| `kalfa/codehost/GLOSSARY.md`                       | none: `Controls` is not exported and the memory host is a test tool, not a word of Code hosting's callers                                                                                                                                                                                               | 0                                        |

## Size

One pull request: about 35 product lines and about 150 test lines, about one agent hour for laws and build. Built
after PR 2762 lands (call 6). Commits, each one that lands whole:

1. **The laws, red.** M6, T9, and K3's new names. M6 and T9 are red on main by paths 1 and 2 (today's value has
   `get` and `update`); K3 is red because `get` and `update` are not exported yet. In this commit the test call sites
   still use `controls.get`, so nothing else moves.
2. **The build.** `MemoryHost.ts` as above, and every test call site moved to `MemoryHost.get` and
   `MemoryHost.update` in the same commit, since the old members are gone. Every law green.
3. **The README.** "The memory host" paragraph.

## New words

None. `get` and `update` keep today's meaning; `Controls` is an unexported class of the memory host file. No
`GLOSSARY.md` entry, as with 2703's `CommitsAdapter`.

## What this plan cannot tell

- **A program that imports `@kalfa/codehost/memory` holds `get` and `update` and can change any memory host in its
  context.** That is the point of `/memory`: it is the test tool. The ticket's line is "a program that holds only the
  root entry point". No lint rule stops product code importing `/memory` (see Findings).
- **A program that rewrites shared built-ins can still do anything** (patch `Context`'s `use`, or `Ref.get`, before
  this file loads). Closing that takes a hardened realm (SES `lockdown()`), far past this ticket, as 2703 said.
- **A debugger or the V8 inspector can see `#` fields.** No code path in the program can; this plan did not check
  what Node's `util.inspect` prints for a class with only a private field, and nothing depends on it.
- **A relative import from another package into `kalfa/codehost/src/MemoryHost.ts` reaches `get` and `update`,** the
  same wall every entry point file stands on; whether `layer-rules.json` stops it was not checked here.

## Open questions

None for the owner. The calls above pick only how the code does what the ticket and the owner's rule already say.

## Findings

- **No lint rule keeps `@kalfa/codehost/memory` out of product code.** `rg "codehost/memory"` finds only this
  package today, so nothing is wrong yet, but a product file that imported it would hold the memory host's controls
  and the README's promise ("only a test opens them") would rest on review. A `no-restricted-imports` entry that
  allows `@kalfa/codehost/memory` only in `*.test.ts` and `*.test-support.ts` files would hold it. Worth its own
  ticket; not fixed here.
