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

**Round 3** puts three rulings from https://github.com/kamp-us/tea-fabrika/issues/3515#issuecomment-7730424536 into it:

1. A run names two agents. `land --ticket 7 --builder forge --reviewer scout as t7` fills
   `build --ticket $ticket --by $builder` and `review --by $reviewer`. `review` refuses to start when its agent already
   builds in that room for that person, and the run stops before any turn, with $0 spent.
2. A turn that ends with no answer (`max_tokens`, `refusal`, `max_turn_requests`, or an answer that does not fit) makes
   the step emit `stuck { why }` with the stop reason. `review` has `stuck` too, and `land.fab` has
   `@reviewer: stuck -> stopped!`. No step retries by itself.
3. A run has a dollar budget, a room setting, shown when it starts and checked each time a turn ends. When the total
   passes it, the flow asks its starter once and starts no new turn while it waits. The answer is
   `@t7 budget --amount 20`, and the run goes on, or `stop t7`. A cost the harness does not report is shown as "not
   reported", never as zero. So a run whose costs all go unreported is never asked: the budget cannot catch it. Each
   fake turn costs $2 (build) or $1 (review) unless the plan names a cost, `changes $1.30`. The room's budget is $50
   unless a scenario sets it.

## Run

From `kalfa/program`:

```sh
node prototype/flow-run/run.ts            # every run, each with its trace, then every check in one list
node prototype/flow-run/run.ts restart    # one run: happy, failed-twice, refill, failed-four, hole, land-failed, twice,
                                          # restart, again, typo, both, room, and from round 2: reach, agent,
                                          # two-holes, bare, crash, gone, gone-edge, caught, canceled, replaced, withdrawn, fix-during-wait, and outside-pushes,
                                          # and from round 3: same-agent-twice, reviewer-stuck, over-budget, and cost-not-reported
nice -n 15 ../../node_modules/.bin/tsc -p prototype/flow-run
```

A check line reads `HELD` or `BROKE`. A `GAP` line is something the run shows that the design does not want.

## Files

- `land.fab`: the script, as the flow answer has it, with its `inputs` line, its two agents and the reviewer's `stuck`.
  `both.fab`: two edges on one event.
  `run.ts` makes two more scripts from `land.fab`: `bare` (no `inputs` line) and `guarded` (one more line,
  `@builder: ended -> stopped!`).
- `parse.ts`: text to a script, and a script with its args to flow data.
- `data.ts`: the flow data, `handle` (one event in, the new state and what to do out, no Effect), `answer` (the same
  for one input sent to the flow itself), `spend` (one turn's cost in, and the budget check), the checker, and the worst
  case counted two ways.
- `declare.ts`: a declaration with events, `emit`, the one shape of a typed line, and the planned deaths.
- `flow.ts`: the `flow` program. The same program is a script's flow and the room's flow.
- `fakes.ts`: the four fake programs and the plan they follow. `build` and `review` are agent steps: each opens its
  agent's session in its init, in a table that stands in for Agents (0066), one session per agent, per person, per room
  (0134). Each turn says how it ended and what it cost. The agents are `forge` and `scout` on Claude, and `loom` on
  Codex, which reports no cost. `ci` emits `passed { head }`, `failed { why }` or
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
- **Who started the run.** A step works for the person who started its flow. The package carries no starter on a
  start, so it travels as a hidden arg, `$for`, as plain data, like a typed line's sender. The room's flow passes the
  typer of each line it starts.
- **Starting every step first.** The flow starts every step before it sends any its `started`, so a step that refuses
  to start stops the run before any turn. A refused start is the package's own `not_started`, from a failed init.
- **Why a start was refused.** COUNTED AS A GAP. A failed start answers only its error's class, never its words. So
  the flow's `stopped { why }` and the room read `reviewer did not start (AgentAlreadyBuildsHere)`, and the full reason
  is only in the reviewer's own trace line. The design does not say how a refusal's words reach the person.
- **A turn's cost.** COUNTED AS A GAP. The design says the flow sums each turn's cost, not how it hears it. Here a step
  sends `spent { turn, cost }` to its listener when a turn ends, before the turn's events, as a tool, so a step run
  again after a crash tells it once. It is not an event, so no line of a script can name it. A turn the flow already
  counted is not billed twice.
- **The budget's answer.** PLACEHOLDER name: `budget --amount <dollars>`, an input every flow takes, which no script
  declares. A person answers; an agent is refused. Changing the budget when nothing asks waits, as the ruling says.
  PICK: while the question waits, the flow holds every send, a ci check too, not only those that start a turn, and
  refuses an input to a step.
- **A "no" to the typer.** A flow that refuses an input emits `refused`. The room has no line for it, so the room shows
  it as a hole. The design wants only the typer to see it.
