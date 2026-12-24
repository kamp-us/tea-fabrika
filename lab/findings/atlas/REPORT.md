# The atlas: eight prototypes, one page

24 December. Branch `claude/lab-x-atlas`. Commands are in [`README.md`](./README.md). I built none of the eight.
Prototype paths are under `lab/contenders/`. "Second opinion" means the report on the branch `claude/lab-s-<name>`, under
`lab/redteam/<name>/`. "Reading study" is `lab/findings/reading/REPORT.md` on `claude/lab-x-reading`.

How each thing is known: **ran** (I ran it, the file is named), **builder** (their report, whose tests I reran),
**second** (a second opinion, which I read and did not rerun), **read** (I read the code). What I only believe says so.

## The answer

1. **All eight reproduce.** 272 tests pass, eight type checks are clean, nothing needed the builder's machine. (ran)
2. **They agree on the step, whatever engine is under it.** One input is one step, and one step is one atomic write that
   holds the state, the events and the message's id. That core survived every kill the second opinions tried on one copy
   of a program over an atomic store.
3. **They fail in the same places, and none of those is the step.** Old code drops a new field in silence in 8 of 8.
   Two libraries with one state name share it in silence in 7 of 8. Undo goes wrong beside a timer, a limiter or a
   rename in most. One bad tick can end the timer in 5 of 8. (ran, ran, second, second)
4. **What Effect can own:** schemas and defaults for a changed shape, typed errors and host needs, services and layers,
   clocks, scopes, SQL transactions, and the shape of a declaration. **What Kalfa must own:** a named saved state, the
   step's one record and its inbox, the check of saved names and shapes at the start, a step's changes as a value,
   and connections. Upstream has no module for the first, and its two engines cost more than they save here.
5. **The closest kernel is "ideal".** I changed a copy of it by what the evidence asks for. It passes the shared suite with
   kills before and after storage calls, and it is the only one of the nine that keeps a new field, refuses a shared
   name before it starts, and finishes an input nobody sends again. It is a proposal, in [part 8](#8-a-candidate).

How sure: high on 1 to 3. Fairly sure of 4. On 5, high that it runs, medium that it is the right base: I picked it
after seeing everyone's failures, and nobody has attacked my copy yet.

## 1. Reproduction

Two at a time on a box with 4 cores, each with its README's own commands (`reproduce.sh`, raw output in `results/`).

| | Tests | Seconds | Type check |
| --- | ---: | ---: | --- |
| tx | 43 pass | 12.9 | clean |
| cluster | 22 pass | 59.0 | clean |
| workflow | 32 pass | 50.7 | clean |
| eventlog | 36 pass | 2.8 | clean |
| sql | 33 pass | 11.2 | clean |
| service | 31 pass | 2.5 | clean |
| atom | 34 pass | 1.9 | clean |
| ideal | 41 pass | 3.5 | clean |

- cluster and workflow set a 100 ms poll in their tests. Upstream's default is 10 s, so a user would see other times.
- Running ideal's tests rewrites a tracked file, `ideal/test/FACTS.txt`.

## 2. The twelve questions

One set of words. **holds**. **if**: holds under a condition, named below. **blocks**: works, and everything waits.
**breaks**: a run shows it failing. An arrow is the builder's verdict, then the second opinion's. No arrow: both agree.

| | tx | cluster | workflow | eventlog | sql | service | atom | ideal |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **T1** all or nothing | holds → if | holds | holds | holds → if | holds → if | holds → if | holds → breaks | holds → if |
| **T2** a kill at any point | holds → if | holds → if | holds | holds | holds | holds → if | holds → if | holds → if |
| **T3** interruption | holds → if | if | holds | holds | holds → breaks | holds | holds | holds |
| **T4** at once | if → breaks | if → breaks | holds → breaks | holds | holds → breaks | holds → breaks | if → breaks | holds → if |
| **T5** restart in a host call | if | if | if | if | if | if | if | if |
| **T6** same message twice | holds → if | holds → if | holds → if | holds | holds → if | holds → if | if | holds → if |
| **T7a** a new field | holds | holds | holds | holds | holds | holds | holds | holds |
| **T7b** a rename, declared | holds → breaks | breaks | breaks | holds | holds | holds → if | holds → if | holds → if |
| **T7b** a rename, forgotten | breaks | breaks | breaks | breaks | breaks | breaks | breaks | breaks |
| **T7c** a new shape | holds | holds | holds | holds → if | holds | holds | holds → if | holds |
| **T7e** old code, newer data | breaks | breaks | breaks | breaks | breaks | breaks | breaks | breaks |
| **T8** names | if | if | if | if → breaks | if → breaks | if → breaks | if | if → breaks |
| **T9** undo | holds → breaks | holds → if | holds → if | holds → breaks | if → breaks | if → breaks | holds → breaks | if → breaks |
| **T10** types | if | holds → if | if | holds → if | if → breaks | holds → if | if | holds → if |
| **T11** a slow step | blocks | breaks | if → breaks | holds → breaks | holds → if | blocks | blocks | blocks |
| **T12** time | holds | holds → if | holds → breaks | holds → breaks | holds → breaks | holds → if | holds → if | holds |
| **Law 1** a stop is no stop | holds | holds → if | holds → if | holds | holds | holds | holds | holds → if |
| **Law 2** outside work once | if | if | if | if | if | if | if | if |

T7e is my verdict for all eight: the builders of service, sql, ideal and eventlog marked it as holding with a version or migration number,
and it breaks when the author forgets to raise it (ran, `probes/across.test.ts`). The forgotten rename in sql means a
cell. For a table a missing migration is loud.

**What each "if" and "breaks" hides.** Second opinion unless marked.

- **T1.** tx: a part that fails and is caught keeps its half-done writes. eventlog: a fold that uses `push` leaks a failed
  step. sql: a handler can run `COMMIT`. service: a wrapper that retries keeps the failed tries' writes. atom: a value
  its schema refuses is skipped and the step still commits (shallow). ideal: a `mutable` schema can be changed in place.
- **T2.** tx and atom: on upstream's file store a kill leaves a torn file, SQLite is fine. cluster and service: one copy only.
  ideal: the step holds, a connection can lose an event when a store's answer is lost.
- **T3.** tx: a fiber left behind goes on writing. cluster: a stuck step holds the shutdown for 30 s (builder), and a caller
  that gives up cancels a step waiting for a retry. sql: a handler that interrupts itself blocks its file (shallow).
- **T4.** Mostly two live copies, see [part 5](#two-live-copies). workflow: two inputs with two steps each lose updates.
- **T5 and law 2.** The same in all eight. A host's answer is safe once it is recorded, and between the answer and the
  record the host is asked again. What differs is whether a record is offered: `Step.once` (service, ideal), `Activity`
  (workflow), `Ask` (sql), an event (eventlog). tx, cluster and atom have none. In ideal it does nothing for a message
  from a connection. Only a key given to the outside system closes the window, and nobody built that.
- **T6.** tx: a connection started twice delivers twice. cluster: until upstream's cleanup deletes the reply. workflow:
  process `a/b` with id `c` and process `a` with id `b/c` are one input. sql, ideal: a second message with a used id is
  dropped and gets the first one's answer. service: one event wired to two inputs reaches one. atom: an id must be given.
- **T7b.** cluster and workflow have no word for it (builder). tx: an upgrade whose first step fails can lose the old value.
  service, ideal, atom: undo after a rename is wrong.
- **T9.** Right alone in all eight, wrong in company in most: a timer, a limiter, a renamed state, a second copy of Undo.
- **T10.** In every model some costly mistake compiles. Worst: a cluster program without its three annotations is not
  durable, and nothing says so. In sql a library that is used and not listed compiles.
- **T11.** cluster and workflow: one waiting step freezes every program on the file. eventlog: a slow scan that ends late
  tells old news as new. sql: other inputs run, and the answer meets a state that moved on.
- **T12.** cluster, workflow, sql, service, atom: one failed tick can end the timer, in some for good. eventlog: undo stops it.
- **Law 1.** workflow: broken by a read between two steps, with no crash. cluster: for unchanged code. ideal: undo after a
  rename differs before and after a restart (shallow).

### The shared suite

From the second opinions, each with its own adapter: all eight pass C1 to C6 once two **program** faults are set aside.
Both faults come back, which makes them worth a word:

- **Brief takes a search for the full list** in six of eight. `found` is
  one event for two meanings. service and ideal guard it with `text === ""`.
- **Watch forgets a path that leaves its list**, and tells it again when it comes back (ideal, cluster).

## 3. Sizes and names

Code lines without comments and blanks, counted by `size.mjs`. "Same" is after one formatter laid all of them out alike.
Trust that column between models. Notes, Watch and Brief are "same" too.

| | Kernel, as written | Kernel, same | Undo | Sequence | Notes | Watch | Brief |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| tx | 367 | 367 | 47 | 6 | 41 | 42 | 28 |
| cluster | 147 | 157 | 56 | 6 | 65 | 63 | 43 |
| workflow | 223 | 238 | 72 | 6 | 50, +29 for undo | 56 | 45 |
| eventlog, with its store | 398 | 315 | 55 | 12 | 36 | 41 | 28 |
| sql | 377 | 378 | 92 | 23 | 44 | 47 | 43 |
| service, with its store | 792 | 780 | 53 | 6 | 53 | 33 | 32 |
| atom | 222 | 224 | 79 | 6 | 38, no undo | 38 | 38 |
| ideal, with its store | 557 | 595 | 53 | 10 | 50 | 36 | 40 |
| *candidate, with its store* | *687* | *756* | *52* | *5* | *44* | *40* | *29* |

**Do not rank by the kernel column.** The small ones are small partly because of what they leave out. The second opinion
on ideal took it from 523 to 765 lines by closing holes. cluster's 157 lines stand on Sharding, Entity and SQL storage.

### Owned names

Every public name an author must learn that Effect does not teach. From the builders' lists, checked against each
kernel's exports and its Notes.

| | To write Notes | Beyond that |
| --- | --- | --- |
| **tx** | `Cell.make` `get` `update`, `Program.make` `input`, `Process.say` | `Cell.at` `source` `readonly` `ref` `set` `modify` `changes` `restore`; `Process.open` `transact` `send` `receive` `events` `eventsFrom` `Current`; `background`; `Connection.run`; the error `Broken` |
| **cluster** | `state` (`.get .set .update`), `event` (`.say`), `inProcess`, and the rule "`key` is the message id". **Upstream words needed too:** `Entity.make` `toLayer` `of`, `Rpc.make`, `primaryKey`, `Persisted`, `WithTransaction` | `observe` `restore` `Reads` `Writes` `connect` `connections` `layer`. Upstream: `client`, `DeliverAt`, `CurrentAddress` |
| **workflow** | `program` (`toLayer`, `say`), `state`, `step`, `view`, and the rules of replay: unique step names, nothing that matters between steps | `send` `post` `connect` `engine` `Store` `Process` `Step` `Writing`. Upstream: `Activity`, `DurableClock` |
| **eventlog** | `event`, `fold` (`.on`), `read`, `emit`, `step`, `program` | `foldCommits` `whole` `Retracted` `Restored` `transact` `stateAt` `was` `version` `gather` `decide`; `Journal` `spawn` `send` `query` `connect`; `Stale` `FoldFailed` `BadInput` `TooNew` |
| **sql** | `Program.make` `event` `input`, `migrations`, `uses`, `say`. **And SQL** | `Cell` `Ask` `Step` `Library` (`opened`, `background`); `Process.open` `send` `query` `settled`; `Connection.make` `deliver`; `StepFailed` `OpenFailed`; five public tables |
| **service** | `State.make`, a state is yieldable, `.update` `.set`, `Program.make` `implement`, `around`, `program.say` | `State.family` `.modify` `.clear` `Write`; `version` `older` `formerly` `retired`; `Step.changes` `restore` `input` `once`; `background`, `Process.make` `Self` `post`, `call` `send` `read` `events` `down`; `Connection.make`; `Store` and its layers; `Down` `Refused` `WrongProgram` `Corrupt` `Newer` `Unreadable` `Duplicate` |
| **atom** | `Program.make` `input` `say`. **Upstream:** `Atom.make` `serializable` `get` `update`, and the rule "only a keyed atom is saved" | `open` `connect`, a process's `step` `send` `get` `changes` `events`; `StateUnreadable` |
| **ideal** | `State.make` `get` `set` `update`, `Program.make` `input`, `says` | `State.modify` `family` `renamedFrom`; `version`; `Process.make` `connect` `send` `query` `deliver` `history` `commits` `position`; `Step.history` `revert` `reapply` `once` `Reads` `Writes`; `Commit` `Write` `Journal`; `StateError` `InvalidInput` `NewerData` `JournalError` |

Read it this way: cluster, workflow and atom own few names and ask for many upstream ones, marked unstable, that carry
an engine's rules with them. The owned list is short and the lesson is long.

## 4. The vocabulary, word by word

Precedents are lines in Effect 4.2.2, from the idioms study (`lab/upstream/idioms/REPORT.md`) and the reading study.

### A saved state

```ts
Cell.make("notes", { schema: Schema.Array(Note), initial: [] })                       // tx
state("notes", { schema: Schema.Array(Note), defaultValue: () => [] })                // cluster
state("notes", Schema.Array(Note), () => [])                                          // workflow
fold("notes/active", []).on(Saved, (notes, note) => [...notes, note])                 // eventlog: computed, never saved
sql`CREATE TABLE note (id INTEGER PRIMARY KEY, ...)`   Cell.make("told", codec, { initial })   // sql: rows, and cells
State.make("notes", { schema: Schema.Array(Note), defaultValue: () => [] })           // service
Atom.make([]).pipe(Atom.serializable({ key: "notes", schema: Schema.Array(Note) }))   // atom
State.make("notes", { schema: Schema.Array(Note), initial: [] })                      // ideal
```

Precedent: `Atom.kvs({ key, schema, defaultValue })` (`reactivity/Atom.ts:2844`), `Context.Reference(key, { defaultValue })`.
So: **`State.make(name, { schema, defaultValue })`**. Seven of eight have this shape somewhere. Even sql grew cells.

### Reading and writing it

| | Read | Write |
| --- | --- | --- |
| tx, ideal | `State.get(notes)` | `State.update(notes, f)`, also `set`, `modify` |
| cluster, workflow | `notes.get` | `notes.update(f)` |
| service | `yield* notes` | `notes.update(f)` |
| atom | `Atom.get(notes)` | `Atom.update(notes, f)` |
| eventlog | `read(active)` | no write: `emit(Saved(note))` |
| sql | a query | a statement |

Precedent: free functions, cell first (`Ref`, `TxRef`, `Atom`). Version 4 took yieldable cells away on purpose. So:
**`State.get`, `set`, `update`, `modify`**.

### One state for each key

`Cell.at(told, path)` (tx), `State.family("watch/told", options)` (service, ideal), `Atom.family((path) => ...)` (atom), a row
(sql), one record under one name (cluster, workflow, eventlog). Precedent: `Atom.family` (`reactivity/Atom.ts:1604`). So:
**`State.family`**. What nobody has: listing the keys, so a growing list still lives in one value.

### A read-only view

tx, service, ideal: `Effect.map(State.get(notes), f)`, and writing needs a service the view lacks. atom: `Atom.make((get) => ...)`,
a value that a page can subscribe to. workflow: `view(...)`, a second kind of step, and it can write through `Store` (second).
eventlog: every state is one. So: **no new word**, a plain Effect. For pages, atom's derived atoms over committed state are
the best of the eight.

### An event, and saying it

```ts
Process.say(Saved, { note })                    // tx: any schema, declared nowhere
saved.say(note)                                 // cluster: a loose value
Notes.say("saved", note)                        // workflow, service: checked against the declaration
emit(Saved({ id, text }))                       // eventlog
say(Saved, { note })                            // sql
Program.say(Saved.make({ note }))               // atom: a union is declared and not checked
return new Saved({ note })                      // ideal: declared in `says`, and forgetting it does not compile
```

**`say` in 6 of 8 is not a vote.** The SPEC all eight read says "says". Upstream's word is `emit` (`ui/Component.ts:1002`, found by
the reading study), eventlog chose it, and today's product uses it. I would take **`emit`**.
Returning has one fact on its side: with the line for `archived` deleted, four `say` prototypes still compile, and ideal
gives two type errors (second opinion on ideal). Saying has one on its side: a library can speak from the middle.

### An input, a program, a process

| | Input | Program | Handlers | Process |
| --- | --- | --- | --- | --- |
| tx | `Program.input(schema, f)` | `Program.make(name, { inputs })` | in place | `Process.open(Notes, id)` |
| cluster | `Rpc.make(name, { payload })` | `Entity.make(name, rpcs)` | `Notes.toLayer(...)` | an entity id |
| workflow | a schema | `program(name, { inputs, events })` | `Notes.toLayer(...)` | an id at `send` |
| eventlog | `step(schema, f)` | `program(name, steps)` | in place | `spawn(Notes, id)` |
| sql | `Program.input(schema, function* )` | `Program.make(name, { migrations, uses, inputs })` | in place | `Process.open(Notes, { filename })` |
| service | a schema | `Program.make(name, { inputs, events })` | `Program.implement(Notes, ...)` | `Process.make(NotesLive, id)` |
| atom | `Program.input(schema, f)` | `Program.make(name, { events, inputs })` | in place | `Process.open(Notes, id)` |
| ideal | `Program.input({ payload, says }, function* )` | `Program.make(name, inputs)` | in place | `Process.make(Notes, { id })` |

Precedent: seven upstream modules declare first and implement later with `toLayer` (`cluster/Entity.ts:143`), and
`Component.define` puts messages and events on one value. The words `Program.make` and `payload` are settled. Where the
handlers go is a real choice, in part 6.

### A connection

`Connection.run({ from, event: "found", to, input: "heard" })` (tx), `connect({ from, event, to, input })` (cluster, eventlog),
a `Layer` (workflow), `Connection.make({...})` (sql, service), `connect(notes, "found", brief, "heard")` (atom),
`connect(notes, brief, { found: "heard" })` (ideal). Nearest precedent: `onEmit` in `effect/ui`. The word is settled. What it
does with a refused message is not: no prototype lets a person say.

### Outside work that must not repeat

`Step.once("scan", schema, effect)` (service, ideal), `Activity.make({ name, success, execute })` (workflow, upstream's own),
`Ask.make(name, { request, answer, run })` with the answer as a new input (sql), `gather` then `decide` (eventlog).
Precedent: `Activity`, with an `idempotencyKey`. So: a name, a schema and the effect. Every form leaves an author free to
forget it.

### Time

All eight save a due time or a stored message, and turn missed ticks into one. As a library: `Every.make` (sql, service, atom).
A state plus a loop heals after a bad tick, a chain in which each tick starts the next one does not (cluster, workflow).
So: **a saved due time and a poll**. No kernel word is needed.

### A library's instance, and how a library sees another's writes

`Sequence.make("note-ids")` in all eight: the caller names it. The seam that Undo uses is the most different thing here:

| | How Undo learns of a step's writes | How it takes them back |
| --- | --- | --- |
| tx | `undo.tracked` around each handler, `Cell.changes` | `Cell.restore(name, before)` |
| cluster | `undo.tracked`, `observe(step)` | `restore(name, before)` |
| workflow | a `Layer` that wraps `Store` | `Store.set` with the old text |
| eventlog | a fold over commits | `emit(Retracted({ seq }))` |
| sql | triggers on listed tables | rows put back |
| service | `around: undo.track`, `Step.changes` | `Step.restore` |
| atom | a wrapper around each handler | the old value |
| ideal | reads `Step.history` afterwards | `Step.revert(write)` |

No precedent upstream. So: **a finished step as a value**, which a library reads and nobody wires.

### A version, and a rename

| | A newer version | A new name |
| --- | --- | --- |
| tx | none | `from: [Cell.source(old, migrate)]` |
| cluster, workflow | none | none, a hand-written step or SQL |
| eventlog | `program(name, steps, { version })` | `event(name, schema, { was: ["notes/saved"] })` |
| sql | the migration number | a migration. For a cell: none |
| service | `version: 2, older: { 1: codec }` on a state | `formerly: ["notes"]`, `retired: [...]` |
| atom | none | a new atom that starts from the old one |
| ideal | `version` on the program | `renamedFrom: ["notes"]` |

A new field is `Schema.withDecodingDefault` in all. Upstream has no idiom for the rest. So: **`renamedFrom`** and **`retired`**, words
that say what happened.

## 5. Speed, and what the same small programs did

### Speed

Median of three, one at a time, SQLite, an input that adds one to a counter and says an event (`speed.mjs`).

| ms | Cold start to first answer | 1,000 inputs | The same in memory | Restart after 10,000 | On disk |
| --- | ---: | ---: | ---: | ---: | ---: |
| tx | 305 | 750 | 145 | **6,369** | **379 MB** |
| cluster | 901 | 3,297 | none | 238 | 4.7 MB |
| workflow | 648 | 7,302 | none | 92 | 15.7 MB |
| eventlog | 284 | 384 | 32 | 52 | 1.3 MB |
| sql | 420 | 1,245 | none | 26 | 0.7 MB |
| service | 361 | 1,453 | 159 | 187 | 2.9 MB |
| atom | 429 | 614 | 51 | 207 | 1.4 MB |
| ideal | 334 | 663 | 98 | 157 | 2.8 MB |
| *candidate* | *343* | *1,026* | *131* | *220* | *3.8 MB* |

- **What dominated.** For the small kernels, the store: 5 to 12 times the cost of memory. For cluster and workflow, the
  engine: many statements for each input. At a restart, reading the log. For tx, one saved list of every message id ever
  taken, written again in each step (shallow).
- The candidate writes an input down before it runs it, so it writes twice. That is the price of not losing one.
- service and tx have no SQL store of their own shape. I gave service a small one (`uniform/stores.ts`), tx uses upstream's.

**The builders' own Notes, with a list that grows** (`notes-child.ts`): ms for one save, size on disk.

| | At 100 saves | At 200 | At 400 | At 800 |
| --- | --- | --- | --- | --- |
| tx | 4.7 ms, 24 MB | 25 ms, 165 MB | 100 ms, 1,300 MB | stopped |
| service | 9.3 ms, 23 MB | 43 ms, 148 MB | 114 ms, 760 MB | stopped |
| workflow | 13 ms, 6 MB | 24 ms, 11 MB | 71 ms, 34 MB | stopped |
| cluster | 6.4 ms, 5 MB | 12 ms, 8 MB | 22 ms, 11 MB | stopped |
| atom, no undo | 0.9 ms, 2 MB | 0.9 ms, 4 MB | 1.2 ms, 8 MB | 2.0 ms, 22 MB |
| ideal | 1.8 ms, 1 MB | 1.6 ms, 2 MB | 2.2 ms, 4 MB | 3.1 ms, 4 MB |
| sql | 1.6 ms | 1.3 ms | 1.2 ms | 1.1 ms, 4 MB |
| eventlog | 0.6 ms, 0.9 MB | 0.3 ms, 2 MB | 0.5 ms, 3 MB | 0.2 ms, 4 MB |

**This is the largest practical difference I measured.** An undo that keeps whole values before and after inside a state
grows with the square of the list. Keeping what changed (a patch, an event, a row) does not. It is a property of that undo
design and not of the step.

### Seven small programs

The same code against each (`probes/across.test.ts`, 63 pass; `probes/show.mjs` prints them).

| | tx | cluster | workflow | eventlog | sql | service | atom | ideal | *candidate* |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Old code writes after new code | field lost | lost | lost | lost | lost | lost | lost | lost | *refused, field kept* |
| Two libraries, one name, one schema | shared | shared | shared | shared | shared | shared | shared | refused at first use | *refused before it starts* |
| The same, two schemas | loud | no answer | loud | loud | loud | loud | loud, reads its default first | loud | *refused before it starts* |
| A handler throws: the next input | runs | **no answer** | runs | runs | runs | **fails** | runs | runs | *runs* |
| Its message, once the bug is fixed | runs | runs | fails for good | runs | fails for good | runs | runs | runs | *runs* |
| A typed failure, sent again | runs again | recorded | recorded | runs again | recorded | recorded | runs again | runs again | *recorded* |
| Taken, then a crash, nobody resends | lost | done | done | lost | done | done | lost | lost | *done* |

### Two live copies

A frozen machine and its replacement, taking turns in one Node process on one store, four steps:

- **tx, atom: four "ok", three counted.** An acknowledged step is gone and nobody is told. The worst answer in this atlas.
- **eventlog, ideal, candidate: three "ok", one refused, three counted.** The stale copy hears a conflict.
- **cluster, workflow, sql, service: four "ok", four counted.**

With two operating system processes writing at once, that last group splits (second): service lost about one in four
answered messages on its file store, sql took 6 to 17 of 400 notes twice, cluster lost 1 to 5 of 500, workflow lost none.
So taking turns is the easy case, and only a conditional write in the store itself settles it.

## 6. Three lists

### Where they converge: read these as forced

1. One input, one step, one atomic write of state, events and message id. (8 of 8)
2. One writer at a time for each process. (8)
3. A state is found by an explicit name, never by position. (8, though the owner had ruled the other out)
4. A named value with a schema and a first value. (6 plainly, sql beside its tables, eventlog as a fold)
5. A library's instance is named by its caller. (8)
6. An event of an undone step stays said. (8)
7. An id counter stays out of undo. (all 7 whose Notes has undo, and the program's author has to say it in 6)
8. A timer is a saved time, and missed ticks become one. (8)
9. An event is saved with the step that said it and delivered later, under an id made from its place at the sender. (8)
10. A new field is a decoding default, a host need is a `Context.Service` in `R`. (8, and pure Effect)
11. Old code should be refused by newer data. Four built a guard, and in none is it on by itself.

Points 6, 8 and 9 are the strongest: the SPEC asked questions there and gave no answers.

### Where they split

**A. Who keeps an input that was taken: the receiver, or its sender?**
- *The receiver, first of all* (cluster, workflow, sql, service, today's product). A person closes the page and the work is
  still done. Nothing depends on a resend.
- *The sender* (tx, eventlog, atom, ideal). One write in place of two, and a connection already has the event in its own log.
- **The evidence settles it by source:** a connection's sender keeps it anyway, a person's page does not. The candidate stores an
  input with an id first, and leaves a connection's message where it is.

**B. What is a state?**
- *A value* (tx, cluster, workflow, service, atom, ideal). Any list or number, plain functions, one codec. Six builders arrived here.
- *A fold of events* (eventlog). A changed shape needs no migration, a list grows cheaply, and undo is one line. Against it:
  events must stay readable for ever, and changing a fold rewrites the past.
- *Rows* (sql). Flat cost at any size, 870 real kills with nothing wrong. Against it: types stop at a string, and undo needs triggers.
- **The evidence leans to a value**, as sql's own second opinion does: its programs got shorter with cells alone. It leaves one
  bill unpaid: a list of 5,000 notes costs 19 ms a save in ideal (second).

**C. How does a library reverse another library's writes?**
- *Wrap each step and keep the values* (tx, cluster, service, atom). No history is needed, and a depth limit bounds it.
- *Wrap the store* (workflow). No program changes at all, as Effect composes. But two such layers see each other.
- *Read the finished steps* (ideal, eventlog). Nothing to wire, small on disk, and audit and delivery read the same thing.
- **The evidence picks the third**, by growth and by the second opinions on service and workflow, which both name "the step's
  changes as a value" as the missing piece. Its price is a history that nobody may drop without asking.

**D. A slow host.**
- *Inside the step, and the process waits* (tx, service, atom, ideal, cluster). State cannot move under the answer.
- *Outside, with the answer as a new message* (sql, workflow, eventlog's `gather`). Others go on. Three of three told stale news or
  met a moved state.
- **No winner.** A default of waiting is safe, provided it blocks one process and not the file. A real program needs both.

**E. Declaration and handlers: together, or apart?**
- *Together* (tx, eventlog, sql, atom, ideal). One page, nothing repeated. Fewer lines.
- *Apart* (cluster, workflow, service). The upstream shape, and a listener can import the events without the code. In ideal,
  Brief loads Notes, Undo and Sequence to learn one event.
- **No run decides it.** A split is 36 lines over ideal's public surface (second). The reading study prefers apart. I would
  too for a program others listen to, and let a small one be one piece.

**F. A typed refusal: an answer, or a try?** Recorded in cluster, workflow, sql, service. Run again in the rest. Recording fits
"the same message twice is one step". But a bad build that refuses for a minute then loses that minute's messages for
good (second opinions on ideal and workflow). **A defect must never be recorded.** On refusals I hold my choice loosely.

### What only one of them found

- **ideal:** a write as a JSON Patch, and the commit as a value that undo, audit and delivery all read. The return that types check.
- **eventlog:** the library itself says what undo must not touch (`whole: true`). Taking a commit back as an event.
- **sql:** a request to the host as a saved row, whose answer is an input. A migration that fails leaves the file as it was.
- **service:** a version beside each value with `older` codecs, and `retired`. A tick and its time in one save.
- **atom:** derived states that a page can subscribe to, and two libraries that import nothing of Kalfa.
- **workflow:** a transaction is safe against a crash and not against a caught failure, so a step needs its own savepoint.
- **cluster:** upstream keeps state, reply and sends in one transaction with no owned code. A reused event counter ate events.
- **tx:** the step can be stored inside the transaction body, so memory and disk change together.

## 7. What every prototype leaves unsolved

The four from `lab/redteam/MISSION.md`:

1. **One name, one shared state: confirmed, 7 of 8.** ideal refuses, but only while the process lives: after a restart the second
   library reads the first one's value (second). *Cure:* a program lists its states, and is refused when it is made.
2. **Old code drops a new field: confirmed, 8 of 8**, wherever a state or an event carries a whole value. (eventlog keeps the field
   when each event says only what changed.) *Cure:* a decode option that
   exists upstream, `onExcessProperty: "error"` (`probes/excess.test.ts`). It names the field. It cannot see a changed
   meaning, and it also refuses code that dropped a field on purpose.
3. **Undo and counters: confirmed.** *Correction:* it is every housekeeping state, also a limiter's and a timer's. *Cure:* the state's
   owner says so once. Three of us reached that apart: the second opinion on ideal, the reading study, and I. The reading
   study adds a fair doubt: fresh agents did not make this mistake.
4. **Outside work repeated: confirmed, in all.** *Correction:* a step of its own does not avoid it, it narrows it. The window between
   the answer and its record stays.

**To add:**

5. **A forgotten rename is silent in 8 of 8**, and a person sees an empty list. The same list of states cures it: a saved name with
   no home stops the start.
6. **History has no end.** No prototype compacts. Each reader (undo, outbox, dedupe, audit) needs it for a different time.
7. **No one says what a refused message on a connection means.** Skipped in most, retried for ever in cluster.
8. **A poisoned input.** Four policies, two of them bad: it blocks the process (cluster) or stops it (service).
9. **An input or event waiting across an upgrade** becomes a stored failure (cluster, workflow, sql) or unreadable (atom, eventlog).
10. **A timer that dies of one bad tick**, see T12.
11. **Nothing makes an author record outside work.** A plain call compiles everywhere.
12. **Two inputs of one name:** where libraries spread their inputs, the last one wins in silence.
13. **Not tried by anyone:** links, supervision, a program that changes while it runs, more than one machine, a person's permission.
    This lab was about the step. Today's kernel does these things.

## 8. A candidate

**This is my proposal and not a finding.** It is in [`synthesis/`](./synthesis/) and it runs.

```ts
export const notes = State.make("notes", { schema: Schema.Array(Note), defaultValue: () => [] });
export const noteIds = Sequence.make("note-ids"); // a library's state, named by its caller

export const Notes = Program.make("notes", {
  states: [notes, noteIds],
  with: [Undo.library],
  inputs: {
    save: Program.input({ payload: { text: Text }, says: [Saved], description: "Save a note." }, function* ({ text }) {
      const note = new Note({ id: yield* Sequence.next(noteIds), text, archived: false });
      yield* State.update(notes, Array.append(note));
      yield* Program.say(new Saved({ note }));
    }),
    find: Program.input({ payload: { text: Schema.String }, says: [Found], description: "Find active notes that hold some text." }, function* ({ text }) {
      const active = (yield* State.get(notes)).filter((note) => !note.archived && note.text.includes(text));
      yield* Program.say(new Found({ text, notes: active }));
    }),
    archive: Program.input({ payload: { id: Schema.Int }, says: [Archived, Missing], description: "Put a note away." }, function* ({ id }) {
      const before = yield* State.get(notes);
      const note = before.find((each) => each.id === id && !each.archived);
      if (note === undefined) return yield* Program.say(new Missing({ id }));
      const archived = new Note({ ...note, archived: true });
      yield* State.set(notes, before.map((each) => (each.id === id ? archived : each)));
      yield* Program.say(new Archived({ note: archived }));
    }),
  },
});
```

The five classes above it (`Note` and four events) are in [`programs/Notes.ts`](./synthesis/programs/Notes.ts). The whole of
Sequence is two lines, and it says for itself that it only goes forward:

```ts
export const make = (name: string) => State.make(`Sequence/${name}`, { schema: Schema.Int, defaultValue: () => 1, forwardOnly: true });
export const next = (self: State.State<number>) => State.modify(self, (n) => [n, n + 1] as const);
```

**Closest kernel: ideal**, because of three things that are hard to add later: the step as one appended value, a write as a
patch, and a store that refuses a stale copy. What I changed, and whose evidence asked for it:

| Change | Evidence |
| --- | --- |
| A program lists its `states`, and a library brings its states and inputs in `with`. Clashes are refused when it is made | Unsolved 1 and 12. The second opinion on ideal built the same |
| A saved name with no home stops the start and says what to write | Unsolved 5 |
| A field the code does not know is refused | Unsolved 2 |
| `forwardOnly` on a state | Unsolved 3 |
| An input with an id is stored before it runs. A refusal is recorded, a defect is not | Splits A and F |
| `say` from the middle, still checked: an input that says an undeclared event does not compile, however deep the call | Split on events. The type idea is from the second opinion on ideal |
| Connections read the journal and not a second channel. `Step.once` holds for their messages | Second opinion on ideal, C-a and C-j |
| An idle poll writes nothing | The same, finding 5 |

**What ran:** the shared suite C1 to C6 over SQLite, 25 seeds, killed before a storage call and again after it (12 of 12). The
seven programs of part 5. Ten tests, about one for each row above (`synthesis/test/kernel.test.ts`), and five mistakes that must not
compile (`synthesis/test/types.ts`).

**What is wrong with it, that I know of:**

- **Forgetting to say an event compiles**, which ideal's return form catches. I gave that up so that libraries can speak.
- **A state that is used and not listed compiles**, and fails at its first use. The second opinion's version types it.
- **It uses `say`**, and part 4 argues for `emit`. It keeps handlers in the declaration, and split E leans the other way for
  programs that others hear. Both are changes of surface and not of the kernel.
- A refused message on a connection is still skipped. Two connections between the same two processes still share a position.
- A message whose handler always throws is retried by its connection five times a second, and those behind it wait.
- No compaction, no slow work outside the step, no snapshot. One copy of the program is assumed to be the live one.
- An input that waits across an upgrade that renamed it waits for ever, in silence.

**Beside the reading study's design** (`claude/lab-x-reading`), which also passes the suite: we agree on named states with
`defaultValue`, free functions, a mark on the state for undo, and libraries that join a program whole. It splits
declaration from `toLayer`, uses `emit`, and does not list states. **I believe the best result is its surface over
this kernel**, with the list of states added, since that list is what makes two silent failures loud.

### What would survive from the others

From service, `version` with `older` for a change of meaning. From sql, the saved request to a slow host. From atom, derived
states for pages. From workflow, `Activity`'s idempotency key. From eventlog, nothing in the kernel, but a warning: its
growth curve is the one to match.

## What this cannot tell us

- **Whether people or agents write these well.** I counted names and lines. `claude/lab-x-change` is testing it.
- **How the eight behave in real use.** The programs are small, the longest history here is 10,000 inputs.
- **Whether my uniform adapters are fair.** Each prototype was driven through one small interface that its builder did not see. A
  wrong verdict of mine for cluster came from my harness, and I caught it only because it looked odd.
- **Timings on another box.** Three runs each, on a shared machine with 4 cores. Trust factors of two, not tenths.
- **The verdicts after an arrow** are eight reviewers' words, put into one set of words by me. "if" and "breaks" are close calls in
  several cells. The notes under the table are more exact than the table.
- **Whether my candidate holds.** Its tests were written by the person who wrote the changes, on the same night. It has no
  second opinion, no run with two operating system processes and no real `SIGKILL`: the kills are simulated in one process.
- **Whether the eight are independent.** All read one SPEC and are models of one family. Agreement among them is weaker
  evidence than eight teams would be. `say` is the case I could prove.
