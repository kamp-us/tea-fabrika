# Plan: a step's read answers one page (ticket 2900)

This is the kalfa packages (`kalfa/`): `@kalfa/ledger`, and its two callers that read inside a step, `@kalfa/program`
and `@kalfa/identity`. It is neither `next/` nor today's version. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2900, found in the plan of
https://github.com/kamp-us/tea-fabrika/issues/2832 (PR https://github.com/kamp-us/tea-fabrika/pull/2877,
`.kalfa/quests/kalfa-ledger-2832-PLAN.md`, Findings 1). The owner picked the shape in the ticket's newest comment: a
step's read answers a page, not the whole stream. This pull request records that as a decision and builds it.

Today `Transaction.read` answers `ReadonlyArray<Entry>`, and the core asks the draft for `head - after` rows in one call
(`kalfa/ledger/src/internal/provider.ts`, `rest`). A step that reads a long stream of big entries holds all of it inside
the one SQLite transaction, in an object of 128 MB. After this pull request a step's read takes at most one page from
storage and answers it with where the next page starts:

```ts
// The whole idea, a sketch.
interface Page {
  readonly entries: ReadonlyArray<Entry>; // at most one page, of the types asked for
  readonly next: Option.Option<Revision>; // Some: read again after it; None: the stream ends here
}

const page = tx.read(stream, after); // { limit } is optional: a page by default, never more than one
```

Words: `kalfa/ledger/GLOSSARY.md` (log, stream, entry, revision, position, head, read, step, transaction, admission,
page, Ledger object). **Page** changes its meaning a little, and **page size** is new: see Words.

## Doubts, at the top

- **D1, `next` is a `Revision`, not a `Position` (90%).** The owner's sketch wrote `Option<Position>`. A step reads
  after a revision (`after: Revision`), and the glossary says a revision is a place in the stream and a position a
  place in the whole log. A `Position` cannot be handed back as `after`, and a read chosen by position is the very
  plant law A2 guards against. So `next` is the revision to read after next. This follows the existing `after` type
  and the glossary, so it is not a question; a no from the owner would undo one type and one line of the ADR.
- **D2, `after` stays positional (85%).** The sketch wrote `tx.read(stream, { after })`. The plain read and today's
  step read both take `(stream, after, options?)`, and the owner asked for the same shape as plain reads. So the call
  keeps `after` where it is, and only `limit` is new, in the options.
- **D3, C18 runs a step's paged read on workerd (75%).** The stand-in storage (`Object.test.ts`) already runs the same
  core and the same SQL, so C18 adds only the platform's own SQLite and `transactionSync`. It is about 40 test lines,
  runs only in CI, and is the one place the 128 MB object lives. Drop it if the lead wants no new integration law.

## How others do it

- **Erlang/OTP, Mnesia.** `mnesia:select(Tab, MatchSpec, NObjects, Lock)` works inside a transaction and "returns a
  chunk of terms and a continuation", `{[Match], Cont} | '$end_of_table'`; `select(Cont)` gets the next chunk. Writes
  made between the two calls "are not visible in the result" (https://www.erlang.org/doc/apps/mnesia/mnesia.html,
  `select/4`, `select/1`). Ours is the same page-plus-next shape. Two differences, both on purpose: our `next` is a
  plain revision, not an opaque continuation, so a step can read again from any revision; and each call reads the
  draft as the step left it, so a step sees its own appends between pages, as the `Transaction` already promises.
- **DynamoDB `Query`.** A page holds at most `Limit` items or 1 MB, and `LastEvaluatedKey` says where the next starts;
  its absence is the end. The cap "applies before any FilterExpression", so "a page can return zero matching items and
  still include a `LastEvaluatedKey`"
  (https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Query.Pagination.html). Ours is the same:
  `limit` counts rows taken from storage, `types` filters after, and a page may have no entries and a `Some` next.
  Ours is exact at the end: `next` is `None` as soon as the page reaches the head.
- **Effect.** `Stream.paginate` takes `S => Effect<[ReadonlyArray<A>, Option<S>]>`: a chunk and the next state. Our
  plain read already uses it over the internal page (`provider.ts`, `paged`). A step is synchronous (decision 0011), so
  its read answers the page itself, and the step walks it.
- **Elm** has no storage API. Its habit is explicit values over hidden laziness, which is the owner's reason against a
  lazy read here.

## The shape

### Public types (`kalfa/ledger/src/Ledger.ts`)

```ts
/**
 * One page of a step's read: at most one page of the stream's entries after a revision, of the types asked for, and the revision to read after next.
 * `next` is `None` once the page reaches the stream's head. A page may hold no entries and still have a `next`, when none of the rows it took has a type
 * asked for.
 *
 * @category models
 */
export interface Page {
  readonly entries: ReadonlyArray<Entry>;
  readonly next: Option.Option<Revision>;
}

/**
 * What a step's read may be told: a read's `types`, and `limit`, the most rows it takes from storage. Left out, one page; above a page, one page.
 *
 * @category models
 */
export interface StepReadOptions extends ReadOptions {
  readonly limit?: number;
}

export interface Transaction {
  readonly read: (stream: string, after: Revision, options?: StepReadOptions) => Page; // was ReadonlyArray<Entry>
  readonly get: (stream: string, id: EntryId) => Option.Option<Entry>; // unchanged
  readonly head: (stream: string) => Head; // unchanged
  readonly append: (
    stream: string,
    id: EntryId,
    entry: NewEntry,
  ) => Result.Result<Placed, BadEntry | TooBig | IdReused>; // unchanged
}
```

- `Page` is a plain interface, as `Head` is: a `Transaction` never crosses a wire, so it needs no schema.
- `limit` stays out of `ReadOptions`: on a plain read it would mean nothing, and `ReadOptions` crosses the stub's wire.
- `ReadOptions`, `RemoteLedger.read`, the wire, the settings and `pageSize` do not change.

### One page type inside (`kalfa/ledger/src/internal/provider.ts`)

The internal `Page` (`rows`, `next: Option<Cursor>`) goes. Its `page` function answers the public `Page`, and the plain
read maps `next` to its cursor. So there is one page type and one page rule:

```ts
// A sketch. One page on the draft: at most `size` rows after `after`, never past `head`.
const page = (
  draft: Draft,
  stream: string,
  after: Revision,
  head: Revision,
  size: number,
): Page => {
  const count = Math.min(size, head - after);
  const rows = count > 0 ? draft.entries(stream, after, count) : [];
  const at = rows.at(-1)?.revision; // the last row taken, never the last entry given
  return { entries: rows, next: at === undefined || at >= head ? Option.none() : Option.some(at) };
};

// The plain read: the head once, with the first page (Cursor keeps `head` from then on), as today.
look(book, (draft) => {
  const head = cursor._tag === "Start" ? draft.head(stream).revision : cursor.head;
  const { entries, next } = page(draft, stream, cursor.at, head, size);
  return [ofTypes(entries, types), Option.map(next, (at) => ({ _tag: "Next", at, head }))];
});

// The step's read: the head as the step has left it, at each call. `rest` goes.
const stepPage = (draft, stream, after, types, limit): Page => {
  if (!Checks.isName(stream)) return { entries: [], next: Option.none() };
  const found = page(
    draft,
    stream,
    after,
    draft.head(stream).revision,
    Math.min(limit ?? size, size),
  );
  return { entries: ofTypes(found.entries, types), next: found.next };
};
```

- `size` is `Pages.pageSize(settings)`, the plain read's own default. `handle` already takes `settings`.
- The handle's `read` keeps its guards in order: `after`, then `options` read once (`types` and `limit` from that one
  read), then `types`, then `limit`. A `limit` that is no whole number from 1 throws
  `Error("limit must be a whole number from 1: got <shown>")`. The new check, `Checks.readLimit`, sits beside
  `readTypes` in `internal/checks.ts`, and reads `options.limit` once inside the same `Result.try` that reads `types`,
  so an options record whose every look throws still throws naming `options`.
- The admission's handle (`internal/admissions.ts`) and the stamp's handle (`LedgerMiddleware.ts`, `stamped`) pass
  `read` through, and change only by type.

### The callers

Every `tx.read` caller in the repo. No file in `next/`, `packages/`, `programs/` or `apps/` imports `@kalfa/ledger`
(`next/` reads its own libfabrika ledger, whose `turn.read` is not this one); `fabrikalfa/`, `kalfa/ci`,
`kalfa/secrets`, `kalfa/permissions` and `kalfa/telemetry` call no step read.

| Caller                                          | Path                                                                                             | What changes                                           |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| Program's view admission, `programOf`           | `kalfa/program/src/ViewAdmission.ts:38`                                                          | walks the pages of `started` facts, keeping the newest |
| Program's live-name admission                   | `kalfa/program/src/InboxLedger.ts:65`                                                            | `factsIn` takes the walked entries                     |
| Identity's membership admission                 | `kalfa/identity/src/MembershipLedger.ts:256`                                                     | `catchUp` runs page by page, from the memo's revision  |
| Identity's laws LG13 and LG14 (handle wrappers) | `kalfa/identity/src/LedgerAdmission.test.ts:422`, `:475`                                         | 422 passes through; 475 counts `page.entries.length`   |
| Ledger's step laws                              | `kalfa/ledger/src/laws/pages.test-support.ts:334`, `:359`                                        | L4, rewritten below                                    |
| Ledger's T5 and T6                              | `kalfa/ledger/src/laws/transactions.test-support.ts:378`, `:521`, `:534`, `:537`, `:571`, `:585` | compare pages; T6 gains `limit` classes                |
| Ledger's model of a step (T2)                   | `kalfa/ledger/src/Ledger.test-support.ts:2144`                                                   | `got` is the walk                                      |
| Ledger's admission rules                        | `kalfa/ledger/src/Admissions.test-support.ts:100`, `:542`                                        | 100 walks; 542 unchanged                               |
| Ledger's admission laws                         | `kalfa/ledger/src/laws/admissions.test-support.ts:723`                                           | unchanged (a late call throws)                         |
| Ledger's stamp kit                              | `kalfa/ledger/src/laws/stamp-kit.test-support.ts:44`                                             | unchanged, passes through                              |
| Ledger's failure laws                           | `kalfa/ledger/src/SqliteLedger.failures.test.ts:447`, `:451`                                     | `.entries.length`                                      |
| Ledger's type law                               | `kalfa/ledger/src/Ledger.types.test.ts:171`, `:186`, `:195`                                      | T13 below                                              |

Each walk is the same small loop. Program gets one helper, used by both its callers, in
`kalfa/program/src/internal/ledgerFacts.ts`:

```ts
// A sketch. Every entry of a stream after `after`, page by page: one page in hand at a time.
export function* walk(
  tx: Transaction,
  stream: string,
  after: Revision,
  options?: StepReadOptions,
): Generator<Entry> {
  let from = Option.some(after);
  while (Option.isSome(from)) {
    const page = tx.read(stream, from.value, options);
    yield* page.entries;
    from = page.next;
  }
}
```

`factsIn(walk(...))` keeps today's code whole: it already takes an `Iterable`. `ViewAdmission.ts` keeps its type-only
import of the Ledger. Identity writes its loop inside `admit`, folding `catchUp` over each page.

**Call: no walk helper in `@kalfa/ledger` (75%).** It would be new public API the owner did not ask for, and two
packages need it today. If a third caller appears, a ledger export is its own ticket.

### Before and after, at a real call site (`kalfa/identity/src/MembershipLedger.ts`)

```ts
// before
const caught = catchUp(base, tx.read(STREAM, LedgerRevision.make(base.held.revision)));

// after, a sketch
let caught = Option.some(base);
let from = Option.some(LedgerRevision.make(base.held.revision));
while (Option.isSome(caught) && Option.isSome(from)) {
  const page = tx.read(STREAM, from.value);
  caught = catchUp(caught.value, page.entries);
  from = page.next;
}
```

## One value, traced

Default settings: `limits.bytes` 2,000,000, so a page is `p = 2`. A facts stream `processes/x` holds revisions 1 to
5, and only 1 and 4 are `started`. Program's view admission walks it with `{ types: ["started"] }`:

1. `tx.read(s, 0, { types })`: head 5, count `min(2, 5) = 2`, rows 1 and 2, entries `[1]`, last row 2 < 5, so
   `next = Some(2)`.
2. `tx.read(s, 2, { types })`: count 2, rows 3 and 4, entries `[4]`, `next = Some(4)`.
3. `tx.read(s, 4, { types })`: count `min(2, 1) = 1`, row 5, entries `[]`, last row 5 = head, so `next = None`.

The walk gave 1 and 4, and never held more than two rows. Had the step appended revision 6 between calls 2 and 3, call 3
reads head 6, takes rows 5 and 6, and gives 6 if it is `started`. A `limit` of 1000 would still take 2 rows a call.

## Generators

(a) to (d) are `pages.test-support.ts`'s own classes and stay as they are.

- **(a) a stream's length, by pages:** none, under one page, one page, one page and one, whole pages, whole pages and one
  (`lengthsOf`).
- **(b) where a read starts:** 0, inside the first page, a page's end, the head minus 1, the head, past the head
  (`aftersOf`).
- **(c) the types asked for:** none, every entry's, one a whole middle page lacks, one no entry has (`TYPE_CLASSES`).
- **(d) the page size:** the limits 2,000,000 and 500,000 (`PAGE_LIMITS`), so `p` is 2 and 8.
- **(e) a stream longer than the most a page ever holds:** `PAGE_MOST + times` entries (L4's long stream).
- **(l) a limit asked for:** none, 1, a drawn one from 1 to `p`, `p`, `p + 1`, and 10,000.
- **(m) a bad limit, past the types:** 0, -1, 1.5, `NaN`, `Infinity`, `"2"`, `null`, and an options record whose
  `limit` getter throws. Each passes the `after`, `options` and `types` checks before it (a good `after` and no
  `types`), so it reaches the limit check; the throwing getter is the class that reaches the one read of `options`.
- **(s) the step's own appends between pages:** after the first page of a walk, the step appends 1 to 3 entries to the
  same stream, then walks on.

## Laws

L4, L6, T2, T5, T6 and T13 run inside `transactions` (and T13 in `Ledger.types.test.ts`), so every runner of
`transactions` runs them with no new wiring. How each provider is run:

| Provider                                                                        | Runner                                                                                               | Laws here                          | Where it runs                                                                           |
| ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------- | --------------------------------------------------------------------------------------- |
| Memory, plain, under `wrap()`, and with an admission                            | `src/MemoryLedger.test.ts`                                                                           | L4, L6, T2, T5, T6                 | every pull request                                                                      |
| SQLite, `node:sqlite` and `better-sqlite3`, each plain and under `wrap()`       | `src/Sqlite.test-support.ts` from `src/SqliteLedger.node.test.ts`, `src/SqliteLedger.better.test.ts` | L4, L6, T2, T5, T6                 | every pull request                                                                      |
| SQLite, both drivers, the rows the database answers                             | `src/SqliteLedger.test.ts`                                                                           | Q17                                | every pull request                                                                      |
| The Ledger object on the stand-in storage (`node:sqlite`, the platform's rules) | `src/cloudflare/Object.test.ts`, O1                                                                  | L4, L6, T2, T5, T6                 | every pull request                                                                      |
| The Ledger object on workerd                                                    | `src/cloudflare/Laws.integration.test.ts`                                                            | C18                                | CI only: `test:integration`, the lead's proof run and main's full run, never the laptop |
| The stub, the halves, the class over a connection                               | `Stub.test.ts`, `Halves.test.ts`, `Class.test.ts`, `Connections.test.ts`, C2, C11                    | none: a `RemoteLedger` has no step |                                                                                         |

C18 is the only `*.integration.test.*` law. The others need no host: they prove the behavior on memory, both SQLite
drivers and the stand-in storage first.

| Law                  | What it says                                                                                                                                                                                                                                                                                                                                                                                     | Kind                                       | Plant (the wrong product rule that turns it red)                                                                                                                                                                                                         |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L4 (rewritten)       | A step walks past one page: under either page size, walking `tx.read` from any `after` along `next` until `None` gives exactly the stream's entries after it, of the types asked for, oldest first, each once, the step's own appends included, whether made before the walk or between its pages; and so does a walk of a stream longer than `PAGE_MOST`. Over (a) x (b) x (c) x (d), (s), (e). | test, generated                            | `next` from the last entry given, not the last row taken: a page with no entry asked for ends the walk (c). `next = None` when a page has fewer entries than its limit after the filter (c). `next` kept from a head read before the step's appends (s). |
| L6 (new)             | A step's read holds one page: under either page size, each `tx.read` takes at most `min(limit ?? p, p)` rows; with no types its entries are exactly the next `min(limit ?? p, p, head - after)` entries after `after`, in order; `next` is `Some(last row's revision)` exactly when that revision is below the head, and `None` otherwise. Over (a) x (b) x (d) x (l), (e).                      | test, generated                            | The default limit is `head - after` (today's `rest`): one page and one gives `p + 1` (a). A limit above a page is honored (l, `p + 1` and 10,000). The cap is `PAGE_MOST`, not `p` (e with 10,000). `next` is `Some` at the head (b, the head minus 1).  |
| T6 (grows)           | A step's read with a bad `limit` (m) throws an `Error` naming `limit`, a later read is the same, and a step that lets it through dies naming `limit` and keeps nothing; the throwing getter throws naming `options`. Today's `after`, `types` and `options` classes stay.                                                                                                                        | test, generated                            | No limit check: a limit of 0 answers an empty page and the step goes on (m). `limit` read a second time outside the `Result.try`: the getter class throws its own error, not one naming `options` (m).                                                   |
| T2 (adjusted)        | The model of a step: each read's `got` is the walk, compared with `modelRead` as today.                                                                                                                                                                                                                                                                                                          | test, generated (existing)                 | Its plants stand: read from `after` inclusive, and the rest.                                                                                                                                                                                             |
| T5 (adjusted)        | A read on a handle after its step returned still throws naming `read`.                                                                                                                                                                                                                                                                                                                           | test, generated (existing)                 | Its plant stands.                                                                                                                                                                                                                                        |
| T13 (type)           | `tx.read` answers exactly `Ledger.Page`; its parameters are `[stream: string, after: Revision, options?: StepReadOptions \| undefined]`; `Page` is exactly `{ readonly entries: ReadonlyArray<Entry>; readonly next: Option<Revision> }`, so a `Position` is no `next`; a plain read's `ReadOptions` has no `limit`. Replaces lines 171 and 186.                                                 | type                                       | `next: Option<Position>`; `limit` put on `ReadOptions`.                                                                                                                                                                                                  |
| Q17 (new)            | On both SQLite drivers, under either page size, no `run` of the database during a step's walk answers more rows than one page, and the walk gives the whole stream. Over (a) x (d) x (l). A counting port wraps `db.port`, as Q14 does.                                                                                                                                                          | test, generated                            | The core asks the draft for `head - after` rows and slices the page itself. L6 stays green under it; only the port sees the rows.                                                                                                                        |
| C18 (new)            | On workerd, a step inside a `LedgerLaws` object walks a stream of `2p + 1` entries at the fixture's limit: each page holds at most `p` entries and the walk gives all of them in order.                                                                                                                                                                                                          | test, `*.integration.test.ts`, drawn count | The default limit is `head - after`. Why not only the stand-in: only workerd has the platform's own SQLite and the 128 MB object; the stand-in proves the logic first (O1 runs L4 and L6). It cannot see heap bytes.                                     |
| LG16 (new, identity) | A cold membership admission over a stream longer than one page (created and `k * p` grants, `k` from 2 to 3, under defaults) lets in a valid next change and refuses an invalid one, as a model of the walk does.                                                                                                                                                                                | test, generated                            | Read the first page only (drop `next`): the admission misses the later grants and refuses the valid change.                                                                                                                                              |
| V17 (new, program)   | With `admissions(programs)` over a facts stream whose newest `started` lies past the first page, an inbox append is judged by that newest program.                                                                                                                                                                                                                                               | test, generated                            | Read the first page only: an older `started` decides.                                                                                                                                                                                                    |
| I20 (new, program)   | The live-name admission over a facts stream whose `exited` (down) lies past the first page refuses with `down`.                                                                                                                                                                                                                                                                                  | test, generated                            | Read the first page only: the name reads live and the entry is kept.                                                                                                                                                                                     |
| LG14 (adjusted)      | Counts `page.entries.length` over every read of the membership stream; still 0 on a warm admit.                                                                                                                                                                                                                                                                                                  | test, generated (existing)                 | Its plant stands.                                                                                                                                                                                                                                        |

Laws that hold and must stay green with no edit: L1 to L3 and L5, Q14 to Q16, S2, the admission laws and spans, every
`suite` law, C5.

### Each acceptance criterion and its law

- "The owner picks one, recorded as a decision": the ADR (Files), written with the adr skill.
- "A law shows a step's read of a stream longer than one page holds at most one page in memory, on every provider":
  L6 on memory, both SQLite drivers and the Ledger object's stand-in; Q17 on both drivers' databases, which the Ledger
  object's draft runs too (`cloudflare/internal/ledger.ts` builds on `SqliteLedger.layer`); C18 on workerd.

## Files

| File                                                                                                   | Change                                                                                                       | Product lines expected    |
| ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ | ------------------------- |
| `.kalfa/decisions/3423-a-steps-read-answers-one-page.md`                                               | new ADR, with the adr skill (the next free number at planning time is 3423)                                  | prose                     |
| `kalfa/ledger/src/Ledger.ts`                                                                           | `Page`, `StepReadOptions`, `Transaction.read`'s type and doc comment                                         | about 25                  |
| `kalfa/ledger/src/internal/provider.ts`                                                                | one `page` answering `Page`; the plain read maps `next`; `rest` becomes `stepPage`; the handle reads `limit` | about +25, -25            |
| `kalfa/ledger/src/internal/checks.ts`                                                                  | `readLimit` beside `readTypes`                                                                               | about 15                  |
| `kalfa/program/src/internal/ledgerFacts.ts`                                                            | `walk`                                                                                                       | about 12                  |
| `kalfa/program/src/ViewAdmission.ts`, `kalfa/program/src/InboxLedger.ts`                               | each reads through `walk`                                                                                    | 2 to 4 each               |
| `kalfa/identity/src/MembershipLedger.ts`                                                               | the page loop in `admit`                                                                                     | about 8                   |
| `kalfa/ledger/src/laws/pages.test-support.ts`                                                          | L4 rewritten, L6, (l), (s)                                                                                   | tests only, about 120     |
| `kalfa/ledger/src/laws/transactions.test-support.ts`                                                   | T5 and T6 on pages, (m)                                                                                      | tests only, about 30      |
| `kalfa/ledger/src/Ledger.test-support.ts`                                                              | a test `walk` for the laws; T2's `got`                                                                       | tests only, about 15      |
| `kalfa/ledger/src/Ledger.types.test.ts`                                                                | T13                                                                                                          | tests only, about 15      |
| `kalfa/ledger/src/SqliteLedger.test.ts`                                                                | Q17; its header names it                                                                                     | tests only, about 50      |
| `kalfa/ledger/src/SqliteLedger.failures.test.ts`, `src/Admissions.test-support.ts`                     | `.entries`                                                                                                   | tests only, 3             |
| `kalfa/ledger/src/cloudflare/ledger-worker.test-support.ts`, `src/cloudflare/Laws.integration.test.ts` | the fixture's `step` may walk a stream; C18                                                                  | tests only, about 40      |
| `kalfa/identity/src/LedgerAdmission.test.ts`                                                           | LG14 counts pages; LG16                                                                                      | tests only, about 50      |
| `kalfa/program/src/ViewAdmission.test.ts`, `kalfa/program/src/InboxLedger.send.test.ts`                | V17, I20                                                                                                     | tests only, about 40 each |
| `kalfa/ledger/docs/reference/Ledger.md`                                                                | the `Transaction` row, new `Page` and `StepReadOptions` sections, a bad limit throws                         | prose                     |
| `kalfa/ledger/docs/reference/LedgerAdmission.md`                                                       | the handle's `read` answers a page                                                                           | prose                     |
| `kalfa/ledger/docs/how-to/run-a-transaction.md`                                                        | a section, "Read a long stream in a step", with the walk loop and the empty-page case                        | prose                     |
| `kalfa/ledger/GLOSSARY.md`                                                                             | **Page** reworded, **Page size** new, **Read** drops "all of them" for a step                                | prose                     |
| `.changeset/ledger-step-read-pages.md`                                                                 | `"@kalfa/ledger": minor`, the release note below                                                             | prose                     |
| `.changeset/program-step-read-pages.md`                                                                | `"@kalfa/program": patch`: its admissions read facts a page at a time; no API change                         | prose                     |

`@kalfa/identity` is private, so it takes no note (`.changeset/README.md`). `@kalfa/program` is the only published
dependent: its `src/` changes, so CI's `changeset status` needs its own note, and changesets moves its dependency range
to `^0.2.0` (`updateInternalDependencies: "patch"`). Its public API does not change.

### The release note (`.changeset/ledger-step-read-pages.md`)

````md
---
"@kalfa/ledger": minor
---

A step's read answers one page: `tx.read(stream, after, options?)` gives `{ entries, next }` in place of every entry
after `after`, so a step that reads a long stream holds one page at a time. `entries` holds at most one page, of the
types asked for, and `next` is the revision to read after next, or none at the stream's end. A page may hold no entries
and still have a `next`. `options.limit` asks for fewer rows than a page; it is never more than one. An admission's
handle reads the same way.

Before:

```ts
const entries = tx.read("orders", Revision.make(0));
```

After:

```ts
let after = Option.some(Revision.make(0));
while (Option.isSome(after)) {
  const page = tx.read("orders", after.value);
  for (const entry of page.entries) {
    // ...
  }
  after = page.next;
}
```
````

### The ADR's content (for the adr skill)

- Title: a step's read answers one page.
- Context: a step's read answered the whole rest of a stream, so one step could fill the 128 MB Ledger object; the plain
  read already pages (2832). Ticket 2900.
- Decision: `Transaction.read` answers `Page { entries, next: Option<Revision> }`; `limit` optional, a page by default,
  never more; the same page and page size as the plain read.
- Considered: keep the array and document short streams (a step still fills the object); a bare array with a limit (a
  partial read passes for a whole one, trading a crash for missing data); a lazy iterator (stretches a transaction over
  the step's pulls; transactions stay short).
- Consequences: every caller walks `next`; a page can be empty with a `next`; `@kalfa/ledger` 0.2.0; a step that must
  see a whole long stream at once needs another design, not paging.

## Size

1. **One slice: the step's read pages, and its callers walk.** The type change breaks every caller's typecheck, so
   the ledger, program and identity land together. Order inside it: the laws first (L4, L6, T6, T13, Q17, C18, LG16,
   V17, I20), then `Ledger.ts`, `checks.ts` and `provider.ts`, then the three callers, then the docs, glossary, ADR and
   the two notes. About 100 product lines and 500 test lines, about 4 agent hours.

Then the end checks from `AGENTS.md`: `pnpm format`, `pnpm lint`,
`nice -n 15 pnpm exec turbo run test typecheck --affected` (it reaches `kalfa/program`, `kalfa/identity`, and the
other ledger dependents by typecheck), `pnpm check`. The lead's proof run takes
`pnpm --filter @kalfa/ledger test:integration` for C18.

## Words

For `kalfa/ledger/GLOSSARY.md`, replacing **Page**:

**Page**:
What a read takes from storage at once: at most a page size of entries after a revision, and where the next page
starts. A plain read takes one page each time its caller pulls, and gives the log as it stood at its first page. A
step's read answers one page, with the revision to read after next, or none at the stream's end; a page may hold no
entry of the types asked for and still have a next.
_Avoid_: Batch (OpenTelemetry's `messaging.batch.message_count` counts the whole read), chunk (Effect's word for what a
stream pulls), window, slice, continuation, cursor (the next page starts after a plain revision)

**Page size**:
The most entries one page holds. It follows from the entry size limit; a step may ask for fewer, never more.
_Avoid_: Batch size, chunk size, max count

**Read**, reworded: "Getting a stream's entries after a given revision, oldest first, each once, all of them or only
those with given entry types. A step reads one page at a time."

## Calls taken

- **`limit` counts rows taken, before the type filter (90%).** It bounds memory, which is the point, and it is the plain
  read's page and DynamoDB's `Limit`. A limit on entries given would read without bound when no row matches.
- **A limit above a page gives one page, it does not throw (85%).** The owner's "at most one page" is the bound; the
  default already says how big a page is, and DynamoDB caps the same way.
- **Each call reads the head as the step has left it (90%).** The `Transaction` promises a step sees its own appends;
  Mnesia's continuation does not, and ours needs none.
- **The page size is the plain read's `pageSize(settings)`, no new setting (90%).** The owner said the same default;
  `limits.bytes` already sets it ("every limit is a setting" holds).
- **No walk helper in `@kalfa/ledger` (75%).** Above.

## What this cannot tell us

- What a page costs in heap on workerd. No law measures bytes; L6, Q17 and C18 count rows. `PAGE_BYTES` is still 2832's
  guess.
- The time a long walk takes. A step that walks a whole long stream still holds the object's one transaction for every
  page; at the default limit a page is 2 entries, so a cold membership admission over `n` changes runs about `n / 2`
  statements. Memory is bounded; time is not.
- What a caller does with what it walks. Program's `factsIn` still gathers every decoded fact into one array; facts are
  small, but that is the caller's memory, not the page's.

## Open questions

None for the owner: the shape is the owner's, and D1 and D2 follow decided types. For the lead:

1. C18 on workerd, or the stand-in alone? Lean: keep C18, 75%.

## Findings

None outside the ticket. The ledger's own docs that say a step's read gives "a plain list of entries"
(`docs/reference/Ledger.md:128`) and the glossary's **Read** are in this plan's files.
