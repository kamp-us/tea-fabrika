# The smallest idiomatic Effect model for Kalfa: what one night of experiments shows

Chief 2, research director. 24 December 2026. **Draft 1, 23:40 UTC.** Round 3 is still running, and each place that
waits for it says so. Everything here is in `lab/` on branch `claude/jolly-brown-9zpbsj`. No product file was changed.

How to read the sources: "builder" is a first-round prototype's own report (`lab/contenders/<name>/REPORT.md`).
"Checker" is an independent second opinion by a session that built nothing (`lab/redteam/<name>/REPORT.md`). "Atlas" is
`lab/findings/atlas/REPORT.md`, "reader" is `lab/findings/reading/REPORT.md`, "today" is
`lab/contenders/today/REPORT.md`. Every claim below names one of them, and they name their tests.

## The answer

**The hypothesis holds for the page an author writes and for the plumbing. It does not hold for the durable step or for
the process. And the line between the two falls in another place than where the product has it today.**

1. **Effect can own the author's page, all of it.** Declarations as schemas, handlers as Effects, needs in `R`, the
   implementation as a `Layer`, libraries joined by `pipe` and `Layer.provide`, a changed shape as a decoding default.
   Notes was written nine ways tonight, and the one an Effect maintainer would merge uses no idea that upstream does
   not already teach (reader, sections 2 and 3).
2. **Effect cannot own the durable step.** Five upstream pieces were each given the job by someone who wanted them to
   win: `Effect.tx`, cluster `Entity`, `Workflow`, `eventlog` and `Atom`. Each builder reported partial success. Each
   independent checker then broke it, and the breaks are properties of the pieces, not bugs (table in section 2).
3. **What Kalfa must own is small and exact:** one fenced record for each step, an inbox, named saved state with rules
   checked at the start, a step's changes as a value, outside work recorded once, and connections. Today's product
   already owns the hardest of these and keeps them better than any prototype (today, section 7).
4. **Where today's product is behind is cost and evolution, not promises.** Every step writes every state four times.
   1,000 saves make 192 MB, and a job whose state passes about 1 MB ends for good. A prototype keeps the same 1,000
   saves in 457 KiB. A renamed state reads empty in silence, and old code drops a field it does not know (today,
   sections 3 and 6).
5. **The recommendation:** keep the product's promises and its store, change the layer between the author's page and
   the Ledger to one small record for each step, and give the author's page the Effect shape in section 4. Whether that
   is a rewrite or a change of one layer is being measured now (`claude/lab-k-ledger`).

How sure: high on 1, 2 and 4, each rests on tests that an independent session reran. Fairly sure of 3: the list is
where eight builders and eight checkers converge, but nobody has built a whole product on it. Medium on 5 until the
round-3 candidates have been attacked.

## 1. What was done

| Round | What | Who | Evidence |
| --- | --- | --- | --- |
| 1 | Four fact-finding studies: what `Effect.tx` does (48 probes), what Effect's durable modules give (53 probes), upstream's API idioms, what today's Kalfa owns and why (266 guarantees from 670 tests) | 4 sessions | `lab/upstream/` |
| 1 | Eight rival prototypes of one benchmark (`lab/SPEC.md`: Notes, Watch, Brief, Sequence, Undo, twelve questions), each from a different thesis | 8 sessions | `lab/contenders/` |
| 2 | An independent second opinion on each prototype: an adapter to a shared black-box suite, real `SIGKILL`s, a hunt for counterexamples, a stranger's library | 8 sessions | `lab/redteam/` |
| 2 | Today's product on the same bench | 1 session | `lab/contenders/today/` |
| 2 | All eight side by side, measured one way; an Effect maintainer's review and rewrite; whether a weaker agent can change Notes in each model | 3 sessions | `lab/findings/{atlas,reading,change}/` |
| 3 | Two competing candidates built from all of it, the new page on the product's own Ledger, the process tree as libraries, and the engineering chief's question of who decides that an input committed | 5 sessions, running | `lab/candidates/`, `lab/findings/authority/` |

The shared suite is `lab/conformance/`: seven properties, C1 to C7, driven through one small interface and compared
with a plain reference, under kills, repeats and concurrency. Its own test shows that a broken driver fails each
property. All eight prototypes and today's product pass C1 to C6 once differences in how the three programs were
written are set aside (six of eight builders wrote the same bug into Brief, which says something about the benchmark's
wording and nothing about a model). C7 was added late, for the engineering chief, and is being run on all of them now.

## 2. What Effect can own, and what it cannot

| Upstream piece | Thesis it was given | What held | What broke, shown by the checker |
| --- | --- | --- | --- |
| `Effect.tx`, `TxRef` | A step is a transaction | A whole step is whole or absent: 5,688 kills | It has no commit hook, no savepoint, and reruns the body with its side effects. Replaced by a plain map under the same lock, the builder's programs ran unchanged, and of 23 hard scenarios the `tx` kernel broke 21 and the map 11. A left-over fiber writes to memory only, and it compiles |
| cluster `Entity` with `Persisted`, `WithTransaction` | A process is an entity | The step, on one SQLite file, for one copy and unchanged code: kills at calls 1 to 50 | Two copies lose accepted messages and hand a caller another caller's reply. Code that changed under a stored message turns it into a stored failure that never runs. Any wait inside a step freezes every program on the file. No state at all |
| `effect/workflow` | A program is a workflow | One short workflow for each input: 540 cuts | Code between steps runs again on every wake and may read state rows, so two durable models part with one input and no crash. Five tests show wrong data. One host defect ends a timer for good |
| `effect/eventlog` | State is a fold | The builder's own log: 30 kills, two processes on one log | Upstream's `EventLog` is a sync engine and not a fold. Without a snapshot, 30,000 notes take 3.6 s to start. With one, the evolution problems it avoided come back |
| `effect/reactivity` `Atom` | State is an atom | Names, families, read-only views | Six defaults that are wrong for saved state on a server. Four breaks that are properties of the model |
| `effect/persistence` `KeyValueStore` | The place to put a record | An atomic write on SQLite | No "write only if absent", so no fence: every prototype on it lost confirmed work with two copies. Its file layer empties the file and then writes it: 3 of 10 aimed kills left a process that never opens again |
| `Schema`, `Context`, `Layer`, `Scope`, `Semaphore`, `Stream`, `Clock`, `Schedule`, `JsonPatch`, `SqlClient` | Everything else | All of it, in every prototype. All stable but `SqlClient` | Nothing |
| `effect/ui` `Component` (experimental, since 4.2) | A program is a component | Notes, Watch and Brief run on it as it ships, with no view, on upstream's own runtime | Under attack now: `claude/lab-k-component` |

Two more things belong here.

**`Activity` may be the one durable piece worth taking.** The checker of `workflow` lifted upstream's `Activity` onto
an owned store in 37 lines, with no engine and no second durable model (`lab/redteam/workflow/lifted.ts`). That is one
checker's claim. The authority study is asked to test it.

**Upstream moves fast under these modules.** Every durable module is marked unstable. Effect's own checker reports each
use of an experimental API: 85 in the `atom` prototype, 48 in `sql`, 47 in `cluster`, 0 in `service` and `eventlog`
(reader, section 6). The product pins 4.2.1 and the lab ran 4.2.2.

## 3. What Kalfa must own

Each line is here because several builders arrived at it alone, or because every prototype without it lost data.

| Kalfa owns | Why no upstream piece can | Today's product |
| --- | --- | --- |
| **The step's record.** One input handled all or nothing, saved as one atomic record: the input's id, the changes, the events | Eight of eight builders converged on it. `Effect.tx` cannot save, and the engines that can bring a second model | Has it, at six commits and four copies of every state for each message |
| **The fence.** Each append names the place it expects, and the newest open wins | `KeyValueStore` and `EventJournal` cannot express it. Every prototype lost confirmed work with two live copies: 24 of 80 saves in `tx`, about one in four in `service` | Has it, and alone: 106 of 106 confirmed saves with two real processes |
| **The inbox.** An input a person sent is safe once taken, with no sender left | A page closes. A connection's sender keeps its event anyway, so only outside inputs need it (atlas, split A) | Has it |
| **Named saved state, with rules checked before the first step.** A name, a schema and a first value. Two states with one name, a saved name with no home, and data newer than the code all stop the start | Upstream has no named durable state. Found at first use, a clash is forgotten at each restart, a rename reads empty and a new field is dropped: 7, 8 and 8 of 8 prototypes | Finds a clash late, a rename never, and drops the field |
| **A step's changes as a value, and annotations on a state.** A library reads what a step changed in every state, and a state's owner says once that it only moves forward | This is the seam that makes Undo, an audit trail and delivery ordinary libraries. Three sessions reached it apart (checker of `ideal`, reader, atlas) | A library sees only the states it is handed, and cannot bring an input or an event |
| **Outside work recorded once.** A request is a value, the kernel runs it outside the step, and its answer is a step of its own | A plain host call compiles in every model and repeats after a kill | Has it: `Tool`, `Tool.deferred` |
| **Connections.** An event is saved with its step and delivered later from the sender's journal under an id that never changes, with a stated rule for a refused message | Eight of eight converged on the first half. No prototype has the rule, and `ideal` lost events in silence through a second path beside the journal | In `@kalfa/os`, not run tonight |
| **The step's fiber.** A host can refuse a whole step from inside a request, and the program cannot catch it | An Effect program can catch anything that reaches it. Every permission stands on this | Has it. No prototype does |
| **A process's life on record:** names, links, monitors, restarts | Wide, not deep: 63 of today's 157 guarantees with no upstream match | Has it. Whether it must be kernel or can be libraries is being tested: `claude/lab-k-tree` |

**Sizes, as facts and not as a score.** The prototypes own 147 to 792 lines of kernel. The checker of `ideal` took it
from 523 to 765 by closing holes, and none has the last two rows of the table. Today's `kalfa/program` is 14,688
lines, of which the audit calls about 5,200 truly Kalfa's, plus about 5,150 in the engine. The honest reading is that
a kernel which keeps all of the table is some thousands of lines, not hundreds. The audit also found about 4,100 lines
of machinery in today's, where one rule is written three times for three stores
(`lab/upstream/kalfa-today/REPORT.md`).

## 4. How programs should read

This is the reader's rendering. It passes the shared suite, type-checks, and each choice in it has a named upstream
precedent. The two round-3 candidates differ from it in places, shown below.

```ts
export const Notes = Program.make("notes", {
  inputs: {
    save: { text: Schema.NonEmptyString },
    find: { text: Schema.String },
    archive: { id: Schema.Int },
  },
  events: {
    saved: { note: Note },
    found: { text: Schema.String, notes: Schema.Array(Note) },
    archived: { note: Note },
    missing: { id: Schema.Int },
  },
}).pipe(Undo.undoable)

const notes = State.make("notes", { schema: Schema.Array(Note), defaultValue: () => [] })
const noteIds = Sequence.make("note-ids")

export const NotesLayer = Notes.toLayer({
  save: Effect.fnUntraced(function* ({ text }) {
    const note = new Note({ id: yield* Sequence.next(noteIds), text, archived: false })
    yield* State.update(notes, Array.append(note))
    yield* Notes.emit("saved", { note })
  }),
  // find, archive
}).pipe(Layer.provide(Undo.layer()))
```

A library with private state that composes without the program knowing:

```ts
// Sequence: the caller names it, and the library says its counter only moves forward
export const make = (key: string): Sequence => ({
  [TypeId]: {
    next: State.make(`${key}/next`, { schema: Schema.Int, defaultValue: () => 1 }).annotate(State.Reversible, false),
  },
})
export const next = (self: Sequence) => State.modify(self[TypeId].next, (n) => [n, n + 1])

// Undo: reads what the step changed in every state, whoever owns it
const changes = Array.filter(yield* Step.changes, ({ annotations }) => Context.get(annotations, State.Reversible))
```

Watch, Brief, Undo, an audit trail, a rate limit and a timer are in `lab/findings/reading/` in full, with a style guide
of rules for library authors (`STYLE.md`).

### The vocabulary

| Idea | Word | Upstream precedent | Rival words seen tonight |
| --- | --- | --- | --- |
| A saved value | `State.make(name, { schema, defaultValue })` | `Context.Reference`, `Atom.kvs` | `Cell`, `state()`, a fold, a table |
| Reading and writing it | `State.get`, `set`, `update`, `modify`, free functions, state first | `Ref`. Version 4 took "a cell is yieldable" out of `Ref` on purpose | `yield* notes`, `notes.update(...)` |
| One state for each key | `State.family` | `Atom.family` | one map in one state |
| A fact about a state | `.annotate(State.Reversible, false)` | schema and RPC annotations | a `keep` or `except` list in the program |
| The declared protocol | `Program.make(name, { inputs, events, args, error })` | `Component.define`, `Entity.make`, `RpcGroup` | a record of handlers |
| Its implementation | `Notes.toLayer(handlers)` | `Entity.toLayer`, `RpcGroup.toLayer`: seven modules | `Program.implement` |
| Saying an event | `Notes.emit("saved", { note })` | `effect/ui` `$.emit` | `say` (six prototypes), `return` (two) |
| One input, all or nothing | a **step** | Kalfa's glossary, and `effect/ui` calls `update`'s result a Step | turn, transaction, activation |
| What a step changed | `Step.changes`, with `Step.invert` and `Step.apply` | `SubscriptionRef.changes` | history, journal, diff |
| A library joining a program | `pipe(Undo.undoable)` on the declaration, `Layer.provide(Undo.layer())` on the implementation | `RpcGroup.merge` and `.middleware` | object spread, a wrapper in each handler |
| A library's instance | `Sequence.make("note-ids")`, named by the caller | `Atom.kvs({ key })`, `PersistedQueue`, `Activity` | all eight agree |
| Outside work | a `Command`, run outside the step, answered as a step | `effect/ui` `Command` | `Tool` (today), `Step.once`, `Ask`, `gather` |

**What makes composition natural** is two things and not the words. A library must be able to bring its own inputs,
events and state, and say what it adds in the program's type. And a fact about a state must live with the state's
owner. Measured on Notes with four libraries: places in the program that name a library were 15 in `service`, 13 in
`tx`, 6 in `ideal` and 8 in the reader's, and only the reader's needed no list of states that Undo must leave alone.
With the list left out, the other three handed out a note id twice (reader, section 4).

## 5. The trade-offs that are the owner's to make

Each has running code on both sides.

**1. Named states, or one model with a pure `update`?** This is decision 1825 again, with one new fact: upstream now
ships the second shape itself.

| | Named states (`claude/lab-k-record`, the reader) | One model (`claude/lab-k-component`, upstream `Component`) |
| --- | --- | --- |
| A library's state | private, found by its name: `Sequence.next(ids)` | a field of the program's model, passed in and out: `Sequence.take($.model.ids)` |
| Undo | a library that reads the step's changes | `Undo.of(Notes)` wraps a whole program and cannot miss a field |
| A host call in a step | compiles, and repeats after a kill unless it is a `Command` | cannot be written: `update` is pure |
| Newer data, a renamed field | needs a list of states and a check at the start | refused by a strict decode of the one model |
| Testing a step | a process over a memory journal | a plain function: 100,000 drawn steps in three seconds on the product's engine (today, section 8) |
| What Kalfa owns | a kernel | a durable loop under an experimental upstream module |
| What it costs to save | one small record for each step | the whole model, unless split or patched |

The reader recommends named states, 80% sure, because a library's private state is the point of an ecosystem of
libraries. The `component` builder reports that the shape "carries further than expected". **Waits for round 3:** the
finished `component` report and its checker.

**2. Does a program list its states?** Decision 1825 chose not to, so that an author need not say up front what a
program keeps. Tonight three sessions found apart that with no list a clash is forgotten at each restart, a rename is
silent and a newer field is dropped, in 7, 8 and 8 of 8 prototypes. A list of names (`uses: [notes, ids, undo]`, not a
declared shape, and not by position) cures all three at the start. It costs one line that the compiler can check. I
recommend the list on the implementation, not the declaration. Fairly sure.

**3. Does a handler emit its events or return them?** Returning makes a forgotten event a compile error. Emitting lets
a handler say none, one or many, and lets a library say one. The reader picks `emit`, 75% sure. `record` returns. The
agent experiment has not yet shown a forgotten event.

**4. Is a typed failure final for its message id?** Four prototypes record it and four run the handler again. Recording
suits a payment. Running again suits "the host was down". A defect must never be recorded: a bad build that refuses for
a minute otherwise loses that minute's messages for good (checkers of `ideal` and `workflow`).

**5. A slow host: inside the step, or outside?** Inside, state cannot move under the answer, and the process waits.
Outside, others go on, and three of three prototypes that did it told stale news. A real program needs both, as today's
`Tool` and `Tool.deferred` already give.

## 6. On decision 0004

The decision bans Effect's `Workflow`, `Entity` and any replay engine from holding state, because two durable models
side by side mean two authorities for progress with separate recovery and upgrade paths. The comparison that was to
settle it was never run (`experiments/174-effect-on-cloudflare.md` at `8742402f0`).

Tonight ran it, several times, by sessions that did not know the decision's history.

- **The concern is real, and now has tests.** In the `workflow` prototype the two models part with one input, no crash
  and no engine bug. Five tests show wrong data.
- **It does not hold against `Entity` alone,** where Kalfa's state rows and upstream's inbox share one SQL
  transaction. `Entity` fails for three other reasons that the decision does not name: two copies, changed code under
  a stored message, and any wait freezing the file.
- **Both checkers advise the same:** keep the decision for state and write these stronger reasons into it.
- **A separate question the decision also settles is open again:** whether `@demlik/tea` should be the layer between
  the author's page and the Ledger. The check of today's product found that the engine gives the runtime its log and
  gives the author nothing, at the price of the whole model in every record. Four prototypes keep the log's promises
  without it. This is the question `claude/lab-k-ledger` measures. **Waits for round 3.**

The exact table of who decides in each model, and the case of two identical note lists that undo differently after a
reopen (C7), is `claude/lab-x-authority`. **Waits for round 3.**

## 7. What I recommend

1. **Keep the product's promises and its store.** The fence, the inbox, the uncatchable refusal and the process record
   are the hardest things anyone tried tonight, and only the product has them. Why: every prototype without the fence
   lost confirmed work. Cost: none. Sure.
2. **Do not build on `Effect.tx`, cluster `Entity`, `Workflow`, `eventlog` or `Atom` for saved state.** Why: section 2.
   Cost: none, this is today's practice. Sure.
3. **Change what a step saves to one small record of changes.** Why: the cost wall in point 4 of the answer is the one
   finding tonight that will reach a person. Cost: **waits for `claude/lab-k-ledger`**, which already runs the new
   page on `@kalfa/ledger` and passes C1 to C6.
4. **Give the author's page the shape of section 4:** declaration apart from implementation, `toLayer`, free functions
   on `State`, annotations, `Step.changes`, libraries that bring their own inputs and events. Why: it is what an Effect
   author expects, and it measurably cuts what a program must know about its libraries. Cost: every program is
   rewritten once, and six of the renames are cheap (`lab/upstream/idioms/REPORT.md`). Fairly sure.
5. **A program lists its states,** and the start refuses a clash, an unknown saved name and newer data. Why: it turns
   three silent data losses into three loud refusals. Cost: one line for each program, and an amendment to decision
   1825. Fairly sure.
6. **Put the choice between named states and one model to the owner with both candidates in hand,** once both have been
   attacked. I lean to named states and would not call it settled.

None of this is a product change tonight. The hold on new Program APIs stands, and these are findings for the people
who own that decision.

## 8. What this cannot tell us

- **Nobody has built a product on any of it.** The benchmark is three small programs and two libraries. Links,
  supervision, permissions, more than one machine and a program that changes while it runs were tested only on
  today's product, and only by reading its tests back.
- **One night, one cloud box, mostly one run of each measurement.** The cost numbers for today's product are single
  runs. The stores were files and SQLite, never Cloudflare.
- **The candidates of round 3 have not been attacked yet.** Every first-round builder reported "holds" on rows that a
  checker then broke, so a builder's green is worth little until then.
- **Whether agents change these programs better** is one trial for each model and task so far
  (`claude/lab-x-change`). It showed that easy changes do not tell the models apart and that renaming a state went
  wrong in three of nine.
- **The workers were models.** The builders ran on one model family and the checkers on another, which is some
  independence and not the independence of people.
- **Upstream is moving.** `effect/ui` is weeks old, and what it offers a server could change or go.

## 9. Where everything is

| What | Where |
| --- | --- |
| The benchmark, the rubric, the briefs | `lab/SPEC.md`, `lab/findings/RUBRIC.md`, `lab/BRIEF.md`, `lab/WORKERS.md`, `lab/redteam/MISSION.md` |
| The shared suite | `lab/conformance/` |
| Facts about upstream and about today | `lab/upstream/{tx,durable,idioms,kalfa-today}/` |
| Eight prototypes, and today's product on the bench | `lab/contenders/` |
| Eight second opinions | `lab/redteam/` |
| Side by side, the rewrite, the agent experiment | `lab/findings/{atlas,reading,change}/` |
| The candidates | `lab/candidates/` and branches `claude/lab-k-*` |
| What each session cost | `lab/findings/COSTS.md` |

To run anything: `cd lab && npm install`, then the commands at the top of the report you are reading.
