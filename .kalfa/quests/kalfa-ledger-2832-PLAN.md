Plancheck-Version: 3

# Plan: a Ledger read takes its stream page by page (ticket 2832)

This is the kalfa packages (`kalfa/`), in `kalfa/ledger` only. It is neither `next/` nor today's version. Today's
referee in `next/packages/libfabrika/src/ledger/` is read as prior art and not changed. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2832, found in the plan of
https://github.com/kamp-us/tea-fabrika/issues/2088 (`.kalfa/quests/kalfa-ledger-2088-PLAN.md`, D3 and its Findings).

Today both providers read a stream with one `SELECT` with no `LIMIT` (`kalfa/ledger/src/SqliteLedger.ts`, `ENTRIES`),
and the core holds the whole list before it gives the first entry (`kalfa/ledger/src/internal/provider.ts`, `take` and
`slice`). On Cloudflare the Ledger object has 128 MB, so one read of about fifty 2 MB entries can reset it for every
caller.

After this pull request a read pulls one page at a time from storage, and only when its caller pulls. The public read
does not change: `RemoteLedger.read(stream, after, options?)` still answers `Stream<Entry, EmptyTypes | Failure>`,
`ReadOptions` is the same, and the stub's wire (`src/cloudflare/internal/wire.ts`) is the same. No public shape
changes, so nothing here waits on the owner.

```ts
// The whole idea, a sketch. Calls named here were read in effect 4.1.3; nothing was type-checked.
const read = (stream, after, options) =>
  Stream.unwrap(checked(stream, after, options)) // the guards and EmptyTypes, as today
    .pipe(Stream.withSpan("ledger.read", { attributes: Spans.readStart })); // one span, for the stream's whole life

// inside `checked`, once the guards pass:
Stream.paginate(start(after), (cursor) =>
  look(book, (draft) => {
    const head = cursor.head ?? draft.head(stream).revision; // the head is read once, with the first page
    const count = Math.min(size, head - cursor.at); // never past that head
    const rows = count > 0 ? draft.entries(stream, cursor.at, count) : [];
    return [
      kept(rows, types),
      rows.length === 0 || last(rows) >= head ? Option.none() : Option.some(next(rows, head)),
    ];
  }),
);
```

Words: `kalfa/ledger/GLOSSARY.md` (log, stream, entry, revision, head, read, step, database, Ledger object, stub). One
new word, **page**, below.

## Doubts, at the top

- **D1, how big a page is (70%).** A page holds at most `floor(4,000,000 / limits.bytes)` entries, at least 1 and at
  most 256. At the default limit of 2,000,000 bytes that is 2 entries, about 4 MB of counted text. The 4 MB is a guess:
  each entry lives in memory a few times while it passes (the row's text, the parsed body, the wire's encoded line),
  so one page in flight may cost 10 to 20 MB, and several reads can run at once in one object. Nothing measured the
  real cost on workerd. The 256 is today's referee's `PAGE` (`next/packages/libfabrika/src/Rev.ts:16`). If the lead
  wants a measured number first, a heap probe on workerd is its own ticket; the constant is one line to change.

Every other call below is over 80%.

## Searched first

- `rg -il "page|paging|paginat"`, `rg -il "snapshot|catch-up|backpressure"` and `rg -il "read.*head"` over
  `.kalfa/decisions .kalfa/glossary .kalfa/patterns .kalfa/runbooks`. Hits read: 0080 (paging a person, another
  meaning), 0076 (the far read is a `RemoteLedger`; "a read check through Permissions" only), 0014 (the ledger seals,
  never shards), `durable-objects-sleep.md`, `settings.md` (a `next/` setting is declared once; not used here, see "Is
  this a setting?"), and `effect-reach-for-what-ships.md`, which names `Stream.paginate` as the way to give a paged read
  as a stream (its row "A paged read as a stream").
- The plans before this one: `kalfa-ledger-2088-PLAN.md` (D3, Findings), `ledger-sqlite-PLAN.md` (2087, D2 deferred
  paging), `kalfa-ledger-append-PLAN.md` ("the memory read takes its entries at the call", 75%), and
  `runner-speed-2753-PLAN.md` (Findings 2 and its question 1: a caller-given bound on a read changes the contract that
  crosses the wire; out of scope here, as the brief says).
- The code, on main at 6f30805: `kalfa/ledger/src/{Ledger,MemoryLedger,SqliteLedger,Settings}.ts`,
  `src/internal/{provider,spans,checks}.ts`, `src/cloudflare/{LedgerObject,Stub}.ts`,
  `src/cloudflare/internal/{storage,wire}.ts`, `src/laws/{common,suite,spans,streams}.ts`,
  `src/SqliteLedger{,.failures}.test.ts`, `src/cloudflare/Laws.integration.test.ts`, and the one user outside the
  package whose law reads `ledger.read` spans, `kalfa/secrets/src/LedgerSlots.test.ts` (L7, the read span's parent).
- The installed packages: effect 4.1.3 (`Stream.paginate` at `Stream.ts:1573`, `Stream.withSpan` at `:18889` over
  `Channel.withSpan`, which provides the span as `ParentSpan` to every pull, and `Stream.toReadableStreamWith`, which
  pulls one chunk per `pull` behind a latch), alchemy 2.0.0-beta.85 (`src/Rpc.ts:295`, `toRpcStream`: a `Stream` answer
  crosses an object call as a JSON-lines `ReadableStream` made by `Stream.toReadableStream`), and
  @alchemy.run/cloudflare 2.0.0-beta.85 (`src/Workers/DurableObjectBridge.ts`: a method that answers a `Stream` is
  handed to `handleRpcExit`, so the Ledger object's read is pulled as the caller reads it).

## How others do it

- **Erlang/OTP reads a log in chunks with a continuation.** `disk_log:chunk/2,3` reads an append-only log a chunk at a
  time and hands back a continuation for the next one, until `eof`
  (https://www.erlang.org/doc/apps/kernel/disk_log.html). `ets:select/3` takes a `Limit` and answers
  `{Matches, Continuation}` (https://www.erlang.org/doc/apps/stdlib/ets.html). Our cursor is that continuation, and
  `Stream.paginate` drives it.
- **Effect ships the paged stream.** `Stream.paginate(s, f)` calls `f` only when the stream is pulled, and each call
  answers a page and maybe the next state. Today's referee does exactly this
  (`next/packages/libfabrika/src/ledger/internal/ledgerPages.ts`, `PAGE = 256`, "a short page is the last").
- **SQL pages by key, not by offset.** `WHERE revision > ? ORDER BY revision LIMIT ?` uses the `UNIQUE (stream,
  revision)` index and costs the same on every page; `OFFSET` rescans what it skips
  (https://www.sqlite.org/lang_select.html#limitoffset). Today's referee pages the same way
  (`ledgerStore.ts:393`).
- **Where a paged read stops.** A Kafka fetch answers records only up to the high watermark it saw, and a consumer
  bounds a poll with `max.poll.records` (https://kafka.apache.org/documentation/#consumerconfigs_max.poll.records). A
  database cursor gives one snapshot, which needs a transaction held open across pages. Our log is append-only and a
  stream's revisions run 1 to n with no gap (law A2), so "every entry up to the head seen first" is that same snapshot
  with no transaction held open. That is the call below.

## The shape

### The page size (`src/internal/pages.ts`, new)

```ts
// A sketch.
/** The most counted bytes one page may hold, by the limit: two rows at the platform's row limit. A guess (D1). */
export const PAGE_BYTES = 4_000_000;

/** The most entries one page holds, whatever the limit: today's referee's PAGE. */
export const PAGE_MOST = 256;

/** How many entries one page of a read holds under these settings: at least 1, at most PAGE_MOST. */
export const pageSize = (settings: Settings): number =>
  Math.min(PAGE_MOST, Math.max(1, Math.floor(PAGE_BYTES / settings.limits.bytes)));
```

| `limits.bytes`                               | page size |
| -------------------------------------------- | --------- |
| 2,000,000 (the default, `ROW_LIMIT`)         | 2         |
| 500,000                                      | 8         |
| 15,625 or less                               | 256       |
| above 4,000,000 (memory and SQLite allow it) | 1         |

`make` computes it once from the settings it already has (`provider.ts`, `make(book, settings, rules)`).

**Is this a setting?** No. A new key would change `Settings`, a public shape, and the brief rules that out. The size
follows from the setting that already says how big an entry may be, so an app that keeps small entries gets big pages
with nothing to set. Kafka and EventStoreDB let the caller choose a count; that is the caller-given bound, a separate
owner call (`runner-speed-2753-PLAN.md`, question 1).

### The Draft call (`src/internal/provider.ts`)

```ts
// A sketch: only `entries` changes.
export interface Draft {
  /** At most `count` of the stream's entries after a revision, oldest first, read back. `count` is 1 or more. */
  readonly entries: (stream: string, after: Revision, count: number) => ReadonlyArray<Entry>;
  // get, head, last, keep, names: unchanged
}
```

`count` stays a plain number: the core is its only caller, and it never asks for 0. `Watch.entries` passes it on.

- **SQLite** (`SqliteLedger.ts`): `ENTRIES` gains `LIMIT ?`, and the draft binds `[stream, after, count]`. The
  Ledger object runs this same draft on the object's SQLite (`cloudflare/internal/storage.ts`), so it pages too, with
  no change in `src/cloudflare/`.
- **Memory** (`MemoryLedger.ts`): `heldBy(stream).entries.slice(after, after + count).map(toEntry)`. The state already
  holds every entry; the page bounds the copies a read parses.

### The read (`src/internal/provider.ts`, `take` becomes `read`)

```ts
// A sketch.
/** Where a read stands: the last revision it took from storage, and the head it stops at once it has one. */
type Cursor =
  | { readonly _tag: "Start"; readonly at: Revision }
  | { readonly _tag: "Next"; readonly at: Revision; readonly head: Revision };

/** One page, on the draft: the head is read once, with the first page, in the same look. */
const page = (draft: Draft, stream: string, cursor: Cursor, size: number) => {
  const head = cursor._tag === "Start" ? draft.head(stream).revision : cursor.head;
  const count = Math.min(size, head - cursor.at);
  const rows = count > 0 ? draft.entries(stream, cursor.at, count) : [];
  const at = rows.at(-1)?.revision;
  // The read ends at the head it saw first, or on a page that gave nothing (a row removed outside the ledger).
  const next =
    at === undefined || at >= head
      ? Option.none()
      : Option.some({ _tag: "Next", at, head } as const);
  return { rows, next };
};
```

- `read(stream, after, options)` is `Stream.unwrap` of the guards, then `Stream.withSpan("ledger.read", ...)` around
  the whole stream. The guards are today's, in today's order, with today's texts: `after` (a defect), the destination
  when the name is one an append takes, the types and `EmptyTypes`.
- A stream name no append would take gives `Stream.empty`, with `messaging.batch.message_count` 0, as today.
- Otherwise `Stream.paginate({ _tag: "Start", at: after }, ...)`: each pull is one `look`. The core keeps the rows whose
  type is asked for (the filter that `slice` holds today), adds them to a running count, sets
  `messaging.batch.message_count` to it on the span, and gives the page. A page whose rows all have other types gives
  nothing, and `paginate` pulls the next one at once. The cursor moves by the last row taken from storage, never by the
  last entry given, so such a page still moves it.
- A storage failure on any page fails the stream with that `Failure`, after the entries already given. `annotated`
  sets `error.type`, under the read's span. The wire already carries "entries, then a failure line"
  (`wire.ts`, `Line`), and the stub already ends a read that way.

**What a read promises (the consistency call, 90%).** Each page is a separate look, and appends may land between
them. A read gives exactly the entries the stream held at its first look, after `after`, of the types asked for,
oldest first, once. It stops at the head it saw first: an entry appended while it runs is not in it, so a reader that
wants it reads again from the last revision it got, as it does today. This keeps today's promise word for word: one
`SELECT` gave the stream at one moment, and README says the names of a list are taken when it runs "as a read takes
its entries". It holds because the log is append-only and revisions have no gap: what was at or under the head never
changes. Following the head instead would let a fast writer keep a read open forever, and would make what a read gives
depend on how fast its caller pulls.

**The span (90%).** A read ends exactly one span named `ledger.read`, whatever its page count. No page has a span of
its own. The span lasts the stream's life, as the stub's read span already does (`Stub.ts`, `tracedStream`), and holds
the count of entries the read gave. Today's span ended before the first entry was pulled. A read whose caller stops
early (`Stream.take`) still ends its one span, not failed, and its count is the entries of the pages it pulled. The
parent stays the caller's span: `kalfa/secrets` L7 reads it and should stay green.

**A step's read (`Transaction.read`) does not change for its caller.** It answers a whole array, so it takes the rest
of the stream in one call: `draft.entries(stream, after, head - after)` when that is above 0, else nothing. One query,
as today. Its memory is out of scope (Findings 1).

### What does not change

`Ledger.ts` (the public read, `ReadOptions`, `Transaction`), `Settings.ts`, `cloudflare/internal/wire.ts`,
`cloudflare/Stub.ts`, `cloudflare/LedgerObject.ts`, `cloudflare/internal/storage.ts`, and `Database` in
`SqliteLedger.ts`. The caller side of the stub reads a `ReadableStream` that the object fills one chunk per pull
(`Stream.toReadableStreamWith`, effect 4.1.3), so a page on the object is pulled only as the caller reads.

## One value traced: a read of five entries while a sixth lands

Default settings, so the page size is 2. `ci/requests` holds revisions 1 to 5, all of type `Requested`. A caller runs
`ledger.read("ci/requests", 0)` and pulls entry by entry.

1. The stream starts: the span `ledger.read` opens with the system, `read` and `receive`; the guards pass; the span
   gets the destination `ci/requests` and `kalfa.ledger.after` 0.
2. Pull 1, one look: the head is 5; count `min(2, 5 - 0)` is 2; SQLite runs `... revision > 0 ORDER BY revision
   LIMIT 2` and answers revisions 1 and 2. The span's count is 2. The cursor is `Next { at: 2, head: 5 }`.
3. Another caller appends revision 6.
4. Pull 2, one look: count `min(2, 5 - 2)` is 2; revisions 3 and 4; count 4; cursor `Next { at: 4, head: 5 }`.
5. Pull 3, one look: count `min(2, 5 - 4)` is 1; revision 5; count 5; `5 >= 5`, so no next state.
6. The stream ends; the span ends with `messaging.batch.message_count` 5. Revision 6 is not in the read. At no time did
   the core hold more than two entries.

On the Ledger object the same five steps run inside the object, and each page's entries go out as wire lines while the
caller reads them.

## Generators

All in a new `src/laws/pages.ts`, since `Ledger.test-support.ts` is over the file cap and may not grow. `p` is the
page size under the law's settings, from `pageSize`.

- **(a) a stream's length, by pages.** 0; 1 to `p - 1`; exactly `p`; `p + 1`; `k * p` and `k * p + 1` for `k` of 2 or 3.
- **(b) where the read starts.** `after` of 0; inside the first page; exactly on a page's end (`p`); the head minus
  1; the head; past the head.
- **(c) the types asked for.** None; a type every entry has; a type that a whole page in the middle lacks (entries
  `p + 1` to `2p` are of another type); a type no entry has.
- **(d) two page sizes.** `limits.bytes` of 2,000,000 (`p` 2) and 500,000 (`p` 8). Both are at or under the
  platform's row limit, so the laws run on workerd too.
- **(e) limits around the page bound.** For `pageSize` alone: 1; `PAGE_BYTES / PAGE_MOST` and one above it;
  2,000,000; `PAGE_BYTES` and one above it; `Number.MAX_SAFE_INTEGER`.
- **(f) an append between pages.** A stream of `p + 1` entries; the law pulls the first page, appends one entry, then
  pulls the rest.
- **(g) a read stopped early.** A stream of (a)'s lengths above `p`, read with `Stream.take(1)`.
- **(h) rows removed outside the ledger, SQLite only.** Through the database port, between the first page and the
  rest: every row after the first page (the tail), and one row in the middle (a gap).

## Laws

All are tests with generated inputs from the lists above. None is host-only. `L1` and `L2` run inside `suite`, so every
runner that calls `suite` gets them with no change: memory, both SQLite drivers, the Ledger object on the stand-in
storage (`Object.test.ts`), the stub over its channel (`Stub.test.ts`) and the stub inside workerd
(`Laws.integration.test.ts`, C2, which runs in the lead's proof run and main's full run). `L3` runs inside `spans` and
`L4` inside `transactions`, on the providers that run those today.

| Law | What it says                                                                                                                                                                                                             | Kind                   | Plant (the wrong product rule that turns it red)                                                                                                                                                                                                                                                                                                                                      |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L1  | A read gives exactly `wanted(...)`: every entry after `after` of the types asked for, oldest first, each once, over (a) x (b) x (c) x (d).                                                                               | test, generated        | Move the cursor by the last entry given, not the last row taken, so a page with no matching type is read again forever (c); stop after the first page (a, `p + 1`); end on the first page shorter than `p` before the filter, counted after it (a, c); bind `after + 1` in `ENTRIES` (b, an `after` inside a page); slice the memory ledger's page as `slice(after + 1, ...)` (a, d). |
| L2  | An entry appended between two pages of a read is not in it: the read gives revisions 1 to `p + 1`, never `p + 2`.                                                                                                        | test, generated (f)    | Read the head on every page; end on a short page with no head bound. Both give `p + 2` on memory and SQLite. Through the stub the caller side may pull ahead, so there the law may stay green under the plant; it must still hold.                                                                                                                                                    |
| L3  | Each read ends exactly one `ledger.read` span, whatever its page count; run to its end, its count is the entries it gave (a, c); stopped after one entry (g), it ends one span, not failed, with a count of at most `p`. | test, generated        | Collect every page before giving the first (the count is the whole stream, above `p`); give each page its own `Effect.fn("ledger.read")` (more than one span); set the count from the last page alone (a); keep today's `Effect.fn` span that ends before the stream is pulled (the count is 0).                                                                                      |
| L4  | A step's `tx.read` of a stream longer than one page gives the whole rest of it, its own appends included.                                                                                                                | test, generated (a, b) | Pass the page size as `count` in the step's read (only the first page).                                                                                                                                                                                                                                                                                                               |
| L5  | `pageSize` is at least 1, at most `PAGE_MOST`, and `pageSize * limits.bytes <= PAGE_BYTES` whenever it is above 1, over (e).                                                                                             | test, generated        | Drop the `Math.max(1, ...)` (a limit above `PAGE_BYTES` gives 0, and every read gives nothing); drop the cap (a limit of 1 gives 4,000,000).                                                                                                                                                                                                                                          |
| Q14 | On both SQLite drivers, no `run` during a read answers more rows than `p`, over (a) x (d). A counting port wraps `db.port`.                                                                                              | test, generated        | `ENTRIES` with no `LIMIT`, sliced to `count` in the draft. No law that reads answers can see this one: only the port sees the rows.                                                                                                                                                                                                                                                   |
| Q15 | On both drivers, a read whose rows are removed between pages (h) ends, with the entries still there, each once, in order.                                                                                                | test, generated (h)    | End only when the cursor reaches the head: the tail case pulls empty pages forever and the law times out; move by `at + count`: the gap case repeats a row.                                                                                                                                                                                                                           |

Laws that already hold and must stay green with no edit: S2 (one span per read, its count), S3 (no span with the tracer
off), Q5 and Q12 (a storage failure on a read; their fault points are counted per operation, so a read's second
statement is reached on its own), Q6 (a bad row fails a read with `BadRow`), the stub's S7 (its read span lasts the
stream), and `kalfa/secrets` L7. If S2's drawn streams never reach a second page, L3 covers that.

### Each acceptance criterion and its law

- "A read holds at most one page of entries in memory at a time, on every provider": L3's stopped read (the core
  pulled one page), Q14 (SQLite takes one page from the database, the Ledger object included, since it runs the same
  draft), and L1 on memory with the slice plant.
- "The read laws pass unchanged; the span count of a read is stated in the laws": every read law above passes with no
  edit; L3 states one span per read, whatever its page count.
- "A law shows a stream larger than one page reads back whole and in order": L1, on every provider, on workerd too.

## Files

| File                                                                                                                                                               | Change                                                                                                                                                      | Product lines expected |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `kalfa/ledger/src/internal/pages.ts`                                                                                                                               | new: `PAGE_BYTES`, `PAGE_MOST`, `pageSize`                                                                                                                  | 25                     |
| `kalfa/ledger/src/internal/provider.ts`                                                                                                                            | `Draft.entries` takes `count`; `Watch`; `Cursor` and `page`; `take` becomes a paged `read` under `Stream.withSpan`; the step's read asks for `head - after` | about +45, -20         |
| `kalfa/ledger/src/SqliteLedger.ts`                                                                                                                                 | `ENTRIES` with `LIMIT ?`; the draft binds `count`                                                                                                           | 2                      |
| `kalfa/ledger/src/MemoryLedger.ts`                                                                                                                                 | the slice takes `count`                                                                                                                                     | 1                      |
| `kalfa/ledger/src/laws/pages.ts`                                                                                                                                   | new: generators (a) to (g); L1 and L2 (`readPages`), L3 (`readPageSpans`), L4 (`stepPages`)                                                                 | tests only, about 300  |
| `kalfa/ledger/src/laws/{suite,spans,transactions}.ts`                                                                                                              | each calls its page laws at the end of its group                                                                                                            | tests only, 3 each     |
| `kalfa/ledger/src/internal/pages.test.ts`                                                                                                                          | new: L5                                                                                                                                                     | tests only, about 40   |
| `kalfa/ledger/src/SqliteLedger.test.ts`                                                                                                                            | Q14 and Q15, (h); its header names them                                                                                                                     | tests only, about 110  |
| `kalfa/ledger/src/{MemoryLedger,SqliteLedger.node,SqliteLedger.better}.test.ts`, `src/cloudflare/{Object,Stub}.test.ts`, `src/cloudflare/Laws.integration.test.ts` | header comments that list the laws each suite carries add L1 to L4 where they list them                                                                     | comments               |
| `kalfa/ledger/README.md`                                                                                                                                           | the `read` bullet: pages, the head seen first, a failure after entries                                                                                      | prose                  |
| `kalfa/ledger/GLOSSARY.md`                                                                                                                                         | **Page**                                                                                                                                                    | prose                  |

No file in `src/cloudflare/` changes but comments. `Ledger.test-support.ts` does not grow.

## Size

1. **One slice: paged reads.** `pages.ts`, the Draft change in both providers, the paged read and its span, the step's
   read, L1 to L5, Q14 and Q15, the README and glossary lines. About 75 product lines and 450 test lines, about 3 agent
   hours. It lands whole: the Draft change and the read change cannot land apart, since the core is the Draft's only
   caller.

Then the end checks from `AGENTS.md`: `pnpm format`, `pnpm lint`,
`nice -n 15 pnpm exec turbo run test typecheck --affected` (it reaches `kalfa/secrets`), `pnpm check`. The lead's
proof run takes `pnpm --filter @kalfa/ledger test:integration`, which runs L1 and L2 on workerd.

## New names

For `kalfa/ledger/GLOSSARY.md`, under "New names":

**Page**:
The most entries a read takes from storage at once. A read takes one page each time its caller pulls, and stops at the
head it saw with its first page; its size follows from the entry size limit.
_Avoid_: Batch (OpenTelemetry's `messaging.batch.message_count` counts the whole read), chunk (Effect's word for what a
stream pulls), window, slice

## Calls taken

- **The size follows from `limits.bytes`, with a floor of 1 and a cap of 256 (70%, D1).** A fixed count either breaks
  the 128 MB bound for big entries (256 x 2 MB) or wastes looks for small ones. A new setting changes a public shape.
- **A read stops at the head of its first look (90%).** Keeps today's promise; append-only makes it a snapshot.
- **One span per read, for the stream's life, counting what it gave (90%).** The stub's read span already does this
  (`Stub.ts`); a span per page would change every span law and tell nothing a count does not.
- **Page by revision, filter types in the core (85%).** One filter for every provider, as `slice` does today. Pushing
  `type IN (...)` into SQL would put the rule in two places and give the memory ledger a different page.
- **End on an empty page (90%).** Only rows removed outside the ledger reach it, and without it a read pulls empty pages
  forever.
- **No new export on `@kalfa/ledger/test`.** The page laws ride in `suite`, `spans` and `transactions`, so every runner,
  workerd's included, gets them unchanged.

## What this cannot tell us

- What one page really costs in the Ledger object's memory. No law measures the heap; Q14 and L3 show how many entries
  the code holds, not how many bytes the isolate spends on them. `PAGE_BYTES` is a guess (D1).
- How many pages the object call queues between the object and its caller. Effect's `toReadableStreamWith` fills one
  chunk per pull, but the platform's own transport may buffer more lines; L2 through workerd cannot tell.
- Whether several reads at once fit. Each read holds one page, so `n` reads hold `n` pages. Nothing bounds `n`.

## Open questions

None for the owner. No public shape changes, and the size is a "how" under the ticket's own criterion.

For the lead:

1. `PAGE_BYTES` 4 MB (2 entries at the default limit), no heap probe first? Lean: yes, 70%.
2. L4 (a step's long read) is a small step out of the brief's scope, to hold the step's read whole after the Draft
   change. Keep? Lean: yes.

## Findings

1. **A step's read still takes the whole rest of a stream.** `Transaction.read` answers an array, so a step that reads a
   big stream holds all of it, inside the one SQLite transaction that blocks every other call. Proof:
   `kalfa/ledger/src/internal/provider.ts`, the handle's `read` over `slice`, and `README.md`, "A transaction" (`tx.read`
   gives "a plain list of entries"). Bounding it changes the public `Transaction` shape: an owner call, not here.
2. **A list of streams takes every name in one query.** `NAMES` in `kalfa/ledger/src/SqliteLedger.ts` has no `LIMIT`,
   and the core gives `Stream.fromIterable` of the whole list (`provider.ts`, `list`). Names are short, so the risk is
   far smaller than a read's, but a log of many streams holds them all at once.
3. **Today's referee bounds a page by count alone.** `PAGE = 256` (`next/packages/libfabrika/src/Rev.ts:16`) with
   entries up to `ROW_BYTES = 2_000_000` (`next/packages/libfabrika/src/ledger/Log.ts:212`) lets one page reach 512 MB,
   four times an object's memory. Its own comment calls 256 "a guess ... for small events".
