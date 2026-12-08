---
summary: What a step's start, restart and ending look like on the Cloudflare runner, which has no supervision, no monitors and a duplicable alarm, and whether the flow's down, owed and ended reading rule and its timers can work from facts alone, from the runner's source, four $0 runs through its own test helpers, and Cloudflare's Durable Object docs.
---

# The flow's reading rule on the Cloudflare runner: what a crash leaves behind

Question (q12): the flow's down, owed and ended rules and its timers were proved on the in-process runner. The
Cloudflare runner has no supervision (issue [3343](https://github.com/kamp-us/tea-fabrika/issues/3343)), no monitors or
links ([3345](https://github.com/kamp-us/tea-fabrika/issues/3345)), loses memory when the object sleeps, and its alarm
can fire twice. What does a step's start, restart and ending look like there, and can the reading rule work from facts
alone?

Read and run on 2026-12-08 at commit `0a441d288` of tea-fabrika (links below use it). Builds on
[flow-programlife.md](flow-programlife.md) (P1, P2, P6, item 12), [flow-timers.md](flow-timers.md) (P5, P8) and
[flow-cutstep.md](flow-cutstep.md) (Cloudflare listed as not run). Every new spelling is a placeholder. No settled ruling
in the [working notes](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431) is touched; the
one open item they carry that matters here is in "What this means" (conflicts).

## The answer

**Partly. On the Cloudflare runner, facts alone tell the flow that a name ended or that an answer exists. They never
tell it that a step crashed, how often, or that a restart is coming.** Moderate sure: the code reading and the runs
agree (grade B, but one source family, our own), and the platform facts come only from Cloudflare's docs (grade D).
Real workerd was not run (the integration laws never run on the laptop).

- **Start.** A start writes a `starting` row, boots the program, appends one `started` fact, then writes a `live` row
  and answers the pid ([runner.ts L350 to L410](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/cloudflare/internal/runner.ts#L350-L410)).
  Every start gets a new pid and a new journal key, even for a name that ended before
  ([L518 to L526](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/cloudflare/internal/runner.ts#L518-L526)).
- **Restart.** There is none. Two things can stop a step, and neither leaves a restart fact.
  - A **defect** ends the whole name at once: one `exited` fact with no `down`, the row deleted
    ([L283 to L285](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/cloudflare/internal/runner.ts#L283-L285)).
    No `owed`, no `ended`, no `supervisor/<name>` record. Run S2 shows it: facts `started, exited`, fold `gone`, zero
    restart records. A second crash of the same name cannot happen, since a later send is refused.
  - A **cut** (the object is reset inside a step) leaves no fact at all. The row stays, the guard alarm is set
    `retry` ahead (10 seconds by default), and the next wake reruns the same step on the same journal. Run S1 cut one
    step twice: the body started three times, and the facts read `started` after the first cut, after the second, and
    after the end. The journal holds the step's `message` and `applied` entries after the first cut and gains nothing
    on the second, so even the journal does not count attempts.
- **Ending.** Three ways, each one fact or none: normal answers go to `outputs/<name>` only after the step is
  confirmed (S1: no output after two cuts, one `shown` after the third run); a defect writes `exited`; a takeover
  writes `taken_over`. S4 shows the trap: the fold maps `taken_over` to `gone`, the same as an end, though the
  glossary says the process goes on where its journal was opened again.
- **The reading rule (programlife P2).** On this runner its middle step disappears, because `exited` never carries
  `down` and no `owed` or `ended` is ever written. It becomes: read facts to head; newest pid with nothing after
  `started` means wait; `exited` means the name ended; `taken_over` means moved (not ended); read the child's answers to
  head; decide. That works for ended names and answered steps. It cannot see a hung, cut or evicted step, which stays
  `live` for ever.
- **Timers.** They work. A timer set before an eviction fires once, late, carrying the instant it was set for, even when
  the alarm is rung twice back to back and at once (S3, and real-workerd law C4, which I did not run). So the flow's own
  deadline is the only bound on a step that never ends, and it must exist for every wait.
- **What is missing, with sizes (guesses, in lines and agent hours).**
  1. A cap on cuts in a row, in the row, ending the name as a defect: about 40 lines and 80 of law, 3 hours.
     Without it a poison step is rerun every 10 seconds for ever, about 8,640 wakes a day.
  2. A doorbell on a child's facts, since nothing wakes a watcher when a child ends: about 120 lines and 200 of law,
     8 to 10 hours; or none, with the flow polling on its own timer and a lag up to the poll period (with no poll, the
     runner's `recheck`, 5 minutes by default).
  3. Supervision on the runner (3343): about 250 lines and 400 of law, 16 to 24 hours, because the restart policy's
     state is in memory today.
  4. Monitors and links (3345): larger still, 12 to 16 hours, and the flow does not need them if 1 and 2 land.
  5. Turn S1 to S4 into laws in `kalfa/program`: about 150 lines, 3 hours. First.

## Evidence

| # | Claim | Source | Grade | Stance |
| --- | --- | --- | --- | --- |
| 1 | The runner refuses a supervised program and names 3343 | [RunnerObject.ts L109 to L113](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/cloudflare/RunnerObject.ts#L109-L113) | B | avoid |
| 2 | `link`, `monitor`, `exit`, `startChild` and the rest die naming 3345 and 3344; only `send` and `whereis` work | [process.ts L14 to L45](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/cloudflare/internal/process.ts#L14-L45) | B | avoid |
| 3 | A defect writes one `exited` (no `down`) and drops the row; no `owed`, `ended` or restart record | runner.ts L283 to L285; run S2; law R10 | B | steal (it fits programlife P1) |
| 4 | A cut step reruns at the next wake on the same journal and leaves no fact; the journal gains nothing on a second cut | run S1; law R2 ([Runner.test.ts L162](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/cloudflare/Runner.test.ts#L162)) | B | open (a gap) |
| 5 | A hung step holds the wake: the object's one lock stays taken, so the other hosted names wait | [runner.ts L160 and L435](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/cloudflare/internal/runner.ts#L160); run S1 (the hold body never returns until cut) | B | avoid |
| 6 | A start by hand after an end is a new pid on a new journal; the old state is gone (total 5 became 0) | runner.ts L518 to L526; run S2 | B | avoid |
| 7 | Restart policy state is in memory: `restarts`, the policy `step`, and a per-life body count | [supervise.ts L77 to L78 and L120 to L121](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/internal/supervise.ts#L77-L78); [glossary, Restart policy](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/GLOSSARY.md#L85) | B, D | avoid |
| 8 | `fateOf` folds `taken_over` to `gone`, but the glossary says a taken-over process goes on elsewhere | [facts.ts L90](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/internal/facts.ts#L90); [glossary, Taken over](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/GLOSSARY.md#L164); run S4 | B, D | avoid |
| 9 | A hosted row waits on its own inbox stream only; a child's facts wake nobody | [runner.ts L299](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/cloudflare/internal/runner.ts#L299) | B | open |
| 10 | Each wake sets a guard alarm `retry` ahead first, and ends with the earliest of timers, `recheck` and now | runner.ts L440 and L469; laws R2, R3 | B | steal |
| 11 | A timer set before an eviction fires once, late, with its set-for instant, under repeated and concurrent alarm calls | run S3; law R4; real-workerd law C4 (title read, not run) | B | steal |
| 12 | Alarms are at-least-once, retried with backoff from 2 seconds, up to 6 retries, one alarm per object | [Alarms](https://developers.cloudflare.com/durable-objects/api/alarms/) | D | steal |
| 13 | "In rare cases, alarms may fire more than once"; write the handler to be safe to run twice | [Rules of Durable Objects, make alarm handlers idempotent](https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/) | D | steal |
| 14 | An alarm can run at the same time as another request on one object | [Durable Object state, abort](https://developers.cloudflare.com/durable-objects/api/state/) | D | steal (the lock answers it) |
| 15 | Eviction reruns the constructor and discards memory; no shutdown hooks; write state as you go | [Lifecycle of a Durable Object](https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle/) | D | steal |
| 16 | Output gates hold outgoing messages and responses until pending storage writes finish | [Rules of Durable Objects, input and output gates](https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/) | D | steal (RPC is covered only by my reading) |
| 17 | More than 30 seconds of compute between requests raises the chance the object is evicted and reset; an alarm handler has 15 minutes of wall time | [Limits](https://developers.cloudflare.com/durable-objects/platform/limits/) | D | avoid |
| 18 | The plan said a restart wait on the runner would be a second kind of alarm entry | [cloudflare-runner-PLAN.md](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/.kalfa/quests/cloudflare-runner-PLAN.md) | D | open |
| 19 | A step's `left` time, if put in its message, is frozen at send; a cut reruns the same message | run S1 (journal kept `message` before the cut); flow-timers P3 | B (reasoned) | open |

## Per source

### The runner's source (B)

Read whole: [runner.ts](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/cloudflare/internal/runner.ts),
[RunnerObject.ts](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/cloudflare/RunnerObject.ts),
[hosted.ts](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/cloudflare/internal/hosted.ts),
[process.ts](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/cloudflare/internal/process.ts),
[settings.ts](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/cloudflare/internal/settings.ts),
[outputs.ts](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/cloudflare/internal/outputs.ts).

- A wake runs under one semaphore, sets the guard alarm first, serves every row, and sets one alarm. It never throws on
  the rows' work; only a failure to set the alarm itself rejects, so the platform retries it. That means Cloudflare's
  6-retry ceiling is not what keeps the runner alive. The guard alarm is, and a wake sets it every time.
- A row is `starting` or `live`; a `live` row holds the pid, the journal key, this place's open id, a floor, a cursor
  and the earliest timer. The cursor and the timer are hints. The journal on the Ledger is the truth.
- `faultOf` sorts how a life ended: cut, taken over, Ledger unavailable (kept, retried after `retry`), or defect. Only
  the defect and the takeover write a last fact. A `BadRow` counts as a defect.
- `Alarm.get` is in the port but the runner never calls it. It only sets and clears. Good: Cloudflare says `getAlarm`
  returns null while a handler runs, which would mislead a runner that read it.
- Gap: nothing counts cuts. A row has no attempt field.

### The Program glossary (D)

Restart policy: counts again from zero once a restarted process gets past the step it ran again; when it runs out the
process stops. Taken over: the newest open owns the journal, "counted by opens and never by clock". Both are in
[GLOSSARY.md](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/GLOSSARY.md). The in-process
[supervise.ts](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/internal/supervise.ts) keeps the
count and the policy step in local variables, so on a sleeping object they must become row fields before 3343 can land.

### The test run: four $0 scenarios (B)

Through the runner's own world in
[Runner.test-support.ts](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/cloudflare/Runner.test-support.ts):
a memory Ledger, an in-memory KV and alarm per place, a `reset` that builds a new runner over the same storage and
shares no memory, and Effect's TestClock. No network, no workerd. The file was written into the package for the run and
removed after; the core is below, and the whole file lives only in a scratch folder outside the repo.

```ts
// S1: cut one step twice. The "hold" body hangs on its first run by the lab's count, so reset the count per crash.
const cutInside = (wake: Effect.Effect<void>) => Effect.gen(function* () {
  w.lab.held.length = 0;
  starts += w.lab.runs.filter((one) => one === "h").length;   // attempts so far
  for (let i = w.lab.runs.length - 1; i >= 0; i -= 1) if (w.lab.runs[i] === "h") w.lab.runs.splice(i, 1);
  const running = yield* Effect.forkChild(wake);
  for (let t = 0; t < 2_000 && !w.lab.held.includes("h"); t += 1) yield* Effect.yieldNow;
  yield* Fiber.interrupt(running);        // the platform cuts the wake
  yield* w.reset(PLACE);                  // a new instance, no memory
});
yield* w.start(PLACE, showerCall("s:0"));
yield* Effect.orDie(w.append("s:0", { _tag: "hold" }, "h"));
yield* cutInside(w.woken(PLACE, "inbox/s:0"));            // crash 1
yield* TestClock.adjust(RETRY); yield* cutInside(w.alarm(PLACE));   // crash 2, by the guard alarm
yield* TestClock.adjust(RETRY); yield* w.alarm(PLACE);              // wake 3: the step ends
// after each stage: facts = w.facts("s:0"), fate = fateOf(facts), rows, journal and outputs entries, alarm
```

```ts
// S3: arm a timer 5 s out, evict, sleep through it, then ring the alarm four times, two of them at once.
const state = yield* w.at(PLACE);
yield* state.runner.alarm; yield* state.runner.alarm;
yield* Effect.all([state.runner.alarm, state.runner.alarm, w.woken(PLACE, "inbox/c:0")], { concurrency: 3 });
```

| Scenario | What it did | What a flow reads | Result |
| --- | --- | --- | --- |
| S1 cut twice | step cut by a reset in wake 1 and wake 2, ends in wake 3 | facts `started`, `started`, `started`, `started`; fold `live` at every stage; `supervisor/` empty; outputs empty until wake 3, then `shown:end:h` | body started 3 times; journal 4 entries after crash 1, 4 after crash 2, 7 after the end (`confirmed` last); alarm `now+retry` after each cut |
| S2 defect, then hand restart | add 5; `boom`; send `boom` again; start the name again; `boom` again | `started, exited` (fold `gone`), second `boom` refused; then `started, exited, started` (fold `live`, new pid, new journal key, total 0); then `exited` again | no `down`, `owed`, `ended` or restart record at any point |
| S3 alarm twice | timer armed at 0 for 5,000; reset; clock to 9,000; four alarm calls, two concurrent, plus a duplicate ledger wake | one timeout, `at: 5000`; `fired` is 1 | duplicates are harmless; the firing carries the set-for instant |
| S4 takeover | newer open of the journal elsewhere, then a send | `started, taken_over`; fold `gone`; row gone | fold cannot tell moved from ended |

Sure: 99% that these four traces are what the code does in the memory world. 70% that real workerd matches for S1
and S3 (see "cannot tell us").

### Cloudflare's docs (D)

Fetched as Markdown with `curl` and read, no summarizing fetch.

- **Alarms.** One alarm per object; `setAlarm` overrides; at-least-once; backoff from 2 seconds, up to 6 retries; only
  one `alarm()` runs at a time per instance; a throwing handler is retried; the docs advise catching errors and
  setting a new alarm if you want retries without end.
- **Rules.** Alarms may fire more than once, so make the handler safe to run twice. Output gates hold responses and
  fetch requests until pending writes finish; input gates guard only storage calls, and a `fetch` or other I/O lets
  other events interleave. The runner's semaphore is the answer to that interleave, and S3's concurrent call shows it
  holds.
- **Lifecycle.** Hibernation after 10 seconds idle, with the constructor rerun and memory discarded; shutdown for code
  updates and runtime moves; no shutdown hooks, so write state as you go. The runner does that: the journal is written
  per step and nothing a later wake reads is kept in memory.
- **State.** `abort` resets the object and an interrupted alarm retries by default; an alarm may run concurrently with a
  request.
- **Limits.** The 30-second compute mark and the 15-minute alarm wall time. A step that burns CPU is cut with no fact.

### The repo notes (D, quoting the docs)

- [effect-socket-durable-object.md](effect-socket-durable-object.md): its copy of the docs on eviction ("in-memory
  state is reset", the constructor runs again) agrees with the lifecycle page. Nothing else in it bears on this.
- [ledger-plain-durable-object.md](ledger-plain-durable-object.md): a parked wait is a stored row because memory is
  lost on hibernation, and an alarm retries a failed wake. Same shape the runner uses.
- [scheduled-job-home.md](scheduled-job-home.md): one alarm per object, with the schedule kept in storage and the
  handler processing due items then rescheduling. That is what the runner's `earliest` plus guard does.

### Earlier flow files (B)

- **programlife P1 and item 12.** Item 12 predicted this: on the runner "per life and per name are the same thing". S2
  confirms it by a run. P1 (`down` means the name ended) holds here with no change, and is simpler.
- **programlife P2.** Holds, with its wait-for-decision step dead code until 3343 lands. S4 adds a case it did not
  have: `taken_over` must be read as a tag, not through `fateOf`.
- **programlife P6** (public fate read). Matters more here: a flow cannot ask the runner for an attempt count, so the
  read must return the tag of the last fact, not only the fold.
- **timers P5** (cap the sleep at `recheck`): already true on the runner by design, since the alarm is the minimum of
  the timers and `recheck` (law R3). No change needed there. **timers P8** (a hold keeps its `due` across restarts):
  holds, because `due` lives in the journal's Model, and S3 shows a late firing still carries it.
- **cutstep** listed Cloudflare as not run. S1 is the runner's cut rule run through the same machinery; the hub's own
  record-first cut tests are still not run on this runner.

## What this means for our language

Every spelling here is a placeholder.

1. **`down` stays "the name ended", from facts.** On this runner an `exited` fact alone ends the name. The end line
   still says `down` with the reason class. No change to the language. Agrees with programlife P1.
2. **A wait always needs a deadline here.** The flow's checker hint from programlife P4 (`flow/gate-no-deadline`,
   placeholder) moves from a hint to an error when the host is the Cloudflare runner, since a cut step is never
   `down`. The timer is the one clock that survives eviction (S3).
3. **`moved` is a fourth answer class beside `down`** (placeholder): a `taken_over` fact, which the flow neither
   routes as an end nor retries. Until the takeover target's facts are read (not read here), the flow keeps waiting
   for the new open's facts, bounded by the same deadline.
4. **Retry is a route, not a restart.** `-> b.fix as b2` starts a new name with a new journal. That fits the language's
   `max` and `as`. A hidden restart of the same name with the same journal (what 3343 would add) is a convenience for
   infrastructure faults, not something the language needs for v1. Tradeoff: without it, one transient defect ends a
   name that a policy would have mended. Cost: a route per step that wants it.
5. **A doorbell or a poll.** Either a placeholder `Process.watch(name)` that parks a wait on `processes/<name>` for the
   hub's row (8 to 10 hours, row field plus one wait), or the flow sets its own poll timer (no runner change; lag up to
   the period). I lean to polling first: 65% sure. It costs a wake per period per waiting flow; the doorbell costs a
   new runner feature and a duplicate-wake law.
6. **A cap on cuts in a row is the runner's job**, as a row counter (placeholder `cuts`) ending the name with the
   reason class `Cut` (placeholder). The flow then sees an ordinary `down`. This one is not optional: without it a
   crashing step loops for ever and the flow's deadline is the only stop, while the step costs a wake every 10 seconds.
7. **Conflict to list for the owner, not to overrule.** The index's D147 (and timers P3) say a step start gets `left`,
   computed by the hub at each start or restart. On this runner the hub never sees a child's restart, so a `left` put in
   the message is frozen when sent, and a cut reruns the same message (run S1). So a restart can extend the real
   deadline, against timers P10 law 3 ("a restart never extends a deadline"). Two ways out: the step reads the clock
   itself against the `due` it is handed (breaks "a callee never sees the outer instant"), or `left` is advisory only
   and the flow's own timer enforces. I lean to the second: 70% sure.
8. **The diagnostics that need the host.** A flow checked for the Cloudflare host could say so once, in the end line:
   `ran on a host with no restarts: a defect ends the name` (placeholder text). Cheap, honest, about 15 lines.

## What this cannot tell us

- **Real workerd.** I did not run S1 or S3 there. The integration laws start workerd and bind a port, so they never run
  on the laptop. C0 (reset keeps a row, alarm round-trips) and C4 (one timer handled once, late) cover part of it; I read
  their titles and headers only. Nothing proves that a real eviction cuts a wake the way `Fiber.interrupt` does, nor
  that a duplicate alarm arrives only as a second call to `alarm()` on the same instance.
- **A cut inside a Ledger call.** My cut is a fiber interrupt at a held step. A real eviction can land after a Ledger
  append kept its entry but before the runner heard the answer. The existing output-trouble laws (the `lose` case)
  cover one such case for `outputs/`; I did not run a cut inside the journal or fact append.
- **Output gates and RPC.** The docs name responses and fetch requests as held. That an RPC to the Ledger object is
  held the same way is my reading, not their sentence. If it is true, a `started` fact on the Ledger implies the
  runner's earlier row write is durable, which law R21 needs. Unproven.
- **The takeover target.** I did not read the takeover laws, so I do not know whether the new place writes a fresh
  `started` fact. The `moved` class in "What this means" depends on it.
- **Poison loops at scale.** The 8,640 wakes a day is arithmetic from the default 10-second `retry`, not a measurement,
  and a real platform may throttle or evict differently. The one-lock starvation by a hung step (evidence row 5) is from
  the memory world, where the hold body never returns until cut; the 15-minute alarm wall time (Limits) is what would
  cut it in production.
- **The restart policy's replay.** A `Schedule` cannot be saved across wakes. Whether to store a count and rebuild the
  step, or limit policies to a durable shape, is a design call I did not try.
- **Sizes** are guesses against the files named, not measurements. The flow side (the reading fold, the deadline hint,
  the end line) is about 70 lines and was not built.
- **Hardware and PLC gates** are out of scope here.
- **A tool slip.** While checking the quests folder I ran one read-only `git status`. It changed nothing.

## Sources not read, or read only in part

No summarizing fetch tool was used. The Cloudflare pages were downloaded as Markdown with `curl` and read.

- **Read whole:** the six runner files listed above; the Program glossary entries named (Restart, Restart policy,
  Taken over, Open, Awaiting restart, Restart owed); `facts.ts`; the Cloudflare Alarms page; the Lifecycle page; the
  three repo notes' relevant sections (the first 110 lines of `ledger-plain-durable-object.md` and
  `scheduled-job-home.md`, all of `effect-socket-durable-object.md`).
- **Read in part:** `supervise.ts` (the first 200 lines), `ledgerInbox.ts` (`sendOn`), `Runner.test-support.ts` (whole,
  skimmed in the Ledger-trouble parts), the runner laws (R1 to R4, R9, R10, R16, R19 to R22: titles, plants and the
  bodies of R2, R9, R10), `Runner.integration.test.ts` (header and titles of C0 to C9), the Rules page (the gates,
  write-coalescing, race-condition and alarm sections), the State page (`blockConcurrencyWhile` and `abort`), the Limits
  page (the CPU and wall-time parts), `cloudflare-runner-PLAN.md` (by search, not whole), the three flow files named,
  the index (the answer, lessons and the D146 and D147 rows), and the 3494 notes comment.
- **Not read:** workerd's source; Cloudflare's alarm announcement post and the alarms example page; the takeover laws
  and `ProcessLedger.takeover.test.ts`; `Supervise.test.ts`; the Ledger object's parked-wait code (`ParkedWaits`) and
  `Reader`; `runner-worker.test-support.ts`; Effect's cluster engine; any real Cloudflare deployment's logs.
- **Ran:** one scratch test file with four scenarios (S1 to S4) at $0, all passing, then deleted from the package. The
  package's own `.turbo/test-report.json` was rewritten by the run, as every run does.
