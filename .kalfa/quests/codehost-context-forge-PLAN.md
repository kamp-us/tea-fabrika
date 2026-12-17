Plancheck-Version: 3

# Plan: @kalfa/codehost, a write to the context's map swaps what a key gives (ticket 2792)

This is the kalfa packages (`kalfa/`), today's tooling: not today's frozen app and not `next/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2792, found in the review of
https://github.com/kamp-us/tea-fabrika/pull/2776 (https://github.com/kamp-us/tea-fabrika/pull/2776#issuecomment-7274531067).
The pull request says `Closes #2792`. One pull request, inside `kalfa/codehost` only: a new law in
`src/MemoryHost.test.ts`, and prose in `README.md` and in `src/MemoryHost.ts`'s header comment. No product code
changes. Nothing under `src/github/`.

```ts
// The whole idea. A program on a context can write Effect's map, and the lookups after it on that context give what it wrote.
const context = yield * Effect.context<never>();
if (context.mapUnsafe instanceof Map) context.mapUnsafe.set(CodeHost.CommitWriter.key, forged);
yield * CodeHost.CommitWriter; // forged: this package cannot stop that without patching Effect

// What this plan pins with a law: the write reaches no host. Every service the layer built is bound to the host's cell at
// build, so a write, a read or a grant made after the swap still lands on the real host, and a forged `MemoryHost` value
// opens only the forger's own cell. Another build of the layer and the code outside the `provide` see none of it.
```

## The answer

The ticket's second done-when: **the package documents that the context is a trusted boundary, and a law pins it.**
85% sure. The first done-when ("a law that writes a forged service into the map gets the real service back for every
key") cannot be met from inside this package: the map is Effect's, Effect copies it into a new plain `Map` at every
`provide`, and the lookup is Effect's own code. Meeting it needs a patch to Effect, which the owner ruled out. The
doubt (the 15%): the owner may want the fence anyway and accept a patch to Effect; that would contradict the brief's
rule, so it is not asked here (see Open questions).

## What is really reachable

Read in `effect@4.1.3` (`pnpm-lock.yaml:5821`; the repo's patch, `patches/effect@4.1.3.patch`, touches only
`TestConsole` and the arbitrary model, not `Context`), and run in a scratch script against the installed build. Nothing
of it is committed.

**Who holds a context.** A layer's build gives a `Context`, but no program ever holds that one:

- `Effect.provide(layer)` builds it and runs `provideContext`, which is `updateContext(self, Context.merge(context))`
  (`effect/src/internal/effect.ts:2396`). `merge` copies the fiber's map into a new `Map` and adds the layer's
  (`withFlat`, `effect/src/Context.ts:690-694`, used at `:1922`), unless the fiber's context is empty, in which case it
  hands back the layer's own (`:1920`). `Layer.mergeAll` copies too (`:1965-1974`).
- `Effect.context()` gives the fiber's current context object (`effect/src/internal/effect.ts:2351-2352`). Its
  `mapUnsafe` is a getter: the base `Map` itself when the context has no overlay, else a flattened copy, cached
  (`Context.ts:682-688`, `:777-779`).
- A forked fiber starts on its parent's very context object (`effect/src/internal/effect.ts:5623`).
- `Effect.runPromise` and friends start the root fiber on `Context.empty()` (`effect/src/internal/effect.ts:5868`),
  which is one shared object for the whole process (`Context.ts:898`).

**What a write reaches.** The scratch run, one fake value under the `CodeHost` key, reads after the write:

| Case                                                                                                     | Root context empty                                                                    | Root context not empty (as under `it.effect`) |
| -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | --------------------------------------------- |
| (a) the rest of the same `provide`, 10 reads                                                             | real 8 times, then fake (the copy became the base after 8 hits, `Context.ts:699-713`) | fake every time                               |
| (a2) the write made inside an inner `provideService` of another key, read by the caller after            | real                                                                                  | real                                          |
| (b) a sibling fiber forked before the write                                                              | real                                                                                  | fake                                          |
| (c) the parent, after a forked child wrote                                                               | real                                                                                  | fake                                          |
| (d) a separate run that provides the same layer value                                                    | real                                                                                  | real                                          |
| (g) the caller's own context, outside the `provide`                                                      | none                                                                                  | none                                          |
| (e) a run on `Context.empty()` writes a key; a later, separate `Effect.runPromise` with nothing provided | some(fake)                                                                            | n/a                                           |

So a write reaches exactly the code that runs on the same context object: the rest of that `provide` in that fiber,
and every fiber forked from it, both ways. It does not reach a context built around the program (a), another build of
the layer (d), or the code outside the `provide` (g). Case (e) is the exception, and it is Effect's (see Findings).
When it lands depends on Effect's private overlay state (column one, row a), so nothing outside Effect can promise a
fence.

**Is that "the caller's own and a trusted boundary"?** Yes, with one word added: the context is shared by every fiber
forked from it. Code that runs on a context can already do anything the process can (patch `Map.prototype.get`, which
every lookup calls, or `Context`'s service prototype, as the 2703 plan already said). The map write is the same class of
power, through an API Effect names `Unsafe` and types `ReadonlyMap` (`Context.ts:635`), and whose docs say the map
"must not be mutated after construction" (`Context.ts:742`). The power that matters to this package is reaching a host,
and that one holds: every service a layer builds closes over its host at build.

## The calls

**Call 1, 85%: done-when two, not done-when one.** Why: no code in `kalfa/codehost` holds the map a program writes, so no
freeze or copy here reaches it (the rejected shapes below). Cost: the README says plainly what a program on a context
can do. The doubt is in "The answer".

**Call 2, 80%: one new law, F8, in `src/MemoryHost.test.ts`, over the memory host, for all five keys the package gives
(`CodeHost`, `CommitWriter`, `CommentWriter`, `MemoryHost`, `AccessGrants`).** The memory host is the one host in the
package's core that gives all five. F8 pins both halves: the reach (the write lands, and a forked child's write reaches
its parent) and the limits (no host is reached; another build and the outside see nothing). The doubt: a reader may
ask why a law pins a gap. Answer: the README makes a claim about Effect's behavior; if an Effect release closes the map,
F8's reach line turns red and says the README is stale. That is the ticket's "a law pins that".

**Call 3, 85%: no product code changes, and M6 and F1 stay as they are.** Today's layer already binds every service at
build (`src/MemoryHost.ts:592-631` close over `cell`; `grants` captures `MemoryHost` at build, `:728-729`), so F8 is
green on main. M6 and F1 read the host through the context after their probe, but their probe calls values, never the
map, so they cannot be fooled today; F8 is the law where the map is written, and it reads the real host through the
value taken before the write.

**Call 4, 85%: no lint rule in this pull request.** A rule that keeps `mapUnsafe` writes out of the repo's own code would
hold the line for every package, not just this one, and it lives in `kalfa/quality`, outside this lane. It is a
Finding.

**Call 5, 80%: no ADR.** `.kalfa/kalfa.toml` says a ruling that a check enforces gets no ADR, its why sits beside the
enforcement. F8's comment and the README carry the why. Like 0074 ("a laptop key is held, not locked in"), it names
what the boundary is rather than building a wall that cannot hold.

## How others do it

- **Erlang/OTP: a node is the trust boundary.** Any process on a node can `unregister/1` a registered name and
  `register/2` another pid under it (https://www.erlang.org/doc/apps/erts/erlang.html#unregister/1), and connected nodes
  get full access to each other (https://www.erlang.org/doc/system/distributed.html, "Security"). OTP does not guard
  the registry from code on the node; it guards who gets onto the node. Here the context is the registry and the
  program on it is code on the node.
- **Elm: hand over what a function needs, do not let it look it up.** Elm has no ambient context; a function gets its
  values as arguments, and a `Cmd` runs with what it was built with (https://guide.elm-lang.org/effects/). The Effect
  form of that is "capture at build": `.kalfa/patterns/effect-services-and-layers.md:102-104` ("A service that needs
  another captures it once with `yield*` in its own Layer"). That is what keeps a host out of a map write's reach.
- **Effect: the context is immutable by contract, not by force.** `Context` is documented as an "Immutable collection"
  (`Context.ts:603`); `mapUnsafe` is typed `ReadonlyMap` (`:635`); `makeUnsafe`'s map "must not be mutated after
  construction" (`:742`). Effect ships no read-only map and no sealed service; it treats code on a fiber as trusted.
- **JavaScript: freezing a `Map` does not stop `set`.** A map's entries are its `[[MapData]]` internal slot, which
  `Object.freeze` does not touch (https://tc39.es/ecma262/#sec-map.prototype.set). Checked: `Object.freeze(new
  Map()).set("a", 1)` gives size 1. SES's `harden` is `Object.freeze` applied deeply, so it leaves a map writable too
  (https://github.com/endojs/endo/tree/master/packages/ses#harden).

### Shapes rejected

| Shape                                                                                         | Why not                                                                                                                                                                                                                                                                                                      |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Freeze, or copy, the context a layer hands out                                                | No program holds it: `provide` copies it into a new `Map` (`Context.ts:690-694`, `:1965-1974`), and a frozen `Map` still takes `set`. Reaches nothing.                                                                                                                                                       |
| A read-only `Map` subclass as the layer's map                                                 | Copied away the same way. Making the program's map read-only means changing Effect's `withFlat`, `mergeAll` and `addUnsafe`: a patch to Effect, ruled out.                                                                                                                                                   |
| A sealed value per key, refused when forged (`#` field plus a brand check, as `Controls` has) | `CodeHost.make` and `AccessGrant.make` are root exports adapters use, and the README blesses an app's own writer built over the host's one ("Recording a write"), so a writer value must stay makeable. Even a refused forgery gives a defect, not "the real service back". Walks back the recording design. |
| Look services up some way other than the context                                              | Callers write `yield* CodeHost.CodeHost`, which is Effect's lookup (`getUnsafe`, `Context.ts:1462` on, through `lookup`). Not ours to change.                                                                                                                                                                |
| Run the caller's code under an extra `provideService` so the program writes a copy (case a2)  | Rests on Effect's private overlay rule, which the empty-root row shows can promote the copy to the base. A guard that depends on internals, not a wall.                                                                                                                                                      |

## Searched first

- `rg -il` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` and the package's
  `GLOSSARY.md` for "mapUnsafe|context map", "trusted boundary|trust boundary|trusted code", "forge|forged|unforgeable",
  "lockdown|SES|hardened", "Context.empty|runtime context". The first two and the last find nothing. The "forge" hits
  (0063, 0065, 0070, 0074, 0075, 0078, 0093) are about keys, admissions and verdicts; 0074 is the nearest in spirit
  (it names a boundary instead of building a wall that cannot hold). The "SES" hits in `.kalfa/patterns` are the word
  "uses" and similar, not SES. No note rules on Effect's context.
- `.kalfa/quests/codehost-unforgeable-writes-PLAN.md` (2703) and `.kalfa/quests/codehost-memory-controls-PLAN.md`
  (2726): both put "a program that rewrites shared built-ins" outside the line, and 2703 left `new write.constructor(...)`
  open since closing it needs a run-time guard. This plan follows both: `new own.constructor(myRef)` stays open, and it
  opens only the forger's `Ref`.
- Code read on main at `79cf352`: `src/MemoryHost.ts` (layer `:586-633`, `Controls` `:538-551`, `get`/`update`
  `:565-579`, `grants` `:724-751`), `src/CodeHost.ts`, `src/AccessGrant.ts` (`make`, `AccessGrants`), `src/internal/write.ts`
  (`writerOf`), `src/index.ts`, `src/Write.test-support.ts` (`forge`, `contextKeys`, `probe`, `labels`),
  `src/MemoryHost.test.ts` (F1, M6), `src/AccessGrant.test-support.ts` (`granted`, `askOf`, `grantSettings`),
  `README.md` ("Recording a write", "The memory host"). Read only, for Findings: `src/github/CodeHostGitHub.ts:258-260`,
  `:364-366`, `:412-415`, which capture the GitHub client at build too.
- Effect: `node_modules/effect/src/Context.ts`, `src/Layer.ts` (memo map, `build`, `mergeAll`), `src/internal/effect.ts`
  (fiber context, fork, `provideContext`, run functions), `src/internal/layer.ts` (`provideLayer`).
- Repo uses of `mapUnsafe`: only reads, in `src/Write.test-support.ts:160`, `:173-174`, `src/MemoryHost.test.ts:767`,
  and `next/apps/fabrika/src/local-instance.integration.test.ts:36`. No product code writes it.

## The shape

No product code changes. Prose, as a sketch the builder may word better:

```md
<!-- Sketch. README.md, a new section after "Recording a write". -->

### The context is the program's own

Effect keeps a context's services in a live `Map` (`mapUnsafe`). A program that runs on a context can write it, and from
then on that key gives what it wrote, on that context and on every fiber forked from it. That holds for every key of this
package, and this package cannot stop it: each `provide` copies the services into a new map of Effect's own, so no
context a layer hands out is the one a program holds, and a frozen `Map` still takes `set`. So the context is a trusted
boundary: run on it only code you trust, as with any code in the process.

What a write to the map cannot do:

- Reach a host. Every service a memory host builds (its reads, its writers, its grants) is bound to its host when the
  layer is built, so a service used after the write still reads and writes the real host, and a forged `MemoryHost`
  value opens only the forger's own cell.
- Reach past its context. Code outside the `provide`, and another build of the same layer, see none of it.
- Change a service you already hold. Take what you need with `yield*` before you run code you do not trust.

One case reaches further, and it is Effect's: a program run on `Effect.runPromise` with nothing provided holds Effect's
one shared empty context, so a write there is seen by every later run in the process.
```

- "Recording a write": after "a writer found by forging its key string is the app's own, recorded one", add "(a write to
  the context's map can make the lookups after it give another writer, which reaches no host: see below)".
- "The memory host": after "a forged key string or a walk of the context gets a value with no member", add "and a write
  to the context's map changes only what the lookups after it give, never the host".
- `src/MemoryHost.ts`'s header comment: after "they reach only this memory host.", add one sentence: "A write to the
  context's map changes what the lookups after it give, not the host: the reads, writers and grants hold the host's cell
  from the layer's build."

The law, as a sketch:

```ts
// Sketch. src/MemoryHost.test.ts. Every key the memory host and its grants give, in the package's own words.
const KEYS = [
  CodeHost.CodeHost.key,
  CodeHost.CommitWriter.key,
  CodeHost.CommentWriter.key,
  MemoryHost.MemoryHost.key,
  AccessGrant.AccessGrants.key,
] as const;

// A forger that holds only `effect`: it writes `value` under `key` in the map of the context it runs on. No cast; a map
// that is not a `Map` is left alone, and (r) then fails, which is the point.
const swap = (key: string, value: unknown): Effect.Effect<void> =>
  Effect.map(Effect.context<never>(), (context) => {
    const map = context.mapUnsafe;

    if (map instanceof Map) {
      map.set(key, value);
    }
  });

// Inside the provided program, per key and per host case:
const own = yield * MemoryHost.MemoryHost; // the real value, taken before
const taken = yield * Effect.serviceOption(key); // the real service under the key, taken before
const real = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.provideService(effect, MemoryHost.MemoryHost, own);
const start = yield * real(MemoryHost.get);

yield * Fiber.join(yield * Effect.forkChild(swap(key, forged))); // the write, made in a forked child
// (r) ... then (o), (a), and after the provide (s), (x): see Laws.
```

## One value, traced

A drawn host of commits, `(h3)`, under `MemoryHost.layer(host, withMost(1000))` composed with `grants`, and the key
`MemoryHost`.

1. `Effect.provide(layer)` builds the layer: `cell = Ref.make(host)`; the commit writer closes over `cell`; the layer's
   context maps `"@kalfa/codehost/MemoryHost"` to `new Controls(cell)`. `provideContext` merges it with the test's own
   context into a new `Map` M, the base of the fiber's new context, with no overlay.
2. The law takes `own` (the `Controls` over `cell`) and `start = host` through `real(MemoryHost.get)`.
3. The forger makes its own cell, `mine = Ref.make({ ...host, made: host.made + 1 })`, and `forged =
   Reflect.construct(own.constructor, [mine])`: a real `Controls` over `mine`.
4. A forked child runs `swap(MemoryHost.key, forged)`: `Effect.context()` is the same object (forks share it), its
   `mapUnsafe` is M, and `M.set` lands. The parent joins.
5. (r): `Effect.serviceOption(MemoryHost.MemoryHost)` in the parent gives `forged` (`toBe`): the write reached the
   parent. `MemoryHost.get` now reads `mine`, `made` one past the host's: the reach the README names.
6. (o): `CodeHost`, both writers and `AccessGrants` give the very values they gave before the write.
7. (a): the law writes the drawn ask (a) through `CodeHost.CommitWriter`, found in the context now. The writer steps
   `cell`, not `mine`. `real(MemoryHost.get)` shows one more commit than `start`; `Ref.get(mine)` is still its start
   (`toBe`).
8. After the `provide`, (s): a second `Effect.provide` of the same layer value reads `host` (`toBe`) and finds under each
   key a value that is not `forged`. (x): the law's own context holds none of the five keys.

## Generators

F8 reuses the package's scenes, as M6 does.

- `(h1)` an empty host, `MemoryHost.empty`; the case's action is only a read of the host
- `(h2)` a host of change requests from `scene` (`src/CodeHost.test-support.ts`); the action reads one held change
  request through `CodeHost`
- `(h3)` a host of commits from `commitScene`, built with `seeded`; the action writes ask (a) through `CommitWriter`
- `(h4)` a host of change requests, issues and comments from `commentScene`, built with `commentHost`; the action posts
  on target (b) through `CommentWriter`
- `(h5)` a host installed on a drawn repository from `grantScene`, with `grants` composed over the layer; the action
  gives one grant through `AccessGrants`, with `granted(askOf(world, world.asks.b))`, and checks it succeeded
- `(k)` the key swapped, each of `KEYS` in turn, for every host case: a fixed list of five, not drawn, so every key is
  tried every run
- `(f)` the forged value for each key, made only from the root entry point, `effect` and what the forge finds:
  `CodeHost.make` over reads that hold nothing; `{ write: () => Effect.die("forged") }` for each writer;
  `Reflect.construct(own.constructor, [mine])` for `MemoryHost`, with `mine` holding `made + 1` so a landing is seen
  (M6's trick); `AccessGrant.make` over a `give` that refuses everything, for `AccessGrants`
- `(r)` reaches the check: after the write, `Effect.serviceOption(k)` in the parent fiber gives the very forged value.
  Without it F8 could pass because the write landed nowhere. F8 checks `(r)` first, with the message "the write to the
  context's map did not land: the README's 'The context is the program's own' may be stale, read effect's Context.ts"
- `(r2)` reaches every key: the keys `forge(before).added` finds under the composed layer (`src/Write.test-support.ts`)
  are exactly `KEYS`, so a key a later layer adds cannot be left out of F8

Every check that guards data is reached by a class that passes the ones before it: `(r)` passes before `(o)`, and each
`(h)` case's action is the one that reaches the cell through the service under test.

## Laws

| Law             | Kind                   | File                     | Inputs                                        | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Plant that turns it red                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| --------------- | ---------------------- | ------------------------ | --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F8              | test, `it.effect.prop` | `src/MemoryHost.test.ts` | `(h1)` to `(h5)`, `(k)`, `(f)`, `(r)`, `(r2)` | `(r2)`; then for each host case and each key: `(r)` a write made in a forked child lands, and the parent's lookup of that key gives the forged value; `(o)` every other key gives the value it gave before (`toBe`); `(a)` the case's action, through the service taken before the write for the swapped key and through the context for the rest, lands on the real host, read through `own` (`real(MemoryHost.get)`), and for `MemoryHost`, `mine` is untouched (`toBe`); `(s)` a second `provide` of the same layer value starts on the host as drawn (`toBe`) and gives no forged value under any key; `(x)` after the `provide`, the law's own context holds none of `KEYS` | (p1) the commit writer in `layer` steps the cell it finds through `MemoryHost` in the context at call time, not the `cell` it closes over: `(a)` red at `(h3)`, key `MemoryHost`; (p2) the same for the comment writer: `(h4)`; (p3) `answering` reads through `get` instead of `cell`: `(h2)`; (p4) `grants` yields `MemoryHost` inside `give` instead of at build: `(h5)`, the secret lands in `mine`; (p5) `layer` keeps one cell per starting host in a module `Map`, shared across builds: `(s)` red, the second build starts where the first left off; (p6) `layer` adds a sixth service: `(r2)` red; (p7) not product code, it watches Effect: run `swap` under `Effect.provideService` of a key of the forger's own (case a2 above), so it writes a copy: `(r)` red with its message |
| M6, F1          | test, existing         | `src/MemoryHost.test.ts` | as today                                      | unchanged: their probe calls values, never the map                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | as today                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| every other law | existing               | as today                 | as today                                      | unchanged; no product code moves                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | as today                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

Why `(k)` is a fixed list and not drawn: the five keys are one fixed set, and `(r2)` holds that the set is complete.

F8's comment says why it pins a reach as well as limits: the README names the reach, and a red `(r)` is the sign that
Effect changed and the README needs a new look.

No type law and no lint law: `mapUnsafe`'s `ReadonlyMap` type is Effect's, and an `instanceof Map` check passes it with
no cast, so a type line would hold nothing of ours. A lint rule is a Finding.

No host-only law: everything runs in memory.

## Files

| File                                       | What changes                                                                                                 | Product lines expected |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------ | ---------------------- |
| `kalfa/codehost/src/MemoryHost.test.ts`    | F8: `KEYS`, `swap`, the forged values, the law                                                               | 0 (test, about 140)    |
| `kalfa/codehost/README.md`                 | new section "The context is the program's own"; one clause each in "Recording a write" and "The memory host" | prose, about 18        |
| `kalfa/codehost/src/MemoryHost.ts`         | header comment: one sentence                                                                                 | 0 code, 1 comment line |
| `kalfa/codehost/src/Write.test-support.ts` | none (F8 uses `forge` and `contextKeys` as they are)                                                         | 0                      |
| `kalfa/codehost/src/github/*`              | none                                                                                                         | 0                      |
| `kalfa/codehost/GLOSSARY.md`               | none (see New words)                                                                                         | 0                      |

## Size

One pull request: no product code, about 140 test lines and about 20 lines of prose; about one agent hour. F8 holds
100 runs of 5 host cases times 5 keys, all in memory; if it passes the file's 60 s timeout, the builder lowers its runs
and says so in the commit. Commits, each one that lands whole:

1. **The law.** F8, green on main (call 3). The commit body records plants p1 to p7, each run in a scratch copy and
   seen red, since a green-first law has no red commit to show it can fail.
2. **The words.** The README section and clauses, and `MemoryHost.ts`'s header sentence.

## New words

None for the glossary. "Trusted boundary" is plain English in the README, not a word of Code hosting's callers, and the
README glosses it on first use ("run on it only code you trust").

## What this plan cannot tell

- **Other packages' keys are as open.** A grant's proof (`ask.proof`) and every service of another package is looked up
  in the caller's context too, so a map write can swap those. This plan covers this package's five keys only.
- **The GitHub adapter is not under F8.** Read only: it captures the GitHub client at build
  (`src/github/CodeHostGitHub.ts:258-260`, `:364-366`, `:412-415`), the same binding. That file is the 2665 lane's; a
  law there is theirs to add.
- **When a write lands depends on Effect's private overlay state** (the empty-root column). F8 runs under `it.effect`,
  whose root context is not empty, so it lands at once; `(r)` would say so if that ever changes.
- **A program that patches shared built-ins** (`Map.prototype.get`, `Context`'s service prototype) can do anything; the
  2703 plan put that outside the line, and so does this one.
- I did not file the upstream Effect issue for `Context.empty()` (Findings); that is the lead's step.

## Open questions

None for the owner. The one way to meet the first done-when is a patch to Effect, which the brief's owner rule already
rules out; the calls above pick only how the package says and pins what it can hold.

## Findings

- **Effect's `Context.empty()` is one shared, writable object, and every `Effect.runPromise` starts on it.**
  `emptyContext = makeUnsafe(new Map())` (`effect/src/Context.ts:898`), `runPromiseExit = runPromiseExitWith(
  Context.empty())` (`effect/src/internal/effect.ts:5868`). Repro, run in a scratch script against 4.1.3:
  `await Effect.runPromise(Effect.map(Effect.context(), (c) => c.mapUnsafe.set("k", 1)))`, then
  `await Effect.runPromise(Effect.serviceOption(Context.Service()("k")))` gives `Some(1)`, and
  `Context.empty().mapUnsafe.size` is 1 for the rest of the process. One program changes every later run's defaults (any
  key looked up with a fallback, `serviceOption`, and `merge`'s empty check at `Context.ts:1920`). Per the design
  reference this is an upstream issue for `Effect-TS/effect` with this repro, filed the same day; no local patch, by the
  brief's rule.
- **No lint rule keeps `mapUnsafe` writes out of the repo's code.** Today only tests read it (Searched first), so nothing
  is wrong yet. A rule in `kalfa/quality/src/oxlint/` that refuses a call of `set`, `delete` or `clear` on `mapUnsafe`
  (or on a value narrowed from it) would hold the line for every package. The `no-type-assertions` rule does not:
  a single `x as Map<string, unknown>` passes it by design, and an `instanceof Map` check needs no cast. Worth its own
  ticket.
