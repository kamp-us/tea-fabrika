# Plan: create the gateway schema once per store (ticket 2969)

[Ticket #2969](https://github.com/kamp-us/tea-fabrika/issues/2969). `next/` only. Base: local `origin/main` at
`2a8b7c49d6300ed7c19efc87171cb4238c78d58b`; local `main` is nine commits behind. The ticket facts are from the lane
brief, not a fresh read of the issue or its comments. The earlier measurement of about 73,000 repeated creates per
table is historical context. An independent synthetic baseline on this base is recorded below.

**Keep first-use schema creation and the first step in one transaction. Mark this store ready only after it commits
(95%).** Every later step still has one transaction, but sends no schema statements. A new store starts cold,
even on the same database. No owner call is needed.

```text
new store       -> cold, no SQL yet
cold atomic     -> BEGIN; five table and two index creates; step; COMMIT -> ready
cold throw      -> no commit, same typed failure as today               -> still cold
ready atomic    -> BEGIN; step; COMMIT                                  -> still ready
ready throw     -> no step writes committed                             -> still ready
close / reopen  -> new Sql and store, same persisted rows, cold again
```

## How others do it

- **Elm and Erlang/OTP:** Elm gives the model to `init` and `update`, not to the storage adapter
  ([Elm Architecture](https://guide.elm-lang.org/architecture/)). OTP builds server-local state in `init/1` for
  each server instance ([`gen_server`](https://www.erlang.org/doc/apps/stdlib/gen_server.html)). Here the bit
  is local to one store and says nothing about saved gateway state. No tea model or OTP-style process is needed.
- **Effect and the local precedent:** `ledger/internal/ledgerStore.ts` sets its closure-local `ready` only
  after `Sql.transaction` returns. It uses a separate schema transaction. Keep its post-commit rule, not its
  second transaction: splitting the gateway transaction would leave the schema committed when the first step
  fails, whereas today both roll back. The installed Effect 4.1.3 `AGENTS.md` and `src/Effect.ts` keep this
  work in `Effect.try` under `Effect.fnUntraced`; the repository deliberately uses synchronous SQL here
  ([0011](../decisions/0011-ledger-step-is-plain-function.md), [Effect differences](../patterns/effect-differences-say-why.md)).
- **SQLite:** [`CREATE TABLE IF NOT EXISTS`](https://sqlite.org/lang_createtable.html) and
  [`CREATE INDEX IF NOT EXISTS`](https://sqlite.org/lang_createindex.html) let a new store open on the existing
  schema without rewriting it; a failed [`COMMIT`](https://sqlite.org/lang_transaction.html) is not a success
  just because the callback returned. SQLite's [deferred foreign keys](https://sqlite.org/foreignkeys.html#fk_deferred)
  give the test a real commit failure. External references name the relevant contracts; no network read is part of
  this lane.

## What the code does now

Paths below are under `next/packages/libfabrika/src/` unless given in full.

- `gateway/GatewayStore.ts`: `ensure` executes five `CREATE TABLE IF NOT EXISTS` and two `CREATE INDEX IF NOT EXISTS`
  statements inside each `atomic`. `get` and `set` are synchronous. The catch keeps an existing `GatewayError`,
  including `BadRow`, or wraps another throw as `Storage` with its cause. Keep all seven statements and the catch.
- `gateway/Gateway.ts` builds one store per `Gateway.layer` service build, and immediately uses it in
  `gateway/GatewayNonce.ts` to load or create the saved challenge key. The service then reuses the same store
  for state, bindings and nonce steps. In production, `cloudflare/runtime.ts` builds a `cloudflareSql(ctx.storage)`
  for the Project, passes it through `options.door`, and `next/apps/fabrika/src/runtime.ts` provides `Gateway.layer`
  for it. The `Project` in `next/apps/fabrika/src/brain.ts` holds that runtime; a new object/runtime rebuilds the
  store on persisted storage. A store does not outlive its `Sql` handle. Do not put the bit at module scope, on
  the `Sql` handle, or in the database. No caller drops gateway schema under a live store at this base.
- `ledger/NodeSqlite.ts` caches prepared statements per `nodeSql(db)`, not executions: each `exec` still calls
  `.all`. `transaction` issues `BEGIN IMMEDIATE`, calls the step, runs `COMMIT`, or rolls back while the handle
  is still in a transaction and rethrows. `cloudflare/CloudflareSql.ts` forwards to `storage.sql.exec` and
  `storage.transactionSync`. `Sql.ts` is synchronous; no yield or Promise can separate commit from updating the
  bit. `gateway/GatewayRevocation.integration.test.ts` already exercises independently built Gateway layers on
  synthetic SQLite and persisted state across open handles.
- Pins checked in `pnpm-lock.yaml` and installed declarations: Effect and `@effect/vitest` 4.1.3, Vitest 5.1.2,
  `@types/node` 26.6.6, `@cloudflare/workers-types` 5.20261027.1 (`transactionSync`). The repo pins Node 26.13.0
  (`package.json`); that local binary reports SQLite 3.54.0. No package or adapter change is needed.

Searches for gateway/ledger store, SQLite/Durable Objects, and transaction/schema setup found no conflicting
rule. [Durable Objects sleep](../patterns/durable-objects-sleep.md) distinguishes memory from persisted state;
[platform wrapped once](../patterns/effect-platform-wrapped-once.md) keeps the handle at the edge; [errors keep
their cause](../patterns/effect-errors-keep-their-cause.md) keeps the existing catch. `layer-rules.json` allows
`next-door` tests to reach `next-ledger` and `next-vitest`, as the existing gateway SQLite test does. No protocol,
persisted shape, migration, setting or new glossary word follows from the change.

## Shape and one value traced through

Sketch, private to `gateway/GatewayStore.ts`, inside `gatewayStore(sql: Sql)`. `atomic<A>` still returns
`Effect.Effect<A, GatewayError>`. The sketch shows its `Effect.try` success function; the catch is unchanged.

```ts
let ready = false;

// Inside the existing Effect.try's try function, for step: () => A.
const answer = sql.transaction(() => {
  if (!ready) {
    ensure();
  }

  return step();
});
ready = true; // transaction returned after COMMIT, not just after the callback
return answer;
```

On a blank file, `atomic(() => store.set("fixture", Schema.Int, 17))` creates the schema and writes `17` in the
same transaction. If commit fails, neither the schema nor `17` remains and the same store retries creation on its
next `atomic`. Once it commits, `atomic(() => store.get("fixture", Schema.Int))` reads `17` with no creates.
If a later step writes `18` and throws, the next read still returns `17`, with no creates. Close the handle and
open the file with a new handle, adapter and store: the first step sends the same seven idempotent statements,
reads `17`, and commits. The next step on that store sends none.

## Laws

Use `gateway/GatewayStore.laws.test.ts` with `it.effect`, real `nodeSql` and a small `Sql` wrapper. Reuse the
counting shape from `runtime/RepliesSql.laws.test.ts`: count submissions in `exec` and delegate to real SQLite;
observe transactions as well as statements, not elapsed time. Read `sqlite_schema` through the unwrapped adapter
for independent proof of five named tables and both named indexes (exclude SQLite's own autoindexes). All new
laws use scoped in-memory handles. Actual file close/reopen is covered by the local receipt below, alongside the
existing persisted reopen path in `GatewayRevocation.integration.test.ts`. No host-only law is needed.

| Id       | Kind and inputs           | Law                                                                                                                                                                                                                                                                                                                                                                                                            | Product plant that turns it red                                                                                                                                                                                                                          |
| -------- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T2969 L1 | Test, generated (a)       | Constructing a store and a not-yet-run `atomic` sends no SQL. Execute the same first effect twice, then the remaining warm steps. First call sends each of the seven creates once, each warm call sends none, every executed step uses one transaction and has the expected result.                                                                                                                            | Main's unconditional `ensure` repeats all seven. Moving `ensure` to construction fails the laziness check. Dropping either index fails schema inventory.                                                                                                 |
| T2969 L2 | Test, fixed (b)           | A second store over the same live `Sql` runs its own seven creates once and sees the first store's committed value. A store on an independent blank SQLite handle also runs its own seven, reads an absent value and can save its own. A later call in each sends none.                                                                                                                                        | Sharing `ready` by module or by `Sql` identity skips required first-use creates; clearing state during setup loses the saved value on the shared handle.                                                                                                 |
| T2969 L3 | Test, fixed (c), (d), (e) | On a cold failure, the same store stays cold. Assert `GatewayError` with `Storage` and original cause for SQL faults; preserve the thrown `GatewayError` for the callback fault. After failure no gateway schema objects remain, `db.isTransaction` is false, and retry on the same store runs all seven, finds the failed write absent where applicable, and commits. SQL setup failure never calls the step. | Set `ready` before DDL (c), or after DDL or the callback but still inside the transaction (d, e for the placements they reach). Moving creates outside the transaction or into a separate committed transaction leaves schema after failure (c, d or e). |
| T2969 L4 | Test, fixed (f)           | After a successful step, a warm callback writes two changes and throws. Both changes roll back, typed error mapping is unchanged, and the following successful step sends no creates and reads the previously committed value.                                                                                                                                                                                 | Run warm `step` outside `Sql.transaction` and its writes leak; reset `ready` in the catch and the next successful step resends creates.                                                                                                                  |

Keep `gateway/Gateway.types.test.ts` and the `GatewayCauseTest` cases reached by `node/ErrorCause.test.ts` unchanged.
L3 and the rollback assertions in L4 guard existing behavior. Record their baseline outcomes instead of inventing
red where the behavior already holds. Plant the wrong rules above one at a time and restore each before review.

## Generators

- **(a)** Use Effect Schema / `it.effect.prop` (`seed: 119120`, 10 fast / 50 full via `runsFor`). Generate a small
  integer value and 2 to 8 warm calls; all cases reach one fresh call, reuse of the same Effect, and later calls.
  The reads/writes use the one fixed fixture key. Extra shapes and random failures cannot give more coverage here.
- **(b)** Two scoped in-memory handles, three stores: one store writes a fixed value, a second store over the same
  `Sql` reads it, a third over independent SQLite starts empty. These are lifetime cases, not value classes.
- **(c)** On a blank DB, let the first six creates execute and have the wrapper throw a known error on submission
  of the final index before forwarding it. Assert the earlier statements ran and the step was not reached.
- **(d)** On another blank DB, let all seven creates and a `set` run, then throw a known `GatewayError` from the
  callback. Observe the callback reached the write and the whole transaction rolled back.
- **(e)** On another blank DB, enable foreign keys and create test-owned parent/child tables with a
  `DEFERRABLE INITIALLY DEFERRED` reference. For the first transaction only, the wrapper lets the callback return,
  then inserts a child without a parent while still inside the real `nodeSql.transaction` callback. The insert
  succeeds; SQLite's actual `COMMIT` fails and `nodeSql` rolls back. Record that the callback and insert finished,
  and that the failure kept the SQLite cause (capture it at the wrapper and rethrow). Verify the child row rolled
  back too. This is not a stand-in that throws after a successful commit. Disable the fault for the same-store retry.
- **(f)** After committing a known value, overwrite it and insert a second key, then throw a plain error in the
  warm callback. Verify `Storage` carries that error, the committed value is unchanged, and the second key is absent.
  The failure points in (c) through (f) are fixed so each one passes the preceding work and hits its own boundary.

## Measure before and after, and keep the receipt

Use the same driver on the pinned base and the implementation. Use a temporary driver (not committed) or a
`node --input-type=module` here-document from the repo root. Import the actual `gatewayStore` and `nodeSql` `.ts`
modules and use `Effect.runSync` only at the command-line edge. Do not replay SQL independently of the store.

1. **In-memory count.** Open real `node:sqlite` `:memory:`. Wrap `Sql.exec` and count each successful delegated
   gateway `CREATE TABLE IF NOT EXISTS` and `CREATE INDEX IF NOT EXISTS` by object name. Count `Sql.transaction`
   invocations separately. Do not count prepares, inspection statements or inferred row changes. One store runs
   73,000 `atomic` callbacks, each reading one integer (absent means zero), adding one, and writing the same key.
   Assert final counter `73,000` through the raw adapter without adding a measured transaction.
2. **File reopen check.** On the implementation, commit `fixture = 17` in one `atomic` on a synthetic temp file.
   Close that handle and open the same file through a new `nodeSql` and `gatewayStore`. Two reads in `atomic` each
   return `17`. Record the seven creates on initial use, seven on the first read after reopen and zero on the
   warm read. Close and delete the fixture. This is a local measurement, not a disk-writing `.laws.test.ts`.
3. **Durable local receipt.** Record exact outputs in this plan under this heading before handoff: runnable
   command/driver, base and implementation ref (or base plus working-tree diff), Node/SQLite versions, steps
   and transactions, per-object and total counts, and state check results. Include commands and law/plant
   outcomes for review. Do not leave the evidence in transient shell output alone.

### Local receipt

**The same driver measured 511,000 gateway `CREATE` submissions on the base and 7 on the build.** Both made
73,000 work transactions and saved counter 73,000. With a new handle on the same file, the build read `17`
on both steps, sent seven creates on the first and none on the second. The base also read `17` on both steps but sent
seven creates each time. The driver's in-memory baseline matches the lead's independent count.

Base: `2a8b7c49d6300ed7c19efc87171cb4238c78d58b`. Product: `365a24bd9b4686b02ed1b4b6d8ace5c6740a83b2`.
Both used Node 26.13.0 and SQLite 3.54.0. Run the same command from the root of each checkout after the offline
lockfile install:

```sh
export PATH="$HOME/.volta/tools/image/node/26.13.0/bin:$PATH"
node --input-type=module <<'JS'
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Effect, Schema } from "effect";
import { gatewayStore } from "./next/packages/libfabrika/src/gateway/GatewayStore.ts";
import { nodeSql } from "./next/packages/libfabrika/src/ledger/NodeSqlite.ts";

const open = (path) => {
  const db = new DatabaseSync(path);
  const raw = nodeSql(db);
  const creates = new Map();
  let transactions = 0;
  const store = gatewayStore({
    ...raw,
    exec(query, ...params) {
      const rows = raw.exec(query, ...params);
      const name = /^CREATE (?:TABLE|INDEX) IF NOT EXISTS (gateway_\w+)/.exec(query)?.[1];
      if (name !== undefined) creates.set(name, (creates.get(name) ?? 0) + 1);
      return rows;
    },
    transaction(step) {
      transactions++;
      return raw.transaction(step);
    },
  });
  const report = (phase, steps, state) => {
    assert.equal(transactions, steps);
    console.log(JSON.stringify({
      phase, steps, transactions, state,
      creates: Object.fromEntries([...creates].sort()),
      total: [...creates.values()].reduce((sum, count) => sum + count, 0),
    }));
    creates.clear();
    transactions = 0;
  };
  return { close: () => db.close(), raw, store, report };
};

const memory = open(":memory:");
console.log(JSON.stringify({ node: process.versions.node, sqlite: memory.raw.exec("SELECT sqlite_version() AS version")[0].version }));
const steps = 73_000;
for (let i = 0; i < steps; i++) {
  Effect.runSync(memory.store.atomic(() => {
    const current = memory.store.get("counter", Schema.Int) ?? 0;
    memory.store.set("counter", Schema.Int, current + 1);
  }));
}
const state = JSON.parse(memory.raw.exec("SELECT value FROM gateway_state WHERE name=?", "counter")[0].value);
assert.equal(state, steps);
memory.report("memory", steps, state);
memory.close();

const folder = mkdtempSync(join(tmpdir(), "gateway-ddl-count-"));
try {
  const path = join(folder, "fixture.sqlite");
  const initial = open(path);
  Effect.runSync(initial.store.atomic(() => initial.store.set("fixture", Schema.Int, 17)));
  const saved = JSON.parse(initial.raw.exec("SELECT value FROM gateway_state WHERE name=?", "fixture")[0].value);
  assert.equal(saved, 17);
  initial.report("file initial write", 1, saved);
  initial.close();

  const reopened = open(path);
  const read = reopened.store.atomic(() => reopened.store.get("fixture", Schema.Int));
  for (const phase of ["file first read after reopen", "file warm read after reopen"]) {
    const value = Effect.runSync(read);
    assert.equal(value, 17);
    reopened.report(phase, 1, value);
  }
  reopened.close();
} finally {
  rmSync(folder, { recursive: true, force: true });
}
JS
```

Base output:

```text
{"node":"26.13.0","sqlite":"3.54.0"}
{"phase":"memory","steps":73000,"transactions":73000,"state":73000,"creates":{"gateway_bindings":73000,"gateway_delivered_trace":73000,"gateway_pending":73000,"gateway_spent":73000,"gateway_spent_until":73000,"gateway_starts":73000,"gateway_state":73000},"total":511000}
{"phase":"file initial write","steps":1,"transactions":1,"state":17,"creates":{"gateway_bindings":1,"gateway_delivered_trace":1,"gateway_pending":1,"gateway_spent":1,"gateway_spent_until":1,"gateway_starts":1,"gateway_state":1},"total":7}
{"phase":"file first read after reopen","steps":1,"transactions":1,"state":17,"creates":{"gateway_bindings":1,"gateway_delivered_trace":1,"gateway_pending":1,"gateway_spent":1,"gateway_spent_until":1,"gateway_starts":1,"gateway_state":1},"total":7}
{"phase":"file warm read after reopen","steps":1,"transactions":1,"state":17,"creates":{"gateway_bindings":1,"gateway_delivered_trace":1,"gateway_pending":1,"gateway_spent":1,"gateway_spent_until":1,"gateway_starts":1,"gateway_state":1},"total":7}
```

Product output:

```text
{"node":"26.13.0","sqlite":"3.54.0"}
{"phase":"memory","steps":73000,"transactions":73000,"state":73000,"creates":{"gateway_bindings":1,"gateway_delivered_trace":1,"gateway_pending":1,"gateway_spent":1,"gateway_spent_until":1,"gateway_starts":1,"gateway_state":1},"total":7}
{"phase":"file initial write","steps":1,"transactions":1,"state":17,"creates":{"gateway_bindings":1,"gateway_delivered_trace":1,"gateway_pending":1,"gateway_spent":1,"gateway_spent_until":1,"gateway_starts":1,"gateway_state":1},"total":7}
{"phase":"file first read after reopen","steps":1,"transactions":1,"state":17,"creates":{"gateway_bindings":1,"gateway_delivered_trace":1,"gateway_pending":1,"gateway_spent":1,"gateway_spent_until":1,"gateway_starts":1,"gateway_state":1},"total":7}
{"phase":"file warm read after reopen","steps":1,"transactions":1,"state":17,"creates":{},"total":0}
```

### Laws and plants

The laws-only commit is `3229e976ccce049d9c8d40367b4741eb7925cdef`. With pinned Node, run from `next/packages/libfabrika`:

```sh
# Before the product change, with only the laws present:
nice -n 15 pnpm exec vitest run --maxWorkers=2 src/gateway/GatewayStore.laws.test.ts
# With the product change:
FABRIKA_TEST_DEPTH=full nice -n 15 pnpm exec vitest run --maxWorkers=2 \
  src/gateway/GatewayStore.laws.test.ts src/gateway/Gateway.types.test.ts src/node/ErrorCause.test.ts \
  src/gateway/GatewayRevocation.integration.test.ts src/node/gateway/Tasks.integration.test.ts
pnpm typecheck
```

Baseline: L1 and L2 failed on warm creates; L3 passed for all three faults; L4 passed error and rollback
checks, then failed on warm creates. Product: all 65 tests in 5 files passed, including L1 at full depth
(50 cases), 30 existing error-cause tests and 28 existing integration tests. Package typecheck passed. From the
root, touched-code format and `pnpm lint` passed, including layers, boundaries and dead exports. The broader
runtime suite did not run, to stay within the lane's host and network limits.

In a temporary copy of the store and laws linked to the installed dependencies, the unmodified build passed all
four laws. For each product change below, run only its law with `FABRIKA_TEST_DEPTH=full` using the same Vitest
command for the law file and append `-t 'T2969 L1'` (or the target law number). Each plant caused one failing
test. Only the product file changed between plants. The build was restored in the scratch directory, then the
directory was deleted. No plant was committed.

| Law | Scratch change                                        | First failed check                                          |
| --- | ----------------------------------------------------- | ----------------------------------------------------------- |
| L1  | Run `ensure` unconditionally                          | Rerunning the same effect sends seven creates.              |
| L1  | Run `ensure` during construction                      | Seven SQL statements before the effect executes.            |
| L1  | Omit `gateway_spent_until`                            | Schema inventory has six objects, not seven.                |
| L1  | Omit `gateway_delivered_trace`                        | Schema inventory has six objects, not seven.                |
| L2  | Share readiness across the module                     | Cold second store on the same `Sql` sends no creates.       |
| L2  | Share readiness by `Sql` identity                     | Cold second store on the same `Sql` sends no creates.       |
| L2  | Delete saved state during setup                       | Second store reads null instead of `17`.                    |
| L3  | Set `ready` before DDL                                | DDL fault retry fails with no `gateway_state` table.        |
| L3  | Set `ready` after DDL inside the transaction          | Step fault retry fails with no `gateway_state` table.       |
| L3  | Set `ready` after the callback inside the transaction | Commit fault retry fails with no `gateway_state` table.     |
| L3  | Run DDL before the transaction                        | The DDL fault leaves six schema objects.                    |
| L3  | Run DDL in a separate committed transaction           | DDL fault retry uses two transactions instead of one.       |
| L3  | Wrap the thrown `GatewayError` again                  | The step fault does not return the original `GatewayError`. |
| L3  | Drop the `Storage` cause                              | The DDL fault loses the original error.                     |
| L4  | Run a warm callback outside the transaction           | The failed callback leaks `23` over the committed `17`.     |
| L4  | Clear `ready` on error                                | The step after a warm fault sends seven creates.            |

## Files

| File                                                             | Change                                                                               | Product lines expected   |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------ |
| `next/packages/libfabrika/src/gateway/GatewayStore.ts`           | Guard `ensure` per store, publish `ready` after commit, correct the constructor doc. | About +12, -4            |
| `next/packages/libfabrika/src/gateway/GatewayStore.laws.test.ts` | Four laws on synthetic SQLite and a small counting/fault wrapper.                    | 0 (about 150 test lines) |
| `.kalfa/quests/gateway-schema-2969-PLAN.md`                      | Plan now; fill in the local receipt during the build.                                | 0                        |

No `Runner.ts`, caller, adapter, lockfile or other store edits. No production database, real signals, `launchctl`,
Electron, network or git push.

## Size

1. **Laws and baseline (0.65 agent hours).** Run the measurement on the pinned base, write the laws and record
   baseline reds and unchanged behavior. Plan step itself targets ten minutes.
2. **Build and receipt (0.45 agent hours).** Apply the private guard, run laws and plants, and repeat the count.
   From `next/packages/libfabrika`, run
   `nice -n 15 pnpm exec vitest run src/gateway/GatewayStore.laws.test.ts src/gateway/Gateway.types.test.ts src/node/ErrorCause.test.ts`
   and `pnpm typecheck`. From the root, check format for the touched code and run `pnpm lint` within the remaining
   lane budget. Report broader checks not run rather than invoke suites that use disallowed hosts or network.
3. **Independent review (0.35 agent hours).** Check the patch and the baseline/after receipt; confirm plants were
   reverted and no disallowed paths or staged scratch files remain. The total lane is two hours from 12:12 UTC.

## Findings

No out-of-scope fix proposed. The synthetic receipt will measure statement calls and transaction behavior on Node
SQLite, not Cloudflare runtime time or production traffic. The unchanged Cloudflare adapter uses its own
`transactionSync` contract; this lane does not run a real Durable Object or measure its eviction timing.
