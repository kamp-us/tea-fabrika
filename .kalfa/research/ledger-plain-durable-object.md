---
summary: Whether the ledger's Cloudflare store can run on a plain Durable Object with no Alchemy and no patch; it can.
---

# Can the ledger's Cloudflare store run on a plain Durable Object, with no Alchemy and no patch?

Question: can `@kalfa/ledger`'s Cloudflare store run on a plain `cloudflare:workers` Durable Object, with no Alchemy and no
local patch? Ticket: https://github.com/kamp-us/tea-fabrika/issues/3182, on the map
https://github.com/kamp-us/tea-fabrika/issues/3179.

Method: Cloudflare's Durable Object and Workers RPC docs (read 2026-12-03), the `@cloudflare/workers-types` package
this repo installs (`5.20261109.1`, file `index.d.ts`), Alchemy's source as installed (`@alchemy.run/cloudflare` and
`alchemy` at `2.0.0-beta.85`), this repo's patch `patches/@alchemy.run__cloudflare@2.0.0-beta.85.patch`, and the
ledger's `kalfa/ledger/src/cloudflare/` folder. Nothing was built or run.

## Answer

Yes. Every platform piece the ledger uses exists on a plain Durable Object, and the patch only adds to Alchemy's
wrapper a call the platform already has.

- **Storage:** the ledger's `Database` needs two calls, and the platform has both as plain synchronous methods:
  `ctx.storage.sql.exec(...).toArray()` and `ctx.storage.transactionSync(body)`. The adapter shrinks to two lines with
  no `Effect.runSyncExitWith`.
- **Calls:** a plain object's method returns a promise of a structured-clone value, or a `ReadableStream`. The ledger's
  wire already turns every answer into JSON (`wire.ts`), so `append` and `wait` return `Promise<unknown>`, and `read`
  and `streams` return a byte stream of JSON lines. `RpcTarget` is not needed.
- **Stub:** `stub` keeps its shape (`namespace.getByName(name)` is the native method). Only the `Calls` type changes,
  from Effects and Streams to promises and `ReadableStream`, and the stub lifts them with `Effect.tryPromise` and
  `Stream.fromReadableStream` plus a line split.
- **Wait:** today's 20-second turn works on a plain object unchanged. A parked wait (issue 2089) needs no Alchemy
  either: SQLite rows for the parked waits, `ctx.waitUntil` for the wake, and an alarm for retry. Hibernatable
  WebSockets are only for a reader outside Cloudflare.

The cost is not in the platform. It is decision 0018 ("Cloudflare is reached only through Alchemy"), which this would
break for the ledger's Cloudflare entry point.

## 1. Storage: `transactionSync` and `sql` are native

**What the ledger needs.** `SqliteLedger.ts` reaches the database through `Database`: `run(query, params)` answering
rows at once, and `transaction(body)` running a synchronous body as one SQLite transaction
(`kalfa/ledger/src/SqliteLedger.ts`, lines 36 to 39).

**What the platform gives.** The installed types declare, on `DurableObjectStorage`:

- `sql: SqlStorage`, whose `exec(query, ...bindings)` returns a `SqlStorageCursor` with `toArray()`, `one()`,
  `raw()` and iteration (`@cloudflare/workers-types` 5.20261109.1, `index.d.ts`, lines 3862 to 3884).
- `transactionSync<T>(closure: () => T): T` (same file, line 788).

The docs say of `transactionSync`: "Invokes `callback()` wrapped in a transaction, and returns its result. If
`callback()` throws an exception, the transaction will be rolled back." The callback "must complete synchronously",
and "Only synchronous storage operations can be part of the transaction." It is "Only available when using
SQLite-backed Durable Objects." They also say `sql.exec()` "cannot execute transaction-related statements like
`BEGIN TRANSACTION` or `SAVEPOINT`", and point to `transaction()` or `transactionSync()` instead.
https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/

**What the patch does.** The patch's storage part adds one line to Alchemy's wrapper,
`transactionSync: (closure) => use(Effect.sync(() => storage.transactionSync(closure)))`, plus its type
(`patches/@alchemy.run__cloudflare@2.0.0-beta.85.patch`, the `lib/Workers/DurableObjectStorage` hunks). It calls the
native method. So the patch exists because Alchemy's wrapper hid the method, not because the platform lacked it. The
patch's other hunks (`Fetcher.js`, `Sources/shared.js`) touch Alchemy's fetch and dev watcher, which a plain object
does not use.

**So a plain adapter is:**

```ts
const database = (storage: DurableObjectStorage): Database => ({
  run: (query, params) => storage.sql.exec(query, ...params).toArray(),
  transaction: (body) => storage.transactionSync(body),
});
```

A throw from the platform or the body reaches the ledger as the value thrown, which is what `internal/storage.ts`
works hard to keep today (its `thrownOf` and `runSyncExitWith`). On a plain object there is no Effect between them, so
that care goes away.

**Row size.** `LedgerObject.ts` sets `ROW_LIMIT = 2_000_000`, citing Cloudflare's limits page. That page now lists
"Maximum string, `BLOB` or table row size | 8 MB" for SQLite-backed objects.
https://developers.cloudflare.com/durable-objects/platform/limits/ This does not block anything: 2 MB is still safe.
Whether to raise it is a separate call, and the page should be checked again before anyone does.

**Plan.** The limits page says of the Free plan: "Only Durable Objects with SQLite storage backend are available."
https://developers.cloudflare.com/durable-objects/platform/limits/ So SQLite storage is open to a Free-plan user.

## 2. Calls: what a plain Durable Object method can return

**What Alchemy does today.** Alchemy's object bridge runs a method's returned Effect, or lifts a returned Stream, and
dies for anything else (`@alchemy.run/cloudflare` `src/Workers/DurableObjectBridge.ts`, lines 130 to 145). It sends a
Stream as an `RpcStreamEnvelope` whose body is a `ReadableStream<Uint8Array>` of JSON lines, one
`JSON.stringify(value) + "\n"` per element (`alchemy` `src/Rpc.ts`, lines 53 to 56 and 300 to 330). The caller decodes
the lines, failing `RpcDecodeError` on a bad line (same file, lines 157 to 199). That is the `RpcDecodeError` that
`Stub.ts`'s `lost` maps to `BadRow`. So under Alchemy, a ledger read already crosses as a byte stream of JSON lines.

**What the platform takes.** From the Workers RPC page
(https://developers.cloudflare.com/workers/runtime-apis/rpc/):

- "Nearly all types that are Structured Cloneable can be used as a parameter or return value of an RPC method."
  Application-defined classes cannot, "except as described below".
- Functions and classes extending `RpcTarget` are "replaced by stubs" that call back to the sender.
- `ReadableStream` and `WritableStream` are supported "with automatic streaming flow control".
- `Request` and `Response` are supported.
- A call returns a thenable that "behaves like a `Promise`".

On errors (https://developers.cloudflare.com/workers/runtime-apis/rpc/error-handling/): the caller gets a new error
with the same `name` and `message`, and with enhanced error serialization (on by default from compatibility date
2026-04-21) other serializable own properties, `cause` included. The callee's stack is not kept.

**Why this fits the ledger.** `wire.ts` already writes every answer as an `Exit` through `Schema.toCodecJson`, so each
answer is plain JSON, and the object's calls never throw on purpose (`LedgerObject.ts`, the doc of `serve`). So:

| Call      | Today (Alchemy)                 | Plain object                                  |
| --------- | ------------------------------- | --------------------------------------------- |
| `append`  | `Effect<unknown, unknown>`      | `Promise<unknown>` (the encoded `Appended`)   |
| `wait`    | `Effect<unknown, unknown>`      | `Promise<unknown>` (the encoded `Waited`)     |
| `read`    | `Stream<unknown, unknown>`      | `ReadableStream<Uint8Array>` of JSON lines    |
| `streams` | `Stream<unknown, unknown>`      | `ReadableStream<Uint8Array>` of JSON lines    |

A thrown error then only means the call itself broke (the object reset, the network, an overload), which `Stub.ts`
already maps to `Unreachable`. The object's class would run the Effect side with `Effect.runPromise` for `append` and
`wait`, and `Stream.toReadableStream` after encoding lines for `read` and `streams`, the same thing Alchemy's bridge
does today.

**`RpcTarget` is not needed.** It is for handing the caller an object with methods it can call back. The ledger hands
back data only, which is the point of decision 0090 ("Every member takes data and answers data", `LedgerObject.ts`).

**What `stub` becomes.** `stub(namespace, name)` already takes `{ getByName(name): Calls }`, and the native
`DurableObjectNamespace` has `getByName(name, options?)` (`index.d.ts`, lines 653 to 672). The changes:

1. `Calls` becomes promise- and stream-typed, as in the table.
2. `append` and `wait`: `Effect.tryPromise({ try: () => ns.getByName(name).append(call), catch: lost })`.
3. `read` and `streams`: `Stream.fromReadableStream` on the returned body, decode as text, split on newlines,
   `JSON.parse` each line (a bad line is `BadRow`), then the existing `linesOf` decode.
4. The span code stays. The trace parent no longer rides on an extra argument Alchemy appends and strips
   (`Rpc.ts`'s `traceContext`, `DurableObjectBridge.ts`'s `takeRpcTraceContext`); the ledger would put a `traceparent`
   field on the call record itself, or go without the parent link.

**One thing not checked.** The docs name `ReadableStream` as supported without saying whether a stream of strings or
objects crosses, or only bytes. Alchemy sends bytes. A plain build should send `Uint8Array` chunks too and not depend on
the answer.

## 3. Wait: what a plain class needs

**Today.** `serveTurning` runs `ledger.wait(...)` with `Effect.timeoutOption("20 seconds")` and the stub asks again after
an empty turn (`LedgerObject.ts`, `TURN` and `serveTurning`; `Stub.ts`, `wait`). The wait inside hears appends through the
ledger's own in-memory signal (`SqliteLedger.ts`, its doc: "A wait hears the appends of its own build only"). None of
that is Alchemy's: a plain method returning a promise that resolves within 20 seconds works the same.

**What it costs.** While a call is in flight the object cannot hibernate. The lifecycle page lists, among the
conditions for hibernation, "No request/event is still being processed" and "No `setTimeout`/`setInterval` scheduled
callbacks are set". Hibernation comes "After 10 seconds of no incoming request or event"; a non-hibernatable idle object
is evicted "after 70-140 seconds of inactivity". In-memory state "is discarded" on hibernation.
https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle/ This is the same with or without
Alchemy.

**A parked wait (issue 2089) on a plain class.** 2089 wants a wait that "leaves no fiber, timer or promise behind, so
the object can sleep", and a `Waker` that wakes the reader once after the entry is saved, without the append waiting on
the reader (https://github.com/kamp-us/tea-fabrika/issues/2089). The platform pieces it needs:

- **Where a parked wait lives:** a SQLite row (stream, after, who to wake). In-memory state is lost on hibernation
  (lifecycle page above), so a parked wait must be stored. The append that takes it out reads and deletes it in the
  same `transactionSync` as the entry, and wakes only after that returns, so "the wake runs only after the
  transaction commits" holds.
- **The wake:** after the commit, call the reader's object through its namespace binding, handed to
  `ctx.waitUntil(promise)` (`DurableObjectState.waitUntil`, `index.d.ts`, line 703) so the append answers `Placed`
  without awaiting it. The lifecycle page says unfinished `waitUntil` work blocks hibernation until it ends, so a hung
  reader holds the ledger awake for a while, but it does not hold the append.
- **Retry of a failed wake, or expiry of old parked waits:** an alarm. "Each Durable Object is able to schedule a
  single alarm at a time"; a new `setAlarm` "will override the existing alarm"; alarms have "guaranteed at-least-once
  execution and are retried automatically when the `alarm()` handler throws", with exponential backoff from 2 seconds
  and up to 6 retries; if the object was inactive, "the constructor is invoked before" the handler.
  https://developers.cloudflare.com/durable-objects/api/alarms/ One alarm means the ledger keeps its own schedule
  table and sets the alarm to the earliest due row.
- **Hibernatable WebSockets:** only for a reader that holds a socket to the ledger, such as a browser or a process
  outside Cloudflare. `ctx.acceptWebSocket(ws, tags)`, `getWebSockets(tag)` and the `webSocketMessage` handler are on the
  plain class (`index.d.ts`, lines 711 to 713 and 16480 to 16500). The object can be evicted while "WebSocket clients
  remain connected to the Cloudflare network", the constructor runs again on the next event, and a socket's
  `serializeAttachment` survives hibernation up to "16,384 bytes".
  https://developers.cloudflare.com/durable-objects/best-practices/websockets/ A Worker or object reader does not need
  this; the wake call above is enough.

All of these are `cloudflare:workers` and `DurableObjectState` methods. Alchemy wraps them (its
`DurableObjectStorage` has `getAlarm`, `setAlarm`, `deleteAlarm`, per the patch's context lines), but none needs it.

## 4. What this clashes with

- **Decision 0018**, `.kalfa/decisions/0018-cloudflare-only-through-alchemy.md`: "`next/` code never imports
  `cloudflare:*` ... everything ... goes through Alchemy. A gap in Alchemy is patched locally and reported upstream."
  A plain entry point imports `cloudflare:workers` types and the platform's own classes. The map already lists this
  clash (https://github.com/kamp-us/tea-fabrika/issues/3179, Notes).
- **Decisions 0076 and 0090** are not touched: the plain class still runs no program code and answers data only.
- **`index.ts`'s doc** says the entry point "reaches the platform only through Alchemy ... an optional peer". A plain
  entry point could sit beside it (for example a second export path) so an app chooses, or replace it. That is a design
  call for the map, not a fact.

## What this cannot tell us

- Nothing was built or run. Every "works" above is read from types and docs, not from a law on workerd.
- Whether a `ReadableStream` of strings or objects crosses RPC, or only bytes. Sending bytes avoids the question.
- Whether a parked wait plus `waitUntil` wake meets 2089's timing laws on real workerd; 2089's own laws would decide it.
- The row-size page says 8 MB today; I did not find when it changed, or whether the 2 MB figure was ever right.
- How Alchemy would bundle and deploy a plain class next to its own, if an app mixes both. The first outside user
  deploys with wrangler, so it does not hit this, but this repo would.
- Whether the outside user's compatibility date is on or after 2026-04-21, which decides whether error `cause` and
  custom properties cross. The ledger's wire does not rely on either.
