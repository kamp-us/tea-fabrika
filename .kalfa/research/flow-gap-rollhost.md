---
summary: When a host rolls or redeploys while a run waits on a step, does the step's process come back on new code, and what do Temporal, Restate, DBOS, Inngest, Cloudflare and Azure do with an open wait when the revision changes, read from source and docs plus the repo's own Cloudflare runner, to settle the hold default, whether the resume check at restart fires, and whether P6 is worth building.
---

# A host rolls while a run waits: what happens to the open wait

Read on 2026-12-08. Source files and docs were fetched as raw text with curl from the default branches (no commit
pinned, except the repo, read at commit `0a441d288`). No summarizing fetch was used. Nothing ran: every claim about the
repo's runner is from reading code, and no test in the repo swaps a program under a stored process. Every spelling of
ours below is a placeholder. Earlier files: [flow-versioning.md](flow-versioning.md) (trace rows 5 to 8, P2, P4, P6,
P10, the "rolling hosts" gap) and [flow-programlife.md](flow-programlife.md) (a restart is a new pid).

## Answer first

**Yes, a rolling host is a real case for v1. The step's process does come back on new code, with no event to say so.
Build the floor (a digest check at the moment work resumes, a hold in the hub, a typed error). Do not build P6.**

- **Does the process come back on new code?** On the repo's only runner, yes, at its next wake. A wake boots a life from
  the saved journal on whatever code the Durable Object holds, with the same pid ([runner.ts](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/cloudflare/internal/runner.ts)
  lines 1 to 19, 197 to 243). Cloudflare applies new code to an active object within 300 seconds by default, and at most
  24 hours ([code updates](https://github.com/cloudflare/cloudflare-docs/blob/production/src/content/docs/durable-objects/deployments/durable-objects-code-updates.mdx)).
  Most engines below do the same unless a pin says otherwise. Only a pin keeps the old code: Restate always, Temporal
  and Azure on request, DBOS by version name.
- **What do engines do with a wait on a new revision?** None of the four that can fail on a mismatch ends the run by
  default. Temporal retries the failed task "forever until issue got fixed", Restate retries with no limit, Azure returns
  the work to the queue, DBOS leaves it pending. Zero hold would be the outlier. See the table below.
- **Hold default.** Lean: not zero. Make it bounded and name the number by trial. The sources give a floor (300 seconds,
  Cloudflare's window) and a ceiling (24 hours, its maximum). None gives the value. 60% sure.
- **Does the resume check "at restart" fire?** Not on a deploy, as P2 is written. On the runner a deploy makes no
  restart, no new pid and no `started` fact. `started` is written once per pid, at the start
  ([runner.ts](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/cloudflare/internal/runner.ts)
  lines 326 to 333, 385). Every engine checks when work resumes (a replay, an attempt, a dequeue), never at a restart.
  Hang the check on the wake. 80% sure.
- **P6 (re-check from the run's current state).** Skip it for v1. No engine checks a run's future. They all check at the
  moment of use, and lazy detection is what they ship. 65% sure.

**How sure, by claim** (the rule from the brief):

| Claim | Certainty | Why |
| --- | --- | --- |
| Engines that can mismatch wait by default, never kill | high | Temporal (two SDK sources, B), Restate (source, B), DBOS (two SDKs, B), each checked in code; Azure (D) agrees |
| Rolling hosts apply new code to waiting work without a signal | moderate | Repo code (B) and Cloudflare docs (D) agree, but nothing ran |
| On the runner, an incompatible deploy ends the process | moderate | One reading of code (B), pinned by one existing test for the defect path; the incompatible-code case itself has no test |
| Hold default is not zero | low | A design call. Evidence is that others wait; the value has no source |
| P6 is not worth it for v1 | moderate | Absence across five sources I read; absence is not proof |

No settled ruling is overruled. Three research-file assumptions are corrected: see "What this means for our language".

## Table: what each engine does to an open wait on a new revision

"Default" means no pin, no patch, no version flag set by the author.

| Engine | How new code reaches the open wait | On a mismatch, by default | What pins or holds | Grade |
| --- | --- | --- | --- | --- |
| Temporal | The next workflow task replays history on the new worker code | The task fails, the run stays open, the server retries until fixed or the run's timeout. Fail-the-run is opt-in | Worker Versioning pins a run to its build. Rolling deploys are "incompatible" with it | B (Go and Rust core), D |
| Restate | Never, for a started call: its deployment is pinned at first invoke. New calls go to the newest | A pinned deployment that is gone, or a journal mismatch (code 570), is a transient error and is retried, no limit by default | Pin per invocation; the docs say the old deployment must be guaranteed to live until its calls end | B (invoker), D |
| DBOS | Only a process whose application version equals the workflow's version recovers it | A new version does not pick up old-version pending work. It stays pending until an old-version process runs, or someone recovers it on purpose | Version is a hash of the workflow source by default, or a name you set | B (Python, Go), D |
| Inngest | Always the current code. Saved step results are reused by step id | A removed or renamed step id runs again as a new step. Reorder gives a warning. No error | None for a function; a new function id for a rewrite | D, B (SDK lookup) |
| Cloudflare Workflows | Not documented. Steps are cached by name, so likely like Inngest | Not documented | Not documented | D (silence) |
| Cloudflare Durable Objects | Active object keeps old code up to `max_delay`, then resets and adopts the latest. A deploy can skip versions | Not a check. A new Worker can call an object still on old code | A delay (300 s default, 24 h top), best effort. No pin | D |
| Azure Durable Functions | Version-aware code on newer workers. Older workers refuse newer instances | Without versioning: nondeterminism errors or runs "stuck indefinitely". With it: the old worker rejects, work returns to the queue | `CurrentOrOlder` match by default, `Strict` or `None` on request; `Reject` or `Fail` on mismatch | D |
| Repo runner (Cloudflare) | The next wake of the object boots from the journal on the new code, same pid | Saved state or a message that no longer fits is a defect: one `exited` fact, the row is deleted, the name is gone | Nothing. No version in a row or a fact | B |

## Evidence table

Stance: **steal**, **avoid**, **open**. Grades as in the brief. "Repo" paths are under `kalfa/program/src/` at
`0a441d288`.

| # | Claim | Source | Grade | Stance |
| --- | --- | --- | --- | --- |
| 1 | A replay mismatch fails the workflow task, not the run, unless the worker opts in (default set is empty) | [sdk-core worker config](https://github.com/temporalio/sdk-core/blob/main/crates/sdk-core/src/worker/mod.rs) (`workflow_failure_errors`), [managed_run.rs](https://github.com/temporalio/sdk-core/blob/main/crates/sdk-core/src/worker/workflow/managed_run.rs) (`failed_completion`) | B | steal |
| 2 | Go SDK default `BlockWorkflow`: the run is stuck in the task retry loop, expected to continue "after the problem is discovered and fixed"; `FailWorkflow` "can cause all open workflows to fail on a single bug or bad deployment" | [sdk-go worker.go](https://github.com/temporalio/sdk-go/blob/main/internal/worker.go), [task handler](https://github.com/temporalio/sdk-go/blob/main/internal/internal_task_handlers.go) | B | steal / avoid |
| 3 | The Temporal service retries a failed workflow task and "the Workflow Execution stays open unless the entry says otherwise" | [workflow task errors](https://github.com/temporalio/documentation/blob/main/docs/references/workflow-task-errors.mdx) | D | steal |
| 4 | The Temporal concept page says the run "would fail" on a nondeterminism error. The SDK source above says the task fails. Source wins | [workflow definition](https://github.com/temporalio/documentation/blob/main/docs/encyclopedia/workflow/workflow-definition.mdx) | D vs B | open |
| 5 | Replay compares emitted commands to recorded events; a command with no recorded event is new work. So a change after the end of history is never checked (my reading) | same page; `matchReplayWithHistory` in the task handler | D, B | open |
| 6 | Temporal says rolling deploys "are incompatible with Worker Versioning"; a pinned run "runs entirely on the Worker Deployment Version where it started" | [Worker Versioning](https://github.com/temporalio/documentation/blob/main/docs/production-deployment/worker-deployments/worker-versioning/index.mdx) | D | steal |
| 7 | Restate resolves the pinned deployment on every attempt, and "can't change even if newer deployments have been registered"; only an unpinned invocation takes the latest | [invoker task](https://github.com/restatedev/restate/blob/main/crates/invoker-impl/src/invocation_task/mod.rs), [pinned_deployment.rs](https://github.com/restatedev/restate/blob/main/crates/worker/src/partition/state_machine/lifecycle/pinned_deployment.rs) | B | steal |
| 8 | A pinned deployment that is gone (`UnknownDeployment`) and a journal mismatch are transient; default behavior is retry. Only a deprecated deployment fails | [invoker error.rs](https://github.com/restatedev/restate/blob/main/crates/invoker-impl/src/error.rs) (`is_transient`, `requested_error_behavior`) | B | steal |
| 9 | Restate retries all errors without limit by default (`max-attempts` unset) | [error handling guide](https://github.com/restatedev/documentation/blob/main/docs/guides/error-handling.mdx) | D | open |
| 10 | The wire protocol names the mismatch (`JOURNAL_MISMATCH = 570`) and tells the SDK how many entries are known; code identity is the deployment, not a field | [protocol.proto](https://github.com/restatedev/restate/blob/main/service-protocol/dev/restate/service/protocol.proto) | B | steal |
| 11 | Restate: old deployment must stay up until its calls end; an in-place fix must keep service types, handlers, services and protocol versions | [versioning](https://github.com/restatedev/documentation/blob/main/docs/operate/versioning.mdx), [errors](https://github.com/restatedev/documentation/blob/main/docs/references/errors.md) (`META0016`) | D | open |
| 12 | DBOS recovery and dequeue filter by application version; a new version leaves old-version pending work alone | [_dbos.py](https://github.com/dbos-inc/dbos-transact-py/blob/main/dbos/_dbos.py) (startup recovery), [_sys_db.py](https://github.com/dbos-inc/dbos-transact-py/blob/main/dbos/_sys_db.py) (`get_pending_workflows`, dequeue predicate), [recovery.go](https://github.com/dbos-inc/dbos-transact-golang/blob/main/dbos/recovery.go) | B | steal |
| 13 | Default DBOS version is an MD5 of the workflows' source, so every code change is a new version | `_dbos.py` `compute_app_version` | B | avoid |
| 14 | A replayed step whose name differs from the recorded one raises `DBOSUnexpectedStepError`, at the step | `_sys_db.py` `check_operation_execution` | B | steal |
| 15 | Recovering "on every application version" exists, but only as an explicit call; auto-upgrade moves pending work with an optional grace period (extension) | `recovery.go`; [upgrading workflows](https://github.com/dbos-inc/dbos-docs/blob/main/docs/python/tutorials/upgrading-workflows.md) | B, D | steal |
| 16 | Inngest resumes on current code and looks up saved results by hashed step id; a new id runs again, which "can repeat a payment, email, or resource creation" | [engine.ts](https://github.com/inngest/inngest-js/blob/main/packages/inngest/src/components/execution/engine.ts) (`stepAnswer`), [versioning](https://github.com/inngest/website/blob/main/pages/docs/durable-execution/guides-and-advanced/versioning.mdx) | B, D | avoid |
| 17 | Cloudflare: a deployed code update waits for an active object up to 300 s (max 86400 s), then resets it; best effort, not guaranteed | [code updates](https://github.com/cloudflare/cloudflare-docs/blob/production/src/content/docs/durable-objects/deployments/durable-objects-code-updates.mdx) | D | open |
| 18 | Cloudflare: code is released "in an eventually consistent manner", so a new Worker can call an object on old code; an object "might skip intermediate versions"; keep both directions compatible | [known issues](https://github.com/cloudflare/cloudflare-docs/blob/production/src/content/docs/durable-objects/platform/known-issues.mdx) | D | steal |
| 19 | Cloudflare alarms are at-least-once with 6 retries; in-memory state is discarded on hibernation | [alarms](https://github.com/cloudflare/cloudflare-docs/blob/production/src/content/docs/durable-objects/api/alarms.mdx), [lifecycle](https://github.com/cloudflare/cloudflare-docs/blob/production/src/content/docs/durable-objects/concepts/durable-object-lifecycle.mdx) | D | open |
| 20 | Cloudflare Workflows: step names act as the "cache key"; the pages I read say nothing of a code change under a running instance | [rules of Workflows](https://github.com/cloudflare/cloudflare-docs/blob/production/src/content/docs/workflows/build/rules-of-workflows.mdx) | D (silence) | open |
| 21 | Azure default is `CurrentOrOlder` with `Reject`: old workers return newer instances to the queue, and this "seamlessly handles rolling deployments". Unversioned breaking changes give errors or runs "stuck indefinitely" | [orchestration versioning](https://github.com/MicrosoftDocs/azure-docs/blob/main/articles/durable-task/common/durable-orchestration-versioning.md), [versioning guide](https://github.com/MicrosoftDocs/azure-docs/blob/main/articles/durable-task/durable-functions/durable-functions-versioning.md) | D | steal |
| 22 | The runner keeps nothing in memory between wakes; each wake boots a life from the journal on the object's current code; the row keeps the pid | repo `cloudflare/internal/runner.ts` 1 to 19, 197 to 243 | B | open |
| 23 | A pid is minted only at a start. The runner refuses supervised programs, and links, monitors and children across wakes are not built | `runner.ts` 518 to 526; `cloudflare/RunnerObject.ts` 103 to 115; issues [3343](https://github.com/kamp-us/tea-fabrika/issues/3343), [3345](https://github.com/kamp-us/tea-fabrika/issues/3345) | B | open |
| 24 | A step cut off runs again at boot on the new code with its kept tool answers; a different tool at the same use number is a defect | `internal/process.ts` 179 to 186; `internal/tool.ts` 126 to 145 | B | steal |
| 25 | A saved state value that no longer fits is a defect at first read. A message that no longer decodes is a defect of the step. A defect ends the process | `internal/step.ts` 79 to 96, 272 to 281, 316 to 318 | B | avoid |
| 26 | On the runner a defect writes one `exited` fact and deletes the row; the name is refused until started again (test R10). A program missing from the new class dies the same way | `runner.ts` 176 to 182, 253 to 286; `cloudflare/Runner.faults.test.ts` 221 to 252 | B | avoid |
| 27 | A new start after that is a new pid on a new journal (fresh uuid), and mail of the old start is skipped. The old state is not carried | `runner.ts` 336 to 343, 518 to 526 | B | open |
| 28 | A wake appends no fact: opening the journal "appends nothing". Nothing records which code ran a wake | `runner.ts` 7 to 9 | B | open |

## Per source

**Temporal.** Two SDKs read, Go and the Rust core that the TypeScript, Python and .NET SDKs share. Replay runs the code
against recorded events and compares commands (`matchReplayWithHistory`, error `TMPRL1100`). A mismatch fails the
workflow task. The Go default is to block: the code comment says the server retries "until issue got fixed or workflow
timeout". The Rust core has an opt-in set of error types that fail the run, applied only on the first attempt. Go's
own comment warns that the opt-in "can cause all open workflows to fail on a single bug or bad deployment". The
service side (the retry) I read only in docs. Worker Versioning is the pin, and rolling deploys do not mix with it.
What we copy: a mismatch is a typed event, the run lives, killing is opt-in. What we cannot copy: replay of code.

**Restate.** The invoker reads the invocation's journal metadata on every attempt. If a deployment is pinned, it uses
that one or fails with `UnknownDeployment`. Only an unpinned invocation picks the newest. It then tells the partition
which deployment it chose, and the partition stores it (`OnPinnedDeploymentCommand`). `UnknownDeployment`, and a
mismatch reported by the SDK, are both transient and retried by default. The protocol carries a mismatch as code 570 and
carries no code version at all. What we copy: resolve the pin each time work resumes, not at restart. Cost they accept:
the old deployment must stay alive. A Durable Object cannot promise that past 24 hours.

**DBOS Transact.** Version is part of the row. Recovery, the dequeue query and the startup scan all filter by it. The
Go and Python code agree. The default version is a hash of source, so it changes on every edit, and old-version
pending work simply waits. The step check is a name check at the next step. Pinning a fixed version name (docs: "pin
the application version") turns the whole rule off and moves the burden to patching. What we copy: the manual,
loud override and the grace period before an upgrade. What we avoid: a default that strands work without a signal.

**Inngest.** No version check exists. Saved results are found by hashed step id, so any code that reuses the ids
resumes. A changed id re-runs, and the docs warn about repeated side effects. This is the most tolerant engine and the
one with no mismatch error to route. It fits steps keyed by name. It does not fit a typed route.

**Cloudflare Durable Objects and Workflows.** A code update waits for an active object up to `max_delay`, then resets
it, and the next event runs the constructor on new code. Deploys are eventually consistent across the fleet, so a caller
on new code can reach an object on old code, and versions can be skipped. There is no pin. Workflows' pages say step
names are cache keys and say nothing about a deploy under a running instance. That silence is a finding, not a fact
about the product.

**Azure Durable Functions.** The guide lists "stuck indefinitely in a Running status" among the outcomes of doing
nothing, so an unbounded wait is a named failure there. Version is stamped on the instance. A newer worker runs older
instances through version-aware code, an older worker refuses newer ones, and the default refusal returns the work to the
queue. Docs only: I read no source.

**The repo's runner.** One wake runs under one lock. It reads every row, boots a life for each process with work, and
sets one alarm. Because nothing lives in memory, a deploy is invisible to it. The next wake, from the Ledger, an alarm
or the cut-wake guard alarm, builds the new class with the new program list and serves the same row with the same pid.
Three outcomes follow. (1) Compatible: the Model decodes, the step that was cut reruns with its kept answers, and
nothing marks the change. (2) Additive: a new state name takes its default value (`step.ts` 90 to 93), so adding state
is free. (3) Narrowing, or a program removed: the first read of the old state, or the decode of a queued message, or the
missing program is a defect. The runner writes one `exited` fact and drops the row. Nothing holds, and nothing
carries the old Model forward when the name is started again. The only drift check is the tool-use name check, and it
sees only uses that already have a saved answer, which is Temporal's "past only" rule in miniature.

## What this means for our language

Every spelling is a placeholder.

1. **The resume check hangs on a wake, not on `started`.** Corrects flow-versioning P2 and trace row 7 for this host.
   Placeholder: the runner keeps the last code digest in its row and appends one fact (`booted { digest }`) only when
   it differs. One extra read per wake, one append per deploy. Open: who computes the digest of running code, the
   runner from its program parts, or the app at build time. A host that starts a new process on a roll (a different
   host from the runner) fires `started` as P2 says; both must feed the same pin table.
2. **Stamp by code digest, not by pid.** Corrects P4 and the index lean "stamp by pid". On the runner a roll keeps the
   pid, so an answer from old code and one from new code look the same. Rows 5 to 8 of the trace (two lives of one name
   overlapping) cannot happen on a Durable Object: one name has one object, and one object has one version at a time.
   They remain possible on a host with more than one copy of a name.
3. **The hold lives in the hub, never in the step.** On the runner a mismatch ends the process, so there is nothing
   left to hold. The hub keeps the held send and the pin table (flow-versioning P3 and P5 stand). The step's death
   reaches the flow as a fact; the flow answers `error { kind: incompatible }` or waits, by `--hold`.
4. **`--hold` default is not zero.** Placeholder: a bounded default between the host's roll window (300 s on Cloudflare)
   and a day, picked by trial. Zero only on a host that says it never mixes versions. A held run still ends: Azure names
   an unbounded wait as a failure, and index lesson 6 says every wait has an end. This revises P10's lean (55%) toward
   a non-zero default, at 60%.
5. **The check's `use` must count mail already in the inbox.** A rollback to old code with queued messages the old
   code cannot decode is a defect that ends the process (row 25). flow-versioning's rule "inputs only widen: fits"
   holds for what the flow may send next, and misses mail sent before the rollback.
6. **The digest cannot see private state.** The declaration holds args, inputs and outputs. A handler's own states are
   saved too, and a changed state schema kills the process at first read (row 25) with no digest change. Open: either
   the shape digest covers states, or `Program` must refuse to start on a state that no longer fits and say so, with a
   typed answer instead of a defect. That is a `@kalfa/program` question, not a language one.
7. **Do not build P6.** Engines check at the point of use and accept that a bad case shows up when it arrives. Our
   cheaper cover is already planned: the publish gate with `use` set to everything, a lazy check at the wake, and
   golden histories in CI (P8). Revisit P6 only if a trial shows holds on cases no route could ever reach.
8. **Pinning is not available on this host.** A Durable Object keeps old code at most 24 hours, best effort. So the
   resume check is the floor, as flow-versioning lesson 9 said. Temporal's pin and Restate's rule that the old deployment stays
   alive cannot be copied here.
9. **One test is missing, and it is cheap.** A law that resets the runner over the same storage with a changed
   program (a narrowed state, a removed input tag, a removed program) would turn rows 22 to 28 from a reading into a
   run. About 40 to 60 lines in the existing runner test world. I did not write it: the brief allows one file.

**Conflicts to list for the owner.** None with a settled ruling. Two research assumptions change (P2 trigger, P4
stamp). One index lean changes (hold default). The hub-holds design stays.

## What this cannot tell us

- **No run.** I read the runner and its helpers. I did not run a changed program over a stored one, so rows 22 to 28 are
  readings. The existing laws reset the runner over the same storage with the same programs.
- **How often a host rolls compared to how long a run waits.** No source gave a rate. "Real case" means every deploy
  reaches every waiting step. It does not mean a measured share of runs.
- **Hosts other than the Cloudflare runner.** I did not read Fabrika's local host or any process started outside the
  runner. The pid rules in programlife are for the in-process, supervised path.
- **The value of the hold.** No source gives one. A trial with real deploy times is the only way.
- **Temporal, Restate, Inngest and DBOS beyond what I list.** Temporal: Go SDK and Rust core read for the mismatch path
  only; the Java, TypeScript, Python and .NET wrappers, the server's retry code and Temporal Cloud not read. Restate:
  invoker and protocol file read; the SDKs, the retry-policy code, pause and kill paths and the Kubernetes operator not
  read. DBOS: Python and Go recovery and dequeue read; the TypeScript SDK, the Conductor service and auto-upgrade code
  (an extension) not read. Inngest: the TypeScript SDK and docs read; the server (which holds the saved state) not read.
- **Cloudflare Workflows** is closed source and its docs say nothing here. **Azure Durable Functions** I read as docs
  only, with no source from the Durable Task framework.
- **Sources read through a summarizing fetch:** none. **Read in part:** the Temporal Go task handler (the mismatch and
  policy parts), the Rust core (the failure path), the Restate invoker (the resolve and error parts), DBOS `_sys_db.py`
  (about 8,000 lines, searched for version and recovery), the Inngest engine (about 3,800 lines, searched for the step
  lookup), and the Azure orchestration versioning page (about 1,200 lines, read for the how-it-works, deployment,
  matching and mismatch parts). The brief's composition README and flow-hardware.md were not read.
