---
summary: Where a scheduled job lives in kalfa. How Temporal Schedules, Kubernetes CronJobs, Erlang/OTP timers, Elixir's Quantum, Cloudflare Cron Triggers and Durable Object alarms split the thing that starts work on a rhythm from the work, and the words each uses for spec, overlap, missed runs and backfill. Then three homes weighed, with a lean. Every outside claim cited.
---

# Where does a scheduled job live in kalfa?

**Decided** ([3375's resolution](https://github.com/kamp-us/tea-fabrika/issues/3375#issuecomment-7444437742)): not this note's lean. A schedule is a Program combinator, `Program.schedule`, shaped like `Program.supervise`, its rhythm an Effect `Schedule`.

Question ([issue 3375](https://github.com/kamp-us/tea-fabrika/issues/3375), on the map
[issue 3159](https://github.com/kamp-us/tea-fabrika/issues/3159)): a scheduled job is not a Program word, and not
the same as a **Timer** (one message at a set time). How do others split the thing that starts work on a rhythm from
the work itself, and what do they call the parts? Then: should it be its own small kalfa context on Program, part of
Tracker, or Fabrika-only for now?

Read on 2026-12-05. Outside: each tool's own docs only. Inside: this repo's decisions, glossaries and code. A line
marked "my reading" is mine, not a source's claim.

## The short answer

1. **Everyone splits the rhythm from the work, and gives the rhythm its own name.** Temporal has a Schedule that
   starts Workflows, Kubernetes a CronJob that creates Jobs, Quantum a Scheduler that runs tasks, Cloudflare a Cron
   Trigger that calls a Worker's `scheduled()` handler. The work never knows it was scheduled.
2. **The lowest layer only has a one-shot timer.** Erlang's runtime has `send_after` and `start_timer`, one message
   each, and no repeat. Durable Object alarms are one per object. Repeating is built on top: the next timer is set
   when the last one fires. kalfa's Program is at this layer, with Timer and Timeout.
3. **The rhythm owns three choices the work does not:** what to do when a run is still going (overlap), what to do
   with runs missed while down (catch-up), and pause. Defaults differ: Temporal skips an overlapping run, Kubernetes
   and Quantum allow it.
4. **kalfa already has a built scheduled job, in Fabrika:** `next/packages/libfabrika/src/schedules/ScheduledJob.ts`,
   108 lines, used by nothing yet. It skips overlap and sets the next run one period after the last one ends.
5. **Lean: a small kalfa context on top of Program, words first.** Confidence about 65%. Details at the end.

## How each one splits it

### Temporal: Schedule and Workflow

Source: [Temporal docs, Schedule](https://docs.temporal.io/schedule).

- A Schedule "has an identity and is independent of a Workflow Execution." Its **Action** says which Workflow to
  start; each started Workflow's id gets the Action's time added to it.
- The **Spec** says when: "a simple interval, like 'every 30 minutes'" or "a calendar-based expression, similar to
  the 'cron expressions'". Calendar specs are UTC by default. Optional **jitter** adds a random offset.
- **Overlap Policy**: `Skip` is the default (no new run while one is running). Others: `BufferOne`, `BufferAll`,
  `CancelOther`, `TerminateOther`, `AllowAll`. Only `AllowAll` lets runs overlap.
- **Catchup Window**: how late a missed Action may still run. Default one year, minimum ten seconds.
- **Backfill**: run every Action a past period would have had, now. A skipped Action is not run later on its own;
  a Backfill runs it.
- **Pause**: "When a Schedule is Paused, the Spec has no effect." Runs already started go on. A manual **trigger**
  still works while paused.

### Kubernetes: CronJob and Job

Source: [Kubernetes docs, CronJob](https://kubernetes.io/docs/concepts/workloads/controllers/cron-jobs/).

- "A CronJob creates Jobs on a repeating schedule." `.spec.jobTemplate` is the Job to make, the same shape as a Job.
- `.spec.schedule` is a cron line; `.spec.timeZone` names a time zone, else the controller's local time.
- `.spec.concurrencyPolicy`: `Allow` (default), `Forbid` (skip the new run), `Replace` (stop the old run, start the
  new one).
- `.spec.startingDeadlineSeconds`: how late a missed run may still start. Unset means no deadline.
- Missed runs: past 100 missed, it records `TooManyMissedTimes` and "still starts a Job for the most recent missed
  schedule. Jobs for the earlier missed schedules are never started."
- `.spec.suspend` stops new runs and leaves started ones alone. History limits keep 3 good and 1 failed Job.
- It is approximate: "two Jobs might be created, or no Job might be created ... the Jobs that you define should be
  idempotent."

### Erlang/OTP: one-shot timers, and a library on top

Sources: [erlang module](https://www.erlang.org/doc/apps/erts/erlang.html),
[timer module](https://www.erlang.org/doc/apps/stdlib/timer.html),
[Quantum README](https://quantum.hexdocs.pm/readme.html),
[Quantum configuration](https://quantum.hexdocs.pm/configuration.html).

- `erlang:start_timer/4`: "When the timer expires, the message `{timeout, TimerRef, Msg}` is sent". `send_after`
  sends `Msg` bare. `{abs, true}` takes an absolute time. If `Dest` is a pid, "the timer is automatically canceled if
  the process ... is not alive, or if the process exits." A registered name is looked up at expiry, with no error if
  nothing has it. There is no repeating timer among the runtime's built-ins.
- The `timer` module adds repeats: `send_interval`, `apply_interval` (runs "irrespective of whether a previously
  spawned process has finished", so runs can pile up), and `apply_repeatedly` (waits for the last run to finish,
  then "will try to catch up as soon as possible"). The docs say the runtime's own timers are "more efficient".
- Cron is not in OTP. Quantum is a library: a `Scheduler` module with `use Quantum`, put in the app's supervision
  tree. Each job has `schedule`, `task`, `overlap` (default `true`; `false` skips a run while the last is still
  going), `run_strategy`, `timezone`, `state`. Optional storage keeps "jobs and last execution times over restarts".
  Its docs do not say what happens to runs missed while down.

### Cloudflare: Cron Triggers and Durable Object alarms

Sources: [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/),
[scheduled handler](https://developers.cloudflare.com/workers/runtime-apis/handlers/scheduled/),
[Durable Object alarms](https://developers.cloudflare.com/durable-objects/api/alarms/).

- A **Cron Trigger** maps a cron line to a Worker, in UTC. The Worker's `scheduled(controller, env, ctx)` handler is
  the work; `controller.cron` says which trigger fired and `controller.scheduledTime` the time it was meant for.
- A changed trigger can take up to 15 minutes to spread, and "scheduled invocations can be missed until propagation
  completes." No catch-up, no overlap setting, and no promise about duplicates is documented. Locally you fire it by
  hand with a request to `/cdn-cgi/local/scheduled`.
- An **alarm** is one per Durable Object; `setAlarm` replaces the one set. "Guaranteed at-least-once execution",
  retried with backoff from 2 seconds, up to 6 retries. For repeating work the docs say to keep the schedule in
  storage and have `alarm()` "process due events, then reschedule itself for the next one".

## Words side by side

| Part                 | Temporal                     | Kubernetes                                     | Quantum               | Cloudflare            | kalfa today                              |
| -------------------- | ---------------------------- | ---------------------------------------------- | --------------------- | --------------------- | ---------------------------------------- |
| The rhythm thing     | Schedule                     | CronJob                                        | job (in a Scheduler)  | Cron Trigger          | none in kalfa; `ScheduledJob` in Fabrika |
| When                 | Spec (interval or calendar)  | schedule (cron)                                | schedule (cron)       | cron                  | `period`                                 |
| The work             | Action, starts a Workflow    | jobTemplate, makes a Job                       | task                  | `scheduled()` handler | `work`, a Cmd                            |
| One firing           | Action                       | Job run                                        | run                   | invocation            | Timeout message                          |
| Still running        | Overlap Policy, default Skip | concurrencyPolicy, default Allow               | overlap, default true | not documented        | always skip                              |
| Missed while down    | Catchup Window, 1 year       | startingDeadlineSeconds; only the last of 100+ | not documented        | missed, not run       | Timeout comes late, once                 |
| Past runs on purpose | Backfill                     | none                                           | none                  | none                  | none                                     |
| Stop for a while     | Pause                        | suspend                                        | not in the README     | remove the trigger    | none                                     |
| One-shot below it    | Timer (in Workflows)         | none                                           | `send_after`          | alarm                 | Timer                                    |

My reading: "schedule" is the common word for the rhythm; "run" for one firing; "overlap" and "catch-up" for the two
choices. "Trigger" means the whole thing at Cloudflare and a manual run-now at Temporal, so it is a poor word here.
"Cron job" names one kind of spec, not the thing. "Alarm" is the Durable Object's word and Program's glossary already
avoids it.

## What kalfa and Fabrika have today

- **Program** ([`kalfa/program/GLOSSARY.md`](../../kalfa/program/GLOSSARY.md)) has **Timer** (one message at a set
  time), **Timeout** (that message; "after the process was down it comes late, once"), **Due**, and avoids "schedule"
  for a timer. This is OTP's `start_timer` with a durable twist. Its late-once rule is the same as Kubernetes's
  "start the most recent missed" with no deadline. The **Runner** keeps one Durable Object alarm and serves every
  timer through it.
- **ADR 0030** ([`.kalfa/decisions/0030-scheduled-jobs-only-file-tickets.md`](../decisions/0030-scheduled-jobs-only-file-tickets.md))
  says a scheduled job is a program on its own object's alarm, no Cron Triggers, and it only files tickets. My
  reading: that rule is about what Fabrika's jobs may do, not about where the rhythm lives. Its "own object's alarm"
  is now Program's Timer, since the Runner owns the one alarm
  (ADR 0044 put programs in the brain when this was written; [ADR 3652](https://github.com/kamp-us/tea-fabrika/issues/3641#issuecomment-7797751616) replaced it).
- **`ScheduledJob`** ([`next/packages/libfabrika/src/schedules/ScheduledJob.ts`](https://github.com/kamp-us/tea-fabrika/blob/dc2143ffa8e2481efa8d882e0d82360c844724e2/fabrika/packages/libfabrika/src/schedules/ScheduledJob.ts))
  is a tea machine: `idle` with the next due time, `running` while its Cmd is out. A timer while running does
  nothing (overlap: skip). The next time is the settle time plus the period, so it is fixed delay like
  `apply_repeatedly`, not a calendar. Nothing imports it. Its comment says "the runner owns the alarm", from before
  Program had Timer.
- **Tracker** becomes a kalfa context ([3165's resolution](https://github.com/kamp-us/tea-fabrika/issues/3165#issuecomment-7424295861));
  its words are tickets, plans and asks as a person sees them.

## Three homes

### A. Its own small kalfa context on top of Program

A "Schedules" context, like Quantum on OTP: a schedule is a program whose process sets a Timer, starts the work on
each Timeout, and sets the next one.

- **For:** it matches all five sources: the rhythm has its own name and its own choices, apart from the work. Program
  stays OTP-shaped, with one-shot Timers only, as OTP does. Any rhythm, not only a ticket filer, has a home (a Ledger
  sweep, a stale-ask nudge). It keeps the map's aim: the right word in kalfa, so Fabrika takes it.
- **Cost:** one glossary now, about 8 words (schedule, every, run, overlap, skip, catch-up, pause, plus "today's
  name" lines), about 1 agent hour. Moving `ScheduledJob` onto Program's Timer as a package later: about 150 to 250
  lines with laws, 3 to 5 agent hours. A context with one user risks words that change when a second one shows up.

### B. Inside Tracker

- **For:** today's only planned job files tickets (ADR 0030), and filing is Tracker's word.
- **Against:** no source puts the rhythm next to the work's domain; each keeps it apart, so the same scheduler can
  start any work. Tracker would gain words about time, overlap and missed runs that have nothing to do with tickets
  as a person sees them. The first rhythm that is not a ticket needs a second home. My reading: Tracker is the
  **work** here, the Action in Temporal's words, not the schedule.
- **Cost:** low now (a few lines in Tracker's glossary), higher later when it is split back out.

### C. Fabrika-only for now

- **For:** cheapest; the code already lives in libfabrika's `schedules/`. No new kalfa context with one user.
- **Against:** the map says Fabrika's names are not carried over and kalfa gives the words. With no kalfa home,
  Fabrika keeps inventing its own; "ScheduledJob" with `period` and `work` is already one such name. It also means
  the next kalfa user writes its own.
- **Cost:** nothing now; a rename later when it moves.

## Lean

**A, words first.** A small kalfa context whose glossary lands now, built on Program's Timer and Timeout, with no
package until a second user appears. Tracker gives the work for Fabrika's one job (file a ticket), and ADR 0030 stays
as Fabrika's rule about what its jobs may do.

- **Why:** every source splits the rhythm from the work and names it. OTP, the model for Program's words, keeps cron
  out of the runtime and leaves it to a library on top. Putting it in Tracker mixes time words into ticket words.
- **Cost:** about 1 agent hour for the glossary in the map's docs pull request; the code move is a later build ticket
  of 3 to 5 agent hours.
- **How sure:** about 65%. C is a fair pick if the owner wants no kalfa context with a single user; it costs only a
  rename later. B is the weakest, about 10%.

Words I would propose, each to be decided: **schedule** (the rhythm thing; avoid cron job, trigger, alarm, timer),
**every** for a fixed period, with calendar specs left out until needed, **run** (one start of the work; avoid tick,
invocation, action), **overlap** with **skip** as the only policy for now, as Temporal's default and today's code
do, **catch-up** as "one late run", matching Program's Timeout and Kubernetes's last missed run, and **pause**.
Backfill waits until someone needs it.

## What this cannot tell us

- Whether a second user of a schedule is coming soon. That is the real test between A and C, and it is the owner's
  call.
- Quantum's docs do not say how it handles runs missed while down; I did not read its source.
- Cloudflare does not document duplicates or overlap for Cron Triggers; "missed during propagation" is all it says.
- ADR 0030 says Cron Triggers "do not run in local development". The docs show they can be fired by hand locally,
  not that they fire on their own; I did not test it.
- Whether "fixed delay" (today's `ScheduledJob`) or "fixed rate" (Temporal, Kubernetes) is right for kalfa is a
  design call this note does not make.
