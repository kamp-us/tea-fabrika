Approved by the lead agent
Plancheck-Version: 3

# Plan: @kalfa/ledger, wait for a stream to grow, list streams, and the RemoteLedger type (ticket 2086)

This is the kalfa packages (`kalfa/ledger/`), new work: not `next/` and not today's frozen version. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2086, on job 1's map https://github.com/kamp-us/tea-fabrika/issues/2659.
It builds on main 45e3fbf5, where 2082 (append and read) and 2083 (transaction,
https://github.com/kamp-us/tea-fabrika/pull/2673) are merged. One pull request, about 120 product lines, and it closes
the ticket.

It adds two calls, `wait` and `streams`, to the memory ledger with their laws, and declares `RemoteLedger`, the Ledger
without `transaction` (decision 1878). The ticket says "tags" in places; main's word is entry "types"
(`ReadOptions.types`), and this plan uses main's word. The earlier attempt (closed
https://github.com/kamp-us/tea-fabrika/pull/2472, branch `fabrikalfa/kalfa-ledger-2086`, no merge base with main) was
read for ideas only. It was built before 2083 and drops `transaction`, so nothing of it is merged or rebased.

```ts
import { EntryId, Ledger, RemoteLedger, Revision } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
// The whole idea, a sketch: names read in effect 4.1.3, nothing type-checked.
import { Effect, Stream } from "effect";

// Read code asks for the small type, so it runs in the app and, after 2090, in a command over a connection.
const nextResult = (after: Revision) =>
  Effect.gen(function* () {
    const ledger = yield* RemoteLedger;
    const grown = yield* ledger.wait("ci/results", after); // Effect<Revision, Failure>: at once, or once it grows
    const names = yield* Stream.runCollect(ledger.streams("ci/")); // Stream<string, Failure>: each name once
    return { grown, names };
  });

const program = Effect.gen(function* () {
  const ledger = yield* Ledger;
  const fiber = yield* Effect.forkChild(nextResult(Revision.make(0))); // waits: ci/results is empty
  yield* ledger.append("ci/requests", EntryId.make("req-7f3a"), { type: "Requested", body: {} }); // other stream: no answer
  yield* ledger.transaction((tx) =>
    tx.append("ci/results", EntryId.make("res-7f3a"), { type: "Passed", body: {} }),
  );
  return yield* fiber.await; // { grown: 1, names: ["ci/requests", "ci/results"] in some order }
}).pipe(Effect.provide(MemoryLedger.layer())); // one build gives Ledger and RemoteLedger, one ledger
// ledger.transaction is no key of RemoteLedger: `(yield* RemoteLedger).transaction` does not compile.
```

## Doubts

Each is a call this plan takes. Each is under 80% sure, so it says what would settle it. None is the owner's: each picks
how the code does what issue 1764's protocol, issue 1876's resolution and decision 1878 already say.

- **D1. `streams` promises no order (75%).** The ticket asks for each matching name once, and only matching names.
  SQLite compares UTF-8 bytes and JavaScript compares UTF-16 units, which differ above U+E000, so a promised sort would
  hold two providers to two sorts. A "first appended" order would need a grouped query on SQLite for no caller yet. The
  memory ledger gives its map's order. What settles it: job 1's board (https://github.com/kamp-us/tea-fabrika/issues/2671),
  if it needs an order from the Ledger and not its own sort.
- **D2. Neither new span sets `messaging.operation.type` (70%).** OpenTelemetry's types are `create`, `send`, `receive`,
  `process` and `settle`, and `receive` means "one or more messages are requested by a consumer". A wait answers a
  revision and no message, and a list of names is no messaging operation. That is the same reason `ledger.transaction`
  has none (README, "A transaction"). The earlier attempt picked `receive` for the wait. What settles it: a span
  dashboard that groups by operation type and wants waits with reads.
- **D3. A `prefix` that is no text is a defect naming `prefix`; one with a lone surrogate lists nothing (80%).** It is
  `read`'s rule: a bad `after` or `types` is a defect naming it, and a stream name no append would take reads nothing.
  The empty prefix is good text and lists every stream, so a non-text prefix cannot quietly mean "nothing" or "all".

## Searched first

- The ticket and its one comment; the parent https://github.com/kamp-us/tea-fabrika/issues/1764 with the resolved protocol
  comment (`wait(stream, after) => Effect<Revision, Failure>`, `streams(prefix) => Stream<string, Failure>`, "parked
  and woken are Cloudflare's", wait is for jobs 1, 7 and 8); the resolution on
  https://github.com/kamp-us/tea-fabrika/issues/1876 (rule 1: "`append` finishes without running any program code";
  rule 2: a wake runs after the entry is saved, and a failed wake never fails the append).
- The map https://github.com/kamp-us/tea-fabrika/issues/2659 (job 1's board reads the records, so `streams` and `read` are
  on its path). Sibling tickets: https://github.com/kamp-us/tea-fabrika/issues/2084 (stamps, built at the same time in
  this package), https://github.com/kamp-us/tea-fabrika/issues/2087 and https://github.com/kamp-us/tea-fabrika/issues/2088
  (run every law in `/test`), https://github.com/kamp-us/tea-fabrika/issues/2090 (its command half gives `RemoteLedger`
  alone, and "every law for `append`, `read`, `wait` and `streams` in `/test` passes through the two halves").
- Decisions 1878 and 0090 whole, 1807 for spans, 2563 (each package owns its parts), 1715 (each adapter is an entry
  point). `rg -il` over `.kalfa/decisions .kalfa/glossary .kalfa/patterns .kalfa/runbooks` for "remoteledger|remote
  ledger", "wait\(|waiter|wake" and "streams\(|list streams|SubscriptionRef|PubSub". Ledger hits: 1878, 1882, 1885,
  1889, 0090, each of which says a `RemoteLedger` has no `transaction` and read code asks for it. The patterns read:
  `effect-services-and-layers.md` (a service's type is written out; the key is the package, the file, then `.Name`) and
  `effect-state-and-time.md` (state many fibers touch is one ref, changed in one modify).
- The closed PR https://github.com/kamp-us/tea-fabrika/pull/2472, its plan and its three reviews. The first review found
  the fault this plan's W4 is built around (a woken waiter's code ran inside the append); the recheck accepted the
  `Effect.yieldNow` fix; the third asked whether new law families belong in their own files (decision 2563 does not
  require it, but it is tidier, and here it also keeps this lane out of 2084's way).
- The code on main 45e3fbf5: every product file under `kalfa/ledger/src/`, `README.md`, `GLOSSARY.md`, `LedgerTest.ts`'s
  `Subject`, `suite`, `transactions` and `spans`, the D1 type law (`keyof Service` is `"append" | "read" |
  "transaction"`), E1 in `Package.test.ts`, `MemoryLedger.test.ts`, and `oxlint.config.ts` (only `src/LedgerTest.ts` may
  load `@effect/vitest` among non-test files; `*.test-support.ts` files are free of the product rules; `fabrika/law-shape`
  covers `*.test.ts` and `*Test.ts`). Law ids in use: A1 to A6, B1 to B4, C1 to C3, D1 to D6, E1, F1 to F3, I1 to I3, K1
  to K4, M1, P1, R1, S1 to S3, T1 to T11, V1, X1 to X4.
- Installed versions in `pnpm-lock.yaml`: `effect` 4.1.3. Read in its source: `SubscriptionRef.make` (an unbounded
  `PubSub` with `replay: 1`, the first value published at once), `SubscriptionRef.modify` (the function under a
  one-permit semaphore, then `setUnsafe`: set the value, then `PubSub.publishUnsafe`), `SubscriptionRef.get`
  (`Effect.sync`, no permit), `SubscriptionRef.changes` (`Stream.fromPubSub`: the value now, then each change),
  `Stream.runHead`, `Stream.filter`, `Effect.yieldNow`, `Layer.effectContext`, `Context.make`, `Context.add`, `Layer`'s
  variance (`Layer<in ROut, ...>`, so a `Layer<Ledger | RemoteLedger>` is a `Layer<RemoteLedger>` and a `Layer<Ledger>`),
  and `internal/effect.ts`'s `callbackOptions` (a resume calls `fiber.evaluate` at once, on the resumer's own stack: the
  cause of the earlier attempt's fault).

## How others do it

- **Erlang/OTP**: a `gen_server` that owns state keeps the waiting callers from `handle_call` with `{noreply, State}` and
  answers each later with `gen_server:reply/2`. The writer never runs the waiter's code; the waiter's own process goes on
  when its reply arrives (https://www.erlang.org/doc/apps/stdlib/gen_server.html, `reply/2`). Here each waiter's own
  fiber is woken, decides, and yields before it runs its caller's code.
- **Elm**: a subscription is data the runtime turns into a message for `update`; the producer never calls the subscriber
  (https://guide.elm-lang.org/effects/time.html). The same rule as 1876's rule 1.
- **KurrentDB (EventStoreDB)**: a catch-up subscription reads from a revision and then gets each new event; a wait is the
  smaller half, one answer and then the caller reads. Stream names are listed through the `$streams` system projection,
  in the order they were made (https://docs.kurrent.io/server/v24.10/features/projections/system.html). From the docs, not
  run.
- **PostgreSQL `LISTEN`/`NOTIFY`**: "notifications are delivered only when the transaction commits"
  (https://www.postgresql.org/docs/current/sql-notify.html). That is "a wait finishes only after the entry is kept", for
  a plain append and for a transaction.
- **Effect**: `SubscriptionRef` is a ref whose every change is published, with the last value replayed to a new
  subscriber. It is the memory ledger's state ref and its bell in one, from the installed package.
- **Today's version** (`next/packages/libfabrika/src/ledger/internal/ledgerStore.ts`, read as a map, left alone):
  `wait` answers `ready` at once or leaves a ring row that fires after the commit; `streams` matches with `substr`, not
  `LIKE`, so `%` and `_` are plain characters. The kalfa protocol hides `parked` inside the provider: a caller sees one
  `Effect` that answers.

## The shape

### The types

```ts
// kalfa/ledger/src/Ledger.ts, a sketch of what changes. AppendOptions, ReadOptions, Head, Transaction and Step stay.

/**
 * The Ledger as a client reaches it over a connection: append, read, wait and streams, and no transaction (decision 1878).
 * A package's read code asks for this, so it runs the same in the app and in a command. A layer that gives the Ledger gives this too, as the same ledger.
 *
 * @category services
 */
export class RemoteLedger extends Context.Service<
  RemoteLedger,
  {
    readonly append: (
      stream: string,
      id: EntryId,
      entry: NewEntry,
      options?: AppendOptions,
    ) => Effect.Effect<Placed, Refusal | Failure>;
    readonly read: (
      stream: string,
      after: Revision,
      options?: ReadOptions,
    ) => Stream.Stream<Entry, EmptyTypes | Failure>;
    /** Answers a revision past `after` once the stream has grown past it, at once when it already has. It ends otherwise only when its caller interrupts it. */
    readonly wait: (stream: string, after: Revision) => Effect.Effect<Revision, Failure>;
    /** The names of the streams that hold an entry and start with `prefix`, each once, in no promised order. */
    readonly streams: (prefix: string) => Stream.Stream<string, Failure>;
  }
>()("@kalfa/ledger/Ledger.RemoteLedger") {}

/** The Ledger: everything a RemoteLedger has, and a transaction. */
export class Ledger extends Context.Service<
  Ledger,
  RemoteLedger["Service"] & {
    /** (2083's doc comment, unchanged) */
    readonly transaction: <A>(step: Step<A>) => Effect.Effect<A, Refusal | Failure>;
  }
>()("@kalfa/ledger/Ledger") {}
```

- **One file, `Ledger.ts` (90%).** The key is `@kalfa/ledger/Ledger.RemoteLedger`, by the pattern's `.Name` rule. No new
  product file, so the lint overrides that name files do not change.
- **`Ledger`'s type is `RemoteLedger["Service"] & { transaction }` (85%).** The four calls are written out once, so "the
  same types as `Ledger`'s" holds by construction and cannot drift. Code that asks for `RemoteLedger` and calls
  `transaction` does not compile because the type has no such key. The pattern's "write the type out" holds: nothing is
  inferred from an implementation.

### The memory ledger

```ts
// kalfa/ledger/src/MemoryLedger.ts, a sketch of what changes.
const state = yield* SubscriptionRef.make(EMPTY); // was Ref.make. append's and transaction's one modify become SubscriptionRef.modify;
                                                  // take's Ref.get becomes SubscriptionRef.get (no permit, so a step's read through runSync still works)

const wait = Effect.fn("ledger.wait")(function* (stream: string, after: Revision) {
  yield* Effect.annotateCurrentSpan({ ...Spans.waitStart, [Spans.Attribute.after]: after });
  if (!isRevision(after)) {
    return yield* Effect.die(new Error(`after must be a revision, a whole number from 0: got ${Checks.shown(after)}`));
  }
  if (Checks.isName(stream)) yield* Effect.annotateCurrentSpan(Spans.Attribute.destination, stream);

  // The state now, then each state once its modify has set it. Each waiter runs this filter in its own fiber.
  const grown = yield* SubscriptionRef.changes(state).pipe(
    Stream.map((current) => Revision.make(heldBy(current, stream).entries.length)),
    Stream.filter((head) => head > after),
    Stream.runHead,
  );
  // A publish resumes this fiber on the appender's own stack (effect 4.1.3, internal/effect.ts callbackOptions). One turn of the
  // scheduler sends the rest, and the caller's code after the answer, to run after the append has answered (issue 1876, rule 1).
  yield* Effect.yieldNow;
  // The ledger never shuts its PubSub, so the changes never end and `grown` is always Some; a None dies saying so.
  const revision = yield* Option.match(grown, { onNone: () => Effect.die(new Error("the ledger's states ended")), onSome: Effect.succeed });
  yield* Effect.annotateCurrentSpan(Spans.Attribute.revision, revision);
  return revision;
});

const list = Effect.fn("ledger.streams")(function* (prefix: string) {
  yield* Effect.annotateCurrentSpan(Spans.streamsStart);
  if (!Predicate.isString(prefix)) {
    return yield* Effect.die(new Error(`prefix must be text: got ${Checks.shown(prefix)}`));
  }
  const text = Checks.isText(prefix); // a lone surrogate starts no name a stream can have, since an append refuses those
  if (text) yield* Effect.annotateCurrentSpan(Spans.Attribute.prefix, prefix);
  const names = text ? Array.from(HashMap.keys((yield* SubscriptionRef.get(state)).streams)).filter((name) => name.startsWith(prefix)) : [];
  yield* Effect.annotateCurrentSpan(Spans.Attribute.streamCount, names.length);
  return Stream.fromIterable(names);
});

const ledger = Ledger.of({ append, transaction, read: ..., wait, streams: (prefix) => Stream.unwrap(list(prefix)) });
return Context.make(Ledger, ledger).pipe(Context.add(RemoteLedger, ledger)); // inside Layer.effectContext: one build, one state, both keys
```

- **Why `SubscriptionRef` (85%).** It is the ref the memory ledger already has plus a bell, from Effect itself. Its
  `modify` runs the function, sets the value and only then publishes, so the decision and the keep stay one step (K2
  still holds), a state is published only once it is kept, and a transaction publishes once, when it keeps, and never
  its draft. `publishUnsafe` puts the state in each subscriber's queue and returns: the append never waits on a
  subscriber. An interrupted waiter's subscription ends with its scope. A refused append or a thrown step publishes the
  same state again, which a waiter reads as "not yet".
- **The `yieldNow` is the fix the earlier review proved (90%).** Without it a woken waiter's caller code runs inside the
  append, before `Placed` (review of https://github.com/kamp-us/tea-fabrika/pull/2472, B1; a 300 ms spin in a waiter
  delayed the append 306 ms). The ledger's own filter still runs on the append's stack, once per open waiter: that is
  ledger code, not a reader's, and it is a few array reads.
- **The answer is the first head past `after` the waiter sees (85%).** For a waiter at or below its `after` when it
  starts, that is the revision of the entry that took it past; for one already past, the head now. The laws ask only
  `after < r <= head`, so a provider that answers the head when it wakes passes too.
- **A stream exists once it holds an entry.** `place` adds a stream to the map only for a fresh entry, so a stream whose
  every append was refused is never listed. Today's code already does this; law N2 pins it.
- **Snapshot at the call.** `streams` takes its names when it runs, as `read` takes its entries (the doubt
  https://github.com/kamp-us/tea-fabrika/issues/2434 covers both).
- **A wait on a stream name no append would take waits until interrupted (85%).** `read`'s rule: such a name reads
  nothing; it never grows, so the wait never answers. `heldBy` already folds a bad name, a non-string included, to an
  empty stream without hashing it.
- **No gate for `wait` or `streams` (85%).** The gate exists because an inner append would be lost under the step's own
  keep; `wait` and `streams` keep nothing, like `read`, which has no gate. Called inside a step through `Effect.runSync`,
  each sees the kept log, not the draft, as `read` does; a wait that is not yet past cannot answer synchronously, so
  `runSync` throws, the step throws it, and the transaction dies keeping nothing. No code is written for it.
- `Checks.isText(value)`: text with no lone surrogate, empty allowed; `isName` becomes `isText(value) && value !== ""`.
  `Checks.shown` already exists on main and never throws, so `wait` and `streams` use it as `read` does.

### Spans

By the rules of #2082 and decision 1807: made with `Effect.fn`, OpenTelemetry's names first, `kalfa.ledger.*` for the
rest, an attribute set only once the check for its value has passed.

| Span             | From its first moment                                                                           | Once checked                                                         | On the answer                                  |
| ---------------- | ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | ---------------------------------------------- |
| `ledger.wait`    | `messaging.system.name` `kalfa.ledger`, `messaging.operation.name` `wait`, `kalfa.ledger.after` | `messaging.destination.name` when the stream is a name step 1 takes  | `kalfa.ledger.revision`, the revision answered |
| `ledger.streams` | `messaging.system.name` `kalfa.ledger`, `messaging.operation.name` `streams`                    | `kalfa.ledger.prefix` when the prefix is text with no lone surrogate | `kalfa.ledger.stream_count`, the names given   |

No operation type on either (D2). A wait's span lasts as long as the wait, and an interrupted wait ends its span
interrupted. The memory ledger raises no `Failure`, so neither span carries `error.type` here; a provider that fails sets
it as `append` does. `messaging.batch.message_count` is not used for names: it counts messages.

### Who gives which service

| Layer                                               | Gives                                                                                                                             |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `MemoryLedger.layer(settings?)`                     | `Ledger \| RemoteLedger`, one service value under both keys                                                                       |
| a `Subject`'s `ledger(settings)` in `LedgerTest.ts` | `Layer<Ledger \| RemoteLedger, E>`: a provider that gives only `Ledger` is no subject, so 2087's and 2088's layers must give both |
| a `RemoteSubject`'s `ledger(settings)` (new)        | `Layer<RemoteLedger, E>`: what 2090's command half gives. A `Subject` is a `RemoteSubject` by variance                            |

A stamp (2084) reaches both keys only if it runs inside the provider's own calls, which is what "read once before a
call" says. A layer that wraps `Ledger` from outside would leave `RemoteLedger` unstamped. That is 2084's to keep in
mind, named here so its plan sees it.

## One value traced: CI waits for a result while other appends land

1. The log holds 4 entries on other streams; `ci/results` is empty. Read code asks `RemoteLedger.wait("ci/results", 0)`.
   The span opens with `after` 0 and the stream's name. The waiter subscribes and gets the state now: head 0, not past
   0, so it keeps waiting. Nothing of the ledger's is left behind; the subscription is the waiter's own.
2. CI appends `req-7f3a` to `ci/requests`. One `SubscriptionRef.modify` keeps it at position 5, then publishes. The
   waiter's fiber runs the filter on the append's stack, sees `ci/results` still at 0, and waits again. The append
   answers `Placed`.
3. A second writer appends `res-1` to `ci/results` with `expectedRevision: 3`. `decide` answers `RevisionConflict`, the
   modify keeps the state as it was and publishes it; the waiter sees head 0.
4. A step runs `tx.append("ci/results", "res-7f3a", ...)` and then throws. Nothing is kept; the modify publishes the old
   state; the waiter sees head 0. The step is run again and returns: the modify keeps revision 1, position 6, then
   publishes. The waiter sees head 1, past 0, and yields. The transaction answers. Then the waiter's fiber runs again,
   sets `kalfa.ledger.revision` 1, ends its span and answers `1`. Its read of `ci/results` after 0 gives the entry at 1.
5. The board asks `streams("ci/")` and gets `ci/requests` and `ci/results`, each once, in no promised order, with
   `kalfa.ledger.prefix` `ci/` and `kalfa.ledger.stream_count` 2. `streams("ci_")` gives none: `_` is a plain character.

## Generators

Every generator is an Effect `Arbitrary`, so the package needs no fast-check. As in 2082's and 2083's laws, each law
applies to each drawn value one value made for every class it names, so every class is reached in every run. The wait
generators live in a new `kalfa/ledger/src/Wait.test-support.ts` and the listing ones in a new
`kalfa/ledger/src/Streams.test-support.ts`, beside `Ledger.test-support.ts`, as `kalfa/git` keeps `Rebase.test-support.ts`.
They reuse its `play`, `send`, `take` and `Sample`. A class aimed at one check passes every check before it.

- `waits`: a drawn history of 0 to 30 appends over 2 to 5 streams, waits started on it, then more appends:
  - (a) a wait whose stream is already past `after` (`after` from 0 to head minus 1), with no append after it;
  - (b) a wait at the head or past it: `after` equal to the head, the head plus 1 to 3, and 0 on an empty stream, then
    appends to that stream one at a time until it passes `after`;
  - (c) appends to other streams while a wait is open: a name the waited one starts with (`ci` for `ci/results`), names
    that start with it (`ci/results2`, `ci/results/7`), the same name in other letter case, with the same id and body;
  - (d) appends to the waited stream that keep nothing, each past every check before its own: a resend that answers the
    first `Placed`, an `IdReused`, a `RevisionConflict`, a `BadEntry` for the body, a `TooBig` under a small limit;
  - (e) 2 to 8 waits open at once, on one stream with different `after`s and on several streams, all started before one
    drawn interleaving of appends;
  - (f) waits whose code after the answer first leaves one synchronous mark and then never ends, and waits interrupted
    while open, beside a wait that must still finish;
  - (g) an `after` through a cast: `-1`, `1.5`, `NaN`, text, `null`, a null-prototype object, a `Symbol`;
  - (h) a valid `after` on a stream name step 1 refuses (empty, a lone surrogate, a number through a cast), with appends
    to every other stream after it.
- `steps`, for T12: (n) transactions over the waited stream and others: a step that appends to the waited stream and
  returns, one that appends and then throws a refusal, one that appends and then throws an `Error`, and one that appends
  only to other streams, each with a wait open on the waited stream.
- `names`: a drawn set of streams written by a drawn interleaving, and the prefixes asked:
  - (i) names that share prefixes (`ci`, `ci/`, `ci/requests`, `ci/requests/7`, `cj`), differ only in letter case
    (`CI/x`), hold characters that are wildcards in SQL `LIKE` or `GLOB` or a regular expression (`%`, `_`, `*`, `?`, `[`,
    `.`, `\`), and hold 2-, 3- and 4-byte characters, each with 1 to 6 entries; prefixes that are empty, a whole name, a
    proper prefix, a whole name plus one character, and a wildcard in place of a plain character;
  - (j) streams whose every append was refused (`BadEntry` for the body, `TooBig`, `RevisionConflict` on an empty stream
    with `expectedRevision` 1), beside streams that kept an entry;
  - (k) a string prefix that is not well-formed: the lone high surrogate that starts a stream's first 4-byte character
    (`\uD83D` for a stream `😀x`), and a lone low surrogate;
  - (l) a prefix through a cast that is no text: `undefined`, `7`, `null`, a null-prototype object, a `Symbol`.
- `handles`: (m) a drawn interleaving whose appends, reads, waits and lists alternate between the `Ledger` and the
  `RemoteLedger` that one build of the subject gives.

No law waits on real time: the clock is `TestClock`. A law that must show a wait has not finished shows it by the answer
it later gives, by its own read right after the answer, or by the (f) marks read in the same run of the appending fiber as
the append's answer, under `Scheduler.PreventSchedulerYield` for that fiber only. No law passes or fails on a count of
yields.

## Laws

Every property law runs in memory under `it.effect.prop`, with the runs its row says. The laws step reports any law over
10 s and lowers its runs, never its classes.

| Law                                                                                                                                                                                                                                                                                                                                                                                                 | Kind          | Generator                                       | Plant (product code that turns it red)                                                                                                                                                                                                                                                   | Where                                            |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| D1 (amended): `Ledger`'s keys are exactly `append`, `read`, `wait`, `streams` and `transaction`; `wait(stream, after)` is `Effect<Revision, Failure>` and `streams(prefix)` is `Stream<string, Failure>`; a wait with a plain number for `after`, a wait with no `after` and a list with no prefix do not compile                                                                                   | type          | none: the compiler checks every value of a type | give `wait` the error `EmptyTypes \| Failure`; type `after` as `number`; answer `Stream<string, never>` from `streams`; leave `wait` off the service                                                                                                                                     | `kalfa/ledger/src/Ledger.types.test.ts`          |
| D7: `RemoteLedger`'s keys are exactly `append`, `read`, `wait` and `streams`, each the same type as `Ledger`'s (`append` with `expectedRevision` and `RevisionConflict`); calling `transaction` on it does not compile; `Ledger["Service"]` is assignable to it; `MemoryLedger.layer()` is `Layer<Ledger \| RemoteLedger>`; a `Layer<Ledger>` is no `Subject`, and a `Subject` is a `RemoteSubject` | type          | none, as D1                                     | add `transaction` to RemoteLedger's type (the `@ts-expect-error` line compiles); type its `read` error as `Failure`, as 1878's sketch did; type `layer` as `Layer<Ledger>`; type the Subject's layer as `Layer<Ledger, E>`                                                               | `kalfa/ledger/src/Ledger.types.test.ts`          |
| E1 (amended): the root gives `RemoteLedger`, the very one `Ledger.ts` makes                                                                                                                                                                                                                                                                                                                         | test, example | none: one module at head                        | export a second `RemoteLedger` made again                                                                                                                                                                                                                                                | `kalfa/ledger/src/Package.test.ts`               |
| W1: a wait answers at once when the stream is already past `after`: with no append after it, it answers `r` with `after < r <= head`. 300 runs                                                                                                                                                                                                                                                      | test          | `waits` (a)                                     | skip the value now and wait only for the next change (drop the replayed state): (a) never answers, the law's timeout fires                                                                                                                                                               | `kalfa/ledger/src/LedgerTest.ts`, `waits`        |
| W2: a wait answers once the stream grows past `after`: a wait at or past the head answers only after the append that takes the head past `after`, with `after < r <= head`, and its own read right after the answer holds `r`; appends to other streams, and appends to the waited stream that keep nothing, never answer it. 300 runs                                                              | test          | `waits` (b), (c), (d)                           | answer on the first append to the stream, whatever its revision: (b), an `after` of head plus 2 answers too soon; wake on any append and answer the stream's head: (c); match the waited stream with `startsWith`: (c); answer the head plus 1 when a call to the stream is refused: (d) | `kalfa/ledger/src/LedgerTest.ts`, `waits`        |
| W3: many waits: every wait open at once answers exactly when its own stream passes its own `after`, with `after < r <= head` and its own read holding `r`. 200 runs                                                                                                                                                                                                                                 | test          | `waits` (e)                                     | keep one waiter per stream, the last replacing the one before: (e)                                                                                                                                                                                                                       | `kalfa/ledger/src/LedgerTest.ts`, `waits`        |
| W4: no reader's code is part of an append: with waits whose code after the answer leaves a mark and then never ends, and waits interrupted while open, every append answers its `Placed` before any wait it woke has left its mark, every woken wait does leave it afterwards, the log keeps counting, and a wait opened beside them still answers. 200 runs                                        | test          | `waits` (f)                                     | drop the `yieldNow`: (f), a mark is set before the append answers; make the append await each woken waiter (a `Deferred` per waiter, joined by the append): (f), the append hangs                                                                                                        | `kalfa/ledger/src/LedgerTest.ts`, `waits`        |
| W5: a wait's own guards: a bad `after` through a cast dies with a defect whose message names `after`, never a typed error; a wait on a name step 1 refuses gives no defect and no answer while every other stream grows, and ends when interrupted; neither changes what a later read or wait gives. 200 runs                                                                                       | test          | `waits` (g), (h)                                | clamp a bad `after` to 0: (g) answers; throw on a lone-surrogate stream name: (h) dies; hash the stream name before `isName`: (h), a `Symbol` throws a `TypeError`                                                                                                                       | `kalfa/ledger/src/LedgerTest.ts`, `waits`        |
| N1: `streams(prefix)` gives every name that holds an entry and starts with the prefix, each once, and no other name, compared as sets; the empty prefix gives every stream. 300 runs                                                                                                                                                                                                                | test          | `names` (i)                                     | match with a `LIKE` pattern where `_` is any one character and `%` any run: (i); give a name once per entry: (i); compare without letter case: (i); match with `includes`: (i)                                                                                                           | `kalfa/ledger/src/LedgerTest.ts`, `streams`      |
| N2: only kept streams exist: a stream whose every append was refused is never listed under any prefix that would match it, and a later kept append lists it once. 200 runs                                                                                                                                                                                                                          | test          | `names` (j)                                     | add the stream to the map before the decision, so a refused append leaves an empty stream: (j)                                                                                                                                                                                           | `kalfa/ledger/src/LedgerTest.ts`, `streams`      |
| N3: a list's own guards: a string prefix that is not well-formed lists nothing; a prefix that is no text dies with a defect whose message names `prefix`; neither changes what a later list gives. 200 runs                                                                                                                                                                                         | test          | `names` (k), (l)                                | match by UTF-16 units with no lone-surrogate check: (k), `\uD83D` lists `😀x`; read a non-text prefix as the empty one: (l) lists every stream                                                                                                                                           | `kalfa/ledger/src/LedgerTest.ts`, `streams`      |
| G1: one ledger under both keys: in one build of the subject, an entry appended through `Ledger` or `RemoteLedger` is read, waited for and listed through the other, with the revisions and positions one handle would give. 200 runs                                                                                                                                                                | test          | `handles` (m)                                   | give `RemoteLedger` from a second state (`Layer.merge` of two builds): (m), an append through one is not read through the other                                                                                                                                                          | `kalfa/ledger/src/LedgerTest.ts`, `suite`        |
| T12: a transaction wakes a wait only once it keeps: a step that appends to the waited stream and returns answers the wait with `r <= head` and its read holds `r`; a step that appends and then throws, a refusal or an `Error`, answers no wait; a step that appends only elsewhere answers no wait. 200 runs                                                                                      | test          | `steps` (n)                                     | publish the draft after each `tx.append` (`PubSub.publishUnsafe(state.pubsub, draft)`): (n), a step that throws answers the wait with a revision its read never holds                                                                                                                    | `kalfa/ledger/src/LedgerTest.ts`, `transactions` |
| S4: each wait that answers ends one span named `ledger.wait` with the attributes of the table under "Spans" and no other `kalfa.ledger.*` or `messaging.*` key; a wait on a name step 1 refuses has no `messaging.destination.name`; an interrupted wait ends its span interrupted; under `Effect.withTracerEnabled(false)` no span is made. 200 runs                                               | test          | `waits` (a), (b), (h)                           | set `messaging.destination.name` before the name's check: (h); drop `kalfa.ledger.after`: (b); set `kalfa.ledger.revision` to `after` plus 1 in place of the answer: (a); turn the tracer on inside `wait`: red under the tracer off                                                     | `kalfa/ledger/src/LedgerTest.ts`, `spans`        |
| S5: each list run to its end ends one span named `ledger.streams` with the attributes of the table under "Spans", `kalfa.ledger.stream_count` the count of names given, no other `kalfa.ledger.*` or `messaging.*` key, and no span with the tracer off. 200 runs                                                                                                                                   | test          | `names` (i), (k)                                | count every stream in the log, not the ones given: (i); set `kalfa.ledger.prefix` before the lone-surrogate check: (k); reuse `messaging.batch.message_count` for the count                                                                                                              | `kalfa/ledger/src/LedgerTest.ts`, `spans`        |

`waits` and `streams` are two new exported functions of `LedgerTest.ts` that take a `RemoteSubject`, so 2090 runs them
through its two halves with no change. `MemoryLedger.test.ts` calls both. G1 and T12 need the full Ledger, so they sit in
`suite` and `transactions`. Every law runs on the memory ledger on every pull request; no law needs a host.

### Each acceptance criterion and its law

| Ticket's criterion                                                                                               | Laws                                                        |
| ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `wait` answers a revision past `after`, at once when already past, else once an append takes it past             | W1, W2, W3, T12                                             |
| a wait on one stream does not finish for an append to another                                                    | W2 (c), W3, T12                                             |
| a wait finishes only after the entry is kept; the append never waits on a reader, no reader's code is part of it | W2 (own read, (d)), T12, W4                                 |
| `wait` fails only with a `Failure`                                                                               | D1, W5 (a bad `after` is a defect, never a typed error)     |
| `streams(prefix)` gives each matching name once, only matching names, as `Stream<string, Failure>`               | N1, N2, N3, D1                                              |
| `RemoteLedger` has the four calls with `Ledger`'s types and no `transaction`; calling it does not compile        | D7, E1                                                      |
| a layer that gives `Ledger` also gives `RemoteLedger`; read code runs on the memory ledger unchanged             | D7, G1                                                      |
| spans `ledger.wait` and `ledger.streams` by the rules of #2082                                                   | S4, S5                                                      |
| the laws are in `/test` and the memory ledger passes them                                                        | every W, N, G, T12 and S law, run by `MemoryLedger.test.ts` |

## Is this a setting?

- A wait's longest time: no. A caller bounds its own wait with `Effect.timeout`; a Ledger-wide limit would cut a live
  page that is meant to stay open.
- The most waits open at once: no. In memory each is one subscription; a real provider's limit is its platform's.
- A page size for `streams`: no. The memory ledger has none, and a provider that pages does it inside its stream.
- The order of `streams`: no setting and no promise (D1).

## What fact is lost if it is not recorded now

None. `wait` and `streams` keep nothing, so the log is the same with or without them. A wait's span is the record that
someone waited and for how long, and decision 1807 already keeps spans.

## Files

| File                                            | Product lines expected | Change                                                                                                                                                                                                                                                                                 |
| ----------------------------------------------- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kalfa/ledger/src/Ledger.ts`                    | 30                     | `RemoteLedger` with the four calls written out; `Ledger`'s type becomes `RemoteLedger["Service"] & { transaction }`; module doc                                                                                                                                                        |
| `kalfa/ledger/src/MemoryLedger.ts`              | 70                     | the state ref becomes a `SubscriptionRef` (three call sites); `wait`, `list`; `Layer.effectContext` gives both keys; module doc                                                                                                                                                        |
| `kalfa/ledger/src/internal/spans.ts`            | 15                     | `waitStart`, `streamsStart`, `kalfa.ledger.prefix`, `kalfa.ledger.stream_count`                                                                                                                                                                                                        |
| `kalfa/ledger/src/internal/checks.ts`           | 5                      | `isText`; `isName` built on it                                                                                                                                                                                                                                                         |
| `kalfa/ledger/src/index.ts`                     | 1                      | the doc names `RemoteLedger`; no new export line (`export *` covers it)                                                                                                                                                                                                                |
| `kalfa/ledger/README.md`                        | docs                   | `wait`, `streams` and `RemoteLedger` in "The calls"; a "Waits and lists" section (after the keep, never reader code, no order, both keys); the memory ledger's "one `Ref.modify`" becomes `SubscriptionRef.modify`; the laws and spans sections name `waits`, `streams`, the two spans |
| `kalfa/ledger/src/LedgerTest.ts`                | tests                  | `Subject` gives `Layer<Ledger \| RemoteLedger, E>`; new `RemoteSubject`; new `waits` (W1 to W5) and `streams` (N1 to N3); G1 in `suite`; T12 in `transactions`; S4, S5 in `spans`; header comment                                                                                      |
| `kalfa/ledger/src/Wait.test-support.ts`         | tests                  | new: the `waits` and `steps` generators and the wait drivers                                                                                                                                                                                                                           |
| `kalfa/ledger/src/Streams.test-support.ts`      | tests                  | new: the `names` and `handles` generators and the list drivers                                                                                                                                                                                                                         |
| `kalfa/ledger/src/Ledger.types.test.ts`         | tests                  | D1 amended, D7 new                                                                                                                                                                                                                                                                     |
| `kalfa/ledger/src/Package.test.ts`              | tests                  | E1 amended                                                                                                                                                                                                                                                                             |
| `kalfa/ledger/src/MemoryLedger.test.ts`         | tests                  | calls `LedgerTest.waits` and `LedgerTest.streams`; header comment                                                                                                                                                                                                                      |
| `kalfa/ledger/GLOSSARY.md`                      | none                   | no change: "Wait" and "Remote ledger" are there, and no word is coined                                                                                                                                                                                                                 |
| `kalfa/ledger/oxlint.config.ts`, `package.json` | none                   | no change: no new product file, no new dependency, no new entry point                                                                                                                                                                                                                  |

### Files this lane and 2084's both touch

2084 (stamps, `LedgerMiddleware`) is built at the same time. Files both will likely change: `Ledger.ts` (the service
types), `MemoryLedger.ts` (the layer's body and its requirements), `index.ts` (2084 likely adds an export),
`LedgerTest.ts` (`Subject`, `suite`, `spans`), `MemoryLedger.test.ts`, `Package.test.ts` (E1), `Ledger.types.test.ts`,
`internal/spans.ts` and `README.md`. Whichever lands second rebases on the first; neither waits. To keep that rebase
small, this plan puts its generators in two new files, adds its laws as new functions at the end of `LedgerTest.ts`, and
touches `Ledger.test-support.ts` not at all. If 2084 lands first and its layer needs a stamp in its requirements, this
lane's `Layer.effectContext` keeps that requirement as it is and adds only the second key. 2084 takes no law id of
D7, G1, N1 to N3, S4, S5, T12 or W1 to W5.

## Existing tools

- `RemoteLedger`: searched today's `next/packages/libfabrika/src/ledger/LedgerRemote.ts` (a stub layer for the same
  `Ledger` service, no smaller type) and Effect's `Context.Service` with its `Service` type (used, as `kalfa/codehost`
  does with `CodeHost["Service"]`).
- `wait`: searched effect 4.1.3's `SubscriptionRef`, `PubSub`, `Latch`, `Deferred` and `TxSubscriptionRef`.
  `SubscriptionRef` is used: it is the state ref and the bell in one, with no list of waiters to keep. A `Deferred` per
  waiter would be a list kept by hand; `TxSubscriptionRef` needs the STM, which nothing else in the package uses.
  Today's `Doorbell` and rings are the parked form the protocol leaves to the Cloudflare provider (2088).
- `streams`: searched today's `LedgerStreams.ts` and `ledgerStore.ts` (a prefix match by `substr`, paged; its rule is
  kept) and `HashMap.keys` with `String.prototype.startsWith` (used).
- Both keys from one build: searched `Layer.provideMerge` (a second layer around the first) and `Layer.effectContext`
  with `Context.make` and `Context.add` (used).
- `isText`: the package's own `LONE_SURROGATE` in `internal/checks.ts`. `shown`: already on main.

## Calls taken

- One pull request (90%): about 120 product lines, and the three parts are small and land with their laws.
- `RemoteLedger` in `Ledger.ts`, and `Ledger`'s type built from `RemoteLedger["Service"]` (85%).
- The memory state is a `SubscriptionRef`, and a wait is the first published head past `after`, then one `yieldNow`
  (85%; the `yieldNow` 90%).
- The answer is checked as `after < r <= head`, not pinned to `after + 1` (85%).
- One service value under both keys (85%); `Subject` asks for both, a new `RemoteSubject` for `RemoteLedger` alone (80%).
- The wait and list laws are two new functions taking a `RemoteSubject`, in `LedgerTest.ts`, with their generators in
  two new `*.test-support.ts` files (80%): `fabrika/law-shape` covers `*Test.ts`, so laws stay there, and only
  `LedgerTest.ts` may load the test tools without a lint change.
- A wait on a name no append would take waits until interrupted; no gate for `wait` or `streams` (85%).
- D1 75%, D2 70%, D3 80%, at the top.

## Validation

- The build runs its files by path while it works, `pnpm format`, `pnpm lint`, then
  `nice -n 15 pnpm exec turbo run test --affected -- --maxWorkers=3`, `pnpm check` and `pnpm typecheck` once at the end,
  as `AGENTS.md` says. Each plant above is run once and never kept.

## Size

1. Ticket 2086, wait, streams and RemoteLedger, one pull request: about 120 product lines (`MemoryLedger.ts` 70,
   `Ledger.ts` 30, `internal/spans.ts` 15, `internal/checks.ts` 5, `index.ts` 1), plus the laws, two support files and
   the README. It lands whole: the type, both calls and their laws are one change, and none is useful alone.

About 3 agent hours, 75% sure. The doubt is W4 and T12: showing a wait has not finished without counting yields may
send the laws back once.

## New names

- `RemoteLedger` (`Ledger.ts`): decision 1878's name and the glossary's "Remote ledger".
- `wait`, `streams`: the protocol's names (1764's resolution).
- `ledger.wait`, `ledger.streams`: decision 1807's `<package>.<call>` form.
- `kalfa.ledger.prefix`, `kalfa.ledger.stream_count`: decision 1807's form; OpenTelemetry has neither.
- `RemoteSubject`, `LedgerTest.waits`, `LedgerTest.streams`: the `/test` entry point's, named for what they take and the
  calls they cover, as `transactions` is.
- `list`, `isText`, `waitStart`, `streamsStart`: internal code names.

No new domain word, so no glossary change.

## Records

- `kalfa/ledger/README.md` records `wait`, `streams` and `RemoteLedger`: what each answers, that a wait is woken only
  after the keep and never runs reader code inside an append, that `streams` promises no order, and that every full
  provider gives both keys.
- No decision record: every rule here is the protocol's (1764), 1876's or decision 1878's.

## What this cannot tell us

- Nothing here was built or type-checked. The Effect calls were read in 4.1.3's installed source; the web pages cited in
  "How others do it" were not fetched in this session.
- Whether the "has not finished yet" half of W2 and T12 holds on every provider without a count of yields. On SQLite and
  Cloudflare a wake crosses a callback or an object call; the laws lean on the answer's value and the waiter's own read,
  which hold everywhere.
- What a waiter that is never woken costs: its queue takes one state per append and its fiber reads each. No law
  measures it; a test or small tool will not notice.
- Whether 2088's rings meet "after the keep" as cheaply. Nobody has run that against these laws yet.
- Whether a caller needs `streams` in an order (D1), or a wait on several streams at once. No ticket asks.

## Open questions

None for the owner. D1 to D3 pick how the code does what the protocol, 1876 and 1878 already say; the lead's read
settles them.

## Findings

- Issue https://github.com/kamp-us/tea-fabrika/issues/2418 (a defect message built with `String()` of the caller's value
  can fail to name the part) is still open, but main fixed it in 2083
  (https://github.com/kamp-us/tea-fabrika/pull/2673): `Checks.shown` in `kalfa/ledger/src/internal/checks.ts` wraps
  `Inspectable.toStringUnknown` in `Result.try` and never throws, and `read` and the step's `read` use it. It can be
  closed, with that link.
- Decision 1878's sketch types `read` as `Stream<Entry, Failure>` and `append` with no options. Main's `read` also fails
  with `EmptyTypes`, and decision 0090 added `expectedRevision`. The sketch says it was not type-checked, so nothing is
  wrong, but a reader of 1878 alone gets the old types. That is the lead's call, not this plan's.
- Issue https://github.com/kamp-us/tea-fabrika/issues/2417 (a deep body overflows the resend compare) stays open and is
  not touched here: neither `wait` nor `streams` reaches `decide`.
- 2090 needs "every law for `append` and `read`" to run through a `RemoteLedger` alone, but `suite` asks for `Ledger`.
  This plan adds `RemoteSubject` and uses it only for the new laws; moving `suite`'s append and read laws onto it is a
  mechanical change that belongs in 2090.

## After approval (2026-11-30)

2084 (stamps, https://github.com/kamp-us/tea-fabrika/pull/2691) landed on main first, so this pull request does the part its plan's "Sequencing with 2086"
gives the second lane to land: `LedgerMiddleware.wrapRemote(...tags)`, a `Layer<RemoteLedger, never, RemoteLedger | tags>` on the same `stampAll` and the same
check of the slots; `wrap` now gives a stamped `RemoteLedger` too, one service under both keys; H3 and H4 run through the `RemoteLedger`'s `append` as well, H9
builds `wrapRemote` wrong, H10 is the type law, and M3 runs `waits` and `streams` under `wrapRemote()`. A wait, a read and a list pass through unchanged.
