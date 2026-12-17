# Plan: kalfa/transport builds each hello schema once per app schema, and its JSON codec once (ticket 2754)

This is today's tooling: `kalfa/transport` only, nothing in `next/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2754, so the pull request says `Closes #2754`. Every path is checked
against `origin/main` at `8281319`, which already holds https://github.com/kamp-us/tea-fabrika/pull/2752 (H1 and H4
run the hello alone). Installed: effect 4.1.3 (patched only in `internal/arbitrary/model.js` and `testing/TestConsole`,
so nothing this plan reads), `@effect/vitest` 4.1.3, vitest 5.1.2, Node 26.

**Two calls under 80%, taken as leans:**

- **`cloudflare/internal/held.ts` joins the fix (75%).** It has the same waste: `Held(note)` builds a new `Struct`
  around the app's note schema on every `note` and `save` (`src/cloudflare/Gateway.ts:198,207`). The ticket does not
  name it. It is inside `kalfa/transport`, the fix is the same four lines, and the ticket's done-when says "each
  schema and codec is built once per app schema". The doubt: it is outside H1, H4 and H6, so no number in the PR
  body moves for it.
- **The garbage-collection law (K3) runs in the normal test run (75%).** It turns on `gc` with
  `setFlagsFromString("--expose-gc")` and `runInNewContext("gc")`, as today's `packages/fabrika/src/program/
  program.test.ts:211-249` already does. The doubt: a gc law can be flaky. The builder runs it 20 times in a row
  before committing; if it is ever red on main (before any change), that is a Finding about Effect, and K3 goes to
  the lead before it lands.

```text
The whole idea.
  Today, per connection: Hello.ts builds 5 schemas (HelloValue x2, AnswerValue x2, AnswerCase x1).
           per frame:      jsonRpc.ts builds Schema.fromJsonString(Schema.Unknown) and a parser for it.
           per pair end:   MemorySocket.ts builds a SocketWriteError it may never use.
  A new schema is a new AST, and Effect's compile cache is a WeakMap keyed by AST, so every one misses.
  After:
    Hello.ts and held.ts: Function.memoize from effect, one WeakMap per builder, keyed by the app schema object.
      Same app schema -> the same built schema, so Effect's own caches hit from the second call on.
      An app schema made at run time and dropped -> its entry goes with it (WeakMap), nothing to bound or evict.
    jsonRpc.ts: the JSON text codec and its two parsers are module constants.
    MemorySocket.ts: the SocketWriteError is built only when a write fails.
  Format.ts and connection.ts build no schema per frame: left as they are (below, with proof).
```

## The answer

- **Cache the built schemas with `Function.memoize` from `effect`** (`effect/dist/Function.js:576-585`, `@stability
  stable`). It is a `WeakMap` keyed by object identity, which is exactly the holder the brief asks about, and the
  pattern note says to use what Effect ships (`.kalfa/patterns/effect-reach-for-what-ships.md`).
- **The key is the app schema object** (`H`, `A`, the note codec), not its `ast`. 80% sure. Why below.
- **The JSON codec becomes module constants** in `internal/jsonRpc.ts`. No holder is needed: it never depends on the
  app.
- **The `SocketWriteError` in `MemorySocket.ts` is built only on the failing path** (`Effect.failSync`).
- **Three new laws, K1 to K3**, in one new file `src/Kept.test.ts`: the same app schema gets the same built schema
  (K1), two app schemas never share one (K2), and a schema made at run time is not kept alive (K3). They see the
  built schemas through a recording `Format`, which the package already offers as its swap point.
- **Measure before and after** with Vitest's own per-test time (5 runs each of H1, H4, H6, alone) and a CPU profile
  of H1 (section "Measuring"). Both tables go in the PR body.

## What I read, and what runs today

### The waste, line by line

- `src/Hello.ts:82-94`: `HelloValue(proof)` is a new `Schema.Struct`, `AnswerCase(answer)` a new
  `Schema.TaggedStruct`, and `AnswerValue(answer)` a new `Schema.Union` holding a new `AnswerCase`. Each call is a
  new AST.
- Call sites: `connect` builds `HelloValue` at `:176` and `AnswerValue` at `:184`, per connection. `accept(options)`
  returns a function that builds `HelloValue` at `:235` per frame. `answer(schema)` returns a function that builds
  `AnswerCase` and `AnswerValue` at `:256-258` per reply, and `AnswerCase(schema).make` compiles a new constructor
  each time too (`make` is a lazy getter on each schema object, `effect/dist/internal/schema/make.js:9-16`).
- `src/internal/jsonRpc.ts:76` and `:90`: `Schema.fromJsonString(Schema.Unknown)` per frame, then
  `encodeUnknownResult` or `decodeUnknownResult` on it. `fromJsonString` is `JsonString.pipe(decodeTo(schema, ...))`
  (`effect/dist/Schema.js:6351-6353`): a new AST each time.
- `src/MemorySocket.ts:64`: `end` builds `refused` (a `SocketWriteError`, an `Error` that captures a stack) for each
  of the two ends of every pair, used only when a write hits an end that closed itself.
- `src/cloudflare/internal/held.ts:31-38`: `Held(note)` is a new `Struct` with `Schema.toCodecJson(note)` inside, on
  every `readNote` and `writeNote`.

### Why a new AST costs so much, and why a stable one is cheap (Effect 4.1.3)

- The parser cache: `effect/dist/internal/schema/compilerRegistry.js:6` is `const cache = new WeakMap()`, and
  `resolve(ast)` (`:100-106`) compiles an entry on a miss. `SchemaParser.run(ast)` resolves through it
  (`effect/dist/SchemaParser.js:841-856,1003`).
- The JSON codec: `toCodecJsonAST` is `makeCodecDerivation(...)` (`effect/dist/internal/schema/toCodec.js:16-32`),
  whose `deriveBody` is `memoize`d by owner AST and whose `recur` is `memoizeIdempotent`
  (`effect/dist/SchemaAST.js:2527-2536`). `flip` is memoized too (`SchemaAST.js:2813`).
- So for the same AST, `Schema.toCodecJson(schema)` returns a new small wrapper (`make.js`) around the same derived
  AST, and its parser resolves from the cache. For a new AST, every layer misses and compiles again.

### Format.ts and connection.ts: checked, no schema waste

- `src/Format.ts:72`: `codecFor: (schema) => Schema.toCodecJson(schema)`, called per frame by
  `src/internal/message.ts:128,151`. With a stable input schema this hits every Effect cache above: only the wrapper
  object is new. Once Hello's schemas are stable, every `codecFor` call gets a stable schema. Left as it is (80%).
  Rule for the builder: if the after profile shows `toCodecJson` or `make` under `codecFor` above 2% of H1's
  samples, wrap `codecFor` in `Function.memoize` inside `layerJsonRpc`'s own `Format.of(...)` (a holder per layer,
  never a module holder, since a codec belongs to its format). Below 2%, no change.
- `src/internal/connection.ts`: no schema. It builds a `TextDecoder` per bytes chunk (`:175-176`) and a
  `CloseEvent` per close. Neither is a schema; the decoder is in Findings.
- `src/Transport.ts:35,67`: `send(schema)` and `receive(schema)` per value build an `Effect.fnUntraced` closure,
  no schema. Not this ticket.

### The laws and numbers today

- `src/Connect.test.ts:52-71` (H1), `:142-189` (H4), `:211-224` (H6), all `it.effect.prop` with `SEED`, 300, 300
  and 300 runs (H6: read its own options before measuring). Since 2752, H1 and H4 run `runHello` over
  `helloCases(draw)` (`src/Transport.test-support.ts:1579`).
- Each run of H1 makes 14 connections: the sign-in app (module schemas `Proof`, `SignInAnswer`,
  `Transport.test-support.ts:992,1001`) and 13 `classApp`s (`:1069-1077`), whose proof schema is a new
  `Schema.Struct` per case per run. So H1 itself makes app schemas at run time: those miss any cache on their first
  use, by design, and the gain comes from `SignInAnswer` (every answer), `Proof`, `Challenge` and the JSON codec.
- The ticket's scratch numbers (H1 9.8 to 8.9 s, H4 10.9 to 8.3 s, H6 6.8 to 4.9 s) were taken before 2752 landed,
  when H1 still ran the chain. 2708's plan measured H1 at 7.5 s after 2752's change. Expect a smaller absolute drop
  for H1 and H4 now. The PR reports what the builder measures, not the ticket's numbers.

### Settled notes searched

`rg -il` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` for `memoiz`, `WeakMap`,
`cache`, `compile` and `schema.*once|once per`. No note decides how a schema is cached. The hits that bear on this:

- `.kalfa/patterns/effect-reach-for-what-ships.md`: before a helper, use what Effect ships. `Function.memoize` is it.
- `.kalfa/patterns/doc-comments.md:82-83`: internal code lives in `src/internal/` with `/** @internal */`. This plan
  adds no export to a public module, so it needs no internal file.
- `kalfa/transport/GLOSSARY.md`: the words used here (hello, answer, note, app) are already there.
- The rest (`0099` turbo cache, `0103` Octokit auth, `durable-objects-sleep.md`, `deploy-fabrikalfa.md`) use
  "cache" for other things.

## How others do it

- **Elm builds a decoder once, as a top-level value.** The Elm guide's JSON chapter defines each `Decoder` as a
  module-level value and reuses it for every message (https://guide.elm-lang.org/effects/json). A decoder made per
  message is not the idiom. The module constants in `jsonRpc.ts` are this.
- **Erlang compiles a pattern once and passes it on.** `re:compile/2` returns a compiled pattern meant for many
  `re:run/3` calls; the `re` manual says to compile first when one expression is matched many times
  (https://www.erlang.org/doc/apps/stdlib/re.html). The hello's schemas are a pattern built from the app's schema:
  build once, reuse.
- **Effect caches by object identity in a `WeakMap`.** Its own compile cache (`compilerRegistry.js:6`), its codec
  derivations (`toCodec.js:19`) and its public `Function.memoize` all do. A `WeakMap` holds its value only while the
  key is reachable, and a value that refers back to its key does not keep the key alive (an ephemeron, ECMAScript
  spec, WeakMap objects; MDN's WeakMap page shows it for caching computed results).
- **Why not a `Map` with a size bound (an LRU).** It needs a number nobody has a source for, and it keeps a dead
  app's schema until it is pushed out. A `WeakMap` needs no number and frees an entry as soon as the app drops its
  schema.

## The shape

### The key and the holder

| Choice         | Pick                                                                                 | Why                                                                                                                                                                                                                                                                                                        | Sure |
| -------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| Holder         | `Function.memoize` from `effect`: one private `WeakMap` per builder, at module level | Ships with Effect, stable, keyed by identity. A dropped app schema takes its entry with it, so nothing grows without bound and nothing needs evicting                                                                                                                                                      | 90%  |
| Key            | The app schema object (`H`, `A`, the note codec)                                     | It is what each function is given, so `memoize`'s type fits with no wrapper. The other key, `schema.ast`, would also catch two schema objects with one AST, but no caller makes those (each caller passes the same object every time), and it needs a hand `WeakMap` that captures the first schema object | 80%  |
| What is cached | The built schema only, never a codec                                                 | A codec comes from `Format.codecFor`, and `Format` is a Layer an app may swap. A module holder of codecs would give one format's codec to another                                                                                                                                                          | 95%  |
| `jsonRpc.ts`   | Module constants, no holder                                                          | Its schema is `Schema.Unknown`, the same for every app                                                                                                                                                                                                                                                     | 95%  |

### Hello.ts (a sketch)

```ts
import {
  Context,
  Effect,
  Function,
  Option,
  Predicate,
  Schema,
  SchemaTransformation,
  Tracer,
} from "effect";

const helloValue = <T, E, RD, RE>(proof: Schema.Codec<T, E, RD, RE>) =>
  Schema.Struct({ versions: Schema.Array(Version), features: Schema.Array(Schema.String), proof });

const answerCase = <T, E, RD, RE>(answer: Schema.Codec<T, E, RD, RE>) =>
  Schema.TaggedStruct("Answer", { version: Version, ping: Ping, answer });

type HelloValue<H extends Schema.Top> = ReturnType<
  typeof helloValue<H["Type"], H["Encoded"], H["DecodingServices"], H["EncodingServices"]>
>;
type AnswerCase<A extends Schema.Top> = ReturnType<
  typeof answerCase<A["Type"], A["Encoded"], A["DecodingServices"], A["EncodingServices"]>
>;

// Each app schema's hello and answer schemas, built on its first use and held only while the app holds its schema:
// a new schema is a new AST, which misses Effect's compile cache, and an app may make schemas at run time.
const helloValues = Function.memoize((proof: Schema.Top) => helloValue(proof));
const answerCases = Function.memoize((answer: Schema.Top) => answerCase(answer));
const answerValues = Function.memoize((answer: Schema.Top) =>
  Schema.Union([answerCases(answer), NoSharedVersion]),
);

// The one cast: the cache cannot carry each key's type, and the value was built from this very key.
const HelloValue = <H extends Schema.Top>(proof: H) => helloValues(proof) as HelloValue<H>;
const AnswerCase = <A extends Schema.Top>(answer: A) => answerCases(answer) as AnswerCase<A>;
const AnswerValue = <A extends Schema.Top>(answer: A) =>
  answerValues(answer) as Schema.Union<readonly [AnswerCase<A>, typeof NoSharedVersion]>;
```

Calls, mine to make:

- The call sites (`:176`, `:184`, `:235`, `:256-258`) do not change: they keep calling `HelloValue`, `AnswerValue`
  and `AnswerCase`. `accept` and `answer` may also hoist the lookup into their outer function (built when the
  gateway calls `accept(options)` or `answer(schema)`), but the cache already makes the inner call a `WeakMap` hit.
  Keep the call sites as they are, so the diff is the builders only. 85%.
- If `memoize`'s parameter type will not take `Schema.Top` as written, the builder types the inner arrow as
  `(proof: Schema.Top) => ...` with whatever `Schema.Top` member type `helloValue` needs, never `any`. The cast stays
  in the three named lines only.
- The module doc comment (`Hello.ts:1-7`) gets one sentence under Details: each app schema's hello and answer schemas
  are built once and held only while the app holds its schema.

### held.ts (a sketch)

```ts
const held = <A, RD, RE>(note: Schema.Codec<A, unknown, RD, RE>) =>
  Schema.Struct({
    id: Schema.String,
    traceFrames: Schema.Boolean,
    closing: Schema.Boolean,
    frames: Schema.Int,
    note: Schema.optionalKey(Schema.toCodecJson(note)),
  });

const helds = Function.memoize((note: Schema.Codec<unknown, unknown, unknown, unknown>) =>
  held(note),
);

/** @internal */
export const Held = <A, RD, RE>(note: Schema.Codec<A, unknown, RD, RE>) =>
  helds(note) as ReturnType<typeof held<A, RD, RE>>;
```

### jsonRpc.ts (a sketch)

```ts
// The text of a frame as JSON: one schema for every frame and every app, so its parsers are built once.
const JsonText = Schema.fromJsonString(Schema.Unknown);
const writeJson = Schema.encodeUnknownResult(JsonText);
const readJson = Schema.decodeUnknownResult(JsonText);
const readWire = Schema.decodeUnknownResult(Wire);
const readMeta = Schema.decodeUnknownOption(Meta);
```

`write` and `read` then call `writeJson(...)`, `readJson(frame)`, `readWire(json)` and `readMeta`. `Wire` and `Meta`
are already module constants, so their parsers hit the cache today; hoisting the three calls is for one look, not
speed. `isState = Schema.is(State)` likewise (`:57,65`). Behavior does not change: F1 to F6 pin it.

### MemorySocket.ts (a sketch)

```ts
const end = (self: 0 | 1, own: Inbox, far: Inbox) => {
  // A write that no queue took: dropped when the far end closed, a failure when this end closed.
  const dropped = Effect.flatMap(Ref.get(first), (closed) =>
    Option.exists(closed, (by) => by !== self)
      ? Effect.void
      : Effect.failSync(
          () =>
            new Socket.SocketError({
              reason: new Socket.SocketWriteError({ cause: "the socket is closed" }),
            }),
        ),
  );
  // ...the rest as today
};
```

M1 (`src/MemorySocket.test.ts:136-205`) already pins that a write to an end that closed itself fails with a
`SocketWriteError` and is never dropped. Building the error per failure, not once per end, changes no claim: no
law compares two failures by identity (the builder greps the package's tests for one before the change).

## One value traced

The sign-in app's `Proof` (`Transport.test-support.ts:992`) and `SignInAnswer` (`:1001`), over two connections in
one H1 run, after the change:

1. Connection 1, client: `connect` reaches `:176`, `HelloValue(Proof)`. `helloValues` misses, builds
   `Struct({ versions, features, proof: Proof })` (call it `S`), stores `Proof -> S`. `send("hello")(S)` asks
   `format.codecFor(S)`: `toCodecJsonAST(S.ast)` derives once and memoizes; the parser compiles once in
   `compilerRegistry`.
2. Connection 1, gateway: `accept({ hello: Proof })(frame)` reaches `:235`, `HelloValue(Proof)`: a hit, `S`. The
   decode parser for `S`'s codec is compiled once.
3. Gateway answers: `answer(SignInAnswer)(reply)` reaches `:256`: `AnswerCase(SignInAnswer)` misses once, builds `C`;
   `C.make` compiles once and stays on `C`. `AnswerValue` misses once, builds `U = Union([C, NoSharedVersion])`.
4. Every frame of both ends goes through `JsonRpc.write` and `read`: `writeJson` and `readJson`, built at module
   load.
5. Connection 2, same `Proof`, same `SignInAnswer`: every lookup above is a `WeakMap` hit, every Effect cache hits.
   Nothing new is built but the small wrapper `toCodecJson` returns.
6. A `classApp` proof made for this run: its first `HelloValue` misses and builds; its later uses in the same run
   hit; when the run ends and the test drops the case, the proof schema is unreachable, so its `WeakMap` entry, its
   built `Struct` and Effect's compiled entries for both go at the next collection.

## Laws

All three are tests, in the new file `src/Kept.test.ts`. The letter K is free in this package (in use: A to H, M, O
to T, W, X). They see the built schemas through a recording `Format`: it wraps `Format.layerJsonRpc` and keeps every
schema `codecFor` is asked for. A built hello schema is a `Struct` whose `fields.proof` is the app's schema; a built
answer schema is a `Union` whose first member's `fields.answer` is the app's. So the law can group what it saw by
the app schema inside, with no export from `Hello.ts`.

| Law               | Kind                                               | Inputs   | Claim                                                                                                                                                                                                                                                                                                                                   | Plant (product code), and the class that turns it red                                                                                                                                                                                                              |
| ----------------- | -------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| K1                | test, `it.effect.prop`, 100 runs                   | (s), (r) | Over two hellos per app schema (client and gateway: `runHello` on `dialing`, both ends under the recording `Format`), and two `Held` reads and writes per note schema on a fake attachment socket: every app schema has exactly one built hello schema, one built answer schema and one built `Held` schema, the same object every time | Build `HelloValue` per call at `connect`'s `:176` only (r: the client side's second hello gets a second object); drop `memoize` from `answerValues` (s: `SignInAnswer`'s second answer); drop it from `helds` (s)                                                  |
| K2                | test, `it.effect.prop`, 100 runs                   | (u)      | For two different app schemas used in turn (hello under A, hello under B, answer under A, answer under B, and the same for notes), each built schema holds its own app schema, and each frame read back under its own schema gives the value written                                                                                    | One slot for every app schema (`let last`), or a key every `Struct` shares (`schema.ast._tag`, `schema.constructor`): (u) has two `Struct` schemas whose values do not cross, so B's frame is written or read under A's schema and the value is refused or changed |
| K3                | test, plain `it` with `Effect.runPromise`, one run | (g)      | 200 app schemas made inside the law, each used through `challenge`, `accept`, `answer` and `Held`, then dropped: after the task ends and `gc()` runs, no `WeakRef` to an app schema, or to a schema built from one, still derefs                                                                                                        | A `Map` in place of `memoize` in any one builder (`helloValues`, `answerCases`, `answerValues`, `helds`); a module array of the built schemas                                                                                                                      |
| existing F1 to F6 | test                                               | as today | The JSON-RPC frame is unchanged                                                                                                                                                                                                                                                                                                         | Unchanged plants. The hoisted `JsonText` is pinned by them                                                                                                                                                                                                         |
| existing M1       | test                                               | as today | A write to an end that closed itself fails with a `SocketWriteError`                                                                                                                                                                                                                                                                    | `Effect.void` in place of the lazy failure                                                                                                                                                                                                                         |
| existing H1       | test                                               | as today | The hello works for 14 apps in a row                                                                                                                                                                                                                                                                                                    | A one-slot cache also turns H1 red: the second class's proof is written under the first's schema                                                                                                                                                                   |

Why K3 is one run and not drawn: the claim is about what is held, not about values, and a `gc()` per run would make
it slow. Its 200 schemas come from `valueClasses` over seeds drawn once with `SEED`, so it still reaches every class
(a) to (d). It is green on main today (nothing caches) and must be: K3 guards the holder. K1 is red on main today,
as laws-first wants.

How K3 is written, from today's precedent (`packages/fabrika/src/program/program.test.ts:211-249`):

```ts
// K3. Plant: a Map in place of memoize in any one builder; a module array of built schemas.
it("K3 ...", async () => {
  setFlagsFromString("--expose-gc");
  const gc: () => void = runInNewContext("gc");
  const refs: Array<WeakRef<object>> = [];
  await Effect.runPromise(useAndDrop(refs).pipe(Effect.provide(recording))); // makes, uses, keeps only WeakRefs
  // A WeakRef keeps its value alive until the task that made it ends: let it end, then collect.
  await new Promise((done) => setTimeout(done, 10));
  gc();
  expect(refs.filter((ref) => ref.deref() !== undefined).length).toBe(0);
});
```

`useAndDrop` must not leave a schema in any array, closure or recorded list the test still holds: the recording
`Format` for K3 counts calls and keeps no schema. The builder runs K3 20 times on main before the product change
(`--repeat`-style loop in the shell) and 20 times after, and says the count in the PR body.

What no law holds, and why:

- **"The JSON codec is built once."** A module constant is evaluated once by the module system. Nothing a test can
  see changes; only moving it back into the function would undo it, which is the shape of code. oxlint has no rule
  that says "no `Schema.*` call inside a function", and a custom one would fire on every schema helper in the repo.
  The CPU profile shows it, and review holds it.
- **"MemorySocket builds no error it does not use."** The same: unobservable by a test. The profile shows it (4% of
  H1 before).

## Generators

- **(s) app schemas, stable and made at run time.** `Proof`, `Challenge` and `SignInAnswer` (module constants), plus
  one schema per class of `valueClasses(seeds)` (`Transport.test-support.ts:230`), which builds new schemas each run.
  Reaches the cache's hit path (stable) and its first-use path (new).
- **(r) one app schema used on both ends.** `helloCases(draw)` run twice through `runHello`, so the same `Proof`
  passes `connect`'s `:176` and `:184` and `accept`'s `:235` more than once. Reaches each call site's lookup,
  including the client side alone.
- **(u) two different app schemas that a shared key would mix up.** Pairs from (s) where both are `Struct`s
  (so `ast._tag` and `constructor` match) and a value of one is refused by the other, for example
  `Struct({ key: String, signature: String })` and `classApp`'s `Struct({ key: String, signature: <class b> })`.
  Passes K1's "one object per schema" check and reaches the key: only a key that tells the two apart passes.
- **(g) app schemas the law makes and drops.** 200 schemas from (s)'s classes, made inside the task, each with a
  `WeakRef` kept outside. Reaches the holder: only a weak holder lets them go.

## Measuring before and after

Both numbers go in the PR body. Take "before" on this branch after the laws commit and before the first product
edit (the laws add a new file and do not touch `Connect.test.ts`), and "after" at the last commit. Same box, nothing
else running, the scratch folder for every output file (never the repo).

Wall time, each law alone, 5 runs each, from `kalfa/transport`:

```sh
nproc; uptime                                   # write both down: the box and its load
for law in H1 H4 H6; do
  for i in 1 2 3 4 5; do
    pnpm exec vitest run src/Connect.test.ts -t "^$law " --reporter=json --outputFile="<scratch>/before-$law-$i.json"
  done
done
```

Read each file's one passed `assertionResults[].duration`. Report the median and the lowest and highest, per law,
before and after, in one table. If `uptime`'s load average is above 1 when a run starts, wait and run it again:
this box ran laws 7 to 8 times slower under load (2708's Findings 1). `nice` is left off for these timing runs only,
so the box's other work cannot push the law down; run nothing else meanwhile.

CPU profile of H1, once before and once after:

```sh
pnpm exec vitest run src/Connect.test.ts -t "^H1 " --pool=forks \
  --execArgv=--cpu-prof --execArgv=--cpu-prof-dir="<scratch>/prof-before"
```

A throwaway script in the scratch folder (never committed) reads the `.cpuprofile`, builds each node's inclusive
time from `samples` and `timeDeltas`, and prints the total and share of H1 for:

- `HelloValue`, `AnswerCase`, `AnswerValue` (`Hello.ts`), and `Struct`, `TaggedStruct`, `Union` (`effect/dist/Schema.js`)
  under them;
- `fromJsonString` under `write` and `read` (`jsonRpc.ts`);
- `resolve` in `compilerRegistry.js` and `toCodecJsonASTStep` in `toCodec.js` (compiling and deriving: the miss
  path);
- the `SocketWriteError` constructor under `end` (`MemorySocket.ts`);
- `toCodecJson` under `codecFor` (`Format.ts`), for the 2% rule above.

"The schema building is gone" (the ticket's second done-when) means: after, the Hello builders and `fromJsonString`
are under 0.5% of H1 (what is left is the first use per app schema), the `SocketWriteError` constructor is not in
the profile, and `resolve` and `toCodecJsonASTStep` drop by at least half. The PR body gives the before and after
row for each. Profiled runs are about 20% slower than plain ones (2708's plan), so the profile's total is not the
wall time.

## Files

| File                                              | What changes                                                                                                             | Product lines expected   |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------ |
| `kalfa/transport/src/Hello.ts`                    | `Function` import; three `memoize`d builders and the three typed lookups; one sentence in the module doc                 | about 12                 |
| `kalfa/transport/src/cloudflare/internal/held.ts` | `Held` through one `memoize`d builder                                                                                    | about 5                  |
| `kalfa/transport/src/internal/jsonRpc.ts`         | `JsonText` and its parsers, `Wire`'s and `Meta`'s parsers and `isState` as module constants; `write` and `read` use them | about 8                  |
| `kalfa/transport/src/MemorySocket.ts`             | `refused` goes; the failure is built in `Effect.failSync`                                                                | about 3                  |
| `kalfa/transport/src/Kept.test.ts`                | new: K1 to K3, the recording `Format`, the fake attachment socket                                                        | 0 (about 180 test lines) |
| `kalfa/transport/src/Transport.test-support.ts`   | only if K1 needs a helper that is not exported today (the builder exports it there, no copy)                             | 0                        |

No README change: the README says what the functions do, and that does not change. No change to `index.ts`, no
new export.

## Size

1. **Laws.** `Kept.test.ts` with K1 to K3. K1 and K2 red on main where their plants say (K1 is red today; K2 may be
   green today, since nothing is shared), K3 green on main 20 times in a row. Take the "before" numbers now. Lands
   as the laws commit. About 1.5 agent hours.
2. **Hello.ts and held.ts.** The builders. K1, K2, K3 and every existing law green. About 0.5 agent hours.
3. **jsonRpc.ts and MemorySocket.ts.** The constants and the lazy error. F1 to F6 and M1 to M3 green. About
   0.3 agent hours.
4. **Measure and write the PR body.** The "after" numbers, both profiles summarized, then `pnpm format`,
   `pnpm lint`, `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/transport`, and the end checks from
   `AGENTS.md`. About 1 agent hour.

Each item lands whole; items 2 and 3 are independent of each other.

## Glossary

No new domain word. "Cache", "memoize" and "holder" are code words, not Transport's language, and stay out of
`kalfa/transport/GLOSSARY.md`.

## Open questions

None for the owner. Every choice above picks how the code does what the ticket already asks, with no person-facing
change, no paid run and no run on the owner's Mac. The two leans under 80% are at the top for the lead.

## Findings

1. **A `TextDecoder` per bytes chunk, with a reason that does not hold.** `src/internal/connection.ts:171-176` makes
   a new `TextDecoder` for each bytes chunk "so half a character at the end of one is no part of the next". A
   `decode(chunk)` call with no `{ stream: true }` already flushes at its end (WHATWG Encoding, `decode()`), so one
   shared decoder would keep nothing between chunks either. The same shape is in `src/cloudflare/Gateway.ts:84`.
   Small cost, wrong comment. Not fixed here.
2. **The ticket's numbers predate 2752.** The ticket's "H1 9.8 to 8.9 s" was measured when H1 still ran the chain.
   After https://github.com/kamp-us/tea-fabrika/pull/2752, 2708's plan has H1 at 7.5 s alone. The PR must report
   its own before and after, not compare with the ticket's.
3. **`Transport.ts:35,67` build `send(schema)` and `receive(schema)` per value.** Each is a new `Effect.fnUntraced`
   closure per frame (no schema). Hoisting them out of `Stream.mapEffect` is a one-line change each, if a later
   profile shows it.
