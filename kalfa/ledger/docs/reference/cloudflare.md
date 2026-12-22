# The Ledger on Cloudflare

`@kalfa/ledger/cloudflare` runs the Ledger in a Durable Object of its own, the Ledger object, and gives the stub every
other object reaches it through. It reaches the platform through the platform's own module, `cloudflare:workers`, and
the types of `@cloudflare/workers-types`, and nothing of Alchemy. Where that module does not load, as in Node, the entry
point still loads, and making an object of a `LedgerObject` class throws an error with the load's failure as its cause.

```ts
import { LedgerObject, ParkedWaits, Reader, stub, Waker } from "@kalfa/ledger/cloudflare";
```

## The Ledger object's class

### `LedgerObject(settings, options)`

```ts
LedgerObject<const List extends ReadonlyArray<AnyAdmission> = readonly [], Env = unknown, C, P, A>(
  settings: Settings,
  options: ObjectOptions<List, Env, C, P, A>,
): LedgerClass<Env>
```

The class an app extends, exports from its Worker and binds as a SQLite Durable Object.

- Each object builds the Ledger on its own storage in its constructor, for its life, with these settings and
  admissions and the `Waker` made from its env.
- Its objects answer four prototype methods, the [`Calls`](#calls), and the platform's four socket slots, the
  [`Sockets`](#sockets), and have no other public member, so no step and no `transaction` cross.
- Settings that do not hold, a `limits.bytes` above `ROW_LIMIT` included, and a list holding a tag twice throw from the
  constructor, so the object refuses to start and no table is made.

### `ObjectOptions<List, Env, C, P, A>`

| Field        | Type                         |                                                                                                                                                              |
| ------------ | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `admissions` | `Admissions<List>`, optional | The app's admissions and the layer that gives them. Left out, no admission.                                                                                  |
| `waker`      | `(env: Env) => Layer<Waker>` | Required. Makes the app's `Waker` from the Worker's env. An app whose objects never wait passes `() => Waker.layer(() => Effect.void)`.                      |
| `signIn`     | `SignIn<C, P, A>`, optional  | The app's sign-in check, from `@kalfa/ledger/transport`. With it the class takes WebSockets; see [Connections](#connections). Left out, `fetch` answers 404. |

### `Admissions<List>`

`{ readonly list: List; readonly layer: Layer<List[number]["Identifier"]> }`: a list of admissions and the layer that
gives their services, one value, so the two cannot be passed apart or mismatched. A layer that gives another tag, or
fewer tags than the list, does not compile. The layer takes nothing and cannot fail.

### `LedgerClass<Env>`

`new (ctx: DurableObjectState, env: Env) => DurableObject<Env> & Calls & Sockets`: the type of the class `LedgerObject`
gives.

### `Sockets`

The platform's four socket slots: `fetch(request)`, `webSocketMessage(ws, message)`, `webSocketClose(ws, code, reason,
wasClean)` and `webSocketError(ws, error)`. Each is handed to the class's gateway. A class with no `signIn` takes no
socket: `fetch` answers 404, and the other three do nothing.

### Connections

```ts
import * as MembershipLedger from "@kalfa/identity/ledger";
import { LedgerObject } from "@kalfa/ledger/cloudflare";

// The app's Worker routes a WebSocket upgrade to the object's own fetch: `env.LEDGER.getByName(name).fetch(request)`.
export class WorkspaceLedger extends LedgerObject(settings, {
  admissions: { list: [MembershipLedger.Admission], layer: MembershipLedger.admission },
  waker: (env: Env) => wakerOf(env),
  signIn: MembershipLedger.signIn,
}) {}
```

With `signIn`, the class serves the app's half of [the remote ledger over a connection](./transport.md) itself, on the
platform's own sockets, through Transport's gateway (`@kalfa/transport/cloudflare`), over the same Ledger as its four
calls, and follows.

- **The sign-in check.** A connection gets a challenge from `signIn.issue`. Its hello is checked by `signIn.check`
  against the Ledger the object runs beside, through the `RemoteLedger` only, so a check cannot run a transaction. A
  refused hello gets the app's refusal answer, then a close with 1000. A hello that does not fit closes with 4000 and
  the error's name. A check that dies closes with 1011. The challenge and the opened log live in the socket's note, so
  they outlive a sleep. A request with no `Upgrade: websocket` gets 426. `@kalfa/identity/ledger`'s `signIn` refuses
  `hands`.
- **Only the app's log.** The class serves `"app"`. An `Open` of the span log ends the connection with a
  `ledger.serve.refused` event.
- **A far wait holds nothing.** One that is not ready parks a row under the connection's own reader,
  `@kalfa/ledger/connection/<id>`, and the frame ends, so nothing waits in the object and it can sleep. A write past
  it pushes `Wake { stream, revision }` to that connection alone, by its id; the command's half asks again and gets the
  answer. A lost push costs one recheck. The connection's rows go when it ends, however it ends.
- **A follow holds nothing either.** A `Follow` saves one row of `ledger_follows`, keyed by the connection's reader and
  the follow's `ref`, with its stream and `after`, and pushes what the stream already holds past `after` as
  `Line { ref, entry }` frames. After each write that succeeded, the object reads, in the background, the rows whose
  stream grew past their `after`, and for each one reads the stream past it, pushes each entry to that connection by its
  id, then moves the row's `after` to the last revision pushed. A failed push or a failed read of the rows loses
  nothing: the row stays behind, and the next write pushes the rest. The command's half drops a line it already gave.
  An `Interrupt` of the follow's `ref` takes its row out, and so does the connection's end, however it ends. An `after`
  below 0 answers `Ended` with the Ledger's own defect; a stream name no append would take saves nothing and sends
  nothing.
- **The reserved reader.** No program may take the prefix: `Reader.layer` and a stub's wait call naming it die. A wake
  for a connection's reader never reaches the app's `Waker`. A class with no `signIn`, and an app's own class from
  `layer`, hold no connection and drop such a wake.
- **Spans.** Each frame runs in Transport's `transport.serve` span, and a call's `ledger.<call>` span is its child, in
  the command's trace. A push runs in Transport's `transport.push` span. Each delivery of a follow is one `ledger.push`
  span; see [Spans](./spans.md).

### `ROW_LIMIT`

`2_000_000`: the platform's row limit. A Durable Object's SQLite keeps no string, BLOB or row above 2 MB. An entry of
exactly this many counted bytes fits one row.

## Building your own class

### `layer(state, settings?, admissions?)`

`Layer<Ledger | RemoteLedger | ParkedWaits, StorageFailed, Waker | admissions>`: the full Ledger on a Durable Object's
own SQLite, through `/sqlite`, under both keys, with the app's admissions and the parked waits. It asks for the app's
`Waker`.

- `state` is the object's `ctx`, or anything with its `storage` and `waitUntil` (`ObjectState`).
- The settings' schema is checked first. Then a limit above `ROW_LIMIT` dies, naming `limits.bytes`, the value and the
  row limit. Then the table is made, and beside it the parked waits' table, `ledger_parked`, and the follows' table,
  `ledger_follows`.

### `serve`

`Effect<Calls, never, RemoteLedger | ParkedWaits>`: the four calls, from the ledger `layer` builds. An app that writes
its own class builds `layer`, then answers what `serve` gives.

### `ObjectState`

`{ readonly storage: Storage; readonly waitUntil: (promise: Promise<unknown>) => void }`: what the Ledger reaches of the
platform's state for a Durable Object. `waitUntil` keeps the object awake for work that runs after a call answered.

### `Storage`

`Pick<DurableObjectStorage, "transactionSync"> & { readonly sql: Pick<SqlStorage, "exec"> }`: what the Ledger reaches of
`ctx.storage`.

## `Calls`

What a Ledger object answers over the platform's object call. Each takes a plain record and answers a promise of data.

| Call      | Takes                                                                   | Answers                                                   |
| --------- | ----------------------------------------------------------------------- | --------------------------------------------------------- |
| `append`  | `{ stream, id, type, body, metadata, expectedRevision?, traceparent? }` | `Promise<unknown>`: an `Exit` written by an Effect schema |
| `read`    | `{ stream, after, types?, traceparent? }`                               | `Promise<ReadableStream<Uint8Array>>`: JSON lines         |
| `wait`    | `{ stream, after, reader, traceparent? }`                               | `Promise<unknown>`: an `Exit` of `Waited`                 |
| `streams` | `{ prefix, traceparent? }`                                              | `Promise<ReadableStream<Uint8Array>>`: JSON lines         |

- An append's `body` and `metadata` are JSON text, as the stub's checks wrote them.
- An append's and a wait's `Exit` hold a refusal, a failure and a defect too, so no call fails across the platform,
  except one that is not the wire's shape, which rejects naming the call.
- A read's and a list's last line is the end, when it failed.
- A failure's cause crosses as `<redacted>`, so no storage error's text leaves the object.
- A wait answers at once: `Ready` with the head when the stream is past `after`, or `Parked`, keeping its reader's
  row. Nothing is left running in the object, and the row is kept across its sleep. A wait's `reader` that is no name
  rejects naming the call.
- Each call record may carry the caller's W3C `traceparent`. The object's spans are its children. One that does not
  parse leaves the object's span a root.

## Parked waits

### `ParkedWaits`

`Context.Service` keyed `@kalfa/ledger/cloudflare/ParkedWaits`, with one call:

`wait(reader, stream, after) => Effect<Waited, Failure>`. A wait that never holds anything running in the Ledger
object. A wait on a stream no append would take answers `Parked` and keeps nothing.

- In the Ledger object, a parked wait is one row of `ledger_parked`, one per reader and stream, with the lower `after`.
- After an append or a transaction that succeeded, the rows whose stream grew past their `after` are taken out in one
  transaction of their own, and each is handed to the `Waker` as one wake, through the platform's `waitUntil`. The
  write answers without waiting on any wake.
- A wake that fails, dies or hangs past its timeout is dropped, and so is a take-out that fails. Each leaves only a
  `ledger.wake` span, and the reader's recheck catches the lost wake.
- A row that does not read back is taken out and dropped on its own span (`BadRow`), and the other rows are still woken.
- Through `stub`, `ParkedWaits` sends one call and answers what it answered, for a reader that must not hold a fiber.

### `Waited`

`Schema.Union([TaggedStruct("Ready", { revision: Revision }), TaggedStruct("Parked", {})])`. Ready and parked are words
of this entry point only: a caller of the Ledger's `wait` sees neither.

## `Waker`

```ts
import { Waker } from "@kalfa/ledger/cloudflare";
```

A namespace.

| Export                            | What it is                                                                                                                                                                                                                     |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Waker.Waker`                     | `Context.Service` keyed `@kalfa/ledger/cloudflare/Waker`: `{ wake: (wake: Wake) => Effect<void, unknown> }`, the app's way to reach a reader's object.                                                                         |
| `Waker.Wake`                      | `Schema.Struct({ reader, stream, revision })`: one wake, as the Ledger object hands it out.                                                                                                                                    |
| `Waker.WakeCall`                  | `Schema.Struct({ stream, revision })`: what crosses to the reader's object, the stream and its head when the wake was taken. A hint only.                                                                                      |
| `Waker.TIMEOUT`                   | `"10 seconds"`: how long one wake may take when `layer` is told nothing.                                                                                                                                                       |
| `Waker.layer(send, { timeout? })` | `Layer<Waker>`: the usual Waker. `send(reader, call)` reaches the reader's object by name, bounded by `timeout`. A `send` that throws before it gives an Effect dies, which the Ledger object drops as it drops a failed wake. |

## `Reader`

```ts
import { Reader } from "@kalfa/ledger/cloudflare";
```

A namespace.

| Export               | What it is                                                                                                           |
| -------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `Reader.Reader`      | `Context.Service` keyed `@kalfa/ledger/cloudflare/Reader`: `name`, `woken(call)` and `next(stream)`.                 |
| `Reader.layer(name)` | `Layer<Reader>`: this object as a reader of the Ledger, under `name`, usually the object's own name (`ctx.id.name`). |

- Build it once per object. It lives in memory: a wake that comes while nothing waits is gone, and the wait that
  missed it is caught by its recheck.
- A name an append would refuse as a stream's name (empty, a lone surrogate, no text) dies naming `reader` when the
  layer is built.
- `woken(call)` is what the reader class's own `woken` method calls with what crossed. A call that is no `WakeCall` is
  dropped. It never fails and never dies.
- `next(stream)` is for the stub: it subscribes now, and the Effect it gives ends at the next wake of `stream`.

## `stub`

```ts
stub(
  namespace: { readonly getByName: (name: string) => Reached },
  name: string,
  options?: { readonly recheck?: Duration.Input },
): Layer<RemoteLedger | ParkedWaits, never, Reader>
```

The `RemoteLedger` and the `ParkedWaits` of the Ledger object named `name`, for every other object. It asks for that
object's `Reader`.

- `namespace.getByName(name)` runs on each call. The platform's namespace of the app's class (`env.WORKSPACE_LEDGER`)
  fits `namespace` as it is.
- It checks each append by steps 1 to 7 of [One append, step by step](./append-order.md) before it sends it, so an
  entry the Ledger refuses there never crosses. `TooBig` stays the object's, since only it knows its limit.
- It runs the read, wait and list guards with the Ledger's own texts.
- It decodes each answer. An answer that does not decode, a read or list whose answer is no stream, or a line that is
  no JSON, fails `BadRow`. A call whose promise rejected, and a read or list whose body broke, fail `Unreachable`.
  Each holds what went wrong as a hidden cause. A body is read whatever its chunk edges.
- A wait that is parked waits for a wake of its stream to its `Reader`, or for `recheck`, and then asks the Ledger
  object again. A wake is a hint: the answer is always the object's own. It listens for the wake before its call goes,
  so a wake that comes before the parked answer is not lost.
- Its `follow` is a read, then a wait, then a read, as `followByWaiting` builds it, so a program's follow parks between
  entries as its wait does.
- It has no `transaction`.

### `RECHECK`

`"20 seconds"`: how long a parked wait goes with no wake before it asks again, when `stub` is told nothing.

## Spans

The stub's spans, a parked wait's and `ledger.wake` are in [Spans](./spans.md#on-cloudflare).
