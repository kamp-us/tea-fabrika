# Plan: a task read folds only what is new since the service last read it (ticket 2907)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2907, part of https://github.com/kamp-us/tea-fabrika/issues/2891,
so the pull request body says `Part of #2891` and `Closes #2907`. Version: `next/`, in `next/packages/libfabrika`
only. Paths and lines are checked against main at `70e9290` (main is now `a8f5d64`; nothing under `src/tasks` or
`src/ledger` changed between them). Installed: effect 4.1.3, `@demlik/tea` 0.31.0, vitest 5.1.2, fast-check 4.10.2.

Other lanes in libfabrika now: #2927 (supervisor), #2928 (`Runner.ts` booted path), #2908 (`node/repositories`). This
plan touches none of their files.

**The call under 80% (75%):** the ticket's picture is half right. A task's stream can never hold more than five
entries (see "What runs today"), so "replays the whole stream" means at most five rows. The 12 s is the cost of
about 58,000 small reads, each decoding and folding two or three rows again. A kept fold (below) meets the ticket's
"done" and cuts the decode and fold work, but it does not cut the number of SQL reads, and the biggest growth in
that number is `forProcess`, which reads every task in the ledger on every `tasks.take`. That needs a new stored
index, which is a design call: it goes under Open questions and Findings, not in this pull request.

```text
The whole idea.
Today:  tasks.read(id)  -> turn.read("job:<id>", 0) -> decode every row -> fold from init      (every time)
After:  tasks.read(id)  -> kept fold for id (rev r) -> turn.read("job:<id>", r) -> fold only the new rows onto it
        The kept fold lives in the TasksLedger layer's memory, at most CAPACITY tasks, least recently used out first.
        It is saved only from rows read before the turn appends anything, so it only ever holds committed rows.
        That is the rule ProcessManager already follows for its process table (ProcessManager.ts:189-221).
No new stored shape. No change to the ledger, `LedgerTurn` or `ledgerStore.ts`.
```

## The answer

- **Keep each task's fold in memory and read only past its rev (85%).** A new internal `Kept` holds, per task id,
  the last rev it folded, the task machine's model and the decoded events. Every path that reads a task (`read`,
  `forTarget`, `forProcess` through `read`, and `call`) asks `Kept` for the task inside its turn: `Kept` reads
  `turn.read(stream(id), rev)`, folds only those rows on, and saves the result. A read with nothing new decodes zero
  rows. This is "a kept fold, or a read from a rev" from the ticket's "done", with no stored snapshot.
- **The kept fold is saved only before the turn appends (90%).** Same rule and same reason as `ProcessManager`'s
  `committed` (`ProcessManager.ts:191-196`, `:214-221`): rows read before an append are already committed, and the
  ledger's `entries` table only takes INSERTs (0009, and no `DELETE FROM entries` or `UPDATE entries` anywhere in
  `next/packages/libfabrika/src` outside tests). So a kept fold stays true below its rev, and folding past its rev
  gives the same answer as folding from rev 0. A turn that is cut after its append never touches the kept fold.
- **`call` stops reading the stream a second time (85%).** Today `call` reads the whole stream twice: once to fold,
  once to find the receipt (`TasksLedger.ts:172`, `:194`). After: an accepted call gets its receipt with
  `turn.get(stream(id), entryId)`, the id it just appended (one index read); a repeated call takes the receipt from
  the kept fold's events, which it just read. Each entry is then decoded at most once per service life.
- **The kept set is bounded: 1,024 tasks, least recently used out first (70%).** A Node brain lives for days and a
  Durable Object has 128 MB, so an unbounded map is a leak. A miss is always correct (it folds from rev 0), so the
  number only tunes speed. Not a `fabrika.toml` setting (80%): no outcome a person sees changes with it.
- **`ledgerStore.ts` does not change (90%).** `turn.read(stream, after)` already reads from a rev. A page limit there
  would change the `LedgerTurn` contract that ten other callers use (`rg "turn.read" next/packages/libfabrika/src`),
  and a task stream never needs one: it is at most five rows.
- **What this does not fix, said whole.** The number of SQL reads barely moves; `forProcess` still reads every task
  per `tasks.take`; the gateway's own costs (Findings) stay. Expected effect on the measured file: `TasksLedger`
  CPU from about 11.8 s to about 4 s, job-stream rows decoded from 135,772 to under 20,000, wall time down maybe 6 to
  9 s of 72 s (70%). The pull request reports the measured numbers, whatever they are.

## What runs today

### The code

- `tasks/TasksLedger.ts:120-128`, `saved(turn, id)`: `turn.read(stream(id), 0)`, then `decodeStored` and
  `decodeEvent` on every entry and `fold` from `task.init`. Called by `read` (line 149, one transaction per read)
  and by `forTarget` (line 265, once per pointer in the target index, inside one turn).
- `tasks/TasksLedger.ts:169-202`, `call`'s step: reads the stream from 0 and folds it (line 172), steps the call,
  appends on `accepted` (line 184, entry id `${id}/${stored._tag}`, plus a `target:` pointer for a request), then
  reads the stream from 0 again to find the first entry with the call's tag (line 194) for the receipt.
- `tasks/TasksLedger.ts:273-278`, `forProcess`: `streams.list("job:")`, then `read` on every task stream in the
  ledger, then a filter on `request.process`. `gateway/Tasks.ts:143` runs it on every `tasks.take`.
- `ledger/internal/ledgerStore.ts:457-464`, `turn.read`: `SELECT * FROM entries WHERE stream = ? AND rev > ? ORDER
  BY rev`, no `LIMIT`, `decodeRow` on every row. The contract says so on purpose
  (`ledger/LedgerTransaction.ts:16-25`).
- `ledger/internal/ledgerStore.ts:23-30`: `entries` has `UNIQUE (stream, id)`. A task stream's ids are
  `${id}/requested|taken|started|finished|collected`, so **a task stream holds at most five entries**. The task
  machine (`tasks/internal/task.ts`) appends only on `accepted`, and each tag is accepted at most once.
- `processes/ProcessManager.ts:189-221`: the repo's own kept fold. A read model folded from committed entries, kept
  for the layer's life "as an informer's cache", folded forward with `after(turn.read, rev)`, replaced only by a fold
  made before the turn appends. This plan copies that rule.
- `tasks/TasksTest.ts:544-547`: the tasks laws build one service for the life of a store and build it again on
  `reopen`. `cutting` (`:377-418`) plants a fault before or after an entry insert, so a turn rolls back after its
  append. So a kept fold that held rolled-back rows would turn L6 red.

### The numbers (before), on a 4-core cloud box, fast depth, main at `70e9290`

| Counter                                                                                                         | Value                                                               | How              |
| --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | ---------------- |
| `Tasks.integration.test.ts` wall                                                                                | Duration 71.8 s (tests 69.2 s)                                      | command M1 below |
| Unpaged range reads (`... ORDER BY rev` with no `LIMIT`)                                                        | 60,844 calls, 149,066 rows                                          | M2               |
| of those, on `job:` streams                                                                                     | 58,017 calls, 135,772 rows, all with `after = 0` (2.34 rows a read) | M2               |
| `SELECT DISTINCT stream ...` (the `forProcess` listing)                                                         | 5,413 calls, 12,084 streams listed                                  | M2               |
| CPU in `saved` (inclusive)                                                                                      | 9.9 s of a 74.2 s profile                                           | M3               |
| of that: `turn.read` 6.1 s (SQL 3.6 s, `decodeRow` 2.5 s), `decodeStored` and `decodeEvent` 2.2 s, `fold` 1.5 s |                                                                     | M3               |
| CPU in all `TasksLedger.ts` frames (inclusive)                                                                  | 11.8 s                                                              | M3               |
| CPU in `turn.read` from any caller (inclusive)                                                                  | 12.5 s                                                              | M3               |

The ticket's 60,800 reads and 149,000 rows match M2 exactly, so this is the same workload.

### Settled notes searched

`rg -il` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` for "snapshot", "cache|cached",
"fold", "unpaged|page limit|no page", "read model|projection", "informer". Read: 0009 (the ledger is the one storage
primitive, append-only, state folded from it), 0011 (a ledger step is a plain function, never an Effect, which is why
`Kept` is plain synchronous code), 0014 (rebuilds replay from the start; snapshots named as what would change it),
0032 (status is a fold), the `durable-objects-sleep` pattern (memory can go between calls, so the kept fold is only a
cache, refilled from the ledger), and `effect-reach-for-what-ships`. No note decides a snapshot or a stored read model
for tasks. Nothing forbids an in-memory read model, and `ProcessManager` already has one.

## How others do it

- **Elm and OTP keep the model in memory and fold each new message onto it.** An Elm program never refolds its
  history; `update` steps the model it holds. An OTP `gen_server` keeps its state in its loop and recovers it only on
  start. The kept fold is that model, held between calls, with the ledger as the log it recovers from.
- **tea recovers from a snapshot plus the messages after it.** `doEventSourcedStore` "loads the latest snapshot and
  folds persisted messages after that snapshot through the reducer. With no snapshot, it folds the full log"
  (`node_modules/@demlik/tea/docs/explanation/durability-model.md:72-77`), and tea's `Journal.read(stream, after)`
  reads past a position (`docs/reference/persistence.md:173-174`). Our kept fold is the same idea with the snapshot in
  memory, not stored.
- **Kubernetes informers.** A client lists once, keeps a local cache, then reads only changes past the resource
  version it holds. `ProcessManager.ts:191-196` names this as its model. (From memory, not re-read this session.)
- **Event-sourcing frameworks cache aggregates the same way.** A cached aggregate keeps its version, and a load reads
  only events past that version (Axon Framework's caching repository is the usual example). (From memory, not re-read
  this session.)
- **Effect's `Cache` was read and not picked.** `effect/Cache` (4.1.3, `dist/Cache.js:258-345`) is stable and does
  LRU eviction by capacity, but `get` and `set` are Effects. The kept fold is read and saved inside the synchronous
  ledger step (0011), where no Effect can run, and `forTarget` needs it for ids it only learns inside the turn. So
  `Kept` is a small synchronous map with the same LRU rule: a JavaScript `Map` keeps insertion order, a use moves a key
  to the end, an insert past capacity drops the first key.

## The shape

A sketch. Names and lines may move in the build; the rules may not.

```ts
// tasks/internal/kept.ts (new, internal). Sketch.
import type { Entry } from "../../ledger/Log.ts";

/** A task folded as far as one read got: the rev of the last entry folded, and what the fold made. */
export type Fold<M, E> = {
  readonly rev: number;
  readonly model: M;
  readonly events: ReadonlyArray<E>;
};

/**
 * The task folds one service life has read, at most `capacity` of them, the least recently used dropped first.
 * Plain synchronous code: it runs inside a ledger step (0011). A fold is saved only by `committed`, which a turn
 * calls before it appends, so a kept fold holds only committed rows. The ledger never changes or drops an entry
 * (0009), so a fold past a kept rev answers what a fold from rev 0 answers.
 */
export class Kept<M, E> {
  readonly #folds = new Map<string, Fold<M, E>>();

  constructor(
    readonly capacity: number,
    readonly empty: Fold<M, E>,
    /** The fold with `entries` (oldest first, all past its rev) folded on. */
    readonly forward: (fold: Fold<M, E>, entries: ReadonlyArray<Entry>) => Fold<M, E>,
  ) {}

  /** The fold of `stream` through every committed entry now: the kept one, folded past its rev. Saved. */
  committed(
    read: (stream: string, after: number) => Iterable<Entry>,
    key: string,
    stream: string,
  ): Fold<M, E> {
    const kept = this.#folds.get(key) ?? this.empty;
    const fresh = [...read(stream, kept.rev)];
    const fold = fresh.length === 0 ? kept : this.forward(kept, fresh);

    // A stream with no entries is not kept: an id nobody saved must not take a slot.
    if (fold.rev > 0) {
      this.#folds.delete(key);
      this.#folds.set(key, fold);

      if (this.#folds.size > this.capacity) {
        this.#folds.delete(this.#folds.keys().next().value!);
      }
    }

    return fold;
  }
}
```

```ts
// tasks/TasksLedger.ts, after. Sketch: only the changed parts.

/** How many task folds one service life keeps. A miss folds from rev 0, so this tunes speed only. */
const KEPT = 1024;

type TaskFold = Fold<Model, Event>;

const EMPTY: TaskFold = { rev: 0, model: task.init(null, undefined)[0], events: [] };

/** The fold with `entries` folded on: each one decoded once, stepped through the task machine. */
const forward = (fold: TaskFold, entries: ReadonlyArray<Entry>): TaskFold =>
  Arr.reduce(entries, fold, (acc, entry) => {
    const stored = decodeStored(valueFor(entry));

    return {
      rev: entry.rev,
      model: step(acc.model, toMsg(stored)),
      events: [...acc.events, decodeEvent({ ...entry, ...stored.recorded, event: entry._tag })],
    };
  });

// Inside `layer`, once per service life (built again on reopen, as today):
const kept = new Kept(KEPT, EMPTY, forward);

/** One task as its stream holds it, read inside a turn, before the turn appends. */
const saved = (turn: LedgerTurn, id: string): Task => {
  const { model, events } = kept.committed(turn.read, id, stream(id));

  return { state: model.state, events };
};

// In `call`'s step:
const before = kept.committed(turn.read, id, stream(id));
const model = step(before.model, msg);
// ... refused: as today ...
if (model.answer._tag === "accepted") {
  const entryId = `${id}/${stored._tag}`;
  turn.append(stream(id), entryId, lineFor(writer, encodeStored({ ...stored, recorded })));
  // ... target pointer: as today ...
  // The entry this turn just wrote, by its id: one index read. Not folded into `kept`: the turn may still roll back.
  return Option.match(turn.get(stream(id), entryId), { onNone: storage, onSome: receipt(model) });
}
// A repeat: its first event is in the fold this turn just read.
return Option.match(
  Arr.findFirst(before.events, (e) => e.event === stored._tag),
  { onNone: storage, onSome: receipt(model) },
);
```

What stays: `Stored`, `toMsg`, `toStored`, `step`, the `Task` answer shape, every error mapping, `forTarget`'s and
`forProcess`'s answers. `fold` goes (the `Kept` forward replaces it). `ledgerStore.ts` and `LedgerTransaction.ts` do
not change.

Calls I made without asking, each with its note:

- The kept fold is a plain class in `tasks/internal/kept.ts`, not a tea machine: it is a cache, not a state machine
  with messages, and `next/AGENTS.md`'s "every state machine is a tea machine" is about machines (85%).
- Saved only through `committed`, called only before an append: `ProcessManager.ts:214-221` (90%).
- An empty stream is not kept, so probing ids cannot fill the slots (80%).
- 1,024 slots. The build measures the largest task L1 generates (JSON length times two, for UTF-16) and checks that
  1,024 of them stay under 4 MB, about 3% of a Durable Object's 128 MB. If not, it lowers the number and says so in
  the pull request (70%).

## One value traced through

One service life, one task `t`, `stream(t) = "job:t"`. Global revs are the ledger's.

1. `tasks.request(t)` at rev 10. `call`'s step: `kept.committed` reads `job:t` past 0, gets nothing, so the fold is
   `EMPTY` and nothing is kept. The machine accepts; the turn appends `t/requested` at rev 10 and the `target:`
   pointer at rev 11. The receipt comes from `turn.get("job:t", "t/requested")`: `{ rev: 10, arrivedAt }`. The turn
   commits. `kept` holds nothing for `t`.
2. `tasks.read(t)`: `committed` reads past 0, gets one row (rev 10), decodes it once, folds it: `{ rev: 10, state:
   requested, events: [requested@10] }`. Saved. Answer: `requested`.
3. `tasks.take(t)` through the gateway: `forProcess` reads `t` again: past rev 10, zero rows, zero decodes. Then
   `call`: `committed` reads past 10, zero rows; the machine accepts; append `t/taken` at rev 14; receipt from
   `turn.get`. `kept` still says rev 10.
4. Same `take`, but the planted fault cuts the turn after the append (L6's `cut_after`): the append rolls back.
   `kept` still says rev 10, which is true: rev 14 never existed. The next read reads past 10 and finds nothing new.
5. Without the cut: `tasks.read(t)` reads past 10, gets one row (rev 14), decodes it once, folds it: `assigned`,
   events `[requested@10, taken@14]`. Saved at rev 14.
6. A second service life on the same store (another brain, or `routeLimited`'s door) starts `t` at rev 20. This
   life's next read reads past 14, gets rev 20, folds it: `started`. Nothing it kept was wrong, only short.
7. `reopen`: the layer is built again, so `kept` is empty; the first read folds from 0 (three rows), as today.

Rows decoded for `t` in this life: 3 (one per entry). Today: 1 + 1 + 2 + 2 + 2 + 3 for the same calls.

## Laws

Every existing tasks law stays as it is, with unchanged checks: L1 to L8, L8b, J1, J2, G1, A5, A13 in
`tasks/TasksTest.ts` (run by `node/tasks/TasksLedger.integration.test.ts` and `TasksDiscovery.integration.test.ts`),
and A4, A6 to A12, G1, G2, W1, W2, W2b in `gateway/TasksTest.ts` (run by `node/gateway/Tasks.integration.test.ts`).
No existing `expect`, seed, run count, tape or timeout changes. The highest L number on main in these suites is L8
(and L8b), checked with `git grep` on `origin/main`, so the new laws are L9 to L11.

| Id             | Law                                                                                                                                                                                                                             | Kind                                                                               | Inputs                                     | Plant that turns it red                                                                                                                                                     |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L9             | Within one service life, each entry of a task stream comes back from a range read (`turn.read`) at most once, whatever the tape of calls, retries, refusals, cuts and reads; a new life after `reopen` may read each once again | test, in `tasks/TasksTest.ts`, a new `prop` over the existing `Tape`               | generated: classes (k), (m), (n), (q), (r) | (k) today's code: every read from rev 0. (m) `forward` folds from `rev >= kept.rev` (one row twice). (q) `call` finds a repeat's receipt with a second range read, as today |
| L10            | A task advanced by another service life on the same store reads, in this life, exactly as the oracle saved it                                                                                                                   | test, in `tasks/TasksTest.ts`, a new `prop` whose tape has a new move `elsewhere`  | generated: class (o)                       | (o) `committed` returns the kept fold without reading when one is kept                                                                                                      |
| L11            | `Kept` answers, for any sequence of keys and appends, the fold a fold from rev 0 answers; it asks the reader for rows past the kept rev for the `capacity` most recently used keys and past 0 for every other                   | test, `tasks/internal/kept.test.ts`, pure, a stand-in `read` over an in-memory log | generated: class (p)                       | (p1) never drop a key (size past capacity: an old key still reads past its rev). (p2) drop the newest key, not the oldest. (p3) a use does not move the key to the end      |
| L1, L2, L5, J2 | unchanged                                                                                                                                                                                                                       | test                                                                               | unchanged                                  | (m) and (q) also turn these red: a row folded twice doubles an event; a repeat's receipt taken from the wrong event breaks "answers the first receipt"                      |
| L6             | unchanged                                                                                                                                                                                                                       | test                                                                               | unchanged, class (n)                       | (n) save the fold made after the append (call `committed` again after `turn.append`): a cut turn leaves a kept fold with a rolled-back event, so the next read answers it   |
| L7             | unchanged                                                                                                                                                                                                                       | test                                                                               | unchanged, class (r)                       | (r) keep `Kept` across `reopen` with the store swapped: not reachable in product code, which builds the layer again; L7 stays the guard that a new life reads from 0        |

How L9 counts: the law's store is `cutting(store.sql)` wrapped once more by a counting `exec` that, for each query
matching `/FROM entries WHERE stream = \? AND rev > \?/` with a `job:` stream, records every returned row's `rev`
in a per-life set, cleared on `reopen`. A `rev` seen twice in one life fails the law with the stream and rev. The
oracle's own reads go through other readers (`lines` reads `target:` streams), so they are not counted. The count
rides on the query text; that is the same coupling `cutting` already has with its `INSERT` pattern (`:375`).

How L10 runs: `walk` gets an optional second service life, built with `Layer.build(layer(sql))` on the same store when
the law starts and rebuilt on `reopen`. The move `elsewhere` plays one legal transition (`legalCall`'s choices)
through that life and records it in the oracle as the normal moves do. Then `unchanged` reads every task through the
first life. A law with no `elsewhere` in its move list never draws it, so the other laws' tapes are the same.

The build checks "unchanged" by diff: `git diff main -- next/packages/libfabrika/src/tasks/TasksTest.ts
next/packages/libfabrika/src/gateway/TasksTest.ts` shows no removed or changed `expect`, `prop(` argument, `SEED`,
`numRuns` or move list of an existing law.

## Generators

All drawn from the existing `Tape` (`tasks/TasksTest.ts:311-316`: 3 keys, 4 to 6 requests, 12 to 40 cells), except (p).

- (k) A task read twice in one life with no call between: `unchanged` reads every task after every move, so every
  tape with two moves makes it. Reaches the "read past the kept rev" check. Plant (k) in L9.
- (m) A task advanced by an accepted call, then read: `take_ok`, `start_ok`, `finish_ok`, `collect_ok` followed by
  `unchanged`. Reaches the rev boundary in `forward`. Plant (m) in L9 and L1.
- (n) A call cut after its append, then read: `cut_after`. Reaches the "saved only before the append" rule. Plant (n)
  in L6.
- (o) A task advanced by a second life on the same store, then read by the first: the new move `elsewhere`. Reaches
  the "always read past the kept rev" rule. Plant (o) in L10.
- (p) A sequence of keys longer than a small capacity (1 to 4), with appends between uses: fast-check
  `fc.array(fc.record({ key: fc.integer({ min: 0, max: 7 }), append: fc.boolean() }))`, over a stand-in log. Reaches
  the eviction rule. Plants (p1) to (p3) in L11.
- (q) An equal retry of an accepted call: `request_equal`, `take_again`, `start_again`, `finish_equal`,
  `collect_again`. Reaches the repeat receipt from the kept events. Plant (q) in L9, L2, L5, J2.
- (r) `reopen` between reads: the existing move. Reaches "a new life starts empty". L7 and L9.

## Measuring before and after

Run each on the same box, back to back, from `next/packages/libfabrika`, at the default (fast) depth. The pull
request body carries both columns for M1 to M3.

- **M1, wall time:** `nice -n 15 pnpm exec vitest run src/node/gateway/Tasks.integration.test.ts`. Report vitest's
  `Duration` and the eleven per-test times.
- **M2, stream reads and rows decoded:** a scratch copy of `src/node/gateway/Tasks.integration.test.ts` (never
  committed; delete it after) whose `sql.exec` tallies calls and returned rows per query text, keyed for the range
  read by stream prefix (`job`, `target`, `gateway`) and by `after = 0` or `after > 0`, and writes the tally in
  `afterAll`. The counters: unpaged range reads (`SELECT * FROM entries WHERE stream = ? AND rev > ? ORDER BY rev`),
  calls and rows, total and for `job:`; and `SELECT DISTINCT stream` calls. Rows returned by `turn.read` are rows
  decoded, since `turn.read` decodes each one. The wrapper, in place of the copy's `exec` line:

  ```ts
  exec: (query, ...params) => {
    const rows = ScopedRef.getUnsafe(held).exec(query, ...params);
    const range = query.includes("ORDER BY rev") && typeof params[0] === "string";
    const key = query.replace(/\s+/g, " ").slice(0, 70) +
      (range ? ` @${String(params[0]).split(/[:/]/)[0]} after${params[1] === 0 ? "=0" : ">0"}` : "");
    const c = COUNTS.get(key) ?? { calls: 0, rows: 0 };
    c.calls++; c.rows += rows.length; COUNTS.set(key, c);
    return rows;
  },
  ```

- **M3, CPU:** `nice -n 15 pnpm exec vitest run src/node/gateway/Tasks.integration.test.ts --execArgv=--cpu-prof
  --execArgv=--cpu-prof-dir=<scratch dir>` (Vitest 5 passes `--execArgv` to the test worker; `NODE_OPTIONS` only
  profiles the main process). Then a scratch script sums, over the profile's samples, the time of each sample whose
  stack holds a frame from a given file and function, counting a sample once. Report: inclusive CPU of every frame in
  `tasks/TasksLedger.ts` plus `tasks/internal/kept.ts` (before: 11.8 s), of `saved` (before: 9.9 s), and of
  `turn.read` in `ledgerStore.ts` (before: 12.5 s), each out of the profile's total.

The before column above came from these exact commands. Wall time is noise on a shared box, so it gates nothing.

## Files

| File                                                          | Change                                                                                                                                                                      | Product lines expected  |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `next/packages/libfabrika/src/tasks/internal/kept.ts`         | new: `Fold`, `Kept` (the sketch)                                                                                                                                            | about 40                |
| `next/packages/libfabrika/src/tasks/TasksLedger.ts`           | `KEPT`, `EMPTY`, `forward`; `saved` and `call` through `kept.committed`; receipt by `turn.get` or the kept events; `fold` removed; header comment says what the layer keeps | about +30, -15          |
| `next/packages/libfabrika/src/tasks/TasksTest.ts`             | L9 (counting `exec`), L10 (second life, move `elsewhere`), `walk` options for both                                                                                          | 0 (about 90 test lines) |
| `next/packages/libfabrika/src/tasks/internal/kept.test.ts`    | new: L11                                                                                                                                                                    | 0 (about 70 test lines) |
| `next/packages/libfabrika/src/ledger/internal/ledgerStore.ts` | none                                                                                                                                                                        | 0                       |
| `next/packages/libfabrika/src/ledger/LedgerTransaction.ts`    | none                                                                                                                                                                        | 0                       |
| `layer-rules.json` (repo root)                                | none: the `next/packages/libfabrika/src/tasks` row covers `tasks/internal`                                                                                                  | 0                       |

Not touched: `gateway/Tasks.ts`, `gateway/TasksTest.ts`, `node/gateway/Tasks.integration.test.ts`, anything in
`processes/`, `runtime/Runner.ts`, `node/repositories/`.

## Size

1. **Laws first, one commit.** L9 and L10 in `tasks/TasksTest.ts`, L11 in `tasks/internal/kept.test.ts` against a
   `Kept` signature stub. On today's code L9 is red (every read from 0), L10 is green (today reads everything, so it
   is only a guard; its plant (o) shows it can go red once `Kept` exists), L11 is red. About 1.5 agent hours.
2. **The build, one commit.** `Kept`, then `TasksLedger.ts`. Run L1 to L11 and the gateway suite green; run each plant
   in the Laws table and the Generators list one at a time and revert it; measure M1 to M3 after; check the capacity
   size rule. Then `pnpm format`, `pnpm lint`, `nice -n 15 pnpm exec turbo run test typecheck --affected`. About 2
   agent hours.

Run commands while working, from `next/packages/libfabrika`:

```sh
nice -n 15 pnpm exec vitest run src/tasks/internal/kept.test.ts
nice -n 15 pnpm exec vitest run src/node/tasks/TasksLedger.integration.test.ts src/node/tasks/TasksDiscovery.integration.test.ts
nice -n 15 pnpm exec vitest run src/node/gateway/Tasks.integration.test.ts
```

## Glossary

No new word for a caller. `Kept` and `Fold` are internal to the tasks module and no caller of `Tasks` sees them, so
nothing goes in a `GLOSSARY.md`. In code comments: "kept fold", _Avoid_ "cache" alone (it says nothing about what is
kept or why it stays true), "snapshot" (in this repo that word means a stored thing, 0014), "projection".

## Open questions

1. **Kept fold now, process index later? (lean: yes, 75%).** The ticket's "done" is met by the kept fold, with no
   stored shape. But the reads that grow with the ledger come from `forProcess`, which reads every task on every
   `tasks.take` (5,413 listings, 12,084 task reads in the measured file). The plain fix is a `process:<id>` index
   stream written in the request's turn, like `target:<key>`: a new stored stream, so a design call. My lean: land
   this pull request as planned, and open a new ticket for the process index with the numbers above. Cost of waiting:
   none lost, since an index can be built from the `job:` streams later.

## Findings

Outside this ticket, each with its proof from M2 and M3 on `70e9290`. No fix here.

- **`forProcess` reads every task in the ledger on every `tasks.take`.** `TasksLedger.ts:273-278` lists all `job:`
  streams and reads each in its own transaction; `gateway/Tasks.ts:143` runs it per take. M2: 5,413 listing calls,
  12,084 task reads. Work grows with every task ever made. See Open question 1.
- **`GatewayStore` runs seven `CREATE ... IF NOT EXISTS` statements in every atomic step.**
  `gateway/GatewayStore.ts:23-34`, `ensure`. M2: 73,107 calls of each; M3: about 4.5 s inclusive in `GatewayStore`
  `try`. A flag set once per store, as `ledgerStore`'s `ready` does (`ledgerStore.ts:190`), would do it.
- **`ClientManagerLedger` replays `gateway/access` from the start on each call.** M2: 36,218 paged reads of
  `gateway/*` streams returning 173,726 rows; M3: about 2.9 s in `ClientManagerLedger.ts` `replay`. And
  `access/Authorization.ts:49` reads `gateway/access` from rev 0 in a turn: 2,441 calls, 12,205 rows. The same kept
  fold shape would fit both.
- **The test side reads whole tables often.** M2: `SELECT * FROM "measurements"` 854 calls, 178,943 rows, and
  `SELECT * FROM "entries"` 854 calls. I did not trace which helper issues them; likely a whole-store snapshot per
  reopen or per step. Worth a look in the test-speed work under #2891.
- **The ticket's own numbers come from M2's counter**, which no law or span keeps. A `tasks.read` span attribute with
  the rows folded would keep it visible in production. Not added here: it is a derived number and can come later
  without losing data.

## What this plan cannot tell us

- The "after" numbers are estimates until the build measures them. The SQL call count stays about the same, so the
  wall-time gain is small next to the 72 s; the 354 s CI time in the ticket will not drop much from this alone.
- I did not measure how much of `decodeRow`'s cost is schema work against the SQL copy in `NodeSqlite.exec`; the
  profile mixes them in `exec`'s 11.3 s of self time across all queries.
- The external precedents (informers, Axon) are cited from memory; the repo's own `ProcessManager` and tea's docs
  were read.

Unresolved questions:

- Kept fold now, process index as new ticket? (lean yes, 75%)
