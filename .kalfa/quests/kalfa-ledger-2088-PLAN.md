Plancheck-Version: 3

# Plan: @kalfa/ledger/cloudflare, the Ledger in its own Durable Object class, and the stub other objects call (ticket 2088)

This is the kalfa packages (`kalfa/`), new work, in `kalfa/ledger`. It is not today's frozen version. Today's project
object in `next/packages/libfabrika/src/ledger/` and `next/packages/libfabrika/src/cloudflare/` is read as source
material and not changed. The ticket is https://github.com/kamp-us/tea-fabrika/issues/2088. Its blocker landed: 2087,
the ledger on a synchronous SQLite (https://github.com/kamp-us/tea-fabrika/pull/2740, `kalfa/ledger/src/SqliteLedger.ts`).

The pull request adds `@kalfa/ledger/cloudflare`. Three pieces, no class of its own: the app owns the Durable Object
class, as Transport's gateway leaves the class to the app (`kalfa/transport/README.md`, "The Cloudflare gateway").

- `layer(settings?, admissions?)`: the full Ledger on the object's own SQLite, through `/sqlite`. It refuses to start
  above the platform's row limit.
- `serve`: the four calls the class hands to the platform (`Calls`), answered from the `RemoteLedger` inside the object.
  Every answer is plain data, written by an Effect schema.
- `stub(namespace, name)`: the `RemoteLedger` every other object gets. It checks each call before it sends it, and decodes
  each answer before the caller sees it.

Words: `kalfa/ledger/GLOSSARY.md` (log, stream, entry, append, read, wait, transaction, step, admission, remote ledger,
refusal, failure, database) and the Shared names, `kalfa/GLOSSARY.md` (platform). Two new words, **Ledger object** and
**stub**, below.

```ts
// The whole idea, a sketch. Calls named here were read in effect 4.1.3 and @alchemy.run/cloudflare 2.0.0-beta.85;
// nothing was type-checked.
import * as Cloudflare from "@alchemy.run/cloudflare";
import { defaults, EntryId, RemoteLedger, Revision } from "@kalfa/ledger";
import * as LedgerCloudflare from "@kalfa/ledger/cloudflare";
import { Effect, Layer } from "effect";

// The app's class. It runs the Ledger and nothing of any program (decisions 0076 and 0090).
export class AppLedger extends Cloudflare.DurableObject<AppLedger, LedgerCloudflare.Calls>()(
  "AppLedger",
) {}

export const AppLedgerLive = AppLedger.make(
  Effect.succeed(
    Effect.gen(function* () {
      const ledger = yield* Layer.build(
        LedgerCloudflare.layer(defaults, [Quota]).pipe(Layer.provide(quota)),
      );
      return yield* LedgerCloudflare.serve.pipe(Effect.provide(ledger)); // Calls: append, read, wait, streams
    }).pipe(Effect.orDie), // a build that fails is an object that refuses to start
  ),
);

// A program's object, elsewhere in the Worker: it reads, decides, and appends once (decision 0090).
const takeover = Effect.gen(function* () {
  const ledger = yield* RemoteLedger;
  const head = yield* ledger.wait("program/p1/journal", Revision.make(0)); // or a read, then the head
  return yield* ledger.append(
    "program/p1/journal",
    EntryId.make("takeover-7"),
    { type: "TookOver", body: {} },
    {
      expectedRevision: head,
    },
  );
}).pipe(Effect.provide(LedgerCloudflare.stub(yield * AppLedger.from(Host), "app")));
// Placed, or RevisionConflict decoded across the object call: never Unreachable, never BadRow
```

## Doubts, at the top

Four calls are under 80%. Each has a probe or a law that settles it, and slice 2 runs the probe before any law.

- **D1, a wait parked in one call and answered by an append in another (70%).** The core parks a wait as a fiber on a
  `SubscriptionRef` (`kalfa/ledger/src/internal/provider.ts`, `wait`). In the Ledger object, the wait and the append are
  two platform calls. Whether workerd lets the append's call wake the wait's call, and does not cancel the wait's call
  as hung, I could not read anywhere. The probe (R1 below) measures it first. If workerd cancels it, the wait's design
  changes (today's ring rows in `next/packages/libfabrika/src/ledger/Referee.ts`), and that is a design call for the lead
  and the owner, not a build choice. I stop there and report.
- **D2, a program class that spins (60%).** The required test of issue 1876 has three failing classes. The throw and the
  hang are async and should leave the Ledger object free. A spin holds a JavaScript thread. Local workerd likely runs
  every object of a Worker on one thread, so a spinning class blocks the Ledger object until the spin ends. The probe
  measures it (R4). If it blocks, the spin law here proves only what local can show: the Ledger answers `Placed` once
  a bounded spin ends, and nothing it kept is lost. Whether production keeps a spinning object off the Ledger's thread
  needs a real deploy on a paid account, which waits on the owner (open question 1). Issue 1876's resolution already
  put this at 70%.
- **D3, a read takes a whole stream into the object's memory (75%).** Both providers read a stream with one `SELECT`
  (2087's plan, D2, "belongs with 2088"). A Durable Object has 128 MB. A stream of fifty 2 MB entries fills it, and a
  reset takes the Ledger object down for every caller, which is the thing this ticket protects. I lean to leaving paging
  out of this pull request: it changes the core's read and its span count for every provider, and the ticket's criteria
  do not name it. The wire here already streams a read line by line, so paging later changes no wire. Open question 2
  asks the lead; the risk goes under Findings either way.
- **D4, an entry at exactly 2,000,000 counted bytes fits one row (75%).** The default limit is the platform's 2 MB row
  limit (`kalfa/ledger/src/Settings.ts`). A row also holds the position, revision, arrival and the record header, so an
  entry the limit lets in may be a row SQLite refuses (`StorageFailed`). The probe appends one (R3). If it fails, the
  default and `ROW_LIMIT` are wrong by the row's overhead, and that goes to the owner, since 2,000,000 was the owner's
  number (issue 1764, the answers from 1899).

## Searched first

- `rg -il "durable object|alchemy|workerd|object call|stub" .kalfa/decisions .kalfa/glossary .kalfa/patterns .kalfa/runbooks`
  and `rg -il "RpcDurableObject|jsrpc|RpcGroup"` over the same: 0014 (the ledger seals, never shards), 0018 (Cloudflare
  only through Alchemy; a gap is patched and reported), 0048 (an adapter is an entry point; a vendor SDK is an optional
  peer), 0076 (the Ledger and the gateway's half in a class of their own), 0090 (read, decide, one append with an
  expected revision), the patterns `durable-objects-sleep.md` and `effect-platform-wrapped-once.md`. Nothing names an RPC
  system.
- The issues the ticket points at: 1876 (rules 1 and 2 on the append, the required failing-class test, the 70% doubt on
  the spin), 1764's comment 7084116974 (the step stays synchronous; the limit is a setting; the Cloudflare entry refuses
  to start above the row limit), 1899, 1902 (Cloudflare only through Alchemy), 1920 and decision 0090.
- The plans before this one: `.kalfa/quests/ledger-sqlite-PLAN.md` (2087: D2 defers paging to here; "STRICT ... 2088
  confirms"; "wait hears its own build only ... that is 2088's question") and
  `.kalfa/quests/kalfa-transport-gateway-PLAN.md` (the probe first, the stand-in, the laws on real workerd).
- The code: `kalfa/ledger/src/{SqliteLedger,Ledger,Errors,Settings,Entry}.ts`, `src/internal/{provider,checks,spans}.ts`,
  `src/LedgerTest.ts`; `kalfa/transport/src/cloudflare/` (its `Hibernation.ts`, the `*-worker.test-support.ts`
  fixtures and the two `*.integration.test.ts` runs under Alchemy's local dev); today's
  `next/packages/libfabrika/src/ledger/LedgerRemote.ts` (the stub that decodes every answer, `unreachable` and `bad_row`)
  and `next/packages/libfabrika/src/cloudflare/CloudflareSql.ts`.
- Alchemy 2.0.0-beta.85 as installed (`@alchemy.run/cloudflare/src/Workers/`): `DurableObject.ts` (class form, `make`,
  `from`, `getByName`, the `errors` prop), `DurableObjectBridge.ts` (a method's Effect or Stream answer, the trace context
  it strips), `Rpc.ts` (`makeRpcStub`: a rejected call is `RpcCallError`), `alchemy/src/Rpc.ts` (the error envelope, a
  Stream sent as a `ReadableStream` of JSON lines, `RpcDecodeError`, `RpcRemoteStreamError`),
  `DurableObjectStorage.ts` (`sql.exec` is `Effect.sync` over the platform's own; there is **no `transactionSync`**),
  `RpcDurableObject.ts` (Effect RPC over the object's `fetch`). Beta.87, the newest on npm today, has no
  `transactionSync` either.
- Effect 4.1.3: `effect/rpc/RpcClient.ts:786` decodes an answer with `Effect.orDie`, so an answer that does not decode is
  a defect there; `Schema.Exit` and `Schema.Defect` exist (`Schema.ts:15648`, `:9433`).
- OpenTelemetry's RPC spans (`open-telemetry/semantic-conventions`, `docs/rpc/rpc-spans.md`, read today): a client span
  of kind `CLIENT`, `rpc.system.name` required (a custom value is allowed when no listed one fits), `rpc.method` as
  `Service/method`, `server.address` when known, `error.type` when it failed; a streaming call's span lasts the stream's
  life.
- The lint caps: `.oxlintrc.json` caps `kalfa/ledger/src/LedgerTest.ts` at 5,578 lines, under the line "next/, kalfa/ and
  CI tooling: split when next touched (0098)".

## How others do it

- **Erlang/OTP: a server process, and a client module that hides the call.** `gen_server:call(Server, Request)` sends a
  plain term and waits for a plain term; the module that owns the server exports functions that make the call, and the
  caller never builds the message. A call to a process that is gone exits with `noproc`, which the caller tells apart
  from a reply. Here: the Ledger object is the server, `stub` is the client module, the wire carries plain data only,
  and a call that never reached the object is `Unreachable`, never a refusal.
- **EventStoreDB: the expected-revision append**, chosen by decision 0090. A conflict is an answer (`WrongExpectedVersion`
  with the expected and actual revision), never a transport error. Here it crosses as data and decodes to
  `RevisionConflict { expected, actual }`.
- **Cloudflare: one object owns its storage, others call it through a stub.** Workers RPC answers a structured clone;
  a thrown error crosses with its message only, and a `ReadableStream` crosses as a stream. Alchemy wraps it: a method
  answers an Effect or a Stream, a failure becomes an error envelope, a Stream becomes JSON lines.
- **Effect: `effect/rpc`, schemas on both ends.** Alchemy offers it on a Durable Object as `RpcDurableObject`. I do not
  take it here: its client turns an answer that does not decode into a defect (`RpcClient.ts:786`), and the ticket asks
  for `BadRow`; and each call is an HTTP request through the object's `fetch`, beside the plain object call Alchemy
  already gives. What I keep from it: every answer is the `Exit` written by a schema (`Schema.Exit(success, failure,
  defect)`), so a refusal, a failure and a defect all cross as data and decode on the caller's side.
- **Long polling: Kafka's `fetch.max.wait.ms`, SQS's `WaitTimeSeconds` (at most 20 s).** A server holds a wait for a bounded
  time and answers "nothing yet"; the client asks again. Here a wait crosses as turns of at most 20 seconds, so a wait
  whose caller went away leaves no fiber in the Ledger object for longer than one turn.

## The shape

### The entry point and its files

```text
kalfa/ledger/src/cloudflare/
  index.ts              the entry point: Calls, ROW_LIMIT, layer, serve, stub
  LedgerObject.ts       ROW_LIMIT, layer, serve, Calls
  Stub.ts               stub
  internal/wire.ts      each call's schema and each answer's schema, shared by both ends
  internal/storage.ts   the /sqlite Database over Alchemy's Durable Object storage
```

The entry imports `effect`, `@alchemy.run/cloudflare`, `alchemy/RuntimeContext` (a type), and the Ledger's own files. No
`cloudflare:*` import, no `@cloudflare/workers-types` name, no `state.raw` (decision 0018).

### The database on the object's SQLite (`internal/storage.ts`)

`/sqlite`'s `Database` is synchronous: `run(query, params)` answers rows at once, and `transaction(body)` runs `body` as
one SQLite transaction. The platform has both: `ctx.storage.sql.exec` and `ctx.storage.transactionSync`. Alchemy wraps
the first as `Effect.sync` (`DurableObjectStorage.ts:316`) and does not wrap the second. A `BEGIN` through `exec` is
refused by the platform, so the transaction must be `transactionSync`.

The gap is patched (decision 0018 and the design reference: patch with `pnpm patch`, file upstream the same day, drop at
the release that has it). The patch adds one member to Alchemy's `DurableObjectStorage`, in `src` and `lib`:

```ts
// The patch, a sketch: the same owner check as sql.exec, and the platform's own call.
transactionSync<A>(closure: () => A): Effect.Effect<A, never, RuntimeContext>
// = use(Effect.sync(() => storage.transactionSync(closure)))
// A throw from closure rolls back, and the Effect dies with the thrown value itself.
```

The adapter runs both at one marked edge each (`fabrika/no-effect-run-outside-edge`, "edge: /sqlite's Database is
synchronous, and Alchemy types the platform's synchronous SQL as an Effect"), with the context the object was built in:

```ts
// internal/storage.ts, a sketch
export const database: Effect.Effect<
  Database,
  never,
  Cloudflare.DurableObjectState | RuntimeContext
> = Effect.gen(function* () {
  const context = yield* Effect.context<Cloudflare.DurableObjectState | RuntimeContext>();
  const { storage } = Context.get(context, Cloudflare.DurableObjectState);
  const now = <A>(effect: Effect.Effect<A, never, RuntimeContext>): A => {
    const exit = Effect.runSyncExitWith(context)(effect); // the edge
    if (Exit.isSuccess(exit)) return exit.value;
    throw Option.getOrThrow(Cause.findDefect(exit.cause)); // the thrown value, as /sqlite needs it back
  };
  return {
    run: (query, params) =>
      now(Effect.flatMap(storage.sql.exec(query, ...params), (cursor) => cursor.toArray())),
    transaction: (body) => now(storage.transactionSync(body)),
  };
});
```

`/sqlite` then gives everything it gives on Node: the table, `StorageFailed`, `BadRow`, the gate, the admissions inside the
append's one transaction, and the spans of #2082. The adapter is about 40 lines; nothing of the protocol is written again.

`SqliteLedger.layer` checks `PRAGMA encoding` when it is built. The platform allows only some pragmas, and I could not
read whether `encoding` is one. The probe runs it (R2). If the platform refuses it, the check changes, in
`SqliteLedger.ts` for every driver, to the fact the list relies on: `SELECT length(CAST('a' AS BLOB)) AS bytes` answers
1 in a UTF-8 database and 2 in a UTF-16 one. That is the byte compare `NAMES` makes, so it checks the real need, and it
needs no pragma. The 2087 laws for UTF-16 keep passing.

### The row limit and the layer (`LedgerObject.ts`)

```ts
/** The platform's row limit: a Durable Object's SQLite keeps no string, BLOB or row above 2 MB (Cloudflare's limits page). */
export const ROW_LIMIT = 2_000_000

/**
 * The Ledger on the object's own SQLite, under both keys, with the app's admissions in their order. A limit above ROW_LIMIT
 * dies when the layer is built, naming limits.bytes, the value and ROW_LIMIT, so the object refuses to start.
 */
export const layer: <const Admissions extends ReadonlyArray<AnyAdmission> = readonly []>(
  settings?: Settings,
  admissions?: Admissions,
) => Layer.Layer<Ledger | RemoteLedger, StorageFailed, Cloudflare.DurableObjectState | RuntimeContext | Admissions[number]["Identifier"]>
```

The order is the one every provider's build keeps: the settings' schema first (`Provider.ready`, so `0` dies naming
`limits.bytes` as today), then the row limit, then the database. A limit at the row limit starts.

### The wire (`internal/wire.ts`)

Each call is one plain record, and each answer is an `Exit` written by `Schema.toCodecJson`, so what crosses is JSON and
a structured clone carries it whole. Keys are short words.

```ts
// Calls, as the stub sends them. body and metadata are the JSON text /sqlite keeps; check (steps 1 to 7) made them.
export const AppendCall = Schema.Struct({
  stream: Schema.String,
  id: Schema.String,
  type: Schema.String,
  body: Schema.String,
  metadata: Schema.String,
  expectedRevision: Schema.optionalKey(Schema.Int),
});
export const ReadCall = Schema.Struct({
  stream: Schema.String,
  after: Schema.Int,
  types: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const WaitCall = Schema.Struct({ stream: Schema.String, after: Schema.Int });
export const StreamsCall = Schema.Struct({ prefix: Schema.String });

// Answers. A read and a list answer a stream of these, one per line; the stream ends after a failure or a defect.
export const Appended = Schema.toCodecJson(
  Schema.Exit(Placed, Schema.Union([...Refusal.members, ...Failure.members]), Schema.Defect()),
);
export const Waited = Schema.toCodecJson(
  Schema.Exit(Schema.Option(Revision), Failure, Schema.Defect()),
); // none: this turn ended, ask again
export const Line = Schema.toCodecJson(
  Schema.Exit(Entry, Schema.Union([EmptyTypes, ...Failure.members]), Schema.Defect()),
);
export const Name = Schema.toCodecJson(
  Schema.Exit(Schema.NonEmptyString, Failure, Schema.Defect()),
);
```

A failure's cause is `Hidden.Cause`, which writes `<redacted>` and reads back empty (`kalfa/ledger/src/Errors.ts`), so no
storage error's text leaves the Ledger object. Alchemy's own error envelope is never used for an answer: the object's
calls never fail, so every failure the stub meets is the wire's own.

### The calls the class hands to the platform (`serve`)

```ts
/** What a Ledger object's class hands to the platform. Every member takes data and answers data: no step, no function. */
export interface Calls {
  readonly append: (call: typeof AppendCall.Encoded) => Effect.Effect<unknown, unknown>
  readonly read: (call: typeof ReadCall.Encoded) => Stream.Stream<unknown, unknown>
  readonly wait: (call: typeof WaitCall.Encoded) => Effect.Effect<unknown, unknown>
  readonly streams: (call: typeof StreamsCall.Encoded) => Stream.Stream<unknown, unknown>
}

/** The four calls, answered from the RemoteLedger in this object. A call that is not the wire's shape dies, naming the call. */
export const serve: Effect.Effect<Calls, never, RemoteLedger>
```

The answers are `unknown`, failure included, on purpose: that is what a caller can really get back across an object
call, so the stub's types make it check. `serve` asks for the `RemoteLedger`, so it has no `transaction` to reach: the
class takes no named step (decision 0090), by its types. `append` parses `body` and `metadata` with `Checks.parsed` and
`Checks.parsedMetadata`, hands the entry to `ledger.append`, and the core runs every check again, `TooBig` and the
admissions included. `wait` races the RemoteLedger's wait with `TURN = "20 seconds"` and answers none when the turn ends.
`read` and `streams` answer the RemoteLedger's stream, each element written as a success line and the end as one failure
or defect line.

### The stub (`Stub.ts`)

```ts
/**
 * The RemoteLedger of another object, over the object call: `namespace.getByName(name)` on each call. It checks each call
 * as the Ledger would before sending it, and decodes each answer before the caller sees it.
 */
export const stub: (namespace: { readonly getByName: (name: string) => Calls }, name: string) => Layer.Layer<RemoteLedger>
```

Alchemy's namespace value (`yield* AppLedger.from(Host)`) fits `namespace` as it is.

- **Before it sends.** `append` runs `Checks.check` with no size limit (steps 1 to 7), so an entry the Ledger refuses as
  `BadEntry` is refused here, with the same part, and never crosses: a getter that throws or a body with a function never
  reaches a structured clone that would reject it. `TooBig` is the Ledger object's, since only it knows its limit. `read`,
  `wait` and `streams` run the same guards as the core, which move into `internal/checks.ts` so the messages are one
  text: an `after`, `types`, `options` or `prefix` past the types dies naming it. A stream name no append would take
  reads nothing and waits forever, here, with no call.
- **What it decodes.** An answer is decoded with its wire schema. A success gives the value; a refusal, `EmptyTypes` or a
  failure fails with that error; a defect dies with it. An answer that does not decode fails `BadRow` (cause: the
  `SchemaError`, hidden). A call that rejected (Alchemy's `RpcCallError`), and a stream that broke while it was read
  (`SocketError`, `RpcRemoteStreamError`), fail `Unreachable` (cause: the error, hidden). A line that is no JSON
  (`RpcDecodeError`) is `BadRow`. A wait asks again after a none.
- **Spans.** Each call ends one span on the caller's side, `ledger.append`, `ledger.read`, `ledger.wait` or
  `ledger.streams`, kind `client`, with `rpc.system.name` `workers_rpc`, `rpc.method` `Ledger/<call>`, `server.address`
  the object's name, and `error.type` the error's `_tag` (`_OTHER` for a defect) when it failed. A read's and a list's
  span lasts the stream's life. A wait's covers every turn. No stream, id, type, body or metadata goes on it: the Ledger
  object's own spans (#2082) hold the names, as children of this one when the class is in the same Worker (Alchemy
  sends the trace context then, `DurableObject.ts`, `traceContext: scriptName === undefined`).

### What the ticket's rules become

| Rule                                                                     | Where it is held                                                                                                                                                                                                        |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The Ledger in a class of its own, no start-up code shared with a program | The app's class holds `layer` and `serve` alone. The fixture holds three program classes beside it (law C7). `lint:layers` keeps `kalfa/ledger/src` importing only `kalfa-diagnostics` (`layer-rules.json`, unchanged). |
| An append runs no program code                                           | `serve` takes data only (law C1's types); rule 1 of issue 1876 is the core's, kept by `/sqlite` (the W laws).                                                                                                           |
| A transaction and every admission run in the Ledger object               | `layer` is the full Ledger with the app's admissions; the stub has neither (laws O1, O3, C5).                                                                                                                           |
| `RemoteLedger`, no `transaction`, through the stub                       | `stub` gives `Layer<RemoteLedger>` (law C1).                                                                                                                                                                            |
| Refuses to start above the row limit                                     | `layer` (laws O4 and C6).                                                                                                                                                                                               |
| Only through Alchemy                                                     | The entry's imports; the patch for the one gap.                                                                                                                                                                         |

## One value traced: a takeover append with an expected revision

A program object `p1` holds `stub(ledgers, "app")`. Its journal stream `program/p1/journal` has 3 entries.

1. `p1` calls `ledger.append("program/p1/journal", "takeover-7", { type: "TookOver", body: { from: "p0" } },
   { expectedRevision: 3 })`. The stub opens span `ledger.append` (client, `rpc.method` `Ledger/append`,
   `server.address` `app`).
2. The stub runs `Checks.check` with no limit: the stream, id, entry, type, body, metadata and expected revision pass. It
   sends `{ stream, id, type: "TookOver", body: "{\"from\":\"p0\"}", metadata: "{}", expectedRevision: 3 }` through
   `namespace.getByName("app").append(...)`.
3. Alchemy's bridge in the Ledger object runs `serve`'s `append`, under the caller's trace. It decodes the call, parses
   the body and metadata, and calls `ledger.append` on `/sqlite` over the object's storage. The core checks again and
   counts 52 bytes, under 2,000,000.
4. `/sqlite`'s book runs `transactionSync`: the id is new (step 9), the head is 3, as expected (step 10), the admissions
   pass (step 11), and the row is kept at revision 4, position 912. The `ledger.append` span of #2082 ends as this call's
   child. The grown count moves after the commit.
5. `serve` answers `{ _tag: "Success", value: { _tag: "Placed", revision: 4, position: 912 } }`. The stub decodes it,
   sets nothing more on its span, ends it, and `p1` gets `Placed { revision: 4, position: 912 }`.
6. Had `p2` appended first, step 4 would find head 4: the answer is `{ _tag: "Failure", cause: [{ _tag: "Fail", error:
   { _tag: "RevisionConflict", expected: 3, actual: 4 } }] }` (the shape `Schema.Exit` writes), `p1` gets
   `RevisionConflict`, its span's `error.type` is `RevisionConflict`, and `p1` reads again and decides again (decision
   0090).

## Generators

Each id is named in some law's plant.

- **(a) every answer the wire can carry.** For `append`: a `Placed`; `BadEntry` with each of its seven parts; `IdReused`;
  `TooBig`; `AdmissionRefused`; `RevisionConflict`; each `Failure` with a drawn secret as its cause; a defect with a drawn
  message. For `read` and `streams`: 0 to 20 good lines, then nothing, a failure line or a defect line. For `wait`: a
  revision; one to three nones, then a revision. Written by the wire schemas from drawn values.
- **(b) answers that do not decode.** Each passes every check before the one it breaks: not an object; an object with no
  `_tag`; an `Exit` tag that is neither; a success whose `Placed` has revision `-1` or `1.5`; a failure whose error has a
  tag outside the union; a `RevisionConflict` with no `actual`; a defect that is no defect's shape; a line of a read
  whose entry has an empty type, or an id that is no `EntryId`. Built by hand from (a)'s encoded values.
- **(c) a call that breaks on its way.** A call that rejects before it reaches the object (`RpcCallError`); one whose
  object refused to start (its constructor died); a read whose stream errors after 0, 1 and 5 lines (`SocketError`); a
  line that is no JSON (`RpcDecodeError`); a remote stream error marker (`RpcRemoteStreamError`).
- **(d) a caller's input past the types.** An entry with a getter that throws, a Proxy, a body holding a function, a
  `Symbol`, a `BigInt`, a cycle; metadata that is no record; an `expectedRevision` of `-1`; an `after`, `types`,
  `options` and `prefix` of each wrong kind the core's own guards draw (`kalfa/ledger/src/Ledger.test-support.ts`).
- **(e) two callers at one head.** Two stubs in two objects append to one stream with the same `expectedRevision`, at the
  same moment, with ids drawn apart and equal (a resend), over a stream of 0 to 3 entries.
- **(f) a storage that throws.** The stand-in storage throws on the `n`-th `exec` or in `transactionSync`, with an error
  whose message holds a drawn secret, `n` over every statement an append, a charged append and a step make.
- **(g) settings around the row limit.** `limits.bytes` of `1`, `ROW_LIMIT - 1`, `ROW_LIMIT`, `ROW_LIMIT + 1`,
  `Number.MAX_SAFE_INTEGER`, and the schema's own bad values (`0`, `1.5`, `NaN`).
- **(h) waits that end in a turn or never.** A wait whose stream grows after 0, 1 or 3 turns (turns shortened in the
  stand-in); one the caller interrupts mid-turn; one on a stream no append would take.

## Laws

Stand-in laws run in Node on every pull request. `Storage.test-support.ts` is a platform storage over `node:sqlite`
that refuses `BEGIN`, `COMMIT`, `ROLLBACK` and `SAVEPOINT` in `exec` as the platform does, handed to Alchemy's own
`fromDurableObjectStorage`, so the patch and the adapter run as written. `Channel.test-support.ts` is an object call:
it hands each call through `structuredClone`, runs `serve` in a fresh fiber, sends a Stream through Alchemy's own
`toRpcStream` and back through Alchemy's `makeRpcStub`, and can reject, replace or cut an answer. Real-object laws run on
workerd under Alchemy's local dev, as Transport's do, in `*.integration.test.ts` files: they start workerd and bind a
port, so they run in the lead's proof run, on main's full run and in the scheduled run, never on the laptop.

### The Ledger object, on the stand-in storage (`Object.test.ts`)

| Id  | Law                                                                                                                                                                                                                                                                                          | Kind                     | Inputs                                                        | Plant                                                                                                                                                                                                                 |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ | ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| O1  | Every suite in `/test` passes on `LedgerCloudflare.layer` over the stand-in storage: `suite`, `transactions`, `spans`, `waits`, `streams`, `stamps`, `admissions`, `admissionSpans`, with `wrap()` around the first three as the SQLite runs have it.                                        | test                     | the suites' own generators, 100 runs                          | Run the adapter's `transaction` as `body()` with no `transactionSync` (a thrown step keeps its appends, the T laws); send `BEGIN` through `exec` (every append fails); answer `exec`'s cursor without `toArray` (A1). |
| O2  | (f) A throw from the storage fails the call `StorageFailed`, keeps nothing (the log read after is the log before, charges included), and no span, log line or rendering of the failure holds the secret. A step that catches the throw still fails.                                          | test                     | (f), 100 runs                                                 | Rethrow `exit.cause` as a new `Error(String(...))` in the adapter (the core's `Failed` mark is lost: a defect, not `StorageFailed`); let `transactionSync`'s die be a success.                                        |
| O3  | An admission given to `layer` runs inside the append, in the object: its charge and the entry are kept together or not at all.                                                                                                                                                               | test (O1's `admissions`) | the suite's own                                               | Run the admissions in a second `transactionSync` after the entry's.                                                                                                                                                   |
| O4  | (g) `layer` with a limit above `ROW_LIMIT` dies when built, with a defect naming `limits.bytes`, the value and `2,000,000`, and gives no ledger. A limit at or below it builds and keeps an entry. The schema's bad values die as every provider's do. `defaults.limits.bytes <= ROW_LIMIT`. | test                     | (g)                                                           | Compare with `>=` (the limit itself refuses); check after the database is made (the table is made, then it dies); leave the check out.                                                                                |
| O5  | `serve` decodes each call, and a call that is not the wire's shape dies naming the call; a call it can read answers what the RemoteLedger answers, as the wire writes it: the same `Placed`, refusal, failure, entries and names.                                                            | test                     | (a) built from a memory ledger's answers; hand-made bad calls | Answer a refusal through the error channel (Alchemy's envelope) and not as data: the stub then sees `Unreachable`.                                                                                                    |

### The stub, on the channel (`Stub.test.ts`)

| Id  | Law                                                                                                                                                                                                                                                                                                                                                          | Kind | Inputs                          | Plant                                                                                                                                                                         |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---- | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S1  | `suite`, `waits` and `streams` pass through `stub` over the channel to a Ledger object on the stand-in storage.                                                                                                                                                                                                                                              | test | the suites' own, 100 runs       | Send the caller's entry as it came (a body with a function rejects the clone: `Unreachable`, not `BadEntry`, in the suite's guard laws); decode a line's `arrivedAt` as text. |
| S2  | (a) Every answer decodes to what the Ledger object answered: the same value, the same error with its fields, the same defect message. A failure's hidden cause is empty on the caller's side.                                                                                                                                                                | test | (a), 200 runs                   | Map every failure to `Unreachable`; read `cause` as it came.                                                                                                                  |
| S3  | (b) An answer that does not decode fails `BadRow`, never a defect, never `Unreachable`, and its cause is hidden.                                                                                                                                                                                                                                             | test | (b), 200 runs                   | `Effect.orDie` on the decode (the Effect RPC behavior); map a decode error to `Unreachable`.                                                                                  |
| S4  | (c) A call that never reached the object, and a stream that broke, fail `Unreachable`; a line that is no JSON fails `BadRow`. Lines decoded before a break reach the caller first.                                                                                                                                                                           | test | (c), 100 runs                   | Map `RpcCallError` to `BadRow`; drop the lines before the break.                                                                                                              |
| S5  | (d) Input past the types gets, through the stub, what it gets from the memory ledger: the same refusal with the same part, or a defect with the same message, and the channel sees no call.                                                                                                                                                                  | test | (d), 200 runs                   | Check only the stream and id on the caller's side; give `types` its own message on the stub.                                                                                  |
| S6  | (e) Two callers at one head: exactly one gets `Placed`; the other gets `RevisionConflict` with the expected revision and the head after the winner, unless both sent the same id and entry, when both get the first `Placed`. Never `Unreachable` or `BadRow`.                                                                                               | test | (e), 200 runs                   | Decide the conflict on the caller's side from a read made before; answer a refusal through Alchemy's envelope.                                                                |
| S7  | Each stub call ends exactly one span, named `ledger.<call>`, kind `client`, with `rpc.system.name`, `rpc.method` and `server.address`, and `error.type` set exactly when it failed; the Ledger object's `ledger.<call>` span is its child. No stub span holds a stream, id, type, body, metadata or a drawn secret. A read's span ends when its stream ends. | test | (a), (c), (d), with the secrets | Put the stream name on the stub's span; end the read's span when the first line arrives; make one span per wait turn.                                                         |
| S8  | (h) A wait answers once the stream grows, after any number of turns; an interrupted wait ends on the caller's side at once and leaves no wait in the Ledger object after one turn; a wait on a name no append would take sends no call.                                                                                                                      | test | (h), turns of 50 ms, 100 runs   | Race nothing (an interrupted wait stays in the object until the stream grows); send a wait for a bad name.                                                                    |

### Types and the manifest

| Id  | Law                                                                                                                                                                                                                                                                                                                                                                                             | Kind                              | Inputs                         | Plant                                                                                                             |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- | ------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| C1  | `stub` gives `Layer<RemoteLedger>`, so `(yield* Ledger)` under it does not compile; `Calls` has no `transaction` key; every parameter of every `Calls` member is JSON (`Schema.Json`); Alchemy's `DurableObject<Calls>` namespace fits `stub`'s first parameter.                                                                                                                                | type (`Cloudflare.types.test.ts`) | none: a type is one value      | Give `stub` the type `Layer<Ledger \| RemoteLedger>`; add `transaction: (step: Step<unknown>) => ...` to `Calls`. |
| P1  | (amended) The manifest adds the export `./cloudflare` to a file that exists; `@alchemy.run/cloudflare` and `alchemy` as optional peers (`catalog:`); `@alchemy.run/cloudflare`, `alchemy`, `@cloudflare/workers-types` (exact, as Transport's) and `@effect/platform-node` as dev dependencies; and the script `test:integration`. No `@cloudflare/workers-types` outside the dev dependencies. | test (the existing P1)            | none: the manifest is one file | Make `alchemy` a required peer; put `@cloudflare/workers-types` in the dependencies; drop `./cloudflare`.         |

### On real workerd (`Probe.integration.test.ts`, `Laws.integration.test.ts`)

The fixture Worker (`ledger-worker.test-support.ts`) holds five classes: `Ledgers`, the app's class as the sketch above
writes it, whose limit and admissions come from the object's name (`state.id.name`, typed by Alchemy); `Callers`, a
program's object that relays: its `fetch` answers `serve` over `stub(ledgers, name)`, so each law crosses a real object
call; and the three program classes of issue 1876, `Thrower`, `Hanger` and `Spinner`. The Node side reaches a caller
over HTTP with `stub` itself, given `Calls` that post the wire to the Worker (`http-calls.test-support.ts`), so the laws
run unchanged. Runs are few, as Transport's are: one fresh `Ledgers` object per run.

| Id  | Law                                                                                                                                                                                                                                                                                                       | Kind        | Inputs                         | Plant                                                                                                                                                              |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| R1  | Probe, first: a wait parked by one caller is answered when a second caller appends, within one turn; a caller that drops its wait call leaves the object answering. Prints the facts as `R FACT` lines.                                                                                                   | integration | one run                        | Not plantable: it measures the platform (D1). If red, stop (D1).                                                                                                   |
| R2  | Probe: the platform's answers to `PRAGMA encoding`, `STRICT`, `BEGIN` through `exec`, and `state.id.name` for an object got by name.                                                                                                                                                                      | integration | one run                        | Not plantable: it measures. It picks the encoding check (above).                                                                                                   |
| R3  | Probe: an entry of exactly `ROW_LIMIT` counted bytes, in a stream and id of 1 character, is kept on a Ledger object at the default limit, and reads back.                                                                                                                                                 | integration | one run                        | Not plantable: it measures (D4).                                                                                                                                   |
| R4  | Probe: how long an append waits while a `Spinner` object spins 10 seconds; whether workerd stops a spin that never ends, and when.                                                                                                                                                                        | integration | one run                        | Not plantable: it measures (D2).                                                                                                                                   |
| C2  | `suite`, `waits` and `streams` pass through the stub inside workerd.                                                                                                                                                                                                                                      | integration | the suites' own, 3 runs, 180 s | Plant in `/sqlite`'s adapter on the platform: `transaction: (body) => body()` (the T-laws' all or nothing through the relay, A1's position after a failed append). |
| C3  | (e) Two callers in two objects append with one `expectedRevision` at once: one `Placed`, one `RevisionConflict` decoded with both revisions, never `Unreachable` or `BadRow`.                                                                                                                             | integration | (e), 20 runs                   | Answer the refusal through Alchemy's envelope (it arrives as a plain object, not a `RevisionConflict`).                                                            |
| C4  | A call to a `Calls` object that answers junk fails `BadRow`; a call to a `Thrower` that has the `Calls` shape fails `Unreachable`.                                                                                                                                                                        | integration | (b) and (c), one each          | Map Alchemy's `RpcCallError` to `BadRow`.                                                                                                                          |
| C5  | A step run inside the Ledger object (a fixture method on `Ledgers` only) keeps every append when it returns and none when it throws, on the platform's own `transactionSync`. An admission's refusal crosses the stub as `AdmissionRefused` with its key and reason, and its charge is not kept.          | integration | 5 runs                         | `transaction: (body) => body()` in the adapter.                                                                                                                    |
| C6  | (g) A `Ledgers` object named with a limit of `ROW_LIMIT + 1` refuses to start: an append through the stub fails `Unreachable`. One named with `ROW_LIMIT` takes the append: `Placed`.                                                                                                                     | integration | two objects                    | Leave O4's check out of `layer`.                                                                                                                                   |
| C7  | The failing-class test (issue 1876): while a `Thrower` has thrown in its constructor, a `Hanger` holds a call that never ends, and a `Spinner` spins, a caller appends to the Ledger object and gets `Placed`, and a read after shows every entry kept before. The spin's bound is what R4 measured (D2). | integration | one run of each case           | Build `Ledgers` and the program classes from one shared start-up Effect that dies when `Thrower`'s does.                                                           |

### Each acceptance criterion and its law

| Criterion                                                                                                    | Laws                                  |
| ------------------------------------------------------------------------------------------------------------ | ------------------------------------- |
| The object serves append, read and streams across an object call; the same laws pass through the stub        | S1, C2                                |
| A transaction and every admission run in the Ledger object                                                   | O1, O3, C5                            |
| The stub gives `RemoteLedger`, no `transaction`; read, decide, one append with `expectedRevision`            | C1, S6                                |
| Two callers at one `expectedRevision`: one kept, `RevisionConflict` decoded, never `Unreachable` or `BadRow` | S6, C3                                |
| An answer that does not decode is `BadRow`; a call that never arrived is `Unreachable`                       | S3, S4, C4                            |
| No start-up code shared with a program; an append runs no program code                                       | C1, C7, the `lint:layers` row         |
| The failing-class test                                                                                       | C7 (spin: D2)                         |
| Refuses to start above the row limit; at or below starts                                                     | O4, C6                                |
| Only through Alchemy                                                                                         | the imports (reviewed); P1; the patch |
| The laws run in Cloudflare's local runtime                                                                   | C2 to C7                              |
| Spans: one `ledger.<call>` per stub call with RPC names; the object keeps #2082's                            | S7, O1's `spans` and `admissionSpans` |

## Lint

- No new rule. No lint can hold "no `cloudflare:*` import" in this package: `lint:oxlint` runs with
  `--disable-nested-config` and decision 0098 keeps package rules out of the root config, the same gap 2087's plan found
  for Node modules (issues 2544 and 2501). The review holds it, and P1 keeps the platform's types a dev dependency.
- `LedgerTest.ts` is capped at 5,578 lines "split when next touched". This change edits `suite`, so slice 1 splits it.

## The test laws' own change

`suite` takes a `RemoteSubject`, so the stub can run it: every one of its laws uses only the four remote calls. G1 ("one
ledger under both keys") needs both keys, so it moves into `transactions`, which every caller that has both keys
already runs (`MemoryLedger.test.ts`, `SqliteLedger.test.ts`). No law is dropped, and no existing caller changes.

## Is this a setting?

- **`ROW_LIMIT`: no.** It is the platform's fact, not a choice. The setting is `limits.bytes`, already one; this is its
  ceiling on this platform.
- **The wait's turn, 20 seconds: no.** It bounds how long a wait whose caller left can stay in the object. Nobody tunes it
  per app; a constant with its why, as SQS's own 20 s.
- **`rpc.system.name` `workers_rpc`: no.** A name, not a choice an app makes.

## What fact is lost if it is not recorded now

Nothing of an entry: the row is `/sqlite`'s, and its eight columns stay. The stub's span records who called (the
caller's trace) and which object answered (`server.address`); the Ledger object's spans hold the rest. The one fact this
wire drops is the caller's object name: the Ledger object does not know which object called. A ledger entry's writer is
a stamp's slot (decision 0078), so it is recorded where it belongs, by the caller's stamps.

## Files

| File                                                                                                         | Change                                                                                                                     | Product lines expected                            |
| ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `kalfa/ledger/src/LedgerTest.ts`                                                                             | slice 1: split into `src/laws/*.ts`; it re-exports them                                                                    | -5,500 moved, leaves about 40                     |
| `kalfa/ledger/src/laws/{common,suite,transactions,spans,waits,streams,stamps,admissions,admission-spans}.ts` | slice 1: moved from `LedgerTest.ts`, each under 1,000 lines; `suite` takes a `RemoteSubject`; G1 moves into `transactions` | test tooling, about 5,500 moved, about 20 changed |
| `kalfa/ledger/src/internal/checks.ts`                                                                        | the read, wait and list guards with their messages, shared by the core and the stub                                        | 35                                                |
| `kalfa/ledger/src/internal/provider.ts`                                                                      | calls the shared guards                                                                                                    | -25                                               |
| `kalfa/ledger/src/SqliteLedger.ts`                                                                           | only if R2 shows `PRAGMA encoding` refused: the byte-length check                                                          | 10                                                |
| `kalfa/ledger/src/cloudflare/index.ts`                                                                       | new: the entry point                                                                                                       | 30                                                |
| `kalfa/ledger/src/cloudflare/LedgerObject.ts`                                                                | new: `ROW_LIMIT`, `layer`, `serve`, `Calls`                                                                                | 140                                               |
| `kalfa/ledger/src/cloudflare/Stub.ts`                                                                        | new: `stub`, its decode and its spans                                                                                      | 170                                               |
| `kalfa/ledger/src/cloudflare/internal/wire.ts`                                                               | new: the call and answer schemas                                                                                           | 70                                                |
| `kalfa/ledger/src/cloudflare/internal/storage.ts`                                                            | new: the `Database` over Alchemy's storage                                                                                 | 45                                                |
| `kalfa/ledger/package.json`                                                                                  | `./cloudflare`; the two optional peers; four dev dependencies; `test:integration`                                          | 12                                                |
| `patches/@alchemy.run__cloudflare@2.0.0-beta.85.patch`                                                       | adds `transactionSync` to `DurableObjectStorage`, `src` and `lib`                                                          | patch, about 40                                   |
| `pnpm-workspace.yaml`                                                                                        | the patch's comment names the new upstream issue                                                                           | 3                                                 |
| `pnpm-lock.yaml`                                                                                             | the dev dependencies and the patch's hash                                                                                  | generated                                         |
| `kalfa/ledger/src/cloudflare/Object.test.ts`                                                                 | new: O1 to O5                                                                                                              | tests only                                        |
| `kalfa/ledger/src/cloudflare/Stub.test.ts`                                                                   | new: S1 to S8                                                                                                              | tests only                                        |
| `kalfa/ledger/src/cloudflare/Cloudflare.types.test.ts`                                                       | new: C1                                                                                                                    | tests only                                        |
| `kalfa/ledger/src/cloudflare/{Storage,Channel,Answers}.test-support.ts`                                      | new: the stand-in storage, the channel, generators (a) to (h)                                                              | tests only                                        |
| `kalfa/ledger/src/cloudflare/{Probe,Laws}.integration.test.ts`                                               | new: R1 to R4, C2 to C7                                                                                                    | tests only                                        |
| `kalfa/ledger/src/cloudflare/{ledger-worker,http-calls,deploy}.test-support.ts`                              | new: the fixture Worker, `Calls` over HTTP, the Alchemy local-dev layer as Transport's                                     | tests only                                        |
| `kalfa/ledger/src/Package.test.ts`                                                                           | P1 amended                                                                                                                 | tests only                                        |
| `kalfa/ledger/README.md`                                                                                     | "The Ledger on Cloudflare" section; the package line names the optional Alchemy peers                                      | prose                                             |
| `kalfa/ledger/GLOSSARY.md`                                                                                   | **Ledger object**, **Stub**                                                                                                | prose                                             |
| `.oxlintrc.json`                                                                                             | delete the `LedgerTest.ts` line (open question 3)                                                                          | 1                                                 |

`layer-rules.json` and `boundary-rules.json` do not change: Alchemy is no package of this repository.

## Size

1. **Split the laws.** `LedgerTest.ts` into `src/laws/`, each file under 1,000 lines; `suite` takes a `RemoteSubject`; G1
   into `transactions`. Every suite passes on main's providers as before. About 2 agent hours.
2. **Probe and patch.** The Alchemy patch with its upstream issue; the deploy layer and the fixture Worker's `Ledgers` and
   `Callers` on a first `serve`; R1 to R4 printing facts. Stop here if R1 is red (D1). About 4 agent hours.
3. **The Ledger object.** `internal/storage.ts`, `ROW_LIMIT`, `layer`, `wire.ts`, `serve`, the shared guards, the stand-in
   storage, O1 to O5, and the encoding check if R2 asks for it. About 5 agent hours.
4. **The stub.** `Stub.ts`, the channel, S1 to S8, C1, P1. About 5 agent hours.
5. **On workerd.** `http-calls`, the three program classes, C2 to C7. About 5 agent hours.
6. **Words.** The README section and the two glossary words. About 1 agent hour.

Each slice lands whole and leaves `pnpm check` green. About 480 product lines, beside 5,500 moved test lines.

## New names

For `kalfa/ledger/GLOSSARY.md`, under New names:

**Ledger object**:
The Durable Object the Ledger runs in on Cloudflare, apart from every program: it keeps the log in its own SQLite, runs
every transaction and admission, and answers other objects only with data.
_Avoid_: Referee (today's name), project object, store object, ledger class (the class is the app's)

**Stub**:
What another object holds to reach the Ledger object: a remote ledger over the object call, which checks each call before
it sends it and each answer before its caller sees it.
_Avoid_: Proxy, client, handle, connection (Transport's)

`Calls`, `ROW_LIMIT`, `serve` and the wire's schemas are code names; a caller types against them but they name no new
idea, so they get no entry.

## Calls taken

- **The app owns the class; the package gives `layer`, `serve` and `stub` (80%).** Transport's gateway does the same, and
  decision 0076 puts the gateway's half of the far Ledger in the Ledger's class, so the class's shape is the app's to
  compose. Cost: "no program code in the Ledger's class" is the app's to keep; C7 shows it on the fixture.
- **Workers RPC through Alchemy's class methods, with every answer an `Exit` written by a schema (80%).** Not
  `RpcDurableObject`: its client makes an undecodable answer a defect, and the ticket asks for `BadRow`. Cost: the
  decode is ours, one schema per call.
- **The stub checks steps 1 to 7 before it sends (85%).** A caller's input that cannot be cloned is then a refusal, as on
  every other provider, not a failed call. The core checks again in the object; `TooBig` stays the object's.
- **A wait crosses in turns of 20 seconds (75%).** Bounds what an interrupted wait leaves in the object. Cost: one call
  every 20 s while a caller waits on a quiet stream.
- **Patch Alchemy for `transactionSync` (85%).** Decision 0018. Cost: one more hunk in the existing patch until a release
  has it.
- **`rpc.system.name` `workers_rpc`, `rpc.method` `Ledger/<call>` (70%).** No listed value fits Cloudflare's RPC; the
  convention allows a custom one. A name only, easy to change.
- **Split `LedgerTest.ts` in this pull request (80%).** The lint config says to split it when next touched, and `suite`
  must change. It can land as its own pull request first if the lead prefers; slice 1 lands whole either way.

## Validation

`pnpm format`, `pnpm lint`, `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/ledger` after each slice;
`pnpm --filter @kalfa/ledger test:integration` in the lead's proof run (never on the laptop); then
`nice -n 15 pnpm exec turbo run test typecheck --affected` and `pnpm check` once at the end. The R probes' `R FACT`
lines go in the pull request.

## Records

- `kalfa/ledger/GLOSSARY.md`: **Ledger object**, **Stub**.
- No decision: the choices follow 0018, 0048, 0076, 0078 and 0090, and each is easy to change while no app runs it. If R1
  sends the wait back to rings, that change needs one.
- The upstream Alchemy issue for `transactionSync`, filed the day the patch lands, named in `pnpm-workspace.yaml`.

## What this cannot tell us

- How the platform behaves in production: placement, isolate sharing, CPU limits and eviction are measured only in local
  workerd. D2's spin case most of all.
- Whether 20 seconds is a good turn: nothing here measures the cost of a quiet wait.
- What happens to a wait when the caller's object is evicted mid-call: local workerd does not evict as production does.
- Nothing here was type-checked or run; every API named was read in the installed source.

## Open questions

For the owner:

1. **Spin case proof (D2).** Local workerd likely blocks the Ledger while a sibling spins. Run C7 once on a real deploy (paid account)? Lean: yes, once, after merge.

For the lead:

2. **Read paging (D3).** Leave out, ticket follow-up? Lean: yes, 75%.
3. **`.oxlintrc.json` line.** Outside `kalfa/ledger`; delete the split file's cap line here? Lean: yes.
4. **Alchemy patch.** Edits root `patches/` and `pnpm-workspace.yaml`; ok inside this brief? Lean: yes, a dependency's own entry.
5. **Split as own PR first?** Lean: same PR, slice 1.

## Findings

- **A spinning program may block the Ledger object in production too.** Decision 0076 says `--direct` covers a program that
  spins. Objects of one Worker can share an isolate, and a spin holds its thread until the CPU limit resets it. Not
  verified; a Ledger in its own Worker (0076's "each app's choice") would remove the doubt. Proof: none yet; R4 and
  question 1.
- **A big read can reset the Ledger object (D3).** `/sqlite` reads a whole stream in one `SELECT`
  (`kalfa/ledger/src/SqliteLedger.ts`, `ENTRIES`), and the core holds the list (`internal/provider.ts`, `take`). A reset
  drops every caller's pending call. Today's referee paged by `PAGE`
  (`next/packages/libfabrika/src/ledger/internal/ledgerStore.ts`).
- **A wait through the stub keeps the caller's object awake.** An open call keeps both objects in memory, and a Durable
  Object is billed while awake. Today's referee parked a ring and let the reader sleep. Program's runner picks whether to
  wait or to be woken; this pull request gives the protocol's wait as decided.
- **Alchemy has no `transactionSync`.** Neither 2.0.0-beta.85 nor beta.87 wraps it (`src/Workers/DurableObjectStorage.ts`),
  while Alchemy uses the platform's own internally (`SqlMigrationsApply.ts:37`, `DurableObjectAlarmStorage.ts:45`).
  Slice 2 files the upstream issue.
- **Today's code reaches the raw platform.** `next/packages/libfabrika/src/cloudflare/CloudflareSql.ts` types its
  argument as the platform's global `DurableObjectStorage`, which decision 0018 rules out for `next/`. Not fixed here.
