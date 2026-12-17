# Plan: a checkpoint save reads no checkpoint text back (ticket 2906)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2906, part of
https://github.com/kamp-us/tea-fabrika/issues/2891. The pull request body says `Closes #2906` and `Part of #2891`.
Version: `next/`, in `next/packages/libfabrika` only. Paths and lines are checked against main at `08c6b14` (the two
touched files are the same at `53065c0`, where this branch starts). Installed (`pnpm-workspace.yaml` catalog): effect
4.1.3, fast-check 4.10.2, vitest 5.1.2. Node's `node:sqlite` is SQLite 3.54.0 (Node 26.13.0); the installed workerd
binary (1.20261026.1) carries SQLite 3.53.4.

**No call is under 80%.** No call needs the owner: the fix needs no new stored column and no in-memory copy.

```text
The whole idea. ProcessStore.save (runtime/ProcessStore.ts:327-421) reads the old checkpoint text back, every save,
only to feed options.accounting?.change(...): "changed or not" and "byte difference".
  1. No account (Node homes, every StartChild law, L6): read nothing. Today the read runs anyway.
  2. With an account (every Cloudflare process object, the Q laws): ask SQLite for sizes, not text.
     octet_length(checkpoint) answers from the row header: probe below, 1 ms against 34 s.
     Compare content only when the old and new sizes are equal, and then inside SQLite, part by part.
  Charges stay byte-for-byte what they are today; a law holds that against an oracle.
```

## The answer

- **Without an account, a save sends no SELECT at all (95%).** `oldText`, `old` and the `process_letters` lookup in
  the `placed` loop feed only `options.accounting?.change(...)` (lines 347-376 and 396-410). With no account the
  optional call does nothing, so the reads are pure waste. L6 and every StartChild law build `ProcessStore` with no
  account (`StartChildTest.ts:570`, `:619`), so this half is what speeds them up.
- **With an account, a save reads sizes and, only on a size tie, compares inside SQLite (85%).** The charge needs
  three facts about the old checkpoint: whether a row exists, its UTF-8 size, and whether its text equals the new
  one. SQLite's `octet_length(X)` gives the size without loading the text. Equal text means equal size and, with the
  store's fixed split width, the same split; so the content compare runs only when size and part count both match,
  as `checkpoint = ?` per part, which returns at most one tiny row. No checkpoint text crosses into JavaScript.
- **No in-memory copy of the last text (90%).** It is correct only while one store instance is the only writer of
  its process's rows. Tests break that on purpose: `QuotaRunner.test-support.ts:339-344` saves through a fresh
  `ProcessStore.layer` while the runner's own store lives, and Q5 (`QuotaRunnerTest.ts:140`) then checks the exact
  byte charge of the next runner save. A copy would charge against stale text there. The durable-objects pattern
  says the same of memory on Cloudflare (`.kalfa/patterns/durable-objects-sleep.md`, "Why it is not obvious").
- **No new stored column (85%).** A `size` or `hash` column changes the stored shape: `CREATE TABLE IF NOT EXISTS`
  does not add a column to an existing table, so every existing store needs a migration, and a hash costs a full
  pass over 2 MB per save (async `crypto.subtle` on Workers, outside the synchronous transaction). `octet_length`
  gets the size from the rows already there. Nothing in `.kalfa/decisions/` speaks to this either way (searched
  below).
- **`load` stays as it is.** It reads the checkpoint because it needs it. The ticket's "done when" is the save. The
  runner's extra loads are a Finding (Runner.ts is ticket 2952's lane).

## What I read

- `runtime/ProcessStore.ts:303-326` (`load`), `:327-421` (`save`), `:197-221` (`read`, `stored`), `:223` (`bytes`).
  Split rule: `width = floor((INPUT_BYTES - utf8(process) - 8) / 3)` characters, a surrogate pair never split
  (`:332-344`). An empty head row means "split across `process_checkpoint_parts`"; a whole checkpoint is JSON, so
  it is never empty.
- `processes/Quotas.ts:113-139`: `Accounting.change(operation, writes, bytes, at, recovery?)`, called inside the
  write's transaction. `processes/QuotasSql.ts:687-689`: a `(0, 0)` change is a no-op.
- Who passes an account: `cloudflare/runtime.ts:2454-2464` (every process object), `node/QuotaRunner.test-support.ts`
  (`:252`, `:270`, `:341`, `:354`, `:385`). Nobody else; `rg "ProcessStore.layer"` over `next/` lists the rest
  without one.
- Laws that hold charges today: Q5, `runtime/QuotaRunnerTest.ts:140-168` (exact byte delta and `writes` 0 or 1 by
  text equality, small checkpoints only, never split); T2852 L8, `runtime/ProcessStore.laws.test.ts:142-147` (no
  journal read without an account; the recovery flag with one). P11, `runtime/ProcessStore.integration.test.ts`
  (save and load round trips, split included).
- Tests that key on SQL text a save sends: `runtime/Runner.integration.test.ts:1917-1921` fails the first query
  starting `SELECT checkpoint FROM process_state` once (load sends that same text, so it still lands);
  `runtime/StartChildTest.ts:370` and `Runner.integration.test.ts:3015` key on `INSERT INTO process_state`
  (unchanged); `runtime/RunnerRepliesTest.ts:79` lists tables (no new table).
- `node/StartChild.test-support.ts:53`: every StartChild store is `nodeSql(TestDatabase.make(...))`, so a wrap there
  sees every statement L6 and StartChild send.

### Settled notes searched

`rg -il` over `.kalfa/decisions .kalfa/glossary .kalfa/patterns .kalfa/runbooks` for "checkpoint",
"cache|in-memory cache", "one writer|single writer|sole writer", "migrat|ALTER TABLE|new column", "rows read",
"process_state|ProcessStore", "hash". Hits read: `0009-ledger-is-the-storage.md` (one writer per tea journal
stream, which is the ledger, not this table), `patterns/durable-objects-sleep.md` (memory can go between calls),
`patterns/effect-services-and-layers.md` (lists `ProcessStore.ts:136` as a service). The rest are about other
things (GitHub auth, passkeys, Turborepo's cache). No decision covers how a store charges a write or where it keeps
a size. So nothing here is a new design call.

## How others do it

- **Ask the database for the length, not the value.** SQLite 3.43.0 added `octet_length(X)`, the bytes X takes in
  the database encoding (https://sqlite.org/lang_corefunc.html#octet_length). As I recall SQLite's source, the VDBE
  marks the column read for `octet_length()` so it skips loading overflow pages (`OPFLAG_BYTELENARG` in
  `src/vdbe.c`); I did not reread it, and the probe is the evidence. Probe on this box, `node:sqlite` in memory, 400 rows of a 700 KB text, 20 reads each:
  `SELECT c` 33,883 ms, `SUM(octet_length(c))` 1 ms, `SUM(length(CAST(c AS BLOB)))` 554 ms; all three sizes agree
  with `Buffer.byteLength`.
- **Compare where the data is.** An equality test inside the database returns one bit, not the row
  (`SELECT 1 ... WHERE checkpoint = ?`). That is the usual answer to "did it change" when no version or hash column
  exists; with one, an ETag-style compare would be cheaper still, at the cost of a stored column.
- **Erlang/OTP:** a `gen_server` keeps its state in memory and writes it through (dets, mnesia) without reading it
  back. Our store cannot do that safely: the store is rebuilt per layer, tests and recovery write through other
  instances, and Cloudflare can drop memory between calls. The SQL size is the OTP spirit (no read-back) without the
  one-writer bet.
- **Elm** has nothing to say about storage; tea's runner owns the model, and the store only persists it.

## The shape

Sketch, in `runtime/ProcessStore.ts`, private to the module. The names are the build step's to keep or change.

```ts
// Sketch. What the store holds for this process before a save, measured in SQLite: no text leaves it.
const Stored = Schema.TaggedUnion({
  none: {},
  whole: { size: Schema.Int },
  split: { size: Schema.Int, parts: Schema.Int },
});

const Size = Schema.Struct({ size: Schema.Int });
const Split = Schema.Struct({ size: Schema.Int, parts: Schema.Int });

const measure = (sql: Sql, process: string): typeof Stored.Type => {
  const [head] = sql.exec(
    "SELECT octet_length(checkpoint) AS size FROM process_state WHERE process=?",
    process,
  );

  if (head === undefined) {
    return Stored.cases.none.make({});
  }

  const { size } = Schema.decodeUnknownSync(Size)(head);

  // An empty head names a checkpoint split across rows; a whole checkpoint is JSON, never empty.
  return size > 0
    ? Stored.cases.whole.make({ size })
    : Stored.cases.split.make(
        Schema.decodeUnknownSync(Split)(
          sql.exec(
            "SELECT count(*) AS parts, coalesce(sum(octet_length(checkpoint)), 0) AS size FROM process_checkpoint_parts WHERE process=?",
            process,
          )[0],
        ),
      );
};

// Equal text has equal size and, at this store's fixed width, the same parts; only then is content compared.
const same = (
  sql: Sql,
  process: string,
  stored: typeof Stored.Type,
  parts: ReadonlyArray<string>,
  size: number,
) =>
  Stored.match(stored, {
    none: () => false,
    whole: (old) =>
      old.size === size &&
      parts.length === 1 &&
      sql.exec(
        "SELECT 1 AS same FROM process_state WHERE process=? AND checkpoint=?",
        process,
        parts[0],
      ).length === 1,
    split: (old) =>
      old.size === size &&
      old.parts === parts.length &&
      Arr.every(
        parts,
        (text, part) =>
          sql.exec(
            "SELECT 1 AS same FROM process_checkpoint_parts WHERE process=? AND part=? AND checkpoint=?",
            process,
            part,
            text,
          ).length === 1,
      ),
  });
```

`save`'s transaction becomes (sketch):

```ts
sql.transaction(() => {
  const account = options.accounting;
  const isRecovery = account !== undefined && recovering(sql);

  // Only an account reads anything: without one, a save sends writes only.
  if (account !== undefined) {
    const stored = measure(sql, options.process);
    const size = bytes(text);
    const old = Stored.match(stored, {
      none: () => 0,
      whole: ({ size }) => size,
      split: ({ size }) => size,
    });
    const key = Stored.isAnyOf(["none"])(stored) ? bytes(options.process) : 0;
    account.change(
      "checkpoint",
      same(sql, options.process, stored, parts, size) ? 0 : 1,
      size - old + key,
      at,
      isRecovery,
    );
  }

  // DELETE parts, INSERT head, INSERT parts: unchanged.

  for (const { id, rev, pos } of placed) {
    // The lookup feeds only the charge, so it runs only with an account.
    if (
      account !== undefined &&
      sql.exec("SELECT id FROM process_letters WHERE process=? AND id=?", options.process, id)
        .length === 0
    ) {
      account.change(
        "checkpoint",
        1,
        bytes(JSON.stringify({ process: options.process, id, rev, pos })),
        at,
        isRecovery,
      );
    }

    // INSERT OR IGNORE INTO process_letters: unchanged.
  }
});
```

Calls the build may take without asking (each 90%): the exact SQL text; whether `measure` and `same` sit in
`ProcessStore.ts` or a new `runtime/internal/checkpointSize.ts` (keep it in the file unless it passes ~60 lines);
`Stored.isAnyOf` or `Stored.match` for the key bytes, per `.kalfa/patterns/effect-tagged-value-is-matched.md`.

What the charge keeps, said whole: `writes` is still 1 exactly when the text differs, and `bytes` is still
`utf8(new) - utf8(old) + (first save ? utf8(process) : 0)`. The one case where it could differ from today: a build
that changes `INPUT_BYTES` (or a process renamed in place, which does not happen) makes the same text split
differently; the first save after it would charge `writes: 1` where today charges 0. The byte delta stays exact.
`INPUT_BYTES` is the platform's 2,000,000-byte row limit (`ledger/Log.ts:212`), so I accept that (90%) and the code
comment says so.

Risk: Cloudflare's SQL might refuse `octet_length`. The workerd binary carries SQLite 3.53.4, past 3.43.0, and I know
of no function list in Durable Object SQL that drops it, but no test here runs `ProcessStore` on real workerd (85%).
If it fails, `length(CAST(checkpoint AS BLOB))` gives the same number on any SQLite and still sends no text to
JavaScript (554 ms against 1 ms in the probe, against 34 s today). The build notes which one shipped.

## One value traced through

Process `p`, width `w = floor((2_000_000 - utf8(p) - 8) / 3)`, an account `A`.

1. Save 1, text `t1` of `w + 10` ASCII characters. `measure` finds no head: `none`. `same` is false. Charge
   `(writes 1, bytes utf8(t1) + utf8(p))`. Rows: head `""`, parts 0 and 1.
2. Save 2, the same `t1`. `measure`: head size 0, so `split { size: utf8(t1), parts: 2 }`. Sizes and part counts
   match; part 0 and part 1 each find their row with `checkpoint = ?`. `same` is true. Charge `(0, 0)`, which
   `QuotasSql` drops. Today: read 2 parts (about 2 MB) into JavaScript, join, compare, encode again.
3. Save 3, `t2` = `t1` with its last character changed to another ASCII one. `split`, size equal, parts equal;
   part 0 matches, part 1 does not. Charge `(1, 0)`.
4. Save 4, `t3` = `t2` with three trailing ASCII characters replaced by one `€` (3 bytes). Same bytes, `w + 8`
   characters: still split, so the compare runs and part 1 differs. Charge `(1, 0)`.
5. Save 5 with no account, any text: no SELECT is sent. Save 6 with `A` again: `measure` reads what save 5 wrote,
   so the charge is against save 5's text. (An in-memory copy would charge against save 4's text here.)

## Laws

All in `runtime/ProcessStore.laws.test.ts`, on in-memory `node:sqlite`, beside T2852 L8, reusing its `recording`
Sql, `account` stand-in and `storeOver`. Law ids: the highest id in this file on main is `T2852 L8`; ticket ids start
at L1 per ticket (as `T2927 L1` sits beside `T2853 L3` in `runtime/internal/supervisor.limit.laws.test.ts`), so
these are `T2906 L1` to `L3`. No `T2906` id exists in the repo.

| Id       | Law                                                                                                                                                                                                                                                                                                | Kind                 | Inputs                                                                                           | Plant that turns it red                                             |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------- |
| T2906 L1 | Without an account, a save sends no `SELECT` (it sends only `DELETE`/`INSERT`)                                                                                                                                                                                                                     | test                 | generated, classes (a) to (i), every step with `account: false` and mixed in among charged steps | P1. Red on main today.                                              |
| T2906 L2 | With an account, no row returned to a save holds checkpoint text: the string bytes in rows returned by statements naming `process_state` or `process_checkpoint_parts` sum to 0                                                                                                                    | test                 | generated, (a) to (h)                                                                            | P2. Red on main today.                                              |
| T2906 L3 | With an account, each save's `checkpoint` charge equals the oracle: `writes = old === new ? 0 : 1`, `bytes = utf8(new) - utf8(old) + (no prior save ? utf8(process) : 0)`, where `old` is the last text any save (charged or not) wrote, kept by the test; and `load` answers the last saved value | test                 | generated, (a) to (i)                                                                            | P3 to P8. Green on main: it pins today's exact rule.                |
| W1       | Q5, T2852 L8, the P11 laws, Runner.integration's drain faults, L6 and the StartChild laws stay green with no edit                                                                                                                                                                                  | test, existing       | their own                                                                                        | none new; a red one means the change broke a charge or a fault seam |
| W2       | Reads per save and the two test times drop                                                                                                                                                                                                                                                         | evidence, not a gate | the measure below                                                                                | none: wall time is noise; the numbers go in the pull request body   |

L3's recording account keeps each `change` call (`operation`, `writes`, `bytes`), not only the flag; it compares the
`checkpoint` calls of the head (the first one in the save) with the oracle, and the `placed` charges stay as T2852 L8
and Q5 hold them. A step also checks the class it meant to reach landed: the test reads the part count of the new
rows (`SELECT count(*) FROM process_checkpoint_parts`) and the old shape, and fails with "class (x) not reached" if
not. That keeps a drift in the width formula from passing silently.

Plants (each in product code, run by hand in the build step, reverted, never committed):

- P1: move `measure` (or the `process_letters` lookup) out of the `account !== undefined` guard. Red: L1, any class
  with (i).
- P2: measure the old size with `SELECT checkpoint` and `bytes(...)` in JavaScript, as main does. Red: L2, any class
  with a prior save.
- P3: `split` takes its size from the head only (0). Red: L3 via (c) and (g).
- P4: `same` compares part 0 only. Red: L3 via (e).
- P5: equal size counts as unchanged, no content compare. Red: L3 via (f) and (e).
- P6: `length(checkpoint)` (characters) in place of `octet_length`. Red: L3 via (h).
- P7: drop the key bytes on the first save. Red: L3 via (a).
- P8: `writes` is always 1. Red: L3 via (b) and (d).

## Generators

One schema-made recipe per step, a list of 1 to 6 steps: `{ account: Boolean, step: Literals([...the classes]),
pick: small int }`, made with `Arbitrary.schema` as `Save` is (`ProcessStore.laws.test.ts:28-35`). The test builds
the checkpoint `{ saved: { v: 1, build: "test", model: { pad }, after: 0 }, turn: null, cmds: [] }` and sizes `pad`
from the encoded text: it encodes once with an empty pad to learn the JSON overhead, then pads to the target
length. Pads use only `x`, `é` (2 bytes), `€` (3 bytes) and `😀` (4 bytes, a surrogate pair), none of which JSON
escapes. The width comes from `INPUT_BYTES` and the process id, as the store computes it, and the landing check
above catches a mismatch.

- (a) the first save of the process (no head row).
- (b) the same whole text saved again.
- (c) an old split text replaced by one of another size (bigger, smaller, or whole).
- (d) the same split text saved again.
- (e) a split text with the same size and part count, one character changed in its last part.
- (f) a whole text with the same size, one ASCII character changed.
- (g) the same byte size across shapes: `w + 1` ASCII characters (split) against the same bytes with three `x`
  swapped for one `€` (whole), both ways.
- (h) multibyte pads, with a `😀` placed across the split index so the store moves the boundary by one.
- (i) a step with no account, between charged steps, so the next charged save measures rows it did not write.

Runs: `runsFor({ fast: 15, full: 100 })`, seed 119120, timeout 120 s. Each split step writes about 2 MB, so a run is
at most about 12 MB of rows in memory; L8 uses 25 fast runs on tiny rows. If the fast depth takes over 10 s on a
4-core box, the build lowers fast to 10 and says so.

## Measure: before and after

The build measures on main before any product edit, then again after, on the same box, and puts both in the pull
request body.

**Rows and bytes read.** A temporary wrap, never committed, in `node/StartChild.test-support.ts:53` (for L6 and
StartChild) and in `node/QuotaRunner.test-support.ts`'s `sql(name)` (for the charged path):

```ts
// MEASURE ONLY: revert before committing.
import { appendFileSync } from "node:fs";
const tally = new Map<string, { calls: number; rows: number; bytes: number }>();
let inside = false;
export const writeTally = () =>
  process.env.SQL_TALLY && appendFileSync(process.env.SQL_TALLY, JSON.stringify([...tally]) + "\n");
const tallied = (sql: Sql): Sql => ({
  exec: (query, ...params) => {
    const rows = sql.exec(query, ...params);
    const key = `${inside ? "save" : "read"} ${query}`;
    const t = tally.get(key) ?? { calls: 0, rows: 0, bytes: 0 };
    t.calls++;
    t.rows += rows.length;
    for (const row of rows)
      for (const v of Object.values(row))
        if (typeof v === "string") t.bytes += Buffer.byteLength(v);
    tally.set(key, t);
    return rows;
  },
  transaction: (step) => {
    const was = inside;
    inside = true;
    try {
      return sql.transaction(step);
    } finally {
      inside = was;
    }
  },
  size: () => sql.size(),
});
```

and `afterAll(writeTally)` in `StartChildBoundary.integration.test.ts`, `StartChild.integration.test.ts` and
`QuotaRunner.charges.test.ts` (also temporary). Run each at fast depth with `SQL_TALLY=<scratch file>`. Report, per
file: saves (calls of `INSERT INTO process_state ...` under `save`), and rows and bytes returned under `save` by the
`process_state` and `process_checkpoint_parts` SELECTs, total and per save. The `read` keys show load's share, which
this change leaves alone. "Inside a transaction" is the save here: in these files no other transaction reads those
two tables (`rg process_checkpoint_parts next/` finds only `ProcessStore.ts`).

**Time.** From `next/packages/libfabrika`, without the tally, three runs each, median of vitest's `Duration`:

```sh
nice -n 15 pnpm exec vitest run src/node/StartChildBoundary.integration.test.ts
nice -n 15 pnpm exec vitest run src/node/StartChild.integration.test.ts
```

Plus the CI time of `StartChild.integration.test.ts` on the pull request's run, against 327 s in
https://github.com/kamp-us/tea-fabrika/actions/runs/46429736307.

## Files

| File                                                             | Change                                                                                                  | Product lines expected    |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------- |
| `next/packages/libfabrika/src/runtime/ProcessStore.ts`           | `Stored`, `measure`, `same`; `save`'s transaction reads only with an account, and reads sizes, not text | about +50, -25            |
| `next/packages/libfabrika/src/runtime/ProcessStore.laws.test.ts` | T2906 L1 to L3, a recipe generator, a recording account that keeps whole calls                          | 0 (about +170 test lines) |

Not touched: `runtime/Runner.ts` (ticket 2952's lane), `processes/QuotasSql.ts`, `cloudflare/runtime.ts`, every
existing law file. The measure's temporary edits are reverted before each commit.

## Size

1. **Laws.** T2906 L1 to L3 in `ProcessStore.laws.test.ts`, committed first: L1 and L2 red on main, L3 green.
   Before committing, run the measure on main and keep the numbers. About one agent hour.
2. **Build.** The `save` change in `ProcessStore.ts`. Run L1 to L3, plants P1 to P8 one at a time (revert each),
   then W1: `src/runtime/ProcessStore.laws.test.ts`, `src/runtime/ProcessStore.integration.test.ts`,
   `src/node/QuotaRunner.charges.test.ts`, `src/runtime/Runner.integration.test.ts`, the two StartChild files and
   `src/node/StartChildExit.integration.test.ts`; then the measure again; then `pnpm format`, `pnpm lint`,
   `nice -n 15 pnpm exec turbo run test typecheck --affected` (it reaches `@kampus/fabrika`'s quota laws too) and
   `pnpm check`. About two agent hours, most of it waiting on the StartChild files.

## Glossary

No new domain word. `Stored` is private to the module and no caller sees it.

## Findings

1. **The runner loads the whole checkpoint on every fold just to test for null.** `runtime/Runner.ts:1619` reads
   `store.load` (every part, decoded) and uses it only at `:1627` (`saved === null`); `:1098` does the same. After
   this change that is likely the largest checkpoint read left in L6 and StartChild; the measure's `read` keys will
   show its size. A store call that answers "is there a checkpoint" from the head row alone would fix it, but it
   lives in Runner.ts, ticket 2952's lane: its own ticket.
2. **A save rewrites every part even when nothing changed.** `save` always deletes and re-inserts all parts
   (`ProcessStore.ts:377-393`). With an account, `same` now says when the text is unchanged, so the rewrite could be
   skipped then; that changes what a save writes, so it is its own ticket, not this one.
3. **`load` returns the checkpoint through JavaScript twice:** the parts are joined into one string, then decoded.
   That is what a load is for; noted only so nobody reads the measure's `read` keys as this change's failure.

What this plan cannot tell us: the time on CI after the change (the build measures it on the box and reads the pull
request's own CI run), whether `octet_length` runs in a deployed Durable Object (no test here runs real workerd
storage), and how much of L6's time the runner's fold loads (Finding 1) still hold.

## Open questions

None for the owner. The two design calls the brief named are answered above without one: no stored column (85%)
and no in-memory copy (90%).
