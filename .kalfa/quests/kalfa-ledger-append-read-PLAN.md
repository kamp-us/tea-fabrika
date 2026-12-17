Approved by the lead agent, builds ticket 2082 slice 2, the memory ledger and its law suite; body 6988f1e8c953
Plancheck-Version: 3

# Plan: @kalfa/ledger, the memory ledger and the laws every provider passes (ticket 2082, slice 2)

This is the kalfa packages (`kalfa/`), new work. It is not today's frozen version and not `next/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2082. Slice 1, the shapes, landed as
https://github.com/kamp-us/tea-fabrika/pull/2314: `EntryId`, `EntryName`, `child`, `Revision`, `Position`, `Metadata`,
`NewEntry`, `Entry`, `Placed`, the nine errors with `Refusal` and `Failure`, `Settings` with `defaults`, and the `Ledger`
service with `append` and `read`. Nothing provides `Ledger` yet. This pull request is slice 2: the memory ledger
(`@kalfa/ledger/memory`), the laws every provider passes (`@kalfa/ledger/test`), the spans, and `expectedRevision` at
work. It closes the ticket. One pull request: about 250 product lines, and it lands whole.

The approved plan of slice 1, `.kalfa/quests/kalfa-ledger-append-PLAN.md`, already sketched this slice. This plan
re-checks that sketch against the code as built on main and changes four things, each named under "What changed from
slice 1's sketch". Today's ledger in `next/packages/libfabrika/src/ledger/` is read as a map and left alone (issue 1866).

Words: `kalfa/ledger/GLOSSARY.md` (log, stream, entry, entry id, entry type, metadata, revision, position, head, append,
read, expected revision, revision conflict, refusal, failure) and the Shared names, `kalfa/GLOSSARY.md`.

```ts
import { EntryId, Ledger, Revision } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import * as LedgerTest from "@kalfa/ledger/test";
// The whole idea, a sketch. Calls named here were read in Effect 4.1.3; nothing was type-checked.
import { Effect, Stream } from "effect";

const program = Effect.gen(function* () {
  const ledger = yield* Ledger;
  const placed = yield* ledger.append(
    "ci/requests",
    EntryId.make("req-7f3a"),
    { type: "Requested", body: { commit: "abc123" } },
    { expectedRevision: Revision.make(0) },
  ); // Placed { revision: 1, position: 1 }
  const entries = yield* Stream.runCollect(
    ledger.read("ci/requests", Revision.make(0), { types: ["Requested"] }),
  );
  return { placed, entries };
}).pipe(Effect.provide(MemoryLedger.layer())); // limits.bytes defaults to 2,000,000

// In MemoryLedger.test.ts, and later in 2087's SQLite and 2088's object, the same laws:
LedgerTest.suite(
  "memory",
  { ledger: (settings) => MemoryLedger.layer(settings) },
  { runs: 200, timeout: 60_000 },
);
LedgerTest.spans(
  "memory",
  { ledger: (settings) => MemoryLedger.layer(settings) },
  { runs: 100, timeout: 60_000 },
);
```

## Doubts, at the top

Each is a call this plan takes and builds on. Each is under 80% sure, so it says what would settle it.

- **The memory `read` takes its entries when it runs (75%).** It is `Stream.unwrap` over one `Effect.fn("ledger.read")`
  step that copies the entries after `after`, so the span covers taking them, and an append made while the caller
  consumes the stream is not in it. Today's referee reads in pages. The laws hold only "after, oldest first, once", which
  both ways keep. What settles it: 2087's plan, if a page-by-page read must make one span per page. This was the lead's
  call at signing slice 1, kept here.
- **A bad `after` sent past the types is a defect, not a typed error (75%).** `read`'s error type is
  `EmptyTypes | Failure`, so a `-1` or `1.5` through a cast has no typed home. A defect that names `after` is loud, as
  the plan rules ask of a type hole. What settles it: the first wire provider (2090), whose decode refuses it before the
  ledger sees it, which may want a typed error instead.
- **`Subject` gives a `Layer<Ledger, E>` with no requirements (75%).** The suite provides nothing, so a provider that
  needs a database, a stub or a socket closes over it inside its subject. What settles it: 2088's plan, if Cloudflare's
  local runtime needs a scope the suite must own.

## What changed from slice 1's sketch

1. **The law ids.** Slice 1 used `R1` for the refusal wrapper (in the package's `Errors.test.ts`), and `V1`, `F2` and
   `F3` for other laws. So the expected-revision laws are `K1` to `K4`, not `R1` to `R4`, and P1 is amended in place, not
   joined by a `P2`. `node oxlint-plugins/law-ids.ts` holds the ids.
2. **The state is one `Ref` of immutable data, changed by one `Ref.modify` per append (85%).** Slice 1's sketch kept
   mutable maps inside one `Effect.sync`. The repo's pattern says state many fibers touch is a `Ref`, and puts the read
   and the write in one `Ref.modify` so the two-step shape cannot be spelled (`.kalfa/patterns/effect-state-and-time.md`,
   citing phoenix's "a race between two synchronous ops"). Immutable state also gives 2083's transaction its rollback for
   free: a step runs on the state it read, and a step that throws leaves the `Ref` as it was. The cost: each append copies
   one stream's id table, which is nothing at a test's or a small tool's size.
3. **The check and the decision are two pure functions in `internal/checks.ts`, each answering a `Result` (85%).**
   `check` runs steps 1 to 8 and `decide` runs steps 9 and 10, as the repo's pattern says a domain rule does
   (`.kalfa/patterns/effect-pure-domain-returns-result.md`). 2087's SQLite and 2083's transaction call the same two, so no
   provider writes the order again.
4. **The system attribute is `messaging.system.name` (85%).** OpenTelemetry's registry marks `messaging.system`
   deprecated, "Replaced by `messaging.system.name`" (https://opentelemetry.io/docs/specs/semconv/registry/attributes/messaging/,
   fetched while planning). Slice 1's sketch, written from memory, had the old name.

## Searched first

- The ticket whole, with the owner's comment of 2026-11-23 (`type`, not `_tag`; `types` on read). Slice 1's plan whole,
  with its "Lead's calls at signing" and "Amendments after review round 1". Pull request 2314's body.
- Sibling tickets for what they need from this slice: 2083 (a transaction reuses the checks and needs rollback), 2084
  (metadata takes no part in a resend), 2085 (admissions run after the id check and before the keep), 2086 (`wait` and
  `streams` join the memory ledger), 2087, 2088 and 2090 (each runs every law in `/test` through its own provider, so the
  laws assume nothing of memory).
- Decisions 1807, 1881, 1882 and 0090 whole; 1878, 1885 and 1889 by their hits.
- `rg -il` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` and every
  `kalfa/*/GLOSSARY.md` for "expected.?revision|RevisionConflict", "memory ledger|MemoryLedger|ledger/memory",
  "LedgerTest|ledger/test", "arrivedAt|arrived at", "resend|IdReused|id reused" and "withTracerEnabled|tracer off".
  Every hit read. Patterns read: `effect-state-and-time.md`, `effect-services-and-layers.md`,
  `effect-pure-domain-returns-result.md`, `settings.md`.
- The code as built on main (795231c73): every file under `kalfa/ledger/src/`, the ledger's three overrides in
  `.oxlintrc.json` (the package, `EntryId.ts`, and `LedgerTest.ts`), and the L1 lint law, which already lists
  `MemoryLedger.ts`, `internal/checks.ts` and `LedgerTest.ts`. So no lint rule changes in this slice.
- The sibling that has `/memory` and `/test`: `@kalfa/secrets` (its `MemoryStore.ts`, built fresh per layer build with
  `Layer.effectContext`; its `StoreTest.ts` with `Subject`, `SuiteOptions` and `suite`, importing its own test support;
  its manifest's optional peers). The span recorders in `@kalfa/git`'s `Laws.test-support.ts` and
  `@kalfa/github`'s `GitHub.test-support.ts` (`Tracer.make` holding spans in an array).
- Installed versions in `pnpm-lock.yaml`: `effect` 4.1.3 (patched; nothing here leans on the patch), `vitest` 5.0.5
  (patched), `fast-sha256` 1.3.0. In Effect 4.1.3, read: `node_modules/effect/AGENTS.md` (Effect.fn, services, streams,
  observability, testing); `Ref.modify` (`[result, next]`, atomic); `HashMap.get` and `HashMap.set`; `Chunk.append`;
  `Effect.withTracerEnabled`; `Effect.annotateCurrentSpan`; `Tracer.make`; `Stream.unwrap`; `Stream.fromIterable`;
  `Clock.currentTimeMillis`; `TestClock.setTime` and `TestClock.adjust`; `onExcessProperty: "error"` in the parse options.

## How others do it

- **EventStoreDB, now KurrentDB** (from memory, not fetched this round; slice 1's plan cites its docs):
  `appendToStream(stream, events, { expectedRevision })`, a mismatch fails with the expected and the actual revision, a
  stream revision counts inside a stream and the log position across all. The option, `0` for an empty stream and the
  two numbers in the refusal are taken; `"any"` is leaving the option out.
- **Erlang/OTP** (from memory): one process owns the log (`disk_log` behind a `gen_server`) and handles one append at a
  time, so the check and the write never interleave. Here one `Ref.modify` per append is that one step.
- **Elm**: no storage of its own; nothing to take.
- **Effect** (read in 4.1.3): `effect/eventlog`'s `EventJournal.makeMemory` keeps entries in memory and writes in one
  step; its ids are made by the journal, which issue 1864 rules out, so it is a model, not a dependency. A shared law
  suite run by each provider is how `@kalfa/secrets` does it, after Effect's own provider-agnostic tests.
- **OpenTelemetry messaging spans** (fetched while planning,
  https://opentelemetry.io/docs/specs/semconv/messaging/messaging-spans/): `messaging.system.name`,
  `messaging.operation.name`, `messaging.operation.type` (one of `create`, `send`, `receive`, `process`, `settle`),
  `messaging.destination.name`, `messaging.message.id` for a one-message span, `messaging.batch.message_count` for a
  batch, and `error.type` only when the operation failed.

## The shape

### Files

```text
kalfa/ledger/src/
  internal/checks.ts   new: check (steps 1 to 8) and decide (steps 9 and 10), pure, each a Result
  internal/spans.ts    new: the span attribute names
  MemoryLedger.ts      new: the /memory entry point, `layer`
  LedgerTest.ts        new: the /test entry point, `Subject`, `SuiteOptions`, `suite`, `spans` (the tests step's)
  index.ts, Ledger.ts  a doc line each: "the next slice" becomes the entry points' names
```

```jsonc
// kalfa/ledger/package.json after this slice, a sketch: two exports and two optional peers join slice 1's manifest.
"exports": { ".": "./src/index.ts", "./memory": "./src/MemoryLedger.ts", "./test": "./src/LedgerTest.ts",
             "./package.json": "./package.json" },
"peerDependencies": { "@effect/vitest": "catalog:", "effect": "catalog:", "vitest": "catalog:" },
"peerDependenciesMeta": { "@effect/vitest": { "optional": true }, "vitest": { "optional": true } }
```

No lockfile change: the peers are dev dependencies already, and no package is added.

### The checks, pure

```ts
// kalfa/ledger/src/internal/checks.ts, a sketch.
/** An entry that passed every check: what a provider keeps, with its body and metadata as JSON text. */
export interface Checked {
  readonly stream: string
  readonly id: EntryId
  readonly type: string
  readonly body: string          // JSON.stringify of the body
  readonly metadata: string      // JSON.stringify of the metadata, "{}" when left out
  readonly bytes: number         // the UTF-8 count of step 8
  readonly expected: Option.Option<Revision>
}

/** Steps 1 to 8: the first wrong part, or the size, refuses. Never throws, for any input. */
export const check: (stream: unknown, id: unknown, entry: unknown, options: unknown, settings: Settings)
  => Result.Result<Checked, BadEntry | TooBig>

/** What the stream already holds under this id, if anything, as a provider looked it up. */
export interface Found { readonly type: string; readonly body: string; readonly placed: Placed }

/** Steps 9 and 10: a resend, a reused id, a conflict, or the revision the entry is kept at. */
export const decide: (found: Found | undefined, head: Revision, checked: Checked)
  => Result.Result<Fresh | Resent, IdReused | RevisionConflict>
export class Fresh  extends Data.TaggedClass("Fresh")<{ readonly revision: Revision }> {}
export class Resent extends Data.TaggedClass("Resent")<{ readonly placed: Placed }> {}
```

`Fresh` and `Resent` are internal, so they are never on a wire; `Data.TaggedClass` is enough (80%). The build may make
them `Schema.TaggedClass` if a lint rule asks.

### One append, step by step

Every provider keeps this order. The first refusal wins, and a refused append keeps nothing. Slice 1's README and the
`Settings` doc already state the byte count; this order is slice 1's approved plan, unchanged.

```text
inside Effect.fn("ledger.append"), so a refusal leaves its span too:
check:
 1. stream: non-empty, well-formed text (String.prototype.isWellFormed)   else BadEntry "stream"            (e)
 2. id: decodes as EntryId                                                else BadEntry "id"                (f)
 3. entry: a plain object (prototype Object.prototype or null) whose own
    keys are type, body and, maybe, metadata                              else BadEntry "entry"             (g)
 4. type: non-empty, well-formed text                                     else BadEntry "type"              (h)
 5. body: Schema.Json                                                     else BadEntry "body"              (c)
 6. metadata: Metadata                                                    else BadEntry "metadata"          (i)
 7. expectedRevision, when given: decodes as Revision                     else BadEntry "expectedRevision"  (j)
 8. bytes = UTF-8 bytes of stream + id + type + body's JSON + metadata's JSON
    bytes <= settings.limits.bytes                                        else TooBig { bytes, limit }      (k)
read the clock: now = Clock.currentTimeMillis
in one Ref.modify, so nothing runs between the decision and the keep:
decide:
 9. the stream holds this id: same type and body, as parsed JSON, equal -> Resent: the first Placed         (b), (l)
                              another type or another body              -> IdReused                         (m)
10. expectedRevision given and not the head's revision                  -> RevisionConflict { expected, actual }  (r), (s)
keep:
11. revision = head + 1, position = log head + 1, arrivedAt = max(now, last arrivedAt)  -> Placed           (o), (q)
```

- Step 9 compares `type` and body and never metadata, as 2084's ticket says. Equality is `Equal.equals` on the parsed
  JSON, so key order and `-0` do not make a body different (slice 1's probe).
- Step 9 runs before step 10, so a writer that lost its answer is never refused by its own entry, even with a stale
  `expectedRevision`.
- Admissions (2085) will run between steps 10 and 11, inside the same modify, so a conflict runs no admission and
  charges nothing.
- A conflict is answered once. The ledger never tries again on its own (K3).

### The memory ledger

```ts
// kalfa/ledger/src/MemoryLedger.ts, a sketch.
interface Kept {                     // one entry as the memory ledger holds it: JSON as text, as a SQLite row will
  readonly id: EntryId; readonly stream: string; readonly revision: Revision; readonly position: Position
  readonly arrivedAt: number; readonly type: string; readonly body: string; readonly metadata: string
}
interface Held { readonly entries: Chunk.Chunk<Kept>; readonly ids: HashMap.HashMap<EntryId, number> }
interface State { readonly position: Position; readonly arrivedAt: number; readonly streams: HashMap.HashMap<string, Held> }

/** A new, empty memory ledger. A setting the schema refuses dies here, naming limits.bytes. Each build starts empty. */
export const layer: (settings?: Settings) => Layer.Layer<Ledger>
```

- `layer` checks its settings with `Schema.is(Settings)` when it is built. A value the types let through but the schema
  refuses (`0`, `-1`, `1.5`, `NaN`, `Infinity`, text, all through a cast) dies with a defect that names `limits.bytes`
  (80%, slice 1's approved call): it is the code's mistake, not a failure a caller handles.
- `read(stream, after, options)`: an empty `types` fails as `EmptyTypes` (the lead's call at signing slice 1); a bad
  `after` through a cast dies naming `after` (a doubt at the top); a stream that step 1 would refuse reads nothing, since
  nothing can be kept there (80%). Each entry's body and metadata are parsed again on the way out, so a caller that
  changes what it sent or what it read changes nothing kept (class (d)).
- It logs nothing, and raises no `Failure`: nothing in memory can fail to answer.

### Spans

Made with `Effect.fn`, named as decision 1807 says. An attribute is set only once the check for its value has passed, so
a refused stream name or id never reaches a span. The names live in `internal/spans.ts`, so 2087 and 2088 use the same.

| Span            | Always                                                                                                                 | Once checked                                                                                                                                               | On the answer                                                                                                                                                                                                                                                                   |
| --------------- | ---------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ledger.append` | `messaging.system.name` `kalfa.ledger`, `messaging.operation.name` `append`, `messaging.operation.type` `send`         | `messaging.destination.name` (step 1), `messaging.message.id` (2), `kalfa.ledger.type` (4), `kalfa.ledger.expected_revision` (7), `kalfa.ledger.bytes` (8) | `kalfa.ledger.answer` `placed` or `resent`, with `kalfa.ledger.revision` and `kalfa.ledger.position`; on a refusal `error.type` its `_tag`, `kalfa.ledger.limit` for `TooBig`, `kalfa.ledger.actual_revision` for `RevisionConflict`, and the span ends failed with the refusal |
| `ledger.read`   | `messaging.system.name`, `messaging.operation.name` `read`, `messaging.operation.type` `receive`, `kalfa.ledger.after` | `messaging.destination.name`, `kalfa.ledger.types` (when given)                                                                                            | `messaging.batch.message_count`, the count given; on `EmptyTypes`, `error.type`                                                                                                                                                                                                 |

A stream name, an id and a type are names: they go into spans, and the README says no secret may be one. A body,
metadata and a slot never do.

### The suite in `/test`

```ts
// kalfa/ledger/src/LedgerTest.ts, a sketch; the tests step's to shape.
export interface Subject<E> {
  /** A new, empty ledger with these settings: one for each run of each law. */
  readonly ledger: (settings: Settings) => Layer.Layer<Ledger, E>
}
export interface SuiteOptions { readonly runs: number; readonly timeout: number }
/** The behavior laws every provider passes, through any stub or connection. */
export const suite: <E>(name: string, subject: Subject<E>, options: SuiteOptions) => void
/** The span and log laws, run where the Ledger's own spans are made (2088 and 2090 run them on the Ledger's side). */
export const spans: <E>(name: string, subject: Subject<E>, options: SuiteOptions) => void
```

## One value traced: CI records a request, a second caller loses the race, the first sends again

1. The log holds 4 entries on other streams. CI read `ci/requests`, found it empty, and appends
   `("ci/requests", "req-7f3a", { type: "Requested", body: { commit: "abc123" } }, { expectedRevision: 0 })`.
2. `check` passes steps 1 to 7. Step 8 counts `11 + 8 + 9 + 19 + 2 = 49` bytes (stream, id, type,
   `{"commit":"abc123"}`, `{}`), under 2,000,000. The span has the stream, the id, the type, expected revision 0, 49 bytes.
3. The clock reads `now`. In one `Ref.modify`: `decide(undefined, 0, checked)` is `Fresh { revision: 1 }`; the state
   gains the entry at revision 1, position 5, `arrivedAt` `max(now, last)`. The span says `placed`, 1, 5. The answer is
   `Placed { revision: 1, position: 5 }`.
4. A second caller had also read the empty stream, and appends `req-9b2c` with `expectedRevision: 0`. `check` passes;
   `decide(undefined, 1, checked)` is `RevisionConflict { expected: 0, actual: 1 }`. The modify returns the state as it
   was. The span ends failed with `error.type` `RevisionConflict` and `kalfa.ledger.actual_revision` 1. The caller reads
   again, sees `req-7f3a`, and stops.
5. CI lost its first answer and sends step 1 again, still with `expectedRevision: 0`. `decide(found, 1, checked)`
   finds the same type and an equal body and answers `Resent { placed: Placed { revision: 1, position: 5 } }`, keeping
   nothing. The span says `resent`.
6. `read("ci/requests", 0, { types: ["Requested"] })` gives one entry: `{ id: "req-7f3a", stream: "ci/requests",
   revision: 1, position: 5, arrivedAt, type: "Requested", body: { commit: "abc123" }, metadata: {} }`. The read span has
   `messaging.batch.message_count` 1.

## Generators

Every generator is an Effect `Arbitrary` in `kalfa/ledger/src/Ledger.test-support.ts`, beside slice 1's, so the
package needs no fast-check. Each law applies to each drawn value one value made for every class it names, so every
class is reached in every run, as slice 1's laws do. A class aimed at one check passes every check before it, in the
order under "One append, step by step".

- `bodies`: (a) JSON bodies of every kind: `null`, booleans, integers and floats at their edges, `-0`, strings with
  quotes, backslashes, control characters, U+2028, a lone surrogate and an emoji, arrays and objects nested up to 64
  levels, and one 2,000-level array; (b) JSON-equal variants of a kept body: keys in another order, `-0` for `0`, a
  null-prototype object, an own `__proto__` key from `JSON.parse`; (c) bodies `Schema.Json` refuses, in an entry right in
  every other way: `NaN`, `Infinity`, a `BigInt`, `undefined` in an array, a sparse array, a `Date`, an object with
  `toJSON`, a class instance, a `Map`; (d) the caller changes its body and metadata objects after the append, and changes
  an entry it read.
- `shapes`, each right in every part checked before it: (e) a stream that is empty, not text, or holds a lone
  surrogate; (f) an id through a cast that is empty, 256 characters, or holds a space, `/`, `é` or a NUL; (g) an entry
  that is `null`, an array or text, has an extra own key (`by`, `seen`, `sentAt`), or has `type` and `body` only on its
  prototype; (h) a `type` that is empty, not text, or holds a lone surrogate; (i) metadata that is not a record, or a slot
  that is no JSON; (j) an `expectedRevision` through a cast of `-1`, `1.5`, `NaN` or text.
- `sizes`: (k) under a drawn small limit of 64 to 4,096 bytes, entries counting exactly the limit minus one, the limit
  and the limit plus one, built from 1-, 2-, 3- and 4-byte characters and JSON escapes, spread over stream, id, type,
  body and metadata, so characters never equal bytes.
- `histories`: (l) a resend of a kept entry, same stream, id, type and body, after 0 to 50 other appends to the same and
  other streams, with other metadata, and with no option, the right `expectedRevision` or a stale one; (m) the same stream
  and id with one changed leaf deep in the body, or another `type`, each also with a stale `expectedRevision`; (n) the
  same id and body on another stream.
- `interleavings`: (o) 2 to 40 appends over 2 to 5 streams in a drawn order, so a stream's revisions and positions part
  after the first append to another stream; (p) reads after 0, after a middle revision, at the head and past it, with no
  types, one type, several, and a type no entry has; (q) the clock moved forward, held still, and set back between
  appends with `TestClock.setTime`.
- `conditions`: (r) `expectedRevision` equal to the head, below it, above it, and `0` on an empty and on a non-empty
  stream; (s) 2 to 6 callers that read the same head and append at once with it, each under its own new id, on an empty
  and on a non-empty stream.
- `reads`: (t) an `after` through a cast of `-1`, `1.5`, `NaN` or text; (u) a read of a stream name step 1 refuses;
  (v) `types` through a cast as an empty list.
- `settings`: (w) limits through a cast of `0`, `-1`, `1.5`, `NaN`, `Infinity` and text.
- `changing`, a lead amendment of 2026-11-28, approved after the recheck: (z) a body or metadata that changes as it is
  read: a `toJSON`, a getter or a Proxy that answers another value at each read, so the value the check sees is not the
  one a later read sees.
- `secretFlows`: (y) a generated secret text in the body and in a metadata slot of an entry that is kept, resent,
  refused as `IdReused`, refused as `TooBig`, refused as `BadEntry` for its metadata, and refused as
  `RevisionConflict`. Each is looked for as is, JSON-escaped, base64, base64url and `encodeURIComponent`, with slice 1's
  `needles` and `showsAny`.

No law waits on real time: the clock is `TestClock`, and K3 moves it with `TestClock.adjust`. Laws in `/test` ask only
that `arrivedAt` never goes back, so a provider whose clock is not Effect's still passes A5; M1 holds the memory ledger
to the `TestClock`'s time.

## Laws

Run caps: every property law runs 100 to 300 runs, in memory, under `it.effect`, as a row says. The tests step reports
any law over 10 s and lowers its runs, never its classes. Laws in `LedgerTest.ts` run through `MemoryLedger.test.ts`'s
calls of `suite` and `spans`.

| Law                                                                                                                                                                                                                                                                                                                                                       | Kind (lint, type or test?) | Generator                                                                                         | Plant                                                                                                                                                                                                                                                                                                                                                                    | Where                                 |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------- |
| P1 (amended), the manifest: slice 1's P1, with the exports now `.`, `./memory`, `./test` and `./package.json`, each a file, and the peers `effect`, `@effect/vitest` and `vitest`, the last two optional and `effect` not                                                                                                                                 | test                       | scenario: the package's own manifest at head; no generated input says what a manifest holds       | drop `./test`: red; make `vitest` a required peer: red; mark `effect` optional: red; point `./memory` at a file that does not exist: red                                                                                                                                                                                                                                 | kalfa/ledger/src/Package.test.ts      |
| L1 (one row added), imports: `internal/spans.ts` joins the list of product files, refusing what `Entry.ts` refuses                                                                                                                                                                                                                                        | lint                       | lint                                                                                              | import `@opentelemetry/api` in `internal/spans.ts`: lint red, then undone                                                                                                                                                                                                                                                                                                | oxlint-plugins/ledger-imports.test.ts |
| A1, placed and read back: each append under a new id answers `Placed` whose revision is the count of entries in its stream and whose position is the count in the log; read gives the entry back with exactly the eight keys, body and metadata equal to the JSON round trip of what was sent, metadata `{}` when none was sent. 300 runs                 | test                       | Effect Arbitrary: bodies                                                                          | store `String(body)`: (a) red; keep `metadata` as `undefined` when none was sent: red; add `sentAt` to each entry read: red                                                                                                                                                                                                                                              | kalfa/ledger/src/LedgerTest.ts        |
| A2, revision and position: over any interleaving of appends to several streams, each stream's revisions are 1 to n with no gap, positions only go up across the log in the order of the appends, and `read(stream, after)` gives that stream's entries with revision above `after`, never chosen by position (today's code has the two swapped). 300 runs | test                       | Effect Arbitrary: interleavings                                                                   | filter reads by position above `after`: (o) red; count revisions across the log: (o) red; count positions inside a stream: (o) red                                                                                                                                                                                                                                       | kalfa/ledger/src/LedgerTest.ts        |
| A3, read: oldest first, each entry once, only above `after`; with types, only entries whose `type` is one of them; a type no entry has gives nothing; at or past the head gives nothing. 300 runs                                                                                                                                                         | test                       | Effect Arbitrary: interleavings                                                                   | read from `after` inclusive: (p) red; keep only entries whose type is the first one named: (p) red; give the newest first: (p) red                                                                                                                                                                                                                                       | kalfa/ledger/src/LedgerTest.ts        |
| A4, a read's own guards: an empty `types` fails with `EmptyTypes` and its message, an `after` through a cast dies with a defect naming `after`, and a stream name step 1 refuses reads nothing; none of them changes what a later read gives. 200 runs                                                                                                    | test                       | Effect Arbitrary: reads                                                                           | treat an empty list as "every type": (v) red; clamp a bad `after` to 0: (t) red; throw on a lone-surrogate stream name: (u) red, a defect                                                                                                                                                                                                                                | kalfa/ledger/src/LedgerTest.ts        |
| A5, the clock: as the position goes up, `arrivedAt` never goes down, whatever the clock does between appends. 200 runs                                                                                                                                                                                                                                    | test                       | Effect Arbitrary: interleavings                                                                   | take the clock as it is, with no max over the last `arrivedAt`: (q) red                                                                                                                                                                                                                                                                                                  | kalfa/ledger/src/LedgerTest.ts        |
| A6, the ledger keeps its own copy: a change the caller makes to its body or metadata after an append, or to an entry it read, changes nothing a later read gives. 200 runs                                                                                                                                                                                | test                       | Effect Arbitrary: bodies                                                                          | keep the caller's objects by reference and parse nothing on the way out: (d) red                                                                                                                                                                                                                                                                                         | kalfa/ledger/src/LedgerTest.ts        |
| B1, a badly shaped entry: each entry of (e) to (j) and (c) fails with `BadEntry` naming its part, never a defect; nothing is kept (a read shows no new entry and the next append takes the next position). 300 runs                                                                                                                                       | test                       | Effect Arbitrary: shapes                                                                          | skip the well-formed check on the stream: (e) red; check the id's length only: (f) red; read `type` through the prototype: (g) red; let an extra key through: (g) red; let an empty type through: (h) red; skip the `Schema.Json` check, so a `BigInt` throws in `JSON.stringify`: (c) red, a defect; skip the metadata check: (i) red; skip the option's check: (j) red | kalfa/ledger/src/LedgerTest.ts        |
| B2, the size limit is the setting: under a small drawn limit, an entry whose count is at the limit is kept, and one byte over fails with `TooBig` carrying the count and the limit, keeping nothing. 300 runs                                                                                                                                             | test                       | Effect Arbitrary: sizes                                                                           | count UTF-16 units with `.length`: (k) red; refuse at the limit with `>=`: (k) red; leave metadata out of the count: (k) red; read `defaults` in place of the setting: (k) red                                                                                                                                                                                           | kalfa/ledger/src/LedgerTest.ts        |
| B3, a bad setting fails loudly: building the memory ledger with each limit of (w) dies with a defect that names `limits.bytes`, and appends nothing. 100 runs                                                                                                                                                                                             | test                       | Effect Arbitrary: settings                                                                        | build with no check, so a limit of `1.5` runs: (w) red                                                                                                                                                                                                                                                                                                                   | kalfa/ledger/src/MemoryLedger.test.ts |
| B4 (lead amendment, 2026-11-28, approved after the recheck), a body or metadata that changes as it is read: an append whose body or metadata is another value at a later read answers `Placed` or `BadEntry` for that part, never a defect; a read of the stream works, and its metadata is a record; the next append is kept. 100 runs                   | test                       | Effect Arbitrary: changing                                                                        | keep the text `JSON.stringify` gave of the metadata with no read back: (z) red                                                                                                                                                                                                                                                                                           | kalfa/ledger/src/LedgerTest.ts        |
| C1, a resend: the same stream, id, type and body, sent again after any other appends, with other metadata, with a JSON-equal body, and with a stale `expectedRevision`, gets the first `Placed`, keeps nothing new, and the entry keeps its first metadata. 300 runs                                                                                      | test                       | Effect Arbitrary: histories                                                                       | compare bodies by their JSON text: (b) red, keys in another order; check the revision before the id: (l) red, a stale option is a conflict; keep the newest metadata: (l) red                                                                                                                                                                                            | kalfa/ledger/src/LedgerTest.ts        |
| C2, a reused id: the same stream and id with another body or another `type` fails with `IdReused`, also with a stale `expectedRevision`, and keeps nothing. 300 runs                                                                                                                                                                                      | test                       | Effect Arbitrary: histories                                                                       | leave `type` out of the comparison: (m) red; check the revision before the id: (m) red, a conflict comes back                                                                                                                                                                                                                                                            | kalfa/ledger/src/LedgerTest.ts        |
| C3, an id per stream: the same id and body on another stream is another entry, with its own `Placed`. 200 runs                                                                                                                                                                                                                                            | test                       | Effect Arbitrary: histories                                                                       | keep ids in one table for the whole log: (n) red                                                                                                                                                                                                                                                                                                                         | kalfa/ledger/src/LedgerTest.ts        |
| K1, the expected revision: an append with `expectedRevision` equal to the head's revision is kept; below or above it fails with `RevisionConflict { expected, actual }`, `actual` the head's revision now, keeps nothing, and leaves no gap: the next append with `actual` is kept at `actual + 1`. 300 runs                                              | test                       | Effect Arbitrary: conditions                                                                      | keep when expected is at or below the head: (r) red; take `0` as "any": (r) red, a non-empty stream keeps it                                                                                                                                                                                                                                                             | kalfa/ledger/src/LedgerTest.ts        |
| K2, two callers at the same head: 2 to 6 callers read the same head and append at once (`Effect.all` with unbounded concurrency), each with that head as its `expectedRevision`; exactly one entry is kept, every other caller gets `RevisionConflict` with `actual` one above the head, and a read after it shows the winner's entry. 200 runs           | test                       | Effect Arbitrary: conditions                                                                      | in the memory ledger, split the modify into `Ref.get`, `Effect.yieldNow` and `Ref.set`: (s) red, two are kept                                                                                                                                                                                                                                                            | kalfa/ledger/src/LedgerTest.ts        |
| K3, no retry by the ledger: after a conflict the stream is unchanged, also after the clock moves an hour. 100 runs                                                                                                                                                                                                                                        | test                       | Effect Arbitrary: conditions                                                                      | on a conflict, append again at the new head: (r) red                                                                                                                                                                                                                                                                                                                     | kalfa/ledger/src/LedgerTest.ts        |
| K4, an empty stream: `expectedRevision` `0` keeps the first entry, and another caller's `0` on the same stream then fails with `RevisionConflict { expected: 0, actual: 1 }`. 200 runs                                                                                                                                                                    | test                       | Effect Arbitrary: conditions                                                                      | treat `0` as "no check": (r) red                                                                                                                                                                                                                                                                                                                                         | kalfa/ledger/src/LedgerTest.ts        |
| M1, the memory ledger itself: `layer()` keeps an entry that counts exactly 2,000,000 bytes and refuses 2,000,001 as `TooBig` with that limit; `arrivedAt` is the `TestClock`'s time whenever the clock moved forward; each build of the layer starts empty; it passes `suite` and `spans`                                                                 | test                       | scenario: the default limit and the clock are one value each; the suites carry the generated laws | make the default 2,000,001: red; keep state in the module, between builds: red; read `Date.now()`: red                                                                                                                                                                                                                                                                   | kalfa/ledger/src/MemoryLedger.test.ts |
| S1, the append span: each append ends exactly one span named `ledger.append`, also when refused, with the attributes of the table under "Spans" for its answer and no other `kalfa.ledger.*` or `messaging.*` key; a refusal's span ends failed with that refusal. 300 runs                                                                               | test                       | Effect Arbitrary: histories                                                                       | check the shape before entering the span: (e) red, a refusal leaves none; drop `kalfa.ledger.expected_revision`: (r) red; write `messaging.system`: red; name it `ledger.write`: red                                                                                                                                                                                     | kalfa/ledger/src/LedgerTest.ts        |
| S2, the read span: each read run to its end ends exactly one span named `ledger.read`, with the stream, `after`, the types when given, and the count of entries given; an `EmptyTypes` read's span ends failed with `error.type`. 200 runs                                                                                                                | test                       | Effect Arbitrary: interleavings                                                                   | count the stream's entries, not the ones given: (p) red; leave `error.type` off the failed read: (v) red                                                                                                                                                                                                                                                                 | kalfa/ledger/src/LedgerTest.ts        |
| S3, the tracer off: appends and reads under `Effect.withTracerEnabled(false)` leave the tracer held in memory empty, while the same calls with it on make spans (decision 1882). 100 runs                                                                                                                                                                 | test                       | Effect Arbitrary: interleavings                                                                   | turn tracing on again inside `append` with `Effect.withTracerEnabled(true)`: (o) red                                                                                                                                                                                                                                                                                     | kalfa/ledger/src/LedgerTest.ts        |
| X1, [secrets] spans hold no body or metadata: for every flow of (y), no span name, attribute, event, or failure text as the tracer keeps it (the error's message and `Cause.pretty` with its stack) holds the secret in any form. 300 runs                                                                                                                | test                       | Effect Arbitrary: secretFlows                                                                     | annotate the span with the body's JSON: (y) red; annotate a refused entry's metadata: (y) red                                                                                                                                                                                                                                                                            | kalfa/ledger/src/LedgerTest.ts        |
| X2, [secrets] logs hold no body or metadata: for every flow of (y), no line at any level of a recording logger holds the secret in any form. 300 runs                                                                                                                                                                                                     | test                       | Effect Arbitrary: secretFlows                                                                     | `Effect.logDebug` the entry on `IdReused`: (y) red                                                                                                                                                                                                                                                                                                                       | kalfa/ledger/src/LedgerTest.ts        |
| X4, [secrets] refusals hold no body or metadata: for every refused flow of (y), `Cause.pretty` of the exit, `String`, `JSON.stringify` and `Inspectable.format` of the refusal, every text reachable from its own properties, and its `cause` chain hold the secret in no form. 300 runs                                                                  | test                       | Effect Arbitrary: secretFlows                                                                     | carry the body in `IdReused`: (y) red; set `BadEntry`'s cause to the `SchemaError`: (y) red                                                                                                                                                                                                                                                                              | kalfa/ledger/src/LedgerTest.ts        |

No law here needs the real machine. Every law runs on the memory ledger on every pull request; providers that need a
real resource (2087's files, 2088's local runtime) bring their own `.integration.` files and run this suite there.

### Each acceptance criterion and its law

Slice 1's laws (D1 to D6, I1 to I3, E1, F1 to F3, V1, X3, R1, L1 to L3) hold the shapes. This slice adds the behavior.

| Ticket's criterion                                                                                                                                 | Laws                               |
| -------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| `append` answers `Placed` or a `Refusal` or a `Failure`; no form without an id                                                                     | D1 (slice 1), A1                   |
| `{ expectedRevision }` last; `0` is an empty stream; equal is kept; without it no check                                                            | D2 (slice 1), K1, K4, A1           |
| a moved head is `RevisionConflict` with the head now; nothing kept; no retry (no admission exists before 2085, and step 10 runs before admissions) | K1, K3                             |
| two callers at the same head: one kept, the other conflicts, reads again and sees it                                                               | K2                                 |
| a conflict leaves no gap; the next append at the new head is kept                                                                                  | K1                                 |
| a resend with a stale `expectedRevision` gets the first `Placed`; another body is `IdReused`, checked first                                        | C1, C2                             |
| an empty stream: `0` keeps the first, another `0` conflicts                                                                                        | K4                                 |
| `EntryId`, `EntryName` and `child`                                                                                                                 | I1 to I3, D5 (slice 1)             |
| `read(stream, after, { types? })`: after a revision, oldest first, once; types filter                                                              | A3, A4                             |
| an entry read back has exactly the eight keys                                                                                                      | A1, D4 (slice 1)                   |
| revisions from 1 with no gaps, positions only up; read by revision, never position                                                                 | A2                                 |
| `arrivedAt` is the ledger's clock and never goes back                                                                                              | A5, M1                             |
| an id is unique in its stream; resend after many appends; another body `IdReused`; another stream another entry                                    | C1, C2, C3                         |
| `BadEntry`; `TooBig`; the limit a setting, default 2,000,000, laws with a small one                                                                | B1, B2, B3, M1                     |
| errors are `Schema.TaggedError`s; the unions; wrapping                                                                                             | F1 to F3, E1, D6, X3, R1 (slice 1) |
| spans with `Effect.fn`, messaging names first, `kalfa.ledger.expected_revision`, names and numbers only                                            | S1, S2, X1, L1                     |
| tracer off: no span                                                                                                                                | S3                                 |
| the core, `/memory` and `/test` import no kalfa package but `@kalfa/diagnostics/Hidden`                                                            | L1, P1                             |

## Is this a setting?

- The size limit: yes, `limits.bytes` on the layer, as slice 1 built it.
- The check order, the resend rule and the byte count: no, they are the protocol; a provider that counted otherwise would
  refuse what another keeps.
- The span names and attributes: no. Decision 1807 fixes the form, and a reader of traces must find the same names on
  every provider.
- The memory ledger's size: no setting; it holds what the test or tool puts in it.
- The suite's runs and timeout: yes, already, as `SuiteOptions`, which each provider passes.

## What fact is lost if it is not recorded now

- **When an entry arrived, on the ledger's own clock.** `arrivedAt` is kept from the first entry; it cannot be rebuilt.
- **Each package's slots.** `metadata` is kept whole from the first entry, though nothing fills it until 2084.
- **That an append was conditional, and on what.** Only in the span (`kalfa.ledger.expected_revision`). The memory
  ledger loses its log when its process ends, so only the span of a real provider keeps it.
- **A refused append.** Only its span. A refusal is an answer, not a fact of the log, so the log promised nothing here.

## Files

| File                                    | Owner | Product lines expected | Change                                                                                                                                        |
| --------------------------------------- | ----- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| kalfa/ledger/src/internal/checks.ts     | build | 100                    | new: `Checked`, `Found`, `check`, `decide`, `Fresh`, `Resent`                                                                                 |
| kalfa/ledger/src/internal/spans.ts      | build | 20                     | new: the attribute names of the span table                                                                                                    |
| kalfa/ledger/src/MemoryLedger.ts        | build | 120                    | new: `layer`, the state, `append` and `read` with their spans                                                                                 |
| kalfa/ledger/src/index.ts               | build | 2                      | the doc names `/memory` and `/test` in place of "the next slice"; no new export                                                               |
| kalfa/ledger/src/Ledger.ts              | build | 2                      | the same doc line                                                                                                                             |
| kalfa/ledger/README.md                  | build | docs                   | the first paragraph says the package is whole; new sections for the memory ledger, the check order, the resend rule, `/test` and the spans    |
| kalfa/ledger/package.json               | tests | tests                  | `./memory` and `./test`, and the optional peers                                                                                               |
| kalfa/ledger/src/Package.test.ts        | tests | tests                  | P1 amended                                                                                                                                    |
| kalfa/ledger/src/Ledger.test-support.ts | tests | tests                  | the generators of `## Generators`, a tracer and a logger held in memory                                                                       |
| kalfa/ledger/src/LedgerTest.ts          | tests | tests                  | new: the `/test` entry point, `Subject`, `SuiteOptions`, `suite` and `spans`, with A1 to A6, B1, B2, C1 to C3, K1 to K4, S1 to S3, X1, X2, X4 |
| kalfa/ledger/src/MemoryLedger.test.ts   | tests | tests                  | new: B3, M1, and the two suites run on the memory ledger                                                                                      |
| oxlint-plugins/ledger-imports.test.ts   | tests | tests                  | L1: one row for `internal/spans.ts`                                                                                                           |
| oxlint-plugins/law-ids.ts               | tests | tests                  | no change: the tests step runs it once its laws are named                                                                                     |
| .oxlintrc.json                          | tests | tests                  | no change: the ledger's three overrides already cover every new file                                                                          |
| package.json                            | tests | tests                  | no change: nothing outside the package imports `@kalfa/ledger` yet, so the root needs no entry (see `## Findings`)                            |
| pnpm-lock.yaml                          | tests | tests                  | no change: no package is added, and the new peers are dev dependencies already                                                                |

No glossary change: this slice coins no domain word. `Subject`, `suite`, `spans`, `layer`, `Fresh`, `Resent`, `Checked`
and `Found` are code names, and "memory ledger" is the industry's in-memory provider.

## Existing tools

- `kalfa/ledger/src/internal/checks.ts`: searched today's `check`, `same` and `decide` in
  `next/packages/libfabrika/src/ledger/internal/ledgerStore.ts` (the order and the byte count; cut from, not imported, as
  `next/` is no dependency), slice 1's `NewEntry`, `Metadata` and `EntryId` schemas (used for steps 2, 5 and 6),
  `Schema.decodeUnknownResult` with `onExcessProperty: "error"` (used), `Equal.equals` (used for the same-body rule), and
  `Result` (used).
- `kalfa/ledger/src/internal/spans.ts`: searched today's `next/packages/libfabrika/src/ledger/internal/ledgerTrace.ts`
  (a prefix helper and span keys; followed with `kalfa.ledger.*`) and OpenTelemetry's semantic-conventions package on npm
  (a Telemetry import, refused by decision 1807 and L1; the names are written as text).
- `kalfa/ledger/src/MemoryLedger.ts`: searched `@kalfa/secrets`'s `MemoryStore.ts` and `kalfa/git/src/MemoryRepository.ts`
  (memory adapters built fresh per layer build; followed), Effect's `EventJournal.makeMemory` (a model), and `Ref`,
  `HashMap` and `Chunk` (used: one `Ref.modify` per append, as the repo's state pattern says).
- The tracer and logger held in memory, in `Ledger.test-support.ts` (a tests file, so no line is required): searched
  `@kalfa/git`'s `Laws.test-support.ts` and `@kalfa/github`'s `GitHub.test-support.ts` (`Tracer.make` over an array); the
  package may import neither, so the tests step copies the shape.

## Calls taken

- One pull request (90%): about 245 product lines, and the memory ledger is only useful with its laws.
- The check order and the byte count (90%): slice 1's approved plan and README, unchanged.
- `Ref` of immutable state, one `Ref.modify` per append (85%).
- `check` and `decide` as pure functions answering `Result` (85%).
- `messaging.system.name` over `messaging.system` (85%).
- `Fresh` and `Resent` as internal `Data.TaggedClass`es (80%).
- A malformed stream name on `read` reads nothing (80%).
- A bad setting dies when the layer is built (80%, slice 1's approved call).
- The three doubts at the top: 75%, 75%, 75%.

## Validation

- The tests step runs its new files by path, then `pnpm format`, `pnpm lint` and `node oxlint-plugins/law-ids.ts`.
- The build runs the same narrow files, `pnpm format` and `pnpm lint`. The lead runs the changed tests and the
  typecheck once at the end, outside any box; CI runs the rest.

## Size

1. Slice 2, the memory ledger and its laws: 244 lines (`MemoryLedger.ts` 120, `internal/checks.ts` 100,
   `internal/spans.ts` 20, `index.ts` 2, `Ledger.ts` 2), plus `LedgerTest.ts`, the test support and the README.

About 4 agent hours, 75% sure. The doubt is the laws through a `Subject` (the race in K2 and the exact attributes in S1),
which may be sent back once each to tests and to build. Budget basis: slice 1's plan priced this slice's steps at about
$14 (tests), $12 (build) and $8 (review), and two likely send-backs at about $12 each.

Estimate: 5 steps, $58

## New names

- `layer` (`MemoryLedger.ts`): as Effect writes `NodeFileSystem.layer`, and as `@kalfa/secrets/memory` does.
- `Subject`, `SuiteOptions`, `suite` (`LedgerTest.ts`): `@kalfa/secrets/test`'s names for the same thing.
- `spans` (`LedgerTest.ts`): the suite of span and log laws, run apart because 2088 and 2090 run it on the Ledger's side.
- `check`, `decide`, `Checked`, `Found`, `Fresh`, `Resent` (`internal/checks.ts`): code names, internal. `decide` is
  today's referee's word.
- `messaging.*` and `error.type`: OpenTelemetry's. `kalfa.ledger.*`: decision 1807's form. `kalfa.ledger.answer` with
  `placed` and `resent`: code names.

## Records

- `kalfa/ledger/README.md` records the memory ledger, the check order, the resend rule, how a provider runs `/test`, and
  the spans with what never goes in one.
- No decision record: every rule here is the protocol's, 1864's, 1899's or decision 0090's. The `Ref` and the pure
  `check` and `decide` follow existing patterns.
- No glossary change (the files table says why).

## What this cannot tell us

- Nothing here was built or type-checked. Only the OpenTelemetry pages were fetched; the Effect calls were read in
  4.1.3's source.
- Whether K2 means much on a single-threaded memory ledger beyond its plant: it proves the memory ledger keeps the
  decision and the keep in one step. The real proof is the same law on 2087's SQLite and 2088's object.
- Whether a real SQLite keeps a NUL in a stream name the way memory does: nobody checked (2087's plan).
- Whether any caller wants `"any"` or "the stream exists" as an expected revision, as KurrentDB offers. No ticket asks.
- How a page-by-page read shows in spans (the first doubt at the top).

## Open questions

None.

Every doubt above picks how the code does what the protocol, issue 1864, issue 1899 and decision 0090 already say, so
the lead's read settles it, and none goes to the owner.

## Findings

None new. Slice 1's finding 1 (`@kalfa/secrets` missing from the kalfa Effect lint block) is fixed on main:
`.oxlintrc.json` now names `kalfa/secrets/src` six times. Its finding 2 (leak and span helpers copied package by
package) still holds, and this slice adds one more copy of the tracer held in memory.

One small one: slice 1's plan listed `"@kalfa/ledger": "workspace:*"` for the root manifest, beside the other kalfa
packages, and main's root manifest has no such line (it names `@kalfa/ci`, `@kalfa/cli`, `@kalfa/config`, `@kalfa/git`
and others). Nothing needs it today: the laws run from the package's own folder. The first package that imports the
Ledger adds it, or the lead adds it here if it wants the list whole.
