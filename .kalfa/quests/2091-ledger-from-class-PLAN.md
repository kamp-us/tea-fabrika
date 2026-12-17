# Plan: on Cloudflare, the remote ledger is served from the Ledger's own class (ticket 2091)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2091. Today's kalfa packages: `kalfa/ledger` (its `/cloudflare` and
`/transport` entry points) and a small part of `kalfa/identity` (`/ledger`). Not `next/`, nothing in `fabrikalfa/`.
Checked against `origin/main` at `41803e49b` (3221 merged in https://github.com/kamp-us/tea-fabrika/pull/3229) and this
branch at `027cd9943` (2090, https://github.com/kamp-us/tea-fabrika/pull/3269, in the merge queue). Installed: `effect`
4.1.3 (patched), `@cloudflare/workers-types` 5.20261027.1.

Read the ticket through its comments: decision 0110 replaces "only through Alchemy (decision 0018)" with "on
`cloudflare:workers`, served from the class 3221 landed", and decision 0079's rule that a `hands` client may not append
to the span log is held by a law here.

## Doubts first

The owner is away and said to make the calls. Each call under 80% is here, with its lean.

1. **This ticket waits on 3223's push to one connection (75%).** A far wait must not hold the connection: the gateway
   runs one frame at a time (`kalfa/transport/src/cloudflare/Gateway.ts`), so a wait held inside a frame handler blocks
   every later frame, and the object could never sleep. So a far wait parks, as a stub's does (2089), and its wake is
   pushed to the connection from outside any handler. That push is 3223
   (https://github.com/kamp-us/tea-fabrika/pull/3263, a draft), slice 2: `gateway.push(Target.connection({ id }), ...)`.
   If the lead cuts slice 2, the fallback costs about 10 lines: the class tags each socket with a random tag at upgrade,
   keeps it in the note, and pushes by tag. Slices 1 to 3 below do not need 3263; slices 4 and 5 do.
2. **A connection is a reader, and its wake is a hint (75%).** The command's half becomes a reader of the Ledger, as a
   program object is. A far wait that is not ready parks one row for the connection's reader, `(reader, stream)`, as
   2089's table already keys it. The wake pushes `Wake { stream, revision }` over the connection, with no `ref`. The
   command's half then asks again, with the same `ref`, for each wait it holds on that stream, and also asks again at a
   recheck (20 seconds, the stub's `RECHECK`). This is the stub's own loop
   (`kalfa/ledger/src/cloudflare/Stub.ts`), so a lost wake costs one recheck, never a hung wait. The other way: push the
   answer itself, `Waited { ref, ... }`. It needs the `ref` inside the reader's name, one row per call, and gives no
   cover for a lost wake, since 2090's command half never asks twice.
3. **The class serves the `app` log only, for now (65%).** The span log has no home on Cloudflare yet: Telemetry's
   span-log store (https://github.com/kamp-us/tea-fabrika/issues/2224) and the command's spans
   (https://github.com/kamp-us/tea-fabrika/issues/2231) are not built, and no decision says whether the span log is a
   second table in the Ledger's object or an object of its own. Both are bigger than this ticket: a second table changes
   `/sqlite`'s fixed table and the parked table's key; a separate object must sign clients in without the membership
   log. So an `Open { log: "spans" }` on the class ends the connection with `ledger.serve.refused`, as an unknown log
   does in 2090. The served set is a parameter of the shared step, so adding `spans` later is one line plus its store.
   The 2090 far laws on `spans` (F10) keep running on Node's `serve`, not in workerd.
4. **Sign-in is a class option, and Identity ships the one that refuses `hands` (70%).** Decision 0076 says "the gateway
   stamps the sender, refuses a `hands` client, and hands the connection to `serve`", and the gateway's half lives in
   the Ledger's class (0076, 0110). The Ledger cannot import Identity (Identity imports the Ledger;
   `layer-rules.json`). So `LedgerObject`'s options gain `signIn?`, a plain value with three schemas and a check; the
   Ledger knows no sender. Identity's `/ledger` entry gains `signIn`, the value an app passes, and holds the law: a
   `hands` key gets the same refusal as every other refusal. A `hands` client then opens no log at all, which holds
   0079 ("any signed-in client except `hands` may append" to the span log) and 0076 ("every signed-in client that is
   not `hands` may read"). The other way: the app writes its own check, and no kalfa law holds the rule.

## The answer in five lines

- `LedgerObject(settings, { admissions?, waker, signIn? })`: with `signIn`, the class accepts WebSockets through
  Transport's Cloudflare gateway, signs each one in with the hello, and then answers 2090's wire on it, against its
  own Ledger. With no `signIn`, `fetch` answers 404 and no socket is accepted.
- 2090's `serve` and the class share one pure step, `decide(served, opened, value)`, which says what a frame does. Node's
  `serve` runs it over a socket; the class runs it in the gateway's `frame` handler and keeps the opened log in the
  connection's note.
- In the class, an append, a read and a list run inside the frame handler, one frame at a time. A wait answers at once
  when ready, or parks the connection's reader and sends nothing. A wake for a connection's reader is pushed to that
  connection as `Wake`; every other wake goes to the app's Waker. Closing a connection takes its parked rows out.
- The command's half asks again for a wait on a `Wake` of its stream and at each recheck, with the same `ref`. Node's
  `serve` restarts the wait under that `ref`, so one client works with both app halves.
- Spans: the gateway runs each frame in `transport.serve`, a child of the trace the frame carried, and the call's
  provider span is its child. `ledger.serve.refused` and `ledger.serve.dropped` stay events on a short `ledger.serve`
  span, as 2090 made them.

## Look first: what was read

- `AGENTS.md`; the ticket and its four comments; parent https://github.com/kamp-us/tea-fabrika/issues/1764 as 2090's
  plan quotes it; decisions 0016, 0039, 0048, 0076, 0079, 0081, 0090, 0110. Tickets 2088, 2089, 2090 (its plan,
  `.kalfa/quests/2090-remote-ledger-PLAN.md`), 2112, 2151, 2224, 2231, 2905, 3221, 3223 (its plan on
  `origin/umut/t3223-gateway-push`), 3224. The design reference.
- Glossaries: `kalfa/ledger/GLOSSARY.md` (ledger object, log name, command's half and app's half, parked wait, reader,
  wake, waker, recheck), `kalfa/transport/GLOSSARY.md` (connection, note, refusal close code),
  `kalfa/identity/GLOSSARY.md` (sender, sign-in, sign-in proof, unknown key), `kalfa/telemetry/GLOSSARY.md` (span log).
- Settled check: `rg -il` over decisions, glossary, patterns and runbooks for `hands`, `span log`, `sign-in|signed-in`,
  `parked|wake`, `push`. Every hit was read. None settles where the span log lives on Cloudflare (doubt 3) or how a far
  wait is answered from a class (doubt 2).
- Code on this branch (2090): `kalfa/ledger/src/transport/Serve.ts`, `Remote.ts`, `index.ts`, `internal/wire.ts`,
  `internal/answer.ts`; `layer-rules.json`.
- Code on main: `kalfa/ledger/src/cloudflare/LedgerObject.ts`, `index.ts`, `Parked.ts`, `Reader.ts`, `Waker.ts`,
  `Stub.ts` (`RECHECK`), `internal/object.ts`, `internal/parking.ts`, `Class.test.ts`, `Laws.integration.test.ts`,
  `ledger-worker.test-support.ts` (the three failing classes `LedgerLawThrower`, `LedgerLawHanger`,
  `LedgerLawSpinner`), `vitest.config.ts`, `Package.test.ts`. `kalfa/transport/src/cloudflare/Gateway.ts`,
  `Connection.ts`, `Hibernation.ts`, `MemoryGateway.ts`, `ServeHello.test.ts` (G17: the challenge lives through a sleep
  in the note), `GatewayLaws.integration.test.ts`; `kalfa/transport/src/Hello.ts`, `Transport.ts`,
  `internal/message.ts`, `Format.ts`. `kalfa/identity/src/SignIn.ts`, `Sender.ts`, `Membership.ts`,
  `MembershipLedger.ts`, `package.json`. `fabrikalfa/src/worker.ts` (still an Alchemy class over `layer` and `serve`).

## How others do it

- **Erlang/OTP: a process is a reader, and a message to it is a hint it acts on.** A `gen_server` that waits on a
  resource registers itself (a `monitor` or a subscription) and gets a plain message later; it then asks again. 2089
  took this for program objects (the Reader and its recheck). Here the connection is the reader. (From memory:
  https://www.erlang.org/doc/system/design_principles.html.)
- **Elm: `update` returns what to do; the runtime does it.** The shared step `decide` is pure: it takes the opened log
  and a frame's value and gives a `Step` value. Each host (a socket fiber, a gateway handler) performs it. This keeps one
  set of rules for both halves.
- **Phoenix Channels and Cloudflare's partyserver: push to one connection by its id.** Phoenix's `push` to one socket
  and partyserver's `getConnection(id)` then `send` (both read for 3223's plan). 3263 gives kalfa the same.
- **Cloudflare's hibernation API.** A socket accepted with `ctx.acceptWebSocket` outlives the object's memory; events
  come one at a time to `webSocketMessage`; work after a call answers is kept with `waitUntil`
  (https://developers.cloudflare.com/durable-objects/best-practices/websockets/). Transport's gateway already wraps
  it; this plan mounts it and adds nothing of the platform.
- **The hello on a served gateway (ours).** `ServeHello.test.ts` G17 sends the challenge from `open`, saves it in the
  note and checks the hello in `frame`. The class does exactly that.
- **Helpers reused, none new from npm:** `Transport.challenge`, `accept`, `answer`, `encode`; Transport's `serve`,
  `Hibernation.layer`, `Format.layerJsonRpc`, `MemoryGateway`; 2090's `answer`, wire and stub checks; 2089's parking;
  Effect's `Deferred`; Identity's `SignIn.check`, `Membership.view`, `MembershipLedger.layer`.

## The shape

Sketches. Names follow the code. Nothing was type-checked.

### The shared step: `kalfa/ledger/src/transport/internal/step.ts` (new)

Moves the frame rules out of 2090's `Serve.ts`, unchanged, so the two app halves cannot drift.

```ts
/** What one frame's value does to a connection. The host performs it. */
export type Step =
  | { readonly _tag: "Open"; readonly log: Log }                 // save the log; nothing sent
  | { readonly _tag: "End" }                                     // event ledger.serve.refused, then end the connection
  | { readonly _tag: "Run"; readonly log: Log; readonly call: Call }
  | { readonly _tag: "Stop"; readonly ref: number }              // Interrupt
  | { readonly _tag: "Answer"; readonly answer: Answer }         // the one defect answer for a value with a ref that is no call
  | { readonly _tag: "Drop" }                                    // event ledger.serve.dropped (none on the span log)
  | { readonly _tag: "Nothing" };                                // a second Open

/** The step for one value. `served` is the logs this host serves: an Open for another one ends the connection. */
export const decide: (
  served: ReadonlySet<Log>,
  opened: Option.Option<Log>,
  value: Schema.Json,
  read: { readonly sent: (value: unknown) => Result<Sent, unknown>; readonly refd: (value: unknown) => Result<Refd, unknown> },
) => Step;
```

`Serve.ts` keeps its signature and runs `decide` with `served` = both logs. `misshapen` and `event` move with it.

### The wire: `transport/internal/wire.ts` gains one answer

```ts
/** A wake: the stream grew past a wait the connection's reader parked. A hint, with no ref: the command's half asks again. */
const Wake = Schema.TaggedStruct("Wake", { stream: Schema.NonEmptyString, revision: Revision });

export const Answer = Schema.Union([Appended, Waited, Line, Name, Ended, Wake]);
```

Node's `serve` never sends `Wake`. The command's half reads it whatever host answered.

### The command's half: `transport/Remote.ts`

```ts
export const layer: (
  log: Log,
  options?: { readonly recheck?: Duration.Input },   // RECHECK when left out
) => Layer.Layer<RemoteLedger, Unreachable, Socket.Socket | Format>;
```

`wait(stream, after)`, after `waitChecked`:

1. Take a `ref`, keep `{ stream, after, deferred }`, send `Wait`.
2. Race the deferred against: a `Wake` for `stream` (each wait on that stream is told), and the recheck timer.
3. On a wake or a recheck, send the same `Wait` again with the same `ref`, and go to 2. On `Waited`, answer as 2090 did.
4. On interrupt, send `Interrupt { ref }` as 2090 did.

A `Wake` for a stream no wait holds is dropped. `RECHECK` moves from `cloudflare/Stub.ts` to `src/internal/remote.ts`
(platform-free, both import it), and `Stub.ts` re-exports it, so `@kalfa/ledger/cloudflare`'s export stays.

### The sign-in a class takes: `transport/SignIn.ts` (new, exported from `@kalfa/ledger/transport`)

```ts
/** What the app's sign-in answers for one connection: in, with the answer the client reads, or refused, with its answer. */
export type Signed<A> =
  | { readonly _tag: "SignedIn"; readonly answer: A }
  | { readonly _tag: "Refused"; readonly answer: A };

/**
 * The app's sign-in on the Ledger's connections: the challenge's, the proof's and the answer's schemas, how a challenge is
 * made, and the check. The check may read the Ledger it runs beside (Identity's membership log is on it), and nothing more:
 * no transaction, no other service.
 */
export interface SignIn<C extends Schema.Top, P extends Schema.Top, A extends Schema.Top> {
  readonly challenge: C;
  readonly proof: P;
  readonly answer: A;
  readonly issue: Effect.Effect<C["Type"]>;
  readonly check: (
    proof: P["Type"],
    challenge: C["Type"],
  ) => Effect.Effect<Signed<A["Type"]>, never, RemoteLedger>;
}

/** The versions of the Ledger's wire a connection's hello may pick. */
export const VERSIONS: ReadonlyArray<number> = [1];

/** The ping interval the Ledger's gateway answers a hello with. */
export const PING: Duration.Input = "30 seconds";
```

It lives in `/transport`, not `/cloudflare`, so it imports no platform module, and Identity's value fits it by shape
(Identity imports no Transport; see the Identity part).

### The class: `cloudflare/LedgerObject.ts` and `cloudflare/internal/object.ts`

```ts
export interface ObjectOptions<List extends ReadonlyArray<AnyAdmission>, Env, C, P, A> {
  readonly admissions?: Admissions<List>;
  readonly waker: (env: Env) => Layer.Layer<Waker>;
  /** The app's sign-in. With it the class takes the signed-in connection (decision 0076); with none, `fetch` answers 404. */
  readonly signIn?: SignIn<C, P, A>;
}

export type LedgerClass<Env = unknown> = new (
  ctx: cf.DurableObjectState,
  env: Env,
) => cf.CloudflareWorkersModule.DurableObject<Env> & Calls & Sockets;

/** The platform's four socket slots, each handed to the gateway. */
export interface Sockets {
  readonly fetch: (request: cf.Request) => Promise<cf.Response>;
  readonly webSocketMessage: (ws: cf.WebSocket, message: string | ArrayBuffer) => Promise<void>;
  readonly webSocketClose: (
    ws: cf.WebSocket,
    code: number,
    reason: string,
    wasClean: boolean,
  ) => Promise<void>;
  readonly webSocketError: (ws: cf.WebSocket, error: unknown) => Promise<void>;
}
```

`started` builds, in the constructor, as it does today:

1. A `Deferred<Gateway>`.
2. The Ledger layer with the app's admissions and the **joined Waker**: a wake whose reader is a connection's goes to
   `gateway.push(Target.connection({ id }), Answer, { _tag: "Wake", stream, revision })` after awaiting the deferred;
   any other wake goes to the app's Waker. A wake only follows a write, and a write only follows the build, so the
   deferred is always done by then.
3. With `signIn`: `Transport serve({ note: Note, open, frame, closed })` over `Hibernation.layer(ctx)` and
   `Format.layerJsonRpc`, built into a `Gateway`, which completes the deferred. With none: no gateway.
4. `serve` (the four calls), as today.

`fetch` checks `Upgrade: websocket` (426 otherwise) and runs `gateway.upgrade({ traceFrames: true })`. The three slots
call the gateway's. A class with no `signIn` answers 404 from `fetch`, and its slots do nothing.

### The connection: `cloudflare/internal/connections.ts` (new)

```ts
/** A connection's note: waiting for its hello, signed in, or opened on a log. One value, so no state mixes two. */
const Note = <C extends Schema.Top>(challenge: C) =>
  Schema.Union([
    Schema.TaggedStruct("Challenged", { challenge }),
    Schema.TaggedStruct("SignedIn", {}),
    Schema.TaggedStruct("Opened", { log: Log }),
  ]);

/** The reader a connection is: its far waits park under it, and its wakes go back over it. Reserved: no Reader may take it. */
export const readerOf = (id: ConnectionId): string => `${CONNECTION_READER}${id}`;
export const connectionOf = (reader: string): Option.Option<ConnectionId>;
const CONNECTION_READER = "@kalfa/ledger/connection/";
```

- **open:** `issue` a challenge, save `Challenged`, send `Transport.challenge(signIn.challenge)`.
- **frame, `Challenged`:** `Transport.accept({ versions: VERSIONS, hello: signIn.proof })`. A frame that does not fit
  closes with 4000 and the error's name; `NoSharedVersion` is answered, then closed with 4000. Then `check` with the
  object's own `RemoteLedger`. `SignedIn`: save `SignedIn`, then send the answer (version, `PING`, the app's answer).
  `Refused`: send the answer, then close with 1000 (the app has said its piece; Transport's 4000 is for its own
  refusals).
- **frame, `SignedIn` or `Opened`:** `format.read`; a frame of another method is `Drop`. Then `decide({"app"}, ...)`:
  - `Open`: save `Opened`.
  - `End`: the event, then `connection.close(1000)`, as 2090's `serve` ends its stream.
  - `Run` of `Append`, `Read`, `Streams`: run 2090's `answer(ledger, call)`, sending each answer with
    `connection.send`, inside this frame.
  - `Run` of `Wait`: `parked.wait(readerOf(connection.id), stream, after)`. `Ready` sends `Waited { ref, exit:
    succeed(revision) }`; a failure or a defect sends it as the exit; `Parked` sends nothing.
  - `Stop`: nothing. A read already ended in its own frame; a parked wait's row is the reader's, and a wake for a wait
    the client let go is dropped by the client.
  - `Answer`, `Drop`, `Nothing`: as 2090.
- **closed:** `parked.leave(readerOf(connection.id))`. A failure is dropped: a stale row wakes once, its push finds no
  socket, and it is gone.

### Parked waits: `ParkedWaits` gains `leave`

```ts
readonly leave: (reader: string) => Effect.Effect<void, Failure>; // DELETE FROM ledger_parked WHERE reader = ?
```

`LedgerObject.serve`'s `wait` and `Reader.layer` die for a reader that starts with `CONNECTION_READER`: a program
object could otherwise take a connection's wakes.

### Identity: `kalfa/identity/src/LedgerSignIn.ts` (new, exported from `@kalfa/identity/ledger`)

```ts
/** What a client reads after its hello on the Ledger's connection: its sender, or one refusal that names no reason. */
export const LedgerAnswer = Schema.Union([
  Schema.TaggedStruct("SignedIn", { sender: Sender }),
  Schema.TaggedStruct("Refused", {}),
]);

/** The Ledger's sign-in for a project: a fresh challenge, `SignIn.check` against the membership log, and `hands` refused (decision 0076). */
export const signIn = {
  challenge: Challenge,
  proof: Proof,
  answer: LedgerAnswer,
  issue: /* 32 bytes from SecureRandom.layerWebCrypto, SignIn.fromBytes */,
  check: (proof, challenge) => /* Membership.view over MembershipLedger.layer: no project, UnknownKey,
    SignInRefused and a `hands` sender each answer Refused({}); any other sender SignedIn({ sender }) */,
};
```

Identity imports no Transport type: the value fits `SignIn` by shape, and the Ledger's type law (T2) checks it with a
stand-in of the same shape. An unknown key is refused here for now; the waiting connection is
https://github.com/kamp-us/tea-fabrika/issues/2070.

## One value traced: a far wait across a sleep

1. `kalfa incidents watch` (any reading command) has a `RemoteLedger` from `layer("app")` over a socket signed in at the
   Ledger's object `workspace`. It calls `wait("incidents/i-7", 4)`.
2. `waitChecked` passes. `ref` 9 is kept; `{ _tag: "Wait", ref: 9, stream, after: 4 }` goes out.
3. workerd calls the class's `webSocketMessage`. The gateway reads the note: `Opened { log: "app" }`. `decide` gives
   `Run`. `parked.wait("@kalfa/ledger/connection/<id>", "incidents/i-7", 4)`: head is 4, so one row is parked. Nothing
   is sent. The handler returns; the lock is free.
4. No event for 10 seconds: the object sleeps. Its memory goes; the socket, its note and the parked row stay.
5. A program object appends `incidents/i-7` at revision 5 through its stub. The object wakes, builds its Ledger and
   gateway again, and appends. The wrapped `append` sweeps: the row is due, taken out, and handed to `background`.
6. The joined Waker sees a connection's reader, awaits the deferred gateway, and pushes `{ _tag: "Wake", stream:
   "incidents/i-7", revision: 5 }` to that connection id.
7. The command's half reads `Wake`, finds ref 9 waits on that stream, and sends the same `Wait` again.
8. The class answers `Ready`: `{ _tag: "Waited", ref: 9, exit: succeed(5) }`. The command's `wait` gives 5.

If step 6's push is lost, step 7 happens at the recheck instead, 20 seconds after step 2.

## Generators

- **(a) a hello.** Admitted; refused by the check; a frame that is no hello (bad text, another method, a proof that does
  not fit the schema); no shared version; a `value` frame before any hello; the object sleeping 0 to 3 times between the
  challenge and the hello.
- **(b) frames after sign-in.** 2090's (g) as they are, plus a second hello (a frame of method `hello`, which passes the
  format read and reaches the method check).
- **(c) when a wait answers.** Ready at once; parked, then woken by an append on the same connection, on another
  connection, through a stub (a program) or by a transaction; parked, then the object sleeps 1 to 3 times before the
  append; parked with the push dropped, then the recheck.
- **(d) reader names.** A connection's reader; program reader names drawn from `NAME_CHARS`; names that pass
  `Checks.isName` and start with `CONNECTION_READER` (they reach the reserved check); names equal to the prefix with one
  character cut.
- **(e) admissions.** 2090's (f): none, one that admits, the first of two refuses, the second of two refuses.
- **(f) how a connection ends.** The client closes with 1000 or 4000; an error event; the app closes it (a refused
  sign-in, an `End`). With 0 to 3 parked waits on 1 or 2 streams.
- **(g) the log an Open names.** `app`; `spans` (passes the `Log` schema, reaches the served check).
- **(h) the sender a sign-in finds.** `window`, `hands`, `command`, `agent` with and without a key; an unknown key; a
  revoked key; a bad signature; no project yet.

## Laws

Every law but C11 to C14 runs in Node on each pull request. The class's laws run Transport's gateway on the stand-in
(`@kalfa/transport/cloudflare/memory`) over the storage stand-in, with `cloudflare:workers` aliased as 3221 does. C11 to
C14 start workerd, so they run only in CI (`gh workflow run scheduled.yaml --ref umut/t2091-ledger-from-class`), never
on the laptop. No stand-in replaces them: they prove the platform delivers frames, sleeps and pushes as the stand-in
says, with real program classes failing beside the Ledger.

| Law                   | What it holds                                                                                                                                                                                                                                                                                                                                                                               | Kind                                         | Inputs                               | Plant (the wrong product rule that turns it red)                                                             |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| T2                    | `ObjectOptions` takes `signIn?: SignIn<C, P, A>`; `SignIn.check` needs `RemoteLedger` and nothing else; `Signed` is `SignedIn \| Refused`; `ParkedWaits` has `leave`; `layer(log, options?)`; Identity's `signIn` is assignable to `SignIn` (checked in Identity's types test, with `@kalfa/ledger/transport` as a type-only dev import).                                                   | type                                         | a type is one value                  | Type `check`'s needs as `Ledger` (an app's check could run a transaction); make `signIn` required.           |
| L1 (amended)          | `kalfa/ledger/src/cloudflare/` is its own layer, `kalfa-ledger-cloudflare`, importing `kalfa-ledger`, `kalfa-ledger-transport`, `kalfa-transport` and `kalfa-diagnostics`, and no program package.                                                                                                                                                                                          | lint (`lint:layers`)                         | none: a rule                         | Import `@kalfa/program` in `connections.ts`.                                                                 |
| L2 (amended)          | No file of the Ledger outside `src/transport/` and `src/cloudflare/` imports `@kalfa/transport`.                                                                                                                                                                                                                                                                                            | lint                                         | none: a rule                         | Import `Format` in `src/internal/remote.ts`.                                                                 |
| S1                    | `decide` gives the step its table says for each value of (b), each opened state and each served set of (g).                                                                                                                                                                                                                                                                                 | test                                         | (b), (g), 100 runs                   | Take an `Open` for a log not in `served`.                                                                    |
| S2                    | 2090's laws F1 to F13 stay green over `Serve.ts` running `decide`.                                                                                                                                                                                                                                                                                                                          | test (kept)                                  | theirs                               | Run calls before `Open` (F12 is red).                                                                        |
| S3                    | Sign-in on the class: an admitted hello gets the app's answer whole, and then `Open` and calls answer; a refused one gets the refusal answer, the socket closes with 1000, and no frame after it changes the ledger; a frame that is no hello closes with 4000 and the error's name; no shared version is answered and closed with 4000; a `value` frame before the hello closes with 4000. | test                                         | (a), 100 runs                        | Save `SignedIn` before `check` answers; run `decide` on a `Challenged` note.                                 |
| S4                    | The challenge lives through 1 to 3 sleeps between `open` and the hello; the check gets the saved one.                                                                                                                                                                                                                                                                                       | test                                         | (a)'s sleeps, 50 runs                | Keep the challenge in the wake's memory.                                                                     |
| S5                    | `LedgerTest.suite`, `waits` and `streams` pass through `layer("app")` against the class on the stand-in.                                                                                                                                                                                                                                                                                    | test                                         | the suites' own generators, 100 runs | Answer a ready wait with `after` in place of the head; save `Opened` with no log check.                      |
| S6                    | A far append through the class passes the class's admissions: `Placed` for an admitted one, the same `AdmissionRefused` for a refused one, nothing kept.                                                                                                                                                                                                                                    | test                                         | (e), 100 runs                        | Run `answer` against a ledger built without the admissions.                                                  |
| S7                    | A far wait that is not ready holds nothing: on the same connection, an append past it, a read and a list answer, and the wait then answers once. The same for each waker of (c).                                                                                                                                                                                                            | test                                         | (c), 100 runs                        | Run the wait as `ledger.wait` inside the frame handler (the next frame never runs; the law's timeout fires). |
| S8                    | A parked far wait answers after the object sleeps 1 to 3 times and another connection, or a stub, appends past it.                                                                                                                                                                                                                                                                          | test                                         | (c)'s sleeps, 50 runs                | Keep a connection's waits in a `Map` in memory in place of parked rows.                                      |
| S9                    | A wake for a connection's reader is pushed to that connection only and never reaches the app's Waker; a wake for any other reader reaches the app's Waker only.                                                                                                                                                                                                                             | test                                         | (d), 100 runs                        | Route by `reader.startsWith("@")`; push to every connection by a shared tag.                                 |
| S10                   | A stub's wait call or `Reader.layer` naming a reader that starts with `CONNECTION_READER` dies, naming the reader; other names of (d) pass.                                                                                                                                                                                                                                                 | test                                         | (d), 100 runs                        | Drop the reserved check (a program steals a connection's wakes).                                             |
| S11                   | However a connection ends, its reader has no parked row after `closed`, and no other reader's row is touched.                                                                                                                                                                                                                                                                               | test (reads `ledger_parked` on the stand-in) | (f), 100 runs                        | Skip `leave` in `closed`; delete with `LIKE` on a prefix that matches a longer connection id.                |
| S12                   | Stopping a far read after one line, and `Interrupt` for a `ref` with no running call, change nothing: later calls answer, and late lines are dropped by the command's half.                                                                                                                                                                                                                 | test                                         | (b), 50 runs                         | Close the connection on an `Interrupt` the class cannot honor.                                               |
| S13                   | Spans on the class: each call's provider `ledger.<call>` span is a child of the frame's `transport.serve` span, in the command's trace; `ledger.serve.refused` and `ledger.serve.dropped` are events on a `ledger.serve` span under the frame's span; no span holds a stream, id, type, body or metadata beyond what 2090's do.                                                             | test (in-memory tracer)                      | (b), 50 runs                         | Run the call under a new root span; put the event on `transport.serve` itself.                               |
| S14                   | An `Open { log: "spans" }` on the class ends the connection with `ledger.serve.refused`, and nothing is appended.                                                                                                                                                                                                                                                                           | test                                         | (g), 20 runs                         | Serve `spans` from the app's ledger.                                                                         |
| S15                   | With no `signIn`, `fetch` answers 404 and no socket is accepted; with one, a request with no `Upgrade: websocket` gets 426.                                                                                                                                                                                                                                                                 | test                                         | scenario                             | Accept a socket with no sign-in (an unsigned client reads the ledger).                                       |
| F1 (amended for 2091) | The class's public members are the four calls and the platform's four socket slots, nothing else.                                                                                                                                                                                                                                                                                           | test                                         | scenario                             | Add a public `gateway` field.                                                                                |
| W1                    | A far wait held by the command's half asks again with the same `ref` on a `Wake` of its stream, and only for waits on that stream.                                                                                                                                                                                                                                                          | test (a hand-answering app end)              | (c), 100 runs                        | Ignore `Wake` (only the recheck ends the wait: red under a recheck of an hour).                              |
| W2                    | With every `Wake` dropped, a far wait still answers by its recheck (`TestClock`).                                                                                                                                                                                                                                                                                                           | test                                         | (c), 50 runs                         | No recheck.                                                                                                  |
| W3                    | On Node's `serve`, a wait asked again under one `ref` answers once, and the app's running-wait count stays at most 1.                                                                                                                                                                                                                                                                       | test (2090's recorder)                       | scenario, 50 runs                    | Take a new `ref` on each recheck and never `Interrupt` the old one.                                          |
| I1                    | Identity's `signIn.check` answers `SignedIn { sender }` exactly for a valid proof of a live key whose sender is not `hands`. A `hands` sender, an unknown key, a revoked key, a bad signature and no project each answer the same `Refused({})`.                                                                                                                                            | test (in `kalfa/identity`)                   | (h), 100 runs                        | Let `hands` in (decisions 0076 and 0079 broken); answer an unknown key apart.                                |
| C11                   | On workerd, through a real WebSocket to the class: the sign-in, then `LedgerTest.suite`, `waits` and `streams` through `layer("app")`.                                                                                                                                                                                                                                                      | integration                                  | the suites' generators, 20 runs      | Forget to forward `webSocketMessage` to the gateway.                                                         |
| C12                   | On workerd, with `LedgerLawThrower`, `LedgerLawHanger` and `LedgerLawSpinner` in the same Worker, one hung and one spinning at the time: a far read, a far wait and a far append through the connection all answer.                                                                                                                                                                         | integration                                  | scenario                             | Build a program class's layer in the Ledger class's constructor.                                             |
| C13                   | On workerd, a far append passes the test Worker's `Quota` admission: charged when admitted, refused under `refused/`.                                                                                                                                                                                                                                                                       | integration                                  | (e)                                  | As S6's plant.                                                                                               |
| C14                   | On workerd, a far wait parks, the object is left 12 seconds (it sleeps), another connection appends, and the wait answers through the pushed `Wake`, with a recheck of an hour.                                                                                                                                                                                                             | integration                                  | scenario                             | As S8's plant.                                                                                               |

The stand-in law for the `hands` rule end to end is S3 (a refused sign-in serves nothing) with I1 (a `hands` sender
is refused). They meet only by shape: the Ledger may not import Identity, and Identity's tests do not build the
Ledger's class, which would pull Transport into Identity. That gap is named under what this plan cannot tell.

## Files

| File                                                                                    | Change                                                                                      | Product lines expected |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ---------------------- |
| `kalfa/ledger/src/transport/internal/step.ts`                                           | new: `Step`, `decide`, and `misshapen` and `event` moved from `Serve.ts`                    | ~80                    |
| `kalfa/ledger/src/transport/Serve.ts`                                                   | runs `decide`; no change of behavior                                                        | -40, +20               |
| `kalfa/ledger/src/transport/internal/wire.ts`                                           | `Wake` answer                                                                               | ~6                     |
| `kalfa/ledger/src/transport/Remote.ts`                                                  | `options.recheck`; the wait loop asks again on `Wake` and at the recheck                    | ~50                    |
| `kalfa/ledger/src/transport/SignIn.ts`                                                  | new: `SignIn`, `Signed`, `VERSIONS`, `PING`                                                 | ~45                    |
| `kalfa/ledger/src/transport/index.ts`                                                   | exports `SignIn`, `Signed`, `VERSIONS`, `PING`                                              | ~10                    |
| `kalfa/ledger/src/internal/remote.ts`                                                   | `RECHECK` moved here                                                                        | ~4                     |
| `kalfa/ledger/src/cloudflare/internal/connections.ts`                                   | new: the note, the reader name, `open`, `frame`, `closed`                                   | ~160                   |
| `kalfa/ledger/src/cloudflare/LedgerObject.ts`                                           | `signIn` option; the joined Waker; the deferred gateway; reserved reader check in `wait`    | ~60                    |
| `kalfa/ledger/src/cloudflare/internal/object.ts`                                        | `fetch` and the three socket slots                                                          | ~40                    |
| `kalfa/ledger/src/cloudflare/internal/parking.ts`, `Parked.ts`                          | `leave`                                                                                     | ~15                    |
| `kalfa/ledger/src/cloudflare/Reader.ts`                                                 | reserved name check                                                                         | ~5                     |
| `kalfa/ledger/src/cloudflare/Stub.ts`                                                   | re-exports `RECHECK`                                                                        | ~2                     |
| `kalfa/ledger/src/cloudflare/index.ts`                                                  | exports `Sockets`; doc text                                                                 | ~10                    |
| `kalfa/identity/src/LedgerSignIn.ts`                                                    | new: `LedgerAnswer`, `signIn`                                                               | ~60                    |
| `kalfa/identity/src/MembershipLedger.ts`                                                | re-exports `signIn`, `LedgerAnswer` from `/ledger`                                          | ~4                     |
| `layer-rules.json`                                                                      | `kalfa-ledger-cloudflare` entry, above `kalfa-ledger`                                       | ~6                     |
| `kalfa/ledger/README.md`                                                                | the class takes connections; the far wait is a reader                                       | docs                   |
| `kalfa/ledger/GLOSSARY.md`, `kalfa/identity/README.md`                                  | new words below; Identity's Ledger sign-in                                                  | docs                   |
| `.changeset/ledger-from-class.md`                                                       | `"@kalfa/ledger": minor`, `"@kalfa/identity": minor`                                        | docs                   |
| `kalfa/ledger/src/transport/Step.test.ts`, `Wake.test.ts`                               | S1, W1 to W3                                                                                | tests                  |
| `kalfa/ledger/src/cloudflare/Connections.test.ts`, `Connections.test-support.ts`        | S3 to S15 over `MemoryGateway` and the storage stand-in; a signed-in client end             | tests                  |
| `kalfa/ledger/src/cloudflare/Class.test.ts`, `Cloudflare.types.test.ts`                 | F1 amended, T2                                                                              | tests                  |
| `kalfa/ledger/src/cloudflare/ledger-worker.test-support.ts`, `Laws.integration.test.ts` | a `LedgerConnections` class with a test sign-in and a `/connect/<object>` route; C11 to C14 | tests                  |
| `kalfa/identity/src/LedgerSignIn.test.ts`, `LedgerSignIn.types.test.ts`                 | I1, T2's Identity half                                                                      | tests                  |

About 580 product lines and 1,300 to 1,600 test lines. Eight to ten agent hours.

## Size

One pull request. Slices, each landing whole on the branch:

1. **The shared step and the command's wake.** `step.ts`, `Serve.ts` on it, `Wake`, the wait loop, `RECHECK` moved.
   S1, S2, W1 to W3. Needs nothing new.
2. **The sign-in value.** `SignIn.ts`, Identity's `LedgerSignIn.ts`. T2, I1.
3. **The class takes connections, with no push.** `connections.ts`, `object.ts`, the `signIn` option, `leave`, the
   reserved reader, `layer-rules.json`. S3 to S7, S10 to S15, F1. Runs on main's gateway.
4. **The wake pushed.** The joined Waker and the deferred gateway, after 3263 lands. S8, S9.
5. **workerd.** The test Worker's class and route; C11 to C14, run in CI with the scheduled workflow.
6. **Docs.** README, glossaries, changeset.

## What the build waits for

- **2090 lands and this branch is rebased on main.** 3221 is on main; 2090 is not yet. Text conflicts only:
  `kalfa/ledger/package.json`, `src/Package.test.ts` (P1 amended by both), `README.md` and `GLOSSARY.md`.
  Rebase before slice 3.
- **3263 (ticket 3223) lands with push to one connection and the stand-in's `call`.** Slices 1 to 3 do not need it.
  If it lands without slice 2, take doubt 1's tag fallback.
- **Ticket 2091 should list 3223 as a blocker.** It does not today (Findings).

## Words

For `kalfa/ledger/GLOSSARY.md`:

- **Connection's reader**: The reader a signed-in connection to the Ledger's object is. Its far waits park under it, and
  a wake for it goes back over the connection, which then asks again. _Avoid_: session, subscriber, listener.
- **Sign-in** (in the Ledger's object): The app's check on each connection, given to the Ledger's class, which lets the
  connection in or refuses it, with an answer the client reads. Identity's word, used as Identity defines it; the Ledger
  knows no sender. _Avoid_: auth, login, handshake, hello (Transport's frame).

`Wake` as a wire answer, `Step` and `decide` are names a caller never sees, so they get no entry. Extend **Wake**'s
entry: "over a connection, the wake is a frame to the command's half".

## Calls made here

- Calls run inside the frame handler, one frame at a time per connection; only a wait parks. A long read holds up later
  frames on its own connection, never another connection's. This is the platform's model, and 2090's doubt 2 already
  rests on it. Sure: 80%.
- The app's half on the class runs no `withParentSpan`: the gateway already makes each frame's span a child of the
  frame's trace, so the provider span sits one level lower than on Node. Same trace, truer tree. Sure: 80%.
- A refused sign-in sends its answer, then closes with 1000; Transport's 4000 is kept for Transport's own refusals, as
  its glossary says. Sure: 75%; one line to change.
- `PING` is a Ledger constant, 30 seconds, until Transport's ping (https://github.com/kamp-us/tea-fabrika/issues/2069,
  https://github.com/kamp-us/tea-fabrika/pull/3273) gives a default to use. Sure: 65%; one line.
- `VERSIONS` is `[1]`, owned by the Ledger's wire, not by the app's sign-in. Sure: 85%.
- `leave` on close, by exact reader, not by prefix: one reader per connection makes the delete exact. Sure: 85%.
- The reserved reader prefix `@kalfa/ledger/connection/` is checked where a reader name enters (a stub's wait call and
  `Reader.layer`), so no program reader can take it. A column in `ledger_parked` would need a migration of tables
  already deployed. Sure: 75%.
- The Ledger's class keeps the chief of staff's shape and adds one optional member, `signIn`. Sure: 90%.

## Findings

- Ticket 2091 is not marked blocked by https://github.com/kamp-us/tea-fabrika/issues/3223, but a far wait from the class
  needs its push (doubt 1). 3223's PR https://github.com/kamp-us/tea-fabrika/pull/3263 is a draft.
- Ticket 2091's acceptance criteria still say "only through Alchemy (decision 0018)"; the comments overturn it (decision
  0110), but the box was not reworded. 2090's plan found the same.
- The span log has no home on Cloudflare (doubt 3). https://github.com/kamp-us/tea-fabrika/issues/2224 and
  https://github.com/kamp-us/tea-fabrika/issues/2231 should say whether it is a second table in the Ledger's object or
  an object of its own, and how a `spans` connection signs in there. Until then the class refuses `spans`.
- An unknown key is refused on the Ledger's connection, not kept waiting; that is
  https://github.com/kamp-us/tea-fabrika/issues/2070.
- A connection keeps reading and appending after its key goes out, until it closes. This is
  https://github.com/kamp-us/tea-fabrika/issues/2905's gap, here on the Ledger's connection. The Ledger keeps no sender
  in the note, so 2905's fix has to reach the Ledger's gateway too.
- `fabrikalfa/src/worker.ts` still builds its Ledger object as an Alchemy class over `layer` and `serve`, not
  `LedgerObject`; it serves no connection. Nothing here changes it.

## What this plan cannot tell us

- Nothing was built or run. Effect, Transport and 3263 names were read in source and `.d.ts` files only.
- Whether workerd keeps a `waitUntil` push alive long enough after an append that answered is shown only by C14 in CI.
- Whether Workers RPC refuses a stub call to `webSocketMessage` on the class was not checked; the gateway refuses a
  socket it did not accept either way.
- S3 and I1 meet only by shape: no law runs Identity's `signIn` inside the Ledger's class. An app that wires them is the
  first proof.
- How a large far read behaves when it holds its connection's frame handler was not measured.

## Unresolved questions

None wait on the owner. The four doubts at the top are calls, each with its lean:

- Far wait answered how? Lean: connection is a reader, `Wake` plus recheck (75%).
- Blocked on 3223's push? Lean: yes, tag fallback if slice 2 is cut (75%).
- Span log on the class? Lean: refuse `spans` until 2224/2231 place it (65%).
- Where does the `hands` rule live? Lean: Identity's `signIn` value, class option (70%).
