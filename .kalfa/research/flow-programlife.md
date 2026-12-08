---
summary: Whether a monitor's down message fires for each life of a restarted Program process or only when its name ends, which fact tells the two apart, and what the Ledger and the output writer do when a rerun answers a delivery with another body under the same id, read from the repo's Program and Ledger code and tests, one $0 probe, and the Erlang and Akka docs, to settle D73 and when `broke` (Dec 51) fires.
---

# Down per life or per name, and a rerun that answers differently

Question: (1) Does a monitor's `down` message fire for each life of a restarted process, or only when the name ends
after the restart policy runs out, and is there a fact the flow can read to tell the two apart? (2) If a restarted
life reruns the same delivery and writes a different answer case under the same output id, is the second write
refused, kept as newest, or a defect? This settles topic `programlife` in [flow-language-index.md](flow-language-index.md)
(D73, Dec 51, and the "who owns a share across lives" half of C51) and lesson 12 and trace 2 of
[flow-branchfail.md](flow-branchfail.md).

Read on 2026-12-08, at commit `8ebecbdc0` of tea-fabrika. Every code claim below was read in the file named, as plain
text. The Erlang and Akka pages were fetched as raw HTML and stripped to text by a small script, never through a
summarizing fetch. One probe ran against the real code at $0 (details in "The probe"). Every spelling in the proposals
is a placeholder.

## The answer

**`down` is per life. The flow must decide per name, from the facts stream, not from the `down` message.** Both halves
are checked in code and in tests that pass today. `broke` (Dec 51) then fires only when the name has ended, never on a
single crash that a restart policy will mend. About 90% sure of that rule, 99% sure of the code facts under it.

- **Q1, the monitor.** A monitor binds to one pid and fires once, when that pid ends. A supervised death on a defect
  fires it at once, before the restart policy is even asked. A restart gives a new pid, and the old monitor is spent.
  The tests say it in words: "one down message per death", "each ref fires once"
  ([M1](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/Monitor.test.ts#L235),
  [X3](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/Monitor.test.ts#L181)). Nothing fires when
  a name later runs out of restarts, because nobody holds a monitor on that last life unless they made one while it was
  live.
- **The message cannot tell the two apart.** It carries the ref, the process name, the pid and the exit reason. No field
  says "restart owed". It could not: it is sent before the policy answers. A monitor made while a restart is owed, and
  one made after the name ended, both get `noproc` with no pid. My probe shows them side by side.
- **The fact that tells them apart is on the Ledger.** The facts stream `processes/<name>` holds, in order, `started`,
  `exited` (with `down: true` when a defect leaves the name waiting on its policy), then `owed` (yes) or `ended` (no).
  Folded, they give four fates: live, down (undecided), owed, gone
  ([facts.ts `fateOf`](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/internal/facts.ts#L90)).
  The fold is not public today. `Process.whereis` hides it: owed, down and gone all read as "no live process".
- **Order is the trap.** In the real code the `down` message goes into the watcher's mailbox before the `exited` fact is
  appended, and `owed` or `ended` comes after that. With a slow Ledger the watcher reads `down` while the stream's last
  fact is still `started`. My probe held the append and saw exactly that. The flow must wait for the decision, as
  `Process.send` already does for a down name.
- **Q2, a rerun that answers differently.** The Ledger refuses it. Same id, same type, equal body is `Resent` (the first
  answer, nothing new). Any other body or type under that id is `IdReused`, and the stored entry stays as first written
  (probe P3). The output writer then treats `IdReused` as "already written" and drops the second entry with no log
  ([outputs.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/cloudflare/internal/outputs.ts#L75)),
  pinned by test O3. So the answer to "refused, newest, or defect": **refused, first wins, silent.** Not a defect, not
  newest.
- **A restarted life cannot flip an answer it never wrote.** The runner writes a step's output entry only after the step
  is confirmed, and a confirmed step never runs again. A life that dies on a defect writes nothing for that step. So the
  trace-2 start ("life 1 writes `approved`, then dies before the step is confirmed") does not happen on this runner.
  The rerun's answer is the first and only one. A flip needs a second, different delivery, and the gate's own late rule
  already covers that.
- **What it costs.** About 250 lines in `kalfa/program` (a public fate read about 40, a wait helper factored out of
  `send` about 30, one law that turns my probe into a test about 90, a log line for a dropped second entry about 15,
  glossary and docs about 70) and about 80 on the flow side. 8 to 12 agent hours. Guesses sized against the files named,
  not measurements.
- **How sure.** 90% on "down per name, from facts". 85% that the output path has no flip by rerun (read, with the
  runner's cut-step law as support, not a test of a random step). 70% on the exact proposal shapes. 30% on spellings.

---

## Ranked lessons

Ranked by how much they change the design. Each is tagged steal, avoid or open.

1. **steal: a monitor is per pid, so a restart is a new thing to watch.** Erlang says it plainly: a `'DOWN'` message is
   sent "If Pid2 terminates", and "Repeated calls to erlang:monitor(process, Pid) create several independent monitors";
   a monitor made by name "resolves the RegisteredName to pid ... only once at the moment of monitor instantiation,
   later changes to the name registration will not affect the existing monitor"
   ([processes](https://www.erlang.org/doc/system/ref_man_processes.html),
   [erlang:monitor/2](https://www.erlang.org/doc/apps/erts/erlang.html)). The glossary says the same for Program: "When
   that pid ends, the watcher gets one message", and a restart is "a new pid"
   ([Program glossary](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/GLOSSARY.md), Monitor, Pid).
   Do not fight it. Treat `down` as a doorbell for "a life ended", not as the flow's reserved answer.
2. **steal: the facts stream already says what the name did next.** `owed` is the policy's yes, `ended` its no. This is
   OTP's own split: `which_children` answers a child's pid, "restarting if the process is about to be restarted", or
   `undefined` ([supervisor](https://www.erlang.org/doc/apps/stdlib/supervisor.html)). Our `owed` fact is `restarting`.
   Read facts, fold them, decide per name. Kalfa's `ended` also covers "stopped while down or owed", and the Supervisor's
   `stop` record on `supervisor/<name>` says "the policy ran out", so the end line can say which
   ([facts.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/internal/facts.ts),
   [Supervisor.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/Supervisor.ts)).
3. **avoid: trusting the order of the `down` message against the facts.** `down` is queued inside the registry's lock;
   the `exited` fact is appended after, outside it; `owed` or `ended` after the policy answers
   ([registry.ts lines 319 to 344 and 463 to 494](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/internal/registry.ts#L319)).
   Probe P2 shows `down` read with the stream at `started` alone. A flow that reads facts on a `down` must compare the
   pid in the message with the pids in the facts, and wait if the newest pid has no decision yet.
4. **steal: wait for a down name's answer the way `send` does.** `sendOn` reads the facts, finds the name `down`, then
   waits on the stream past the head it read until the fate is not `down`, bounded by a setting (10 seconds by default)
   ([ledgerInbox.ts lines 98 to 130](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/internal/ledgerInbox.ts#L98)).
   That loop is the exact pattern. Copy it, do not rewrite it. One caution from the same code: on no answer in time the
   send fails `NoProcess`, so a `noproc` from `send` is not proof the name ended (it also means "no answer in time").
5. **avoid: `noproc` as a name's end.** A monitor on a name with no live process gets `noproc` and no pid, and the test
   lists the kinds: never started, ended by terminate, ended on a defect, owed a restart, still in init
   ([M3](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/Monitor.test.ts#L278)). A flow that
   re-monitors after a death, in the owed window, gets `noproc` that looks the same as "ended". Probe P1 shows it. The
   glossary agrees: `noproc` is "an answer and never a way a process ended".
6. **steal: the Ledger's same-id rule is the one place a rerun is judged.** Same id and same type and equal body gives
   the first answer back. Other body or type is `IdReused`, "before the revision is looked at", and nothing changes
   ([checks.ts `decide`](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/ledger/src/internal/checks.ts#L356),
   [Ledger glossary](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/ledger/GLOSSARY.md), Entry id). Probe P3
   ran it: first body kept, a second body refused, a second type refused, the same body again answered with the first
   position.
7. **steal: an answer is written after the step confirms, never during it.** The runner does `outputs.write(yield*
   life.handle(...))`: the step ends, its Model is saved, then the entry is appended
   ([runner.ts line 233](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/cloudflare/internal/runner.ts#L233)).
   A tool's answer is kept before its use ends, "and a defect or an interrupt keeps nothing"
   ([tool.ts line 129](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/internal/tool.ts#L129)).
   So no output is visible from a life that died inside a step. This is the rule that makes lesson 6 almost never
   fire. Keep it for the answers stream too, and say so in the writer's doc.
8. **avoid: the silent swallow.** `outputs.ts` turns `IdReused` into `Effect.void`. That is right for the case it was
   written for (a `refused` kept, then the boot's catch-up `shown` for the same step, test O3,
   [Runner.outputs.test.ts line 447](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/cloudflare/Runner.outputs.test.ts#L447)).
   It also hides a real surprise: two different bodies for one step. First wins, and nobody is told. A dropped second
   entry should leave one line in the trace. About 15 lines.
9. **avoid: catch-up merges a run of steps into one entry.** At boot the writer appends one `shown` of the Model as it
   stands under `end:<the last missing delivery id>`, naming all the deliveries it covers
   ([outputs.ts lines 97 to 121](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/cloudflare/internal/outputs.ts#L97)).
   If steps k and k+1 both lost their entries, an answer case moved at k and moved again at k+1 shows only the second.
   A gate fed by an answers stream derived from before and after (flow-ledgercursor P1) would see one move, not two.
   Open: it needs a test, and a rule that a round's answer is derived from the entry's own delivery, not the gap.
10. **steal: restarts do not overlap, a takeover does.** The supervised stream runs one life, then on a defect tells
    its hooks `down`, asks the policy, sleeps the wait, and only then mints the next pid
    ([supervise.ts lines 91 to 135](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/internal/supervise.ts#L91)).
    So two lives of one name never run together because of a restart. A takeover is the one overlap: it "keeps the pid",
    the newest open owns the journal, and the older copy's next save is refused `TakenOver`, with no restart, no down
    message and no exit signal (Program glossary, Taken over). For C51: a money share per name is safe against
    restarts; a takeover is fenced by the journal, not by the share.
11. **avoid: assuming the policy bounds flapping.** The policy "counts again from zero once a restarted process gets
    past the step it ran again" (glossary, Restart policy;
    [supervise.ts line 120](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/internal/supervise.ts#L120)).
    A step that dies once on each new message and passes on its rerun restarts forever and never ends the name, so
    `down` never comes. The round needs its own deadline (the reserved `timeout`), and a spend cap is the only bound on
    cost ([flow-budgets.md](flow-budgets.md) P4).
12. **open: three ways a step never answers, only one of them is `down`.** (a) The name ended: `ended`, or an `exited`
    with no `down` (reason `normal`, `shutdown`, `killed`). (b) Init never got ready: the name stays `starting`, no
    `started`, no `exited`, and the start answers `not_started`; the table forgets the name
    ([registry.ts lines 463 to 470 and 537 to 555](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/internal/registry.ts#L463)).
    The facts stream is empty, so a flow that only reads facts never hears it. (c) The Cloudflare runner today has no
    supervision and no monitors (issues
    [3343](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/cloudflare/RunnerObject.ts#L111) and
    [3345](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/cloudflare/internal/process.ts#L22)):
    a defect writes one `exited` fact with no `down`, the row is dropped, and the name is gone at once. There `per life`
    and `per name` are the same thing.

---

## Per source area

### Program: registry, monitors, supervise (code and tests, read as source)

- **Monitor binding.** `monitor(name)` finds the name's table entry. Only a `live` life gets a bound monitor; any other
  state (`starting`, `down`, `restarting`, `ended`, no entry) gets `noproc` in the watcher's mailbox at once
  ([registry.ts lines 735 to 773](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/internal/registry.ts#L735)).
  `Monitors.fire(pid, reason)` finds every monitor bound to that pid, deletes them, and offers each watcher one
  message with the delivery id `down:<ref>`, so one ref fires once
  ([monitors.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/internal/monitors.ts)).
- **When it fires.** The supervised stream catches a life's defect and calls `hooks.down(pid, reason)` before it asks the
  policy. `down` moves the name to the `down` state and calls `exited`, which fires the monitors and tells links, all
  under the lock. Only after that does `tellEnd` append the `exited` fact. The policy then answers and `decided`
  appends `owed` or `ended`. Test X3 pins the first half: "before the clock moves the watcher holds its down message
  `defect`", with a ten-second restart wait on the TestClock.
- **What a watcher's monitor does across its own restarts.** It "belongs to the watcher's process name", so a watcher
  that restarts keeps it, and a new start of the name gets none (test M7). A flow that restarts keeps its monitors,
  but only in memory (see below).
- **Where the monitor table lives.** In memory, in the registry. The Cloudflare runner's `Process` has `send` and
  `whereis` only; `monitor` dies naming issue 3345 because "a sleeping object loses" the tables
  ([process.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/cloudflare/internal/process.ts)).
  The flow's host is a long-lived process that sleeps between wakes, so it cannot lean on monitors there. Facts it can.
- **A decision that looks like it conflicts.** [0065](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/.kalfa/decisions/0065-program-processes-follow-otp.md)
  rejected "read an `exited` entry from the ledger in place of saved monitors" because "a name alone cannot tell one life
  from the next". It does not conflict with this file: the facts carry a pid on every entry, so a read of the stream can
  tell lives apart. We keep monitors in the model and add a fact read for hosts that sleep.

### Ledger: same id, other body (code, glossary, one probe)

- **`decide`.** A found entry with the same type and an equal parsed body is `Resent` with its first `Placed`; a found
  entry with another type or body is `IdReused`; only a new id is checked against an expected revision. The check comes
  first, so "a writer that lost its answer is never refused by its own entry"
  ([checks.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/ledger/src/internal/checks.ts#L352)).
- **The output writer.** Each step has one id, `end:<delivery id>`, for a `shown` and a `refused` alike, appended with
  no expected revision. `IdReused` counts as written, since appends go in order and a failed one ends the life. The
  module's own words: "a resend of the same body gets the first answer, and any other entry for that step ... is
  `IdReused`" ([outputs.ts header](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/cloudflare/internal/outputs.ts)).
- **`send` is stricter.** A send under the same id with another body is a defect: "the send ... was sent before with
  another message" ([ledgerInbox.ts line 145](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/internal/ledgerInbox.ts#L145)).
  A step that reruns, whose first run's append was kept but whose tool answer was not, and whose body now differs,
  dies, restarts, and may run the policy out. That is the one real path where a nondeterministic rerun turns into
  `down`. I read it and did not run it (see the end).
- **Rerun is replay, not redo.** A tool use is numbered from 1; a saved answer is given back with no execution; a rerun
  that uses a different tool at a number is a defect ("used tool X where its first run used Y")
  ([tool.ts line 139](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/internal/tool.ts#L139)).
  So a rerun differs only through code that is not a tool, or through a tool that died before its answer was kept.

### Erlang/OTP and Akka (docs, raw HTML to text)

- **Erlang monitors.** One `'DOWN'` per monitor, once; "If Pid2 does not exist, the 'DOWN' message is sent immediately
  with Reason set to noproc"; by name resolves to a pid once
  ([processes](https://www.erlang.org/doc/system/ref_man_processes.html), Monitors;
  [erlang:monitor/2](https://www.erlang.org/doc/apps/erts/erlang.html)). Same as ours in every point above.
- **Why OTP code rarely feels this.** A parent monitors the supervisor, whose pid lives until it gives up. When "more
  than MaxR restarts occur within MaxT seconds, the supervisor terminates all child processes and then itself"
  ([supervisor](https://www.erlang.org/doc/apps/stdlib/supervisor.html), Restart intensity and period). The
  supervisor's death is the per-name signal, and it sits one level above the child. Kalfa's supervisor "watches one
  program" (glossary), so the name stands where OTP's supervisor stands, but no pid does. That gap is the whole of
  this file's question.
- **Restart type.** A `temporary` child is never restarted; a `transient` one is restarted only after an abnormal exit.
  Kalfa restarts a defect only ("A supervised process stopped by a defect"); `normal`, `shutdown`, `killed` end the
  name at once. Same line as OTP's `transient`.
- **Akka, the other answer.** "restarts are not visible outside of the affected supervisors, the only state change
  available for monitoring is the transition from alive to dead", and "the same mailbox will be there" after a restart,
  while the message being processed "will be lost"
  ([Akka supervision](https://doc.akka.io/libraries/akka-core/current/general/supervision.html)). That is per name by
  design: a stable ref, so a watcher never sees a life. It is the model that would make D73 trivial, and it differs
  from ours in the lost message: we rerun the step.

### The probe (a scratch Vitest file against the real package, $0, not kept)

I ran a throwaway test through the package's own helpers (memory Ledger, `ProcessLedger` layer, memory journal, TestClock).
A supervised program whose last message always dies, a policy of one restart with a ten-second wait, and a watcher that
monitors the first life. Results:

| Step | What the watcher read | `processes/t` facts |
| --- | --- | --- |
| life 1 (pid A) dies on the poison message | `down{defect Crash, pid A}`, one message | `started A`, `exited A (down)`, `owed A` (fast Ledger) |
| same, with the `exited` append held back | the same `down{pid A}` is already read | `started A` only |
| monitor made during the owed wait | `down{noproc}`, no pid, at once | unchanged; `whereis` is none |
| +10 s: life 2 (pid B) reruns the message, dies, policy out | nothing new: no monitor was bound to B | adds `started B`, `exited B (down)`, `ended B` |
| monitor made after the name ended | `down{noproc}`, no pid | unchanged; `whereis` is none |

Read it twice. The two `noproc` rows are the same message for opposite states (restart owed, name ended). Only the facts
differ. Probe P3 on the memory Ledger: append `end:d1` `shown` `{approved}`; again with the same body gave the same
`Placed{revision 1, position 1}`; with body `{changes}` gave `IdReused`; with type `refused` and the first body gave
`IdReused`; a read shows one entry, the first. I also ran the repo's existing laws for this area, which pass today:
`Monitor.test.ts` (13 tests) and `cloudflare/Runner.outputs.test.ts` (10 tests, with O3 as the pinned same-id case).
The repo stayed clean (a `git status` after shows only the unrelated `.codex/`).

---

## A trace that tries to break it

Real shape: a `review.check` step that costs money, `ci.check`, a fix cap, a restart policy of 1 restart with a wait,
a late answer. The line is the one from [flow-branchfail.md](flow-branchfail.md):

```
build --ticket 7 as b { pushed by push stop open -> review.check as r1 & ci.check as c }
all of (r1, c) as g { met -> done, unmet -> b.fix max 2, broke -> stopped }
```

### Trace A: poison input, the probe's story, with the flow's rule

| Step | Event | Flow does, by the rule below | Gate g, round p1 |
| --- | --- | --- | --- |
| 1 | `b` answers `pushed` (p1); flow sends `check(p1)` to r1 and c | opens round p1 | r1 P, c P |
| 2 | r1 life A dies on a defect | hears `down` (if it has monitors) or wakes on `processes/r1`. Reads facts: newest pid A has `exited(down)`, no decision. Waits past the head | r1 P |
| 3 | policy yes: `owed A` | fate is owed. Trace line: `r1 life ended (Crash), restart 1 of 1 owed`. No answer | r1 P, c P |
| 4 | c answers `green` (p1) | counted | r1 P, c A |
| 5 | +10 s: life B reruns `check(p1)`, dies the same way | facts: `started B`, `exited B (down)`; waits again | r1 P |
| 6 | policy out: `ended B`. Supervisor `stop` record says `restarts: 1` | fate is gone. Reads `outputs/r1` and the answers stream to their head: nothing for p1. Then `down` | r1 R, c A |
| 7 | gate: A=1, P=0, R=1, N=2: mending r1 could meet it | `broke`, payload `{ r1: down (Crash, restarts used 1), c: green }`, routed to `stopped` | decided `broke` |

What it shows. A single crash (steps 2 and 3) never reaches the gate. The gate hears `down` once, in step 6. Both
`noproc` sources stay out of the flow's decision. The cost of the rule is the wait in steps 2 and 5: the round sits for
the whole policy wait, here ten seconds, in a real policy possibly minutes.

### Trace B: the flapping step that never ends the name

`r1` dies once per new message and passes on its rerun. Each push: life dies, `owed`, restart, rerun passes, step
confirms, the policy count resets. No `ended` ever. `down` never comes, so `broke` never fires, and the round stays
open for as long as r1 keeps flapping inside the deadline. Only the round's `timeout` ends it. This breaks the idea
"`broke` is how a failing step is reported" and is the honest limit of lesson 11: `broke` means "ended", not "failing".
The flow should print the restart records in the end line so a person sees the flapping.

### Trace C: a nondeterministic rerun, the second half of the question

r1's step reads the clock inside plain code, not in a tool, and answers `approved` on its first run. The life dies after
the confirm is attempted but before it lands (a cut). On the runner, no output entry exists for this delivery, since the
output is written after confirm. The rerun answers `changes`, confirms, and the runner appends `end:<d>` `shown`
`{changes}`. One entry, the second run's, and the gate counts `changes`. No vote was ever counted twice. If instead the
cut came after confirm and after the append, the step is confirmed and never reruns. The case that breaks the rule is a
`Process.send` inside the step whose append was kept, whose answer was lost, and whose body changes on the rerun:
that is `IdReused` on the send, a defect, and the loop of lesson 12 (a). The gate then hears `down` once the policy runs
out, and it is r1's fault, correctly. (Hand trace for C; not run.)

### Trace D: `down` after the step answered, with a takeover

r1 answers `approved` for p1 and later its place is taken over. The older copy's next save is refused, with no restart,
no `exited`, no down message; the newest open keeps going on the same pid. A flow that watched only monitors hears
nothing, correctly. A flow that reads facts sees `taken_over` and must not call it `down`: `fateOf` folds it to "gone"
because the name is no longer live *here*, but the process is alive elsewhere. This is where per-name from facts needs one
more rule (proposal 1).

---

## Proposals for our language

Every new spelling is a placeholder. "Agrees" and "conflicts" name the earlier file.

**P1. The reserved answer `down` means the name ended, never a life.** From facts: the newest pid has `ended`, or an
`exited` without `down` (reasons `normal`, `shutdown`, `killed`). A `taken_over` fact is not `down`; it is "moved", and
the flow keeps waiting for the new open's facts (open, see the end). `down` carries the last exit reason class and, when
a `stop` record exists, the restarts used. *Agrees with* [flow-branchfail.md](flow-branchfail.md) P1 and
[flow-types.md](flow-types.md) (reserved answers). *Narrows* branchfail lesson 4: its sentence "the flow acts on the
`ended` fact" is too small; an `exited` with no `down` also ends the name. *Settles* D73.

**P2. The flow's reading rule on any ring (a `Down` message, or a wake on `processes/<name>`).** (1) Read the name's
facts to the head. (2) If the newest pid is the one in the ring and has no `exited` yet, or has `exited(down)` with no
`owed` or `ended`, wait on the stream past the head, bounded (placeholder `answer`, as `send` does). (3) Fold. (4) Read
that child's answers to their head. (5) Only then decide. *Agrees with* [flow-delivery.md](flow-delivery.md) lesson 11 and
[flow-ledgercursor.md](flow-ledgercursor.md) ("read to head before acting on down"), and gives the reason: output
appends happen before the `exited` fact in real time (runner step loop), so a read of the outputs after the fact
sees them. *Corrects* [flow-branchfail.md](flow-branchfail.md) trace 1 step 2, which says the `owed` fact is there when
the flow hears the life end. It may not be yet (probe P2).

**P3. `broke` fires only for an ended name.** An owed name counts as pending, with a trace line per life
(`r1 life ended (Crash), restart 1 of 1 owed`). Dec 51 stays, narrowed: "a step failed" becomes "a step's name ended".
*Agrees with* [flow-branchfail.md](flow-branchfail.md) P1 and P2, and settles its lesson 12.

**P4. A round needs a deadline because an owed or flapping step never says `down`.** The checker gets one hint:
`flow/gate-no-deadline` (placeholder): "g waits as long as r1's restart policy allows, and a step that restarts and
passes never ends its name". About 30 lines. *Extends* [flow-budgets.md](flow-budgets.md) P4 (restart spends from what is
left) with the missing half: the policy alone does not bound time.

**P5. Answers are written after confirm, first write wins, and a dropped second entry is logged.** Keep `end:<delivery
id>` for outputs and `ans:<delivery id>` (flow-ledgercursor P1) for the answers stream. Change the `IdReused` branch
in `outputs.ts` from silent to one trace line and a counter (about 15 lines, one test). *Agrees with*
[flow-delivery.md](flow-delivery.md) lesson on the Ledger's same-id rule, and
[flow-ledgercursor.md](flow-ledgercursor.md) P1. *Resolves* [flow-branchfail.md](flow-branchfail.md) trace 2: no flip
by rerun; the rule to write down is "a step's answer exists only once it is confirmed".

**P6. A public fate read from `@kalfa/program`** (placeholder `Process.fate(name)`), returning live, down, owed, ended or
moved with the last pid, folded from the facts as `fateOf` does, and one export that waits past the head as `send` does
(placeholder `Process.settled(name)`). About 70 lines with tests, factored out of `ledgerInbox.ts` so `send` and the
flow share one loop. *Conflicts with* nothing. *Touches* [0065](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/.kalfa/decisions/0065-program-processes-follow-otp.md):
it asked for monitors and links in the model; this adds a read, and removes none.

**P7. `not_started` is the flow's own answer, mapped to `down` with `phase: start` (placeholder).** The facts stream is
empty for a child whose init never got ready, so only the start's answer carries it. *Open:* nothing I read says what
the flow should do next; the Program code frees the name.

**P8. Stamp an answer by pid, not by start id.** [flow-versioning.md](flow-versioning.md) P4 says "add the start id".
The start id (the journal key's suffix) is the same across restarts; the pid changes with each. A declaration digest is
checked at start and restart, and a restart may load newer code on a host that sleeps. So pid is the one that matches
the digest's life. Output entries carry no pid today (`shown` has `answers` and `value`), so this is one new field in
the writer. *Conflicts mildly with* versioning P4's wording. About 40 lines. 60% sure.

**P9. A law for the order and the rule.** Turn the probe into one test in `kalfa/program`: facts for a poison message,
the down message read before the held `exited` append, and `noproc` for both an owed and an ended name. About 90 lines,
2 agent hours. It pins what the flow now depends on.

**Order of work.** P9 first (it stops a quiet change from breaking the flow), then P6, then the flow's reading rule (P2)
and the gate rules (P1, P3), then the checker hint (P4), then P5, P8, P7 last.

---

## What this cannot tell us

- **Whether a random nondeterministic step reruns to a different answer on the runner.** I read the path and the cut-step
  law (O1) and I ran the Ledger rule and the pinned `refused`-then-`shown` case. I did not run a step that dies after
  an unconfirmed tool and answers differently, nor the `send` that turns `IdReused` into a defect. Both are small tests.
- **Takeover.** I read the glossary and the supervise code, not the takeover laws. Whether a new open writes a fresh
  `started` fact, and whether the older copy can append an output after the newer one's catch-up, is not settled here.
  Order of that race decides whether first-wins keeps the newer or the older entry.
- **A real restart policy's wait.** The probe used ten seconds on the TestClock. The cost of "wait for the decision"
  grows with the policy's wait, which the app picks.
- **The exact time between `down` and `owed`.** The policy answers "with no wait", then the wait is slept. Under a slow
  Ledger the gap is the Ledger's, and I only forced it with a held append.
- **Whether the Cloudflare runner will keep today's no-supervision shape.** Issues 3343 and 3345 are open. When they land,
  `owed` and `ended` facts will appear there and this file's rule starts to matter on the runner too.
- **Whether OTP code or Akka code feels this in practice.** The docs say it; I did not read a large supervision tree.
- **Absence is not proof.** I found no system where a monitor outlives a restart by name, other than Akka's stable ref.
  I read two supervision models, not all.

## Sources not read, or read only in part

- **Read as raw text, so quotes are exact (the Erlang and Akka pages as HTML stripped to text by a script):** the
  Program glossary, `internal/registry.ts` (the monitor, `down`, `exited`, `settle` and `tellEnd` parts), `monitors.ts`,
  `facts.ts`, `ledgerFacts.ts`, `supervise.ts` (the first 140 lines), `Supervisor.ts`, `SupervisorLedger.ts`,
  `internal/ledgerInbox.ts` (`sendOn`), `internal/tool.ts` (the use header and `Uses`), `internal/process.ts` (`handle`,
  `settle`, `outputs`, `classify`), `cloudflare/internal/outputs.ts`, `cloudflare/internal/runner.ts` (`lifeOnce`,
  `ended`, `serveLive`), `cloudflare/internal/process.ts`, the Ledger glossary's Entry id and `checks.ts` `decide`,
  `Monitor.test.ts` (headers, X3, M1, M3, M7), `Runner.outputs.test.ts` (O1, O3), decisions 0065 and 0121, the Erlang
  `ref_man_processes`, `supervisor`, `sup_princ` (skimmed) and `erlang` (the `monitor/2` text) pages, and Akka's
  supervision page.
- **Read through a summarizing fetch:** none.
- **Not read:** the takeover laws (`Takeover.test-support.ts`), `Supervise.test.ts` and `Links.test.ts` in full,
  `Facts.test-support.ts`, the in-memory Ledger's append code (I ran it, I did not read it), `internal/journal.ts` and
  the machine's confirm path, the Cloudflare integration tests, Akka's DeathWatch API page, Erlang's `gen_server` and
  Elixir's `Process.monitor`, Kubernetes pod restart counts, and Horde or Swarm (distributed Elixir registries).
- **Ran:** `Monitor.test.ts` and `cloudflare/Runner.outputs.test.ts` as they are (23 tests pass), and one scratch test
  with three cases (P1, P2, P3). The scratch file lives outside the repo and is not kept.
