# Report: ideal

**Verdict on the hypothesis: it holds for the author's page and does not hold for the durable core.** Everything a
program author reads and types can be handed to Effect: needs, read-only code, errors, schemas, time, wiring. What stays
owned is one small rule that no core Effect module gives: *one input is one step, and one step is one appended line*.
That rule cost 523 lines here. I did not find a way to get it from `Effect.tx`, `Ref` or `Layer` alone, and I did not
test the durable upstream modules (other contenders do).

Everything below marked **finding** has a test or a file. Everything marked **guess** does not.

## The twelve questions

Tests are in `test/`. Run them with `cd lab && npx vitest run contenders/ideal`. 41 pass.

| | Verdict | Test (file: name starts with) | What it shows |
| --- | --- | --- | --- |
| T1 | **holds** | `rest.test.ts`: "T1 a step writes two states" | Nothing visible, nothing stored, and the sender gets the handler's typed error. |
| T2 | **holds** | `crash.test.ts`: "T2 kill Notes at every storage call", "T2 kill the receiver of a connection", "T2 and the replay law" | A save makes two storage calls (read at start, one append). Killed before or after each: the step is whole or absent, never part. The input is not kept by the receiver: the sender gets no answer and sends again under the same id, and it lands once. An event through a connection arrives exactly once. |
| T3 | **holds** | `crash.test.ts`: "T3 interrupt before, between and after" | Before and between the writes: nothing. During the append: the append finishes (it is uninterruptible) and the step is whole. During the host call: nothing, and the lock is released. |
| T4 | **holds** | `rest.test.ts`: "T4 100 saves", "T4 a library's background fiber" | 100 ids. Two processes share nothing. A background fiber cannot write outside a step (there is no API for it), so its write is a step and queues with the others. |
| T5 | **holds** | `crash.test.ts`: "T5 Watch dies while the host scans" | Nothing of the dead step is stored. After a restart the host is asked again. That is safe for a scan because it only reads. For a host call that must not repeat, see `Step.once` under T2. |
| T6 | **holds** | `rest.test.ts`: "T6 the same message twice" | One step. The second send gets the first one's events back, also after a restart. |
| T7 | **a holds, b holds with one word, c holds, d holds, e holds only with a version, f holds** | `evolution.test.ts`: nine tests | (a) a decoding default. (b) `renamedFrom: ["notes"]`; without it the state is silently empty (**breaks**, tested). (c) a union of the new schema and the old one with a transform; the first write replaces the list with the map. (d) the old value stays in the journal, unread. (e) with `version: 2` the old code refuses to start with a clear message; **without it, old code reads new data and its next write drops the new field** (tested as BREAKS). (f) new code opens the same journal. |
| T8 | **holds, with one footgun** | `identity.test.ts`: six tests | Two sequences, two counters. Two declarations of one name in one process fail on first use with a message that says what to do, and nothing is written. Reordering changes nothing. A branch and a loop work (`State.family`). The footgun: `State.make` inside a handler is a new declaration each call and fails (tested). |
| T9 | **holds** | `undo.test.ts`: four tests | Undo takes back three states of three owners in one step, redo puts them back, both after a restart, undo twice, then "nothing to undo". A new step makes redo stale. Events of an undone step **stay said**; undo says `undone`. Notes keeps its sequence out of undo on purpose (`keep`), because an id must never be reused. |
| T10 | **holds** | `test/types.ts` (10 mistakes, each `@ts-expect-error`), `test/COMPILE-ERRORS.txt` | See "How it fails" below. |
| T11 | **holds as designed: it blocks** | `rest.test.ts`: "T11 a slow step" | A process takes one input at a time, so a one-minute host call holds that process and no other. Should it? For state, yes: no retry, so a host call in a step runs once per try. For slow work the answer is to keep it out of the step (a fiber calls the host and sends the result as an input). That pattern is **not** built or tested here. |
| T12 | **holds** | `rest.test.ts`: "T12 Watch's every so often" | The timer is a fiber. The due time is a saved state. Three restarts inside one period: one scan, no repeat, no loss. |

**The two laws.** Stop at every message equals no stop: **holds**, `crash.test.ts` "law: a stop at every message", the
two journals are equal as text. Replay never repeats outside work: **holds from the moment the answer is stored, and
not before**. `crash.test.ts` "T2 and the replay law" shows the one window: the world answered and the process died
before the answer line was appended, so it asks again. `Step.once` also does nothing for a message with no id.

## Owned lines and concepts (facts, not the score)

| Part | Lines of code |
| --- | --- |
| `kalfa/Process.ts` | 336 |
| `kalfa/Step.ts` | 66 |
| `kalfa/Program.ts` | 44 |
| `kalfa/State.ts` | 41 |
| `kalfa/Journal.ts` | 31 |
| `kalfa/index.ts` | 5 |
| **Kernel** | **523** |
| `kalfa/JournalSql.ts` (optional) | 34 |
| Sequence 10, Undo 53 | 63 |
| Notes 43, Watch 36, Brief 32 | 111 |

For scale only, not like for like: `lab/upstream/kalfa-today/count.json` sums to 14,688 code lines for today's kernel,
which does far more (process registry, supervision, links, a host).

**Owned names.** To write Notes an author learns 8: `State.make`, `State.get`, `State.set`, `State.update`,
`Program.make`, `Program.input`, `Process.make`, `send`. The whole public surface is 26: also `State.modify`,
`State.family`, `renamedFrom`, `version`, `Process.connect`, `query`, `deliver`, `history`, `commits`, `position`,
`Step.Reads`, `Step.Writes`, `Step.history`, `Step.revert`, `Step.reapply`, `Step.once`, `Commit`, `Write`, `Journal`,
and four errors (`StateError`, `InvalidInput`, `NewerData`, `JournalError`).

**Timings on this box** (`test/FACTS.txt`): 1,000 saves into one growing list take 1.9 s. Starting over that
1,000-line journal takes 24 ms. Starting empty takes 0.2 ms. The journal is 457 KiB.

## How it fails (the readability test)

The five mistakes an agent or a newcomer is most likely to make when changing Notes:

| Mistake | Caught by | What they see |
| --- | --- | --- |
| 1. Add a field to `Note` | **types**, then **run time** | Every `new Note(...)` stops compiling: `Property 'color' is missing in type ...` (`COMPILE-ERRORS.txt` line for `types.ts(62)`). If the field has no decoding default, the first step over old data fails with `the saved value of state "notes" does not fit its schema: ...["color"]`. Nothing warns before the first run. |
| 2. Add an input | **types** | Returning an event not in `says`, or forgetting to return: an error on the handler. The last line is clear (`Type 'Found' is not assignable to type 'readonly Saved[] \| Saved'`, `Type 'void' is not assignable to ...`), but it sits under 7 lines of `Generator<...>` noise. Two libraries that export one input name: **not caught**, the last spread wins (`mistakes.test.ts`). |
| 3. Add a second sequence | **run time**, partly | `Sequence.make("note-ids")` twice: fails on first use with `two states are named "Sequence/note-ids". Declare a state once and share it, ...`. Using one sequence value for both kinds of id: **not caught**, and cannot be. |
| 4. Rename a state | **not caught** | The renamed state is new and empty. No error, no warning (`evolution.test.ts` "T7b the mistake"). The process learns of states only when they are used, so it cannot tell a renamed state from a retired one. This is the worst of the five. |
| 5. Call another process from a handler | **not caught** | It compiles and runs. The other process commits even if this step then fails (`mistakes.test.ts` "mistake 5"). The right way is to return an event and connect it. Nothing in the types pushes an author there. |

Other compile errors a newcomer meets, all in `test/COMPILE-ERRORS.txt`: a missing host layer (`Type 'Worktree' is not
assignable to type 'never'`, at the end of a long line), a write in read-only code (`Type 'Writes' is not assignable to
type 'Reads'`), a wrong payload (`'txt' does not exist ... Did you mean to write 'text'?`), a connection to an input
that cannot take the event (`Type '"changed"' is not assignable to type '"heard"'`).

What a person is told: when a step fails, the handler's typed error. When saved data is newer than the code,
`process "notes-1" was saved by version 2 of "notes", and this code is version 1. Run the newer code.` When a message
through a connection is refused, a line with `failed` in the receiver's journal and a logged warning, and the connection
moves on (`rest.test.ts` "a message the receiver refuses"). The refused message is not retried.

## What it leans on upstream

| Module | Used for | Stability marker in 4.2.2 source |
| --- | --- | --- |
| `Effect`, `Context`, `Layer`, `Cause`, `Schedule`, `Clock`, `Duration` | everything | stable |
| `Schema` (`Class`, `TaggedClass`, `TaggedError`, `toCodecJson`, `fromJsonString`, `decodeTo`, `withDecodingDefaultKey`) | every boundary, the stored form, evolution | stable (each checked at its declaration) |
| `JsonPatch` (`get`, `apply`) | the write set | stable |
| `Semaphore`, `PubSub`, `Stream` (`unwrap`, `fromSubscription`, `concat`, `filter`, `runForEach`) | the lock, delivery | stable |
| `effect/sql` `SqlClient`, `@effect/sql-sqlite-node` | the optional SQL journal only | **unstable** |

No private field, no internal import. The upstream clone was used only for reading; all facts above were checked in
`lab/node_modules/effect/src`.

## What an Effect author would find surprising or unidiomatic

- A handler is a bare generator passed to `Program.input`, not `Effect.fn("Notes.save")`. The kernel adds the span.
- Events are **returned**, not emitted. An input that lists events must return, `[]` for none.
- A program is a value, not a `Context.Service`, and a process is made by an effect, not a `Layer`. (Wrapping
  `Process.make` in `Layer.effect` is one line, and I did not find a reason to own it.)
- A state is not a `Context` key and not a `Ref`. It only looks like one.
- Inside the kernel, a failed decode travels as a defect and becomes a typed `StateError` at `send`. This keeps
  `State.get` free of an error type. An Effect reviewer would ask for the error in the type.
- `send` encodes the payload and the step decodes it again, so there is one door for local and remote senders.
- The kernel keeps its memory in a closure variable under a `Semaphore`, not in a `Ref`.
- `Process.deliver` is typed `Effect<ReadonlyArray<unknown>, unknown>`.

## The strongest argument against this model, as its critic would write it

"You did not hand the programming model to Effect. You wrote a small event-sourced actor (a journal, a fold, a message
id table, an outbox cursor) and dressed it in Effect types. That is exactly the thing `effect/cluster`, `effect/workflow`
and `effect/eventlog` exist to be, and you did not use one line of them. Your 523 lines are small because they stop where
the hard parts start:

- The journal never shrinks. Start time and Undo both read all of it, and all of it sits in memory. There are no
  snapshots. Your own first run wrote 44 MiB for 1,000 notes before you switched to patches, and each save still
  encodes and diffs the whole list (1.9 ms a save at 1,000 notes, growing with the list).
- One input at a time means one slow host call stops a process. Your answer, 'keep slow work out of the step', is a
  pattern you did not build.
- Your replay law has a hole between the answer and its line, and `once` is silent when the message has no id.
- A refused message from a connection is dropped after one try. A defect in a handler kills the connection's fiber
  and nothing restarts it.
- Identity by name is checked lazily and at run time. A rename loses data without a word. Old code on new data
  loses a field without a word unless someone remembered to raise a number.
- Nothing stops a handler from calling another process, and when it does, all or nothing is gone.
- Args are not saved, inputs have no declaration apart from their code, there is no remote sender, no shard, no
  supervisor. Add those and you are back at today's size.

And 'returns its events' reads well in Notes, where every handler says one thing. It will read worse the day a step
must say something from inside a library."

My reply, for what it is worth: the first four are true and are the price list for a product. The claim worth keeping
is narrower: with the step as one appended line, Undo, the outbox, the dedup table and the audit trail were not four
features. They were four readers of one value.

## What surprised me

- **The write set as a value made Undo a stranger's library with no kernel hook**, in 53 lines. Today's design and my
  own first guess both expected Undo to need one.
- **Upstream `JsonPatch` is stable and was the right write set.** Swapping before and after values for patches took
  ten minutes and cut the journal from 44,777 KiB to 457 KiB and the start from 464 ms to 24 ms.
- **`needs`, read-only and typed errors needed zero owned code.** They are `R` and `E`.
- **The whole thing type-checked nearly first time against Effect 4.2.2**, including a generator-typed
  `Program.input`. The types an author meets are ordinary.
- Rival B in `SKETCH.md` (a process as a hand-written service, no `Program` at all) is tempting and wrong for a thing a
  person wires up: with no input schema there is nothing to connect to.

## What this cannot tell us

- Whether `effect/cluster`, `effect/workflow` or `effect/eventlog` could carry the one-line step with less owned code.
  I did not try them.
- Whether a weaker agent changes Notes correctly from the one page. The five mistakes are my guess at the likely
  ones, not a measurement. No blind reader has seen these programs.
- How it behaves across machines, on Durable Objects or in a browser, or with a journal that is months long.
- What is lost against the laws today's `@kalfa/program` pins. I did not walk that list
  (`lab/upstream/kalfa-today/laws.tsv`).
- Whether returned events survive real programs. All three programs here are small.
- **Guess, not tested:** snapshots would be one more line kind (`snapshot`) and about 30 lines. Moving slow host calls
  out of steps would need a small owned helper. A remote sender would need Rival A's split.
