---
summary: How the flow runner should store a deadline as an absolute instant, record a timer firing as a log fact so replay never reads a clock, and behave when the hub restarts, moves host or the host clock jumps, from Temporal, Cloudflare Durable Object alarms, Restate, Azure Durable Functions, Step Functions, Effect's Clock, Schedule and cluster engine, gRPC, Erlang, Linux clocks and our own Program package, and whether any of it changes the "one host clock" assumption.
---

# Durable deadlines and timers across restarts and host moves

Read on 2026-12-08. I downloaded each page or source file and stripped it to text myself (no summarizing fetch), then
read the passages cited. Papers and long pages were read in part. No model ran and no test ran; every claim about our own
code is from reading it at commit `8ebecbdc0`. Every spelling of ours is a placeholder. Earlier files are named by file
name.

## The answer first

**Keep the deadline as one absolute instant, minted once, and never read a clock again. Send time left, never the
instant, across a boundary. Let the record's order, not any clock, decide what happened first.**

1. **We already own the hard part.** `@kalfa/program` has a durable timer: an absolute point in epoch milliseconds, minted
   once from a recorded read, saved with the process's state, fired as the process's next step, never early, late once
   after downtime, and a firing message that carries the point it was set for, never the time it fired
   ([timers.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/internal/timers.ts#L9-L10),
   [Program glossary](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/GLOSSARY.md#L302-L315)). The
   flow runner should call it, not build a second one. That is budgets P4 and P7 as written, and it is also what Effect's
   cluster engine and Azure's timers do.
2. **Store an instant, send a length.** Every durable system here stores or computes an absolute wake-up for itself
   (Cloudflare `setAlarm`, Effect `wakeUp`, Azure `CreateTimer(dueTime)`, Step Functions `Timestamp`). The only system that
   crosses a boundary with a deadline, gRPC, turns it into time left first, because two clocks disagree. We do both: an
   instant in memory and in the record, a `--within <left>` on each step start.
3. **The "one host clock" assumption splits into three, and none needs two hosts to agree.** (a) One clock decides when
   a wait is due, the hub's own `Clock`, the same one that minted it. (b) The stored number is UTC, so a move keeps it.
   (c) No step ever compares its time to ours; it gets time left. The only place two clocks meet is one proposed rule
   (drain before timeout, P4), and there a wrong guess is bounded by the skew and recorded. So the assumption gets
   narrower, not broken.
4. **One real gap in what exists.** Program fires every due timer before it takes any waiting message
   ([process.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/internal/process.ts#L560-L562),
   and the law at `laws/timers.test-support.ts` line 496). After a long outage, an answer that reached the inbox before
   the deadline loses to the timeout. A person who clicked yes at 11:59 gets `timeout` at 12:31. Fix it in the flow:
   before recording a timeout, hear the step's answers stamped before `due` (P4). Nobody else does this; it is my idea.
5. **Smaller fixes.** Cap each in-process sleep at the runner's 5 minute `recheck` on every host, so a laptop that slept
   is late by at most that (P5). Keep every stored value wall clock UTC, never monotonic (lesson 6).

**Cost.** About 450 lines in 5 to 7 files and 14 to 18 agent hours: instant and length grammar and checker codes about
90, runner arm, cancel and time left about 120, drain before timeout about 70, the sleep cap about 10 plus a law, laws and
cut tests about 160. Program's whole timer file is about 150 lines; we reuse it. Sized against flow-budgets.md and
flow-delivery.md.

**How sure.** 85% on "reuse Program's timer, store an instant". 85% on "time left across a boundary". 80% on "replay folds
with a clock that throws". 65% on drain before timeout. 60% on capping the sleep (one host fact I could not test). 50% on
the fork rule. 30% on any spelling.

## Ranked lessons

Ranked by how much each changes our design. Tags: steal, avoid, open.

### 1. steal: mint the deadline once, from a read that is itself recorded

Effect's cluster engine says it in a comment: "Compute the deadline once, so a retried save keeps the original wake-up",
then stores `wakeUp` as an absolute `DateTime` in the persisted clock message
(effect 4.2.1 installed source, `src/cluster/ClusterWorkflowEngine.ts` lines 1027 to 1048). Azure tells orchestrations
to compute a due time from the orchestration's own recorded time and never from the machine's:
"Don't use built-in date and time APIs to get the current time"
([Azure timers](https://learn.microsoft.com/en-us/azure/azure-functions/durable/durable-functions-timers)). Cloudflare
Workflows reads `Date.now()` inside a `step.do`, so the instant is a saved step result, then sleeps until it
([Sleeping and retrying](https://developers.cloudflare.com/workflows/build/sleeping-and-retrying/)). Program does the
same: inside a step, a timer start is a declared tool use whose answer "is kept at once", so "a step run again gets both
back" ([timers.ts lines 70 to 77](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/internal/timers.ts#L70-L77)).
Copy that. The flow's `due` comes from `Process.startTimer`, never from `Date.now()` in handler code.

### 2. steal: a firing carries the instant it was set for, never when it fired

Program's `Timeout` is `{ ref, at }` where `at` is "the point it was set for, never the time it fired"
([timers.ts line 9](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/internal/timers.ts#L9-L10)).
Temporal's SDK replaces `Date.now()` inside a workflow with workflow time
([global-overrides.ts](https://github.com/temporalio/sdk-typescript/blob/main/packages/workflow/src/global-overrides.ts)),
and the docs say results of time and random calls "are stored as part of the Event History", so re-execution "will issue
the same sequence of Commands"
([Workflow Definition](https://docs.temporal.io/workflow-definition)). Restate journals `ctx.date.now()`
([Durable steps](https://docs.restate.dev/develop/ts/durable-steps)). Replay needs no clock because the firing is an
entry and the fold only reads entries. Agrees with flow-agents.md D18 and flow-recordtxn.md lesson 6.

### 3. steal: send time left, not the instant, to another program

gRPC: "Since a deadline is set point in time, propagating it as-is to a server can be problematic as the clocks on the two
servers might not be synchronized. To address this gRPC converts the deadline to a timeout from which the already elapsed
time is already deducted"
([Deadlines](https://grpc.io/docs/guides/deadlines/)). On the wire it is `grpc-timeout`, a positive integer of at most 8
digits plus a unit ([PROTOCOL-HTTP2](https://github.com/grpc/grpc/blob/master/doc/PROTOCOL-HTTP2.md)). Restate shows the
cost of the other choice: its SDK computes the wake-up time and the server uses it, so "if the Restate Server and the SDK
have different system clocks, the sleep duration might not be accurate"
([Scheduling & Timers](https://docs.restate.dev/develop/ts/durable-timers)). Agrees with flow-budgets.md P4.

### 4. steal: never early, late once, and say how late

Temporal: timers are persisted, so "as soon as your Worker and Temporal Service are back up, the sleep() call will
resolve" ([Timers](https://docs.temporal.io/develop/typescript/timers)). Restate: a 12 hour sleep that fails after 8
"will make sure it only sleeps 4 hours more" (same page). Erlang: "A timer is not allowed to trigger before the timeout time
given by the user" ([Time and Time Correction](https://www.erlang.org/doc/apps/erts/time_correction.html)). Program:
a timeout "never comes early. After the process was not running it comes late, once". A restart then never moves a
deadline (budgets P10 law 3). What none of them show is how late. Our record can: the Ledger stamps the entry, so
`heard timeout { due }` plus the stamp says "fired 9 days late".

### 5. open: an answer that beat the deadline must beat the timeout after an outage

Program takes due timers first, then waiting messages. For one process that is fine. For a flow it can invert a race the
person won. gRPC's own status table warns the same way: `DEADLINE_EXCEEDED` "may be returned even if the operation has
completed successfully" ([statuscodes.md](https://github.com/grpc/grpc/blob/master/doc/statuscodes.md)). The nearest
precedent is Temporal not dropping a signal that arrives as a workflow closes (flow-delivery.md lesson 11, "drain before
you close"). No source drains an answer stream up to a deadline; this is my proposal (P4), 65%.

### 6. avoid: a monotonic reading as a stored deadline

Erlang runs every timer on monotonic time but says "it is pointless comparing monotonic times from different runtime
system instances" and that the zero point is "some unspecified point in time"
([erlang module](https://www.erlang.org/doc/apps/erts/erlang.html)). Its absolute timer option, `{abs, true}`, means an
absolute monotonic time of that one instance, so it cannot cross a restart. Linux: `CLOCK_MONOTONIC` "does not count time
that the system is suspended" ([clock_gettime](https://man7.org/linux/man-pages/man2/clock_gettime.2.html)). Effect's own
docs say its monotonic reading "has an arbitrary origin and is unsuitable for serialization" (`src/Clock.ts`, lines 113
to 128). So: monotonic only for sleeping inside one life, wall UTC for anything saved.

### 7. steal: sleep in short pieces and look at the wall clock between them

Node sets a delay "larger than 2147483647" (about 24.8 days) to 1 millisecond, so a naive long sleep fires at once
([timers](https://nodejs.org/api/timers.html)). Effect's live clock splits long sleeps at that limit (`MAX_TIMER_MILLIS`,
`src/internal/effect.ts` lines 6513 to 6538). Azure splits timers over six days into shorter ones
([Azure timers](https://learn.microsoft.com/en-us/azure/azure-functions/durable/durable-functions-timers)). Our
Cloudflare runner already caps its sleep: `recheck` is "the longest a runner sleeps with no wake before it looks", default
5 minutes ([settings.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/cloudflare/internal/settings.ts#L6-L23)).
The in-process life's `arm` sleeps the whole wait in one piece
([process.ts lines 543 to 552](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/internal/process.ts#L543-L552)),
which is fine for 30 days only because Effect splits it, and late after a laptop sleep if the host's timer does not
count suspend (unverified, see below).

### 8. steal: one alarm, a table of instants, earliest first, and cancel the loser

A Durable Object has one alarm; you keep your own schedule and let `alarm()` "process due events, then reschedule itself
for the next one" ([Alarms](https://developers.cloudflare.com/durable-objects/api/alarms/)). Program's runner does this.
Temporal warns against leaving a lost race's timer running: "Racing `sleep.then`" is an antipattern because "the chained
`.then` will still continue to execute"
([Timers](https://docs.temporal.io/develop/typescript/timers)). So when an answer wins a wait, cancel its timer.
Program's `cancelTimer` is safe to repeat: a ref "that already fired, was canceled, or never was changes nothing".

### 9. steal: a wait is a length or an instant, exactly one

Step Functions: "You must specify exactly one of Seconds, Timestamp, SecondsPath, or TimestampPath", and the timestamp is
RFC 3339 with an uppercase `Z`, with a hard maximum of one year
([Wait state](https://docs.aws.amazon.com/step-functions/latest/dg/state-wait.html)). Cloudflare has `step.sleep`
(relative) and `step.sleepUntil` (absolute), and its example skips the sleep when the date has passed. Azure's
`CreateTimer` takes "either a due time or a duration". Our language needs both spellings, one stored type, and a rule for
an instant already past (it fires at once).

### 10. open: a forward clock jump fires waits early in real time

If wall time leaps forward 3 hours while the hub is live, every wait due in the next 3 hours fires now. Erlang's answer is
to run timers on monotonic time and let system time warp
([Time and Time Correction](https://www.erlang.org/doc/apps/erts/time_correction.html): "multi time warp mode is enabled
by default" since OTP 26). That works because Erlang never stores a timer across a restart. We must, so the stored value
is wall time and a jump is a real hazard. Cloudflare takes the problem away: a Durable Object's clock is the platform's
and `Date.now()` "returns the time of the last I/O"
([security model](https://developers.cloudflare.com/workers/reference/security-model/)). On a laptop it stays open.

### 11. steal: order comes from the log, time only says "when"

Lamport defines "happened before" "without using physical clocks" and adds clocks only to say when
([Time, Clocks, and the Ordering of Events](https://lamport.azurewebsites.net/pubs/time-clocks.pdf)). Program already
fences by order: a copy that was taken over is decided "counted by opens and never by clock"
([glossary](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/GLOSSARY.md#L165-L167)), and a timer
delivery has the id `timer:<ref>`, so two hosts that both think a timer is due fire it once
([process.ts line 481](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/internal/process.ts#L481)).
A clock may decide when a wait ends. It must never decide who owns the run or which entry came first.

### 12. steal: the clock is a service, so a law can move it or break it

Effect reads time through a `Clock` service, and `TestClock` has `adjust` and `setTime`
(`src/Clock.ts`, `src/testing/TestClock.ts`). Program's timer laws already move it (`laws/timers.test-support.ts`,
`DAY`, `TestClock.adjust`). Add one law Program lacks: fold a recorded run with a `Clock` that dies on any read. If the
fold never touches it, "replay reads no clock" is proven, not claimed.

## What each source area says

### Our own Program package (read from source at `8ebecbdc0`)

- A timer is `{ ref, at, link? }`, `at` in epoch milliseconds by the app's `Clock`. A start takes a length or a `DateTime`;
  a length becomes `now + millis` once, at the start
  ([timers.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/internal/timers.ts)).
- Inside a step the start is a tool use, so a rerun gets the same ref and point. Inside an `init` there are no uses: the
  timer "is minted at the call and kept only with the init's writes". That is a small hole for us (P1, open).
- `due(timers, now)` is `at <= now`, earliest first. `fireDue` rereads the `Clock` before each, "so none fires early"
  ([process.ts lines 487 to 499](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/internal/process.ts#L487-L499)).
- A timeout is dispatched with delivery id `timer:<ref>`, so a step run again after a cut hears one timeout.
- After boot: the cut step first, then "the timers that fell due while the process was down, before any new message".
- The Cloudflare runner keeps one platform alarm, set to the earliest timer, `now + recheck` or `now + retry`, and keeps
  a per-process row with an `earliest` hint; the journal on the Ledger "stays the truth"
  ([runner.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/cloudflare/internal/runner.ts#L1-L12),
  [hosted.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/cloudflare/internal/hosted.ts#L27-L38)).
  A wake runs due timers, then up to `batch` inbox entries.
- What it does not do: it has no cap on the in-process sleep, and it orders timers before waiting answers (lessons 5 and 7).

### Temporal

- A timer is durable and "can sleep for months"; if the worker or service is down at the due time the sleep resolves on
  return ([Timers](https://docs.temporal.io/develop/typescript/timers)).
- History stores `TimerStarted` with a length (`start_to_fire_timeout`), `TimerFired` and `TimerCanceled`, each event with
  `event_time`, "the time the Temporal Service recorded the Event"
  ([Events](https://docs.temporal.io/references/events)). So Temporal records a length plus a server stamp; the instant is
  derived. The updatable timer example keeps an absolute `deadline` as workflow state and sleeps `deadline - now`
  each loop. That is our shape: instant in memory, length for the sleep.
- Starting or canceling a timer is a command that must replay in the same order, and a code change that removes one breaks
  replay ([Workflow Definition](https://docs.temporal.io/workflow-definition)). Same concern as flow-versioning.md: a
  migrated flow must keep its open waits.
- Steal: workflow time, the antipattern of a lost race. Avoid: nothing here for hosts that move; the server owns time.

### Cloudflare Durable Objects

- One alarm per object, `setAlarm(epochMs)` replaces it, "at-least-once", retried "up to 6 retries" with backoff from 2
  seconds, and after an unexpected end the handler "may be re-instantiated on another machine"
  ([Alarms](https://developers.cloudflare.com/durable-objects/api/alarms/)). That is a host move, and the alarm carries
  no host.
- The docs say a constructor that calls `setAlarm` must check first, since the constructor runs before `alarm()` on a
  wake. Our runner "sets the alarm `retry` ahead" first on every wake for the same reason.
- `Date.now()` is "locked in place while code is executing" and returns "the time of the last I/O"
  ([security model](https://developers.cloudflare.com/workers/reference/security-model/)). Two reads in one wake agree. A
  loop that waits on the clock inside one wake never ends. Cloudflare Workflows add `sleepUntil` and the read-in-a-step
  habit (lesson 1).
- Steal: one alarm plus a table; the retry guard. Gotcha: an alarm is a wake, not proof that time passed, so recheck
  `due` on every wake (Program does).

### Restate

- `ctx.sleep` is durable and has "no hard limit"; the SDK computes the wake-up and the server fires it; clocks that
  disagree make timers "fire earlier or later than expected"
  ([Scheduling & Timers](https://docs.restate.dev/develop/ts/durable-timers)). It also says a long sleep in an exclusive
  handler blocks the object and advises delayed messages. The flow equivalent: a wait must not hold the hub's inbox. Ours
  does not (a wait is an entry in memory, not a blocked handler).
- `ctx.date.now()` is the recorded clock read ([Durable steps](https://docs.restate.dev/develop/ts/durable-steps)).

### Azure Durable Functions and AWS Step Functions

- Azure: a timer that expires at 4:30 pm UTC enqueues "a message that becomes visible only at 4:30 PM UTC", so a scaled
  to zero app wakes; JavaScript timers cap at six days; long timers are internally chained
  ([timers](https://learn.microsoft.com/en-us/azure/azure-functions/durable/durable-functions-timers)). The code rules ban
  `DateTime.UtcNow` and `Stopwatch` in orchestrations
  ([code constraints](https://learn.microsoft.com/en-us/azure/azure-functions/durable/durable-functions-code-constraints)).
- Step Functions: relative `Seconds` or absolute `Timestamp`, exactly one, `Z` only, milliseconds dropped, and a maximum of
  one year for Standard workflows ([Wait](https://docs.aws.amazon.com/step-functions/latest/dg/state-wait.html)). A
  precedent for writing an instant in a data file, in a form any host language parses.

### Effect

- `Clock` has wall time ("can move backward or forward when the system wall clock is corrected") and monotonic time
  (unsuitable for serialization, "whether it advances while the host is suspended depends on the runtime"), in
  `src/Clock.ts` lines 104 to 128. The live clock "allows up to one second of drift from `Date.now()` before re-anchoring".
- `Schedule` steps get metadata with `start`, `now`, `elapsed` and `elapsedSincePrevious` (`src/Schedule.ts` lines 66 to
  73). So a schedule's `start` and `elapsed` are process-local and die with the process. A flow deadline cannot be a
  `Schedule.during`; it needs the stored instant.
- `DurableClock.sleep` keeps a name and a length, runs sleeps of 60 seconds or less in memory, and for longer ones asks the
  engine to schedule the clock (`src/workflow/DurableClock.ts`). The in-memory engine uses `Effect.delay(duration)` keyed
  by name; the cluster engine stores an absolute `wakeUp` (lesson 1). Cluster payloads can also carry their own delivery
  time (`DeliverAt`, `src/cluster/DeliverAt.ts`), and the SQL storage selects rows with `deliver_at <= now`. Different
  from Program's per-process timers but the same idea: the instant lives in the stored message.
- We stay on Program, as effect-workflow.md says (keep the runner on `@kalfa/program`). Do not adopt `DurableClock`;
  Program's timer is the durable clock, and it already survives the process.

### gRPC

- Deadline is a point in time on the caller, timeout is a length; a server cancels past the deadline; propagation turns
  the point into time left ([Deadlines](https://grpc.io/docs/guides/deadlines/)). "If Timeout is omitted a server should
  assume an infinite timeout" (PROTOCOL-HTTP2), which is why flow-budgets.md lesson 1 refuses a default of none.
- `DEADLINE_EXCEEDED` may come after success. A flow's `timeout` is the same kind of fact: it says the flow stopped
  waiting, not that nothing happened. flow-gates.md (late answers dropped) and flow-provenance.md (`late`) already treat it
  that way. Keep the late answer in the record.

### Erlang and the operating system

- All Erlang timers run on monotonic time; system time is monotonic plus an offset that may change; since OTP 26 the
  default is multi time warp, so code must be "time warp safe"
  ([Time and Time Correction](https://www.erlang.org/doc/apps/erts/time_correction.html)). `erlang:now/0` froze under a
  backward warp, "It can take years", which is the pattern to avoid: do not clamp time to the last value seen.
- A timer to a pid is canceled when the process exits; to a name it is not
  ([erlang module](https://www.erlang.org/doc/apps/erts/erlang.html)). Our timers belong to the process name and live with
  its journal, the right half of that.
- OS monotonic time "stops if the system is suspended" (same Erlang page); Linux's `CLOCK_BOOTTIME` includes suspend, and
  `CLOCK_REALTIME` can be set ([clock_gettime](https://man7.org/linux/man-pages/man2/clock_gettime.2.html)).

### Formats

- JSON Schema defines `date-time` and `duration` as formats, and treats `format` as an annotation unless a vocabulary
  asserts it ([validation, 7.2 and 7.3](https://json-schema.org/draft/2020-12/json-schema-validation)). That fits the
  composition test's result: a format word per field is the meaning. `after` and `due` get two words, so neither can be
  routed into the other.

## Proposals for our language

Every spelling is a placeholder. Each says where it agrees or conflicts with an earlier file.

**P1. A wait's end is one instant, minted once, kept in memory and in the record.** Two spellings, one stored type:
`--within 2d` (a length) and `--until 2026-12-10T17:00Z` (an instant). Not `--by`: it names an actor. At the arm,
`within` becomes `due = now + length` through `Process.startTimer`, so the clock read is a recorded use and a rerun gets
the same value; `until` is already an instant. A length is exact elapsed time: `s`, `m`, `h` and `d` (24 hours), no
weeks, months or local days. An instant must carry `Z` or an offset; a local time is a checker error
(`fabsh/instant-needs-offset`, placeholder, hint "write 2026-12-10T17:00Z"). A literal instant already past is
`fabsh/until-in-past`; an arg that is past at run time fires at once. Memory keeps `due` per open wait; the record gets
`armed { wait, due }` (and `after` when it was a length). *Agrees with* flow-budgets.md P4 and P7, flow-hitl.md P4 (adds
`due` beside `after`), flow-provenance.md (`from.kind: clock`). *Mild conflict with* flow-hitl.md P4, which says instants
have "a time zone": offsets only, since no file should need DST rules. *Reconciles* flow-recordtxn.md lesson 6 ("no clock
in the body"): the body holds a value minted by a recorded use, so a rerun writes the same body and no `IdReused`.
**Open hole:** an `init` has no uses, so a cut inside the run-level arm could mint two different `due` values for one
`started` entry. Needs one cut test, in the style of flow-cutstep.md, before it is trusted. Alternative I rejected: derive
`due` from the Ledger stamp of the arming entry. It needs no minting but is circular (the stamp exists only after the
append that wants it). Cost: about 90 lines, 4 hours. Sure: 80%.

**P2. A firing is a recorded entry that carries `due` and nothing about now.** The hub's step for Program's `Timeout`
writes `heard { from: { kind: clock }, case: timeout, wait, due }`. The fold ends the wait when it reads that entry; it
never asks whether `due` has passed. The Ledger stamp says when it really fired, as metadata
(flow-recordtxn.md, C67 lean). *Agrees with* flow-agents.md D18 and flow-provenance.md. A viewer shows "fired 9 days late"
from stamp minus `due`. Cost: about 40 lines. Sure: 85%.

**P3. A step start gets time left, floored at zero, and a start with none left is refused.** At every start or restart of a
step with a `--within`, the hub passes `left = due - now`. If `left <= 0` the hub does not start the step and hears
`timeout` instead. A callee never sees the outer instant. The number is a hint for the step; the flow still enforces and
interrupts. *Agrees with* flow-budgets.md P4 (gRPC) and P10 law 3 (a restart never extends a deadline), and with
flow-programlife.md P4 (a restart policy alone does not bound time; a restart backoff spends from the same `due`). Cost:
about 40 lines. Sure: 85%.

**P4. Drain before timeout.** When the hub hears a due timeout for wait W, it first reads W's step's answers from its
cursor, in order, up to the first entry stamped after `due`, hears each as usual, and only then, if W is still open,
records the timeout. A step's answer stamped after `due` is `late` and dropped as before, but now it is recorded. This
keeps Program's "timers first" rule untouched; the work is inside the flow's own handler. The only place two clocks
meet is that stamp against `due`: if the step's Ledger and the hub disagree by `s` seconds, an answer within `s` of the
deadline may land on either side. That edge race is arbitrary in any case; what we gain is that nothing a person sent
before the deadline is lost to an outage. The read must be a recorded use, or a rerun may drain a different set. *Extends*
flow-delivery.md lesson 11 and flow-ledgercursor.md (the cursor lives in States). *Conflicts with nothing*, but touches
flow-gates.md round rules: a count gate round closes on its own `due`, so drain every member's stream, not one. Cost: about
70 lines plus a cut test, 3 to 4 hours. Sure: 65%.

**P5. Cap the in-process sleep.** In `@kalfa/program`, `arm` sleeps `min(wait, recheck)` and the wake rechecks `due`
(the life already re-arms after every wake). Five lines in
[process.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/internal/process.ts#L543-L552) plus a
law with `TestClock.setTime`. A laptop that slept, or a wall clock that was reset, is then at most one `recheck` late.
This is a change to someone else's package, so it goes in as a ticket with the law, not in the flow package. Cost: about 10
lines plus 40 of law. Sure: 60% (I could not test suspend, see below).

**P6. Clock jumps: store wall UTC, never repair, always show.** Backward jump: waits run later by the jump, never early
(Program's rule). Forward jump while live: waits fire early in real time. v1 does not repair either. It adds two
diagnostics: the end line prints any wait that fired more than `skew` (placeholder 5 minutes) after `due`, and the hub
writes `clock-jumped { by }` (placeholder, a fact, never routed, never changes a deadline) when one sleep's wall delta and
monotonic delta differ by more than `skew`. A person can then see why a wait ended early. Why not repair: a person's
`--until 17:00` is wall time; a stored monotonic value is meaningless after a restart (lesson 6); and clamping to the last
seen time freezes (Erlang's `now/0`). *Agrees with* flow-budgets.md P6 (tier 2 adds no clock): a timeout is still an
ordinary case that may come at any point after the send. Open, lean 55%: a forward-jump guard that holds a firing for one
`recheck` when the wall clock leapt, so a bad NTP step does not time out every wait at once. Cost: about 60 lines. Sure:
60%.

**P7. A host move changes nothing in the record.** `due` is UTC; Program's takeover is by opens, not clocks; a timer both
hosts think is due fires once by its delivery id. The new host's clock decides promptness, so a move between hosts that
disagree by `s` shifts a wait's real end by `s`. Say so in docs: waits under a minute are not precise across a move. No
new code. *Answers* flow-budgets.md "Clock behavior" and refines its assumption (see the third point of the answer).
Sure: 80%.

**P8. A hold is a wait like any other.** `--hold 4h` arms a wait on the `held` fact: `held { step, due }`. A restart keeps
`due` (never recomputed, so a restart never gives a held step 4 more hours). `migrate` or a repin cancels the timer; the
cancel is safe to repeat. A `migrate` that arrives at the same moment as `due` is decided by record order, and the loser is
recorded. A hold of zero (the default) arms no timer: `held` then `error { kind: incompatible }` at once. When `due`
passes, the step's `error` is routed or the run ends `stalled`. *Agrees with* flow-versioning.md P10 and its trace rows 7
to 11 (the hub restart at 12:10 keeps the 15:05 end). Cost: about 30 lines. Sure: 80%.

**P9. Replay arms nothing; fork re-arms with the original length.** `replay` runs the fold with no timers and with a
`Clock` that dies on a read. `fork` makes a new live run, and each wait open at the fork point is armed again with its
recorded `after` (or, for an `until`, the same instant, which may already be past and then fires at once). It is longer
than the real time left, never shorter, so a fork is not surprised by a sudden timeout. *Agrees with* flow-agents.md P4 and
D18. Open, 50%: some people will want the remaining time. Cost: about 30 lines. Sure: 50%.

**P10. Laws.** Each is a test, about 160 lines in all:
(1) a fold over a recorded run with a `Clock` that dies on any read finishes with the same memory;
(2) restart at every cut point of arm (mint, append, send) leaves one `due` per wait;
(3) `TestClock.setTime` backward then forward: never early, a big jump fires every due wait in `due` order, one `timeout`
each;
(4) the answer stamped before `due` is heard before the timeout, after a simulated 10 day outage;
(5) a 30 day wait on the live-clock path never fires at once (the 2^31 limit);
(6) a wait that an answer won has no timer left, and a second cancel changes nothing;
(7) two hosts racing one due timer write one `timeout`.
*Agrees with* flow-budgets.md P10 laws 2 and 3 and flow-cutstep.md (cut tests become laws).

**P11. Formats.** An instant is `format: date-time` and a length is `format: duration` in published declarations, as the
composition test's meaning-word rule wants. A `timeout` case is `{ after: duration, due: date-time }`. The checker, not
JSON Schema, asserts them, since `format` is only an annotation unless a vocabulary asserts it. Data files and records
hold RFC 3339 text, Program internals keep epoch milliseconds; the one conversion is at the edge. Cost: about 30 lines.
Sure: 75%.

**What I would not add.** No `now` anywhere in the language, so no expression can compare two instants; flow-algebra.md's
rule that a value may only fill an arg or pick a case already makes cross-clock comparison unwritable. No calendar words
(`next monday`, `end of month`), no repeating wait (that is a scheduled job, see scheduled-job-home.md, and a program's
own Timer). No monotonic value in any file.

## What this cannot tell us

- **Whether a laptop's timer stalls in suspend.** The man page and Erlang's doc say monotonic clocks may not count
  suspend. I did not read what libuv uses on macOS, and a suspend test is not one I may run on the laptop. P5 caps the harm
  either way, but the lateness is unmeasured.
- **How big real clock skew is** between a laptop and the Cloudflare runner, or between two runners. I know no source
  that gives a typical figure; the 5 minute `skew` is a guess.
- **Whether the init cut hole is real.** I read the comment in `timers.ts` ("minted at the call and kept only with the
  init's writes") and nothing ran. P1's cut test would show it.
- **How a Cloudflare alarm behaves on an early fire.** The docs do not say whether `alarm()` can run before the set time.
  Program rechecks `due` on every wake, so it should not matter; I did not read the runner's early wake path to the end.
- **The drain cost.** P4 adds one read per timeout. Unmeasured, and it needs the step's stream to be readable by the hub
  (flow-ledgercursor.md says it is).
- **Learnability.** Whether a person gets "`--within` is a length, `--until` is an instant, both end the same way" in 15
  minutes is for the first-contact trial (flow-usability.md).
- **Other host languages.** I assumed RFC 3339 text is easy everywhere. I did not check each language's parser for the
  leap second and offset corner cases.

## Sources not read, or read only in part

I used no summarizing fetch. Each file was downloaded and converted to text by me; I read the cited passages.

Read only in part: the [Erlang time page](https://www.erlang.org/doc/apps/erts/time_correction.html) (terms, timers, time
warp modes, the new API list; not the migration examples), the [erlang module page](https://www.erlang.org/doc/apps/erts/erlang.html)
(`start_timer/4`, `monotonic_time/0` only), the [Linux clock_gettime page](https://man7.org/linux/man-pages/man2/clock_gettime.2.html)
(the clock list), the [Node timers page](https://nodejs.org/api/timers.html) (`setTimeout` limits), the
[Lamport paper](https://lamport.azurewebsites.net/pubs/time-clocks.pdf) (abstract, the partial order and the clock
condition), the [JSON Schema validation spec](https://json-schema.org/draft/2020-12/json-schema-validation) (format
sections), the [gRPC wire spec](https://github.com/grpc/grpc/blob/master/doc/PROTOCOL-HTTP2.md) (the request header
rules), the Temporal pages (timers, workflow definition, events), and Effect's `Clock.ts`, `Schedule.ts`,
`workflow/DurableClock.ts`, `cluster/ClusterWorkflowEngine.ts` and `cluster/DeliverAt.ts` (installed 4.2.1 source, the
parts cited).

Not read: Temporal's server timer queue and how it handles its own clock; Restate's server and SDK source (only the
docs); Cloudflare's runtime source for alarms and how a Durable Object moves (docs only); the full Azure Durable Task
Framework; the Step Functions limits page beyond the Wait page; RFC 3339 and ISO 8601 themselves (known only through JSON
Schema and Step Functions); libuv and macOS timer sources; hybrid logical clocks and Spanner's TrueTime (a possible
answer to cross-host stamps, left out as heavier than the problem); Kubernetes `activeDeadlineSeconds` (already in
flow-budgets.md); Effect's `DateTime` and `Duration`. Our own `process.ts` and `runner.ts` were read at the cited lines,
not whole.
