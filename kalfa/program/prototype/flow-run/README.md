# Prototype: does `land.fab` run as designed?

Throwaway. This branch is never merged. It is the prototype for
https://github.com/kamp-us/tea-fabrika/issues/3573.

**The question:** two answers on the map describe flow and fabsh, and both end by saying nothing has run. This folder
runs `land.fab` in memory, on the shipped `@kalfa/program`, with a real `flow` program and fake `build`, `ci`, `review`
and `deliver` that play a scripted run. Round 1 asked three things: does `emit` work at run time, does a flow hear each
event of its steps once and in order, and does a restart in the middle send nothing twice.

**Round 2** puts four later rulings into the same code, to see if they hold:

1. A flow takes its own inputs. The script says so in one line, `inputs fix builder.fix`, and `@t7 fix --notes "..."`
   reaches the builder through the flow. The spelling of that line is not ruled.
2. Nothing outside a flow sends to its steps. `@t7/builder fix ...` is refused.
3. A hole is the flow's question, and the answer is an input to that flow. A person's input closes the hole that was
   waiting to send to the same step, and the trace shows who answered. An agent's input is refused while a hole is open.
4. A step that is gone is never silence. A step that crashes is started again. A step gone for good is heard at once as
   one last event the runner makes, `ended { reason }` (a placeholder name). With no line for it, that is a hole. An
   edge that sends to a gone step opens a hole.

## Run

From `kalfa/program`:

```sh
node prototype/flow-run/run.ts            # every run, each with its trace, then every check in one list
node prototype/flow-run/run.ts restart    # one run: happy, failed-twice, refill, failed-four, hole, land-failed, twice,
                                          # restart, again, typo, both, room, and from round 2: reach, agent,
                                          # two-holes, bare, crash, gone, gone-edge, caught, canceled, replaced, withdrawn, fix-during-wait, and outside-pushes
nice -n 15 ../../node_modules/.bin/tsc -p prototype/flow-run
```

A check line reads `HELD` or `BROKE`. A `GAP` line is something the run shows that the design does not want.

## Files

- `land.fab`: the script, as the flow answer has it, with its `inputs` line. `both.fab`: two edges on one event.
  `run.ts` makes two more scripts from `land.fab`: `bare` (no `inputs` line) and `guarded` (one more line,
  `@builder: ended -> stopped!`).
- `parse.ts`: text to a script, and a script with its args to flow data.
- `data.ts`: the flow data, `handle` (one event in, the new state and what to do out, no Effect), `answer` (the same
  for one input sent to the flow itself), the checker, and the worst case counted two ways.
- `declare.ts`: a declaration with events, `emit`, the one shape of a typed line, and the planned deaths.
- `flow.ts`: the `flow` program. The same program is a script's flow and the room's flow.
- `fakes.ts`: the four fake programs and the plan they follow. `ci` emits `passed { head }`, `failed { why }` or
  `canceled { account }`, as https://github.com/kamp-us/tea-fabrika/issues/3513#issuecomment-7725182435 settles. `deliver` takes `ready { head }`
  and emits `landed { head }`, `failed { why }`, `replaced { head }` or `withdrawn { account }`, as
  https://github.com/kamp-us/tea-fabrika/issues/3514#issuecomment-7726180681 settles.
- `run.ts`: `exec`, the scripted runs and their checks.

## Stand-ins, because the package does not have the real thing

- **Hearing events.** A step is told its listener's name in a hidden arg, and `emit` sends the event there with
  `Process.send`. The package has no way for a parent to hear a child's events.
- **`started`.** The flow sends each step a first message, because an init is not a step and cannot use a tool.
- **Ending.** A flow that ends `done` or `stopped` ends its steps and then only drops what it hears. A step cannot end
  its own process.
- **Who sent a line.** The package carries no sender on a send. A typed line travels as one message with who sent it
  inside, a name and `person` or `agent`, as plain data. Anything that sends that message by hand can claim to be
  anyone, so the reach-in is refused only by fabsh's own check of the line.
- **Restarted, or gone for good.** The flow watches each step with `Process.monitor`. A down message says why one pid
  ended. It does not say whether a restart follows. The flow looks: a live pid under the name means started again, and
  a `stop` record of the memory Supervisor means the restarts ran out. A process cannot read those records in the real
  package.
- **Ending a step from outside.** Whether a person may name a step inside a flow in `stop` or `kill` is not ruled, so
  the app sends that signal itself in the runs that need it. `stop t7` and `kill builder` on a name of the room go
  through fabsh.
- **Whose commit it is.** The merger says `replaced` only for a commit t7 did not make. A commit from t7's own builder
  makes it let go of its ready with no event, because the builder's `pushed` line already sends that commit to ci. The
  fake tells them apart by the head's name. In the first run the real merger tells them apart because t7's builder
  pushes as the run's own GitHub App.
- **A person's yes.** `deliver` has one input in the design, `ready`. The fake also takes `yes`, which the app sends by
  hand, to stand for a person's review on GitHub.
- **A "no" to the typer.** A flow that refuses an input emits `refused`. The room has no line for it, so the room shows
  it as a hole. The design wants only the typer to see it.
