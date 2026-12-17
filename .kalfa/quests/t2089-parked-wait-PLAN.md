# Plan: a parked wait and the Waker, so the Ledger object can sleep (ticket 2089)

This is the kalfa packages (`kalfa/`), new work, in `kalfa/ledger`: neither `next/` nor today's app. Today's
`Doorbell` and rings table in `next/packages/libfabrika/src/ledger/` are read as source material and not changed. The
ticket is https://github.com/kamp-us/tea-fabrika/issues/2089. Its blocker, 2088, landed in
https://github.com/kamp-us/tea-fabrika/pull/2831: the Ledger object and the stub are in `kalfa/ledger/src/cloudflare/`.

Another lane, https://github.com/kamp-us/tea-fabrika/issues/3221, is moving the same object off Alchemy onto
`cloudflare:workers`, as a class factory. So this plan puts the new logic in new files, keeps the edits to
`LedgerObject.ts`, `Stub.ts`, `wire.ts`, `Object.test.ts` and the fixture Worker small, and talks to the platform through
one function (`background`) that either lane's object can supply.

Words: `kalfa/ledger/GLOSSARY.md` (stream, append, wait, transaction, admission, remote ledger, Ledger object, stub,
failure) and the Shared names, `kalfa/GLOSSARY.md`. New words are under "New names".

```ts
// The whole idea, a sketch. Names read in effect 4.1.3 and @alchemy.run/cloudflare 2.0.0-beta.85; nothing type-checked.

// In the Ledger object: a wait from another object answers at once, Ready or Parked. Parked leaves one row, nothing running.
const answer = yield * parked.wait("program-p1", "program/p1/inbox", Revision.make(4));
//    ^ { _tag: "Ready", revision: 6 }   or   { _tag: "Parked" }

// Later, an append to program/p1/inbox is kept. After it commits, the object takes the row out and hands one wake to
// the app's Waker, in the background: the append answers Placed without waiting on it, and a failed wake is dropped.
Waker.layer((reader, call) => Effect.tryPromise(() => env.PROGRAMS.getByName(reader).woken(call)));

// In the reader's object: its class passes the wake on, and the stub's plain `wait` asks the Ledger again.
woken = (call: unknown) => reader.woken(call); // Reader.layer("program-p1") built once per object
const revision = yield * ledger.wait("program/p1/inbox", Revision.make(4)); // RemoteLedger, through the stub: plain wait
```

## Doubts, at the top

The owner is asleep and said to make the calls. Each call under 80% is here, with its lean.

1. **The sweep runs in its own transaction, just after the append's, not inside it.** 75%. The ticket says the next
   append "takes the parked wait out". Taking it out inside the append's own `transactionSync` is the tighter reading
   (the research says so, `.kalfa/research/ledger-plain-durable-object.md`, section 3). I lean the other way: a sweep that
   fails inside the append would fail the append, and rule 2 of issue 1876 says the wake machinery never fails an
   append. A sweep after commit can only lose a wake, which the reader's recheck already covers. It also needs no
   wrapper around `/sqlite`'s `Database`. Cost: if the object is reset between the commit and the sweep, the parked row
   stays and its reader waits one recheck. A no flips it to a decorator on `Database` (about 40 more lines, same laws).
2. **The stub needs a `Reader`.** 75%. `stub(namespace, name)` becomes `Layer<RemoteLedger | ParkedWaits, never, Reader>`.
   Every object that holds a stub then names itself as a reader, even one that never waits (Program's journal, 2140).
   The other way, a wait with no reader polls every recheck, is a silent 20-second trap. The 2146 runner is woken by the
   Ledger anyway, so it has a `Reader`. 3221 says "`stub` keeps its shape": its arguments do; its requirement grows.
3. **The Waker's timeout is a setting of `Waker.layer`, default 10 seconds.** 70% on the number. A hung reader holds the
   Ledger object awake (not the append) until its wake settles; `waitUntil` allows up to 15 minutes (Cloudflare,
   https://developers.cloudflare.com/durable-objects/api/state/#waituntil). 10 seconds is 1000 times a local object
   call and well under the 70 to 140 seconds an idle object lives. No data of ours sets it.
4. **The wake span's parent is the served call's span, not `ledger.append`.** 75%. The wake runs after the append's span
   ended, from the wrapper around it, so it is the append's sibling in the same trace. A link to the append's span is
   the other choice; Effect 4.1.3 gives spans links, but nothing here reads them yet.

## Searched first

- `rg -il` over `.kalfa/decisions .kalfa/glossary .kalfa/patterns .kalfa/runbooks .kalfa/research` and the glossaries
  for `doorbell`, `waker`, `parked`, `hibernat`, `wake is a hint`, `long poll`. Hits read whole:
  - `.kalfa/patterns/durable-objects-sleep.md`: a Durable Object "works inside a wake, saves state for later, and
    sleeps"; "later work uses saved state, not a waiting fiber"; and the law shape this plan uses: "close the first
    runner's scope and reopen its database and every layer". Remote calls stay outside the SQL transaction.
  - `.kalfa/research/ledger-plain-durable-object.md`, section 3: a parked wait is a SQLite row; the wake goes through
    `ctx.waitUntil`; an alarm for retry. This plan takes the first two and leaves the alarm out (call 6).
  - `.kalfa/patterns/effect-swallowed-failures-leave-a-trace.md` and `effect-services-and-layers.md` (they name
    `Doorbell`): a dropped failure leaves a span; a service is a `Context.Service` with a Layer.
- Decisions read: 0076 (the Ledger in its own class, no program code), 0090 (read, decide, conditional append), 0063
  and 0079 (spans, tracer off makes none), 0048 (each adapter an entry point), 0098 (each package owns its parts).
  Decision 0110 (kalfa reaches Cloudflare through the platform's own types) is on the branch
  `umut/adr-0110-plain-cloudflare` and in https://github.com/kamp-us/tea-fabrika/issues/3187; it is 3221's, and this
  plan stays inside what both shapes allow.
- Issues read: 2089, its parent 1764 and its comments, 1876's resolution (rules 1 and 2, "For the cuts"), 2082 (span
  rules), 2088 and its closing comment, 2090, 2091 (and its 0110 comment), 2140, 2146, 3221, 1920.
- Code read on main: `kalfa/ledger/src/cloudflare/*` (all), `src/SqliteLedger.ts`, `src/internal/provider.ts`
  (`wait`, `Book.grown`), `src/internal/spans.ts`, `src/internal/checks.ts` (`isName`, `badAfter`), `src/laws/waits.ts`
  (W1 to W5), `src/Wait.test-support.ts`, `src/Settings.ts`, the README's "The Ledger on Cloudflare". Today's
  `next/packages/libfabrika/src/ledger/Ledger.ts:37-51` (`Doorbell`), `RefereeSql.ts`,
  `internal/ledgerStore.ts:287-500` (`rings` table, `ring`, `wait`), `cloudflare/runtime.ts:870-901` (the bell).
- Installed versions (`pnpm-workspace.yaml` catalog): `effect` 4.1.3, `@effect/vitest` 4.1.3,
  `@alchemy.run/cloudflare` and `alchemy` 2.0.0-beta.85 (patched), `@cloudflare/workers-types` 5.20261027.1 in this
  package. Read in them: Alchemy's `DurableObjectState.waitUntil(effect)` (`lib/Workers/DurableObjectState.js:25-36`:
  it runs the Effect with `runPromiseWith` and hands the promise to the platform's `waitUntil`, un-awaited), and
  effect's `PubSub.subscribe` (`dist/PubSub.d.ts:1437`, scoped). The builder reads `node_modules/effect/AGENTS.md`
  before writing Effect code, as the design reference says.

## How others do it

Quotes marked "from memory" were not re-read for this plan; the Cloudflare ones were read today through the docs search.

- **Erlang/OTP.** A process that waits for a message can `erlang:hibernate/3`: it drops its stack and holds nothing
  until a message arrives (https://www.erlang.org/doc/apps/erts/erlang.html#hibernate/3, from memory). A send (`!`)
  never blocks the sender and promises no delivery between nodes. Here: the parked row is the registered interest, the
  wake is a send, and the append never waits on it. The reader's own timer is OTP's `receive ... after`.
- **Mesa monitors and condition variables.** A wakeup is a hint, and the woken side checks the condition again before
  it goes on (Lampson and Redell, "Experience with Processes and Monitors in Mesa", 1980; POSIX `pthread_cond_wait`
  allows spurious wakeups; from memory). Here: a woken stub asks the Ledger again and never trusts the wake's revision.
  This is also issue 1876's "a wake is a hint, not a promise".
- **PostgreSQL `LISTEN`/`NOTIFY`.** A `NOTIFY` inside a transaction is delivered only if and when it commits
  (https://www.postgresql.org/docs/current/sql-notify.html, from memory). Here: a wake goes out only after the append or
  transaction committed.
- **Long polling (SQS `WaitTimeSeconds`, at most 20 seconds).** Today's served wait holds the call up to `TURN`, 20
  seconds. Cloudflare's lifecycle page lists "No request/event is still being processed" among the conditions to
  hibernate, so a held call keeps the object awake (read today:
  https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle/). This ticket moves the timer to
  the reader's side and leaves the Ledger object a row.
- **Cloudflare `waitUntil` on a Durable Object.** "A promise passed to `waitUntil` prevents eviction until it settles or
  for up to 15 minutes, whichever comes first ... It does not affect when a request or RPC completes" (read today:
  https://developers.cloudflare.com/durable-objects/api/state/#waituntil). That is the "append does not wait on the
  reader" piece.
- **Our own base: today's `Doorbell`.** `next/` already parks a wait as a row (`rings ("to", stream, after)`, upsert to
  `min(after)`), takes rows out with `DELETE ... RETURNING` in the append's transaction, and rings each `to` in its own
  `ledger.ring` span whose failure is dropped (`next/packages/libfabrika/src/ledger/internal/ledgerStore.ts:287-336`,
  `:405-432`). This plan keeps the row, the upsert to the lower `after`, the drop-on-failure and the one span per wake.
  It changes three things: the wake runs in the background (today's append awaits the rings, see Findings), the
  woken side asks again, and the names follow the glossary (`Waker`, `wake`, `reader`).

## The shape

Every block is a sketch. Names follow the ticket (`Waker`, ready, parked) and the glossary.

### Public, in `@kalfa/ledger/cloudflare` only

```ts
// kalfa/ledger/src/cloudflare/Parked.ts (new)
import { Context, type Effect, Schema } from "effect";

import { Revision } from "../Entry.ts";
import type { Failure } from "../Errors.ts";

/** What a wait in the Ledger object answers at once: the stream is past `after`, or the wait is parked. */
export const Waited = Schema.Union([
  Schema.TaggedStruct("Ready", { revision: Revision }),
  Schema.TaggedStruct("Parked", {}),
]);
export type Waited = typeof Waited.Type;

/** A wait that never holds anything running in the Ledger object. `reader` is who the wake goes to. */
export class ParkedWaits extends Context.Service<
  ParkedWaits,
  {
    readonly wait: (
      reader: string,
      stream: string,
      after: Revision,
    ) => Effect.Effect<Waited, Failure>;
  }
>()("@kalfa/ledger/cloudflare/ParkedWaits") {}
```

```ts
// kalfa/ledger/src/cloudflare/Waker.ts (new)
/** One wake, as the Ledger object hands it out: the reader, and the stream that grew past the reader's parked `after`. */
export const Wake = Schema.Struct({ reader: Schema.NonEmptyString, stream: Schema.NonEmptyString, revision: Revision })

/** What crosses to the reader's object: the stream and the head when the wake was taken. A hint only. */
export const WakeCall = Schema.Struct({ stream: Schema.String, revision: Schema.Int })

/** The app's way to reach a reader's object. Any failure, defect or hang is dropped by the Ledger object. */
export class Waker extends Context.Service<Waker, {
  readonly wake: (wake: Wake) => Effect.Effect<void, unknown>
}>()("@kalfa/ledger/cloudflare/Waker") {}

/** The usual Waker: `send` reaches the reader's object, bounded by `timeout` (a setting, default "10 seconds"). */
export const layer: (
  send: (reader: string, call: typeof WakeCall.Encoded) => Effect.Effect<unknown, unknown>,
  options?: { readonly timeout?: Duration.Input },
) => Layer.Layer<Waker>
```

```ts
// kalfa/ledger/src/cloudflare/Reader.ts (new)
/** This object as a reader of the Ledger: its name, and the wakes its class hands on. Lives in memory, once per object. */
export class Reader extends Context.Service<Reader, {
  readonly name: string
  /** The reader class's `woken` method calls this with what crossed. A call that is no `WakeCall` is dropped. Never fails. */
  readonly woken: (call: unknown) => Effect.Effect<void>
  /** @internal for the stub: subscribe now; the inner Effect ends at the next wake of `stream` after this. */
  readonly next: (stream: string) => Effect.Effect<Effect.Effect<void>, never, Scope.Scope>
}>()("@kalfa/ledger/cloudflare/Reader") {}

/** Dies naming `reader` for a name an append would refuse as a stream name (empty, or a lone surrogate). */
export const layer: (name: string) => Layer.Layer<Reader>
```

```ts
// kalfa/ledger/src/cloudflare/LedgerObject.ts (changed: about 30 lines)
export const layer: <const Admissions extends ReadonlyArray<AnyAdmission> = readonly []>(
  settings?: Settings,
  admissions?: Admissions,
) => Layer.Layer<
  Ledger | RemoteLedger | ParkedWaits,                       // + ParkedWaits
  StorageFailed,
  Cloudflare.DurableObjectState | RuntimeContext | Waker | Admissions[number]["Identifier"]   // + Waker
>
export const serve: Effect.Effect<Calls, never, RemoteLedger | ParkedWaits>   // `wait` answers at once
// TURN and serveTurning are deleted: nothing is held in the object any more.
```

```ts
// kalfa/ledger/src/cloudflare/Stub.ts (changed: about 50 lines)
export const stub: (
  namespace: { readonly getByName: (name: string) => Calls },
  name: string,
  options?: { readonly recheck?: Duration.Input },          // a setting, default "20 seconds" (today's TURN)
) => Layer.Layer<RemoteLedger | ParkedWaits, never, Reader>
```

### The wire (`internal/wire.ts`, changed: about 10 lines)

```ts
export const WaitCall = Schema.Struct({
  stream: Schema.String,
  after: Schema.Int,
  reader: Schema.String,
}); // + reader
export const Waited = Schema.toCodecJson(Schema.Exit(Parked.Waited, Failure, defect)); // was Exit<Option<Revision>>
```

`WakeCall` lives in `Waker.ts`, since it is the app's call to its own reader class, not a Ledger call.

### Inside the Ledger object (`internal/parking.ts`, new)

```ts
// One table beside ledger_entries, made when the layer is built. One row per reader and stream.
const TABLE = `CREATE TABLE IF NOT EXISTS ledger_parked (
  reader TEXT NOT NULL, stream TEXT NOT NULL, after INTEGER NOT NULL,
  PRIMARY KEY (reader, stream)) STRICT`

// park: one transaction. The head of the stream (the same query as SqliteLedger's HEAD); if head > after, Ready(head);
// else upsert the row, keeping the lower after, and answer Parked.
const PARK = `INSERT INTO ledger_parked (reader, stream, after) VALUES (?, ?, ?)
  ON CONFLICT (reader, stream) DO UPDATE SET after = min(after, excluded.after)`

// sweep: one transaction, run after a write committed. Every row whose stream's head is past its after: read with the
// head, deleted, handed out as wakes. Uses ledger_entries' UNIQUE (stream, revision) index; costs O(parked rows).
const DUE = `SELECT p.reader, p.stream, h.revision FROM ledger_parked p
  JOIN (SELECT stream, max(revision) AS revision FROM ledger_entries
        WHERE stream IN (SELECT stream FROM ledger_parked) GROUP BY stream) h
  ON h.stream = p.stream WHERE h.revision > p.after`
// then DELETE FROM ledger_parked WHERE reader = ? AND stream = ? for each due row, in the same transaction.

export interface Parking {
  readonly wait: ParkedWaits["Service"]["wait"]
  /** Wraps the Ledger: after an `append` or `transaction` that succeeded, sweep, then hand each wake to `background`. */
  readonly wrap: (ledger: Ledger["Service"]) => Ledger["Service"]
}

export const make: (
  database: Database,
  waker: Waker["Service"],
  background: (work: Effect.Effect<void>) => Effect.Effect<void>,   // Alchemy: state.waitUntil; 3221: ctx.waitUntil
) => Effect.Effect<Parking, StorageFailed>
```

What `wrap` does after a write that succeeded:

1. Run the sweep in its own transaction. A sweep that fails is dropped: it makes one `ledger.wake` span with
   `error.type` the failure's tag and no reader, and the append still answers as it did.
2. For each wake, `background(Effect.yieldNow.pipe(Effect.andThen(one(wake))))`, where `one` is the wake's own span
   around `Effect.suspend(() => waker.wake(wake))` with every failure and defect caught. The `yieldNow` keeps a waker
   that throws or spins synchronously off the append's own stack.
3. Answer what the append or transaction answered.

A write that failed or kept nothing sweeps too only when it succeeded; a resend that kept nothing finds no due rows,
since a park checked the head when it parked.

Why a wrapper and not `Book.grown`: listening to `grown` needs a fiber that runs forever, which is what this ticket
removes. The wrapper runs inside the call that wrote.

### The served wait (`serve`'s `wait`)

Decode `WaitCall`; a reader that is no name dies naming the call, as today's wire-shape defect does. Then
`parked.wait(reader, stream, after)`, encoded as `Exit<Waited, Failure>`. An `after` that is no revision dies naming
`after` (the core's guard text). A stream no append would take answers `Parked` and keeps no row: it can never grow.
The call returns at once, either way.

### The stub's wait

```ts
// a sketch of the loop, inside the one `ledger.wait` client span
for (;;) {
  const woke =
    yield *
    Effect.scoped(
      Effect.gen(function* () {
        const next = yield* reader.next(stream); // subscribe BEFORE the call, so no wake is lost
        const sent = yield* call.wait({ stream, after, reader: reader.name });
        const answer = yield* yield* decodeWaited(sent);
        if (answer._tag === "Ready") return Option.some(answer.revision);
        yield* Effect.raceFirst(next, Effect.sleep(recheck)); // a wake, or the reader's own timer
        return Option.none();
      }),
    );
  if (Option.isSome(woke)) return woke.value; // a wake is a hint: the loop asks again
}
```

The stub's `ParkedWaits.wait(reader, stream, after)` sends one call and decodes it; it never waits. That is what 2146's
runner uses: it parks, sleeps, and is woken by the Ledger calling its class.

### Who wakes whom (the app's wiring)

The app's Ledger class provides a `Waker` whose `send` reaches the reader's object by name, like
`Waker.layer((reader, call) => Effect.tryPromise(() => env.PROGRAMS.getByName(reader).woken(call)))`. Each reader class
builds `Reader.layer(ctx.id.name)` once and has a `woken(call)` method that calls `reader.woken(call)`. An app with
several reader classes routes by the reader's name in its `send`; that routing is the app's.

### What 2091 and 2140 need from this

- 2091 serves far waits from inside the Ledger object: it calls `ParkedWaits.wait(connectionName, stream, after)` and
  its `Waker` reaches the connection. Nothing in this shape is tied to an object call.
- 2140's journal asks only for `RemoteLedger`; the app's program object provides `Reader` when it builds the stub
  (doubt 2). 2146's runner uses the stub's `ParkedWaits` and a `woken` method; it holds no fiber.

## One value traced: a parked wait woken by an append

Reader object `program-p1` and writer object `ci-1` each hold a stub of the Ledger object `app`. Stream `program/p1/inbox`
holds 4 entries.

1. `program-p1` calls `ledger.wait("program/p1/inbox", 4)` through its stub. The stub opens span `ledger.wait`
   (client), subscribes `reader.next("program/p1/inbox")`, and sends `{ stream: "program/p1/inbox", after: 4, reader: "program-p1" }`.
2. In `app`, `serve`'s `wait` decodes the call and runs `ParkedWaits.wait`: span `ledger.wait` (server side, child of
   the stub's), one `transactionSync`: head is 4, not past 4, so the row `("program-p1", "program/p1/inbox", 4)` is
   upserted. The span gets `kalfa.ledger.answer = "parked"`. The call answers `{ _tag: "Success", value: { _tag: "Parked" } }`.
   Nothing is left running in `app`.
3. The stub decodes `Parked` and races the subscription with `Effect.sleep("20 seconds")` in `program-p1`.
4. `ci-1` appends entry 5 to `program/p1/inbox`. In `app`, `ledger.append` keeps it and answers `Placed { revision: 5 }`.
   The wrapper then sweeps: one `transactionSync` finds `("program-p1", "program/p1/inbox", 5)`, deletes the row.
   It hands one Effect to `state.waitUntil` and the call answers `Placed` to `ci-1`.
5. On the next turn, the wake runs in span `ledger.wake` (`kalfa.ledger.reader = "program-p1"`,
   `messaging.destination.name = "program/p1/inbox"`, `kalfa.ledger.revision = 5`): the app's `Waker` calls
   `PROGRAMS.getByName("program-p1").woken({ stream: "program/p1/inbox", revision: 5 })`.
6. `program-p1`'s class calls `reader.woken(call)`; it decodes and publishes `"program/p1/inbox"`. The stub's race ends.
7. The stub asks again: `app` answers `Ready { revision: 5 }` from the head, keeping no row. The stub's wait answers 5.
   Its client span covers both calls.

If step 5 failed (the reader threw in its constructor), the wake span gets `error.type` and nothing else happens. The
row is gone. `program-p1`'s wait answers after its 20-second recheck, when it asks again and gets `Ready`.

## Generators

Each id is named in some law's plant.

- **(a) parks.** 1 to 6 parks, each a reader from a pool of 3 names and a stream from a pool of 3 names, over a history
  of 0 to 4 entries per stream; `after` drawn from: below the head, at the head, one past it, two past it. The stream
  pool holds a name and a prefix of it (`a/b` and `a/bc`) so a stream compare reaches the `stream =` check.
- **(b) writes after the parks.** 1 to 6 writes, each one of: a plain append to a pool stream; one to a stream outside
  the pool; a resend (same id and body, keeps nothing); an `IdReused`; a `RevisionConflict`; an append an admission
  refuses; an append whose admission charges into `quota/<stream>` (a parked stream); a transaction that appends 1 to 3
  entries and returns; one that appends and throws. Every class here passes the checks before it and reaches the
  "did it keep an entry past `after`" check.
- **(c) Waker textures.** The `send` answers at once; fails; dies; throws before it gives an Effect; never answers;
  answers after a delay longer than the timeout; and, on workerd only, a reader class that threw in its constructor, one
  whose `woken` hangs, one whose `woken` spins.
- **(d) a storage that throws.** The stand-in's break switch, armed on the `n`-th `exec`, at `begin` or at `commit`,
  over every statement of a plain append, a charged append, a transaction, a park and a sweep (2088's class (f), with
  the park and sweep added).
- **(e) wake calls a reader gets.** A good `WakeCall` for the stream it waits on; one for another stream; one for a
  stream it waits on with a revision at or under its `after`, or far past the head (a forged revision); junk: not an
  object, no `stream`, a `stream` that is a number, `null`.
- **(f) names past the types.** A reader of `""`, a lone surrogate, a number, missing; an `after` of each bad kind the
  core's guards draw (`BAD_AFTERS`); a stream no append would take.
- **(g) rebuild points.** Between a park and the write that wakes it: none; the object's layer closed and built again on
  the same stand-in storage (memory dropped, rows kept); twice.
- **(h) timing of a wake against the park's answer.** The channel holds the `Parked` answer back until the wake has been
  handed to the reader; or lets it through first.

## Laws

Stand-in laws run in Node on every pull request, on 2088's `Storage.test-support.ts` (a platform storage over
`node:sqlite`, through Alchemy's own `fromDurableObjectState`) and `Channel.test-support.ts` (an object call). The
workerd laws are in `Laws.integration.test.ts`: they start workerd and bind a port, so they run in the lead's proof run,
on main's full run and in the scheduled run, never on the laptop. None sends a signal, calls `launchctl` or starts
Electron.

### The Ledger object (`src/cloudflare/Parked.test.ts`, new)

| Id     | Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Kind | Inputs                  | Plant                                                                                                                                                                                                                                 |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1     | A wait answers `Ready` with the head exactly when the head is past `after`, and `Parked` otherwise; a `Parked` answer leaves exactly one row for its reader and stream, a `Ready` one leaves none. Two parks of one reader on one stream keep the lower `after`.                                                                                                                                                                                                                                                                                                                                                                                                         | test | (a), 100 runs           | Compare with `>=` (a wait at the head answers `Ready`); keep `excluded.after` in the upsert (the later `after` wins, P4's lower wait is never woken).                                                                                 |
| P2     | The served `wait` call returns at once: with the stand-in's clock stopped (`TestClock`, never moved), every served wait ends, and the channel's `running()` is 0 after each.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | test | (a), 100 runs           | Today's served wait: `ledger.wait(...)` with `Effect.timeoutOption(turn)` (the call does not end while the clock stands; `running()` is 1).                                                                                           |
| P3     | A parked wait outlives the object's memory: park, close the layer's scope, build the layer again on the same stand-in storage (with a new Waker), then append past it: the new Waker gets exactly that wake.                                                                                                                                                                                                                                                                                                                                                                                                                                                             | test | (a), (g), 100 runs      | Keep parks in a `Map` in the layer, not in a table (no wake after a rebuild).                                                                                                                                                         |
| P4     | Each parked reader and stream gets exactly one wake, at the first write that kept an entry on that stream past its `after`, with the head after that write; a write that kept nothing, or kept entries only on other streams, wakes nobody; a second write wakes nobody until the reader parks again. An admission's own append to a parked stream wakes it, and the step's appends wake only when the transaction kept them.                                                                                                                                                                                                                                            | test | (a), (b), 100 runs      | Delete rows with `stream LIKE ? \|\| '%'` (a write to `a/bc` wakes `a/b`); compare `h.revision >= p.after`; leave the row in place after a wake (two wakes); sweep before the write (an admission's charge never wakes).              |
| P5     | A wake runs only after its entry is kept: each wake's Waker reads the stand-in's rows and finds the entry it was woken for. With a storage break armed in the write, no wake goes out and the parked row is kept; with a break armed in the sweep, the write answers as it would without one, and one `ledger.wake` span says the sweep's failure.                                                                                                                                                                                                                                                                                                                       | test | (a), (b), (d), 100 runs | Sweep inside the write's own `transactionSync` and hand the wakes out from inside it (a break at `commit` sends a wake for an entry not kept); let the sweep's failure reach the append (`StorageFailed` from a write that was kept). |
| P6     | A failed wake is dropped: for every Waker texture of (c) that a stand-in can make, the write's `Exit` equals the same write's `Exit` on a Ledger object with no parked wait, it ends within 1 second of live time, later reads and waits answer the same, and the failure shows only in its `ledger.wake` span (`error.type` the error's tag, `_OTHER` for a defect or a throw, `TimeoutError` for a timeout).                                                                                                                                                                                                                                                           | test | (a), (b), (c), 50 runs  | `yield*` each wake inside the wrapper, before the answer (the hang texture holds the append; the failing ones fail it). Drop the `yieldNow` (the synchronous throw texture reaches the append's stack).                               |
| P7     | The Waker's timeout is read: with a drawn timeout of 1 to 60 seconds and a `send` that never answers, the wake's span ends with `error.type` of the timeout at exactly that time on the `TestClock`, and not before.                                                                                                                                                                                                                                                                                                                                                                                                                                                     | test | drawn timeout, 30 runs  | Ignore `options.timeout` and use the default.                                                                                                                                                                                         |
| P8     | Spans. A served wait makes one `ledger.wait` span with `messaging.system.name`, `messaging.operation.name` `wait`, `kalfa.ledger.after`, `messaging.destination.name` (a name only), `kalfa.ledger.reader`, `kalfa.ledger.answer` (`ready` or `parked`) and `kalfa.ledger.revision` when ready. Each wake makes one `ledger.wake` span with `messaging.system.name`, `messaging.operation.name` `wake`, `kalfa.ledger.reader`, `messaging.destination.name` and `kalfa.ledger.revision`, in the trace of the call that wrote. No span holds a body, metadata, an entry type or a slot (2082's needles). With the tracer off, a park, a write and its wakes make no span. | test | (a), (b), (c), 50 runs  | One span for all of a write's wakes; put the entry's type on the wake span; start the wake with `Effect.withSpan` under a new root (a trace of its own).                                                                              |
| P9     | Guards. A served wait whose reader is no name, or whose call is not the wire's shape, dies naming the call; an `after` that is no revision dies naming `after`; a stream no append would take answers `Parked` and leaves no row; none of them changes what a later read or wait answers.                                                                                                                                                                                                                                                                                                                                                                                | test | (f)                     | Take `Schema.String` for the reader with no name check (a row with reader `""` is kept).                                                                                                                                              |
| O1, O5 | 2088's laws, kept: `onStandIn` provides a Waker that records wakes; O5's served wait answers are `Exit<Waited>`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | test | as 2088's               | as 2088's.                                                                                                                                                                                                                            |

### The stub and the reader (`src/cloudflare/StubWait.test.ts`, new; `Stub.test.ts` amended)

| Id         | Law                                                                                                                                                                                                                                                                                               | Kind | Inputs                               | Plant                                                                                   |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ------------------------------------ | --------------------------------------------------------------------------------------- |
| K1         | The wait laws W1 to W5 (`LedgerTest.waits`) pass through the stub over the channel, with the stand-in's Waker reaching each stub's `Reader` through `structuredClone`, and a recheck of 1 hour, so only a wake can end a wait. (S1 amended.)                                                      | test | the suite's own, 100 runs            | The stub ignores `reader.next` and waits only for its recheck (W2 runs past its time).  |
| K2         | No wake is lost between the park and its answer: with the `Parked` answer held back until the wake was handed to the reader, the wait still answers with the 1-hour recheck.                                                                                                                      | test | (h), 50 runs                         | Subscribe after the call answered (the held-back case waits an hour).                   |
| K3         | A missed wake is caught by the recheck: with a Waker that drops every wake, a wait answers once the `TestClock` passes a drawn recheck of 1 to 120 seconds after the write, not before, with one more `wait` call than parks.                                                                     | test | drawn recheck, (c) dropping, 30 runs | Ignore `options.recheck` and use the default.                                           |
| K4         | A wake is a hint: for every (e) call a `Reader` gets, `woken` never fails or dies; a wait woken by a call for its stream asks the Ledger again and answers only a revision past its `after` and at most the head; a forged revision is never answered; junk and other streams' wakes end no wait. | test | (e), 100 runs                        | Answer the wake's own revision when it is past `after` (a forged revision is answered). |
| K5         | The stub's `ParkedWaits.wait` answers what the object's answers, for each (a) case, and as every stub call does: an answer that does not decode fails `BadRow`, a call that never reached the object `Unreachable`. It sends exactly one call and never waits.                                    | test | (a), 2088's (b), (c), 100 runs       | Decode `Parked` as `Ready` with revision 0.                                             |
| K6         | `Reader.layer` with a name of (f) dies naming `reader`; with a good name it builds.                                                                                                                                                                                                               | test | (f)                                  | Accept `""`.                                                                            |
| S2, S3, S7 | 2088's laws, amended: S2's wait carries `Parked` answers before its `Ready`; S7's one client span covers every call of a wait, parked ones included.                                                                                                                                              | test | as 2088's                            | as 2088's.                                                                              |

### Types (`src/cloudflare/Cloudflare.types.test.ts`, C1 amended)

| Id  | Law                                                                                                                                                                                                 | Kind | Plant                                                                                 |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ------------------------------------------------------------------------------------- |
| C1  | `stub` returns `Layer<RemoteLedger \| ParkedWaits, never, Reader>`; `layer`'s requirements include `Waker`; `Calls["wait"]`'s call has `reader`; `Waited`'s tags are exactly `"Ready" \| "Parked"`. | type | Make `stub`'s requirement `never` with an optional reader; add a third `Waited` case. |
| C9  | The core (`src/index.ts`) exports none of `Waited`, `ParkedWaits`, `Waker`, `Reader`: ready and parked are `/cloudflare`'s words only.                                                              | type | Re-export `Waited` from `src/index.ts`.                                               |

### On workerd (`Laws.integration.test.ts`, amended)

The fixture Worker (`ledger-worker.test-support.ts`) gains: a `Waker.layer` in `Ledgers` that reaches `Callers`,
`Thrower`, `Hanger` or `Spinner` by the reader name's prefix; a `Reader` built once in each `Callers` object and a
`woken` method; `woken` on `Hanger` (never answers) and `Spinner` (spins its rounds); every stub in `Callers` with a
recheck of 1 hour.

| Id  | Law                                                                                                                                                                                                                                                                                                        | Kind                                 | Plant                                                                                                         |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| C2  | The suites through the stub inside workerd, `waits` included, now with parked waits and a 1-hour recheck: every wait ends by a wake that crossed two real object calls.                                                                                                                                    | test (existing, through new fixture) | The fixture's Waker sends to a namespace no reader is in (W2 runs past its time).                             |
| C7  | 2088's failing-class test, run again with a wait parked on the stream by a reader of each failing class (a Thrower, a Hanger and a Spinner) and by one `Callers` reader: an append past them answers `Placed` in under 2 seconds (logged as an `R FACT` line), and the `Callers` reader's wait still ends. | test (existing, extended)            | `yield*` the wakes inside the append in the wrapper (the Hanger's wake holds the append).                     |
| C8  | A parked wait leaves the call: through a `Callers` stub, `ParkedWaits.wait` on an empty stream answers `Parked` in under 1 second, and a later append from another `Callers` object wakes a stub `wait` parked from the first within 5 seconds. Both times are logged as `R FACT` lines.                   | test (new)                           | Today's served wait (the call holds, so `Parked` never answers; the wait answers only at its 20-second turn). |

No law shows the object really hibernating: the local runtime does not let a test see that. P2 and P3 show the
object holds nothing and loses nothing when its memory goes, which is what hibernation needs.

The spin case on workerd: a stand-in in Node runs the Waker on the same thread, so a spin there would stop the test
itself, not model another object's spin. The Node laws model the spinning reader as a call that answers late (c); only
C7 runs a real spin, in another object.

## Lint

Nothing new. The rules that already run cover the new files: `fabrika/no-type-assertions` (the wire's edge casts carry
the same comments as today's), `fabrika/no-effect-run-outside-edge` (the only run is Alchemy's own, inside
`state.waitUntil`).

## Is this a setting?

- **Recheck, 20 seconds:** yes, `stub`'s option `recheck`, default today's `TURN` value.
- **Wake timeout, 10 seconds:** yes, `Waker.layer`'s option `timeout`.
- **Rows per reader and stream, one:** not a limit, the table's key: two waits of one reader on one stream are one row.
- **How many rows a Ledger object may hold:** no limit is set, so none to make a setting. A reader is cleared at the
  next append to its stream. Findings, item 2.

## What fact is lost if it is not recorded now

- Who was woken, when, for which stream and revision, and whether the wake failed: the `ledger.wake` span holds each.
  A wake leaves no entry in the log, by design: it is a hint, and entries are facts.
- A parked row is state, not a fact: it is deleted once used. Nothing reads it later, so nothing is lost.

## Files

| File                                                                    | Change                                                                                                                                                                       | Product lines expected     |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| `kalfa/ledger/src/cloudflare/Parked.ts`                                 | new: `Waited`, `ParkedWaits`                                                                                                                                                 | 40                         |
| `kalfa/ledger/src/cloudflare/Waker.ts`                                  | new: `Wake`, `WakeCall`, `Waker`, `layer` with its timeout                                                                                                                   | 60                         |
| `kalfa/ledger/src/cloudflare/Reader.ts`                                 | new: `Reader`, `layer` (a `PubSub` of stream names), `woken`, `next`                                                                                                         | 60                         |
| `kalfa/ledger/src/cloudflare/internal/parking.ts`                       | new: the table, `wait` (park), the sweep, `wrap`, the wake span                                                                                                              | 160                        |
| `kalfa/ledger/src/cloudflare/LedgerObject.ts`                           | `layer` builds parking over the database, wraps the Ledger, gives `ParkedWaits`, needs `Waker`; `serve`'s `wait` parks; `TURN` and `serveTurning` deleted                    | +30, -20                   |
| `kalfa/ledger/src/cloudflare/Stub.ts`                                   | `wait`'s loop with `Reader` and `recheck`; `ParkedWaits` over the call; the layer needs `Reader`                                                                             | +55, -10                   |
| `kalfa/ledger/src/cloudflare/internal/wire.ts`                          | `WaitCall.reader`; `Waited` is `Exit<Waited>`                                                                                                                                | +5, -3                     |
| `kalfa/ledger/src/cloudflare/index.ts`                                  | exports the new names; the doc names parked waits and the Waker                                                                                                              | +8                         |
| `kalfa/ledger/src/internal/spans.ts`                                    | `reader` attribute, `wakeStart`                                                                                                                                              | +10                        |
| `kalfa/ledger/src/cloudflare/Parked.test.ts`                            | new: P1 to P9                                                                                                                                                                | tests only                 |
| `kalfa/ledger/src/cloudflare/StubWait.test.ts`                          | new: K2 to K6                                                                                                                                                                | tests only                 |
| `kalfa/ledger/src/cloudflare/Stub.test.ts`                              | S1 (K1), S2, S3, S7 amended; `Reader` provided                                                                                                                               | tests only                 |
| `kalfa/ledger/src/cloudflare/Object.test.ts`                            | `onStandIn` provides a recording Waker; O5's wait answers                                                                                                                    | tests only, about 15 lines |
| `kalfa/ledger/src/cloudflare/{Storage,Channel,Answers}.test-support.ts` | the stand-in records `waitUntil` promises and reads `ledger_parked`; the channel routes wakes to readers and can hold an answer back (h); `waitTurns` becomes parked answers | tests only                 |
| `kalfa/ledger/src/cloudflare/Cloudflare.types.test.ts`                  | C1 amended, C9                                                                                                                                                               | tests only                 |
| `kalfa/ledger/src/cloudflare/ledger-worker.test-support.ts`             | the Waker, `Reader` and `woken` methods, recheck 1 hour                                                                                                                      | tests only, about 40 lines |
| `kalfa/ledger/src/cloudflare/Laws.integration.test.ts`                  | C7 extended, C8                                                                                                                                                              | tests only                 |
| `kalfa/ledger/README.md`                                                | "The Ledger on Cloudflare": the class provides a Waker, a reader class has `woken`, the stub needs a `Reader`; the "Waits and lists" bullet on turns                         | prose                      |
| `kalfa/ledger/GLOSSARY.md`                                              | the new names below                                                                                                                                                          | prose                      |

About 400 product lines added, 35 removed. No new dependency: `PubSub`, `Effect.raceFirst`, `Effect.timeout` are
effect 4.1.3's. `package.json` does not change.

## Size

1. **The Ledger object parks and wakes.** `Parked.ts`, `Waker.ts`, `internal/parking.ts`, the `spans.ts` names,
   `LedgerObject.ts`, `wire.ts`, and in the same slice `Stub.ts`'s wait with `Reader.ts`, since the wire changes for
   both. P1 to P9, K1 to K6, C1, C9, the amended 2088 laws. About 5 agent hours.
2. **On workerd.** The fixture's Waker, readers and `woken` methods; C7 extended, C8. About 3 agent hours, most of it
   the CI proof run.
3. **Words.** README and glossary. About 1 agent hour.

Each slice lands whole and leaves `pnpm check` green. If 3221 lands first, slice 1 rebases onto its class factory:
the factory takes the Waker's Layer as the admissions are taken, and `background` becomes `ctx.waitUntil` around
`Effect.runPromise`; the laws do not change. If this lands first, 3221 carries `Waker` and `background` across, about 10
lines.

## New names

For `kalfa/ledger/GLOSSARY.md`, under "New names":

- **Parked wait**: a wait the Ledger object keeps as one row, with nothing running, until its stream grows past
  `after`. The other form is **ready**: the stream is already past, and the wait answers at once. Both are Cloudflare's
  words; a caller of `wait` sees neither.
  _Avoid_: Ring (today's name), subscription, waiter, long poll, pending wait
- **Reader**: the object a parked wait's wake goes to, named by its object name.
  _Avoid_: To (today's column), subscriber, listener, waiter, client
- **Wake**: the hint the Ledger object sends a reader once, after an entry past its parked wait is kept. It promises
  nothing: the reader asks again, and a lost wake is caught by its recheck.
  _Avoid_: Ring, notification, signal, event, message (Program's)
- **Waker**: what the app gives the Ledger object to send a wake to a reader's object.
  _Avoid_: Doorbell (today's name), notifier, bell, dispatcher
- **Recheck**: how long a reader's wait goes with no wake before it asks the Ledger again.
  _Avoid_: Turn (avoided for transactions), poll interval, heartbeat, timeout (the caller's own)

## Calls taken

- Doubts 1 to 4 above (70% to 75%).
- 5. **The woken stub asks the Ledger again and never answers the wake's revision.** 85%. Mesa's hint rule and issue
  6. Cost: one more object call per woken wait.
- 6. **No alarm, no retry of a failed wake, no expiry of parked rows.** 85%. Rule 2 of 1876: a wake is a hint, and the
     reader's recheck is its catch-up. An alarm would be a timer in the Ledger object, which this ticket removes. A dead
     reader's row is cleared by the next append to its stream, at the cost of one dropped wake.
- 7. **The stub gives `ParkedWaits` too.** 80%. 2146's runner must park without holding a fiber, which plain `wait`
     cannot. It is one call and one decode beside the existing four.
- 8. **New laws in new files** (`Parked.test.ts`, `StubWait.test.ts`), so 3221's edits to `Object.test.ts` and
     `Stub.test.ts` meet only a few changed lines. 90%.
- 9. **A reader name is any name a stream may have** (`Checks.isName`), with no length cap. 80%. The Ledger only stores
     and hands it back; the app's Waker gives it meaning.
- 10. **`serveTurning` and `TURN` go.** 90%. Nothing holds a wait in the object any more; the recheck is the stub's.
- 11. **`Waker.layer` hands the reader's class a `WakeCall` it encodes, and `Reader.woken` decodes it.** 85%. The same
      split as `stub` and `serve`: the app's class only passes data through.

## Validation

`pnpm format`, `pnpm lint`, the narrow runs while working (`nice -n 15 pnpm exec vitest run
kalfa/ledger/src/cloudflare/Parked.test.ts ...`), then `nice -n 15 pnpm exec turbo run test typecheck --affected` and
`pnpm check`. The workerd laws run in the lead's proof run in CI (`pnpm --filter @kalfa/ledger test:integration`), not
on the laptop.

## What this cannot tell us

- Whether the Ledger object really hibernates with a parked wait on real Cloudflare: neither the local runtime nor a
  law shows eviction. P2 and P3 show the two things hibernation needs (no held call, nothing lost with memory).
- How long a real cross-object wake takes in production; C8 logs the local time only.
- Whether 10 seconds is the right wake timeout or 20 seconds the right recheck: no data of ours. Both are settings.
- Whether the sweep's cost matters with many parked rows; it is O(parked rows) per write, and no app has many yet.
- The Mesa, Erlang and PostgreSQL quotes were not re-read today.

## Open questions

None for the owner. Every question above was a choice of how to build what 1764, 1876 and the ticket already say, and
is taken as a call with its confidence. Unresolved, short:

- Sweep after commit, not inside? (lean yes, 75%)
- Stub needs `Reader` always? (lean yes, 75%)
- Wake timeout 10 s? (lean yes, 70%)

## Findings

1. **`next/`'s append waits on its rings, against issue 1876's rule 2.** `next/packages/libfabrika/src/ledger/internal/ledgerStore.ts`,
   the `placed` branch of `append` (about line 368), runs `Effect.forEach(rings, ring ...)` before it answers, and
   `next/packages/libfabrika/src/cloudflare/runtime.ts:890-901` makes a ring outside a `write` a `yield* send`: an RPC
   to the gateway connection, awaited. So a hung connection holds a `next/` append. A failed ring is dropped there,
   so rule 2's "never fails" holds; "never waits" does not. Not fixed here: `next/` moves onto this package in its own
   cut (issue 1866).
2. **No bound on parked rows.** Any object holding a stub can park under as many reader names and streams as it likes;
   each is one small row, cleared at the next append to its stream. Nothing in the app is an attacker today (one trust
   zone), so it is noted, not built. A cap would be a setting with a refusal, in its own ticket if wanted.
