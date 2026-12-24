# What the first two rounds showed, for the builders of a candidate

Chief 2 wrote this at 23:10 UTC, while the second round was still running. It is a summary, so check anything you
lean on against its source. Each line names where it comes from. "Builder" means a first-round prototype's own report,
`lab/contenders/<name>/REPORT.md`. "Checker" means an independent second opinion, `lab/redteam/<name>/REPORT.md`.
Checkers that had not handed in when this was written are on branches `claude/lab-s-<name>`; fetch them as you go.
Three wider studies are on `claude/lab-x-atlas` (all models side by side), `claude/lab-x-reading` (an Effect author's
rewrite) and `claude/lab-x-change` (can a weaker agent change Notes in each model). Today's product on the same bench is
on `claude/lab-x-today`.

## What every builder arrived at, alone

1. **A state is a name, a schema and a first value.** It is read and written with free functions
   (`State.get(state)`, `State.update(state, f)`), as upstream does with `Ref` (`lab/upstream/idioms/REPORT.md`).
2. **A library's instance is named by its caller:** `Sequence.make("notes/ids")`.
3. **A step is one input handled all or nothing, saved as one record:** the input's id, the write set, the events.
   Builders tx, eventlog, sql, service, atom and ideal each got there. Cluster and workflow lean on upstream's SQL
   transaction for the same thing.
4. **Outside work inside a step repeats after a kill.** The models that close this make the outside call a step of
   its own and bring the answer back as a new input (builders sql, eventlog; upstream `effect/ui` `Command` does the
   same for a different reason).

## What Effect gave and did not give

| Upstream piece | What it gave | Source |
| --- | --- | --- |
| `Effect.tx`, `TxRef` | A readable write set, rollback, `txRetry`. No commit hook, no savepoint. The checker swapped it for a plain draft map under the same lock: the builder's programs ran unchanged, and of 23 hard scenarios the tx kernel broke 21 and the plain buffer 11 | `lab/upstream/tx/REPORT.md`, checker tx |
| `effect/cluster` `Entity` with `Persisted` and `WithTransaction` | The step, on one SQL connection. No state. A slow step stops every process on that file | `lab/upstream/durable/REPORT.md`, builder cluster |
| `effect/workflow` | One short workflow for each input works. One workflow looping over signals replays everything | builder workflow |
| `effect/eventlog` | Not usable as a fold: it is a sync engine | builder eventlog |
| `effect/reactivity` `Atom` | Names, families, read-only views. Six defaults that are wrong for saved state on a server | builder atom, checker atom |
| `effect/persistence` `KeyValueStore` | A place to put a record. No "write only if absent", so no fence. Its file layer empties a file before it writes: a real `SIGKILL` left processes that never open again | checkers atom and tx |
| `Schema`, `JsonPatch`, `Semaphore`, `Layer`, `Context`, `Clock`, `Schedule`, `Stream` | Everything else. All stable | builder ideal |
| `effect/ui` `Component` (experimental, 4.2) | The Elm shape as an upstream value: schemas for model, messages, events, a pure `update`, outside work as data. A reader has Notes and Watch running in upstream's test harness with no view | `claude/lab-x-reading`, `lab/findings/reading/probes/` |

## Problems that no first-round prototype solved

1. **Two libraries pick one state name and share the state in silence.** Checker tx found it inside one careful
   program: a state for each key at `words` with key `next`, and `Sequence.make("words")`, are both `words/next`.
   Checker atom: with a clash, the first one touched decides how the key is read.
2. **Old code reads newer data and drops what it does not know at its next write.** No error. The saved-state page
   says "fail loudly, never drop data". Ideal's `NewerData` refusal by a program version is the one working answer so
   far, and it needs the author to remember to raise a number.
3. **Undo breaks state that must only go forward:** a sequence, an event counter, a timer's due time. Checker atom:
   undo of a tracked tick puts the old due time back and the timer then spins without end. Every builder patched it
   with a "keep this out" list that the program's author writes by hand.
4. **Nothing in the types keeps outside work out of a step.**
5. **A rename is the worst mistake to make:** the renamed state is new and empty, with no error (builder ideal), and
   a failed first step after a rename made the new version forget everything (checker tx, finding 1).

## What the checkers added

- **Nothing stops a second live copy of a process.** A tick waits for its host, the process restarts, the new copy
  answers, the old one wakes and writes over it. Two real Node processes on one SQLite file confirmed 80 saves and 24
  were gone. The fence has to come from the store: a write that fails when that step's place is taken.
- **A fiber left over from a step can write after the step is over,** and it compiles. Memory then runs ahead of the
  disk, and a connection that saves the higher event number makes a receiver skip a real event after a restart.
- **A caught failure inside a step keeps its half-done writes,** since nothing gives a savepoint.
- **Whole-value write sets fill a disk.** With Undo, the log grew with the cube of the number of saves: 150 saves, 77
  MB. Ideal's JSON patches cut this, and each save still encodes and diffs the whole list.
- **Events must stay readable for ever.** Rename one event and the process's whole stream dies at the first old
  record. No builder tested events under evolution.
- **One event a receiver cannot take ends a connection for good,** and nothing reports it.
- **Undo restores values, not changes:** it also wipes what a later, untracked step wrote to the same state. The
  benchmark does not settle which is right.
- **The benchmark's own Brief is easy to get wrong:** two builders kept a search's result as "the full list".

## Choices the builders split on

| Choice | Positions |
| --- | --- |
| How a handler says events | It returns them (ideal: a forgotten `return` does not compile). It calls `say` mid-handler (tx, service, today's product) |
| Declaration and implementation | One piece (ideal). Two pieces, so a sender imports the protocol without the code (upstream does this in seven modules; R3's first rule) |
| How a library sees a step | The write set is a value in history that any library may read (ideal `Step.history`). A wrapper around the step (service `around: undo.track`). Database triggers (sql) |
| Where states are declared | Found when first used (most). Listed by the program up front, which lets the kernel see a clash, a rename and a newer version before the first step |
| What runs the step | Kalfa's own small journal. Upstream cluster on SQL. The product's `@demlik/tea` engine |
| The shape of a program | A record of handlers over named states. One model with a pure `update` (the Elm shape, upstream `Component`) |

## What this page cannot tell you

The second opinions on cluster, workflow, eventlog, sql, service and ideal were not in when it was written. Nothing
here has been measured on a store other than files and SQLite. Sizes and timings are each builder's own count.
