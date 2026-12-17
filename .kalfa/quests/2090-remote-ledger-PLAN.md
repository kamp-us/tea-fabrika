# Plan: the remote ledger over the signed-in connection (ticket 2090)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2090. Today's kalfa packages: `kalfa/ledger` gains the entry point
`@kalfa/ledger/transport`, which imports `@kalfa/transport`. Not `next/`, nothing in `fabrikalfa/`. Checked against
`origin/main` at `73e0fb978`. Installed: `effect` 4.1.3 (patched), `@cloudflare/workers-types` 5.20261027.1.

Map https://github.com/kamp-us/tea-fabrika/issues/3179, order
https://github.com/kamp-us/tea-fabrika/issues/3193#issuecomment-7405064555. Built on next:
https://github.com/kamp-us/tea-fabrika/issues/2091 (served from the Ledger's own class) and
https://github.com/kamp-us/tea-fabrika/issues/3224 (a page follows a stream).

## Doubts first

The owner is away and said to make the calls. Each call under 80% is here, with its lean.

1. **The log is named in an opening frame, once per connection (70%).** The command's half writes `Open { log }` as its
   first frame; the app's half binds the connection to that log for its life. The other way is a `log` key on every
   call. Per call is stateless, which suits a gateway that sleeps between frames (2091). I lean to the opening frame
   because 1878 and 1882 both say the log is named "when it connects", and because a connection is then one log,
   so the app's half can run the whole spans connection with the tracer off. Cost for 2091: the Ledger's object keeps
   the log in the connection's note. The Ledger's object is kalfa's whole class (3196), so that note's schema is
   kalfa's to set.
2. **No flow control on a read (70%).** The app's half sends each entry as its own frame, as fast as its pages come.
   There is no per-page ack like Effect RPC's `Ack`. Why: the Cloudflare gateway runs one frame at a time, in order
   (`kalfa/transport/src/cloudflare/Gateway.ts`, `ServeOptions.frame`). So a read in 2091 that waited for an ack
   frame inside its own frame handler would block forever. A reader that stops early sends `Interrupt`, so the app
   stops reading. Cost: a client that reads a huge stream holds the frames it has not used yet in memory. Add acks
   when real numbers show a need. A frame holds one entry, at most 2,000,000 counted bytes, well under the 32 MiB a
   Durable Object takes in one WebSocket message
   (https://developers.cloudflare.com/durable-objects/platform/limits/).
3. **`Transport.connect`'s own failures become `Unreachable` in the code that calls `connect`, not here (70%).** The
   2068 ticket says "turning it into plain `Unreachable` is Ledger's `/transport`". But `connect` needs the app's
   sign-in hello (challenge, proof, answer), and that belongs to Identity and Program's send helper. If this entry
   point ran the connect, it would have to tell the app's own refusal ("you are not signed in") apart from "cannot
   reach", and it cannot read the app's answer. So `layer(log)` needs a `Socket` that is already signed in. Every
   socket failure under it is plain `Unreachable`. The send helper maps `connect`'s `SocketError` to the same
   `Unreachable` class it imports from `@kalfa/ledger`. The other way: a `layer(log, connecting)` that takes the
   helper's connect effect and maps every failure. That would hide a refused sign-in as `Unreachable`.

## The answer in five lines

- `@kalfa/ledger/transport` has two halves on one wire. `layer(log)` gives `RemoteLedger` over a signed-in
  `Socket`. `serve` answers every call on a connection, against the log the connection named, from a `Logs` service
  that holds both the app's log and the span log.
- The wire is Transport's own frames (`encodeTraced`, `decode`), carrying a ledger value: `Open`, then one call per
  frame with a client-made `ref`, and `Interrupt { ref }`. Every answer frame names its `ref`. This is
  Erlang's call with a reference, Phoenix's `ref` and LSP's `$/cancelRequest`, on 0016's two-way stream.
- Calls run at the same time on one connection, so a wait never holds up an append. Answers may come back in any
  order. A wait's answer may come long after its call, so 2091 can answer it from a wake and 3224 can push lines
  on the same `ref`.
- The command's half runs the stub's own checks before it sends (shared code moved to `src/internal/remote.ts`), and
  decodes every answer. A dropped connection is `Unreachable`. An answer that does not decode is `BadRow`.
- Spans: one `ledger.<call>` client span per call on the command's side, whose trace rides the frame. The app's side
  runs the call under it, so the provider's spans and the app's stamps join the command's trace. On `spans`, both
  sides run with the tracer off.

## Look first: what was read

- `AGENTS.md`; the ticket (no comments); its parent 1764 and comments; decisions 0016, 0017, 1691, 1715, 1807, 1878,
  1882, 1885, 0090, and 3196 on `origin/umut/adr-0110-plain-cloudflare`
  (`.kalfa/decisions/3196-kalfa-packages-reach-cloudflare-through-the-platform.md`, open
  https://github.com/kamp-us/tea-fabrika/pull/3196). Tickets 2066, 2068, 2089, 2091, 3221, 3222, 3224, 1876's
  rules as quoted in 2089 and 2091. The design reference.
- Glossaries: `kalfa/ledger/GLOSSARY.md` (log, remote ledger, stub), `kalfa/transport/GLOSSARY.md` (connection,
  frame, hello, refusal close code), `kalfa/telemetry/GLOSSARY.md` (span log: "a separate log (Ledger)"),
  `.kalfa/glossary/GLOSSARY-MAP.md`.
- Settled check: `rg -il` over decisions, patterns, runbooks, research and glossaries for `remote ledger`,
  `far read|far append`, `cancel|request id|correlat`, `ledger/transport`. Every hit was read. None settles the
  wire's shape, so the plan sets it.
- Code on main: `kalfa/ledger/src/Ledger.ts`, `Errors.ts`, `Entry.ts`, `LedgerMiddleware.ts`, `index.ts`,
  `internal/checks.ts`, `internal/spans.ts`, `internal/pages.ts`, `laws/common.ts`, `laws/admissions.ts`,
  `LedgerTest.ts`, `Package.test.ts`, `package.json`, `cloudflare/Stub.ts`, `cloudflare/LedgerObject.ts`,
  `cloudflare/internal/wire.ts`, `cloudflare/Stub.test.ts`. `kalfa/transport/src/Transport.ts`, `Format.ts`,
  `Hello.ts`, `MemorySocket.ts`, `Traced.ts`, `internal/message.ts`, `internal/jsonRpc.ts`, `cloudflare/Gateway.ts`,
  `cloudflare/Connection.ts`, `cloudflare/MemoryGateway.ts`, `package.json`. `layer-rules.json`.
  `next/packages/libfabrika/src/ledger/LedgerRemote.ts` (today's remote ledger over an object call).
- In-flight branches, read with `git show`:
  - `origin/umut/t3221-ledger-object` (PR https://github.com/kamp-us/tea-fabrika/pull/3229). Its plan and
    `cloudflare/internal/wire.ts` (adds `traceparent` to each call record) and `cloudflare/internal/lines.ts`.
  - `origin/umut/t2089-parked-wait`. Its plan, `Parked.ts`, `Reader.ts`, `Waker.ts` and `wire.ts`. `WaitCall`
    gains `reader`, and `Waited` becomes `Ready | Parked`.
  - `origin/umut/t3222-transport-gateway`. Its plan: the gateway's slots take the platform's raw socket. It does
    not touch `kalfa/ledger`.
- Installed `effect` 4.1.3: `FiberMap.run` (it interrupts the fiber already under a key), `Stream.fromQueue`,
  `Effect.withParentSpan`, `Effect.withTracerEnabled`, `effect/rpc/RpcMessage.d.ts` (`Request`, `Chunk`, `Exit`,
  `Ack`, `Interrupt`, `Eof`).

## How others do it

- **Erlang/OTP, `gen_server:call`.** A call makes a unique reference, sends `{Ref, Request}`, and waits for a reply
  tagged with the same `Ref`. It watches the server, and if the server's node goes away the call exits instead of
  hanging. Since OTP 24, a reply that comes after the caller gave up is dropped through process aliases. (From
  memory: https://www.erlang.org/doc/apps/stdlib/gen_server.html#call/3.) Here: the `ref`, `Unreachable` when the
  connection drops, and late answers for a `ref` nobody waits on are dropped.
- **Phoenix Channels** (Elixir, on the BEAM). Every push on one socket carries a `ref`, and the server's reply
  carries the same `ref`. Many pushes are open at once on one socket. (From memory: Phoenix `Channel` docs.)
- **LSP and MCP.** A request is cancelled by a notification that names its id: LSP's `$/cancelRequest`, MCP's
  `notifications/cancelled`. Here: `Interrupt { ref }`.
- **Effect RPC** (`effect/rpc`, installed). The client sends `Request { id, payload, traceId, spanId }`. The server
  answers a stream with `Chunk { requestId, values }` and ends every call with `Exit { requestId, exit }`.
  `Interrupt { requestId }` stops a call. `Ack` is flow control for sockets. Our message names follow its shape.
  Using Effect RPC itself was weighed and turned down: its JSON-RPC serialization writes requests with an `id`,
  which Transport's wire refuses (`internal/jsonRpc.ts`: `id: Never`). Its frames would also skip Transport's
  `Format` and its trace under `params._meta`, against 1691 and the ticket's "through Transport's `encodeTraced`".
- **Elm.** A request is a `Cmd` whose answer comes back as the message it was tagged with. The caller never reads
  a shared reply queue. Here: each call's `ref` takes its own answers to its own waiting fiber.
- **Our base: the stub and the Ledger object** (`kalfa/ledger/src/cloudflare/`). They already solve this over an
  object call. A call is a plain record, an answer is an `Exit` written by `Schema.toCodecJson`, the caller runs
  the Ledger's checks before it sends, and every answer is decoded and checked to be one a call can give
  (`possible`). This plan keeps all of that and adds what a socket needs and an object call does not: the `ref`,
  the opening frame, `Interrupt`, and an explicit end for a read.
- **Helpers reused, none new from npm:** `Transport.encodeTraced`, `decode`, `decodeTraced`, `socket`,
  `MemorySocket.pair`, `Format.layerJsonRpc`; Effect's `FiberMap`, `Deferred`, `Queue`, `Stream.fromQueue`;
  the Ledger's `Checks` and spans names.

## The shape

Sketches. Names are the code's. Nothing was type-checked.

### Public: `@kalfa/ledger/transport`

```ts
// kalfa/ledger/src/transport/index.ts re-exports these.
import { Context, Effect, Layer, Schema, Scope } from "effect";
import { Socket } from "effect/socket";
import { Format } from "@kalfa/transport";
import { RemoteLedger, Unreachable } from "@kalfa/ledger"; // the package's own files, by relative path

/** Which log a connection reads and appends to: the app's own, or the span log (decision 1882). */
export const Log = Schema.Literals(["app", "spans"]);
export type Log = typeof Log.Type;

/**
 * The command's half: the RemoteLedger over a socket the app's gateway has already signed in. It names `log` in its
 * first frame. A call fails `Unreachable` once the socket is gone, and `BadRow` for an answer that does not decode.
 * On `spans` it makes no span and sends no trace (decision 1882).
 */
export const layer: (log: Log) => Layer.Layer<RemoteLedger, Unreachable, Socket.Socket | Format>;

/** The two logs the app's half serves, each as a RemoteLedger. */
export class Logs extends Context.Service<Logs, { readonly [L in Log]: RemoteLedger["Service"] }>()(
  "@kalfa/ledger/transport/Logs",
) {
  /** Builds each log's layer once, in the layer's own scope, and keeps its RemoteLedger. */
  static readonly layer: <E1, R1, E2, R2>(logs: {
    readonly app: Layer.Layer<RemoteLedger, E1, R1>;
    readonly spans: Layer.Layer<RemoteLedger, E2, R2>;
  }) => Layer.Layer<Logs, E1 | E2, R1 | R2>;
}

/**
 * The app's half: answers every call on the connection the gateway hands it (the `Socket`), against the log its
 * opening named, until the connection ends. It never fails. Calls run at the same time; closing the connection
 * interrupts every call still running.
 */
export const serve: Effect.Effect<void, never, Socket.Socket | Format | Logs>;
```

`serve` needs `RemoteLedger`s, not the `Ledger`. It uses only `append`, `read`, `wait` and `streams`, and any layer
that gives the Ledger gives the `RemoteLedger` too (`Ledger.ts`). The app's admissions and stamps are in the layer it
hands `Logs.layer`, so a far append passes them as any append does.

### The wire: `kalfa/ledger/src/transport/internal/wire.ts`

```ts
const Ref = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

// What the command's half sends. Every frame is one Transport notification; calls carry the sender's trace in `_meta`.
export const Sent = Schema.Union([
  Schema.TaggedStruct("Open", { log: Log }),
  Schema.TaggedStruct("Append", {
    ref: Ref,
    stream: Schema.String,
    id: Schema.String,
    entry: NewEntry,
    expectedRevision: Schema.optionalKey(Schema.Int),
  }),
  Schema.TaggedStruct("Read", {
    ref: Ref,
    stream: Schema.String,
    after: Schema.Int,
    types: Schema.optionalKey(Schema.Array(Schema.String)),
  }),
  Schema.TaggedStruct("Wait", { ref: Ref, stream: Schema.String, after: Schema.Int }),
  Schema.TaggedStruct("Streams", { ref: Ref, prefix: Schema.String }),
  Schema.TaggedStruct("Interrupt", { ref: Ref }),
]);

const defect = Schema.Defect();

// What the app's half answers. Each names the call's ref. A read gives `Line`s then `Ended`; a list gives `Name`s then `Ended`.
export const Answer = Schema.Union([
  Schema.TaggedStruct("Appended", {
    ref: Ref,
    exit: Schema.Exit(Placed, Schema.Union([...Refusal.members, ...Failure.members]), defect),
  }),
  Schema.TaggedStruct("Waited", { ref: Ref, exit: Schema.Exit(Revision, Failure, defect) }),
  Schema.TaggedStruct("Line", { ref: Ref, entry: Entry }),
  Schema.TaggedStruct("Name", { ref: Ref, name: Schema.NonEmptyString }),
  Schema.TaggedStruct("Ended", {
    ref: Ref,
    exit: Schema.Exit(Schema.Void, Schema.Union([EmptyTypes, ...Failure.members]), defect),
  }),
]);
```

- Ids, revisions and types go on as plain wire values, unbranded, as the object's wire does. The Ledger checks them
  again on the app's side.
- The entry crosses as a `NewEntry` value, not as the JSON text the stub sends. The frame is JSON already, so text
  inside it would be escaped twice. The local checks have already refused anything that is not JSON.
- Answers carry no trace. A failure's cause crosses as `<redacted>` and reads back empty (`Errors.ts`), so no
  storage error's text leaves the app.
- These schemas sit beside, not inside, `cloudflare/internal/wire.ts`. Both 3221 and 2089 change that file, and the
  two wires really differ (`ref`, `Open`, `Interrupt`, a plain wait). The `Exit` schemas match today's `Appended`,
  `Line` and `Name`. Folding the two answer sets into one file is 2091's job, since 2091 puts both wires in one
  object (see Findings).

### Shared with the stub: `kalfa/ledger/src/internal/remote.ts`

The stub's work before it sends and after it gets an answer, moved out so the command's half and the stub can share
it. This plan adds the file and uses it from `/transport` only. The stub keeps its own copy until 2091, because
3221 and 2089 both rewrite `Stub.ts` right now.

```ts
/** An append checked by steps 1 to 7 with no size limit: a refusal, or the parts to send. */
export const appendChecked: (stream, id, entry, options) => Result<{ stream; id; entry: NewEntry; expected: Option<Revision> }, Refusal>;
/** A read's guards: a defect's text, `EmptyTypes`, nothing to send (a name no append would take), or the call. */
export const readChecked: (stream, after, options) => ReadPlan;   // _tag: "Die" | "Empty" | "Fails" | "Send"
export const waitChecked: (stream, after) => WaitPlan;            // _tag: "Die" | "Never" | "Send"
export const streamsChecked: (prefix) => StreamsPlan;             // _tag: "Die" | "Empty" | "Send"
/** An answer's exit as a call can give it: a success, one error of the call's union, or one defect; anything else is BadRow. */
export const possible: <A, E>(exit: Exit<A, E>, answer: unknown) => Effect<Exit<A, E>, BadRow>;
/** What a failed call's span says: the error's tag, `_OTHER` for a defect, nothing for an interrupt. */
export const errorType: (cause: Cause<unknown>) => Option<string>;
```

The texts and order are the stub's, taken from `cloudflare/Stub.ts` on main. The `LedgerTest` guard laws hold them.

### The command's half: `kalfa/ledger/src/transport/Remote.ts`

```ts
export const layer = (log: Log) =>
  Layer.effect(
    RemoteLedger,
    Effect.gen(function* () {
      const outbox = yield* Queue.unbounded<Traced<Sent>>(); // Open first, then calls and interrupts
      const pending = new Map<number, Pending>(); // ref -> one waiting call (Deferred) or a read's Queue
      let next = 0;
      // The pipeline, forked in the layer's scope: outbox -> encodeTraced(Sent) -> Transport.socket -> decode(Schema.Json) -> route.
      // route: decode Answer; find pending by ref; a tag that does not fit the call's kind, or an Answer that does not decode
      // but has a readable ref, fails that call BadRow; an unknown ref is dropped (a late answer). When the pipeline ends,
      // cleanly or not, every pending call fails Unreachable and so does every later call.
      // On "spans" the whole pipeline and every call run under Effect.withTracerEnabled(false).
      return RemoteLedger.of({ append, read, wait, streams });
    }),
  );
```

One call, for example `wait`:

1. Run `waitChecked`. A defect dies here and a name no append would take waits forever, both with nothing sent,
   as the stub does.
2. Take a `ref`, register a `Deferred`, and offer `Traced { value: Wait {...}, trace: currentSpan }`.
3. Await the `Deferred`. If the fiber is interrupted, remove the ref and offer `Interrupt { ref }`.
4. Decode `Waited.exit`, check it with `possible`, and give its value or its error.

`read` and `streams` register an unbounded `Queue` for their lines (doubt 2). The stream ends at `Ended`, with its
exit. If the reader stops before `Ended`, the stream's finalizer sends `Interrupt`.

Each call runs in `Effect.withSpan("ledger.<call>", { kind: "client", attributes: { "rpc.system.name":
"kalfa_transport", "rpc.method": "Ledger/<call>" } })`, and `error.type` is set on failure as the stub sets it. A
read's and a list's span lasts their stream's life. No stream name, id, type, body or metadata goes on these spans.

### The app's half: `kalfa/ledger/src/transport/Serve.ts`

```ts
export const serve = Effect.gen(function* () {
  const logs = yield* Logs;
  const answers = yield* Queue.unbounded<Answer>();
  const calls = yield* FiberMap.make<number>(); // ref -> the call's fiber; closed with the connection
  // frames: Transport.socket(Stream.fromQueue(answers).pipe(encode(Answer))).pipe(decodeTraced(Schema.Json))
  // The first frame must decode as Open: it picks logs[log] and, for "spans", the tracer stays off from here on.
  // A first frame that is not an Open ends the connection, with a span event `ledger.serve.refused`.
  // Each later frame:
  //   Append/Read/Wait/Streams -> FiberMap.run(calls, ref, answer(ledger, call).pipe(withParentSpan(trace), offer each to answers))
  //   Interrupt                -> FiberMap.remove(calls, ref)
  //   Open again, or a value with a ref that does not decode -> for a call with a ref: one defect answer naming the call
  //   ("<call>: the call is not the wire's shape"), as LedgerObject's `decoded` dies; with no ref: dropped, with a span event.
  // The stream ends when the socket closes (cleanly or not); serve then succeeds, and the scope interrupts every call.
});
```

`answer(ledger, call): Stream<Answer>` is a plain function in `transport/internal/answer.ts`, with no socket in it,
so 2091 can call it once per frame inside the Ledger's object and answer a parked wait later.

## One value traced: a far append refused by an admission

1. `kalfa incidents declare --direct` (decision 1885) has a `RemoteLedger` from `layer("app")`, over the socket
   Program's send helper signed in. It has read the stream and built its entry. It calls
   `ledger.append("incidents/i-7", "declare:01J...", entry)`.
2. The command's half opens span `ledger.append` (client). `appendChecked` passes. `ref` 3 is registered, and
   `{ _tag: "Append", ref: 3, stream, id, entry }` goes in the outbox with the span's trace.
3. `encodeTraced(Sent)` writes one JSON-RPC notification: `params.value` holds the call, and
   `params._meta.traceparent` holds `00-<trace>-<span>-01`. `Transport.socket` sends it.
4. The app's `serve` has bound this connection to `logs.app` from its `Open`. `decodeTraced` gives the value and the
   trace, and the value decodes as `Append`. `FiberMap.run(calls, 3, ...)` runs `ledger.append` under
   `withParentSpan(trace)`.
5. The app's layer runs its stamps (each reads the current span, a child of the command's), then the provider's
   `ledger.append` span, then the admissions inside the append. `Quota` refuses:
   `AdmissionRefused { admission: "Quota", reason: "over the limit" }`.
6. `answer` writes `{ _tag: "Appended", ref: 3, exit: Exit.fail(AdmissionRefused...) }`, and `encode(Answer)` sends it
   with no trace.
7. The command's router decodes the frame, finds ref 3 is an append, and checks the exit with `possible`. The
   `Deferred` fails with the same `AdmissionRefused`. The client span ends with `error.type` `AdmissionRefused`.

## Generators

- **(a) every answer a call can get.** For each call: success, each refusal (append), `EmptyTypes` (read), each
  failure (`Unreachable`, `BadRow`, `StorageFailed`), and a defect. Reads and lists with 0, 1 and 300 lines (more
  than one page at the default limit).
- **(b) answers that do not decode.** An answer with a readable `ref` and a bad value: an `Appended` whose exit
  success is `{}`; a `Line` whose entry lacks `revision`; an exit with two failures or only an interrupt (passes
  the schema, reaches `possible`); an answer whose tag does not fit the call's kind (a `Name` for a wait's `ref`,
  which passes the schema and reaches the kind check). Also: an answer for a `ref` nobody waits on; a value with no
  `ref`; a frame that is not JSON-RPC text; a frame of another method.
- **(c) where the connection drops.** The far end closes with 1000 or with 4000, or the socket fails with an error.
  This happens before the call is written, after it is written but before any answer, after 0, 1 or 5 lines of a
  read, during a wait, and before the layer is built (a socket already closed by its own end).
- **(d) a call's trace.** No current span; a current span; a span with `Tracer.DisablePropagation`; a frame whose
  `traceparent` is not W3C (sent by hand, passes `decodeTraced` as no trace).
- **(e) the log.** `app`, `spans`.
- **(f) admissions.** None; one that admits; the first of two refuses; the second of two refuses. Drawn reasons.
- **(g) frames a hand-written client sends.** A call before any `Open`; an `Open` naming no known log; a second
  `Open`; a call with a `ref` and a bad shape (the `stream` a number), which passes the frame decode and reaches the
  call decode; a value with no `ref`; `Interrupt` for a `ref` that is not running; two calls with one `ref`.
- **(h) calls at once.** A wait open on stream S while appends to S and T, reads and lists run on the same
  connection. Answers drawn to come back in a shuffled order (through a stand-in app that answers by hand).

## Laws

All run in Node on every pull request, over `MemorySocket.pair` with `Format.layerJsonRpc`. No host-only law: the
two halves touch no platform. Workerd is 2091's.

| Law          | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                  | Kind                                                                                                                                        | Inputs                               | Plant (the wrong product rule that turns it red)                                                                                                                    |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T1           | `layer` is `(log: Log) => Layer<RemoteLedger, Unreachable, Socket.Socket \| Format>`; `serve` is `Effect<void, never, Socket.Socket \| Format \| Logs>`; `Log` is `"app" \| "spans"`; the layer gives no `Ledger` (no `transaction`); `Logs.layer` joins both layers' errors and needs.                                                                                                                                                        | type                                                                                                                                        | a type is one value                  | Type `layer`'s error as `Unreachable \| Socket.SocketError`; give `Ledger` as well as `RemoteLedger`.                                                               |
| L1           | Files under `kalfa/ledger/src/transport/` import, of kalfa's packages, only `@kalfa/transport` and the Ledger's own files.                                                                                                                                                                                                                                                                                                                     | lint (`lint:layers`: new `kalfa-ledger-transport` entry in `layer-rules.json`, imports `kalfa-ledger` and `kalfa-transport`)                | none: a rule                         | `import * as Hidden from "@kalfa/diagnostics/Hidden"` in `Remote.ts`.                                                                                               |
| L2           | No file of the Ledger outside `src/transport/` imports `@kalfa/transport`.                                                                                                                                                                                                                                                                                                                                                                     | lint (the same `layer-rules.json`: `kalfa-ledger` keeps only `kalfa-diagnostics`)                                                           | none: a rule                         | Import `Traced` from `@kalfa/transport` in `internal/remote.ts`.                                                                                                    |
| P1 (amended) | The manifest exports `./transport`. `@kalfa/transport` is an optional peer (`workspace:*`) and a dev dependency, never a dependency.                                                                                                                                                                                                                                                                                                           | test                                                                                                                                        | one manifest                         | Put `@kalfa/transport` in `dependencies`.                                                                                                                           |
| F1           | `LedgerTest.suite`, `waits` and `streams` pass through the two halves: a memory ledger in `Logs.app`, `serve` on one end of the pair, `layer("app")` on the other.                                                                                                                                                                                                                                                                             | test                                                                                                                                        | the suites' own generators, 100 runs | Send `after` as `after + 1`; end a read at its first `Ended`-less page; forget to run `readChecked` (the guard laws see a far `EmptyTypes` instead of a local die). |
| F2           | A far append through the halves gives exactly what the same append to the app's layer gives: `Placed` for one that is admitted, and the same `AdmissionRefused { admission, reason }` for one that is refused, with nothing kept.                                                                                                                                                                                                              | test                                                                                                                                        | (f), 100 runs                        | In `answer`, map every failure of the append to `Unreachable`; call the memory ledger with no admissions instead of `logs.app`.                                     |
| F3           | Every answer of (a) reaches the caller as the call's own value or error, tag for tag.                                                                                                                                                                                                                                                                                                                                                          | test (a stand-in app end that answers by hand)                                                                                              | (a), 100 runs                        | Decode `Appended.exit` with `Failure` only (a refusal comes back as `BadRow`).                                                                                      |
| F4           | For each answer of (b) with a readable `ref`, that call fails `BadRow` and other calls on the connection still answer. An answer for an unknown `ref` changes nothing. A frame with no `ref` or not the format's fails every pending call `BadRow`, and later calls `Unreachable`.                                                                                                                                                             | test                                                                                                                                        | (b), 100 runs                        | Let a mismatched tag through (`Name` answers a wait as a revision); fail the connection on an unknown `ref`.                                                        |
| F5           | For each drop point of (c), the call in flight fails plain `Unreachable` (a read after its n lines), every later call fails `Unreachable` without waiting, and no call hangs. A layer built over an already-closed socket fails `Unreachable` at once.                                                                                                                                                                                         | test                                                                                                                                        | (c), 100 runs                        | Map a clean close (1000) to the read's normal end (a read cut short looks whole); leave pending calls waiting when the pipeline ends.                               |
| F6           | Calls at once: a wait open on S does not hold up appends, reads and lists on the same connection. The wait answers after the append past it. Answers in any order reach their own calls.                                                                                                                                                                                                                                                       | test                                                                                                                                        | (h), 100 runs                        | Run calls one at a time in `serve` (a `Stream.mapEffect` with no concurrency): the append behind the wait never answers, so the law's timeout fires.                |
| F7           | Interrupting a far wait, or stopping a read after one line (`Stream.take(1)`), sends `Interrupt`, and the app's running-call count goes back to 0. Closing the connection interrupts every running call on the app's side.                                                                                                                                                                                                                     | test (the app's ledger is wrapped in a recorder that counts running waits and reads, per the pattern `a-law-watches-calls-with-a-recorder`) | scenario, plus (c)'s close points    | Drop the `onInterrupt` that sends `Interrupt`: the app keeps a wait fiber running.                                                                                  |
| F8           | Direct writes, decision 1885: two command halves on two connections each read the stream, then each appends its own id with no expected revision. Both answer `Placed` and both entries are kept.                                                                                                                                                                                                                                              | test                                                                                                                                        | scenario, drawn entries, 50 runs     | Make the command's half add the head of its last read as `expectedRevision` (the second append is refused with `RevisionConflict`).                                 |
| F9           | The trace crosses. With a current span, the app's provider `ledger.<call>` span is a child of the command's client span, and a test stamp in the app's layer that writes the current trace id fills the command's trace id. With no span, or with `DisablePropagation`, the frame has no `traceparent` and the app's span is a root. A `traceparent` that is not W3C answers as usual.                                                         | test (an in-memory tracer on each side)                                                                                                     | (d), (a), 50 runs                    | Write the call with plain `encode` (no trace); run `answer` without `withParentSpan`.                                                                               |
| F10          | On `spans`, neither half makes a `ledger.*` span. The command's half makes no span at all, and its frames carry no `traceparent`. The app's half makes no span but the connection's one `transport.socket`. On `app`, both make theirs.                                                                                                                                                                                                        | test                                                                                                                                        | (e) times (a), 50 runs               | Run the app's calls with the tracer on whatever the opening says.                                                                                                   |
| F11          | Each far call on `app` ends exactly one `ledger.<call>` span of kind `client` on the command's side, with `rpc.system.name` `kalfa_transport` and `rpc.method` `Ledger/<call>`. `error.type` is set exactly when it failed (`_OTHER` for a defect). A read's span ends when its stream ends. No span holds a stream, id, type, body or metadata.                                                                                               | test                                                                                                                                        | (a), 50 runs                         | Name the span `ledger.call`; put the stream name on it.                                                                                                             |
| F12          | Frames from a hand-written client: a call before `Open` and an `Open` with an unknown log end the connection, so the client's next call is `Unreachable`. A second `Open` and a bad call with a `ref` get one defect answer for that `ref`. A value with no `ref` and an `Interrupt` for no running call change nothing. Two calls with one `ref`: the first is interrupted and the second answers. In every case, other calls keep answering. | test (a hand-written client end over the pair)                                                                                              | (g), 100 runs                        | Serve calls before `Open` against `logs.app` (a spans client's first frame lost goes to the app's log); die `serve` on a bad call.                                  |
| F13          | `Logs.layer` builds each log's layer once. Two connections served from one `Logs` see the same ledger: an append on one is read on the other.                                                                                                                                                                                                                                                                                                  | test                                                                                                                                        | scenario                             | Build the app layer inside `serve` (each connection gets its own empty ledger).                                                                                     |

## Files

| File                                                                              | Change                                                                                         | Product lines expected |
| --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ---------------------- |
| `kalfa/ledger/src/transport/index.ts`                                             | new: the entry point, re-exports `layer`, `serve`, `Logs`, `Log`                               | ~25                    |
| `kalfa/ledger/src/transport/Remote.ts`                                            | new: `layer(log)`, the router, the four calls, client spans                                    | ~190                   |
| `kalfa/ledger/src/transport/Serve.ts`                                             | new: `serve`, `Logs` and `Logs.layer`                                                          | ~120                   |
| `kalfa/ledger/src/transport/internal/wire.ts`                                     | new: `Log`, `Sent`, `Answer`                                                                   | ~60                    |
| `kalfa/ledger/src/transport/internal/answer.ts`                                   | new: `answer(ledger, call)`, one call to its answers, no socket                                | ~70                    |
| `kalfa/ledger/src/internal/remote.ts`                                             | new: the stub's checks and answer checks, shared (the stub keeps its copy for now)             | ~90                    |
| `kalfa/ledger/package.json`                                                       | `./transport` export; `@kalfa/transport` optional peer and dev dependency                      | ~8                     |
| `layer-rules.json`                                                                | `kalfa-ledger-transport` entry, above `kalfa-ledger`                                           | ~6                     |
| `kalfa/ledger/README.md`                                                          | a section "The Ledger over a connection": the two halves, the log, `Unreachable`, spans        | docs                   |
| `kalfa/ledger/GLOSSARY.md`                                                        | new words below                                                                                | docs                   |
| `.changeset/ledger-transport.md`                                                  | `"@kalfa/ledger": minor`                                                                       | docs                   |
| `kalfa/ledger/src/transport/*.test.ts`, `*.types.test.ts`, `Wire.test-support.ts` | T1, F1 to F13; a hand-answering app end and a hand-written client end over `MemorySocket.pair` | tests                  |
| `kalfa/ledger/src/Package.test.ts`                                                | P1 amended                                                                                     | tests                  |

About 560 product lines and 1,000 to 1,300 test lines. Five to seven agent hours.

## Size

One pull request. Slices, each landing whole on the branch:

1. **The wire and the shared checks.** `internal/remote.ts`, `transport/internal/wire.ts`, `answer.ts`; T1; F3
   against a hand-answering app end. P1, `package.json`, `layer-rules.json` (L1, L2).
2. **Both halves on the memory pair.** `Remote.ts`, `Serve.ts`, `Logs`; F1, F2, F6, F8, F13.
3. **Failures and interrupts.** F4, F5, F7, F12.
4. **Spans and logs.** F9, F10, F11.
5. **Docs.** README, glossary, changeset.

## What the build waits for

- **Nothing blocks the start.** The ticket's three blockers (2085, 2086, 2066) are closed. This plan touches no file
  under `kalfa/ledger/src/cloudflare/` and nothing in `kalfa/transport`, so it does not depend on what 3221, 2089
  or 3222 land.
- **Rebase conflicts only, in four shared files:** `kalfa/ledger/package.json` and `src/Package.test.ts` (3221 drops
  Alchemy's peers and amends P1), and `kalfa/ledger/README.md` and `GLOSSARY.md` (3221 and 2089 both rewrite the
  Cloudflare parts). Whichever lands second rebases. All are text conflicts, not shape conflicts.
- **What 2091 inherits.** It mounts `answer` inside the Ledger's object, keeps each connection's log in the
  gateway's note, and answers a far `Wait` as parked (2089) by sending `Waited { ref }` from the wake, through the
  gateway's push (3223). It folds the two wires' answer schemas into one, and points the stub at
  `internal/remote.ts`. 3224 adds a `Follow { ref, stream, after }` call whose `Line`s never end; the `ref` design
  already allows that.

## Words

For `kalfa/ledger/GLOSSARY.md`, in New names:

- **Log name**: Which log a connection to the app reads and appends to, `app` (the app's own log) or `spans` (the
  span log). The connection names it once, when it opens. _Avoid_: channel, database, store, target.
- **Command's half** and **app's half**: The two ends of the remote ledger over a connection. The command's half
  gives a remote ledger to code that runs away from the app, and the app's half answers it beside the app's Ledger.
  _Avoid_: client and server (the stub's _Avoid_ line already rules out client), proxy, far ledger.

`ref`, `Open`, `Interrupt`, `Line`, `Name` and `Ended` are wire names a caller never sees, so they get no glossary entry.

## Calls made here

- `serve` needs `RemoteLedger`s through `Logs`, not the `Ledger`. It uses no transaction, and a Ledger layer gives a
  `RemoteLedger` too. Sure: 90%.
- Two logs in one `Logs` service, built from two layers, not a per-connection layer. A memory or SQLite ledger
  built per connection would be a new empty ledger each time (F13). Sure: 85%.
- The command's half sends each call with its current span. The app's half runs the call under that span and adds
  no server span of its own: the provider's own span is the app's side, as with the stub and the Ledger object.
  Sure: 80%.
- `rpc.system.name` is `kalfa_transport`. It is not one of OpenTelemetry's listed values, and neither is the stub's
  `workers_rpc`. It is not `jsonrpc`, because the frames are JSON-RPC notifications and not the ledger's own calls.
  Sure: 65%; a rename is one line.
- The command's half drops an answer for an unknown `ref`. That is a late answer to a call already interrupted, as
  OTP 24 drops late replies. Sure: 85%.
- The app's half answers a bad call that has a `ref` with a defect, and drops a value with no `ref`. It closes only
  for a missing or bad `Open`, because then it does not know which log to serve. The defect matches
  `LedgerObject`'s "the call is not the wire's shape". Sure: 75%.
- The layer's build sends the opening and fails `Unreachable` when the socket is already gone. It waits for no
  answer from the app, since the sign-in's hello already proved the app answers. Sure: 70%.
- The shared checks go in a new `internal/remote.ts`, and the stub moves onto them in 2091, not here, to keep clear
  of 3221's and 2089's edits to `Stub.ts`. Sure: 80%.
- `@kalfa/transport` is an optional peer, as 1715 says for an entry point's needs. This follows
  `kalfa/codehost`'s `@kalfa/github`. Sure: 85%.

## Findings

- https://github.com/kamp-us/tea-fabrika/issues/2068 is still open, but its build landed in
  https://github.com/kamp-us/tea-fabrika/pull/2318 (`kalfa/transport/src/Hello.ts`; commit `0c707dc90`). The order
  comment lists it as "startable now". It looks done and unclosed.
- Ticket 2091's acceptance criteria still say "only through Alchemy (decision 0018)". Its comment says 3196
  overturns that, but the box was not reworded.
- After this lands, the Ledger holds two copies of the stub's checks and two sets of answer schemas
  (`cloudflare/internal/wire.ts` and `transport/internal/wire.ts`) until 2091 joins them. This is named above as
  2091's work. It is a finding so the review sees it is on purpose.

## What this plan cannot tell us

- Nothing was built or run. The Effect names were read in the installed `.d.ts` files only.
- How a hand-written or browser client misbehaves past (g) is not covered. The command's half is the only client
  this ticket ships.
- Whether no flow control holds up for a large read over a real WebSocket was not measured. Doubt 2 names the
  trade.
- The span log's own Ledger is not built yet (Telemetry's `/ledger` store). So `Logs.spans` is a memory ledger in
  every law here, and no app has one yet.

## Unresolved questions

None wait on the owner. The three doubts at the top are calls, each with its lean:

- Log named once per connection or on every call? Lean: once (70%).
- Flow control on reads? Lean: none for now (70%).
- Who maps `connect`'s failure to `Unreachable`? Lean: the send helper (70%).
