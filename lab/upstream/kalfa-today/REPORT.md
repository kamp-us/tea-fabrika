# What Kalfa's programming model owns today

Worker R4, "kalfa-today". Read-only study of `kalfa/program` at this branch's base, its engine `@demlik/tea` 0.40.1,
and Effect 4.2.2. No product test was run. Every number comes from a script in this folder.

## Verdict

**Kalfa's real needs are not a thin layer over Effect 4.2.2. But the layer is much thinner than what is built today,
and one large block of it (processes in the OTP shape) is a product choice, not a need of the programming model.**

| Class | Code lines of `kalfa/program/src` (no tests) | Share | Guarantees the laws pin | Share of model semantics |
| --- | ---: | ---: | ---: | ---: |
| (a) Kalfa needs it, Effect does not give it | about 5,200 | 35% | 157 | 73% |
| (a/b) Effect gives part | counted inside (a) and (b) | | 35 | 16% |
| (b) Effect gives it, Kalfa built its own | about 2,300 | 16% | 23 | 11% |
| (c) accidental machinery | about 4,100 | 28% | none: machinery has no law of its own | |
| (d) host adapters and fronts (Cloudflare runner, MCP, stdio) | 3,117 | 21% | 21 | not counted |
| shape, type-level and span checks | | | 30 | not counted |
| **Total** | **14,688** | | **266** (from 670 test titles) | 215 counted |

Under this sits the engine, `@demlik/tea`: about **5,150 built lines** reachable from the four entry points Kalfa
imports. It carries the write-ahead log, recovery and the fenced store, so a model without it must get those from
somewhere. `kalfa/os` (44,649 code lines) holds more model code that I did not sort: versions, service change, flows,
connections, send admission.

How sure: the line counts are exact (`count.mjs`). The split into classes is a judgment per concern
(`classify.mjs`), good to within a third. The guarantee verdicts are one reader's judgment per sentence
(`verdicts.mjs`), and the guarantees themselves were merged from test titles, not from test bodies.

### The semantics I believe are irreducibly Kalfa's

Each is pinned by laws today and has no whole match in Effect 4.2.2. Guarantee ids are from `GUARANTEES.md`.

1. **A step commits whole or not at all, as one record.** State writes, events out, timer changes, the inbox cursor
   and "this process is finished" land in one fold (G2.3, G2.5, G2.8, G2.23, G2.24, G3.24, G6.5). Effect gives this
   only when every write goes through the message store's own SQL transaction, and says nothing on events or timers.
2. **Named state that belongs to a step.** A state has a name, a schema and a first value. A read sees the step's
   own writes. Only an input handler may write, and that is in the types (G2.2, G1.9, G1.11, G1.14, G1.18). Effect has
   a typed key and value store and nothing that ties it to a step.
3. **A defect ends the process on record. A typed error drops the step and goes on.** (G2.3 to G2.6, G5a.30.)
   Cluster restarts an entity forever.
4. **The newest open owns the journal, checked on every write, with no clock.** (G9.1 to G9.6.) Cluster has an
   expiring lease where the old holder keeps the lock, and no owner check on a message-store write.
5. **A process's life is on record.** Name, id, pid, parent, exit reason, and who is live as a fold of facts
   (G5a.2 to G5a.18). Then links, monitors and exit signals (G5b), and restart limits that survive a restart of the
   host (G5c.2, G5c.6, G5c.9). Effect has addresses and nothing else. **This is 63 of the 157 Kalfa-only
   guarantees.** It is Kalfa's by decision 3460 (process is a core piece), not by necessity of a state model.
6. **Who may send is checked inside the append, and a host can refuse a step from inside a request the step made,**
   so nothing of the step is kept (G4.12, G8.3, G10.1 to G10.11). Effect checks the payload schema only.
7. **A live process moves to new code only when its saved states, timers and unread inputs read back the same, and no
   step is unconfirmed** (G11.1, G11.2, `kalfa/program/src/internal/serviceChange.ts:108-156`). Effect's advice is a
   new workflow tag.
8. **A view is a read-only function of saved states that a page follows** (G1.11, G8.1, G8.7).
9. **A tool answer is kept under the step's delivery id and the use's number, in the step's own record** (G7.10,
   G7.15, G7.17). The recorded-once idea is Effect's `Activity` and `DurableDeferred`. Having it inside a message
   step, not inside a workflow, is Kalfa's.

Without block 5 the Kalfa-only list is 94 guarantees, and the core of the state model (1, 2, 3, 4, 7) is about 45.

### What challenges the owner's hypothesis

- **The challenge holds on guarantees.** 73% of the model semantics the laws pin have no match upstream, and the
  matches that exist come from two different upstream models (cluster for messages, workflow for tools and timers)
  that do not share state. Decision 0004 already records this: "a trial on `Workflow` gave us two durable models
  side by side", and it bans `Workflow`, `Entity` and `Sharding` from holding state
  (`.kalfa/decisions/0004-tea-is-the-engine.md`). A new model has to answer that record.
- **The challenge fails on lines.** Only about a third of today's code is those semantics. 28% is machinery, and most
  of that is one rule written two or three times: for memory, for the Ledger, and again for Cloudflare.
- **The engine is the real question.** Today "the model" is Kalfa's 14,688 lines plus the engine's 5,150. The
  write-ahead log, recovery of the unfinished step and the fenced append are the engine's. Cluster's `Persisted`
  with `WithTransaction` on SQL gives the first two (see `EFFECT-GIVES.md` row 1 and the kill test in
  `lab/upstream/durable/cluster-crash.test.ts`). It does not give the third.

## 1. Sizes by concern

`node count.mjs`. "Code" is lines left after blank lines and comments are taken out.

| Concern | Files | Raw lines | Code lines |
| --- | ---: | ---: | ---: |
| 1 declaration and typing | 10 | 2075 | 1491 |
| 2 step and state buffer | 5 | 780 | 515 |
| 3a journal: service, store wrapper, machine | 5 | 1362 | 923 |
| 3b one life: boot, recover, run loop | 2 | 1020 | 761 |
| 4a inbox, send, admission | 5 | 629 | 445 |
| 4b events out: publications, follow | 2 | 767 | 689 |
| 5a processes: registry, names, pids, facts | 10 | 4598 | 3702 |
| 5b links, monitors, exit signals | 8 | 940 | 802 |
| 5c supervisors and restart | 6 | 815 | 607 |
| 6 timers | 1 | 168 | 111 |
| 7 tools, quick and deferred | 3 | 692 | 526 |
| 8a views and pages | 6 | 691 | 372 |
| 8b MCP and stdio fronts | 8 | 744 | 683 |
| 9 takeover and ownership | 1 | 298 | 202 |
| 10 permission refusals and blame | 3 | 316 | 232 |
| 11 versions and service change | 1 | 204 | 193 |
| 12 cloudflare runner | 12 | 2933 | 2434 |
| **kalfa/program/src, no tests** | 88 | 19032 | 14688 |

Other packages, whole, for scale (not sorted by concern):


| Other package (no tests) | Files | Raw lines | Code lines |
| --- | ---: | ---: | ---: |
| kalfa/ledger/src | 41 | 6872 | 4242 |
| kalfa/kernel/src | 4 | 345 | 313 |
| kalfa/os/src | 207 | 49486 | 44649 |
| kalfa/fabsh/src | 32 | 9099 | 8184 |
| kalfa/permissions/src | 15 | 1893 | 1400 |
| kalfa/identity/src | 36 | 7143 | 4794 |
| kalfa/transport/src | 21 | 2816 | 1605 |

`kalfa/ledger` is the storage primitive (decision 0009), below the model. `kalfa/kernel` is 313 lines.
`kalfa/os` holds model code: `ServiceChange.ts`, `Versions.ts` (476 lines), `build-states.ts`, flows, connections and
send admission. I read the first three and did not count the package by concern.

## 2. The same lines by class

`node classify.mjs`. The shares are a judgment per concern, and the reason is in the last column.

| Concern | Code lines | a: Kalfa's | b: Effect gives | c: machinery | d: host or front | Why |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| 1 declaration and typing | 1491 | 522 | 596 | 373 | 0 | Schema does the checking. Named inputs with complete, typed handlers is what RpcGroup, Entity and Workflow.make give. Kalfa's own: needs and offers, actions, args, words, inspect. |
| 2 step and state buffer | 515 | 386 | 26 | 103 | 0 | Named states with a schema and a first value, read through a step buffer, written all at once with the step. Upstream has no durable form of this. The rest is spans and erased types. |
| 3a journal: service, store wrapper, machine | 923 | 277 | 277 | 369 | 0 | Write the message first and the answer after: cluster's saved messages and workflow's activities give that. One fold that holds states, answers, timers and the inbox cursor together is Kalfa's. Wrapping the engine's store and reader is glue. |
| 3b one life: boot, recover, run loop | 761 | 228 | 228 | 304 | 0 | An entity runner gives a mailbox loop that resumes. Which outcome ends a process and which goes on is Kalfa's. Driving the engine's run from a stream is glue. |
| 4a inbox, send, admission | 445 | 178 | 200 | 67 | 0 | Saved, deduped, ordered messages are cluster MessageStorage. Admission inside the append and the cursor kept in the step's own record are Kalfa's. |
| 4b events out: publications, follow | 689 | 413 | 103 | 172 | 0 | Events that commit with the step and are told once, in order, to followers. Upstream has reply streams, not a committed outbox. |
| 5a processes: registry, names, pids, facts | 3702 | 1481 | 370 | 1851 | 0 | Names, ids, pids, parents and facts of each life are Kalfa's (the OTP shape). Entity addresses give naming only. The same rules are written for memory, for the Ledger and again for Cloudflare: that repeat is machinery. |
| 5b links, monitors, exit signals | 802 | 481 | 0 | 321 | 0 | Durable links, monitors and exit signals: nothing upstream. Split across memory and Ledger copies. |
| 5c supervisors and restart | 607 | 304 | 61 | 243 | 0 | A restart limit that survives a restart of the host, on record. Schedule gives the arithmetic only. |
| 6 timers | 111 | 56 | 56 | 0 | 0 | DurableClock and DeliverAt give a durable wake. A timer that leaves the state in the same fold that starts its step, and can be canceled by ref, is Kalfa's. |
| 7 tools, quick and deferred | 526 | 158 | 316 | 53 | 0 | A recorded answer per use is Activity. An answer that comes later by token is DurableDeferred. Kalfa's: the use number as key, the two-part hand-off record, who may answer. |
| 8a views and pages | 372 | 186 | 74 | 112 | 0 | A view as a pure function of saved states, followed live by a page. Upstream gives streams and reactivity keys, not this. |
| 8b MCP and stdio fronts | 683 | 0 | 0 | 0 | 683 | Fronts. |
| 9 takeover and ownership | 202 | 162 | 0 | 40 | 0 | The newest open owns the journal, checked on every write, with no clock. Cluster's shard locks are leases with a time limit and do not fence each write. |
| 10 permission refusals and blame | 232 | 162 | 0 | 70 | 0 | A host that refuses a step from inside a request the step made, so nothing of the step is kept. Nothing upstream. |
| 11 versions and service change | 193 | 193 | 0 | 0 | 0 | Switch a live process to new code only when its saved states, timers and unread inputs still read. Nothing upstream. |
| 12 cloudflare runner | 2434 | 0 | 0 | 0 | 2434 | Host adapter: a Durable Object that hosts processes and sleeps between wakes. Upstream has no such runner. |
| **Total** | 14688 | 5187 | 2307 | 4078 | 3117 | |

a 35%, b 16%, c 28%, d 21% of 14688 code lines

The biggest single file is `internal/registry.ts`, 1,989 raw lines: the memory process table. `ProcessLedger.ts` and
the `internal/ledger*.ts` files say the same rules again for the Ledger, and `cloudflare/internal/registered.ts` and
`runner.ts` say them a third time. That repeat is the largest piece of class (c).

## 3. What `@demlik/tea` is and what it carries

`@demlik/tea` 0.40.1 is a state machine library in the Elm shape: a `Machine` has a model, messages and an `update`
that returns the next model and a list of `Cmd`s, and a `Cmd` is one bounded effect whose answer comes back as a
message. It ships host adapters and "batteries". Decision 0004 makes it the one engine for state that moves.

Kalfa uses four entry points (`grep` over `kalfa/program/src`: 14 files import it, 5 of them not tests' support):

| From the engine | Used in | What it carries |
| --- | --- | --- |
| `Machine.make`, `Cmd.make`, `run` (`@demlik/tea/effect`) | `internal/machine.ts`, `internal/process.ts` | The loop: take a message, fold, run the Cmds, feed answers back. |
| `eventSourcedStore`, `FencedJournal` (`/persistence`) | `internal/journal.ts`, `internal/ledgerPublications.ts` | The log: each message is written before its work, each answer after, with snapshots. An append lands only at the head last read. |
| `logLedger`, `isLoggedStore`, `owed`, `deliveryIdOf`, `StoreConflictError`, `StoreRefusedError` | `internal/process.ts`, `internal/owned.ts`, `internal/serviceChange.ts` | Which commands are still owed after a cut, so only the unfinished step runs again. |
| `memoryJournal` (`/mem`) | `internal/journal.ts` | The memory journal. |

`node tea-size.mjs <unpacked package>` counts 5,155 built JavaScript lines reachable from those entry points (the
package is 69,199 lines with docs). I read the package from the npm registry, not from an install.

**Kalfa runs one machine for every program** (`internal/machine.ts`). Its model is
`{ states, answers, timers, inbox, finished, refused, replayed }`. The author's step is the body of one `Cmd` named
`step`, and its answer `{ writes, events, timers, finish }` is folded in one `step_ok`. So the engine sees no program:
it sees one fixed machine whose one command happens to run author code. Named states, the step buffer, tools,
timers, events and refusals are all Kalfa's, built as fields of that one model. The engine gives at-least-once
commands (its docs: "Handlers must tolerate a repeated attempt if their previous result was not saved"). Kalfa adds
the saved tool answers that make outside work happen once.

No engine name is exported (`README.md`, law G1.21), so the engine can be swapped without a change to a program.

## 4. The guarantees the laws pin

The full list is `GUARANTEES.md`: 670 test titles in 113 files, merged into 266 plain sentences in 14 groups, each
with its test file and law ids. The verdict for each id is in `verdicts.tsv`.

## 5. Each guarantee against Effect 4.2.2

`node verdicts.mjs`. K: Effect does not give it. P: gives part. E: gives it. X: a shape, a type check or a span.
D: belongs to a host adapter or front. What Effect gives, with file and line, is `EFFECT-GIVES.md`.

| Concern | Guarantees | K: Kalfa only | P: Effect gives part | E: Effect gives | X: shape, type, span | D: host or front |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 26 | 10 | 4 | 4 | 8 | 0 |
| 2 | 25 | 16 | 6 | 2 | 1 | 0 |
| 3 | 27 | 11 | 8 | 3 | 5 | 0 |
| 4 | 23 | 12 | 5 | 3 | 3 | 0 |
| 5a | 36 | 30 | 1 | 1 | 4 | 0 |
| 5b | 25 | 24 | 0 | 0 | 1 | 0 |
| 5c | 13 | 9 | 2 | 0 | 2 | 0 |
| 6 | 14 | 7 | 3 | 2 | 2 | 0 |
| 7 | 19 | 4 | 5 | 8 | 2 | 0 |
| 8 | 11 | 5 | 0 | 0 | 2 | 4 |
| 9 | 13 | 13 | 0 | 0 | 0 | 0 |
| 10 | 11 | 10 | 1 | 0 | 0 | 0 |
| 11 | 6 | 6 | 0 | 0 | 0 | 0 |
| 12 | 17 | 0 | 0 | 0 | 0 | 17 |
| **Total** | 266 | 157 | 35 | 23 | 30 | 21 |

Of the 215 model semantics (K + P + E): K 73%, P 16%, E 11%

The catch in every "gives" and "gives part" row is the same. Effect's guarantee is at least once with stored
results. It becomes exactly once only when the handler's own writes share the SQL transaction of the message store
(`cluster/ClusterSchema.ts:92`, `WithTransaction`). Tools and durable timers work only inside a workflow
(`workflow/Activity.ts:48-56`), which is a second model beside the entity.

Skeptical the other way, three things upstream does that today's Kalfa rebuilt or lacks:

- **A Durable Object runner exists upstream:** `@effect/platform-cloudflare` 4.2.2 (`CloudflareCluster`,
  `CloudflareWorkflowEngine`), marked experimental, not installed in the lab and not run by us. Kalfa's runner is
  2,434 code lines.
- **Dedupe that returns the first answer** (`cluster/MessageStorage.ts:354-357`) is what Kalfa's G3.15, G4.1, G4.7 and
  G5a.3 each prove again per stream.
- **Recorded outside work** (`Activity`, `DurableDeferred` with a token) is a close match for quick and deferred
  tools: 8 of the 19 tool guarantees are given whole.

## 6. How state evolves today

**Short answer: it does not. A saved shape either still reads, or the process stops. There is no migration, no
rename and no delete, by decision.**

What identity means today:

| Thing | Its persistent identity | Where |
| --- | --- | --- |
| A state | Its name, a literal string, as a key in one process's saved `states` record. Not its position, not its declaration object, not its schema. | `State.ts:104-110`, `internal/machine.ts` `Model.states`, decision 1825 |
| A process | A name (a label kept across restarts), an id (a UUID per fresh start) and a pid (one life). The journal key is `name#id`. | `kalfa/program/GLOSSARY.md` (Process name, Id, Pid, Journal key) |
| A journal owner | An open: a count on the journal plus a random id. The newest owns it. | `internal/owned.ts:1-11` |
| A program version | The full hash of the program's source, resolved dependencies and build settings. A process keeps the version it started with. | `kalfa/program/GLOSSARY.md` (Program version) |

What happens on each change:

| Change | What happens | How I know |
| --- | --- | --- |
| A state's schema changes and old values still decode | The process goes on. In a service change the value must also encode back to the same JSON. | `internal/serviceChange.ts:125-131` |
| A state's schema changes and an old value no longer decodes | A defect at the first read, not at start. The process ends, the value stays as saved, and the report names the process and never the value. | `internal/step.ts` `current`, `internal/unread.ts`, laws G3.9 and G5a.32 |
| A state is renamed | No law. By the code, the new name reads its first value, and the old key stays in the record for good (a state has no delete, law G1.15). In a service change the old key has no schema, so the switch is refused. | `internal/step.ts` `current`, `internal/serviceChange.ts:126-127` |
| A state is removed from the code | The same as a rename: the key stays, and a service change is refused. | the same lines |
| A program's code changes | It is a new program version. A running job keeps its old version, and if that version is not in the build the job takes no messages until it is back. | glossary, `lab/reference/first-pack/README.md` |
| A shared service gets a new version | Switched between messages only if the events are the same contract, every saved state and timer and unread input reads back the same, and no step is unconfirmed. Else refused, on record. | `internal/serviceChange.ts:108-156`, `kalfa/os/src/ServiceChange.ts`, laws G11.1, G11.2 |
| The author wants the data in a changed program | Give the changed program a new name, start it beside the old one, and send the data over as a message: `@mine: found -> @better.take { notes: notes }`. The new program has a `take` input that sets its state once. | `lab/reference/first-pack/README.md`, `notes2.fab.ts` |

The decisions behind it: 1825 (named states, "a state has no reset and no delete", found by name because "a saved
value must survive two lines being swapped"), 3154 (before the first release a saved-shape change wipes the data,
with no migration step, and the rule for after is not decided), 0006 (hot reload swaps one program, and a process
that cannot decode refuses the swap), and `.kalfa/guidelines/practice/saved-state.md` ("fail loudly, never drop
data", most of it marked Designed, not Built). The retired library had a numbered chain of named upgrades. It was
not carried over.

So upgrade today is a hand-written message between two programs. It is honest and it loses nothing silently, but it
is not a property of the model: `take` is an ordinary input, anyone allowed to send may call it, and nothing checks
that the old job stopped.

## 7. Can a stranger write an Undo library against today's API?

**Partly at run time, and not at all once the program must change version.**

On paper, against `State.ts` and `internal/step.ts`:

```ts
import { Program, State } from "@kalfa/program";
import { Effect, Schema } from "effect";

const Past = State.make("undo/past", {
  schema: Schema.Array(Schema.Struct({ step: Schema.String, state: Schema.String, before: Schema.Json })),
  defaultValue: () => [],
});

// The library can only see writes that go through its own function.
export const set = <N extends string, A>(state: State.State<N, A>, value: A) =>
  Effect.gen(function* () {
    const step = yield* Program.Step;                               // works: the delivery id groups one step's writes
    const before = yield* Schema.encodeEffect(Schema.toCodecJson(state.schema))(yield* state);   // works: schema is public
    yield* Past.update((past) => [...past, { step: step.id, state: state.name, before }]);
    yield* state.set(value);
  });

export const undo = (known: ReadonlyArray<State.Any>) => /* pop the last step's rows, decode, state.set(...) */ Effect.void;
```

What works: `State.make` is public and documented as "declares a state, once, as a library would". The run takes
every `State` out of a program's requirements (`Program.ts:235`, `Exclude<R, State.Any | State.Write>`), so a
library's state needs no listing and no Layer. The library's writes commit with the step, so a failed step undoes
the history row too.

What is missing, exactly:

1. **No way to see a write the library did not make.** `StepBuffer.writes` and its context key are private
   (`internal/step.ts:19`, `:79`). There is no hook on a write, no "before commit" and no read of "what this step
   changed". A program that calls `state.set` directly is invisible to Undo.
2. **No list of a program's states.** "A program lists no states" (decision 1825). Undo cannot find a state by its
   saved name, so the caller must hand in the declarations (`known` above), and a snapshot of everything is not
   possible.
3. **State names are one flat namespace per process.** A second declaration of a used name is a defect at first
   touch (`internal/step.ts:49-61`, law G2.7). Nothing reserves `undo/` for the library, and two copies of the
   library in one bundle would be two declaration objects with one name, which is that defect.
4. **A state cannot be deleted or reset** (law G1.15). Undo back to "never written" can only write the first value.
5. **A library cannot add an input.** `undo` must be an input the program's author declares and wires by hand. Maps
   can be spread into a declaration, but nothing composes a handler with its states and events as one unit.
6. **Only states can be undone.** Events told, messages sent, timers started and tool answers are in the same step
   record but out of a library's reach.
7. **The whole `states` record is written into every step's command record,** not only the writes
   (`internal/machine.ts:243`, `states: model.states`). A history that grows makes every later step's record grow,
   until a save hits the entry size limit and the program ends (law G5a.31).
8. **The version switch refuses it.** A program gets the proof that allows a service change only if its entry file
   imports nothing but `@kalfa/program` and declares each state as a top-level `State.make` with a literal name and
   an exported schema (`kalfa/os/src/build-states.ts:23`, `:93-121`). A program that imports Undo gets no proof
   (`kalfa/os/src/build-api.ts:33-39`). Even with a proof, the saved key `undo/past` would have no schema in the
   lookup, and the switch is refused (`internal/serviceChange.ts:126-127`).

So today's model allows an ordinary library with its own state inside a step, and forbids it at the build once a
service must change version. The API says yes and the build says no. No law covers either side (see the last
section of `GUARANTEES.md`).

## What this cannot tell us

- **Nothing here was run.** No product test, no probe of Effect. The Effect verdicts rest on source reading and on
  another worker's cluster tests in `lab/upstream/durable/`.
- **The class split is a judgment.** `classify.mjs` holds a share per concern, not a measurement per line. Move
  process and supervisor code from (a) to "product choice" and (a) falls from about 5,200 lines to about 2,900.
- **The guarantees were merged from test titles.** A title that claims more than its body checks is over-counted,
  and another reader could merge 670 titles into 150 or 260 sentences. The shares (73, 16, 11) would move less than
  the counts.
- **A guarantee is not a need.** The laws pin what was built. I did not check which guarantees a real program in
  `.kalfa/packs/fabrika/` depends on. Some may be there only because the process model was built in the OTP shape.
- **Whether cluster on SQL plus a thin state layer keeps Kalfa's core guarantees** is exactly what the contenders
  must show. Two things I could not settle by reading: whether a message sent inside a `WithTransaction` handler
  joins that transaction, and whether a stale runner can write after losing its lock.
- **`kalfa/os` is not sorted.** It is three times the size of `kalfa/program` and holds versions, flows, connections
  and admission. The true size of today's model is larger than 14,688 lines by an amount I did not measure.
- **The engine's size is built JavaScript, not source,** and counts what is reachable, not what runs.
- **Upstream's Cloudflare runner was read by header only.** It is experimental and was not installed.
- **What a migration should be after the first release** is not decided anywhere (decision 3154 says so).
