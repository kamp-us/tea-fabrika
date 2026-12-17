# Plan: L6's boundary walk reads only the new child's rows (ticket 2891)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2891. This pull request is one slice of it, so its body says
`Part of #2891`, not `Closes`. Version: `next/`, in `next/packages/libfabrika` only. Test code only: no product line
changes. Paths and lines are checked against main at `35b90de`. Installed (`pnpm-workspace.yaml` catalog): effect
4.1.3, fast-check 4.10.2, vitest 5.1.2.

**No call is under 80%.** Each call below says how sure it is.

```text
The whole idea. L6 (StartChildBoundary.integration.test.ts), one law, 20 runs fast / 200 full:
  each step starts one child whose first letter is a ~2 MB row, then reads rows to check that start.
  Today the read is all([target]): every known name's lifecycle stream AND inbox.
  So step k re-reads the ~2 MB inbox of every child from steps 1..k-1: quadratic, 3.36 GB per 20 runs.
  Change: read store.entries([target]): `processes`, `processes/<target>`, `<target>/inbox`. One 2 MB row per step.
  Lead's measure (4-core box, 20 runs): 26 s -> 20.5 s, L6 green. Every L6 check sees the same rows it checks.
```

## The answer

- **The swap is safe, and every L6 check stays equal (90%).** The checks in the `boundary_start` case look at two
  sets of rows: `started` rows naming `target`, and rows in the stream `<target>/inbox`. Product code writes a
  `started` row only into `processes/<name>` of the name it starts (`ProcessManager.ts:351-367`, via
  `ProcessTable.events`, `Process.ts:113`), and the first letter only into `inbox(name)` (`ProcessManager.ts:372`).
  An inbox row can never carry the tag `started`: the mailbox writes `_tag: "send"` (`Mailbox.ts:86`) and refuses any
  `ProcessEvent` tag from a non-brain writer (`Process.ts:127-131`). So on the code as built, the narrow read returns
  exactly the rows both filters keep today. The rev check (`first.rev === starts[0].rev + 1`) uses the ledger's one
  global rev, so it does not depend on which streams were read.
- **No other move's reads change (90%, the lead's lean).** `boundary_start` is in one suite only, `boundarySuite`
  (`StartChildTest.ts:2286-2296`), so this edit reaches L6 and nothing else. `all()` is shared by the other suites
  (`StartChild.integration.test.ts`, `StartChildExit.integration.test.ts`); changing it there is another file's
  speed work, out of this quest's scope. `checkpoint_starts` (exit suite) has the same shape with ~1.1 MB inboxes; it
  goes under Findings.
- **Same runs, same seed, same timeouts, same input classes, same checks.** `prop(...)`'s arguments, `SEED`,
  `numRuns`, the 600 s test timeout, the 20 s `call` timeout, `Tape` and `Cell` all stay as they are. One line changes,
  plus a one-line comment.
- **What is left is product cost.** About 79% of the fast-depth time stays (20.5 of 26 s). It is the 2 MB writes,
  the runner's checkpoint re-reads and unpaged turn reads. Findings, with numbers, no fix.

## What I read, and what runs today

- `node/StartChildBoundary.integration.test.ts`: five lines, calls `StartChildTest.boundarySuite(databases)`.
- `runtime/StartChildTest.ts:2286-2296`: `boundarySuite` is one `prop` over the one move `boundary_start`,
  `{ fast: 20, full: 200 }`.
- `runtime/StartChildTest.ts:663-674`: `Tape` is 6 to 20 cells. `can.boundary_start` (line 967) holds while a starter
  is live and `next.calls() < PIDS.length - 6` (34 ids). `BOOT` (line 291) starts four names and uses four ids, so a
  run takes up to 20 `boundary_start` steps.
- `runtime/StartChildTest.ts:299` and `878-880`: `RUNS` is `starter`, `merger`, `plain`. A boundary child runs
  `BOUNDARY_PROGRAM`, so it is never a starter. Each step picks one of the two boot starters and adds one live
  boundary child to `world.names` (line 1321).
- `runtime/StartChildTest.ts:759`: `all(extra)` reads `store.entries([...world.names.keys(), ...extra])`.
- `node/StartChild.test-support.ts:142-151`: `entries(names)` reads `processes`, then `processes/<n>` and `<n>/inbox`
  for each name, one `ledger.read` from rev 0 each, and sorts by rev. It provides its own ledger layer, so it needs no
  services: `inContext` around it changes nothing. It is the only `Store` (`rg` over `next/`).
- `runtime/StartChildTest.ts:1271-1324`: the `boundary_start` case. After the door letter, `rows = all([target])`;
  then `starts` (tag `started`, body name `target`), `letters` (stream `<target>/inbox`), the length checks, the
  row-size check, the body check, the rev check, the answer check.
- `runtime/StartChildTest.ts:1230` and `1263`: two other cases already call `store.entries([...])` with just the names
  they check, outside `inContext`. The swap copies that shape.
- `processes/ProcessManager.ts:351-373`: in one turn, `started` goes to `ProcessTable.events(request.name)` and the
  first letter to `inbox(request.name)`.

### Why the read was quadratic

With `k` steps in a run, step `i` reads the inboxes of the `i - 1` earlier boundary children, each one ~2 MB row,
plus its own. A run of 13 steps reads 13 + 78 = 91 inbox rows, about 182 MB. Twenty such runs are about 3.6 GB, which
matches the lead's 3.36 GB count. After the swap, step `i` reads one inbox row: 13 rows per run, about 0.5 GB per 20
runs.

### Settled notes searched

`rg -il` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` for "repeated work|test
speed|slow (law|test)|integration leg", "row limit|ROW_LIMIT|2 MB|2_000_000", "slow|budget|duration", "row
limit|platform row". No note decides how a law reads its rows or a test-time budget. The hits on "slow|budget" are
about other things (signing, ledger seals, settings). The test depth is decision 0535 as read by
`next/packages/vitest/src/Depth.ts` (`FABRIKA_TEST_DEPTH`); this plan does not touch it. The shape to follow is the
two earlier speed pull requests: https://github.com/kamp-us/tea-fabrika/pull/2742 (the test seed stops rebuilding the
same history) and https://github.com/kamp-us/tea-fabrika/pull/2752 (each slow law stops repeating work, with "no
runs / timeout / input class change").

## How others do it

- **Read the stream you check, not the whole log.** An event store reads one stream by name, and reads the
  all-streams log only when the reader needs everything (EventStoreDB, "Reading events":
  https://developers.eventstore.com/clients/grpc/reading-events.html, reading a stream versus reading `$all`). L6
  checks one child's start and first letter, so it reads that child's two streams and the shared `processes` stream.
- **A property test keeps its oracle cheap per step.** fast-check's model-based testing runs the model's `check`
  and `run` on every command (https://fast-check.dev/docs/advanced/model-based-testing/). Work in a step that grows
  with every earlier step makes the run quadratic. The usual fix is to look only at what this step changed, which is
  what the narrow read does.
- **Erlang/OTP and Elm** have nothing to say about how a test reads its storage. Common Test's advice is the same in
  spirit: check the effect of the one action under test.

## The shape

`runtime/StartChildTest.ts`, the `boundary_start` case (line 1286). Before:

```ts
const rows = yield * all([target]);
```

After:

```ts
// Only this child's rows: `all` would re-read every earlier boundary child's ~2 MB first letter each step.
const rows = yield * store.entries([target]);
```

Call (95%): `store.entries` directly, not `inContext(store.entries(...))`. `entries` needs no services
(`Store["entries"]` returns `Effect<ReadonlyArray<Entry>>`, `StartChildTest.ts:102`), and lines 1230 and 1263 already
call it this way. The lead's measured version wrapped it in `inContext`; both read the same streams.

Nothing else in the file changes. `all`, `prop`, `boundarySuite`, the support file and the integration test file
stay as they are.

## One value traced through

Run 1, step 3 of L6. `world.names` holds `starter:1`, `starter:2`, `plain:1`, `sender:1`, `merger:1003`,
`merger:1005` (two earlier boundary children; `fresh()` numbers come from `world.n`).

1. `name = starter:2`, `target = merger:1007`, `inputBytes = 2_000_000 - 400 - (alt % 16)`.
2. The door letter asks `starter:2` to start `target` with that input. In one turn, the brain appends
   `started { name: merger:1007, process: p }` to `processes/merger:1007` at rev `r`, and the first letter to
   `merger:1007/inbox` at rev `r + 1`.
3. Today: `all([target])` reads `processes`, then the lifecycle stream and inbox of all seven names: two old ~2 MB
   letters plus the new one, about 6 MB.
4. After: `store.entries([target])` reads `processes`, `processes/merger:1007`, `merger:1007/inbox`: the new ~2 MB
   letter only.
5. `starts` holds the one `started` row at `r` either way: no other stream can hold a `started` row naming
   `merger:1007`. `letters` holds the one row at `r + 1` either way: the filter is by stream name, and only
   `merger:1007/inbox` has that name.
6. The size, body, rev (`r + 1 === r + 1`) and answer checks get the same values, so they pass or fail the same.

## Laws

This is a speed change to a test, so the law is L6 itself, unchanged and green, plus the timing evidence. No new
law file. The plants are run by hand in the build step to show the narrow read still turns L6 red; each one is
reverted, never committed.

| Id  | Law                                                                                                              | Kind                                                                                                     | Inputs                                                                  | Plant that turns it red                                                         |
| --- | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| W1  | L6 passes at `FABRIKA_TEST_DEPTH` fast (20 runs) and full (200 runs), same seed 119120                           | test                                                                                                     | generated: `Tape` of 6 to 20 `boundary_start` cells, classes (a) to (d) | (a) to (d) below                                                                |
| W2  | L6's `prop` arguments, `SEED`, `Tape`, `Cell`, both timeouts and every `expect` text in the case stay byte-equal | review of the diff (`git diff` shows one changed line and one added comment line in `StartChildTest.ts`) | none: a diff check                                                      | any edit outside line 1286                                                      |
| W3  | L6's fast-depth time drops                                                                                       | evidence, not a gate                                                                                     | the same 20 runs                                                        | none: wall time is noise, so it gates nothing; it goes in the pull request body |

Plants for W1, each in product code, each must make L6 fail with the named message:

- (a) Drop the first letter: in `processes/ProcessManager.ts:371`, change `if (first !== undefined)` so it never
  appends. Red: "L6: the boundary input is written once" (0 letters).
- (b) Write the first letter twice: append it a second time at a new id after line 372. Red: "L6: the boundary input
  is written once" (2 letters).
- (c) A row between the start and the letter: append one more `processes/<name>` row before line 371. Red: "L6: the
  first letter follows the start with no intervening row".
- (d) The `started` row in the wrong stream: in line 352, pass `ProcessTable.events(\`${request.name}-x\`)`. Red:
  "L6: a valid first letter survives an oversized full Cmd" (0 starts in `processes/<target>`), or an earlier failure
  in the same step.

## Generators

No new generator. L6 keeps `Tape` and `Cell` (`StartChildTest.ts:625-674`) and `NOBODY` people. The classes the
plants reach, all drawn by today's tape:

- (a) a step where the first letter is missing.
- (b) a step where the first letter is written twice.
- (c) a step where a row lands between the start and its letter.
- (d) a step where the start is written outside the child's own lifecycle stream.

What the narrow read gives up, said whole: a second `started` row naming `target`, written into another known name's
lifecycle stream after the first letter. Today's `all` would see it; the narrow read would not. Product code cannot
write it: only `ProcessManager` writes under `processes/`, and it always writes to `events(request.name)`. A bug of
that kind is a lifecycle-placement bug, not a row-limit bug, and the process table's fold reads only
`events(name)` per name (`Process.ts:496-506`). I keep the narrow read (85%); if the lead wants that class held
here too, the plain other way is a `Store` field that reads lifecycle streams without inboxes, which grows the
support file and costs about the same as today's lifecycle reads.

## Files

| File                                                     | Change                                                                                | Product lines expected |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------- | ---------------------- |
| `next/packages/libfabrika/src/runtime/StartChildTest.ts` | line 1286: `all([target])` becomes `store.entries([target])`, plus a one-line comment | 0                      |

Not touched: `next/packages/libfabrika/src/node/StartChildBoundary.integration.test.ts`,
`next/packages/libfabrika/src/node/StartChild.test-support.ts`, `next/packages/libfabrika/src/node/dev/dev.ts`,
`next/apps/fabrika/src/instance.ts` (another lane).

## Size

1. One slice, one commit, about 2 lines. The build step: make the edit; run L6 at fast before and after on the same
   box and note both times; run plants (a) to (d) one at a time and revert each; run L6 once at full depth
   (`FABRIKA_TEST_DEPTH=full`, about 4 to 5 minutes on a 4-core box) to show 200 runs pass; then `pnpm format`,
   `pnpm lint`, and `nice -n 15 pnpm exec turbo run test typecheck --affected`. About one agent hour.

Run command for L6, from `next/packages/libfabrika`:

```sh
nice -n 15 pnpm exec vitest run src/node/StartChildBoundary.integration.test.ts
FABRIKA_TEST_DEPTH=full nice -n 15 pnpm exec vitest run src/node/StartChildBoundary.integration.test.ts
```

## Glossary

No new domain word.

## Findings

Numbers marked "lead" are the lead's per-query counts over 20 runs at fast depth on a 4-core box; I did not run
them again (this step only reads). After the swap, L6 still takes about 20.5 s at fast depth. CI's full run took
317 s (https://github.com/kamp-us/tea-fabrika/actions/runs/46429736307), so at the same ratio a full run lands near
250 s. The ticket's 45-minute leg needs more than this slice.

1. **Each boundary start writes a ~2 MB ledger row.** That is the law's own input, just under the 2,000,000-byte row
   limit (`StartChildTest.ts:155`, `1274`), so it stays. What can change is how often product code reads it back.
2. **The runner re-reads its own checkpoint parts (lead: ~1.4 GB per 20 runs).** `ProcessStore.ts:316` (load) and
   `ProcessStore.ts:357` (save, reading the old checkpoint to compare) each join every
   `process_checkpoint_parts` row for the process. A starter's checkpoint holds the asks it was sent, and each ask
   carries `inputBytes` only, but its saved model may hold more. The likely fix is to keep the last checkpoint text
   in memory per process, or to compare by hash, which is product work for its own ticket.
3. **Unpaged `turn.read` (lead: ~460 MB per 20 runs).** `ledger/internal/ledgerStore.ts:457-462` reads a whole stream
   from `after` with no page and decodes every row. Callers that pass `after = 0` on an inbox, such as
   `ProcessManager.ts:274` (a duplicate check over the watcher's whole inbox), read every letter each time. Which
   caller reads the 2 MB rows here is not yet pinned down: a per-caller count would say.
4. **`checkpoint_starts` (exit suite, the other L6 law) has the same quadratic read.** `StartChildTest.ts:1341` calls
   `all(asks names)` after each step, which re-reads every earlier child's ~1.1 MB inbox. It lives in
   `StartChildExit.integration.test.ts`, outside this quest; the same one-line swap to
   `store.entries(Arr.map(asks, (ask) => ask.name))` should hold there, by the same argument, but its checks and
   plants need their own read.

What this plan cannot tell us: the full-depth time after the change on CI (the build step measures it on the box
only), and whether the 45-minute leg gets its margin; that needs the other slow files of ticket 2891.

## Open questions

None for the owner.
