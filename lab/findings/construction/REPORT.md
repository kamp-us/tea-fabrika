# Can construction carry the names of a program's states?

Branch `claude/lab-x-construction`, folder `lab/findings/construction/`, 25 December.

## Latest

**Done.** Every run this report names has passed on the final kernel.

**Added: a reply is not an event** ([the section](#one-answer-one-event-one-output)). The benchmark folded three things into `found`. Taken apart, each has its own rule:

| | One search answer | One archive event | The active notes |
| --- | --- | --- | --- |
| For whom | the caller, matched by `ref` | whoever listens | whoever asks, now or late |
| Two searches at once | each gets its own | not concerned | not concerned |
| The reply was lost, asked again under the same `ref` | the same answer from the record, and nothing runs | nothing is said twice | read again |
| After a reopen | the same answer | a late listener hears it from the record | what is true now |

**Effect's codecs are enough for the page:** upstream's `Rpc.make` and `RpcGroup.make`, unchanged. **Kalfa must own three things:** the caller's `ref`
as the message's id, the answer saved in the same entry as the step, and carrying a request and its answer between two processes. In
this kernel the first was there, the second is one field, and the third is a library function.
**The reader's reason for ruling out `RpcGroup` no longer stands for what a program is asked. It still stands for a whole program,** which also has
events, outputs, arguments and saved state.

## Answer

**No, a second list of states is not necessary, for any of the three checks.** If a program's states are made while the
program is constructed, the kernel knows every name before the first step, and each name is written once.

```ts
export const NotesLayer = Notes.toLayer(Effect.gen(function*() {
  const notes = yield* State.make("notes", Schema.Array(Note).pipe(Schema.withConstructorDefault(Effect.succeed([]))))
  const ids = yield* Sequence.make("note-ids")   // makes its own private state
  const undo = yield* Undo.make()                // makes its own private state
  return undo.around({ save, find, archive })    // the handlers, which use the three values above
}))
```

This is how a `Ref` is made inside a `Layer.effect`. The handle that `State.make` returns is the only way to the value, so
a state cannot be used without the kernel having been told of it.

**There is one condition, and it is the whole choice: the declaration moves.** Today a state is declared beside the program, at the
top of the file. A state declared there, tied to nothing, and used inside a handler cannot be seen by the kernel until a step touches it. I found
no way round that. So the choice is between a list and a move (or a tie to the program, way 5 below, which I like less):

| Check at the start                            | States beside the program, no list                    | With a list (`uses`)          | States made in construction |
| --------------------------------------------- | ----------------------------------------------------- | ----------------------------- | --------------------------- |
| Two states with one name                      | late, and two lives can share the value               | yes                           | **yes**                     |
| A saved name that nobody has (a rename)       | no: it reads as fresh, in silence                     | yes                           | **yes**                     |
| Saved data this code would drop               | at the first touch, still before any write            | yes                           | **yes**                     |
| Can the author forget to say a name?          |                                                       | yes, and it does not compile  | **no, there is nothing to forget** |

**Only the second check truly needs all names at the start.** The third needs a strict read before the first write and no names at all, so
today's product could have it with no change to the author's page. The first can also be had by saving each name's owner with it.

**What Effect can own, and what Kalfa must.** Undo restores its private history from saved bytes with `effect` and `Schema` alone. What
it lacks is one atomic write with the notes: without that, a stop between the two makes undo take back the wrong step (example 1).

**It is not a hook.** A state is known by its name. Its place, the order of the lines, loops and helpers change nothing, and there is a
test for each ([below](#it-carries-no-rule-of-order)). The one price: a state that was saved must be made at every start. Under a condition that is false in this life, the
start is refused. It does not read as retired, and nothing is lost.

**Decision 1825 keeps its rule and loses some of its consequences.** "Declared once" stands, and so do emitted events and one active
writer. What a state declared beside the program has and this form does not is in [a table below](#against-decision-1825). A person
should decide whether that is a change of the decision. I think the rule stands and its page needs a note, where a list would go against its reason.

**How sure.** That it can be done: very sure, it runs. That a state tied to nothing cannot get the second check: sure, since
one test shows two histories that differ and look the same to the kernel (way 9 below). That authors will find it as easy as today's
form: not tested.

**What I recommend:** drop `uses: [...]` from the draft's recommendation 6 and keep its three refusals. Make states in construction. Why:
it gives the same refusals, and there is no list to keep in step with the code. It also breaks the product's build proof for the listener,
which must then be got another way (see the table on 1825). It costs a move of 33 declarations in 25 files
(counted by text search, tests left out; the first push of this report said 23 in 15, which was a counting mistake), and `Program.implement` must take
an effect that builds the handlers. Fairly sure.

## The five examples

Each is one test file in `examples/`. Run them with the commands at the end.

**1. Undo restores its private history with `effect` alone** (`1-private-history.test.ts`). `lib/UndoHistory.ts` is the library's schema and
its moves, 23 lines of code, and it imports only `effect`. Undo and redo go on from saved bytes, and two copies with the same notes undo
differently. What Kalfa still has to supply, each seen by its lack:

- **One write for both.** With the notes and the history in two writes, a stop between them makes undo take back the wrong step (last test).
- **What the step changed,** in states the library does not own. In this example the program hands it over by hand.
- **The right to write it back** into those states.
- The bytes at the right time: before the first step, and from the newest owner only.

**2. Renaming** (`2-rename.test.ts`).

- `const notes` to `const cards`: the saved rows are equal, and each version opens what the other saved.
- The saved name, with nothing said: refused before the first write. The file is unchanged, **a copy that is running goes on**, and the old
  code opens the data again and undoes twice.
- With `renamedFrom: ["notes"]`: notes and history are kept. The case from the agent experiment (open old notes, save one, press undo)
  gives back the two old notes. Redo works after another reopen.
- The rename is saved. So the option can be deleted later, the old history still reads, and old code is refused with the reason.
- A library's private name can only be renamed through the library. `Sequence` takes `renamedFrom` and passes it on. A library that has no
  such option gives a refusal, never a loss.

**After a rename is on record, the old code cannot open the process.** That is on purpose, and it means a rename has no way back
except another rename.

**3. Fresh is not saved** (`3-fresh-or-saved.test.ts`). `withConstructorDefault` says what a fresh process starts with. `State.make` does not compile
without it, and a decoding default does not count. Where mixing them goes wrong:

| Mixed up                                                        | What happens                                                                 |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| A decoding default used as the fresh value                      | saved data that lost the field reads as new, and an id is given twice        |
| A constructor default for a field that is new                   | fresh processes work, and every old one is refused. Loud, but tests on fresh data pass |
| A decoding default that is not a constant                       | each open reads another value                                                |
| The fresh value worked out at each open, and not saved          | new code with another default changes a process that is already running       |

The last one is how the ledger candidate works, and the test shows it jump from 1 to 100. Here the fresh values are made once and saved
with the first open. From then on only decoding applies. A state for each key (a family) is the exception: its keys are
not known at the start, so its fresh value is worked out until its first write.

**4. A library with private undo, and no list** (`4-construction.test.ts`). `programs/Notes.ts` names no state of its libraries, and all three names
are on record at the first open. Each check has a test that it stops the start with nothing written. Also there:

- A library that was taken out is refused by its private name, until the program says `State.retire("@kalfa/undo/stacks")`.
- A state made only behind an `if` is refused on the starts that skip it. A false alarm, but loud, and nothing is lost.
- A state made inside a handler does not compile where the program is started. Forced past the compiler, it is a defect.

**5. A fresh process has its own history** (`5-own-history.test.ts`). Two processes side by side from one program value, and one made after
another has run, share no history and no counter.

## It carries no rule of order

`examples/6-order.test.ts`, 19 tests. Each starts from a process that holds a = 1, b = 20 and c = 300, saved by three lines in that order.

| How the states are made                                             | What happens                                                                         |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| The lines in another order, or a new state put before them          | the same values                                                                      |
| In a loop, turned round. In helper functions. All at once, finishing in the order c, b, a | the same values                                                |
| Under a condition that holds                                        | the same values                                                                      |
| **Under a condition that is false, and it was made before**         | **refused at the start: `no state is named "c", and one is saved`.** Nothing is written, and its value is there when it is made again |
| The same, though nothing ever wrote to it                           | refused too, since its fresh value was saved when it was made                        |
| Left out at the first start and made at a later one                 | fine, it starts fresh then                                                           |
| Two lines with one name, one declaration made twice, one line run twice by a loop | refused at the start: `two states are named "a"`                       |
| A loop that no longer reaches a saved name                          | refused at the start                                                                 |
| In a handler                                                        | does not compile, and is a defect if forced (example 4)                              |
| **In a forked fiber that comes after construction ended**           | a defect in that fiber alone. **A fresh process starts without the state and nobody is told.** With data under the name, the start is refused |

So a condition is a price and not a hole. A program behind a flag must make the state always and put the condition where it is used. The
same start would be refused with a list whose entry is behind the flag.

The forked fiber is the one quiet case. No saved data is at risk in it, since nothing can be written through a state that was not made.

## Against decision 1825

"Declared once" holds: one line gives the name, the schema and the fresh value, and a second one is refused. What moves is where the line works.

| Today, with a state declared beside the program                    | Made in construction                                                                                                          | How I know                       |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| One declaration used by two programs, or by two files              | **has.** `State.make(...)` is a plain value, so it can sit in a shared file. Each program makes it once, and hands the result to its other files | `6-order`, first HAS             |
| A library's state used outside a handler                           | **has,** in work that construction starts. Not from outside the process                                                       | `6-order`, second HAS            |
| A clash of one name and two types does not compile                 | **loses** the compile error, **gets** a refusal at the start for every clash, also of one type                                | example 4                        |
| The state shows in a handler's requirements and on the program's type | **loses.** They say only "reads" or "writes"                                                                               | `6-order`, first LOSES           |
| A test runs one step from the states it names, and reads them after | **loses.** There is no declaration to name them by. A test goes through inputs, or the program hands the handle out          | `6-order`, second LOSES; `kalfa/program/src/ProgramTest.test-support.ts` |
| The build reads the states from the source                         | **loses,** see below                                                                                                          | I ran `scan` on both forms       |
| The kernel knows every name before the first step                  | **gets** it                                                                                                                   | example 4                        |

**The build already makes a list, and nobody writes it.** `kalfa/os/src/build-states.ts` reads a program's source for its states, and its
caller says that only a proved build may replace a service that has already written state (`build-api.ts`). It is a tenth way. It needs each state
at the top level of the entry, and gives up on any import but `@kalfa/program`. I ran it on the 18 pack entries that hold the text
`State.make`: **it proves one, the listener.** On a small entry it finds a state declared beside the program, and finds nothing once a library is imported or
the state is made inside a function. So it cannot serve Undo, and construction would take the listener's proof away. The names and
schemas that construction gives at run time are the same facts, but someone must feed them to that check. I did not look into how.

## One answer, one event, one output

The question comes from `.kalfa/decisions/0020-programs-meet-by-mail.md`: a reply is matched by `ref`. The product's glossary has the word for it, a
**call**, "Designed, not built yet" (`kalfa/program/GLOSSARY.md`). This is an added comparison. The benchmark's scores stay as they are.

The two pages side by side are [`programs/Notes.ts`](./programs/Notes.ts) and [`programs/NotesWithReplies.ts`](./programs/NotesWithReplies.ts), 48 and 42 lines of code:

```ts
// Notes.ts: a search says something to whoever listens
inputs: { find: { text: Schema.String }, ... },
events: { found: { text: Schema.String, notes: Schema.Array(Note) }, missing: { id: Schema.Int }, ... }

// NotesWithReplies.ts: a call has an answer, an event is news, an output is read
const Search  = Rpc.make("search",  { payload: { text: Schema.String }, success: Schema.Array(Note) })
const Archive = Rpc.make("archive", { payload: { id: Schema.Int }, success: Note, error: Missing })
const Active  = Output.make("active", Schema.Array(Note))
events: { archived: { note: Note } }
```

**What was run** (`examples/7a` to `7e`):

| Case | What happens |
| --- | --- |
| Two searches at once, one caller | each answer goes to its own search. Also when both ask the same text |
| The caller goes before it hears | the same `ref` gives the answer on record. For a save there is no second note |
| Notes changed in between | the old `ref` gives the old answer, true at its own step. A new `ref` or the output gives today's |
| The stop comes before the step is kept | the message is safe, the step runs once after the reopen, and the same `ref` gets its answer |
| A typed failure | is an answer too: `Missing` stays the answer of its `ref`, after the note exists as well |
| One program searches another by mail, twice at once, with a stop at write 1 to 12 and a reopen | both answers arrive, once each, each at its search |
| An archive | is told once to two early listeners and a late one. Asked again, failed, or searched: nothing is told |
| The output, read while a step is half done | the last kept step, with no wait. It leaves no row |
| With `found`, two callers search the same text | a listener gets two equal events, and nothing in them says whose they are |

**What a reply type buys.** The caller's type is `ReadonlyArray<Note>` in place of any number of eight events. `missing` becomes a typed failure in place of
an event the caller must look for. A handler that forgets its answer does not compile. Others no longer hear each search, so Brief would not need its rule "keep only a full
list": it could read the output. **To be fair to `found`:** `send` in this kernel already gives a sender its own step's events again under one id. So the
match and the saved answer were there. What was missing is the type, and the quiet for everyone else.

**What it costs.** Every answer stays on record with its step, so a search that finds 10,000 notes saves them, as `found` does. An
old `ref` gives an old answer, which surprises whoever wanted a fresh one. Between programs the answer is a later message, so
the asking program keeps what it asked under its `ref` (`programs/Desk.ts`). And there are three words to learn where there was one.

**What needs the runtime, and what does not:**

| Part | Who | Size here |
| --- | --- | --- |
| Payload, answer and failure schemas, and the saved form of an answer (`Rpc.exitSchema`) | Effect | 0 |
| Handlers that must return the answer, and the caller's types | a library over upstream's types | in `lib/Call.ts`, 89 lines of code with the carrying |
| `ref` is the message's id, and one id is one step | Kalfa, had it | 0 |
| The answer is kept in the step's own entry | **Kalfa's kernel** | one optional field |
| Carrying a request and its answer between processes, once each | Kalfa, as a library over the inbox | in `lib/Call.ts` |
| An output is read from kept steps, outside a step | **Kalfa's kernel** gives the read. Naming it is a library | one method, and `lib/Output.ts`, 11 lines of code |

The three kernel files changed by 18 lines added and 3 removed for all of this.

**Can upstream's own client run on it?** Yes. `7e` puts upstream's `RpcGroup` handlers and client over the saved process with the same declarations. But
upstream's request id does not name a call for good: asked again by the client, a save made a second note. The caller's `ref` has to
travel by hand, here in a header. An upstream `Rpc` can also take a `primaryKey` from its payload. I did not try that.

**Limits.** `ref` is the whole match. Two callers that pick one `ref` and ask the same get one answer, and with another question the second is a
defect. Mail between programs puts the sender's id in front, and a direct `ask` does not. There is no time limit on a call, though the glossary asks
for one. What a refused step should tell a calling program is my own choice (a defect in its answer) and has no test. Nobody checks who may ask.
`effect/rpc` is marked unstable upstream.

## The ways I tried

In `examples/4-ways.test.ts` unless named. Way 1 runs on the ledger candidate's real kernel. Way 10 is the product's own code, run by hand. Ways 2 to 9 are small models of a
few lines, enough to show the reason and no more.

| Way                                                        | Result                    | Smallest case, or the price                                                                                      |
| ---------------------------------------------------------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| **States made in construction** (`4-construction.test.ts`) | **works**                 | the prices are in the next section                                                                               |
| 1. States beside the program, nothing more                 | cannot                    | two handlers with two states named `count`: use one, restart, use the other, and it counts on from the first     |
| 2. Run each handler once with a stub                       | cannot                    | `if (text.startsWith("#")) touch("tags")`: the stub run never sees `tags`, and good data is refused              |
| 3. The types alone                                         | works at a price          | the compiler has the names and the running program has none. It can force you to write the list, and no more. Two libraries with one name and one value type are one type, so it cannot see that clash |
| 4. One registry for the whole running program              | cannot                    | Notes and Brief both keep `notes`: a false clash                                                                 |
| 5. Through the owner: `const notes = Notes.state("notes")` | works at a price          | declaring changes the program value. A file loaded late breaks a running program, and each library must be told its owner. **The closest to today's page** |
| 6. A layer for each state, whose construction registers it | works at a price          | each state is written twice, to use and to provide. That is the list, though the compiler checks it              |
| 7. A library that takes the program: `Undo.of(Notes)`      | cannot, alone             | it brings its own names, and the program inside stays closed                                                     |
| 8. Library values handed to the program                    | works at a price          | the list again in larger pieces. One that is used and not handed over is not seen                                |
| 9. No names at the start, the owner saved with each name   | works for the clash only  | at the first touch of `cards`, "renamed from `notes`" and "`notes` not touched yet" look the same                |
| 10. Read from the source by the build, as the product does for replacing a service | works for a program with no library | one import of a library, and it proves nothing                                          |

If moving the declaration is not wanted, way 5 is the one to look at next.

## What construction costs

- **A state is not on the program's type any more,** and not in a step's requirements. Today two states with one name and different
  types do not compile. Here every clash is a refusal at the start, also the ones today's compiler cannot see.
- **The names are known only after the program was constructed,** and that needs the host's services. A tool that wants the names without
  running anything cannot have them. The product's build proof for the listener is such a tool. A list could give that.
- **A handle cannot be used from outside.** A page or a test asks through an input or an output, not with `State.get(notes)`.
- **Construction runs before the refusal.** Work it forks can reach outside before the start is refused. An empty step first
  makes it wait (`test/kernel.test.ts`, last test). A library author has to know that.
- **Giving undo its handlers is by hand:** `undo.around({ ... })`, and `...Undo.inputs` in the declaration. Leaving out `around` does not
  compile, since `undo` and `redo` then have no handler. The reading study's `pipe(Undo.undoable)` is shorter. I did not try to have both.

## Snapshot and commit

**The step's entry is the commit, and it alone decides.** Undo's history is in the same entry as the step it remembers. A test reads
the rows to check it.

**A snapshot is a copy here.** In the ledger candidate it was not quite: a lost snapshot stopped the open, and a changed one was believed.
Now each piece carries a print, and one that is gone or does not fit is left aside while the steps are read from the first. With
the snapshots emptied, changed by one word or deleted, the notes, undo, redo and the next id are the same as with them. The print
finds damage, not a forger. This holds only while no old step is ever deleted.

## The three promises

| Promise                             | Test                                                                                                                                                   |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Two writers on one journal          | a copy frozen in a step writes nothing when it wakes. Twelve copies in turn: 60 of 60 messages, once each. A copy that writes between another's look and its first write makes the other look again |
| An accepted input is safe           | the copy dies right after it took the input, new code is refused, and the old code does the input with no sender                                       |
| A host refuses a whole step         | no catch and no retry sees it, and nothing is kept, not in undo's private history either                                                               |

The long runs, all on the final kernel, all passed:

| Run | Result |
| --- | --- |
| Shared suite, C1 to C7, 25 seeds of 40 operations | passes |
| A kill at committed write 1 to 15 of every operation, and at 16 places between statement 1 and 90 | 32 of 32 pass |
| 30 real `SIGKILL`s at uneven moments | 123 saves confirmed, 123 on file, once each, in order |
| Two live Node processes on one file | 436 saves confirmed to the two, all there once, no id twice. The older copy heard `TakenOver` |
| `examples/` and `test/kernel.test.ts` | 78 and 11 tests pass, and `tsc` is clean |

## Bytes and time

The same bench on one machine, saves one after another, no full sync:

| Saves | | Today | Ledger candidate | Construction |
| --- | --- | ---: | ---: | ---: |
| 100 plain | file | 2.3 MB | 0.07 MB | 0.07 MB |
| | open again | 137 ms | 8 to 16 ms (its report) | 16 ms |
| 100 with Undo | file | 32.2 MB | 0.12 MB | 0.12 MB |
| | open again | 1,846 ms | 4 to 7 ms (its report) | 6 ms |
| 1,000 plain | file | 192.4 MB | 0.76 MB | 0.76 MB |
| | open again | 11.1 s | 15 to 16 ms | 10 to 26 ms |
| 1,000 with Undo | file | not run | 1.59 MB | 1.59 MB |
| | open again | | 13 to 17 ms | 10 to 21 ms |
| 10,000 plain | file | not run | 10.19 MB | 10.18 MB |
| | open again | | 65 ms | 119 ms |
| 10,000 with Undo | file | not run | 19.07 MB | 19.07 MB |
| | open again | | 129 ms | 182 ms |

**The checks cost no disk, and about 50 ms at an open with 10,000 notes.** I believe that is because every saved value is decoded once for the check and again
at its first read, which could be made one. I did not measure the parts. The 10,000 rows are one run each, two benches at once, with other tests on
the machine for some of it, so the times are rough and the bytes are exact.

## What Schema did, and what it could not

**Did, so Kalfa need not own it:** the private history's shape and its bytes. The fresh value, apart from the default for old data, and a type
that says whether a schema has one. The refusal of missing and unknown fields, naming the field. `JsonPatch` for a step's changes.

**Could not:**

- **Make two writes one.** Example 1, last test.
- **Know that a name is gone or taken.** A schema sees one value, never the set of names.
- **Follow a rename inside a library's own history.** That history holds state names as plain text, so the kernel translates them.
- **See every field that would be dropped.** With a union that has the old shape first, a strict read passes and the next write drops the
  field, in silence (`4-construction.test.ts`, the test named CANNOT). The second opinion on `record` found the same. A list does not help either.

## What I built on

The ledger candidate, `lab/candidates/ledger/`, since it already runs on the product's Ledger. Its page, steps, patches, tools and
host refusal are used as they are, by import. Three files differ: `kalfa/State.ts` with `kalfa/Names.ts` (making a state, and the checks), `kalfa/Process.ts` (about 55 lines added, 27 removed) and `kalfa/Store.ts` (about 50 added, 40 removed). The main change there is that an
open is now two parts: `look` reads, and `claim` makes the first write. Before, opening took the process from a running copy and only then
looked at the data. **Any design that refuses at the start needs that order, list or no list.**

`test/mutants.mjs` breaks eleven promises one at a time in a copy of the folder. The tests catch each one.

## What this cannot tell us

- **Whether people or agents write this form well.** Nobody but me has written a program in it. The agent experiment was not run on it.
- **Anything about the product's own code.** The count of declarations is by text search. I did not try the form on `Program.implement`,
  and did not size that work.
- **A program with hundreds of saved names.** Every saved value is decoded at each open. The largest here was 10,000 notes in one state.
- **Renaming a family,** or one key of it. Not built. It is refused, not lost.
- **A rename with a changed shape at once.** The parts are there. I did not test them together.
- **Meaning that changes under the same shape** (euros to cents). Nothing here sees it.
- **Ways 2 to 9 on a real kernel.** They are models, and a cleverer version of way 5 may exist.
- One machine, one night, one author who also wrote the tests.

## Run it

```sh
pnpm install --frozen-lockfile                                # at the root
cd lab && npm install && node findings/construction/setup.mjs
npx vitest run findings/construction/examples findings/construction/test/kernel   # seconds
npx tsc --noEmit -p findings/construction
npx vitest run findings/construction/test/conformance         # minutes
npx vitest run findings/construction/test/kills               # minutes
REAL=1 npx vitest run findings/construction/real              # real processes and SIGKILL
node findings/construction/test/mutants.mjs                   # half a minute
node findings/construction/bench/measure.ts undo 1000
```
