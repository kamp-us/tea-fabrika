Plancheck-Version: 3

# Plan: a list of streams takes its names page by page (ticket 2901)

This is the kalfa packages (`kalfa/`), in `kalfa/ledger` only. It is neither `next/` nor today's version. Today's referee
in `next/packages/libfabrika/src/ledger/` is read as prior art and not changed. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2901, found in the plan of
https://github.com/kamp-us/tea-fabrika/issues/2832 (`.kalfa/quests/kalfa-ledger-2832-PLAN.md`, Findings 2). This plan
copies the shape of that one, merged as https://github.com/kamp-us/tea-fabrika/pull/2877 (4b58399).

Today a list takes every matching name in one query (`NAMES` in `kalfa/ledger/src/SqliteLedger.ts` has no `LIMIT`), the
memory ledger copies every key into one array (`MemoryLedger.ts`, `names`), and the core answers
`Stream.fromIterable(names)` (`src/internal/provider.ts`, `list`). A log of many streams holds every name at once in the
Ledger object's 128 MB.

After this pull request a list pulls one page of names at a time from storage, and only when its caller pulls. The
public list does not change: `RemoteLedger.streams(prefix)` still answers `Stream<string, Failure>`, and the stub's wire
(`src/cloudflare/internal/wire.ts`) and the Ledger object's `streams` call are the same. `tx.read` is not touched: it is
https://github.com/kamp-us/tea-fabrika/issues/2900, an owner call.

```ts
// The whole idea, a sketch. Calls named here were read in effect 4.1.3; nothing was type-checked.
const streams = (prefix) =>
  Stream.unwrap(checked(prefix)) // the guards, as today
    .pipe(Stream.withSpan("ledger.streams", { attributes: Spans.streamsStart })); // one span, for the list's whole life

// inside `checked`, once the guards pass:
Stream.paginate(first, (cursor) =>
  look(book, (draft) => {
    const upTo = cursor.upTo ?? draft.last().position; // the log's last position, read once, with the first page
    const names = draft.names({ prefix, after: cursor.after, upTo, count: size });
    return [names, names.length < size ? Option.none() : Option.some({ after: last(names), upTo })];
  }),
);
```

Words: `kalfa/ledger/GLOSSARY.md` (log, stream, position, Ledger object, stub, page). No new word; **Page** widens to
cover names (below).

## Doubts, at the top

- **D1, how big a page of names is (75%).** A page of names is `pageSize(settings)`, the same size as a page of entries:
  at most `floor(4,000,000 / limits.bytes)` names, from 1 to 256. At the default limit that is 2 names a look. The
  reason: a stream name counts toward an entry's bytes (`checks.ts:291` counts `${stream}${id}${type}${body}${metadata}`),
  so one name may be as big as `limits.bytes`, and any page bounded by a count alone breaks the 128 MB bound the ticket
  is about (256 names of 2 MB is 512 MB). The cost: a list of 10,000 streams at the default limit takes 5,000 looks.
  Each is one synchronous SQLite statement on the object's own database, so this is slow only far past today's logs.
  If the lead wants bigger pages, the honest way is a byte-bounded page in SQL (a running `sum(length(...))` window),
  which is its own ticket; the size is one line in the core to change.

Every other call below is over 80%.

## Searched first

- `rg -il "page|paginat"`, `rg -il "list of streams|streams\(prefix|stream names|keyset|cursor"` over
  `.kalfa/decisions .kalfa/glossary .kalfa/patterns .kalfa/runbooks`. Hits read: 1878 (`streams(prefix)` is part of the
  `RemoteLedger`; its shape is the one kept here), 1883 (paging a person, another meaning), 1797 (`pages` of a vendor
  client, another package), and `effect-reach-for-what-ships.md`, whose row "A paged read as a stream" names
  `Stream.paginate`. The rest matched "page" as a web page.
- The plans before this one: `kalfa-ledger-2832-PLAN.md` (the model: page size, one span for the stream's life, a read
  stops at the head it saw first, Findings 2 is this ticket).
- The code, on main at 4b58399: `kalfa/ledger/src/{Ledger,MemoryLedger,SqliteLedger,Settings,LedgerMiddleware}.ts`,
  `src/internal/{provider,pages,spans,checks}.ts`, `src/cloudflare/{LedgerObject,Stub}.ts`,
  `src/laws/{common,streams,spans,pages,suite}.ts`, `src/Streams.test-support.ts`,
  `src/SqliteLedger{,.failures}.test.ts` (Q4, Q6, Q10, Q11, Q14 reach `streams`), `src/cloudflare/Object.test.ts` (its
  memory twin compares lists sorted), `README.md`, `GLOSSARY.md`. Outside the package, `kalfa/secrets/src/LedgerKeeping.test.ts`
  lists names but reads no `ledger.streams` span, and `kalfa/ci/src/CI.test-support.ts` passes `streams` through.
- The installed packages: effect 4.1.3 (`Stream.paginate` at `Stream.ts:1573`, the same call 2832 used; no sorted map
  ships in effect 4, so the memory ledger selects its page by hand, below). Alchemy and its Cloudflare bridge as 2832
  read them: a `Stream` answer crosses the object call as JSON lines, pulled as the caller reads.
- The `.oxlintrc.json` cap of 1,000 lines a file: `laws/spans.ts` is at 955 and `laws/pages.ts` at 377, so the new laws
  go in a new file.

## How others do it

- **Erlang/OTP walks a key space with a continuation.** `ets:select/3` takes a `Limit` and answers
  `{Matches, Continuation}`; on an `ordered_set` the walk is in key order, so a continuation is "after this key"
  (https://www.erlang.org/doc/apps/stdlib/ets.html). `mnesia:select/4` does the same over a table. Our cursor is that
  continuation: the last name given.
- **SQL pages by key, never by offset.** `WHERE stream > ? ORDER BY stream LIMIT ?` (the "seek method",
  https://use-the-index-luke.com/no-offset) costs the same on every page and never repeats or skips a row that was there,
  where `OFFSET` does both when rows land between pages. SQLite compares text with the `BINARY` collation by `memcmp`
  (https://www.sqlite.org/datatype3.html#collation), and the ledger already refuses a database that is not UTF-8, so the
  order is UTF-8 byte order, the same order the prefix compare uses.
- **Today's referee pages names this way.** `next/packages/libfabrika/src/ledger/internal/ledgerStore.ts:534`:
  `SELECT DISTINCT stream ... AND (? IS NULL OR stream > ?) ORDER BY stream LIMIT ?`, driven by `Stream.paginate` in
  `LedgerStreamsSql.ts`, "a short page is the last". It bounds a page by count alone (`PAGE = 256`) and takes no
  snapshot; both are taken up below.
- **Where a paged list stops.** A Kafka fetch answers records only up to the high watermark it saw. 2832 made a read stop
  at the head it saw first. A list's equivalent of the head is the log's last position: every stream that held an entry
  then has its first entry at or under it, and a stream made later has none. Bounding each page by it gives the list
  "as it stood at its first look" with no transaction held open, because the log is append-only and positions only go
  up (law A2).

## The shape

### The page size

No new constant. The core's `make` already computes `size = Pages.pageSize(settings)` for reads (`provider.ts:707`);
the list uses the same value (D1).

### The Draft call (`src/internal/provider.ts`)

```ts
// A sketch: only `names` changes.
export interface Draft {
  /**
   * At most `count` names of streams that start with `prefix` and hold an entry at or under the position `upTo`, each once, all after `after` in the
   * provider's own order, in that order. `after` undefined starts from the first name. `count` is 1 or more.
   */
  readonly names: (page: NamesPage) => ReadonlyArray<string>;
  // get, head, entries, last, keep: unchanged
}

/** Which page of names a list asks for. */
export interface NamesPage {
  readonly prefix: string;
  readonly after: string | undefined;
  readonly upTo: Position;
  readonly count: number;
}
```

A record, not four positional parameters: two of them are strings, and a swap of `prefix` and `after` would type-check.
`Watch.names` passes it on. The order belongs to the provider: the core never compares two names, it only hands the
last name back. So SQLite may use byte order and memory code-unit order, and neither promises an order to a caller.

- **SQLite** (`SqliteLedger.ts`):

  ```sql
  SELECT DISTINCT stream FROM ledger_entries
  WHERE stream >= ? AND stream > ? AND position <= ?
    AND substr(CAST(stream AS BLOB), 1, ?) = CAST(? AS BLOB)
  ORDER BY stream LIMIT ?
  ```

  bound to `[prefix, after ?? "", upTo, bytes(prefix), prefix, count]`. `stream >= prefix` starts the walk where the
  prefix's names start (every name that starts with the prefix's bytes is at or after it in byte order), and keeps the
  name equal to the prefix. `stream > ''` holds for every name, since a name is never empty, so the first page needs no
  second statement. `DISTINCT` stays: a stream has a row per entry. The `UNIQUE (stream, revision)` index already orders
  by `stream`, so no new index. The Ledger object runs this same draft on its own SQLite
  (`cloudflare/internal/storage.ts`), so it pages too, with no change in `src/cloudflare/`.

- **Memory** (`MemoryLedger.ts`): one pass over `state.streams`, keeping a sorted buffer of at most `count` names: a name
  goes in when it starts with `prefix`, is `> after` (JS string order), and its first entry's position is at or under
  `upTo`; when the buffer passes `count`, its greatest name drops. The state already holds every name; the page bounds
  what the list copies, as 2832's slice did. The cost is one pass per page, which is fine for a test ledger and is
  written in its comment.

### The list (`src/internal/provider.ts`, `list`)

```ts
// A sketch.
/** Where a list stands: from its second page on, the last name it gave and the log's last position at its first look. */
type NameCursor =
  | { readonly _tag: "First" }
  | { readonly _tag: "After"; readonly name: string; readonly upTo: Position };

/** One page of a list, on the draft. The log's last position is read once, with the first page; a short page is the last. */
const namePage = (draft: Draft, prefix: string, cursor: NameCursor, size: number) => {
  const upTo = cursor._tag === "First" ? draft.last().position : cursor.upTo;
  const names = draft.names({
    prefix,
    after: cursor._tag === "First" ? undefined : cursor.name,
    upTo,
    count: size,
  });
  const name = names.at(-1);
  const next =
    name === undefined || names.length < size
      ? Option.none()
      : Option.some({ _tag: "After", name, upTo } as const);
  return { names, next };
};
```

- `streams(prefix)` is `Stream.unwrap` of the guards, then `Stream.withSpan("ledger.streams", ...)` around the whole
  stream, as `read` is today (`provider.ts:765`). The guards are today's, in today's order, with today's texts: a prefix
  that is no text dies naming `prefix`; a prefix with a lone surrogate lists nothing and sets no prefix attribute.
- A prefix with a lone surrogate gives `Stream.empty`, with `kalfa.ledger.stream_count` 0, as today.
- Otherwise `Stream.paginate({ _tag: "First" }, ...)`: each pull is one `look`. The core adds the page's length to a
  running count, sets `kalfa.ledger.stream_count` to it on the span, and gives the page.
- The list ends on a page shorter than `size`, the empty one included. The cursor only moves forward in the provider's
  order, which is finite, so a list always ends, even when rows are removed outside the ledger between pages.
- A storage failure on any page fails the stream with that `Failure`, after the names already given; `annotated` sets
  `error.type` under the list's span, as a read's. The wire already carries "lines, then a failure line", and the stub
  already ends a list that way (`Stub.test.ts`, the list cases).

**What a list promises (the consistency call, 90%).** A list gives exactly the names of the streams that held an entry at
its first look and start with the prefix, each once. A stream made while it runs is not in it, even when its name sorts
after the cursor; the next list has it. This keeps README's promise word for word ("The names are taken when the list
runs, as a read takes its entries"). Without the `upTo` bound, a writer that keeps making new names past the cursor can
keep one list open forever, and what a list gives would depend on how fast its caller pulls; today's referee has that
gap (Findings 2).

**The span (90%).** A list ends exactly one span named `ledger.streams`, whatever its page count, lasting the stream's
life, as `ledger.read` does since 2832 and the stub's list span already does (`Stub.ts`). It holds the count of names
the list gave. Today's span ends before the first name is pulled. A list whose caller stops early (`Stream.take`) still
ends its one span, not failed, with the count of the pages it pulled.

### What does not change

`Ledger.ts` (the public `streams`), `Settings.ts`, `internal/pages.ts`, `cloudflare/internal/wire.ts`,
`cloudflare/Stub.ts`, `cloudflare/LedgerObject.ts`, `cloudflare/internal/storage.ts`, `LedgerMiddleware.ts`,
`Database` in `SqliteLedger.ts`, the read and `tx.read`. Nothing outside `kalfa/ledger`.

## One value traced: a list of `ci/` while a stream is made

Default settings, so the page size is 2. The log holds, in this order: `ci` (position 1), `ci/b` (2), `ci/a` (3, 4),
`cj` (5), `ci/c` (6). A caller runs `ledger.streams("ci/")` and pulls name by name.

1. The stream starts: the span `ledger.streams` opens with the system and the operation; the guards pass; the span gets
   `kalfa.ledger.prefix` `ci/` and `stream_count` 0.
2. Pull 1, one look: `last()` is position 6, so `upTo` is 6. SQLite runs the statement with
   `["ci/", "", 6, 3, "ci/", 2]`: `ci` is under `ci/` in byte order, so `stream >= 'ci/'` skips it; the answer is `ci/a`,
   `ci/b` (`ci/a` once, though it has two rows). The count is 2. Full page, so the cursor is `After { name: "ci/b",
   upTo: 6 }`.
3. Another caller appends to a new stream `ci/d` (position 7) and to `ci/a` (position 8).
4. Pull 2, one look: `["ci/", "ci/b", 6, 3, "ci/", 2]`. `ci/c` qualifies (its row at 6). `ci/d` has only position 7,
   above 6, so it does not. `cj` fails the prefix. The answer is `ci/c`; the count is 3. One name is short of 2, so no
   next page.
5. The stream ends; the span ends with `stream_count` 3. `ci/d` is not in the list, and `ci/a` came once. At no time did
   the core hold more than two names.

On the Ledger object the same steps run inside the object, and each page goes out as wire lines while the caller reads.

## Generators

All in a new `src/laws/name-pages.ts`. `p` is the page size under the law's settings, from `pageSize`.

- **(n) how many names match, by pages.** 0; 1 to `p - 1`; exactly `p`; `p + 1`; `k * p` and `k * p + 1` for `k` of 2
  or 3 (the shape of `lengthsOf` in `laws/pages.ts`, for names: `pre<k>/n/<i>`).
- **(o) names whose order differs by provider.** A pair that differs only in letter case (`B`, `a`: `B` first in code
  units, `a` first by `localeCompare`), and a pair whose UTF-16 order is not their UTF-8 order (`｡x` and `😀x`).
  Each pair is written after 0 to `p - 1` filler names that sort before it in every order, each offset under its own
  prefix, so in some run the pair falls across a page's end.
- **(p) the prefix.** The empty prefix (every name); a prefix that is itself a stream's name (`pre3`, beside `pre3/...`);
  a prefix with neighbors in byte order that do not match it: a shorter name (`pre`), one just under it (`prd~`) and one
  just over it (`prf`).
- **(q) entries per name.** One entry each; a name with more entries than a page (`p + 1`), so the rows of one name
  outnumber the page.
- **(r) a stream made between pages.** A list of `p + 1` names; the law takes the first page (its `p`th name), then makes
  a new stream whose name sorts after every name of the prefix in both orders (`.../~~`), appends to a name already
  given and to one not yet given, then pulls the rest. Also: the log's last entry at the first look is the first entry
  of a stream with one entry, so that stream sits exactly on `upTo`.
- **(s) two page sizes.** `limits.bytes` of 2,000,000 (`p` 2) and 500,000 (`p` 8), as `PAGE_LIMITS` in `laws/pages.ts`,
  so the laws run on workerd too. The existing N1 to N3 run at `NAMES_LIMIT` 400, a page of 256, so they never reach a
  second page; that is why these laws pick their own limits.

No class for rows removed between pages: the end rule is "a short page is the last", and the cursor only moves forward,
so no removal can keep a list going. A plant that ends only on an empty page is not wrong either (one look more), so no
law could turn red on it.

## Laws

All are tests with generated inputs from the lists above. None is host-only. `N4` and `N5` run inside `streams`, so every
runner that calls `streams` gets them with no change: memory, both SQLite drivers, the Ledger object on the stand-in
storage (`Object.test.ts`), the stub over its channel (`Stub.test.ts`) and the stub inside workerd
(`Laws.integration.test.ts`, C2, in the lead's proof run and main's full run). `S6` runs inside `spans`, on the providers
that run it today. Q16 sits with Q14 in `SqliteLedger.test.ts`.

| Law | What it says                                                                                                                                                                                                                          | Kind            | Plant (the wrong product rule that turns it red)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| N4  | A list gives exactly the names that start with the prefix, each once, compared as sets, over (n) x (o) x (p) x (q) x (s).                                                                                                             | test, generated | Stop after the first page (n, `p + 1`); end on a page of `p` (n, `k * p + 1`); first page as `stream > prefix` (p, the prefix that is a name); `SELECT stream` without `DISTINCT`, deduped in the draft (q: the page holds fewer than `p` names and ends the list early); memory buffer sorted by `localeCompare` but filtered by `>` (o, case pair); the SQLite draft sorts its page with `toSorted()` before answering (o, the UTF-16 pair repeats a name); cursor `>=` in either provider (n: the last name of each page repeats). |
| N5  | A stream made between two pages of a list is not in it, a name appended to mid-list is given once, and the stream sitting exactly on `upTo` is in it; a list after gives the new stream, over (r) x (s).                              | test, generated | Drop the `position <= ?` bound and memory's first-entry check (the new name is listed); bound by `position < ?` (the stream on `upTo` is lost); read `last()` on every page (the new name is listed). Through the stub the caller side may pull ahead, so there the first plant may stay green; the law must still hold.                                                                                                                                                                                                              |
| S6  | Each list ends exactly one `ledger.streams` span, whatever its page count; run to its end, its `stream_count` is the names it gave, over (n) x (s); stopped after one name, it ends one span, not failed, with a count from 1 to `p`. | test, generated | Collect every page before giving the first (the stopped list counts every name); give each page its own `Effect.fn("ledger.streams")` (more than one span); set the count from the last page alone (n, `p + 1`); keep today's `Effect.fn` span that ends before the stream is pulled (the count is 0).                                                                                                                                                                                                                                |
| Q16 | On both SQLite drivers, no `run` during a list answers more rows than `p`, and the list gives every name, over (n) x (q) x (s). A counting port wraps `db.port`, as Q14's does.                                                       | test, generated | `NAMES` with no `LIMIT`, sliced to `count` in the draft. Only the port sees the rows.                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

Laws that already hold and must stay green with no edit: N1 to N3, S5 (one span per list, its prefix and count, none
with the tracer off; the spans still end in the order the lists ran), Q4 (a port that answers no list fails a list with
`StorageFailed`), Q5 and Q12 (a storage failure on a list; their fault points are counted per operation), Q6 (a list of
healthy names answers beside a bad row), Q10 (odd names with NULs, wildcards and case through a list on memory and both
drivers), Q11 (a list makes no transaction), the stub's list laws (`Stub.test.ts`), O1's memory twin
(`Object.test.ts`, it compares sorted), and `kalfa/secrets` `LedgerKeeping.test.ts`.

### Each acceptance criterion and its law

- "A `streams` call holds at most one page of names in memory at a time, on every provider": S6's stopped list (the core
  pulled one page, on memory, both drivers and the object), Q16 (SQLite takes one page from the database, the Ledger
  object included, since it runs the same draft).
- "The existing `streams` laws pass unchanged": N1 to N3 and S5 with no edit.
- "A law shows a prefix matching more than one page of names lists each name once": N4, on every provider, on workerd
  too.

## Files

| File                                                                                                                                                               | Change                                                                                                                                                                                                                                                                                  | Product lines expected |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `kalfa/ledger/src/internal/provider.ts`                                                                                                                            | `NamesPage`; `Draft.names` takes it; `Watch.names`; `NameCursor` and `namePage`; `list` becomes paged under `Stream.withSpan`                                                                                                                                                           | about +40, -12         |
| `kalfa/ledger/src/SqliteLedger.ts`                                                                                                                                 | `NAMES` with the `>=`, `>`, `position <=` and `LIMIT` bounds; the draft binds them                                                                                                                                                                                                      | about 6                |
| `kalfa/ledger/src/MemoryLedger.ts`                                                                                                                                 | `names` as one pass with a bounded sorted buffer and the first-entry check                                                                                                                                                                                                              | about 15               |
| `kalfa/ledger/src/laws/name-pages.ts`                                                                                                                              | new: generators (n) to (s); N4 and N5 (`listPages`), S6 (`listPageSpans`)                                                                                                                                                                                                               | tests only, about 320  |
| `kalfa/ledger/src/laws/streams.ts`, `laws/spans.ts`                                                                                                                | each calls its page laws at the end of its group (`spans.ts` stays under 1,000)                                                                                                                                                                                                         | tests only, 3 each     |
| `kalfa/ledger/src/SqliteLedger.test.ts`                                                                                                                            | Q16; its header names it                                                                                                                                                                                                                                                                | tests only, about 60   |
| `kalfa/ledger/src/{MemoryLedger,SqliteLedger.node,SqliteLedger.better}.test.ts`, `src/cloudflare/{Object,Stub}.test.ts`, `src/cloudflare/Laws.integration.test.ts` | header comments that list the laws each suite carries add N4, N5 and S6 where they list them                                                                                                                                                                                            | comments               |
| `kalfa/ledger/README.md`                                                                                                                                           | the `streams(prefix)` bullet in "Waits and lists" (pages, the log as it stood at the first page, a failure after names); the span paragraph (the list span lasts the list); the stale "Reads are not paged" line in the SQLite section becomes "Reads and lists are paged" (Findings 1) | prose                  |
| `kalfa/ledger/GLOSSARY.md`                                                                                                                                         | **Page** covers names too                                                                                                                                                                                                                                                               | prose                  |

No file in `src/cloudflare/` changes but comments. `Ledger.test-support.ts` and `laws/pages.ts` do not grow.

## Size

1. **One slice: paged lists.** The Draft change in both providers, the paged list and its span, N4, N5, S6, Q16, the
   README and glossary lines. About 60 product lines and 390 test lines, about 2.5 agent hours. It lands whole: the
   Draft change and the list change cannot land apart, since the core is the Draft's only caller.

Then the end checks from `AGENTS.md`: `pnpm format`, `pnpm lint`,
`nice -n 15 pnpm exec turbo run test typecheck --affected` (it reaches `kalfa/secrets` and `kalfa/ci`), `pnpm check`.
The lead's proof run takes `pnpm --filter @kalfa/ledger test:integration`, which runs N4 and N5 on workerd.

## New names

None new. **Page** in `kalfa/ledger/GLOSSARY.md` becomes:

**Page**:
The most entries a read, or names a list, takes from storage at once. A read or a list takes one page each time its
caller pulls, and gives the log as it stood at its first page; its size follows from the entry size limit.
_Avoid_: Batch (OpenTelemetry's `messaging.batch.message_count` counts the whole read), chunk (Effect's word for what a
stream pulls), window, slice

## Calls taken

- **A page of names is `pageSize(settings)` (75%, D1).** A name can be as big as an entry, so only a byte-aware size
  keeps the bound.
- **A list gives the log as it stood at its first look, bounded by the log's last position (90%).** Keeps README's
  promise; without it a list may never end.
- **Page by name, in the provider's own order; the core never compares names (90%).** The ticket says the order is
  free. Asking memory to copy SQLite's byte order would add a UTF-8 compare to the memory ledger for nothing a caller
  sees.
- **A short page is the last (90%).** The referee's rule; a full last page costs one empty look.
- **One span per list, for the stream's life, counting what it gave (90%).** The same call 2832 took for a read; S5
  stays green.
- **No new export on `@kalfa/ledger/test`.** The page laws ride in `streams` and `spans`, so every runner, workerd's
  included, gets them unchanged.

## What this cannot tell us

- What a page of names costs in bytes on workerd. Q16 and S6 count names, not the isolate's heap. A name rarely comes
  near its bound, so in practice a page is tiny; D1 is about the worst case.
- How long a list of a very big log takes at 2 names a look. No law times it, and nothing measured a look's cost on the
  object's SQLite.
- Whether SQLite walks the `(stream, revision)` index for this statement. The plan expects it from the `stream >= ?`
  range and the `ORDER BY stream`; no law reads the query plan. Rows walked are at most what today's single query walks.
- How many lines the platform buffers between the object and its caller, as in 2832; N5 through workerd cannot tell.
- Whether `stream >= ?` stays in `NAMES`. It changes no answer, only where SQLite starts the index, so no law turns red
  without it (N1 to N5, Q10 and Q16 stay green). The review measured it: on 200,000 rows under `a/` plus `z/1`, the
  first page of `z/` went from 0.013 ms to 16.6 ms without it, with the same EXPLAIN plan either way.

## Open questions

None for the owner. No public shape changes, and the size and the snapshot are "how" under the ticket's own criteria and
README's existing promise.

For the lead:

1. Page of names = `pageSize` (2 names a look at default), no byte-bounded SQL page? Lean: yes, 75%.
2. Fix the stale README line "Reads are not paged" in this pull request? Lean: yes, one line in a section this pull
   request edits.

## Findings

1. **README still says reads are not paged.** `kalfa/ledger/README.md:358`, in the SQLite section: "Reads are not paged.
   A read takes every matching entry of its stream in one `SELECT`". That has been false since
   https://github.com/kamp-us/tea-fabrika/pull/2877; the same README's `read` bullet (lines 41 to 44) says the opposite.
   Listed in this plan's files table, since the edit sits in a section this pull request changes; the lead may cut it.
2. **Today's referee lists names with no snapshot and a count-only page.** `ledgerStore.ts:534` pages by
   `stream > after` with `PAGE = 256` (`next/packages/libfabrika/src/Rev.ts:16`) and no position bound, so a writer that
   keeps making names past the cursor keeps a list open, and 256 names at the row limit can reach 512 MB. Proof: the
   statement and `LedgerStreamsSql.ts`, which ends only on a short page. Prior art only; not changed here.
