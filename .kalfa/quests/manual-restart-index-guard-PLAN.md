# Plan: an indexed letter is not written again during manual restart (#3046)

[#3046](https://github.com/kamp-us/tea-fabrika/issues/3046), `next/`, `@kampus/libfabrika`. Base `ca33cdb06`, branch
`umut/3046-manual-restart-guard`, no PR at planning time. Source paths below are relative to
[`next/packages/libfabrika/src/`](../../next/packages/libfabrika/src/).

**The guard is reachable. Add a test, not a product change.** A manual restart can commit the old process's letter
index and lose the rest of the step. Retrying through `ProgramRunner.restart` resumes that saved handoff before the
request retry check. The old checkpoint still says `prepared`, and the inbox letter is still after its cursor. With
only the guard removed, the runner sends write statements to SQLite even though the rows stay the same. Assert zero
old-process checkpoint and index write attempts through the second `after_checkpoint` seam, not zero writes for the
whole call. Confidence: 98% on the call path and 95% on the fixture and SQL observation; confirm the plant in the build.

```ts
// Sketch: existing shape and path, not a new API or saved format.
const request = {
  id: "restart-counter",
  build: "build-b",
};

// Failed saved fold: A has a prepared checkpoint and inbox letter, no index entry.
// restart(request), cut at after_checkpoint: A still has that checkpoint, now with the entry;
// the saved manual journal is checkpointing from A to B, not yet complete.
// restart(request), no cut: ensure resumes that handoff; A gets zero write attempts.
// checkpointed records the request; B opens and folds the accepted letter once.
```

## Where this comes from

- [#2996](https://github.com/kamp-us/tea-fabrika/issues/2996) and [#3037](https://github.com/kamp-us/tea-fabrika/pull/3037)
  moved the checkpointing step to `runtime/internal/handoff.ts`. The parent of `8b3ad408d` had the same guard in
  `Runner.ts`. The [review](https://github.com/kamp-us/tea-fabrika/pull/3037#issuecomment-7291515816) removed it in a
  scratch copy: 198 tests in 16 files passed. That is evidence of a missing law, not evidence that the branch is dead.
  T2996 L3 covers a **crash** replay (the successor already has a checkpoint), not this manual replay.
- [Elm](https://guide.elm-lang.org/architecture/) keeps the model, updates and view separate. The test drives the existing
  runner service and lets its tea machine produce the saved journal, rather than manufacturing a reducer state.
  [Erlang/OTP supervision](https://www.erlang.org/doc/system/sup_princ.html#restart-strategy) and
  [1811](../decisions/1811-program-processes-follow-otp.md) distinguish a replacement process from a stable name. The
  SQLite handoff is our host's work, not an OTP rule. The two process IDs must be different.
- The lockfile and installed guides agree on Effect 4.1.3 and tea 0.31.0 (Vitest 5.1.2, fast-check 4.10.2).
  Tea's [installed idempotency reference](../../next/packages/libfabrika/node_modules/@demlik/tea/docs/reference/idempotency.md)
  distinguishes pending from done. It keys intake by request; it cannot replace a lookup in a process's letter index.
  Use the existing scoped SQLite and `Sql` stand-ins, and `TestClock`; add no new dependency or state machine.
  [SQLite UPSERT](https://www.sqlite.org/lang_upsert.html) can skip an equal update; [SQLite IGNORE](https://www.sqlite.org/lang_conflict.html)
  can skip a conflicting insert. Neither keeps the runner from sending a write statement.
- `next/AGENTS.md` at this base requires explicit tea machines, matching tagged values through their unions and scoped
  resources. This is a behavior test at the runner and storage boundaries, not a lint or type rule. There is no new
  setting, public contract, Effect Schema, protocol, or glossary word.

## Request classes at this base

The trusted control operation forwards via `cloudflare/DispatcherLive.ts:82`, `ProcessObject.ts:77–102`, and
`cloudflare/runtime.ts:2654–2661` (decode `{ id, build }`; quota resume via `runtime/QuotaRunner.ts:92–100`) to
`ProgramRunner.restart`. The Node dev control wrapper forwards the same operation (`node/dev/dev.ts:774`). Test the
exported `ProgramRunner` service (`runtime/Runner.ts:564–569`), below the control, auth, quota and transport layers.
It does not need the platform to recover. The request ID below is not the inbox letter ID in `Turn.prepared`.

| Request or saved work                                                   | Path before the letter guard                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| New restart of a live process                                           | `restart_requested` saves `writing_exit` with manual origin, writes `shutdown`, records `exit_written`, then starts immediately on the asked build. `started` persists manual `checkpointing`. The guard is reached only if the predecessor checkpoint exists and decodes as `prepared`; a normally folded letter leaves `turn: null` and exits earlier.                                                                                                                                                                                                                                                 |
| New restart of a stopped process                                        | Enters immediate `waiting_start` directly if the journal is idle or eligible to replace a waiting crash (`waiting_recovery` or scheduled `waiting_start`). No new manual exit on this path. An earlier failed saved fold can leave a prepared checkpoint and accepted, not yet indexed mail. This is the positive first handoff in the proposed law. If the crash has already advanced to a successor before this request is handled, the fresh request instead uses the current process/status.                                                                                                         |
| Retry while manual work is pending in `writing_exit` or `waiting_start` | `call` takes the permit and runs `ensure` before the restart body (`Runner.ts:2623–2649`). `ensure` resumes the saved write. After `after_exit` or `after_start`, it can still be the _first_ manual handoff, not a replay of an index write. A committed start can be retried on its saved request and returns the same process. If preflight fails again, the body does not run.                                                                                                                                                                                                                       |
| Retry while manual work is pending in `checkpointing`                   | `ensure` resumes the saved manual handoff. After a cut at `after_checkpoint`, its previous index write is already committed, while `checkpointed` and the completed request are not. This reaches the target guard before any request-ID check. A different ID, a conflicting build, or another entry point that runs `ensure` (`open`, `msg`, `init`, `due`, or `swap`) can resume the same saved work first. A conflict is checked after preflight, not a promise of zero writes. `mailed` does not run `ensure`.                                                                                      |
| Repeat a completed request ID, same or different build                  | With no manual handoff pending, `s.requests` answers an equal repeat (`ready` can still do ordinary work), or `bad_input` for a changed build (`Runner.ts:2991–3029`). Neither starts a second handoff. The body also checks `flying` for a manual ID in three pending tags; on ordinary generated manual work these immediate steps are drained by preflight or preflight fails. Do not assume that the `flying` lookup itself resumes the handoff, or claim unreachability for all decodable legacy journals.                                                                                          |
| Overlapping requests on one runner                                      | The same `Semaphore.make(1)` covers `ensure` and the request body (`Runner.ts:691–713`, `:2634–2649`). Equal IDs serialize to a new request then a completed retry; a changed build is a conflict after the first completion. If the first releases the permit after a cut, the next entrant resumes its journal, even with another ID. Distinct fresh IDs without a cut can replace successive processes when each is eligible; they do not both hand off the same pending process in parallel. The permit is per runner, not evidence for independently constructed writers or for transport ordering. |
| Crash replacement, external replacement, swap or reserve fault          | Crash-origin checkpointing uses `next.exists`, not `placedByAny`. Adopting an external successor of a waiting crash retains that origin (`ensure`, `waitingFor`, `adopted`); `ProcessManager.start` on its own does not request a manual handoff. Swapping code keeps the process and uses `finishSwap`. Control quota resume can fail before the runner. Keep all these out of this law.                                                                                                                                                                                                                |

`runtime/internal/supervisor.ts:520–568,605–676` gives the new and pending transitions. The earlier `ensure`
external-adoption check considers only a waiting crash path or a scheduled start (`Runner.ts:1200–1223`), not an
already saved `checkpointing` tag. A live B in the registry therefore does not divert the target replay.

**Separate checks.** `Process.ts:543–564` matches the whole saved start and the caller's `for` and `parent` to answer
an already committed `ProcessManager.start`; that is neither restart-request identity nor accepted-mail identity.
`Runner.ts:2851–2862,3050–3059` uses `placed`/`placedByAny` to answer a delivered letter's resend, and
`:1679–1686` uses the index to fold an earlier process's accepted mail without fresh admission. Those checks stay.
`ProcessStore.ts:396–469` is a different last line of defense: checkpoint/placement are atomic, equal checkpoint text
skips the update, and `INSERT OR IGNORE` keeps the `(process,id)` row. `placedByAny` looks across all process IDs under
one name. The witness here is the same predecessor's row; no fabricated other-process placement is needed.

## One value traced

1. Reuse the real [P80 H3 case](../../next/packages/libfabrika/src/runtime/RunnerSupervision.integration.test.ts#L1000).
   Boot A. Send one valid person-only `add` letter with `n = 7` via the runner delivery method. The test program's
   `crashAdd = 2` allows preparation and throws on the first saved fold. `Runner.ts:3196–3219` saves `prepared(id)`
   then appends; the fold fails before `catchUp` saves a cleared turn and placement (`:1783`). Check the old model is
   unchanged, the matching letter is actually in the inbox after `saved.after`, `placedByAny(id)` is null, and A is
   waiting for crash recovery. Do not advance the clock to the crash deadline.
2. Set only the existing one-shot `after_checkpoint` fault and call `restart(request)`. It replaces stopped A with B
   rather than waiting out crash backoff. Manual `handOver` finds the letter and calls `previous.save(checkpoint,
   [placement])` without altering the checkpoint or old model (`handoff.ts:25–45`). Assert the injected fault is the
   failure, the write recorder saw the first placement attempt, and A's own placement is the matching `{ id, rev, pos }`.
   Read the saved journal: `checkpointing`, `after: A`, `process: B`, `origin: manual` with the exact request, and
   no completed entry for it. Read back the exact old checkpoint with the prepared turn still present. These reads
   are observations, never writes to create a row or a journal.
3. Clear the recording window and retry the same public call. On the same runner, `ensure` uses its held journal;
   with a new layer, it reloads that same journal from the unchanged memory database. `resume` selects A and B and
   calls `handOver` again (`Runner.ts:1084–1103`). The original letter, cursor and prepared turn are the same as on the
   first pass, but `previous.placedByAny` is now non-null. The guard returns before fetching the inbox or calling save.
   Require a second `after_checkpoint` marker in the new window, then zero checkpoint/index DML for A through that marker.
4. Let the retry finish. It durably records `idle` on B with one matching completed request, adopts B and folds the
   accepted letter to `{ count: 7 }`. Assert the same successor and sole manual restart fact, no duplicate inbox
   letter, and the original placing unchanged. B's fold and journal completion are allowed to write. Do not assert
   zero activity, wake, ledger, telemetry or successor writes for the entire retry.

## Laws

| Law                                                                                                                                                     | Kind and input                                                                                                                                                                                            | What turns it red                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **T3046 L1. Resuming manual checkpointing of an already indexed letter sends no old-process checkpoint or index writes and completes the replacement.** | Test, `runtime/RunnerManualRestart.laws.test.ts`, cases (a) and (b). Positively witness the first old-process index write and the replay seam. Check the expected durable journal and successor as above. | **P1:** delete only `(yield* previous.placedByAny(prepared.value.id)) !== null` from `runtime/internal/handoff.ts:34`. Both cases must fail on the replay DML assertion. The retained inbox letter still matches, so even unchanged text and an ignored insert send the checkpoint upsert, part cleanup and index insert for A. A row snapshot or `changes()` would miss this. |

Use real synchronous SQLite over `:memory:` and the existing `Sql` contract. In the P34 world, add a small
`memoryWorld` entry that obtains scoped handles with `@kampus/vitest/TestDatabase.make(":memory:")` and wraps them
with `nodeSql`. Factor only the wiring that takes ledger, state and authority `Sql` handles so the existing disk-backed
`world` still opens, exposes and reopens exactly the same stores. The new caller never calls `world`'s disk constructor
or `w.reopen()`; a cold retry rebuilds `w.layer()` while the same three SQLite handles remain open. No mocked `load`,
`placedByAny`, generated journals, triggers or schema/row injection.

Use the existing `trailing` SQL wrapper and ordered `fault` trail. Record attempts at `Sql.exec` for `INSERT`,
`UPDATE` or `DELETE` on `process_state`, `process_checkpoint_parts` and `process_letters`, with table and first (process)
bind; recognize `INSERT OR IGNORE`. Keep the existing checkpoint-read marker unchanged. Include only A through
`after_checkpoint`; assert a first-pass entry for `process_letters` with A and the letter ID. Do not compare exact counts
or SQL text as the law. Use the same real delegate and leave the SQL call's result unchanged. This observes the absence
of a write at the boundary that receives it, not the presence of a source line or of a particular implementation of
`placedByAny`.

## Generators

- **(a) Same runner:** hold one layer for the cut and retry; use valid generated letter and distinct restart IDs,
  a bounded nonempty selected build distinct from the original, and positive bounded `n`. The fault is fixed at
  `after_checkpoint`, the only seam proving the first index save and not the completed request. P1 must fail here.
- **(b) Rebuilt runner:** same inputs and fault, then reconstruct the runner layer before the retry, without reopening
  the database handles. P1 must fail here too. Run both classes explicitly (don't sample which class), with `fc.uuid`,
  bounded values derived from the generated inputs, and `runsFor` as in H3. Use a seed named for 3046. No wall-clock sleep.

Earlier false cases need no new matrix: P80 H3 proves the required first write for an unindexed prepared turn and the
legacy T2957 L3 and recovery journal walks already cover restart request identity. The new law's positive first pass
prevents interpreting a handoff that never ran as a pass. Concurrency is mapped above, not added as a different law.

## Files

| File                                                                     | Job                                                                                                                            | Product lines expected |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------: |
| `.kalfa/quests/manual-restart-index-guard-PLAN.md`                       | This proof and build contract                                                                                                  |                      0 |
| `next/packages/libfabrika/src/runtime/RunnerManualRestart.laws.test.ts`  | T3046 L1, about 100–140 test lines; `package.json` excludes integration files from regular tests, so use the ordinary law file |                      0 |
| `next/packages/libfabrika/src/runtime/RunnerSupervision.test-support.ts` | Share the P34 wiring with a scoped memory entry and record write attempts, about 30–50 test fixture lines                      |                      0 |
| `layer-rules.json`                                                       | Place the new law in existing `next-runner-world`; one path, no new import permission or exception                             |                      0 |

No changes to caps or `RunnerSupervision.integration.test.ts`. No changes to reason schemas, stored text, retry
identity, quota rules or docs. [#3100](https://github.com/kamp-us/tea-fabrika/pull/3100) landed the compatible lane:
new supervisor actions use the known words while existing bounded reasons still decode, write, and retry exactly in
public starts, downs and pending journals. [#3012](https://github.com/kamp-us/tea-fabrika/issues/3012) is open for the
public boundary and remains so. [#3026](https://github.com/kamp-us/tea-fabrika/issues/3026) is not part of this work.

## Size

1. Land one slice, three build files, 0 product lines, about 1–2 agent hours including the proof run and review.
   Run the new law by path on the unmodified guard at fast and full depth. In a scratch tree delete only P1, run the
   same law and require both failures at the replay DML assertion, then restore and rerun. Run libfabrika's ordinary
   tests and typecheck, and check lint including layers. Review the preserved #3100 fixture consumers. No signals,
   `launchctl`, Electron, network or connection to an existing database in the law or plant. No host-only law is needed.

## Open questions

None for the owner. If the written law cannot distinguish P1 under a valid public flow, report the observed trace and
stop; do not fake a red test, broaden the contract or remove the guard speculatively. Reference #3046 rather than
closing it until the public-path plant fails as specified.

## Findings

- No out-of-ticket fix proposed. The earlier mutation run predates this witness. On `ca33cdb06` the call path above is
  a source proof, not a run of the proposed test. A standalone in-memory SQLite check using the current SQL verified
  that three DML statements can change one index row on the first pass and zero rows on replay. It did not drive the
  runner. The law will not establish physical I/O, latency, quota cost, real object wake behavior, or safety under
  multiple independently constructed writers. Those claims are not needed for this guard.
