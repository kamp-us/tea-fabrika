# One ticket, three scripts

Give [land.fab](../../../../.kalfa/packs/fabrika/land.fab) the same ticket again. It finds the first work that still needs doing.

This is runnable design research for [the Fabrika pack](https://github.com/kamp-us/tea-fabrika/issues/3793).
The scripts choose what happens. A small interpreter runs their actual connections against local stand-ins.
No account, paid agent, provider credentials or live merge is involved.

```fab
from /packs/fabrika use land
land --ticket 7 --planner @scribe --builder @forge --reviewer @scout as t7
```

That is the [adopted fabsh call](https://github.com/kamp-us/tea-fabrika/issues/3793#issuecomment-7901169635).
To run the rehearsal, use the commands below.

## Open the part you want to change

| Script                                                                     | Question it owns                  | What comes back                                                              |
| -------------------------------------------------------------------------- | --------------------------------- | ---------------------------------------------------------------------------- |
| [prepare_change](../../../../.kalfa/packs/fabrika/work/prepare_change.fab) | What work exists already?         | A checked plan, an open change, a delivery to follow, or a stop              |
| [build_change](../../../../.kalfa/packs/fabrika/work/build_change.fab)     | Can this exact edit be published? | A verified push or a reason it got stuck. It stays available for fixes.      |
| [finish_change](../../../../.kalfa/packs/fabrika/work/finish_change.fab)   | Can this patch set land?          | The merged commit, a check failure, review notes, a merge failure, or a stop |

[land](../../../../.kalfa/packs/fabrika/land.fab) owns the retry limits. It can ask a person for fresh instructions.
The third request for changes goes through `? -> @builder.fix`. The answer leaves that limit spent.
The next push still needs its own checks and approval.

A project can make a different choice. [try_once](../../../../.kalfa/etc/try_once.fab) stops after one check.
[check_after_land](../../../../.kalfa/etc/check_after_land.fab) calls the whole script, exposes `fix` as `repair`
and checks the actual merged commit. A press of Enter on the same ticket can start a fresh job.
A retry of an earlier message still names the original job.

### Small enough to use on its own

```fab
from /packs/fabrika use plan, build, ci
plan --ticket 7 --by @scribe as draft
```

[plan](../../../../.kalfa/packs/fabrika/plan.fab) stops with the plan on the ticket. It shares
[work/plan](../../../../.kalfa/packs/fabrika/work/plan.fab) with preparation. Each caller chooses when a free check may lead to a paid request.
A ticket can exist without a plan. A failed read cannot prove absence.
Both callers share [pickup](../../../../.kalfa/packs/fabrika/work/pickup.fab) with
[build](../../../../.kalfa/packs/fabrika/build.fab). The outer job keeps the reservation after pickup ends.

```fab
build --ticket 7 --by @forge as patch
```

A direct build checks the existing plan and can pay a builder. It has no way to hire a planner.
Both a first write and a later fix go through edit, verification and publication.
Starting the edit step is free. Only a checked write or fix can spend.
The direct builder keeps the reservation after a push so it can take a fix. End it before asking
`land` to pick up the same ticket. A new direct build cannot take over an existing change.

### Follow one import

In [build_change.fab](../../../../.kalfa/packs/fabrika/work/build_change.fab), `.` means its own room.

```fab
from . use edit, verify, push
```

Open [edit.fab.ts](../../../../.kalfa/packs/fabrika/work/edit.fab.ts) for both the first write and the fix.
[verify.fab.ts](../../../../.kalfa/packs/fabrika/work/verify.fab.ts) takes the worktree reference from that edit.
[push.fab.ts](../../../../.kalfa/packs/fabrika/work/push.fab.ts) accepts the verified reference.
Each exports its declaration and implementation. The [local host](work.mjs) checks the saved edit, turn
and branch write behind those references. [Remove a handler or swap in a forged reference](work-entries.test.mjs)
and the next step cannot publish.

### Check an existing commit

```fab
ci as checks
@checks observe --commit c1
@checks check --commit c1
```

These are two independent requests. `observe` looks up existing checks. Only `check` requests another build.
A new check of the same commit gets a new request ID. An interrupted check recovers the original.
The short commit names here belong to the trial. The [host test](native/ci-host.test.ts) uses a full commit ID.

## Run it

From this research checkout, use Node 26.13.0 and the repo's pinned pnpm.

```sh
pnpm install --frozen-lockfile
trial=kalfa/fabsh/prototype/fabrika
node "$trial/demo.mjs"
node "$trial/demo.mjs" --trace
node "$trial/inspect.mjs" /packs/fabrika/land
node "$trial/inspect.mjs" /packs/fabrika/build
node "$trial/compare.mjs"
node --test "$trial"/*.test.mjs "$trial"/native/*.test.ts
pnpm exec tsc --ignoreConfig --noEmit --strict --exactOptionalPropertyTypes --target esnext --module nodenext --allowImportingTsExtensions --skipLibCheck "$trial"/native/*.ts .kalfa/packs/fabrika/work/*.fab.ts
node "$trial/native/proof.ts"
```

The [comparison](compare.mjs) reads the [earlier scripts](https://github.com/kamp-us/tea-fabrika/blob/5b9af0af85d6233e464ad79fa23ae12ef87f5214/.kalfa/packs/fabrika/land.fab)
from Git history. Use the branch with its history. The main example shrank from 62 lines to 29.
On 22 comparisons the two arrangements requested the same operations with the same arguments and messages
when given the same replies. Both kept the same public fields, questions and endings.
Each script has a few more handoffs to inspect. A changed path has a new identity. An accepted job keeps the old code.

To lose the writer's reply, run these commands from the same shell. The first process exits after saving its work.
The second process reads only the file. The last command starts a different job against the same ticket.

```sh
snapshot=$(mktemp -d)/ticket.json
node "$trial/restart.mjs" "$snapshot" t7 writer
node "$trial/restart.mjs" "$snapshot" t7
node "$trial/restart.mjs" "$snapshot" again
```

## What the evidence says

These prices are invented to make duplicate work visible. The display counts only the selected job.
The fixture ledger keeps the total across jobs.

| Ticket 7                                          | Simulated turns       | Result                                              |
| ------------------------------------------------- | --------------------- | --------------------------------------------------- |
| First landing                                     | $0.40 + $1.20 + $0.30 | Edited commit c1, merged as m1                      |
| New job after merge                               | $0.00                 | Same m1, no build or review requested               |
| Open change with passing CI, then a requested fix | $0.30 + $1.20 + $0.30 | Check c2 and review again                           |
| Lost writer reply, same job resumes               | $1.90 total           | One writer receipt, one check and one merge         |
| Same bot reports another job's push               | $1.60                 | No check, review or merge                           |
| Review asks for changes three times               | $4.90                 | Wait for the person with the reservation still held |

Each trace entry links its file and line to the saved input that produced the event.
The [restart checks](restart.test.mjs) interrupt 18 points in fresh processes and compare the saved turns,
independent turn endings, edits, checks, receipts and merge against an uninterrupted run.
[Integration cases](lab.test.mjs) also give different jobs the same ticket, including when a prior turn has no result.

### Where the first designs failed

- A concurrent assignment survived on the ticket but the planner saw the old, empty field. Pass the current
  brief on both assignment outcomes. If the field changed and became empty again, stop the stale request.
- Starting a standalone builder during pickup could spend before an existing change was found. An idle
  `build_change` receives `write` only after preparation. The existing-change route can still accept a fix.
- A builder could review its own work under another name. Compare the saved agent ID with the reviewer ID.
  A replacement with the same name cannot inherit the old review.
- A push could clear a paid turn whose outcome was unknown. Require an independent matching turn ending.
  A changed review rule also cannot relabel a paid turn after restart.
- Repeating an accepted answer after losing its reply failed. The same answer now resumes once.
  Another answer to the old question cannot fill the next question.
- A late planning answer could overwrite a newly selected plan. Record what the question concerned and check it
  both when saving and using the answer. Keep an unanswered paid turn separate from a plan supplied later.
- Losing access after a saved answer still allowed the next paid turn on restart. Carry the question through
  the receipts. Recheck the sender before new spending. A saved answer stays answered.
- The first loop check treated two events from the same child as one. Splitting the script exposed that mistake.
  Follow the exact event that refills a cap. The [checker tests](compile.test.mjs) include self-refill,
  two caps that refill each other and a route that bypasses verification.

## What still needs the real system

Read [the implementation plan](PLAN.md) and [the inventory](PROGRAMS.md).
[The reader](reader.mjs) adapts an archived prototype. The [checker](compile.mjs) handles this subset with
exact named types, one route per source event and conservative loop checks. [Builder checks](routes.mjs) follow the fix input independently of startup and name the handlers whose behavior remains unknown. [The interpreter](flow.mjs) is
synchronous, allows one open question and uses a single queue. It assumes results arrive in
[project save order](https://github.com/kamp-us/tea-fabrika/issues/3788#issuecomment-7900854762).
[The two-check example](flow.test.mjs) exercises both orders. A remote reader must recover that order after restart.

The live listener in the job fixture has a 60-second minimum. [The start file](../../../../.kalfa/etc/start.fab) requests 10 seconds. The running service wins until it is replaced.

The model records one project, one ticket, one writer at a time and simulated outside results. A cold session here
is an ID. The file snapshots exercise process restarts, not power loss or an atomic distributed handoff.
An unconfirmed turn stays held. A missing installed version refuses recovery in this trial.
The deployed system must retain pinned versions, authenticate senders, validate permissions and isolate real sessions.
Neither the three-computer rehearsal nor the deployed run has happened here.
