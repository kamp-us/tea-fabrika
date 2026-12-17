Approved by the lead agent, builds ticket 2083 as planned, rebased onto main 2aaeaa61 on 2026-11-30
Plancheck-Version: 3

# Plan: @kalfa/ledger, a transaction in memory (ticket 2083)

This is the kalfa packages (`kalfa/`), new work. It is not today's frozen version and not `next/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2083. Ticket 2082 landed whole: slice 1 (the shapes) as
https://github.com/kamp-us/tea-fabrika/pull/2314 and slice 2 (the memory ledger, `/test` and the spans) as
https://github.com/kamp-us/tea-fabrika/pull/2401, at main 3b12f8a8d. This pull request adds one call to the `Ledger`
service, `transaction(step)`, the `Transaction` handle a step gets, the memory ledger's transaction, its laws in `/test`
and its span. One pull request: about 125 product lines, and it lands whole.

Words: `kalfa/ledger/GLOSSARY.md` (transaction, head, revision, position, append, read, refusal, failure) and the Shared
names, `kalfa/GLOSSARY.md`. Today's `LedgerTransaction` and `LedgerTurn` in `next/packages/libfabrika/src/ledger/` are
read as a map and left alone.

```ts
import { EntryId, Ledger, Revision } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import * as LedgerTest from "@kalfa/ledger/test";
// The whole idea, a sketch. Calls named here were read in Effect 4.1.3; nothing was type-checked.
import { Effect, Result } from "effect";

// One founder of a project: append only when the stream is empty, and say who won.
const found = (person: string) =>
  Effect.gen(function* () {
    const ledger = yield* Ledger;
    return yield* ledger.transaction((tx) => {
      if (tx.head("project/p1/founders").revision > 0) {
        // Head { revision, position }
        return { founded: false, seen: tx.read("project/p1/founders", Revision.make(0)) };
      }
      const placed = tx.append("project/p1/founders", EntryId.make(`founder-${person}`), {
        type: "Founded",
        body: { person },
      }); // Result<Placed, BadEntry | TooBig | IdReused>
      if (Result.isFailure(placed)) throw placed.failure; // a thrown refusal: nothing kept, transaction fails with it
      return { founded: true, seen: [] };
    }); // Effect<{...}, Refusal | Failure>, one ledger.transaction span
  }).pipe(Effect.provide(MemoryLedger.layer()));

// In MemoryLedger.test.ts, and later in 2087's SQLite and 2088's object:
LedgerTest.transactions(
  "memory",
  { ledger: (settings) => MemoryLedger.layer(settings) },
  { runs: 200, timeout: 60_000 },
);
```

## Doubts

Each is a call this plan takes and builds on. Each is under 80% sure, so it says what would settle it. Review answers
each.

- **D1. A step gives up by throwing (75%).** `tx.append` answers a `Result`, so a refused append is a value the step
  reads. A step that must keep none of its appends, because a later one was refused, throws. A thrown `Refusal` (checked
  with `Schema.is(Refusal)`) fails the transaction with that refusal and keeps nothing. Anything else thrown is a defect,
  the step's own bug, and keeps nothing. Today's `LedgerTransaction` does the same: a thrown `LedgerError` passes
  through and rolls back (`next/packages/libfabrika/src/ledger/LedgerTransaction.ts`). The other way is a step that
  answers a `Result<A, Refusal>`, which the ticket does not say ("answers what the step returns"). What settles it:
  2085's plan, which needs the same path for an admission's refusal inside `tx.append` ("`transaction` fails with
  `AdmissionRefused`"). If 2085 wants a value there, this changes before 2085 builds on it.
- **D2. The head of an empty stream is `{ revision: 0, position: 0 }`, not an `Option` (70%).** `Revision` already says
  0 is a stream with no entry (`kalfa/ledger/src/Entry.ts`), and `Position` admits 0, so a step tests one number and
  hands `revision` to an `expectedRevision` outside as it is. The glossary's head is "a stream's newest entry", which an
  empty stream has none of, so an `Option<Head>` would be the plainer reading. What settles it: the first caller that
  orders streams by the head's position (job 1, landing order), whose plan says whether position 0 for an empty stream
  reads right to it.
- **D3. The transaction span has no `messaging.operation.type`, and a step that dies sets `error.type` `_OTHER` (70%).**
  OpenTelemetry's types are `create`, `send`, `receive`, `process` and `settle`
  (https://opentelemetry.io/docs/specs/semconv/messaging/messaging-spans/, read for slice 2), and a transaction is reads
  and appends at once, so none fits; the attribute is "conditionally required, if applicable". `_OTHER` is the registry's
  fallback value of `error.type` when an instrumentation has no name of its own
  (https://opentelemetry.io/docs/specs/semconv/registry/attributes/error/, from memory, not fetched this round). What
  settles it: fetching that registry page, and decision 0063's span log, once Telemetry reads these spans.
- **D4. The transaction laws are their own export, `LedgerTest.transactions` (75%).** A `RemoteLedger` has no
  `transaction` (decision 0076), so 2090's remote provider cannot pass them, while 2087's SQLite and 2088's object must.
  The span laws of a transaction join `LedgerTest.spans`, which runs where the Ledger's spans are made. What settles it:
  2086's plan, which declares `RemoteLedger` and may narrow `suite`'s `Subject` to it.
- **D5. An async step is caught at run time, not by its type (75%).** The step's type is `(tx: Transaction) => A`, so a
  step that returns a `Promise` or an `Effect` compiles. That is a type hole: an `async` step's appends before its first
  `await` would be kept and its later ones lost. So the memory ledger checks the answer with `Predicate.isPromiseLike`
  and `Effect.isEffect`, and on either keeps nothing and dies with a defect that says a step is synchronous. Decision
  0011 already makes the step a plain function, and its shape is the guard. A conditional type that refuses a `Promise`
  answer usually loses the inference of `A`. What settles it: the tests step's T1, if a conditional type that keeps
  `A` inferred compiles in TypeScript as installed; then T1 gains a `@ts-expect-error` line and the guard stays.
- **D6. A read's own guards inside a step throw (75%).** `tx.read` answers a plain list, so an empty `types`, a bad
  `after` or a bad `types` sent past the types has no typed home in it. Each throws an `Error` naming its part, so the
  transaction dies naming it and keeps nothing, as a bad `after` outside dies (slice 2's doubt). An `EmptyTypes` outside
  stays a typed error. What settles it: the first caller that builds `types` at run time inside a step.

The two open doubt issues on ledger plans are not touched here. https://github.com/kamp-us/tea-fabrika/issues/2433
(`AdmissionRefused.reason` is text) is 2085's. https://github.com/kamp-us/tea-fabrika/issues/2434 (the memory read
takes its entries at the call) is unchanged: `tx.read` takes them at the call too, and inside a step nothing else can
append.

## Searched first

- The ticket whole. Its parents: the owner's resolution on 1764
  (https://github.com/kamp-us/tea-fabrika/issues/1764#issuecomment-7050735307: inside a transaction `read`, `get`,
  `head` giving `{ revision, position }`, and `append` giving a `Result`; no "turn"), the answers on its gaps
  (https://github.com/kamp-us/tea-fabrika/issues/1764#issuecomment-7084116974: the step stays synchronous), and the
  ruling on 1920 (https://github.com/kamp-us/tea-fabrika/issues/1920#issuecomment-7091204466).
- The siblings, for what they need of this one: 2085 (an admission gets the same `Transaction`; inside a step `tx.append`
  carries only `BadEntry`, `TooBig` and `IdReused`, and an admission's refusal fails the whole transaction), 2084 (a
  stamp fills every append inside a transaction), 2086 (wait, streams, `RemoteLedger` with no `transaction`).
- Decisions 0011 (a ledger step is a plain function), 0063, 0076, 0078, 0079, 0083 and 0090 whole; 0061 and 0081 by
  their hits. `rg -il` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` and every
  `kalfa/*/GLOSSARY.md` for "ledger transaction|ledger\.transaction", "synchronous step|step that throws|roll.?back" and
  "head\(stream\)|newest position". Every hit read. Patterns read: `effect-state-and-time.md`,
  `effect-platform-wrapped-once.md` (a synchronous throw crosses into Effect at one border).
- Slice 2's approved plan, `.kalfa/quests/kalfa-ledger-append-read-PLAN.md`, whole. Its change 2 already chose the
  state shape for this ticket: "a step runs on the state it read, and a step that throws leaves the `Ref` as it was".
- The code as merged at 3b12f8a8d and main f336b76a4: every file under `kalfa/ledger/src/`, the README and the
  glossary. `place` in `MemoryLedger.ts` is already pure on the whole state, so a step's appends reuse it unchanged.
  `Ledger.types.test.ts` pins `keyof Service` to `"append" | "read"`, so D1 is amended.
- Installed versions in `pnpm-lock.yaml`: `effect` 4.1.3 (patched; nothing here leans on the patch), `vitest` 5.1.2.
  Read in Effect 4.1.3: `Ref.modify` (an `Effect.sync` that calls `f(current)` and stores its second half, so a step
  run inside it cannot interleave with another fiber); `Predicate.isPromiseLike`; `Effect.isEffect`; `Result.try`;
  `Schema.is`.
- Today's `LedgerTransaction.ts`, `LedgerTransactionSql.ts` and `NodeSqlite.ts`'s `transaction` (BEGIN IMMEDIATE, run,
  COMMIT or ROLLBACK on a throw): the jobs and the rollback, cut from, not imported.

## How others do it

- **SQLite** (from memory): a transaction is `BEGIN`, the statements, then `COMMIT`; a throw in between is `ROLLBACK`.
  `better-sqlite3`'s `db.transaction(fn)` runs a plain synchronous function, rolls back on any throw and rethrows it,
  and refuses an async function's work after its first `await` (its docs warn of exactly this). The step here is that
  shape: a plain function, a throw rolls back.
- **Cloudflare Durable Objects** (from memory, 1779's finding): `ctx.storage.transactionSync(fn)` is the synchronous
  form on a SQLite object; a throw rolls back. 2088 will sit on it.
- **Erlang/OTP** (from memory): Mnesia's `mnesia:transaction(Fun)` answers `{atomic, Result}` or `{aborted, Reason}`, and
  `mnesia:abort(Reason)` is a throw out of the fun. That is D1: a thrown refusal is the abort with its reason.
- **Elm**: no storage of its own; nothing to take.
- **Effect** (read in 4.1.3): `Ref.modify` is one synchronous step, the same guarantee `Effect.sync(step)` over a
  SQLite transaction gives. Effect's `SqlClient.withTransaction` wraps an Effect, which decision 0011 rules out here.
- **KurrentDB** (from memory): no multi-stream transaction; the expected revision is its only guard, which decision 0090
  took for the remote case. A transaction is for code that runs where the Ledger is.

## The shape

### Types

```ts
// kalfa/ledger/src/Ledger.ts, added. A sketch.

/** A stream's head: its newest entry's revision and position, both 0 for a stream with no entry. */
export interface Head {
  readonly revision: Revision
  readonly position: Position
}

/**
 * What a transaction's step may do. Each call answers at once, from the log as the step has left it so far, and works
 * only while the step runs: called after the step returned, it throws.
 */
export interface Transaction {
  readonly read: (stream: string, after: Revision, options?: ReadOptions) => ReadonlyArray<Entry>
  readonly get: (stream: string, id: EntryId) => Option.Option<Entry>
  readonly head: (stream: string) => Head
  readonly append: (stream: string, id: EntryId, entry: NewEntry) => Result.Result<Placed, BadEntry | TooBig | IdReused>
}

// joins the Ledger service:
readonly transaction: <A>(step: (tx: Transaction) => A) => Effect.Effect<A, Refusal | Failure>
```

- `tx.append` takes no options (85%). Inside a step nothing else appends, so the step reads the head itself; an
  expected revision could only ever conflict with the step's own appends. 2085's ticket names exactly these three
  refusals inside a step.
- `Head` is a plain interface, not a schema (80%): a `Transaction` never crosses a wire (decision 0076), and `Placed`
  is an append's answer, not a head.
- `Transaction` is exported from the root through `Ledger.ts`, so 2085's `admit(entry, tx)` names the same type.

### The memory ledger's transaction

```ts
// kalfa/ledger/src/MemoryLedger.ts, added. A sketch.
const transaction = Effect.fn("ledger.transaction")(function* <A>(step: (tx: Transaction) => A) {
  yield* Effect.annotateCurrentSpan(Spans.transactionStart)
  const now = yield* Clock.currentTimeMillis
  const ran = yield* Ref.modify(state, (current) => run(current, step, now, settings))
  // ran: Result<{ answer: A, kept: number }, Refusal | Died>; annotate kept or error.type, then answer, fail or die
})

/** One step on a draft of the state: every call reads and writes the draft; the draft is kept only if the step returns. */
const run = <A>(current: State, step: (tx: Transaction) => A, now: number, settings: Settings)
  : readonly [Result.Result<{ answer: A; kept: number }, Refusal | Died>, State]
```

1. `run` holds `draft = current`, `kept = 0` and `open = true`. Each call of the handle first checks `open`, else throws
   an `Error` naming the call (85%).
2. `tx.append` runs `Checks.check(stream, id, entry, undefined, settings)`, then `place(draft, checked, now)`, the same
   two functions a plain append runs. A refusal is answered as a `Result` and changes nothing. A placed entry moves
   `draft` on and counts in `kept`; a resend answers the first `Placed` and counts nothing. So a resend inside answers
   as it does outside, also of an entry the same step appended. `place`'s conflict branch cannot be reached with no
   expected revision; the build narrows its type with a match that dies there, never with a cast.
3. `tx.read`, `tx.get` and `tx.head` read `draft`, so a step sees its own appends. `read` shares one filter with the
   plain read (the slice of a stream's entries after `after`, kept by `types`) and gives each entry through `toEntry`,
   so a step that changes what it read changes nothing kept. `get` and `head` of a stream name or id the checks refuse
   answer none and `{ 0, 0 }`: nothing can be kept there.
4. The step runs in `Result.try`. Then `open = false`.
   - It returned a `PromiseLike` or an `Effect`: `[died("a transaction's step is synchronous"), current]` (D5).
   - It threw a `Refusal`: `[fail(refusal), current]` (D1).
   - It threw anything else: `[died(thrown), current]`.
   - It returned: `[succeed({ answer, kept }), draft]`.
5. Every append of one transaction takes the one clock reading made before the modify, with the max over the last
   `arrivedAt` that `place` already takes (85%), so `arrivedAt` never goes back across or inside transactions.

The whole step runs inside one `Ref.modify`, so no other append or transaction runs between its first read and its
last append (90%). This is slice 2's change 2, used as it promised.

### Spans

| Span                 | Always                                                                           | On the answer                                                                                                                                                                                                                       |
| -------------------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ledger.transaction` | `messaging.system.name` `kalfa.ledger`, `messaging.operation.name` `transaction` | `messaging.batch.message_count`, the entries the transaction kept (a resend and a refused append count none); on a thrown refusal `error.type` its `_tag`, and the span ends failed with it; on a defect `error.type` `_OTHER` (D3) |

- `tx.append` makes no `ledger.append` span of its own (80%): it is a plain call inside one synchronous step, and a span
  needs an Effect. One span per transaction is what the ticket asks.
- No stream name, id or type goes on the transaction span: one transaction may touch many streams, and a list of them
  is a later choice that loses nothing now (the entries keep them). A body, metadata and a slot never go in.
- The names join `internal/spans.ts` as `transactionStart`, so 2087 and 2088 use the same.

## One value traced: two people found one project at once

1. The log holds 3 entries on other streams. Ada and Ben each run `found` from the opening block at the same time:
   `Effect.all([found("ada"), found("ben")], { concurrency: "unbounded" })`.
2. Ada's fiber enters `ledger.transaction`, reads the clock (`now`), and its `Ref.modify` runs first. `run` makes a draft
   of the state. `tx.head("project/p1/founders")` is `{ revision: 0, position: 0 }`. `tx.append(..., "founder-ada",
   { type: "Founded", body: { person: "ada" } })` passes `check` (stream, id, entry, type, body, metadata `{}`, 55
   bytes, under 2,000,000), and `place` answers `Fresh { revision: 1 }`: the draft gains the entry at revision 1,
   position 4. It answers `Result.succeed(Placed { revision: 1, position: 4 })`; `kept` is 1. The step returns
   `{ founded: true, seen: [] }`. `open` becomes false, and the modify stores the draft.
3. Ada's span gets `messaging.batch.message_count` 1 and ends. The answer is `{ founded: true, seen: [] }`.
4. Ben's modify runs next, on the state Ada's stored. `tx.head` is `{ revision: 1, position: 4 }`, so the step reads the
   stream and returns `{ founded: false, seen: [Ada's entry] }` with no append. The modify stores the draft, which is
   the state as it was. Ben's span says 0 entries kept.
5. Had Ben's step appended a second entry and then thrown `IdReused` taken from a refused `tx.append`, the modify would
   store `current`, Ben's transaction would fail with `IdReused`, his span would end failed with `error.type`
   `IdReused`, and a read after would show only Ada's entry.

## Generators

Every generator is an Effect `Arbitrary` in `kalfa/ledger/src/Ledger.test-support.ts`, beside slice 2's, so the package
needs no fast-check. Each law applies, to each drawn value, one value made for every class it names, so every class is
reached in every run. Where a class reuses a slice 2 class, the law draws that class whole (every case slice 2's
generator makes), not a few of its cases. A class aimed at one guard passes every guard before it.

- `steps`: (a) a step of 0 to 12 calls among `read`, `get`, `head` and `append` over 1 to 4 streams, on a ledger that
  already holds 0 to 30 entries over those streams and others, whose appends mix new ids, ids appended earlier in the
  same step and ids kept before the step; each read call's answer is checked against a model of the log with the step's
  appends so far. (b) the same steps on empty streams, so `head` and `get` answer `{ 0, 0 }` and none. (c) the clock set
  forward, held, and set back with `TestClock.setTime` between transactions.
- `abandoned`: (d) a step that appends 1 to 8 entries and then throws, one step per thrown kind: an `Error`, a value
  that is no error (a string, `undefined`, a plain object), a refusal it makes itself (each of the five `Refusal` tags),
  and the failure of one of its own refused appends.
- `twins`: (e) every case of slice 2's `shapes`, `sizes` and `histories` generators (a bad part of each kind, the
  limit and one byte over, a resend with other metadata and a JSON-equal body, and a reused id), each sent once inside a transaction and once as a plain append on a twin ledger with the same history, so a resend,
  a JSON-equal body, a reused id, a bad part and one byte over the limit each meet both ways.
- `late`: (f) a handle the step keeps in a variable and calls after it returned, once for each of `read`, `get`, `head`
  and `append`; (g) a step that answers a `Promise` (an `async` step that appends before and after its `await`), and
  one that answers an `Effect` that would append.
- `guards`: (h) inside a step, a `read` with an `after` through a cast of `-1`, `1.5`, `NaN` or text, a `types` through
  a cast of `[]` or of a non-text item; a `get` with an id through a cast and a stream name step 1 refuses; a `head` of
  a stream name step 1 refuses.
- `founders`: (i) 2 to 6 callers that each run, at once, a transaction that appends to one stream only if its head
  revision is 0, under its own new id, and return what they saw; on an empty stream and on one that already holds
  1 to 5 entries.
- `outcomes`: (n) transactions that keep 0, 1 and many entries, with resends and refused appends among them, that
  return, that throw a refusal, and that throw an `Error`.
- `secretFlows`: (y) a generated secret text in the body and in a metadata slot of an append inside a transaction that
  is kept, resent, refused as `IdReused`, as `TooBig` and as `BadEntry` for its metadata, and a step that throws that
  refusal. Each is looked for as is, JSON-escaped, base64, base64url and `encodeURIComponent`, with slice 1's `needles`
  and `showsAny`.

No law waits on real time: the clock is `TestClock`.

## Laws

Run caps: every property law runs 100 to 300 runs, in memory, under `it.effect`, as a row says. The tests step reports
any law over 10 s and lowers its runs, never its classes. Laws in `LedgerTest.ts` run through `MemoryLedger.test.ts`'s
calls of `transactions` and `spans`. The ids are new to the package (`T`), so they meet no id of 2086's, which plans in
parallel.

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Kind (lint, type or test?) | Generator                                                                                       | Plant                                                                                                                                                                                                                                                                                                                  | Where                                 |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| D1 (slice 1's law, amended; not doubt D1), the service's calls: `keyof Service` is `"append" \| "read" \| "transaction"`; `transaction`'s parameters are `[step: (tx: Transaction) => A]` and its answer `Effect<A, Refusal \| Failure>`, for a step answering a number, `void`, a union and `never`                                                                                                                                                              | type                       | type                                                                                            | type the answer as `Effect<A, Refusal>`: red; add `options` to `transaction`: red                                                                                                                                                                                                                                      | kalfa/ledger/src/Ledger.types.test.ts |
| T1, the handle: `keyof Transaction` is exactly `"read" \| "get" \| "head" \| "append"` (no `end`, nothing named turn); `read` answers `ReadonlyArray<Entry>`, `get` `Option<Entry>`, `head` `Head` with exactly `revision: Revision` and `position: Position`, and `append` takes three parameters and answers `Result<Placed, BadEntry \| TooBig \| IdReused>`; a plain-text id and a plain-number `after` are no call                                           | type                       | type                                                                                            | add `end` to `Transaction`: red; type `append`'s error as `Refusal`: red; give `append` a fourth `options` parameter: red; type `head` as `Revision`: red                                                                                                                                                              | kalfa/ledger/src/Ledger.types.test.ts |
| T2, a step sees the log and its own appends: every `read`, `get` and `head` inside a step answers what a model of the log holds with the step's appends so far, by revision, oldest first; `head` is the stream's own revision and the log position of its newest entry, `{ 0, 0 }` when empty; the transaction answers what the step returned; after it, a plain read shows exactly the step's new entries, at consecutive positions with none between. 300 runs | test                       | Effect Arbitrary: steps                                                                         | let `read` take the state from before the step, so its own appends are missing: (a) red; give `head` the log's position count: (a) red; answer an empty stream's head with the log head's position: (b) red; look `get` up across every stream: (a) red; take the clock with no max over the last `arrivedAt`: (c) red | kalfa/ledger/src/LedgerTest.ts        |
| T3, all or nothing: a step that appends and then throws keeps none of its appends, whatever it throws; a thrown refusal fails the transaction with that refusal, and anything else thrown dies as a defect holding what was thrown; a later plain append takes the position it would have had if the step had never run. 300 runs                                                                                                                                 | test                       | Effect Arbitrary: abandoned                                                                     | store the draft before looking at the throw: (d) red; fail with `StorageFailed` for a thrown `Error`: (d) red; die on a thrown refusal: (d) red                                                                                                                                                                        | kalfa/ledger/src/LedgerTest.ts        |
| T4, inside answers as outside: each append of (e) inside a transaction answers the same as the plain append on the twin ledger, `Placed` for `Placed` and the same refusal for a refusal, and leaves the same log behind; a refused append inside keeps nothing and the step goes on, and its other appends are kept when it returns. 300 runs                                                                                                                    | test                       | Effect Arbitrary: twins                                                                         | skip `check` inside the step, so a bad id is kept: (e) red; append again on a resend inside: (e) red; throw on a refusal in place of answering it: (e) red                                                                                                                                                             | kalfa/ledger/src/LedgerTest.ts        |
| T5, a step is synchronous and its handle ends with it: each call of (f) made after the step returned throws an `Error` naming the call, and a read after shows nothing it would have added; a step of (g) dies with a defect saying a step is synchronous and keeps none of its appends, those made before its `await` included. 200 runs                                                                                                                         | test                       | Effect Arbitrary: late                                                                          | leave the handle open after the step: (f) red; keep an async step's draft as it stood when the step returned: (g) red                                                                                                                                                                                                  | kalfa/ledger/src/LedgerTest.ts        |
| T6, a read's guards inside a step: each call of (h) with a bad `after` or `types` throws an `Error` naming `after` or `types`, so the transaction dies naming it and keeps nothing; a refused stream name or id reads nothing, `get` answers none and `head` `{ 0, 0 }`; none of them changes a later read. 200 runs                                                                                                                                              | test                       | Effect Arbitrary: guards                                                                        | clamp a bad `after` to 0: (h) red; treat an empty `types` as every type: (h) red; throw on a lone-surrogate stream name in `head`: (h) red                                                                                                                                                                             | kalfa/ledger/src/LedgerTest.ts        |
| T7, two callers found one stream: of (i)'s callers on an empty stream exactly one entry is kept and every other caller's step saw it (its head revision 1, and `get` of the winner's id some); on a stream that holds entries none is kept; a read after shows the winner's entry and no other. 200 runs                                                                                                                                                          | test                       | Effect Arbitrary: founders                                                                      | in the memory ledger, run the step on `Ref.get`, then `Effect.yieldNow`, then `Ref.set`: (i) red, two are kept                                                                                                                                                                                                         | kalfa/ledger/src/LedgerTest.ts        |
| T8, the transaction span: each transaction of (n) ends exactly one span named `ledger.transaction` and no `ledger.append` span, with `messaging.system.name` and `messaging.operation.name` `transaction`, `messaging.batch.message_count` the entries it kept, `error.type` the thrown refusal's `_tag` or `_OTHER` for a defect, and no other `kalfa.ledger.*` or `messaging.*` key; a failed transaction's span ends failed. 300 runs                          | test                       | Effect Arbitrary: outcomes                                                                      | count a resend in `messaging.batch.message_count`: (n) red; set `error.type` on a transaction that returned: (n) red; name the span `ledger.turn`: (n) red; open a `ledger.append` span for each append inside: (n) red                                                                                                | kalfa/ledger/src/LedgerTest.ts        |
| S3 (amended), the tracer off: transactions under `Effect.withTracerEnabled(false)`, beside the appends and reads, leave the tracer held in memory empty, while the same calls with it on make spans (decision 0079). 100 runs                                                                                                                                                                                                                                     | test                       | Effect Arbitrary: outcomes                                                                      | turn tracing on again inside `transaction` with `Effect.withTracerEnabled(true)`: (n) red                                                                                                                                                                                                                              | kalfa/ledger/src/LedgerTest.ts        |
| T9, [secrets] a transaction holds no body or metadata: for every flow of (y), no span name, attribute, event or failure text as the tracer keeps it, no log line, and no text of the transaction's refusal (`Cause.pretty` of the exit, `String`, `JSON.stringify`, `Inspectable.format`, every text reachable from its own properties) holds the secret in any form. 300 runs                                                                                    | test                       | Effect Arbitrary: secretFlows                                                                   | annotate the transaction span with the kept entries' bodies: (y) red; `Effect.logDebug` the step's refused entry: (y) red                                                                                                                                                                                              | kalfa/ledger/src/LedgerTest.ts        |
| M1 (amended), the memory ledger itself: it also passes `transactions`                                                                                                                                                                                                                                                                                                                                                                                             | test                       | scenario: one call of `transactions` on the memory ledger; the suite carries the generated laws | make the memory ledger's `transaction` keep nothing when the step returns: red through this call (T2)                                                                                                                                                                                                                  | kalfa/ledger/src/MemoryLedger.test.ts |

No law here needs the real machine. Every law runs on the memory ledger on every pull request; 2087 and 2088 bring their
own `.integration.` files and run `transactions` there.

### Each acceptance criterion and its law

| Ticket's criterion                                                                                                                                             | Laws       |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| `transaction(step)` answers what the step returns, or fails with a `Refusal` or a `Failure`                                                                    | D1, T2, T3 |
| inside: `read`, `get(stream, id)`, `head(stream)` with revision and position, `append` giving a `Result`; no separate newest-position call; nothing named turn | T1, T2     |
| one handle, the `Transaction` type, the same an admission gets in 2085                                                                                         | T1         |
| the step is synchronous; a call after the step returned does not reach the ledger                                                                              | T5         |
| a step that throws keeps none of its appends                                                                                                                   | T3         |
| two callers that append only if empty: exactly one kept, the other's step sees it                                                                              | T7         |
| a resend inside answers as it does outside                                                                                                                     | T4         |
| one `ledger.transaction` span per transaction, by 2082's rules                                                                                                 | T8, S3, T9 |
| the laws are in `/test`, and the memory ledger passes them                                                                                                     | M1         |

## Is this a setting?

- Nothing new is. The size limit inside a step is the layer's `limits.bytes`, as outside: a step cannot keep what a
  plain append would refuse.
- The step's shape (synchronous, a throw gives up): no, it is decision 0011 and the owner's answer on 1899.
- A time limit on a step: no. A synchronous step cannot be cut off in memory, and on Cloudflare the platform's own
  30-second reset is the limit (1899's answer). Not recorded as a setting, since nothing could enforce it here.
- The suite's runs and timeout: yes, already, as `SuiteOptions`.

## What fact is lost if it is not recorded now

- **That a set of entries landed as one.** Only the span holds it (`messaging.batch.message_count`, in a span whose
  trace an entry's trace slot links to after 2084 and Telemetry). The entries keep consecutive positions, which a later
  reader cannot tell apart from two quick appends. A transaction id on each entry would keep it, but no ticket asks for
  one and it would be a field every provider stores; this plan does not add it, and says so here.
- **A transaction that gave up.** Only its span, as for a refused append: the log promised nothing here.

## Files

| File                                    | Owner | Product lines expected | Change                                                                                                                                                                  |
| --------------------------------------- | ----- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| kalfa/ledger/src/Ledger.ts              | build | 30                     | `Head`, `Transaction`, and `transaction` on the service, with their docs                                                                                                |
| kalfa/ledger/src/MemoryLedger.ts        | build | 85                     | `transaction`, `run` and the handle; the read's filter shared by `read` and `tx.read`; `Ledger.of` gains `transaction`                                                  |
| kalfa/ledger/src/internal/spans.ts      | build | 8                      | `transactionStart`, and `_OTHER` as a named value                                                                                                                       |
| kalfa/ledger/README.md                  | build | docs                   | a section on the transaction: the handle, giving up by a throw, synchronous only, the span; the memory ledger's paragraph and the `/test` paragraph name `transactions` |
| kalfa/ledger/src/LedgerTest.ts          | tests | tests                  | new export `transactions` with T2 to T7; T8 and T9 join `spans`; S3 amended                                                                                             |
| kalfa/ledger/src/Ledger.test-support.ts | tests | tests                  | the generators of `## Generators` and a model of the log with a step's appends                                                                                          |
| kalfa/ledger/src/Ledger.types.test.ts   | tests | tests                  | D1 amended, T1                                                                                                                                                          |
| kalfa/ledger/src/MemoryLedger.test.ts   | tests | tests                  | M1 amended: the memory ledger runs `transactions`                                                                                                                       |
| oxlint-plugins/law-ids.ts               | tests | tests                  | no change: the tests step runs it once its laws are named                                                                                                               |
| .oxlintrc.json                          | tests | tests                  | no change: the ledger's overrides already cover every file named here                                                                                                   |
| pnpm-lock.yaml                          | tests | tests                  | no change: no package is added                                                                                                                                          |

No new file, so no lint row changes: L1 already holds every file named here. No manifest, lockfile or `.oxlintrc.json`
change. No glossary change: transaction and head are already Ledger's words, and `Transaction`, `Head`, `step`,
`transactions` and `run` are code names for them.

### Sequencing with 2086

2086 (wait, streams, `RemoteLedger`) plans in parallel on `fabrikalfa/kalfa-ledger-2086`. Both will touch
`kalfa/ledger/src/Ledger.ts` (the service's calls), `kalfa/ledger/src/MemoryLedger.ts` (`Ledger.of`, the state),
`kalfa/ledger/src/internal/spans.ts`, `kalfa/ledger/README.md`, `kalfa/ledger/src/LedgerTest.ts`,
`kalfa/ledger/src/Ledger.test-support.ts`, `kalfa/ledger/src/Ledger.types.test.ts` (D1's `keyof Service` line, which
both amend) and `kalfa/ledger/src/MemoryLedger.test.ts`. Lean: land 2083 first, since 2084 and 2085 wait on it and
nothing waits on 2086 but 2090; 2086 then rebases, and its `RemoteLedger` is `Omit<Ledger["Service"], "transaction">`
or its own interface without it (80%). The conflicts are line-level, not design-level: no law id is shared (`T` here).

## Existing tools

- `transaction` and `run` in `kalfa/ledger/src/MemoryLedger.ts` (an existing file): searched slice 2's `place` and
  `toEntry` (used unchanged), `Checks.check` (used with no options), Effect's `Ref.modify` (used: the whole step in one),
  `Effect.fn` (used for the span; if it drops `A`, the build writes `Effect.withSpan("ledger.transaction")` on a plain
  generic function), and today's `NodeSqlite.ts` `transaction` (the run-commit-or-roll-back shape, followed, not
  imported). Found nothing that runs a plain function on a draft of a `Ref`; `Ref.modify` with a local draft is it.
- The shared read filter in `MemoryLedger.ts`: searched the plain `read`'s `take` (its slice and type filter, moved into
  one function both call).
- The async guard: searched Effect 4.1.3's `Predicate.isPromiseLike` and `Effect.isEffect` (both used).
- `Head` and `Transaction` in `kalfa/ledger/src/Ledger.ts`: searched `Placed` (an append's answer, a tagged class;
  not a head) and today's `LedgerTurn` (the four calls and `end`, which the ticket folds into `head`).
- `transactionStart` in `kalfa/ledger/src/internal/spans.ts`: searched slice 2's `appendStart` and `readStart`
  (followed).

## Calls taken

- One pull request (90%): about 123 product lines, and a transaction is only useful with its laws.
- The whole step inside one `Ref.modify`, on a draft (90%): slice 2's change 2 chose the state for this.
- `tx.append` takes no options and carries three refusals (85%): 2085's ticket.
- A handle called after its step throws an `Error` naming the call (85%): today's `LedgerTurn` does, and a throw is
  the only loud answer a plain function has.
- One clock reading per transaction (85%).
- `Head` as a plain interface (80%); no `ledger.append` span inside a step (80%); the batch count counts only new
  entries (80%).
- 2083 lands before 2086 (80%).
- The six doubts at the top: 75%, 70%, 70%, 75%, 75%, 75%.

## Validation

- The tests step runs its changed files by path, then `pnpm format`, `pnpm lint` and `node oxlint-plugins/law-ids.ts`.
- The build runs the same narrow files, `pnpm format` and `pnpm lint`. The lead runs the changed tests and the
  typecheck once at the end, outside any box; CI runs the rest.

## Size

1. The transaction, in memory, with its laws: 123 lines (`MemoryLedger.ts` 85, `Ledger.ts` 30, `internal/spans.ts` 8),
   plus the README, `LedgerTest.ts` and the test support.

About 3 agent hours, 75% sure. The doubt is T7 and T5 through a `Subject` (a race and an async step), which may be sent
back once. Budget basis, at the list prices of the Opus model the pipeline runs: about $12 for the tests step, $8 for
the build, $6 for the review, and one likely send-back at about $10, priced from slice 2's actual run.

Estimate: 4 steps, $36

## New names

- `transaction` (the service call), `Transaction` (the handle) and `Head`: Ledger's glossary words, given as code.
- `step`: the plain function a transaction runs, decision 0011's word.
- `transactions` (`LedgerTest.ts`): the law suite of a transaction, beside `suite` and `spans`.
- `run`, `draft`, `transactionStart`: code names, internal.
- `_OTHER` as an `error.type` value: OpenTelemetry's.

## Records

- `kalfa/ledger/README.md` records the transaction: the handle, a step that gives up by a throw, synchronous only, the
  head of an empty stream, and its span.
- No decision record: the step's shape is decision 0011 and 1899's answer, and the rest picks how the code does what
  1764's resolution says.
- No glossary change (the files table says why).

## What this cannot tell us

- Nothing here was built or type-checked. The OpenTelemetry error registry was not fetched this round (D3).
- Whether T7 means much on a single-threaded memory ledger beyond its plant: it proves the step and the keep are one
  step in memory. The real proof is the same law on 2087's SQLite and 2088's object.
- Answered in the review's fix round: a step that calls `Effect.runSync(ledger.append(...))` inside itself did break
  the draft (the inner append answered `Placed`, and the outer keep wrote over it). Now a plain `append` or `transaction`
  made while a step runs dies saying a step may not call the ledger, the transaction around it dies keeping nothing, and
  T10 in `transactions` holds it for 2087 and 2088 too. No type stops the call; the guard is on every plain append and
  transaction, as this bullet said it would need.
- Whether a defect a step throws holds a body: that text is the caller's, and the ledger keeps it as Effect does.
- Whether 2085's admissions fit D1's throw path: its plan says.

## Open questions

None.

Every doubt above picks how the code does what 1764's resolution, the answers on 1899 and decisions 0011, 0076, 0078
and 0090 already say, so the lead's read and the review settle them, and none goes to the owner.

## Findings

None new. Slice 2's finding (the tracer held in memory copied package by package) still holds; this plan adds no copy.
