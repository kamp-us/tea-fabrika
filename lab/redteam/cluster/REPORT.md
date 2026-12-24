# Second opinion on "cluster": hand the process to `effect/cluster`

## The answer

**The step is as good as its builder says. The process around it is not Kalfa's to hand over.**

One copy of the app, on one SQLite file, with unchanged code, is crash safe. I could not break it: a real SIGKILL at
storage calls 1 to 50 of drawn operations, all six shared properties, no failure. The guard is small and sound: the
state rows, the events and one unique reply row commit together.

It breaks as soon as one of those three conditions goes:

1. **Two copies on one file lose accepted messages and hand a caller someone else's reply**, in silence.
2. **Code that changed under a stored message turns that message into a stored failure.** It never runs, also not when
   the old code comes back. Nothing is logged at warning level. This breaks Kalfa's rule to stop and never rewrite.
3. **Any wait inside a step freezes every program on the file**: a slow host, a question to another program, a receiver
   that is not there, or a workflow `Activity`. New inputs are not even accepted meanwhile.

**On decision 0004: do not reopen it on this evidence, but write better reasons into it.** Its stated reason, two
durable models side by side, does not hold against the Entity alone: Kalfa's state and upstream's inbox share one
transaction, and no kill I tried made them disagree. The reason does return the moment `Activity` is added to keep
outside work (below). The stronger reasons against `Entity` are the three above, which 0004 does not mention.

How sure: very sure of the counterexamples, each one runs. Fairly sure of the advice on 0004, which is a judgment.

## Run it

From `lab/`, after `npm install`:

```sh
npx vitest run redteam/cluster/tests                 # 24 tests, about 50 s
npx vitest run redteam/cluster/copies                # two real processes on one file, about 40 s
npx vitest run redteam/cluster/activity              # three ways to call a host, killed at every second call, 45 s
npx vitest run redteam/cluster/conformance/suite     # the shared suite, about 105 s. SEEDS=10 LENGTH=30 for the long run
npx vitest run redteam/cluster/conformance/deep      # a kill at calls 5 to 50, about 2 minutes
node --no-warnings redteam/cluster/copies/guard.cjs  # a possible guard against a second copy
npx tsc --noEmit -p redteam/cluster
```

These tests pass when the failure is there. Each asserts the broken behavior, so a fix turns it red. The builder's own
22 tests and type check also pass here. The prototype's folder is untouched.

## The shared suite

The adapter is `conformance/driver.ts` and `conformance/world.ts`. Each world is a child process and each kill is a
SIGKILL. Every call of `node:sqlite` counts as a storage call, `BEGIN` and `COMMIT` included, and so do the runner's
own polls.

| Property | Result, 10 seeds of 30 operations |
| --- | --- |
| C1 says what the reference says | passes, with the two programs read the suite's way |
| C2 a stop after any step is the same run | passes |
| C3 the same input twice, at once or later | passes |
| C4 a kill at storage call 1 to 4 | passes, but see the next line |
| C5 a hundred saves at once | passes |
| C6 a note id is never given twice | passes, since Notes leaves the sequence out of undo |
| My addition: a kill at each call from 5 to 50 | passes, 46 kill points, 10 operations each |

- **C4 alone is an easy question for this model.** One save makes 23 storage calls or more, and calls 1 to 4 fall before
  the input is accepted. That is why I added the deeper sweep.
- **My first deep sweep reported one failure (call 20, seed 120). It was my adapter's fault**, not the model's: a poll
  could trip the armed kill after the suite had seen the copy alive. Fixed, and the sweep then passed.

**With the builder's own Watch and Brief, 12 of 25 seeds part from the reference.** Two lines cause it. With both changed
(`programs.ts`) all seeds pass, so these are program faults and not faults of the model:

- **Brief keeps any `found` it hears**, also the short list of a search. SPEC says it hears the full list. After a
  search, Brief says `unmatched` for paths that have notes. I count this as a defect. A connection has no filter, so the
  receiver must do it.
- **Watch remembers only its last scan.** A change that goes away and comes back is told again (seed 24). SPEC's "once
  for each new change" can be read either way, so this one is defensible.

Two more choices the adapter had to bridge:

- `missing` is a typed error and not an event, so nothing can be connected to it. The adapter logs it in a second step.
- There is no input for "one round of every so often". The adapter sends Watch's private `tick`.

## The twelve questions

| | Builder | My verdict | Why |
| --- | --- | --- | --- |
| T1 | holds | **confirmed** | C1, and the builder's test asks a fair question. The price: a step that fails can leave no trace of itself, so an audit trail cannot record it (`libraries.test.ts`). |
| T2 | holds | **confirmed** for one copy | 46 deeper kill points over all programs, beside the builder's 52 for one save. |
| T3 | holds, with a cost | **weaker** | "The caller goes away, the step finishes" is true while the step runs. A caller that gives up on a step waiting to be retried cancels it for good (`retention-and-life`, "the same poison with a caller that gives up"). |
| T4 | holds; cannot say for a background fiber | **confirmed for one copy, broken for two** | C5. A bare background `update` against 100 steps lost 0 of 400 additions. Two copies: see below. A background fiber also stops when the entity sleeps and does not start at boot. |
| T5 | holds as at least once | **confirmed** | The host is asked again. It is also asked again on every retry of a step that dies. |
| T6 | holds | **weaker** | True as long as the reply row lives. With upstream's `MessageRetention` the old key is a second note. With two copies the reply can be someone else's. |
| T7 | mixed | **broken for messages**, which the builder marked not tested | Four cases below. Also, "later messages were still served" after a bad value is wrong. |
| T8 | holds, one break | **weaker** | I found a second silent share: process `docs` with state `guide/a.md` and process `docs/guide` with state `a.md` are one row. |
| T9 | holds | **weaker** | The basic case is right. Undo loses untracked writes, brings back old shapes, and sees nothing when a second library also observes. |
| T10 | holds | **weaker** | The errors shown are real. The costliest mistake compiles: see "A forgotten line". |
| T11 | breaks | **worse than reported** | It is not only slow. A wait on anything that needs the database never ends, and the inbox is closed meanwhile. |
| T12 | holds | **weaker** | With the kernel's defaults, a Watch asked for every 500 ms scanned at 0 and 10,000 ms. One failure reply ends the timer for good. |

**The two laws.** Law 1 (a stop is the same run) holds for one copy with unchanged code. Law 2 (no repeat of outside
work) breaks inside a step, as the builder says, and breaks further: on each retry, and in a second copy.

## Counterexamples

### 1. Two copies of the app (`copies/copies.test.ts`)

Real processes, one file, the kernel's own `layer`. Each copy sends one save every 12 ms.

| | Sent | Right reply | Never stored | Another caller's note | No reply in 8 s |
| --- | ---: | ---: | ---: | ---: | ---: |
| Kernel as shipped, run 1 | 500 | 423 | 5 | 2 | 75 |
| Kernel as shipped, run 2 | 500 | 373 | 1 | 1 | 126 |
| Own address per copy, SQL locks (both runs) | 500 | 500 | 0 | 0 | 0 |

- **Cause of the loss.** A message id is time, machine id and a counter. The kernel's in-memory runner storage gives
  every copy machine id 0 (`cluster/RunnerStorage.ts:228`), so two sends in one millisecond get one id. Upstream then
  writes with `INSERT OR IGNORE` (`cluster/SqlMessageStorage.ts:437`) and reports success. The control supports this
  reading, though it changes the address and the locks together.
- **Cause of the missing replies** (my reading, not probed): the other copy ran the step, and the waiting copy expects a
  local wake-up. The step did run in most of these cases.
- **The lock guards who should run a message, not the state.** With SQL locks and the default address both copies pass
  the lock, since it only checks for another address (`cluster/SqlRunnerStorage.ts:458`). A single earlier run of that
  setup lost 1 of 300 saves, and ran 47 steps for 30 jobs without a transaction.
- **A step can run twice, and its state still lands once.** 50 transactional steps ran 66 to 92 bodies over three runs,
  and the count was always 50. The guard is `UNIQUE (request_id, kind)` on replies, inside the step's transaction
  (`SqlMessageStorage.ts:1341`). Without `WithTransaction`, 30 jobs counted 54. Outside work in the body is repeated.
- **The proper setup has a price.** With own addresses, the first reply after a SIGKILL came after about 35 s in three
  runs, against 1.7 s in memory mode. That is upstream's lock time limit.
- **A second connection does not cure the freeze**, which the builder left open. While one copy ran a 9 s step, the
  other copy's whole event loop stood still for 5,017 ms (one hand run). SQLite has one writer, and the driver waits
  without yielding.
- **A small guard exists.** SQLite's own exclusive lock refuses a second copy at once ("database is locked") and lets
  go when the process is killed (`copies/guard.cjs`, on bare SQLite, not wired into the kernel). It gives "the older
  copy wins". Kalfa's journal has "the newer wins", and that would still be owned work.

### 2. Changed code under stored messages (`tests/stored-inbox.test.ts`)

A message is accepted, the app stops, and a new version starts.

| Change | What happens to the accepted message |
| --- | --- |
| The payload gained a field | Stored reply `MalformedMessage`, marked as handled |
| The input was renamed | Stored reply `TypeError: Cannot read properties of undefined (reading 'errorSchema')`, marked as handled |
| The program was missing longer than the limit (1 minute by default) | Stored reply `Entity type 'Box' not registered`, marked as handled |
| Only the reply's shape changed | The step stays once, but a resend dies instead of getting its answer |

In the first three the message never runs, also after the old code is back, and in the first the same key answers with
the failure from then on. In the first two nothing is logged at warning level or above. The code is
`cluster/internal/entityManager.ts:1077-1091` and `cluster/Sharding.ts:902-909`.

**Watch shows what this costs.** Its timer is one stored message that sends the next one. One start of the app without
Watch, longer than the limit, and Watch is dead for good. `start` does not help, since the state still says it runs.

### 3. Waiting inside a step (`tests/asks.test.ts`)

- **A step that asks another program and waits hangs**, and a save to an unrelated Notes hangs with it. The question is
  stored inside the open transaction, so the other program cannot see it until the asker ends.
- **A missing receiver blocks every program**, not only its sender as the builder reports.
- **A workflow `Activity` awaited in a step hangs** for the same reason.
- **While any step waits, a new input is not in the inbox.** The row is not on disk until the step ends.

### 4. One bad stored value (`tests/retention-and-life.test.ts`)

A state that no longer decodes makes the step run again and again, its host call with it: 6 runs in the first seconds,
3 more after a restart with nothing sent. Every other input of that process waits behind it. The builder saw later
messages served only because their caller had given up, which cancelled the bad step.

### 5. Libraries (`tests/libraries.test.ts`)

- **Undo loses later work.** It puts back a whole old value, so a write by an untracked step in between is gone.
- **Undo undoes an evolution.** After a list became a map, undo brought the list back and the program could no longer
  read its state.
- **Undo is heavy.** 300 notes take 20 KB. Undo's stack for them takes 2.1 MB, rewritten at each save, and a save went
  from 8 to 19 ms.

### 6. A forgotten line (`types.ts`, `tests/forgot.test.ts`)

A program without `Persisted`, `WithTransaction` and `primaryKey` compiles and can be connected. Then one key is two
steps, and an event sent to it is lost: the save succeeds, the receiver never runs, nothing is logged.

## `Activity`: does it bring the second durable model back?

**Yes, and for a single host call it buys nothing a plain Entity does not give.** Since an `Activity` cannot be awaited in
a step, the only shape that works is: the step starts it and ends, and the answer comes back as a new input. I built
that with a workflow, and again with a ten-line Entity that has no transaction (`activity/ask.ts`). Every second
storage call was a kill point.

| Shape | Storage calls | Kills | Host asked twice | Of those, after it had answered | Wrong end state |
| --- | ---: | ---: | ---: | ---: | ---: |
| Inside the step | 42 | 21 | 4 | 4 | 0 |
| Plain Entity | 70 | 35 | 9 | 4 | 0 |
| Workflow with `Activity` | 85 | 43 | 7 | 2 | 0 |

- Do not rank the shapes by these counts. The point is that **both outside shapes keep a window** between the host's
  answer and its record. Only a key given to the host closes it.
- **What the workflow adds:** a second engine, two more kinds of stored message (`run`, `activity`), another stored copy
  of the answer, its own naming rules for change, and rows upstream says not to clean up with `MessageRetention`
  (`cluster/MessageRetention.ts:50`). Kalfa's state shows none of it. That is the thing 0004 warned about.
- **What it does buy:** a job with several host calls keeps the finished ones. The plain Entity would repeat them, or
  need one message per call. I did not test this.
- **The shape that works is the one 0004 already describes:** a bounded piece of work whose answer comes back as a
  message.

## The stranger's library: an audit trail (`stranger.ts`)

It keeps who asked, when, which states changed and how the step ended. It is 18 lines, uses only `state` and `observe`,
and needed no private import. Alone it works.

**It does not compose with Undo.** `observe` starts a new list and never passes the writes on to an outer one
(`kernel.ts:70`):

- audit inside undo: undo records nothing, and `undo` says `NothingToUndo`,
- undo inside audit: the trail says the step changed only `undo/stacks`.

Neither gives an error. **This is a shallow bug:** the inner `observe` should also add its writes to the outer list. I did
not apply it. What the surface lacks beyond that:

- a write that survives the step's failure, for audit and for limits on failed attempts,
- who sent the input, which I had to pass in as text.

## The four patterns to look for

| Pattern | Here |
| --- | --- |
| 1. Same name, same schema, one shared state | **Yes.** The builder's own T8 shows it. I add the slash case. |
| 2. Old code drops what it does not know at its next write | **Yes.** The builder's T7 (e) shows it, and its test is sound. |
| 3. Undo and state that only counts up | **Yes.** The builder hit it with the event counter and worked around it by hand. |
| 4. Outside work in a step is repeated | **Yes**, on a kill, on every retry, and in a second copy. |

## What a one-laptop user drags in

| | Measured on this box |
| --- | --- |
| Load the code, then the first reply | 490 ms, then 205 to 230 ms |
| Storage calls for one save | 23 with the default poll |
| Idle, default poll (10 s) | 3 storage calls and 130 ms of processor time in 10 s |
| Idle, the tests' poll (100 ms) | 297 storage calls and 200 ms of processor time in 10 s |
| Memory | about 120 MB |
| Tables | 4, and 6 with SQL runner storage |
| Growth | every input and reply is kept for good: 600 inputs left 600 rows each and 3.1 MB of replies |

The machine cost is fine. **The cost is what they must understand when something goes wrong.** To explain the failures
above, a user needs shards, runner addresses, machine ids, the lock's time limit, the registration limit, the poll,
reply retention, entity sleep, and that a step is a database transaction. None of these words is in the prototype's
README as something to know. What they see is a hang, or one `Defect in entity, restarting` line.

The builder's tests all set the poll to 100 ms. The kernel leaves the default at 10 s, so the timing seen in tests is
not what a user of `layer({ filename })` gets.

## Reading it as a newcomer

What confused me most:

1. **Which process a state belongs to.** `notes.get` names no process. It reads a hidden address, and `inProcess` is a
   cast that hides this from the types.
2. **The word `key`.** It is a payload field, the message's identity, and what a connection adds. A connection writes
   over an event's own field named `key` (`kernel.ts:154`, read, not run).
3. **What runs when.** `say` looks like a call and is a stored message. Asking another program looks the same and hangs.

**The mistake I came closest to:** `yield* other.ask(...)` inside a step. It is the most natural line in the model, it
type checks, and it stops the whole laptop.

## What should survive, and what should not

- **Keep: the reply row inside the step's transaction.** One unique row for each input, committed with the state and the
  outgoing messages. It held against every kill and against a second copy. Kalfa can own that in one table.
- **Drop: upstream's inbox as the place where Kalfa's messages live.** Kalfa cannot shape it, and it answers a message
  it cannot read by writing a failure over it.

**What would change my mind on 0004:** a way to make upstream leave an unreadable message alone, and a host call kept out
of the transaction by the model itself and not by each author's care.

## What this cannot tell us

- **Other databases.** Postgres has several connections, which may ease the freeze. Only SQLite ran.
- **How often two copies meet in real use.** My copies send in the same milliseconds on purpose. Lost messages varied
  from 1 to 5 of 500, so the first test in `copies.test.ts` could pass a clean run by luck and go red.
- **Power loss or a torn write.** A SIGKILL keeps what the operating system already holds.
- **Workflows beyond one host call:** several activities, a changed activity name in flight, or cleaning up after one.
- **Long histories.** I stopped at 300 notes.
- **Whether upstream would call these bugs.** The id collision comes from a setup its docs call single-process use.
- **The time figures** come from one shared box with four processors, some while other tests ran.
- **Whether the retired `Workflow` trial failed for the same reasons.** I read the decision, not the trial.
