# Plan: a page follows a stream, and the Ledger's object pushes each new entry (ticket 3224)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/3224, cut on the map
https://github.com/kamp-us/tea-fabrika/issues/3179 from
[3188's answer](https://github.com/kamp-us/tea-fabrika/issues/3188#issuecomment-7403805267) and
[3190's answer](https://github.com/kamp-us/tea-fabrika/issues/3190#issuecomment-7404670032). Today's kalfa: `kalfa/ledger`
only (its root, `/transport` and `/cloudflare` entry points), plus one-line edits to test fakes in `kalfa/ci` and
`kalfa/secrets`. Not `next/`, nothing in `fabrikalfa/`. Checked against `origin/main` at `bb542cccb` (2091 merged in
https://github.com/kamp-us/tea-fabrika/pull/3303). Installed: `effect` 4.2.0, `@cloudflare/workers-types` 5.20261027.1.

All three blockers are merged: 3223's push (https://github.com/kamp-us/tea-fabrika/pull/3263), 2089's parked wait and
Waker (https://github.com/kamp-us/tea-fabrika/pull/3255), 2091's class serving the remote ledger
(https://github.com/kamp-us/tea-fabrika/pull/3303).

## Doubts first

The owner is away. Each call under 80% is here, with its lean; the lead answers them.

1. **"Start from the newest entry" is the view's own read, not an option of a follow (75%).** A follow takes one start:
   a revision. A page opening a pane does two things: it reads the newest `shown` entry, then follows from that entry's
   revision. A page that reconnects follows from the last revision it saw, as 3225's plan already asks
   (`.kalfa/quests/view-protocol-PLAN.md`, finding 3). Why not NATS's "deliver last" as a follow option: the view needs
   the newest entry _of one type_ (`shown`), since a `refused` entry can be newer, so the option would drag a types
   filter and a start policy into the push path's saved state. Two plain calls compose with no gap, since the follow
   starts from a revision. The cheap "newest entry of these types" read has a second user already: 3334's third bullet
   (https://github.com/kamp-us/tea-fabrika/issues/3334) wants the newest `started` without reading the whole stream.
   So it is one general Ledger read, filed as its own ticket, and **not built here (70%)**. Until it lands, a page
   reads `read(outputs, 0, { types: ["shown"] })` and keeps the last, which costs the whole stream.
2. **Spans: one `ledger.push` span per delivery, in the writer's trace; the command's `ledger.follow` span covers only
   sending the call (65%).** A follow can stay open for hours. A span that long is exported only when it ends, and a
   closed browser tab never ends it. OpenTelemetry's messaging conventions give each delivery its own span. The work
   that matters (the object reading and pushing) then sits in the trace of the append that caused it, and the pushed
   frame carries its `transport.push` trace (3223's call), so a page's render can link to the write.
3. **No cap on follows per connection in v1 (70%).** Every connection is a signed-in member, a project is one trust zone
   (decision 1878), parked waits have no cap either, and a connection's rows go when it closes. A cap is a setting the
   day a real page needs one.
4. **No `types` filter and no "caught up" marker on a follow in v1 (70%).** The view follows a whole output stream
   (`shown` and `refused`), and the layout stream whole. KurrentDB tells a catch-up subscriber when it has caught up;
   nothing here asks for it yet, and adding a frame later loses no data.
5. **`followByWaiting` is exported from `@kalfa/ledger` (70%).** Every in-process provider gives `follow` by reading,
   then waiting, then reading again. Test fakes in other packages that build a `RemoteLedger` from scratch need the same
   thing, and kalfa is a library (owner's direction on
   [3334](https://github.com/kamp-us/tea-fabrika/issues/3334)): a person writing their own provider should not
   rewrite it.

## The answer in five lines

- `RemoteLedger` gains `follow(stream, after): Stream<Entry, Failure>`: every entry past `after`, oldest first, then each
  new one as it is kept, until the caller stops. Every provider gives it.
- In-process providers (memory, SQLite, the object's own Ledger, the stub) follow by reading, waiting, and reading again.
- Over a connection, the wire gains `Follow { ref, stream, after }`, answered by `Line { ref, entry }`s that never end.
  On Node, `serve` runs it like any call.
- In the Ledger's object, a follow is one saved row, `(reader, ref, stream, after)`, with nothing running. After each
  write, the object reads the new entries for each row that is behind and pushes them as `Line`s to that connection by
  its id. The row lives through a sleep; the page sends nothing while idle, so the object can sleep.
- The command's half keeps the order: it drops a line it already gave, and on a gap it asks again from the last
  revision it gave, under the same `ref`. A page that reconnects follows from the last revision it saw.

## Look first: what was read

- `kalfa/ledger/src/Ledger.ts`: `RemoteLedger` has `append`, `read`, `wait`, `streams`; no follow.
- `kalfa/ledger/src/transport/internal/wire.ts`, `step.ts`, `answer.ts`, `Remote.ts`, `Serve.ts`: the wire and both
  halves. Today a far wait parks, a `Wake { stream, revision }` is pushed, and the command's half asks again at each
  wake and at each 20 second recheck (`internal/remote.ts`'s `RECHECK`).
- `kalfa/ledger/src/cloudflare/LedgerObject.ts`, `internal/connections.ts`, `internal/ledger.ts`, `internal/parking.ts`,
  `internal/readers.ts`, `Waker.ts`, `Parked.ts`: the class, the connection's gateway, `Pushes` (one wake to one
  connection), the `ledger_parked` table and its sweep after every write.
- `kalfa/transport/src/cloudflare/Gateway.ts`: `push(Target, schema, value)`; by connection id or by tag; at most 9 app
  tags; a push skips a closing socket and drops a send that throws; one socket's frames go out in send order; the
  object auto-answers pings, so a ping never wakes it.
- `kalfa/ledger/src/internal/pages.ts`: a read's page is 2 entries at the default 2 MB limit (`PAGE_BYTES` 4 MB,
  `PAGE_MOST` 256), so a short history already spans pages.
- `kalfa/program/src/ViewPage.ts` and 3225's plan: the page folds `heard(entry)`; hearing one entry twice gives what
  hearing it once gave. Finding 3 there asks the push to resume from the last revision heard.
- `next/packages/libfabrika/src/cloudflare/connection.ts`: `next/` pushes view data itself (`view.whole`,
  `view.patch`) through `ctx.getWebSockets`, not a hint.
- Settled check: `rg -il` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` and the
  context glossaries for "follow", "subscri", "tail", "newest", "latest". Hits: Ledger's glossary (`Wait` avoids
  "subscription"), Program's (`Monitor` avoids "subscription"), the glossary map (head vs HEAD). No decision covers a
  follow. Decisions 1878 (far reads are a remote ledger), 0090 (the Ledger's object runs no program code) and 3196 (the
  platform's own module) stand and are kept.
- Follow-ups read and stayed inside: 3323 (the class's ping is a fixed 30 seconds; untouched), 3282 (a push to a
  closing connection; a follow's push there is skipped, and the connection's rows go when it closes), 3281 (workerd
  property laws lose their error when shrinking; the workerd laws here are scenarios, and the properties run on the
  stand-in).

## How others do it

- **KurrentDB (EventStoreDB) catch-up subscriptions.** `subscribeToStream(name, { fromRevision })` reads history from a
  revision, then the server pushes each new event; the client keeps its last revision as a checkpoint and resumes from
  it after a drop. `fromRevision` takes `START`, `END` or a number. This is the shape here: start from a revision,
  server push, resume from the client's last revision.
  (https://docs.kurrent.io/clients/node/latest/subscriptions.html)
- **NATS JetStream push consumers.** The server pushes messages with a stream sequence number; `DeliverPolicy` picks the
  start (`all`, `last`, `new`, `by_start_sequence`, `last_per_subject`). Delivery is at least once and a consumer
  drops what it has seen by sequence. Here: at least once on the wire, exactly once at the command's half by revision.
  (https://docs.nats.io/nats-concepts/jetstream/consumers)
- **Kafka** `auto.offset.reset=latest` is the same start choice, for a pull consumer.
- **Effect.** `SubscriptionRef.changes` "emits the current value and all subsequent changes" (effect 4.2.0,
  `dist/SubscriptionRef.d.ts`): a follow is a `Stream` that does not end, stopped by interrupting it.
- **Erlang/OTP.** A process that wants a log's updates registers with the owner and gets messages; the owner holds no
  call open per subscriber. Our owner, the Ledger's object, keeps one saved row per follower instead of a process, since
  it sleeps.
- **Elm.** `Sub msg` is a standing request the runtime keeps and feeds; the program never polls. The page's view fold
  (`heard`) is the update side of that.
- **`next/` in this repo** pushes view data over `getWebSockets`, not a hint to come and read.

## The shape

### `RemoteLedger` gains `follow` (`kalfa/ledger/src/Ledger.ts`)

```ts
// sketch
readonly follow: (stream: string, after: Revision) => Stream.Stream<Entry, Failure>;
```

Doc: every entry of the stream past `after`, oldest first, each once: those kept before it started, then each new one
once it is kept. It never ends by itself; its caller stops it by interrupting. A stream name no append would take gives
nothing and never ends. An `after` past the types dies with the Ledger's own text, as `read` does. A caller that lost
its follow follows again from the revision of the last entry it got, and misses nothing.

### Follow by waiting (`kalfa/ledger/src/internal/follow.ts`, new; exported from the root as `followByWaiting`)

```ts
// sketch
export const followByWaiting =
  (ledger: Pick<RemoteLedger["Service"], "read" | "wait">) =>
  (stream: string, after: Revision): Stream.Stream<Entry, Failure> => {
    const from = (last: Revision): Stream.Stream<Entry, Failure> =>
      Stream.suspend(() => {
        let seen = last;
        return ledger.read(stream, last).pipe(
          Stream.catchTag("EmptyTypes", (e) => Stream.die(e)), // no types are sent
          Stream.tap((entry) =>
            Effect.sync(() => {
              seen = entry.revision;
            }),
          ),
          // suspended, so `seen` is read once the read has ended, not when the stream is built
          Stream.concat(
            Stream.suspend(() =>
              Stream.unwrap(Effect.map(ledger.wait(stream, seen), () => from(seen))),
            ),
          ),
        );
      });
    return from(after);
  };
```

`provider.ts`'s `make` gives `follow: followByWaiting({ read, wait })`, so memory, both SQLite drivers and the object's
own Ledger have it. `cloudflare/Stub.ts` gives it over its own `read` and `wait` (a stub's wait parks as its object's
reader and is woken by the Waker). `LedgerMiddleware.ts` hands `follow` on unchanged, as it does `read`.

### The wire (`transport/internal/wire.ts`)

```ts
// sketch
const Follow = Schema.TaggedStruct("Follow", {
  ref: Ref,
  stream: Schema.String,
  after: Schema.Int,
});
const Call = Schema.Union([Append, Read, Wait, Streams, Follow]);
export const Sent = Schema.Union([Open, Append, Read, Wait, Streams, Follow, Interrupt]);
// Answer is unchanged: a follow is answered by Line { ref, entry }s, and by Ended { ref, exit } only when it fails.
```

`step.ts`: `decide` already gives `Run` for any call. `misshapen` gives `Ended` for a `Follow` tag (its default branch);
the defect text says `follow: the call is not the wire's shape`.

`answer.ts`: `case "Follow"` is `ending(ledger.follow(...), Line, Ended)`. On Node's `serve` it runs in its own fiber
like a read, and `Interrupt` stops it. A follow that ends cleanly (it cannot) would send `Ended` with success, which the
command's half reads as a misfit.

### The command's half (`transport/Remote.ts`)

```ts
// sketch of the follow member
follow: (stream, after) =>
  Remote.follow(stream, after, (name, from) =>
    // guards as read: bad after dies, no-name stream gives Stream.never
    Stream.unwrap(
      Effect.gen(function* () {
        const inbox = yield* Queue.unbounded<Entry, Failure>();
        let last = from;
        const ref = yield* ask((ref) => ({ _tag: "Follow", ref, stream: name, after: from }), {
          deliver: (answer) => {
            if (answer._tag === "Ended") {
              /* failure: fail the inbox; success: misfit */
            }
            if (answer._tag !== "Line" || answer.entry.stream !== name) return "misfit";
            const r = answer.entry.revision;
            if (r <= last) return "more"; // seen: dropped
            if (r > last + 1) {
              resend({ _tag: "Follow", ref, stream: name, after: last });
              return "more";
            } // gap
            last = r;
            Queue.offerUnsafe(inbox, answer.entry);
            return "more";
          },
          fail: (failure) => Queue.failCauseUnsafe(inbox, Cause.fail(failure)),
        });
        return Stream.fromQueue(inbox);
      }),
    ),
  );
```

- A gap is asked again once per gap: while a re-ask is out, a later gap with the same `last` sends nothing more.
- No recheck: the far end holds the follow, so the page sends nothing while idle.
- Connection gone: the follow fails `Unreachable`, as a read does. Closing the follow's scope sends `Interrupt { ref }`
  (`ask`'s release, unchanged).
- Span: `ledger.follow`, kind `client`, `rpc.method` `Ledger/follow`, ending once the `Follow` frame is sent; its trace
  rides the frame (doubt 2).

### The class: a follow is a saved row (`cloudflare/internal/following.ts`, new)

```sql
-- sketch: made beside ledger_parked when the layer is built
CREATE TABLE IF NOT EXISTS ledger_follows (
  reader TEXT NOT NULL, ref INTEGER NOT NULL, stream TEXT NOT NULL, after INTEGER NOT NULL,
  PRIMARY KEY (reader, ref)
) STRICT;
CREATE INDEX IF NOT EXISTS ledger_follows_stream ON ledger_follows (stream);
-- FOLLOW: INSERT ... ON CONFLICT (reader, ref) DO UPDATE SET stream = excluded.stream, after = excluded.after
-- DUE: rows whose stream's head is past their after (the parked sweep's join, on ledger_follows)
-- ADVANCE: UPDATE ledger_follows SET after = max(after, ?) WHERE reader = ? AND ref = ?
-- STOP: DELETE ... WHERE reader = ? AND ref = ?;  LEAVE: DELETE ... WHERE reader = ?
```

```ts
// sketch
export interface Following {
  /** Saves the row, then delivers what is already past `after`. */
  readonly follow: (
    reader: string,
    ref: number,
    stream: string,
    after: Revision,
  ) => Effect.Effect<void, Failure>;
  readonly stop: (reader: string, ref: number) => Effect.Effect<void, Failure>;
  readonly leave: (reader: string) => Effect.Effect<void, Failure>;
  /** The Ledger whose append and transaction hand each due row to `deliver`, in the background, after the write. */
  readonly wrap: (ledger: Ledger["Service"]) => Ledger["Service"];
}
```

- **Delivery of one row** (`deliver(reader, ref)`): read the row; read the stream past its `after` through the object's
  Ledger (`read`, paged as any read); push each entry as `Line { ref, entry }` to the row's connection; then `ADVANCE`
  to the last revision pushed. Advancing after the push makes a lost delivery a duplicate at worst, never a hole: the
  next delivery reads from the old `after` again. A row gone by then (stopped or closed) pushes nothing more.
- **After each write**: `wrap` runs `DUE` in its own transaction after the write commits, as the parked sweep does, and
  hands each due row to `background` (the platform's `waitUntil`) behind one scheduler turn. A `DUE` that fails is
  marked on one `ledger.push` span and dropped: the write was kept, and the next write finds the row still behind and
  delivers from its saved `after`. A write never waits on a delivery.
- **On `Follow`** in the frame handler: bad `after` answers `Ended { ref, exit: die(<the Ledger's text>) }`; a stream no
  append would take saves nothing and sends nothing (it never grows); otherwise `FOLLOW`, then `deliver` for this row.
- **Pushing**: `internal/ledger.ts`'s `Pushes` widens from one wake to one answer: `push(id, answer: Answer)`.
  `pushWake` becomes a push of `{ _tag: "Wake", ... }`. A delivery pushes by connection id
  (`Target.connection`), never by tag: a page follows the layout and every pane's outputs, more than the 9 tags a
  connection may carry.
- **Spans**: each delivery is one `ledger.push` span, a sibling of `ledger.wake` under the writer's span, with
  `messaging.system.name` `kalfa.ledger`, `messaging.operation.name` `push`, `messaging.operation.type` `send`,
  `messaging.destination.name` the stream, `kalfa.ledger.reader`, `kalfa.ledger.after` and
  `messaging.batch.message_count`. No id, type or body. A failed delivery is marked there and dropped.

### The connection (`cloudflare/internal/connections.ts`)

- `run`: `case "Follow"` calls `following.follow(readerOf(connection.id), call.ref, call.stream, call.after)`; a failure
  is answered `Ended { ref, exit }`.
- `Stop` (an `Interrupt`) calls `following.stop(readerOf(connection.id), ref)`. A `ref` with no row changes nothing.
- `closed`: `Leaving` takes the reader's parked rows and its follow rows out, in `internal/ledger.ts`, which builds
  `Leaving` from both.
- `internal/ledger.ts` composes `following.wrap(parking.wrap(ledger))`.

## One value traced: a page opens pane `board-1`, then a refresh lands while the object sleeps

1. The page has read `outputs/board-1` and knows its newest `shown` is revision 7 (doubt 1). It calls
   `ledger.follow("outputs/board-1", 7)`.
2. The command's half sends `{"_tag":"Follow","ref":3,"stream":"outputs/board-1","after":7}` on connection `c1`, and
   sets `last = 7`.
3. The class's frame handler saves `("@kalfa/ledger/connection/c1", 3, "outputs/board-1", 7)` in `ledger_follows`. The
   head is 7, so there is nothing to deliver. The handler ends; no fiber, timer or promise is left. The object sleeps.
4. The runner's object appends revision 8 through its stub. The append wakes the object, is kept, and answers `Placed`.
5. After the commit, `DUE` finds the row (head 8 > after 7). Its delivery runs under `waitUntil`: it reads entry 8, pushes
   `{"_tag":"Line","ref":3,"entry":{...,"revision":8,...}}` to connection `c1` (found by its id tag from
   `getWebSockets`, so the sleep did not matter), then sets the row's `after` to 8.
6. The command's half reads the line: stream matches, 8 is `last + 1`, so it gives the entry and sets `last = 8`. The
   page runs `heard(decodeEntry(entry))` and draws.
7. `c1` drops. Its close takes the row out. The page reconnects as `c2` and calls `follow("outputs/board-1", 8)`.
   Entries 9 and 10, kept while it was away, come first, then new ones.

## Generators

- **(a) history before the follow:** 0 entries, 1, exactly one page, and one to three pages past it (a page is 2
  entries at the default limit), each with bodies of (h).
- **(b) start:** `after` 0, inside the history, at the head, and 1 to 3 past the head; and `BAD_AFTERS` (negative, not
  an integer, NaN), which pass the types only by a cast.
- **(c) stream names:** written names from `STREAMS`, and `refusedStreams` (names no append would take).
- **(d) moves while following:** appends to the followed stream and to other streams, by the same connection, another
  connection and a program's stub; on the stand-in, 0 to 3 sleeps of the object between moves.
- **(e) followers:** 1 to 5 connections following one stream; one connection following it twice under two refs; one
  connection following another stream.
- **(f) disorder from the app's half:** a hand-written app half that answers a follow with the next k lines shuffled,
  some sent twice, some left out and sent later. Every line is valid, for the right `ref` and stream, so it passes the
  decode and the stream check and reaches the revision check.
- **(g) endings:** `Interrupt` of the follow, a client close with 1000, 1001 and 4000, a socket that ends with no close
  frame, a server close, and a `StorageFailed` from the `DUE` read on the stand-in storage.
- **(h) bodies:** the existing `BODY_CLASSES`.
- **(i) wrong answers for a follow's `ref`:** a `Line` whose entry is valid, has the next revision, and names another
  stream (passes decode and the revision check, reaches the stream check); `Waited`, `Appended` and `Name` for the
  `ref`; `Ended` with success; `Ended` with each `Failure`.

## Laws

Ids: `U` for the shared follow suite and its type, `J` for the command's half by hand, `S16` on for the class on the
stand-in, `C15` on for workerd. Every property law runs on the live clock where a call that never answers is what it
looks for, as S3 to S15 do.

| Law | Kind                                              | Inputs                 | Says                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Plant that turns it red                                                                                                                                                                                        |
| --- | ------------------------------------------------- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| U1  | test, property, shared suite `LedgerTest.follows` | (a)(b)(c)(d)(h)        | `follow(stream, after)` gives exactly the entries past `after`, in revision order, each once: the history and the entries appended while it runs, interleaved with appends to other streams; each equals the same entry from `read` field by field. Runs on memory, SQLite (both drivers), the object (O1), the stub (S1), the class through the stub (F1), the two halves (F1), the class through a connection (S5), and on workerd through C2 and C11. | `followByWaiting` reads from `after + 1`; it waits from `after`, not the last seen (duplicates); it skips the first read (history missing); the class's delivery reads one page only (red on (a) past a page). |
| U2  | test, property, shared                            | (b) past the head, (d) | A follow from past the head gives nothing until the stream passes `after`, then only entries past `after`.                                                                                                                                                                                                                                                                                                                                               | Start from the head; start from 0.                                                                                                                                                                             |
| U3  | test, property, shared                            | (c) `refusedStreams`   | A follow of a name no append would take gives nothing and does not fail for as long as it is held; on a remote it sends no frame.                                                                                                                                                                                                                                                                                                                        | Die on the name; send it; on the class, save a row for it (S23 counts rows).                                                                                                                                   |
| U4  | test, property, shared                            | (b) `BAD_AFTERS`       | A bad `after` dies with the Ledger's own text, as `read` does, and on a remote sends nothing.                                                                                                                                                                                                                                                                                                                                                            | No guard; a different text.                                                                                                                                                                                    |
| U5  | test, property, shared                            | (a)(d)(g) `Interrupt`  | Interrupting a follow ends it; later appends, reads and waits answer on time; a new follow from the last revision the first one gave gives exactly the rest.                                                                                                                                                                                                                                                                                             | On the class, `Stop` left as nothing, so the row keeps pushing lines for a dead `ref` (S19 sees them); the remote sends no `Interrupt`.                                                                        |
| U6  | test, property, shared                            | (e)(d)                 | Several follows of one stream, held at once on one ledger, each give every appended entry once.                                                                                                                                                                                                                                                                                                                                                          | One shared `last` across follows; the class keys rows by `(reader, stream)` (red on two refs of one connection).                                                                                               |
| U7  | type                                              | none                   | `RemoteLedger["Service"]["follow"]` is exactly `(stream: string, after: Revision) => Stream<Entry, Failure>`, and `Ledger` has it too.                                                                                                                                                                                                                                                                                                                   | `Stream<Entry, EmptyTypes \| Failure>`; `after: number`.                                                                                                                                                       |
| J1  | test, property                                    | (f)                    | Over a hand app half, the follow gives each revision once, in order. For each gap it sends one `Follow { ref, stream, after: last }`, with the same `ref` and the last revision it gave, and no other frame.                                                                                                                                                                                                                                             | No drop of seen lines (duplicates); no re-ask (the stream stalls); re-ask from the gap's revision (an entry missing); re-ask under a new `ref`; re-ask once per line, not per gap.                             |
| J2  | test, property                                    | (i)                    | A line naming another stream, or a `Waited`, `Appended`, `Name` or `Ended` with success for the follow's `ref`, fails the follow `BadRow`; `Ended` with a failure fails it with that failure, decoded.                                                                                                                                                                                                                                                   | Skip the stream check; read `Ended` with success as a clean end.                                                                                                                                               |
| J3  | test, property                                    | (g)                    | Once the connection is gone, the follow fails `Unreachable` at once, and a later follow fails at once with nothing sent. Stopping a follow sends `Interrupt { ref }` once. While a follow is open and idle, the command's half sends no frame over a test-clock hour.                                                                                                                                                                                    | No `Interrupt`; a recheck on follows (red on the idle hour).                                                                                                                                                   |
| J4  | test                                              | (i) shapes             | `decide` gives `Run` for a `Follow`; a misshapen `Follow` with a `ref` gets one `Ended` defect whose text starts `follow:`.                                                                                                                                                                                                                                                                                                                              | `misshapen` answers `Waited` for `Follow`.                                                                                                                                                                     |
| S16 | test, property, stand-in                          | (a)(b)(d)(h)           | A far follow on the class gives the history, then each later append as a pushed `Line`, through 0 to 3 sleeps between moves, whoever appends (another connection, a program's stub); each equals `read`. (AC 1, 3)                                                                                                                                                                                                                                       | Push a `Wake` instead of lines; keep follows in a `Map` in memory (red after a sleep).                                                                                                                         |
| S17 | test, property, stand-in                          | (e)                    | With 1 to 5 connections following one stream, one connection following it under two refs and one following another stream: one append makes exactly one `Line` frame per follow of that stream, read raw, and none for the other stream's follower. (AC 2)                                                                                                                                                                                               | Push by a tag to every socket; push for both the parked sweep and the follow; key by connection, not by follow.                                                                                                |
| S18 | test, property, stand-in                          | (d)                    | While follows are open and no one appends, nothing runs in the object: no frame is pushed, and the follow rows are the only trace of them (one row per follow, in `ledger_follows`).                                                                                                                                                                                                                                                                     | Hold a fiber per follow; save no row.                                                                                                                                                                          |
| S19 | test, property, stand-in                          | (e)(g)                 | `Interrupt { ref }` takes that follow's row out: a later append pushes nothing under that `ref`, and the connection's other follows are still pushed. However a connection ends, its follow rows and its parked rows are gone once it closed, and no other reader's rows are touched.                                                                                                                                                                    | `Stop` does nothing; `leave` clears `ledger_parked` only; `leave` matches the reader by prefix.                                                                                                                |
| S20 | test, property, stand-in                          | (a)(d)(g)              | A page that follows on `c1`, gets k entries, loses `c1` (each ending of (g)), misses 0 to 5 appends and follows on `c2` from the last revision it got, gets exactly the missed entries then the new ones, none twice. (AC 4)                                                                                                                                                                                                                             | The class starts a follow at the head; the command's half re-asks from `after + 1`.                                                                                                                            |
| S21 | test, property, stand-in                          | (g) `StorageFailed`    | When the `DUE` read fails after an append, the append still answers `Placed`, and the follow gets that entry with the next append, in order, none lost. A delivery whose push is dropped is pushed again with the next delivery.                                                                                                                                                                                                                         | Advance `after` before the push; take the row out on a failed delivery.                                                                                                                                        |
| S22 | test, stand-in                                    | (d)                    | Spans: each delivery is one `ledger.push` span in the writer's trace, a sibling of `ledger.wake`, with the attributes in "The shape" and the right batch count; no span holds an id, a type or a body; the command's `ledger.follow` span has ended once the `Follow` frame is sent.                                                                                                                                                                     | A span per line; the stream's body in an attribute; `ledger.follow` lasting the follow's life.                                                                                                                 |
| S23 | test, property, stand-in                          | (b) `BAD_AFTERS`, (c)  | Sent by hand past the command's guards: a `Follow` with a bad `after` is answered `Ended` with the Ledger's defect text and saves no row; one for a name no append would take saves no row and sends nothing.                                                                                                                                                                                                                                            | Save the row before the checks.                                                                                                                                                                                |
| C15 | integration, scenario, workerd                    | none                   | On workerd, two real WebSockets follow one stream and a third connection appends: each follower reads that entry's `Line` once. (AC 2, 5)                                                                                                                                                                                                                                                                                                                | As S17.                                                                                                                                                                                                        |
| C16 | integration, scenario, workerd                    | none                   | On workerd, a follow is held, the object is left 12 seconds so it sleeps, another connection appends, and the follower gets the `Line`. (AC 3, 5)                                                                                                                                                                                                                                                                                                        | As S16's memory map.                                                                                                                                                                                           |
| C17 | integration, scenario, workerd                    | none                   | On workerd, a follower is cut off, two entries are appended, and a new connection following from the last revision gets exactly those two, then a new one. (AC 4, 5)                                                                                                                                                                                                                                                                                     | As S20.                                                                                                                                                                                                        |

Why the workerd laws are scenarios: 3281 shows a failing property on workerd shrinks into a timeout and loses its error;
the same properties run on the stand-in, which keeps the platform's sleep rules (each proved on workerd by Transport's
own laws). C15 to C17 and the U suite through C2 and C11 run only in CI:
`gh workflow run scheduled.yaml --ref umut/t3224-ledger-push`, never on the laptop.

No lint law: nothing here is a shape of code a rule could hold.

## Files

| File                                                                                                                                                | What changes                                                       | Product lines expected |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ---------------------- |
| `kalfa/ledger/src/Ledger.ts`                                                                                                                        | `follow` on `RemoteLedger`, with its doc                           | 15                     |
| `kalfa/ledger/src/internal/follow.ts` (new)                                                                                                         | `followByWaiting`                                                  | 45                     |
| `kalfa/ledger/src/index.ts`                                                                                                                         | export `followByWaiting`                                           | 3                      |
| `kalfa/ledger/src/internal/provider.ts`                                                                                                             | `follow` in `make`                                                 | 3                      |
| `kalfa/ledger/src/internal/remote.ts`                                                                                                               | `follow`'s caller-side guards, as `read`'s                         | 25                     |
| `kalfa/ledger/src/internal/spans.ts`                                                                                                                | `followStart`, `pushStart`                                         | 15                     |
| `kalfa/ledger/src/LedgerMiddleware.ts`                                                                                                              | hand `follow` on                                                   | 2                      |
| `kalfa/ledger/src/cloudflare/Stub.ts`                                                                                                               | `follow` by waiting                                                | 5                      |
| `kalfa/ledger/src/transport/internal/wire.ts`                                                                                                       | `Follow` call                                                      | 10                     |
| `kalfa/ledger/src/transport/internal/answer.ts`                                                                                                     | `case "Follow"`                                                    | 10                     |
| `kalfa/ledger/src/transport/Remote.ts`                                                                                                              | `follow` with the order guard and re-ask                           | 90                     |
| `kalfa/ledger/src/cloudflare/internal/following.ts` (new)                                                                                           | table, `follow`, `stop`, `leave`, `deliver`, `wrap`                | 170                    |
| `kalfa/ledger/src/cloudflare/internal/ledger.ts`                                                                                                    | `Pushes` takes an `Answer`; compose following; `Leaving` from both | 25                     |
| `kalfa/ledger/src/cloudflare/internal/connections.ts`                                                                                               | `Follow` in `run`, `Stop`, `closed`                                | 30                     |
| `kalfa/ledger/src/cloudflare/LedgerObject.ts`                                                                                                       | the class's `Pushes` pushes any answer                             | 5                      |
| `kalfa/ledger/src/laws/follows.ts` (new), `LedgerTest.ts`                                                                                           | U1 to U6                                                           | tests                  |
| `kalfa/ledger/src/Ledger.types.test.ts`                                                                                                             | U7                                                                 | tests                  |
| `kalfa/ledger/src/transport/Follow.test.ts` (new), `Step.test.ts`                                                                                   | J1 to J4                                                           | tests                  |
| `kalfa/ledger/src/cloudflare/Following.test.ts` (new), `Connections.test-support.ts`                                                                | S16 to S23                                                         | tests                  |
| `kalfa/ledger/src/cloudflare/Laws.integration.test.ts`, `ledger-worker.test-support.ts`                                                             | C15 to C17, `LedgerTest.follows` through C2 and C11                | tests                  |
| suite wiring: `MemoryLedger.test.ts`, `Sqlite.test-support.ts`, `cloudflare/{Object,Stub,Class,Connections}.test.ts`, `transport/Halves.test.ts`    | one `LedgerTest.follows(...)` line each                            | tests                  |
| fakes: `transport/{Wire.test-support,Halves.test,Wake.test}.ts`, `kalfa/ci/src/CI.test-support.ts`, `kalfa/secrets/src/LedgerSlots.test-support.ts` | add `follow` (`followByWaiting` or the fake's own)                 | tests                  |
| `kalfa/ledger/GLOSSARY.md`                                                                                                                          | **Follow**                                                         | docs                   |
| `kalfa/ledger/docs/how-to/follow-a-stream.md` (new), `how-to/index.md`                                                                              | a page opening a pane and resuming                                 | docs                   |
| `kalfa/ledger/docs/reference/{Ledger,transport,cloudflare,spans,laws}.md`, `explanation/about-parked-waits.md`                                      | `follow`, `Follow`, `ledger_follows`, `ledger.push`                | docs                   |
| `.changeset/ledger-follow.md` (new)                                                                                                                 | `@kalfa/ledger`: minor                                             | docs                   |

About 450 product lines.

## Size

1. **`follow` on every in-process provider.** `Ledger.ts`, `internal/follow.ts`, `index.ts`, `provider.ts`,
   `internal/remote.ts` (guards), `LedgerMiddleware.ts`, `Stub.ts`; the fakes; U1 to U7 on memory, SQLite, the object,
   the stub and the class through the stub. Lands whole: no wire change yet, and `Remote.ts` gives `follow` by waiting
   for this slice only.
2. **The wire and the command's half.** `wire.ts`, `answer.ts`, `Remote.ts`'s real `follow`; J1 to J4; U suite through
   the two halves. The class answers a `Follow` with `Ended` and a defect (`follow: not served here yet`), about 3
   lines, deleted in slice 3, so it never holds a fiber in a frame handler.
3. **The class's follow rows and pushes.** `following.ts`, `internal/ledger.ts`, `connections.ts`, `LedgerObject.ts`,
   `spans.ts`; S16 to S23; U suite through S5.
4. **workerd and the docs.** C15 to C17 and the U suite through C2 and C11, proved in one scheduled run on the branch;
   glossary, docs, changeset.

About 6 to 8 agent hours for the laws and the build.

## Words

For `kalfa/ledger/GLOSSARY.md`:

**Follow**:
Reading a stream from a revision, then getting each new entry as it is kept, until the follower stops. A follower that
lost its follow follows again from the revision of the last entry it got, and misses nothing.
_Avoid_: Subscription, subscribe, tail, watch, live read, listen, stream (as a verb)

No other new word. "Push" is Transport's. `ledger_follows` and `ledger.push` are code names, not domain words.

## Calls made here

- **`follow` is a member of `RemoteLedger`, given by every provider (85%).** Decision 1878: read code asks for
  `RemoteLedger`, so a view's read code runs the same on the memory ledger in a test and over a connection in a page.
  Cost: fakes built from scratch add one line (five files).
- **Over a connection, the object pushes the entries, not a wake (80%).** A follow built from far waits needs the
  command's half's 20 second recheck on every followed stream of every page; each recheck is a frame that wakes the
  object, so a page with ten panes wakes it every two seconds, against AC 3. KurrentDB and NATS push the data; `next/`
  does too. Cost: one table and a delivery path in the class.
- **At least once on the wire, exactly once to the caller, by revision (80%).** The object advances a row only after
  its push, so a failure gives a duplicate, never a hole; the command's half drops what it has given and re-asks on a
  gap. NATS's model. It also makes the object's ordering of background deliveries not matter.
- **A follow row is its own table, `ledger_follows`, keyed `(reader, ref)` (85%).** A parked row is one-shot, keyed
  `(reader, stream)` and merged to the lower `after`; a follow stays and moves its `after`, one per `ref`.
- **Push by connection id, never by tag (90%).** 3223 gives at most 9 app tags; a page follows more streams than that.
- **`Pushes` takes any `Answer` (90%).** Internal; the wake becomes one case of it.
- **The page resumes; kalfa does not reconnect for it (80%).** The command's half is one socket's (`layer` needs a
  `Socket`); reconnecting is the app's, with `last` from the entries it got. The how-to shows it.
- **Changeset: `@kalfa/ledger` minor (90%).** A new member on a public service.
- Doubts 1 to 5 above.

## Findings

1. **The command's half takes a read's `Line` for another stream.** `transport/Remote.ts`, the `read` member's
   `Stream.flatMap` over `Line` answers, gives `answer.entry` with no check that `entry.stream` is the stream asked
   for. A far end that answers a read with another stream's entries is believed. `follow` checks it (J2); `read` could
   fail `BadRow` the same way. Not fixed here.
2. **No cheap newest read.** Both the view's open (doubt 1) and 3334's admission read a whole stream to find its newest
   entry of one type. Worth one Ledger ticket serving both.

## What this plan cannot tell us

Nothing was compiled or run. The KurrentDB and NATS behavior is from their docs as recalled and linked, not tried. How
workerd orders two `waitUntil` deliveries for one follow was not measured; the plan makes the order not matter instead
of relying on it. The cost of many follows on one busy stream (each append reads once per follower) was not counted;
with 290 refreshes a day per pane it is small, but a stream appended many times a second with hundreds of followers
was not looked at.

## Unresolved questions

- Newest-shown: view's read, not follow option? (75%, yes)
- Newest read: own ticket, not here? (70%, yes)
- `ledger.push` per delivery; short `ledger.follow`? (65%, yes)
- No follow cap per connection v1? (70%, yes)
- No types, no caught-up frame v1? (70%, yes)
- Export `followByWaiting`? (70%, yes)
