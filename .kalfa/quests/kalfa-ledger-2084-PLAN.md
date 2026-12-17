Approved by the lead agent, builds ticket 2084 as planned on main 45e3fbf on 2026-11-30. D1 to D4 taken as written (D1 keeps 1764's `entry => entry` type and makes a stamp that touches another slot unwritable). `wrapRemote`: whichever of this PR and 2086's (https://github.com/kamp-us/tea-fabrika/pull/2690) lands second adds it.
Plancheck-Version: 3

# Plan: @kalfa/ledger, stamps fill their slots (ticket 2084)

This is the kalfa packages (`kalfa/`), new work. It is not today's frozen version and not `next/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2084, on job 1's map (https://github.com/kamp-us/tea-fabrika/issues/2659).
Its blockers landed: 2082 (append and read) and 2083 (a transaction, https://github.com/kamp-us/tea-fabrika/pull/2673),
at main 45e3fbf. This pull request adds one module, `LedgerMiddleware`: a package declares a tag with its slot's name,
gives a Layer that fills that slot, and an app wraps its Ledger with the tags it wants. Every append, plain or inside a
transaction, then carries each package's slot. The memory ledger does not change. One pull request: about 105 product
lines, and it lands whole.

Words: `kalfa/ledger/GLOSSARY.md` (stamp, slot, metadata, entry, append, transaction, resend) and the Shared names,
`kalfa/GLOSSARY.md`. Telemetry's words for its two stamps are in `kalfa/telemetry/GLOSSARY.md` (trace stamp: "the trace
id, the writer's span id and whether the trace is sampled").

```ts
import { EntryId, Ledger, LedgerMiddleware } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
// The whole idea, a sketch. Calls named here were read in Effect 4.1.3; nothing was type-checked.
import { Context, Effect, Layer, Option } from "effect";

// A package declares its stamp: a tag that names its slot and what its Layer needs.
class Asker extends Context.Service<Asker, { readonly name: string }>()("app/Asker") {}
class AskerStamp extends LedgerMiddleware.Service<AskerStamp, { requires: Asker }>()(
  "app/AskerStamp",
  { slot: "asker" },
) {}
class TraceStamp extends LedgerMiddleware.Service<TraceStamp>()("test/TraceStamp", {
  slot: "trace",
}) {}

// Each gives its Layer: an Effect read once per call, in the caller's context, that answers the slot's value per entry.
const asker = LedgerMiddleware.layer(
  AskerStamp,
  Effect.map(Effect.service(Asker), (who) => () => Option.some(who.name)),
);
const trace = LedgerMiddleware.layer(
  TraceStamp,
  Effect.map(
    Effect.option(Effect.currentSpan),
    (span) => () =>
      Option.map(span, (s) => ({ traceId: s.traceId, spanId: s.spanId, sampled: s.sampled })),
  ),
);
// asker: Layer<AskerStamp, never, Asker>    trace: Layer<TraceStamp>

// The app wraps its Ledger with the stamps, in its order.
const ledger = LedgerMiddleware.wrap(TraceStamp, AskerStamp).pipe(
  // Layer<Ledger, never, Ledger | TraceStamp | AskerStamp>
  Layer.provide(MemoryLedger.layer()),
  Layer.provide(trace),
  Layer.provide(asker),
  Layer.provide(Layer.succeed(Asker, { name: "the app" })), // leave this out and the program does not compile
);

// Per request, the route says who asked; the caller's context wins over what the layer holds.
const post = Effect.gen(function* () {
  const ledger = yield* Ledger;
  return yield* ledger.append("bot/actions", EntryId.make("comment-1"), {
    type: "CommentPosted",
    body: { issue: 2411 },
  });
}).pipe(Effect.withSpan("post-comment"), Effect.provideService(Asker, { name: "board-token" }));
// kept metadata: { trace: { traceId, spanId: <post-comment's>, sampled }, asker: "board-token" }; one ledger.append span
```

## Doubts

Each is a call this plan takes and builds on. Each is under 80% sure, so it says what would settle it. Review answers
each.

- **D1. A package hands its slot's value, and the module makes the `entry => entry` (75%).** The service a tag gives is
  `{ fill: Effect<(entry: NewEntry) => Option<Json>> }`. `LedgerMiddleware.stamp(tag)` and `wrap` turn it into the
  `Stamp`, `(entry: NewEntry) => NewEntry`, which sets that tag's slot and nothing else. The resolution on 1764 says "a
  plain `entry => entry` that fills its package's slot". Taken literally, a package would write the whole function, and
  then a stamp could change the body (which a resend compares), the type, or another package's slot, with no check able
  to see it unless the ledger read slots. This way the bad stamp cannot be written. The `Stamp` type is still exactly
  `entry => entry`, read once per call, as the criterion says. What settles it: the lead's read of 1764's line; if the
  lead reads it as "the package writes the function", the service becomes `{ stamp: Effect<Stamp> }` and H3's forgery
  and other-slot classes become a law the package keeps, not the ledger.
- **D2. Stamps wrap any Ledger on the caller's side; they are not a list handed to each provider's layer (75%).** Job 1
  writes through 2088's stub, from the app's object to the Ledger's object. A stamp must read the caller's span and the
  caller's asker, which exist only in the caller's process, so it must run before the call leaves. A wrapper also means
  the memory ledger, 2087's SQLite and 2088's object each get stamps with no code of their own, and the laws run on any
  `Subject`. Admissions are different and stay in the provider (2085): they run where the log is, inside the append's
  transaction. Effect does the same: RPC client middleware (`RpcMiddleware.layerClient`) runs on the caller's side and
  changes the request before `next`. What settles it: 2088's plan, which puts the stub's caller-side span and this
  wrapper side by side.
- **D3. A middleware's `requires` is what its Layer needs, and per-call values come from the caller's context merged over
  it (75%).** This is how `RpcMiddleware.layerClient` works in Effect 4.1.3 (`src/rpc/RpcMiddleware.ts`): the layer
  captures its context when built, and each call runs with `Context.merge(captured, callerContext)`, so the caller wins.
  The Ledger's calls require nothing (`Effect<Placed, Refusal | Failure>`), so a per-request service cannot show in an
  append's type. What does show: a program that never provides `Asker` at all does not compile. An app gives a default
  at the top ("the app") and each route provides the real asker around its handler. What settles it: 2667's plan, which
  records who asked for each grant and decision.
- **D4. A fill that answers none removes the slot, also one the writer sent (75%).** A slot belongs to its stamp: what a
  writer put under `asker` never survives a wrap with `AskerStamp`, so a forged asker cannot ride through on an entry the
  stamp had nothing to say about. The other way keeps the writer's value, which is the forgery. What settles it:
  Identity's stamp plan (decision 1874's direct entry), whose own signature is the one case a writer's slot must reach
  the Ledger, through Identity's own fill.

The open doubt issues on ledger plans are not touched. https://github.com/kamp-us/tea-fabrika/issues/2433 is 2085's.

## Searched first

- The ticket whole (no comments). Its parents: the owner's resolution on 1764
  (https://github.com/kamp-us/tea-fabrika/issues/1764#issuecomment-7050735307: "`LedgerMiddleware`: a tag plus a Layer,
  shaped like Effect's `RpcMiddleware`, with `requires` in its types. It gives a stamp, a plain `entry => entry` that
  fills its package's slot, read once before a call or a turn"; slots placed with Identity, Program and Telemetry; the
  core imports no kalfa package; stamps live in `identity/ledger`, `program/ledger` and `telemetry/ledger`), the answers on
  its gaps (https://github.com/kamp-us/tea-fabrika/issues/1764#issuecomment-7084116974: the step stays synchronous), and
  decision 0090.
- Job 1's map (https://github.com/kamp-us/tea-fabrika/issues/2659) and its comment of 2026-11-30: a bot action is asked
  for over a POST route behind one bearer token per asker, and "that name goes into the record"; the app writes through
  2088's stub. Tickets 2085 (admissions run "on the entry with its slots already filled"), 2086 (the `RemoteLedger` tag,
  building in parallel), 2088 (the stub gives `RemoteLedger`), 2667 and 2668 (who asked in each record).
- Decisions 1807 (the trace stamp: trace id, span id, sampled, no `tracestate`, no baggage; the build stamp once per
  process), 1874 (Identity's slot, stamped or direct and signed), 1878, 1881, 1882 and 0090, whole. `rg -il` over
  `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks`, `.kalfa/quests` and every
  `kalfa/*/GLOSSARY.md` for "stamp|LedgerMiddleware|RpcMiddleware" and "slot", every ledger and telemetry hit read.
  `.kalfa/research/ledger-metadata-prior-art.md` read for how stores treat writer metadata.
- The 2083 plan (`.kalfa/quests/kalfa-ledger-2083-PLAN.md`) whole, and the old 2086 plan on
  `origin/fabrikalfa/kalfa-ledger-2086` for its law ids (G, N, W, S4, S5) and its `RemoteLedger` tag.
- The code at main 45e3fbf: every file under `kalfa/ledger/src/`, the README and the glossary. The package's own
  `oxlint.config.ts` is gone (#2684), so the no-kalfa-import claim is held by `pnpm lint`'s `lint:boundaries`
  (`boundary-rules.json` lets kalfa-ledger import only kalfa-diagnostics; a relative import across workspaces fails with
  B19) and by P1, which refuses a manifest edge, so a bare `@kalfa/...` name does not resolve.
- Installed versions in `pnpm-lock.yaml`: `effect` 4.1.3 (patched; nothing here leans on the patch), `@effect/vitest`
  4.1.3, `vitest` 5.1.2. `node_modules/effect/AGENTS.md` read whole. Read in Effect 4.1.3: `src/rpc/RpcMiddleware.ts`
  whole (`Service<Self, Config>()(id, options)`, the `[TypeId]` carrier of `requires`, `layerClient`'s
  `Effect.updateContext(..., (request) => Context.merge(services, request))`), `src/rpc/RpcServer.ts` (the handler
  context merged with the fiber's), `Tracer.ParentSpan` (a context service, so the caller's span lives in its context),
  `Effect.currentSpan`, `Effect.option`, `Effect.updateContext`, `Context.merge`, `Layer.effect` and `Layer.Services`.

## How others do it

- **Effect's RPC** (read in 4.1.3): a middleware is a `Context.Service` class made by `RpcMiddleware.Service<Self,
  { requires, provides }>()(id, options)`. Static options ride on the class (`error`, `requiredForClient`), so this
  plan's `slot` rides the same way. Client middleware (`layerClient`) captures its layer's context and merges the
  request's over it on each call. The tag's shape and the merge are taken as they are (D3).
- **Marten** (from the prior-art note): metadata columns are filled on write from the active OpenTelemetry span and the
  session, never by the caller, and the store never branches on them. That is a stamp on the caller's side and a ledger
  that reads no slot.
- **KurrentDB** (from the prior-art note): `$correlationId` and `$causationId` are reserved metadata keys the writer's
  client fills; the append path never reads them. Reserved keys owned by one party is D4's rule.
- **OpenTelemetry context propagation** (from memory): an injector writes `traceparent` from the current context at the
  moment of the send, once per message. The trace stamp is that injector, and its three fields are `traceparent`'s
  trace id, span id and sampled flag.
- **Erlang/OTP** (from memory): `logger` metadata (`logger:set_process_metadata/1`) is per process and merged into every
  event that process logs, with the event's own keys on top. The caller's context merged over the layer's is that rule.
- **Elm**: no storage of its own; nothing to take.

## The shape

### Types

```ts
// kalfa/ledger/src/LedgerMiddleware.ts, new. A sketch.

/** What a stamp does to an entry on its way in: fills one slot. Made by `stamp` and `wrap`, never by hand. */
export type Stamp = (entry: NewEntry) => NewEntry

/** What a middleware's tag gives: read once per call, in the caller's context, the value of its slot for each entry. */
export interface LedgerMiddleware {
  readonly fill: Effect.Effect<(entry: NewEntry) => Option.Option<Schema.Json>>
}

/** The tag class a package declares. `slot` is static, as `RpcMiddleware`'s `error` is; `requires` is type-only. */
export interface ServiceClass<Self, Name extends string, Slot extends string, Requires>
  extends Context.Service<Self, LedgerMiddleware> {
  new (_: never): Context.ServiceClass.Shape<Name, LedgerMiddleware> & { readonly [TypeId]: { readonly requires: Requires } }
  readonly slot: Slot
}

export const Service: <Self, Config extends { readonly requires?: unknown } = { readonly requires: never }>() =>
  <const Name extends string, const Slot extends string>(id: Name, options: { readonly slot: Slot }) =>
    ServiceClass<Self, Name, Slot, Requires<Config>>

/** A middleware's Layer. `fill` may need only what the tag declares; the layer needs exactly that. */
export const layer: <Self, Name extends string, Slot extends string, R>(
  tag: ServiceClass<Self, Name, Slot, R>,
  fill: Effect.Effect<(entry: NewEntry) => Option.Option<Schema.Json>, never, R>,
) => Layer.Layer<Self, never, R>

/** One tag's stamp, read now: for a package that builds an entry by hand (a direct entry, 0075) or a test. */
export const stamp: <Self>(tag: ServiceClass<Self, string, string, unknown>) => Effect.Effect<Stamp, never, Self>

/** The Ledger with these stamps, in this order, on every append and on every append inside a transaction. */
export const wrap: <const Tags extends ReadonlyArray<AnyService>>(...tags: Tags) =>
  Layer.Layer<Ledger, never, Ledger | Tags[number]["Identifier"]>
```

- `fill` cannot fail (85%): the Ledger's calls fail only with `Refusal | Failure`, and a stamp that has nothing to say
  answers none (D4). A `fill` that dies, or a per-entry function that throws, is a defect of that package: the call
  dies and keeps nothing.
- The slot's value is `Schema.Json`, as a body is (85%). A package encodes with its own schema first, as the README
  already says of a body, and decodes `entry.metadata[Tag.slot]` with it on the way back. No reader helper: a decode of
  one key is one line, and a ledger helper that reads a slot is what the ticket says not to have.
- A slot's name is any text (80%): it is a JSON key, and the ledger reads no slot, so nothing in the ledger cares.
- `LedgerMiddleware` is exported from the root as a module, `export * as LedgerMiddleware from "./LedgerMiddleware.ts"`,
  as Effect exports `RpcMiddleware`. Packages' `/ledger` entry points import the tag maker from the root.
- The code name `LedgerMiddleware` is the ticket's and the resolution's, after Effect's `RpcMiddleware`. The glossary's
  "_Avoid_: Middleware (as the word)" is for prose: docs and the README say stamp.

### The wrapper

```ts
// kalfa/ledger/src/LedgerMiddleware.ts, continued. A sketch.
const wrap = (...tags) =>
  Layer.effect(
    Ledger,
    Effect.gen(function* () {
      const inner = yield* Ledger;
      // two tags with one slot (or one tag twice): die here, naming the slot
      const fills = yield* Effect.forEach(tags, (tag) => Effect.service(tag)); // the middlewares, held
      const read = Effect.map(
        Effect.forEach(fills, (each) => each.fill),
        (values) => stampAll(tags, values),
      );
      return Ledger.of({
        append: (stream, id, entry, options) =>
          Effect.flatMap(read, (stamp) => inner.append(stream, id, stamp(entry), options)),
        read: inner.read,
        transaction: (step) =>
          Effect.flatMap(read, (stamp) => inner.transaction((tx) => step(stamped(tx, stamp)))),
      });
    }),
  );
```

1. `layer(tag, fill)` builds `{ fill: Effect.updateContext(fill, (caller) => Context.merge(captured, caller)) }`, with
   `captured` the layer's own context, as `layerClient` does (D3). So `Effect.currentSpan` inside a fill is the
   caller's span, and a service the caller provides wins over the layer's.
2. `read` runs every fill once, in the order given, before the inner call: once per plain append and once per
   transaction, however many appends the step makes (90%). It makes no span.
3. `stampAll` reads the caller's entry once, with the same reader step 3 of `check` uses (`Checks.parts`, moved out of
   `check` into its own pure function). An entry that is no plain object of `type`, `body` and maybe `metadata`, or whose
   metadata is no record of JSON, is handed on as it came, unstamped, so the provider refuses it naming its part, as it
   does today (85%). Else it builds a new entry from what it read, then for each tag in order calls its per-entry
   function on the entry stamped so far: some sets `metadata[tag.slot]`, none deletes it (D4). The writer's type and
   body pass as they were read.
4. `stamped(tx, stamp)` is a new handle whose `append` stamps first and whose `read`, `get` and `head` are the step's own
   handle's. A call after the step returned still throws from the inner handle. The step's answer is returned as it is,
   so 2083's checks (a step answers no `Promise` and no `Effect`; a step may not call its ledger) still see it.
5. The provider checks the stamped entry: the size counts the stamps' bytes, a resend compares the body and type only
   (metadata takes no part, step 9), and 2085's admissions will see the slots filled.

Nothing in the ledger reads a slot: the wrapper copies the writer's metadata and sets keys by the tags' names, and no
provider branches on metadata. H5 holds that as behavior.

### Spans

No new span. A stamped append is the provider's one `ledger.append`, a stamped transaction its one
`ledger.transaction`, and a read is not touched (90%). The fills run before the inner call, outside its span, so the
trace stamp records the writer's span, the one around the call, and the `ledger.append` span is that span's child
(80%; Telemetry's glossary says "the writer's span id"). No slot's value goes into any span, log line or refusal text.

### Sequencing with 2086

2086 (wait, streams, the `RemoteLedger` tag) builds in parallel. Shared files: `kalfa/ledger/README.md`,
`kalfa/ledger/src/index.ts` (one export line each), `kalfa/ledger/src/LedgerTest.ts`,
`kalfa/ledger/src/Ledger.test-support.ts`, `kalfa/ledger/src/MemoryLedger.test.ts` and
`kalfa/ledger/src/Package.test.ts` (E1). This plan does not touch `Ledger.ts`, `MemoryLedger.ts`,
`internal/spans.ts` or `Ledger.types.test.ts`, which 2086 does. Law ids here are `H`, which 2086's old branch does not use
(it used G, N, W, S4 and S5). The conflicts are line-level appends.

One design-level overlap: once 2086 lands, a memory layer gives both `Ledger` and `RemoteLedger`, and `wrap`'s output
hides the inner `RemoteLedger` (`Layer.provide` keeps only `wrap`'s output). Code that asks for `RemoteLedger` then
fails to compile; it never gets an unstamped ledger silently. Whichever of 2084 and 2086 lands second adds
`wrapRemote(...tags): Layer<RemoteLedger, never, RemoteLedger | Tags>` (about 8 lines on the same `stampAll`), makes
`wrap` also give a stamped `RemoteLedger`, and runs H3 and H4 through `RemoteLedger`'s `append`. Job 1 needs
`wrapRemote`: the app writes through 2088's stub, which gives only `RemoteLedger`. If 2086 is on main when this build
starts, this pull request does it (about 15 more product lines); if not, the lead puts it on 2086's lane.

## One value traced: a comment the bot posts

1. The app's ledger is the opening block's `ledger`. A request from the board's token reaches the route, which runs
   `post` inside the span `post-comment` (trace `t1`, span `s1`, sampled) with `Asker` provided as `board-token`. Its
   entry is `{ type: "CommentPosted", body: { issue: 2411 }, metadata: { asker: "forged" } }`, a writer that tried to
   say who it is.
2. The wrapper's `append` runs `read`: `TraceStamp`'s fill runs in the caller's context merged over its layer's, so
   `Effect.currentSpan` is `s1`, and it answers `() => some({ traceId: t1, spanId: s1, sampled: true })`.
   `AskerStamp`'s fill sees the caller's `Asker`, `board-token`, which wins over the layer's `the app`.
3. `stampAll` reads the entry once: plain, three keys, metadata a record. It builds `{ type, body, metadata: { asker:
   "forged" } }`, sets `trace`, then sets `asker` to `board-token`. The forged value is gone.
4. The memory ledger's `append` opens `ledger.append`, a child of `s1`. `check` counts the stamped metadata in the bytes;
   `decide` finds no such id; it keeps the entry at revision 1. The span holds the stream, id, type, bytes, answer,
   revision and position, and no slot.
5. A read gives the entry with `metadata: { asker: "board-token", trace: { traceId: t1, spanId: s1, sampled: true } }`.
   Telemetry's reader decodes `metadata.trace` with its schema; the app's reader decodes `metadata.asker`. Neither looks
   at the other.
6. The answer was lost; the route sends again in a new span `s2`. The stamps now say `s2`. `decide` compares type and
   body only, so the answer is the first `Placed`, nothing is kept, and the entry still says `s1` (C1's rule, through
   the stamps).
7. In a transaction the same route appends a comment and its audit line. `read` runs once before the transaction, and
   both `tx.append`s get `s1` and `board-token`. A step that throws keeps neither, as 2083 says.

## Generators

Every generator is an Effect `Arbitrary` in `kalfa/ledger/src/Ledger.test-support.ts`, beside slice 2's and 2083's, so
the package needs no fast-check. Each law applies, to each drawn value, one value made for every class it names, so
every class is reached in every run. A class that reuses an earlier class draws it whole. A class aimed at one guard
passes every guard before it. The test middlewares are made in the test support with `LedgerMiddleware.Service` and
`layer`: `Left` (slot `left`), `Right` (slot `right`), `Trace` (slot `trace`, from `Effect.currentSpan`) and `Who`
(slot `who`, requires a test `Caller` service).

- `stamped`: (a) a run of 1 to 20 appends over 1 to 4 streams, each entry drawn from slice 2's good bodies and `slots`
  (random slots, `{}`, slots with each edge name), with writer metadata left out, `{}`, random, or holding a value under
  `left` or `right` already (a forgery); (b) the values `Left` and `Right` answer: any JSON
  (`Arbitrary.schema(Schema.Json)`), none, and a different value on each call (a counter in the fill).
- `context`: (c) `Who`'s layer built with a `Caller` of one name, and calls made with no override, with
  `Effect.provideService(Caller, other)` around one call, and around a transaction.
- `traced`: (d) calls made inside 1 to 3 nested spans opened by the test, with the tracer held in memory, sampled and not
  (`Tracer` sampled flag drawn), and one call with no span at all, so `Trace` answers none.
- `resends`: (e) slice 2's `histories` resends (same stream, id, type and body, a JSON-equal body, a stale
  `expectedRevision`), sent again under stamps whose values have changed since the first send, plain and inside a
  transaction.
- `badParts`: (f) every case of slice 2's `shapes` and `sizes` (each bad part, a getter that throws, a Proxy, a bad
  metadata, the limit and one byte over counted with the stamps' bytes), sent through the wrapper with two stamps.
- `steps`: (g) 2083's `steps` (a), with stamps whose values change per call, and 2083's `abandoned` (d).
- `misbuilt`: (h) a `wrap` given two tags with one slot name, and one tag twice; (i) a fill that dies, and a per-entry
  function that throws, on a plain append and on the second `tx.append` of a step.
- `secretSlots`: (y) a generated secret as a slot value from `Left`, on an append that is kept, resent, refused as
  `IdReused`, `TooBig` and `BadEntry` for its body, and inside a transaction that keeps and one that throws. Each is
  looked for as is, JSON-escaped, base64, base64url and `encodeURIComponent`, with slice 1's `needles` and `showsAny`.

No law waits on real time: the clock is `TestClock`.

## Laws

Run caps: every property law runs 100 to 300 runs, in memory, under `it.effect`, as a row says. The tests step reports
any law over 10 s and lowers its runs, never its classes. Laws in `LedgerTest.ts` run through `MemoryLedger.test.ts`'s
call of `stamps`. The `stamps` laws wrap the `Subject`'s ledger themselves, so 2087 and 2088 run them unchanged. Ids are
`H`, new to the package.

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Kind (lint, type or test?) | Generator                                                                                      | Plant                                                                                                                                                                                                                                                   | Where                                                 |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| H1, the shapes: `Stamp` is exactly `(entry: NewEntry) => NewEntry`; a tag's service has exactly `fill`, an `Effect` with error `never` and requirement `never`; a tag class has a static `slot` of its literal name; `layer`'s `fill` with an error type is no call; `wrap`'s answer is `Layer<Ledger, never, Ledger \| A \| B>` for tags `A` and `B`; `keyof Ledger["Service"]` is unchanged                                                                               | type                       | type                                                                                           | give the service a `stamp: Stamp` field: red; let `fill` fail with `Failure`: red; type `wrap`'s requirements as `Ledger` alone: red                                                                                                                    | kalfa/ledger/src/LedgerMiddleware.types.test.ts       |
| H2, `requires` shows in the types: `Layer.Services` of `layer(Who, fill)` is exactly `Caller`; a `fill` that needs a service the tag did not declare is no call; a program on `wrap(Who)` with the memory ledger and without `Who`'s layer, or with it and without `Caller`, is no `Effect<_, _, never>` (`@ts-expect-error` on `Effect.runSync`), and with both it is                                                                                                      | type                       | type                                                                                           | type `layer`'s requirement as `never`: red; type `fill`'s requirement as `unknown`: red                                                                                                                                                                 | kalfa/ledger/src/LedgerMiddleware.types.test.ts       |
| H3, two stamps fill two slots: over (a) and (b), through `wrap(Left, Right)` every entry read back has `left` and `right` exactly as each fill answered (absent for none), every other slot the writer sent unchanged, a writer's value under `left` or `right` replaced or removed, and its type and body as sent; decoding `left` gives `Left`'s value and never `Right`'s; the order is the order given. 300 runs                                                        | test                       | Effect Arbitrary: stamped                                                                      | merge the writer's metadata over the stamped one: (a) red, the forgery survives; apply only the first tag: (b) red; keep the writer's value on none: (b) red; spread `right` into `left`'s slot: (b) red                                                | kalfa/ledger/src/LedgerTest.ts                        |
| H4, read once, in the caller's context: each plain append runs every fill exactly once and each transaction exactly once, whatever number of appends its step makes; every `tx.append` of one transaction gets the same values; a `Caller` provided around a call wins over the layer's, and a call with none gets the layer's. 200 runs                                                                                                                                    | test                       | Effect Arbitrary: stamped, context, steps                                                      | run the fills inside each `tx.append`: (g) red, the count is wrong; run a fill with the layer's context only: (c) red; read the fills once when the layer is built: (b) red, the counter does not move                                                  | kalfa/ledger/src/LedgerTest.ts                        |
| H5, nothing in the ledger reads a slot: every call of (a), (e), (f) and (g) through `wrap(Left, Right)` answers what the same call answers on a twin ledger, unwrapped, sent the entry the stamps made (the same `Placed` or the same refusal with the same part, the same `TooBig` counts), and the two logs read the same; every bad entry of (f) is refused naming the same part it is refused for unwrapped, and none dies. 300 runs                                    | test                       | Effect Arbitrary: stamped, resends, badParts, steps                                            | spread the caller's entry in `stampAll` without the one read: (f) red, a getter entry dies; stamp an entry whose metadata is no record: (f) red, BadEntry for metadata is lost; drop `options` on the way in: (e) red, a stale expectedRevision is kept | kalfa/ledger/src/LedgerTest.ts                        |
| H6, metadata takes no part in a resend: each resend of (e) under changed stamps answers the first `Placed`, keeps nothing new, and the entry keeps its first metadata, plain and inside a transaction. 200 runs                                                                                                                                                                                                                                                             | test                       | Effect Arbitrary: resends                                                                      | in `Checks.decide`, compare the kept metadata too: (e) red; in the wrapper, append under a new child id when the stamps changed: (e) red                                                                                                                | kalfa/ledger/src/LedgerTest.ts                        |
| H7, the trace slot comes back whole: for (d), the `trace` slot of each entry is exactly `{ traceId, spanId, sampled }` of the innermost span the test opened around the call (absent with no span), all three fields, and that span is the `ledger.append` span's parent; inside a transaction every entry holds the span around the transaction. 200 runs                                                                                                                  | test                       | Effect Arbitrary: traced                                                                       | wrap the fills in `Effect.withSpan("ledger.stamp")`: (d) red, the span id is the stamp's; read the fills inside the inner append's span: (d) red; write a slot's value as JSON text: (d) red, the slot is no record                                     | kalfa/ledger/src/LedgerTest.ts                        |
| H8, spans: each call of (a), (d) and (g) through the wrapper ends the same span names, counts and attribute keys as on the unwrapped twin, one `ledger.<call>` per call and no other span; [secrets] for every flow of (y), no span name, attribute, event, log line at any level, or text of the answer or refusal (`Cause.pretty`, `String`, `JSON.stringify`, `Inspectable.format`, every text reachable from its own properties) holds the secret in any form. 300 runs | test                       | Effect Arbitrary: stamped, traced, steps, secretSlots                                          | make `wrap`'s `append` an `Effect.fn("ledger.append")`: (a) red, two spans; `Effect.annotateCurrentSpan` the stamped metadata: (y) red; `Effect.logDebug` the stamped entry: (y) red                                                                    | kalfa/ledger/src/LedgerTest.ts                        |
| H9, a wrong build and a broken stamp fail loudly: building `wrap` with (h) dies with a defect naming the slot; a fill of (i) that dies, or a per-entry function that throws, makes the call die and keeps nothing, and in a transaction keeps none of the step's appends; the defect text holds no slot value. 200 runs                                                                                                                                                     | test                       | Effect Arbitrary: misbuilt, secretSlots                                                        | drop the duplicate check: (h) red, the second tag wins silently; catch a throwing function and append unstamped: (i) red                                                                                                                                | kalfa/ledger/src/LedgerTest.ts                        |
| M2, the wrapper with no stamp changes nothing: the memory ledger under `wrap()` passes `suite`, `transactions` and `spans` whole, at 100 runs                                                                                                                                                                                                                                                                                                                               | test                       | scenario: three calls on the memory ledger under `wrap()`; the suites carry the generated laws | skip the one read and spread the caller's entry: red through B1 and B4 (a getter entry dies); hand `tx.append` on unstamped and `append` stamped twice: red through T4                                                                                  | kalfa/ledger/src/MemoryLedger.test.ts                 |
| M1 (amended), the memory ledger itself: it also passes `stamps`                                                                                                                                                                                                                                                                                                                                                                                                             | test                       | scenario: one call of `stamps` on the memory ledger; the suite carries the generated laws      | make the memory ledger keep `{}` for every entry's metadata: red through this call (H3)                                                                                                                                                                 | kalfa/ledger/src/MemoryLedger.test.ts                 |
| E1 (amended), the root: `Root.LedgerMiddleware` is the very module `LedgerMiddleware.ts` makes, with `Service`, `layer`, `stamp` and `wrap`                                                                                                                                                                                                                                                                                                                                 | test                       | scenario: the root entry point at head; no generated input says what a module re-exports       | export a copy of `wrap` from the root: red                                                                                                                                                                                                              | kalfa/ledger/src/Package.test.ts                      |
| `lint:boundaries` and P1 (unchanged), the core imports no kalfa package                                                                                                                                                                                                                                                                                                                                                                                                     | lint and test              | lint: `boundary-rules.json` covers every file of kalfa/ledger; P1 reads the manifest           | import `../../config/src/index.ts` in `LedgerMiddleware.ts`: red (B19 relative-import-crosses-workspace); a bare `@kalfa/...` name needs a manifest edge, which P1 refuses                                                                              | boundary-rules.json, kalfa/ledger/src/Package.test.ts |

Why H5 is a test, not lint: the claim is about what the ledger answers, and any branch on a slot's content that changes
an answer turns the twin comparison red, wherever it is written. A lint rule could only ban some spellings of a read.
No law here needs the real machine; 2087 and 2088 run `stamps` on their own providers.

### Each acceptance criterion and its law

| Ticket's criterion                                                                                               | Laws                                                          |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| a middleware is a tag plus a Layer, and what it `requires` shows in the types                                    | H1, H2                                                        |
| a stamp is a plain `entry => entry`, read once before a call or a transaction, and fills every append inside one | H1, H4, H7                                                    |
| two stamps from two packages fill two named slots, and each reads back only its own                              | H3                                                            |
| nothing in the ledger reads a slot                                                                               | H5                                                            |
| metadata takes no part in a resend; the entry keeps its first metadata                                           | H6                                                            |
| a trace-shaped test slot comes back whole                                                                        | H7                                                            |
| one `ledger.<call>` span, no slot content in it                                                                  | H8                                                            |
| the core imports no kalfa package; the three packages' stamps are not built here                                 | `lint:boundaries`, P1; the files table names no other package |

## Is this a setting?

- Which stamps an app uses: no. It is a Layer the app composes in code, and a setting cannot name a Layer; leaving one
  out must fail to compile (H2), which a setting could not do.
- A slot's name: no. It is a package's own constant, like a stream name, and a reader decodes by it.
- The stamps' order: no, the order `wrap` is given, in code. With one slot per tag the order changes only what a later
  fill sees of an earlier one's slot.
- The suite's runs and timeout: yes, already, as `SuiteOptions`.

## What fact is lost if it is not recorded now

- **Who asked, and the writer's span.** That is this ticket: an entry written before a stamp exists never gets one, so
  job 1's first records need it. 2667 and 2668 still have to declare the who-asked stamp (see Findings).
- **The writer's whole span context.** Kept: trace id, span id and sampled (H7), so a reader can link to the writer's
  span and not only its trace.
- **That a slot was forged.** Not kept: the stamp replaces it (D4). A writer's forged value is never evidence the log
  needs; the request that sent it is in its span.

## Files

| File                                            | Owner | Product lines expected | Change                                                                                                                                                                                       |
| ----------------------------------------------- | ----- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| kalfa/ledger/src/LedgerMiddleware.ts            | build | 95                     | new: `Stamp`, `LedgerMiddleware`, `ServiceClass`, `Service`, `layer`, `stamp`, `wrap`, the stamped handle, with their docs                                                                   |
| kalfa/ledger/src/internal/checks.ts             | build | 8                      | `parts`, step 3's one read of the caller's entry, moved out of `check` so the wrapper reads the entry the same way                                                                           |
| kalfa/ledger/src/index.ts                       | build | 1                      | `export * as LedgerMiddleware from "./LedgerMiddleware.ts"` (shared with 2086)                                                                                                               |
| kalfa/ledger/README.md                          | build | docs                   | a section "Stamps": declaring a tag, its layer and what it requires, `wrap`, read once per call, a slot owned by its stamp, no span; the `/test` paragraph names `stamps` (shared with 2086) |
| kalfa/ledger/src/LedgerTest.ts                  | tests | tests                  | new export `stamps` with H3 to H9 (shared with 2086)                                                                                                                                         |
| kalfa/ledger/src/Ledger.test-support.ts         | tests | tests                  | the generators of `## Generators` and the four test middlewares (shared with 2086)                                                                                                           |
| kalfa/ledger/src/LedgerMiddleware.types.test.ts | tests | tests                  | new: H1, H2                                                                                                                                                                                  |
| kalfa/ledger/src/MemoryLedger.test.ts           | tests | tests                  | M1 amended: runs `stamps`; M2: the three suites under `wrap()` (shared with 2086)                                                                                                            |
| kalfa/ledger/src/Package.test.ts                | tests | tests                  | E1 amended (shared with 2086)                                                                                                                                                                |
| kalfa/ledger/package.json                       | none  | 0                      | no change: the root entry point carries the module, no new dependency                                                                                                                        |
| kalfa/ledger/GLOSSARY.md                        | none  | 0                      | no change: stamp, slot and metadata are already Ledger's words, and this plan names nothing new a caller sees                                                                                |
| boundary-rules.json                             | none  | 0                      | no change: kalfa-ledger already imports only kalfa-diagnostics                                                                                                                               |

Not touched: `Ledger.ts`, `MemoryLedger.ts`, `Entry.ts`, `internal/spans.ts`, `Ledger.types.test.ts`.

## Existing tools

- The tag maker: Effect's `RpcMiddleware.Service` (read, followed in shape: a class with static options and a type-only
  `[TypeId]` carrier). Not reused directly: its service value is a server handler wrapper with RPC request options, and
  this one is a fill.
- The per-call context: `RpcMiddleware.layerClient`'s `Effect.updateContext` with `Context.merge` (followed as is).
- The entry's one read: `check`'s step 3 in `internal/checks.ts` (moved to `parts` and called by both).
- The span: `Effect.currentSpan` and `Effect.option` (used by the test middleware; the product module reads no span).
- The decorated service: `Layer.effect(Ledger, ...)` over `yield* Ledger`, the plain Effect way to wrap a service.
  Searched npm and the installed packages for a ledger or event-store stamp; found none that fits an Effect `Layer`.

## Calls taken

- One pull request (90%): about 105 product lines, and a stamp is only useful with its laws.
- Fills run once per call, before the inner call (90%); no new span (90%).
- A bad entry is handed on unstamped (85%); `fill` cannot fail (85%); a slot's value is `Schema.Json` (85%).
- No slot reader in the core (80%); a slot's name is any text (80%); the trace stamp sees the writer's span (80%).
- `wrapRemote` lands with whichever of 2084 and 2086 lands second (80%).
- The four doubts at the top: 75% each.

## Validation

- The tests step runs its changed files by path, then `pnpm format` and `pnpm lint`.
- The build runs the same narrow files, `pnpm format` and `pnpm lint`. The lead runs the affected tests, `pnpm check`
  and `pnpm typecheck` once at the end; CI runs the rest.

## Size

1. Stamps, with their laws: about 105 product lines (`LedgerMiddleware.ts` 95, `internal/checks.ts` 8, `index.ts` 1),
   plus the README, `LedgerTest.ts`, the test support and the type test. About 120 if `wrapRemote` joins (Sequencing).

About 3 agent hours, 75% sure. The doubt is H2's type laws on a `Layer` (a `@ts-expect-error` on a requirement can pass
for the wrong reason) and M2's three suites at double length. Budget basis, at the list prices of the Opus model the
pipeline runs, priced from 2083's run: about $12 for the tests step, $8 for the build, $6 for the review, and one likely
send-back at about $10.

Estimate: 4 steps, $36

## New names

- `LedgerMiddleware` (the module and the tag's service type): the ticket's code name, after Effect's `RpcMiddleware`;
  prose says stamp.
- `Stamp` (the type): Ledger's glossary word, given as code.
- `Service`, `layer`, `stamp`, `wrap`, `wrapRemote` (later): the module's calls, Effect's names for a tag maker and a
  layer, and two verbs.
- `fill`: what a tag's service gives, the verb the glossary already uses ("its own slot, filled in").
- `stamps` (`LedgerTest.ts`): the law suite, beside `suite`, `transactions` and `spans`.
- `parts`, `stampAll`, `stamped`: code names, internal.

No glossary change: every caller-facing word here is already in `kalfa/ledger/GLOSSARY.md`.

## Records

- `kalfa/ledger/README.md` records stamps: the tag and its slot, the layer and what it requires, the caller's context,
  `wrap`, read once per call, a slot owned by its stamp, no span and no slot in spans.
- No decision record: the shape is 1764's resolution and Effect's `RpcMiddleware`, and the rest picks how the code does
  what that resolution says.

## What this cannot tell us

- Nothing here was built or type-checked. `Context.merge`'s order (which side wins) was read in `layerClient`'s use, not
  run.
- Whether a per-request asker can be required in the types: it cannot while the Ledger's calls require nothing (D3).
  An app that gives a default at the top and forgets the per-route override records the default, and no type says so.
  2085's admissions could refuse an entry whose asker is the default; that is the app's call in 2667.
- Whether the stub in 2088 keeps `wrap` on the caller's side as D2 assumes: its plan says.
- How 2087's SQLite and 2088's object do under `stamps`: they run it there.

## Open questions

None for the owner. Each doubt picks how the code does what 1764's resolution and decisions 1807, 1874 and 1881
already say; the lead's read and the review settle them. D1 is the one to read closely: it keeps the resolution's
`entry => entry` type but has the package hand only its slot's value.

## Findings

- **No ticket on job 1's map declares the who-asked stamp.** The map's decision 4 and its comment of 2026-11-30 say the
  asker's name "goes into the record", and the lead's brief says stamps carry it. But 2667's body says "the entry shape
  is declared once in the app" (https://github.com/kamp-us/tea-fabrika/issues/2667, Records line), which reads as the
  asker in the body, and Identity's sender stamp is not on the map. Either 2667 declares an app stamp (`asker`, as in
  this plan's opening block) on top of this module, or it keeps the asker in the body and no stamp is used on job 1's
  path. 2667's plan should say which.
- **Job 1 needs `wrapRemote`, which depends on 2086.** The app writes through 2088's stub, a `RemoteLedger`; this module
  can only wrap a `Ledger` until 2086 lands (see Sequencing).
