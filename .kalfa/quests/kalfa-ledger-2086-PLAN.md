
Plancheck-Version: 3

# Plan: @kalfa/ledger, wait for a stream to grow, list streams, and the RemoteLedger type (ticket 2086)

This is the kalfa packages (`kalfa/`), new work. It is not today's frozen version and not `next/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2086. It builds on ticket 2082 as merged in
https://github.com/kamp-us/tea-fabrika/pull/2401 (main 3b12f8a8d): the `Ledger` service with `append` and `read`, the
memory ledger (`@kalfa/ledger/memory`), the laws every provider passes (`@kalfa/ledger/test`) and the spans. This pull
request adds two calls, `wait` and `streams`, to the memory ledger with their laws, and declares `RemoteLedger`, the
Ledger without `transaction` (decision 0076). One pull request, about 105 product lines, and it closes the ticket.

Today's ledger in `next/packages/libfabrika/src/ledger/` is read as a map and left alone. Words:
`kalfa/ledger/GLOSSARY.md` (stream, revision, head, append, read, wait, remote ledger, failure) and the Shared names,
`kalfa/GLOSSARY.md`. The glossary already holds "Wait" and "Remote ledger", so this plan coins no domain word.

```ts
// The whole idea, a sketch. Calls named here were read in Effect 4.1.3; nothing was type-checked.
import { Effect, Stream } from "effect"
import { EntryId, Ledger, RemoteLedger, Revision } from "@kalfa/ledger"
import * as MemoryLedger from "@kalfa/ledger/memory"

// Read code asks for the small type, so it runs in the app and, after 2090, in a command over a connection.
const nextResult = (after: Revision) =>
  Effect.gen(function* () {
    const ledger = yield* RemoteLedger
    const grown = yield* ledger.wait("ci/results", after)            // Effect<Revision, Failure>: at once, or once it grows
    const names = yield* Stream.runCollect(ledger.streams("ci/"))    // Stream<string, Failure>: each name once
    return { grown, names }
  })

const program = Effect.gen(function* () {
  const ledger = yield* Ledger
  const fiber = yield* Effect.forkChild(nextResult(Revision.make(0)))   // waits: ci/results is empty
  yield* ledger.append("ci/requests", EntryId.make("req-7f3a"), { type: "Requested", body: {} })  // no wake: another stream
  yield* ledger.append("ci/results", EntryId.make("res-7f3a"), { type: "Passed", body: {} })      // revision 1: the wait answers 1
  return yield* fiber.await
}).pipe(Effect.provide(MemoryLedger.layer()))   // one build gives both Ledger and RemoteLedger
```

## Doubts

Each is a call this plan takes and builds on. Each is under 80% sure, so it says what would settle it.

- **D1. The laws already in `suite` keep asking for `Ledger`; only the new laws ask for `RemoteLedger` (75%).** The
  `Subject` now gives `Layer<Ledger | RemoteLedger, E>`, so every provider must give both, and G1 proves the two are one
  ledger. Moving A1 to X4 to `RemoteLedger` now would let 2090 run them over its two halves with only a narrower
  `Subject`, but it rewrites every law body in the file ticket 2083 is also editing. What settles it: 2090's plan, which
  needs a `Subject` that gives `RemoteLedger` alone and can move the old laws then, in one mechanical change.
- **D2. `streams` promises no order (75%).** The ticket asks for each matching name once and only matching names. Today's
  SQLite store sorts by name and pages by it, but SQLite compares UTF-8 bytes and JavaScript compares UTF-16 units, which
  differ above U+E000, so a promised order would hold two providers to two different sorts. The memory ledger gives the
  names in its map's order. What settles it: the first state page that lists changes (job 8 of issue 1707), if it needs
  an order from the Ledger and not its own sort.
- **D3. A wait on a stream name that no append would take waits like a wait on an empty stream, until it is interrupted
  (70%).** It is the same rule as `read`, where such a name reads nothing, and it costs no code: no append can ever make
  that stream grow. A defect would be louder, but a stream name is `string` in the types, so this is a value, not a type
  hole. What settles it: 2090's wire decode, which may refuse such a name before the Ledger sees it, or the first caller
  that hangs on one.
- **D4. The wait span's `messaging.operation.type` is `receive`, and the streams span has none (75%).** OpenTelemetry's
  five types are `create`, `send`, `receive`, `process` and `settle`. A wait is a pull by a consumer, which `receive`
  names; listing stream names is not a messaging operation, so a made-up value would be worse than none. What settles it:
  a reading of the messaging spans page for a list or metadata operation; it was fetched for 2082's plan, not this one.

## Searched first

- The ticket whole; its parent https://github.com/kamp-us/tea-fabrika/issues/1764 with the resolved protocol comment
  (the call list, "wait: Effect<Revision, Failure>", "streams(prefix): Stream<string, Failure>", "parked and woken are
  Cloudflare's") and the owner's answers; the resolution on https://github.com/kamp-us/tea-fabrika/issues/1876 (an
  append never calls into a program, a failed wake never fails the append, a wake is a hint).
- Sibling tickets for what they need from this one: 2083 (transaction, planned in parallel), 2087 and 2088 (run every
  law in `/test`), and 2090 (the command's half gives `RemoteLedger`; "every law for `append`, `read`, `wait` and
  `streams` in `/test` passes through the two halves").
- Decisions 0076 and 0090 whole; 0063 by its span rules. 0076's sketch types `read` as `Stream<Entry, Failure>`; main
  types it `Stream<Entry, EmptyTypes | Failure>`, and the ticket says `RemoteLedger` has "the same types as `Ledger`'s",
  so main's types win. 0090 says `RemoteLedger`'s `append` takes `expectedRevision`.
- The approved plan of 2082 slice 2, `.kalfa/quests/kalfa-ledger-append-read-PLAN.md`, whole, and its doubts.
- Open `doubt` issues for ledger plans: https://github.com/kamp-us/tea-fabrika/issues/2434 (the memory read takes its
  entries at the call; this plan's `streams` takes its names the same way, so the same doubt covers it) and
  https://github.com/kamp-us/tea-fabrika/issues/2433 (`AdmissionRefused.reason` is text; untouched here).
- Follow-ups of 2401: https://github.com/kamp-us/tea-fabrika/issues/2418 (a defect message built with `String()` of the
  caller's value throws `TypeError`) is folded in, since `wait` and `streams` guard their arguments the same way;
  https://github.com/kamp-us/tea-fabrika/issues/2417 (a deep body overflows the resend compare) is not (see Findings).
- `rg -il` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` for "wait|waiter|wake",
  "RemoteLedger|remote ledger", "streams\(|list streams|prefix" and "SubscriptionRef|PubSub|Latch". Every ledger hit
  read; the patterns read are `effect-services-and-layers.md` (a service's type is written out; for `next/`, read as a
  model) and `effect-state-and-time.md` (state many fibers touch is one ref, changed in one modify).
- The code as built on main (f336b76a4): every product file under `kalfa/ledger/src/`, `LedgerTest.ts`'s `Subject` and
  `suite`, the D1 type law in `Ledger.types.test.ts` (it pins `keyof Service` to `"append" | "read"`), the law ids in
  use (A1 to A6, B1 to B4, C1 to C3, D1 to D6, E1, F1 to F3, I1 to I3, K1 to K4, L1 to L3, M1, P1, R1, S1 to S3, V1,
  X1 to X4), and the L1 lint law's file list.
- Installed versions in `pnpm-lock.yaml`: `effect` 4.1.3 (patched; nothing here leans on the patch), `vitest` 5.0.5. In
  Effect 4.1.3, read: `SubscriptionRef.make` (an unbounded `PubSub` with `replay: 1`), `SubscriptionRef.modify` (sync
  under a one-permit semaphore, then `PubSub.publishUnsafe`, which never waits on a subscriber),
  `SubscriptionRef.changes` (the current value, then every change), `Stream.runHead`, `Stream.unwrap`,
  `Layer.effectContext`, `Context.make` and `Context.add`, and `Layer`'s variance (`Layer<in ROut, ...>`, so a
  `Layer<Ledger | RemoteLedger>` is a `Layer<RemoteLedger>`).

## How others do it

- **Erlang/OTP** (from memory, not fetched): a `gen_server` that owns the log keeps a list of waiting callers and
  answers each later with `gen_server:reply/2`; the writer sends a message and never runs the waiter's code, and a
  monitor drops a waiter that died. Here the writer publishes one value and each waiter's own fiber decides.
- **Elm** (from memory): a subscription is data the runtime delivers as a message; the producer never calls the
  subscriber. The same rule as issue 1876's "no reader's code is part of an append".
- **EventStoreDB, now KurrentDB** (from memory, not fetched): a catch-up subscription reads a stream from a revision and
  then gets each new event; stream names are listed through the `$streams` system stream. Wait is the smaller half of the
  subscription: one answer, then the caller reads.
- **PostgreSQL `LISTEN`/`NOTIFY`** (from memory): a notification is delivered only once its transaction commits. This is
  "a wait finishes only after the entry is kept".
- **Effect** (read in 4.1.3): `SubscriptionRef` is a ref whose every committed change is published to an unbounded
  `PubSub` with the last value replayed to a new subscriber, so a subscriber sees the value now and then each change. It
  is the memory ledger's state ref and its bell in one value.
- **Today's version** (`next/packages/libfabrika/src/ledger/internal/ledgerStore.ts`, read as a map): `wait` answers
  `ready` with the head at once, or `parked` and leaves a ring row; the rings fire after the commit and a failed ring is
  dropped. `streams` matches with `substr(stream, 1, length(?)) = ?`, not `LIKE`, so `%` and `_` are plain characters,
  and pages by name. The kalfa protocol folds `parked` into the provider: a caller sees one `Effect` that answers.

## The shape

### Files

```text
kalfa/ledger/src/
  Ledger.ts              RemoteLedger, the four calls written out; Ledger's type is RemoteLedger's (2083 adds transaction)
  MemoryLedger.ts        the state ref becomes a SubscriptionRef; wait and streams; one build gives both services
  internal/spans.ts      the wait and streams span starts, kalfa.ledger.prefix and kalfa.ledger.stream_count
  internal/checks.ts     describe(value): a value named in a defect, without calling the caller's code (closes 2418)
  index.ts               a doc line: RemoteLedger joins the list; the export is already `export *`
```

### The types

```ts
// kalfa/ledger/src/Ledger.ts, a sketch.
/**
 * The Ledger as a client reaches it over a connection: append, read, wait and streams, and no transaction (decision 0076).
 * Each package's read code asks for this, so it runs the same in the app and in a command. A layer that gives Ledger gives this too.
 */
export class RemoteLedger extends Context.Service<
  RemoteLedger,
  {
    readonly append: (stream: string, id: EntryId, entry: NewEntry, options?: AppendOptions) => Effect.Effect<Placed, Refusal | Failure>
    readonly read: (stream: string, after: Revision, options?: ReadOptions) => Stream.Stream<Entry, EmptyTypes | Failure>
    /** Answers a revision past `after` once the stream has grown past it: at once when it already has. */
    readonly wait: (stream: string, after: Revision) => Effect.Effect<Revision, Failure>
    /** The names of the streams that hold an entry and start with `prefix`, each once, in no promised order. */
    readonly streams: (prefix: string) => Stream.Stream<string, Failure>
  }
>()("@kalfa/ledger/Ledger.RemoteLedger") {}

/** The Ledger: everything RemoteLedger has. Ticket 2083 adds `& { readonly transaction: ... }` here. */
export class Ledger extends Context.Service<Ledger, RemoteLedger["Service"]>()("@kalfa/ledger/Ledger") {}
```

- The key is `@kalfa/ledger/Ledger.RemoteLedger`: the package, the file, then `.Name` because the service is named
  otherwise than its file, as the repo's service pattern says. One file, not a new `RemoteLedger.ts`, so the L1 lint
  law's file list does not change (85%).
- `RemoteLedger`'s type is the one written out, and `Ledger`'s refers to it, so the two cannot drift and "the same types
  as `Ledger`'s" holds by construction. Code that asks for `RemoteLedger` and calls `transaction` does not compile because
  the type has no such key, before 2083 and after it (D7).

### The memory ledger

```ts
// kalfa/ledger/src/MemoryLedger.ts, a sketch of what changes.
const state = yield* SubscriptionRef.make(EMPTY)               // was Ref.make; append's one modify becomes SubscriptionRef.modify

const headOf = (current: State, stream: string): Revision =>
  Revision.make(Option.match(HashMap.get(current.streams, stream), { onNone: () => 0, onSome: (held) => held.entries.length }))

const wait = Effect.fn("ledger.wait")(function* (stream: string, after: Revision) {
  yield* Effect.annotateCurrentSpan({ ...Spans.waitStart, [Spans.Attribute.after]: after })
  if (!isRevision(after)) {
    return yield* Effect.die(new Error(`after must be a revision, a whole number from 0: got ${Checks.describe(after)}`))
  }
  if (Checks.isName(stream)) yield* Effect.annotateCurrentSpan(Spans.Attribute.destination, stream)
  // The value now, then each change: a state is published only once the modify that made it has set it.
  const grown = yield* SubscriptionRef.changes(state).pipe(
    Stream.map((current) => headOf(current, stream)),
    Stream.filter((head) => head > after),
    Stream.runHead,                                              // the changes never end, so this is always Some
  )
  const revision = Option.getOrThrow(grown)                     // a sketch: the build picks how an unreachable None ends
  yield* Effect.annotateCurrentSpan(Spans.Attribute.revision, revision)
  return revision
})

const list = Effect.fn("ledger.streams")(function* (prefix: string) {
  yield* Effect.annotateCurrentSpan(Spans.streamsStart)
  if (!Predicate.isString(prefix)) {
    return yield* Effect.die(new Error(`prefix must be text: got ${Checks.describe(prefix)}`))
  }
  // A prefix with a lone surrogate starts no name a stream can have, since step 1 refuses those (class (k)).
  const names = Checks.isText(prefix)
    ? Array.from(HashMap.keys((yield* SubscriptionRef.get(state)).streams)).filter((name) => name.startsWith(prefix))
    : []
  if (Checks.isText(prefix)) yield* Effect.annotateCurrentSpan(Spans.Attribute.prefix, prefix)
  yield* Effect.annotateCurrentSpan(Spans.Attribute.streamCount, names.length)
  return Stream.fromIterable(names)
})

const ledger = Ledger.of({ append, read: ..., wait, streams: (prefix) => Stream.unwrap(list(prefix)) })
return Context.make(Ledger, ledger).pipe(Context.add(RemoteLedger, ledger))   // in Layer.effectContext: one build, both services
```

- **Why `SubscriptionRef` (85%).** It is the ref the memory ledger already has plus a bell, from Effect itself. Its
  `modify` sets the value and then publishes it to an unbounded `PubSub`, so the decision and the keep stay one step (K2
  holds), a state is published only after it is kept, and the append never waits on a subscriber: `publishUnsafe` puts
  the value in each subscriber's queue and returns. A waiter that never reads again only grows its own queue. A waiter
  that is interrupted ends its subscription with its scope. Each waiter's own fiber runs the filter, so no reader's code
  is part of an append (issue 1876).
- **The answer is the first head past `after` that the waiter sees (85%).** For a waiter that subscribed at or below its
  `after`, that is exactly the revision of the entry that took it past; for one already past, it is the head now. The
  laws ask only `after < answer <= head`, so a provider that answers the head when it wakes passes too.
- A stream exists once it holds an entry: `place` adds it to the map only for a fresh entry, so a stream whose every
  append was refused is never listed (class (j)). This is today's code; the law pins it.
- `streams` takes its names when it runs, as `read` takes its entries (issue 2434's doubt covers both).
- `Checks.isText(value)`: text with no lone surrogate, empty allowed; `isName` becomes `isText(value) && value !== ""`.
  `Checks.describe(value)` names a value by `typeof` and, for a primitive that is not a symbol, its `JSON.stringify` or
  `String`; it never reads an object's properties or prototype, so a null-prototype object, a `Proxy` or a `Symbol` never
  throws inside the message. `read`'s two messages use it too, which closes issue 2418.

### Spans

By the rules of #2082: made with `Effect.fn`, OpenTelemetry's messaging names first, `kalfa.ledger.*` for the rest, and
an attribute set only once the check for its value has passed.

| Span | Always | Once checked | On the answer |
|---|---|---|---|
| `ledger.wait` | `messaging.system.name` `kalfa.ledger`, `messaging.operation.name` `wait`, `messaging.operation.type` `receive`, `kalfa.ledger.after` | `messaging.destination.name` when the stream is a name step 1 takes | `kalfa.ledger.revision`, the revision answered |
| `ledger.streams` | `messaging.system.name` `kalfa.ledger`, `messaging.operation.name` `streams` | `kalfa.ledger.prefix` when the prefix holds no lone surrogate | `kalfa.ledger.stream_count`, the count of names given |

A wait span lasts as long as the wait. The memory ledger raises no `Failure`, so neither span carries `error.type` here;
a provider that fails sets it as `append` does. `messaging.batch.message_count` is not used for names: it counts
messages.

### Who gives which service

| Layer | Gives |
|---|---|
| `MemoryLedger.layer(settings?)` | `Ledger \| RemoteLedger`, one ledger under both keys |
| a `Subject`'s `ledger(settings)` in `LedgerTest.ts` | `Layer<Ledger \| RemoteLedger, E>`, so a provider that gives only `Ledger` does not compile as a subject |
| 2087's SQLite, 2088's Cloudflare (later) | both, the same way: one `Context.add` line |
| 2090's command half (later) | `RemoteLedger` alone; its plan narrows the `Subject` for it (D1) |

## One value traced: CI waits for a result while other appends land

1. The log holds 4 entries on other streams; `ci/results` is empty. A reader asks `RemoteLedger.wait("ci/results", 0)`.
   The span opens with `after` 0 and the stream's name. The waiter subscribes to the changes and gets the state now:
   head 0, not past 0, so it keeps waiting. No row, timer or fiber of the ledger's is left behind; the subscription is
   the waiter's own.
2. CI appends `req-7f3a` to `ci/requests`. One `SubscriptionRef.modify` keeps it at position 5 and publishes the new
   state. The waiter's fiber sees `ci/results` still at 0 and keeps waiting. The append answered `Placed` before the
   waiter ran.
3. A second writer appends `res-1` to `ci/results` with `expectedRevision: 3`. `decide` answers `RevisionConflict`, the
   modify returns the state as it was, and it is published again. The waiter sees head 0 and keeps waiting.
4. The first writer appends `res-7f3a` to `ci/results` with `expectedRevision: 0`. It is kept at revision 1, position 6,
   and the new state is published after it is set. The waiter sees head 1, past 0, and answers `1`. Its span gets
   `kalfa.ledger.revision` 1 and ends. A read of `ci/results` after 0 right now gives the entry at revision 1.
5. A state page asks `streams("ci/")` and gets `ci/requests` and `ci/results`, each once, in no promised order; the span
   has `kalfa.ledger.prefix` `ci/` and `kalfa.ledger.stream_count` 2. `streams("ci/requests")` gives one name;
   `streams("ci_")` gives none, since `_` is a plain character.

## Generators

Every generator is an Effect `Arbitrary` in `kalfa/ledger/src/Ledger.test-support.ts`, beside 2082's, so the package
needs no fast-check. As in 2082's laws, each law applies to each drawn value one value made for every class it names, so
every class is reached in every run. The class ids below are this plan's own; the letters in 2082's plan are not reused
by meaning. A class aimed at one check passes every check before it.

- `waits`: a drawn history of 0 to 30 appends over 2 to 5 streams, then waits started on it, then more appends:
  (a) a wait whose stream is already past `after` (`after` from 0 to head minus 1), with no append after it;
  (b) a wait at the head or past it: `after` equal to the head, the head plus 1 to 3, and 0 on an empty stream, then
  appends to that stream one at a time until it passes `after`;
  (c) appends to other streams while a wait is open: names that the waited name starts with (`ci` for `ci/results`),
  names that start with it (`ci/results2`, `ci/results/7`), the same name in other letter case, and the same id and body;
  (d) appends to the waited stream that keep nothing, each passing every check before its own: a resend that answers the
  first `Placed`, an `IdReused`, a `RevisionConflict`, a `BadEntry` for the body and a `TooBig` under a small limit;
  (e) 2 to 8 waits open at once, on one stream with different `after`s and on several streams, all started before one
  drawn interleaving of appends;
  (f) waits whose code after the answer never ends (`Effect.never`), and waits interrupted while open, beside a wait that
  must still finish;
  (g) an `after` through a cast of `-1`, `1.5`, `NaN`, text, `null`, a null-prototype object and a `Symbol`;
  (h) a wait on a stream name step 1 refuses (empty, a lone surrogate), with appends to every other stream after it.
- `names`: a drawn set of streams written by a drawn interleaving, and a list of prefixes asked:
  (i) stream names that share prefixes (`ci`, `ci/`, `ci/requests`, `ci/requests/7`, `cj`), differ only in letter case
  (`CI/x`), hold characters that are wildcards in SQL `LIKE` or `GLOB` or in a regular expression (`%`, `_`, `*`, `?`,
  `[`, `.`, `\`), and hold 2-, 3- and 4-byte characters, each stream with 1 to 6 entries; prefixes that are empty, a
  whole stream name, a proper prefix, a whole name plus one character, and a wildcard character in place of a plain one;
  (j) streams whose every append was refused (a `BadEntry` for the body, a `TooBig`, and a `RevisionConflict` on an empty
  stream with `expectedRevision` 1), beside streams that kept an entry;
  (k) a prefix that is not well-formed: the lone high surrogate that starts a stream's first 4-byte character (`\uD83D`
  for a stream `😀x`), and a lone low surrogate;
  (l) a prefix through a cast that is not text: `undefined`, `7`, `null`, a null-prototype object and a `Symbol`.
- `handles`: (m) a drawn interleaving whose appends, reads, waits and lists alternate between the `Ledger` and the
  `RemoteLedger` that one build of the subject gives.

No law waits on real time: the clock is `TestClock`. A law that must show a wait has not yet finished shows it by the
answer it later gives: every wrong early answer in the plants below is a revision not past `after`, or a revision the
waiter's own read, made right after its answer, does not yet hold. The tests step may add a `Fiber.poll` after the
provider is quiet, but no law passes or fails on a count of yields.

## Laws

Run caps: every property law runs 100 to 300 runs, in memory, under `it.effect`, as its row says. The tests step reports
any law over 10 s and lowers its runs, never its classes. Laws in `LedgerTest.ts` run through
`kalfa/ledger/src/MemoryLedger.test.ts`'s calls of `suite` and `spans`, which need no change.

| Law | Kind (lint, type or test?) | Generator | Plant | Where |
|---|---|---|---|---|
| D1 (amended), the calls' types: the service has exactly `append`, `read`, `wait` and `streams`; `wait(stream, after)` is `Effect<Revision, Failure>` and `streams(prefix)` is `Stream<string, Failure>`; a wait with a plain number for `after`, a wait with no `after` and a list with no prefix do not compile | type | type | give `wait` the error `EmptyTypes \| Failure`: red; type `after` as `number` (the plain-number line compiles): red; answer `Stream<string, never>` from `streams`: red; leave `wait` off the service: red | kalfa/ledger/src/Ledger.types.test.ts |
| D7, RemoteLedger's type: its keys are exactly `append`, `read`, `wait` and `streams`, each the same type as `Ledger`'s (with `expectedRevision` and `RevisionConflict` in `append`); a call of `transaction` on it does not compile; `Ledger["Service"]` is assignable to it; `MemoryLedger.layer()` is `Layer<Ledger \| RemoteLedger>`; a `Layer<Ledger>` alone is no `Subject` | type | type | add `transaction` to RemoteLedger's type (the `@ts-expect-error` line compiles): red; type RemoteLedger's `read` error as `Failure` alone, as decision 0076's sketch did: red; type `layer` as `Layer<Ledger>`: red; type the Subject's layer as `Layer<Ledger, E>`: red | kalfa/ledger/src/Ledger.types.test.ts |
| W1, a wait answers at once when the stream is already past `after`: with no append after it, it answers a revision `r` with `after < r <= head`. 300 runs | test | Effect Arbitrary: waits | skip the value now and wait only for the next change (drop the replayed state): (a) red, the wait never answers and the law's timeout fires | kalfa/ledger/src/LedgerTest.ts |
| W2, a wait answers once the stream grows past `after`: a wait at or past the head answers only after the append that takes the head past `after`, with `after < r <= head`, and the waiter's own read made right after its answer holds revision `r`; appends to other streams, and appends to the waited stream that keep nothing, never answer it. 300 runs | test | Effect Arbitrary: waits | answer on the first append to the stream, whatever its revision: (b) red, an `after` of head plus 2 answers too soon; wake on any append in the log and answer the stream's head: (c) red; match the waited stream with `startsWith`: (c) red; wake on every append call to the stream, kept or not, and answer the head: (d) red | kalfa/ledger/src/LedgerTest.ts |
| W3, many waits: every wait open at once answers exactly when its own stream passes its own `after`, with `after < r <= head` and its own read holding `r`. 200 runs | test | Effect Arbitrary: waits | keep one waiter per stream, the last replacing the one before: (e) red | kalfa/ledger/src/LedgerTest.ts |
| W4, the append never waits on a reader: with waits whose code after the answer never ends, and waits interrupted while open, every append still answers its `Placed`, the log keeps counting, and a wait opened beside them still answers. 200 runs | test | Effect Arbitrary: waits | in the memory ledger, make the append await each woken waiter's code (a `Deferred` per waiter that it completes after its own code, joined by the append): (f) red, the append hangs | kalfa/ledger/src/LedgerTest.ts |
| W5, a wait's own guards: a bad `after` through a cast dies with a defect whose message names `after`, never a typed error and never a `TypeError` of its own; a wait on a stream name step 1 refuses gives no defect and no answer while every other stream grows, and ends when interrupted; neither changes what a later read or wait gives. 200 runs | test | Effect Arbitrary: waits | clamp a bad `after` to 0: (g) red, it answers; build the message with `String(after)`: (g) red, a null-prototype object or a `Symbol` throws a `TypeError` that names nothing; throw on a lone-surrogate stream name: (h) red, a defect | kalfa/ledger/src/LedgerTest.ts |
| N1, streams lists by prefix: `streams(prefix)` gives every name that holds an entry and starts with the prefix, each once, and no other name, compared as sets; the empty prefix gives every stream. 300 runs | test | Effect Arbitrary: names | match with a `LIKE`-style pattern where `_` is any one character and `%` any run: (i) red; give a name once per entry: (i) red; compare without letter case: (i) red; match with `includes` in place of `startsWith`: (i) red | kalfa/ledger/src/LedgerTest.ts |
| N2, only kept streams exist: a stream whose every append was refused is never listed, under any prefix that would match it, and a later kept append lists it once. 200 runs | test | Effect Arbitrary: names | add the stream to the map before the decision, so a refused append leaves an empty stream: (j) red | kalfa/ledger/src/LedgerTest.ts |
| N3, a list's own guards: a prefix that is not well-formed lists nothing; a prefix through a cast that is not text dies with a defect whose message names `prefix`, never a `TypeError` of its own; neither changes what a later list gives. 200 runs | test | Effect Arbitrary: names | match by UTF-16 units with no check for a lone surrogate: (k) red, `\uD83D` lists `😀x`; read a non-text prefix as the empty prefix: (l) red, it lists every stream | kalfa/ledger/src/LedgerTest.ts |
| G1, one ledger under both keys: in one build of the subject, an entry appended through either `Ledger` or `RemoteLedger` is read, waited for and listed through the other, with the same revisions and positions as one handle would give. 200 runs | test | Effect Arbitrary: handles | in the memory ledger, give `RemoteLedger` from a second build of the state: (m) red, an append through one is not read through the other | kalfa/ledger/src/LedgerTest.ts |
| S4, the wait span: each wait that answers ends exactly one span named `ledger.wait` with the attributes of the table under "Spans" and no other `kalfa.ledger.*` or `messaging.*` key; a wait on a name step 1 refuses has no `messaging.destination.name`. 200 runs | test | Effect Arbitrary: waits | set `messaging.destination.name` before the name's check: (h) red, a lone surrogate reaches the span; drop `kalfa.ledger.after`: (b) red; set `kalfa.ledger.revision` to `after` plus 1 in place of the answer: (a) red; name it `ledger.subscribe`: red | kalfa/ledger/src/LedgerTest.ts |
| S5, the streams span: each list run to its end ends exactly one span named `ledger.streams` with the attributes of the table under "Spans", `kalfa.ledger.stream_count` the count of names given, and no other `kalfa.ledger.*` or `messaging.*` key. 200 runs | test | Effect Arbitrary: names | count every stream in the log, not the ones given: (i) red; set `kalfa.ledger.prefix` before the lone-surrogate check: (k) red; reuse `messaging.batch.message_count` for the count: red | kalfa/ledger/src/LedgerTest.ts |
| S3 (amended), the tracer off: waits and lists under `Effect.withTracerEnabled(false)` leave the tracer held in memory empty too, while the same calls with it on make spans (decision 0079). 100 runs | test | Effect Arbitrary: waits | turn tracing on again inside `wait` with `Effect.withTracerEnabled(true)`: (e) red | kalfa/ledger/src/LedgerTest.ts |
| A4 (classes added), a read's own guards: `BAD_AFTERS` and `BAD_TYPES` gain a null-prototype object and a `Symbol`, as issue 2418 asks, and the defect still names `after` or `types`. 200 runs | test | Effect Arbitrary: reads | keep `String(after)` in `read`'s message: red, a `TypeError` that names nothing; keep `String(types)`: red | kalfa/ledger/src/LedgerTest.ts |

No law here needs the real machine. Every law runs on the memory ledger on every pull request; 2087 and 2088 run the
same suite on their own providers, and 2090 over its two halves.

### Each acceptance criterion and its law

| Ticket's criterion | Laws |
|---|---|
| `wait` answers a revision past `after`, at once when already past, else once an append takes it past | W1, W2, W3 |
| a wait on one stream does not finish for an append to another | W2 (class (c)), W3 |
| a wait finishes only after the entry is kept; the append never waits on a reader | W2 (its own read holds `r`; class (d)), W4 |
| `wait` fails only with a `Failure` | D1, W5 (a bad `after` is a defect, never a typed error) |
| `streams(prefix)` gives each matching name once, only matching names, as `Stream<string, Failure>` | N1, N2, N3, D1 |
| `RemoteLedger` has the four calls with `Ledger`'s types and no `transaction`; calling it does not compile | D7 |
| a layer that gives `Ledger` also gives `RemoteLedger`; read code runs on the memory ledger unchanged | D7, G1 |
| spans `ledger.wait` and `ledger.streams` by the rules of #2082 | S4, S5, S3 |
| the laws are in `/test` and the memory ledger passes them | every W, N, G and S law above, run by `kalfa/ledger/src/MemoryLedger.test.ts` |

## Is this a setting?

- A wait's longest time: no. A caller bounds its own wait with `Effect.timeout`; a Ledger-wide limit would cut a state
  page that is meant to stay open.
- The most waits open at once: no. In memory each costs one subscription; a real provider's limit is its platform's.
- A page size for `streams`: no. The memory ledger has none, and a provider that pages does it inside its stream.
- The order of `streams`: no setting, and no promise (D2).

## What fact is lost if it is not recorded now

None. `wait` and `streams` read and keep nothing, so the log is the same with or without them. A wait's span is the only
record that someone waited and how long, and decision 0063 already keeps spans.

## Files

| File | Owner | Product lines expected | Change |
|---|---|---|---|
| kalfa/ledger/src/Ledger.ts | build | 30 | `RemoteLedger` with the four calls written out and their docs; `Ledger`'s type becomes `RemoteLedger["Service"]` |
| kalfa/ledger/src/MemoryLedger.ts | build | 50 | the state ref becomes a `SubscriptionRef`; `wait`, `streams` and `headOf`; one `Layer.effectContext` gives both services; `read`'s two messages use `describe` |
| kalfa/ledger/src/internal/spans.ts | build | 12 | `waitStart`, `streamsStart`, `kalfa.ledger.prefix`, `kalfa.ledger.stream_count` |
| kalfa/ledger/src/internal/checks.ts | build | 12 | `isText` (and `isName` on top of it) and `describe` |
| kalfa/ledger/src/index.ts | build | 1 | the doc names `RemoteLedger`; no new export line |
| kalfa/ledger/README.md | build | docs | sections for `wait`, `streams` and `RemoteLedger`; the memory ledger's paragraph says a wait is woken after the keep and never by reader code |
| kalfa/ledger/src/LedgerTest.ts | tests | tests | `Subject` gives `Layer<Ledger \| RemoteLedger, E>`; W1 to W5, N1 to N3 and G1 in `suite`; S4, S5 and S3 amended in `spans` |
| kalfa/ledger/src/Ledger.test-support.ts | tests | tests | the `waits`, `names` and `handles` generators; a null-prototype object and a `Symbol` in `BAD_AFTERS` and `BAD_TYPES`; `Service` stays `Ledger["Service"]` and a `RemoteService` joins it |
| kalfa/ledger/src/Ledger.types.test.ts | tests | tests | D1 amended, D7 new |
| kalfa/ledger/src/MemoryLedger.test.ts | tests | tests | no change: its `Subject<never>` compiles as it is once `layer` gives both services |
| oxlint-plugins/ledger-imports.test.ts | tests | tests | no change: no new product file |
| oxlint-plugins/law-ids.ts | tests | tests | no change: the tests step runs it once its laws are named |
| pnpm-lock.yaml | tests | tests | no change: no package is added; `SubscriptionRef` is in `effect` |
| kalfa/ledger/GLOSSARY.md | build | docs | no change: "Wait" and "Remote ledger" are there already, and no new domain word is coined |

Where this meets ticket 2083 (planned in parallel on `fabrikalfa/kalfa-ledger-2083`): both touch `Ledger.ts` (the
service's type), `MemoryLedger.ts` (the state ref and the layer's body), `internal/spans.ts`, `LedgerTest.ts`,
`Ledger.test-support.ts`, `Ledger.types.test.ts` (D1's `keyof Service` line) and the README. Land 2086 first (80%):
it is smaller, and 2083 then writes its commit through the same `SubscriptionRef.modify` once, so a transaction's
appends wake waits with no second change, and adds `& { transaction }` to `Ledger`'s type next to `RemoteLedger`'s. If
2083 lands first, this plan's build changes 2083's commit to the `SubscriptionRef` and W2 gains a class of appends made
inside a transaction. This plan's new law ids are D7, G1, N1 to N3, S4, S5 and W1 to W5, so 2083 should take none of
them.

## Existing tools

- `kalfa/ledger/src/Ledger.ts`'s `RemoteLedger`: searched today's `next/packages/libfabrika/src/ledger/LedgerRemote.ts`
  (a stub layer for the same `Ledger` service, no smaller type) and Effect's `Context.Service` (used, with its `Service`
  type to share the shape, as `kalfa/codehost` does with `CodeHost["Service"]`).
- `wait` in `kalfa/ledger/src/MemoryLedger.ts`: searched Effect 4.1.3's `SubscriptionRef`, `PubSub`, `Latch` and
  `Deferred`; `SubscriptionRef` is used, since it is the state ref and the bell in one and needs no list of waiters.
  Today's `Doorbell` and rings table (`next/packages/libfabrika/src/ledger/internal/ledgerStore.ts`) are the parked form
  that the protocol leaves to the Cloudflare provider.
- `streams` in `kalfa/ledger/src/MemoryLedger.ts`: searched today's `LedgerStreams.ts` and `ledgerStore.ts`'s `streams`
  (a SQL prefix match by `substr`, paged; its rule is kept, its paging is SQLite's) and `HashMap.keys` with
  `String.prototype.startsWith` (used).
- Giving both services from one build: searched `Layer.provideMerge` (it would build a second layer around the first)
  and `Layer.effectContext` with `Context.make` and `Context.add` (used, one build).
- `describe` and `isText` in `kalfa/ledger/src/internal/checks.ts`: searched `Inspectable.format` and `Inspectable.toStringUnknown`
  in Effect 4.1.3 (each reads an object's properties or its `toJSON`, so it can call the caller's code) and the
  package's own `LONE_SURROGATE` (used by `isText`).

## Calls taken

- One pull request (90%): about 105 product lines, and `wait`, `streams` and `RemoteLedger` are each small and land
  with their laws.
- `RemoteLedger` in `Ledger.ts`, with `Ledger`'s type written as `RemoteLedger["Service"]` (85%).
- The memory state is a `SubscriptionRef`, and a wait is the first published head past `after` (85%).
- The answer is checked as `after < r <= head`, not pinned to `after + 1` (85%).
- One build gives one service value under both keys, not a four-key copy (80%): the type is what keeps `transaction`
  away from read code, and 2090's command half builds its own `RemoteLedger`.
- A prefix that is not well-formed lists nothing; a non-text prefix or a bad `after` is a defect naming it (80%, the same
  rule as `read`'s).
- Issue 2418 is folded in: `describe` is needed by `wait` and `streams`, and `read` uses it too (80%). The lead may
  strike it; then W5's and N3's `TypeError` plants still hold for the new calls.
- Land 2086 before 2083 (80%).
- The four doubts at the top: 75%, 75%, 70%, 75%.

## Validation

- The tests step runs its new and changed files by path, then `pnpm format`, `pnpm lint` and
  `node oxlint-plugins/law-ids.ts`.
- The build runs the same narrow files, `pnpm format` and `pnpm lint`. The lead runs the changed tests and the
  typecheck once at the end, outside any box; CI runs the rest.

## Size

1. Ticket 2086, wait, streams and RemoteLedger: 105 lines (`MemoryLedger.ts` 50, `Ledger.ts` 30, `internal/spans.ts`
   12, `internal/checks.ts` 12, `index.ts` 1), plus the laws, their generators and the README.

About 3 agent hours, 75% sure. The doubt is W2 and W4: showing a wait has not finished without counting yields may send
the tests step back once. Budget basis, by 2082 slice 2's prices scaled to a smaller slice: tests about $12, build about
$8, review about $7, and one likely send-back about $10.

Estimate: 4 steps, $37

## New names

- `RemoteLedger` (`Ledger.ts`): decision 0076's name, and the glossary's "Remote ledger".
- `wait`, `streams`: the protocol's names (issue 1764's resolution).
- `ledger.wait`, `ledger.streams`: decision 0063's `<package>.<call>` form.
- `kalfa.ledger.prefix`, `kalfa.ledger.stream_count`: decision 0063's form; no OpenTelemetry name exists for either.
- `headOf`, `list`, `isText`, `describe`, `waitStart`, `streamsStart`: code names, internal.
- `waits`, `names`, `handles`, `RemoteService`: test support names, the tests step's to change.

## Records

- `kalfa/ledger/README.md` records `wait`, `streams` and `RemoteLedger`: what each answers, that a wait is woken only
  after the keep and never by reader code, that `streams` promises no order, and that every provider gives both
  services.
- No decision record: every rule here is the protocol's (issue 1764), issue 1876's or decision 0076's. The doubts go to
  `doubt` issues once the plan is signed.
- No glossary change (the files table says why).

## What this cannot tell us

- Nothing here was built or type-checked. The Effect calls were read in 4.1.3's source; no web page was fetched.
- Whether the "has not finished yet" half of W2 can be shown on every provider without a count of yields. On SQLite and
  Cloudflare a wake crosses a callback or an object call; the laws lean on the answer's value, which holds everywhere,
  and that is the doubt in Size.
- How much memory a waiter that never reads again costs: its own queue grows by one state per append. No law measures
  it, and a test or small tool will not notice.
- Whether a real provider can promise "after the keep" as cheaply: 2088's rings fire after the commit, as today's do,
  but nobody has run that against these laws yet.
- Whether any caller needs `streams` in an order (D2), or wants a wait on several streams at once. No ticket asks.

## Open questions

None.

Every doubt above picks how the code does what issue 1764's protocol, issue 1876's resolution and decision 0076 already
say, so the lead's read settles it, and none goes to the owner.

## Findings

- Issue https://github.com/kamp-us/tea-fabrika/issues/2417 stays open and is not in this plan: it is about `decide`'s
  resend compare, which neither `wait` nor `streams` touches, and its fix is a choice of its own (bound the depth in
  `check`, or compare without recursion). 2083's transaction reuses `decide`, so whichever of the two lands later may
  want it fixed first.
- Decision 0076's sketch of `RemoteLedger` types `read` as `Stream<Entry, Failure>` and `append` with no options. Main's
  `read` also fails with `EmptyTypes`, and decision 0090 added the option. The decision says its sketch was not
  type-checked, so nothing is wrong, but a reader of 0076 alone gets the old types. A one-line pointer in 0076 to the
  README would fix it; that is the lead's call, not this plan's.
