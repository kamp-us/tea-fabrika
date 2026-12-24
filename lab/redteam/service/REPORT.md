# Second opinion on "service", the control group

**Verdict. The core is sound: one step is one appended record, and I could not break that with one copy of the process
running. The claim "holds all twelve questions" is not sound.** Five rows stand (T1, T3, T6, T11, T12), three stand
only for one operating system process (T2, T4) or with a larger window than reported (T5), and four break (T7, T8, T9,
T10). The worst finding: two operating system processes that write to one log file lose messages that were already
answered as durable, about one in four in my runs.

For the product: today's Kalfa is right where this prototype went its own way (a newest owner, a compile-time check on
state names), and has the same hole in one place (old code drops a new field, not run by me).

Run everything from `lab/`:

```sh
npx vitest run redteam/service                      # 52 tests, about 25 seconds
npx tsc --noEmit -p redteam/service                 # the type experiments
bash redteam/service/fix/run.sh                     # the small fixes, on a patched copy of the kernel
node redteam/service/measure.ts                     # what a save costs (needs 1 GB of memory), output in MEASURED.txt
```

A test named BREAKS or WEAKER passes when the failure shows. A test named CONFIRMED passes when the claim holds. What I
read and did not run is marked **read**. What I believe and did not show is marked **guess**.

## The shared suite

`conformance.test.ts` over `driver.ts`, on the prototype's file store: **C1 to C6 all pass**, 25 seeds of 40
operations each (6 seeds for each call number in C4). No failing seed. C4 stops at storage call 4, and one operation
here makes more calls, so I ran calls 5 to 16 as well (6 seeds each). The test counts the kills that really fired: 240
at each of the first calls, 97 at call 16.

What the adapter had to settle:

- **Storage calls are counted whole**, the read inside `Store.wait` included. The builder's kill tests leave it out.
- **`poll` does not exist** in the prototype's Watch, which only runs on a clock. The adapter adds one input with the
  builder's `tell` copied word for word. The real timer is tested apart (`host.test.ts`).
- **A `find` is not a step to undo** here, and an id is never given twice. Both are defensible.
- **Search ignores case.** The suite draws lower case only, so it does not matter.

## The twelve questions

| | Verdict | What I ran |
| --- | --- | --- |
| T1 | **Confirmed**, weaker in a wrapper | C1. A wrapper that retries a step keeps the writes of the failed tries: one step counted 3 (`edges`, "in a wrapper"). A background step that dies is told to its caller, but one that writes a bad value stops the whole process |
| T2 | **Confirmed for one OS process, broken for two** | C4 to call 16. 20 lives ended by a real `SIGKILL`: every answered save is there, under its id (`real`). Two processes posting to one log: 698, 645 and 787 of 3,000 answered messages lost |
| T3 | **Confirmed** | C4, and the builder's tests, which ask a fair question |
| T4 | **Confirmed inside one OS process, broken across two, weaker than today's rule** | C5. 150 seeds of three live copies: nothing lost or doubled (`fuzz`). See "Two copies" |
| T5 | **Weaker than claimed** | The report says no kill point lies between the host's answer and its record. There is one, and the builder's own sweep passes it, but counts only the asks after the restart. Counted over both lives, the host is asked twice (`host`) |
| T6 | **Confirmed** | C3. But one event connected to two inputs of one receiver reaches only one: both messages get the same id (`runners`) |
| T7 | **Broken** in b, e and f | Six counterexamples below |
| T8 | **Broken**, as the builder says and once more | One name and one shape share a value in silence. New: a read from outside can claim a name and stop the program |
| T9 | **Broken** when combined | Holds alone. Breaks with a rename, with a timer and with a second Undo. The cost is out of reach |
| T10 | **Weaker than claimed** | Four mistakes that compile and fail when run |
| T11 | **Confirmed** (read, not driven by a new test) | A step is serial. A step slower than another copy's tick never lands (`runners`) |
| T12 | **Confirmed**, with one hole | Killed before each storage call of a tick: each change told once (`host`). One defect in the host ends the polling for good, and the process looks well (`edges`) |

**Law 1** (a stop at any step is the same run) holds for a clean log and breaks on one repeated line. **Law 2** (outside
work is not repeated) holds only where the author wrote `Step.once`, and for one copy only.

## The counterexamples that matter most

### 1. The file store loses answered messages (`real/real.test.ts`)

`append` reads the file, then asks for its size, and cuts the file when the two differ, to remove a torn tail
(`kernel/Store.ts`, `layerFile`). When another process appends between the two, the "torn tail" is that process's
whole record. This needs no second copy of a program: a connection in one process that posts to a receiver in another
is the design's normal path. Two copies of Notes on one file did worse: in every run one copy hung for good (50 and
53 of 100 saves answered in the two runs with this test).

Also, a running process never takes a message posted from another OS process. The builder said `wait` only wakes in
its own process. The result is a message that sits in the log until something else happens there.

**Property or bug?** The race is a bug of the file store, not of the log model. But the model asks its store for one
promise only, "whole or nothing", and that is too little. It needs "only if the log still ends where I think it does".
The "ideal" prototype asks for exactly that: its append carries the line number and is refused on a conflict.

### 2. One repeated line throws good steps away (`store.test.ts`)

A step stores `base`, the length of the log when it began, and counts only when no other step landed since. That is a
**place in the log**. Repeat one line, and every later place is off by one, so steps that stood next to each other now
look like rivals. Ten notes saved at once, then their second line repeated: five good steps are dropped and run again.
The result is 14 notes, and id 10, already answered for one note, now belongs to another. A repeat did this at 18 of
the 21 places in that log. In a quiet log, with one save at a time, a repeat is harmless.

Related: a store that appends a record twice (a retry after a lost answer) makes one background step count four times.
A lost line, or a step that lands before its own input, runs an old input again without a word. No record says which
one it follows.

A half line in the middle and a blank line are refused by name (`Corrupt`). A half line at the end, a lost last
newline and CRLF are read well.

**Fix, tested:** name the step before by its key, not by its place. A repeated line is then known as itself, and a gap
is refused by name.

### 3. Two copies: weaker than "the newest open owns the journal" (`runners.test.ts`)

Inside one OS process the state itself is safe. What goes wrong is around it, because the older copy is never told to
stop:

- **After an upgrade the old copy goes on.** It answers `saved`, writes the note under the state's old name, and the
  new version never sees it and deletes it at its next write. An input sent through the new version's handle may also
  be run by the old version's code, and the caller then dies on an event it does not know.
- **A connection delivers what was never said.** `Connection.make` reads every step record, the dropped ones too. So
  Brief hears a change twice when Watch had two copies. The comment "every reader of the log drops the same loser" is
  not true of the prototype's own reader.
- **Outside work is done by both.** With `Step.once`, both copies ask, and the later answer replaces the recorded one.
  Two copies of Watch asked the host 18 times where one asked 6.
- **More than half of the steps were waste** in the random runs: 6,008 dropped for 4,650 that counted.

Today's product refuses the older copy's next save with `TakenOver` and runs no more of its code (guarantees G9.1 to
G9.3 in `lab/upstream/kalfa-today/GUARANTEES.md`, read). **Fix, tested:** an `open` record, and a step that names its
open. This ends the older copy, as today's does.

### 4. Evolution (`evolution.test.ts`)

- **Old code meets a new field (a with e).** The builder's test for (e) raises the version number. The builder's own
  way to do (a) does not. Then old code reads the new notes, says nothing, and drops the field at its next write. The
  other worker's tests of today's product name the same break (branch `claude/lab-x-today`, read). **Fix, tested:**
  one decode option, `onExcessProperty: "error"`, turns it into a refusal that saves nothing.
- **Undo after a rename (b with T9).** Undo stores states by name. After the name moves, it can say `undone` and change
  nothing. This needed a move that Undo did not see. When Undo saw the move, it worked.
- **`clear` on a renamed state brings the old value back.** Shallow, fix tested.
- **A new state that takes an old name is deleted** by every write of the state that once had it.
- **Pending inputs are thrown away (f).** The builder's guess, now shown: an input that was answered as durable is
  consumed as `Refused` by a version that takes another shape. Going back to the old code does not bring it back.
- **Events are read through today's schema (f).** After one event changed, `process.events` dies, a repeated `call`
  dies, and every connection from that process dies at its next start, because a connection reads the log from the
  first line. The rest of the process works, so nothing says so. The builder's test of (f) never asks for the events.

### 5. The surface (`edges.test.ts`)

- **Read-only code can stop a program.** `process.read` of a state with the right name and another shape claims the
  name. The program's own next step then dies as `Duplicate`, and its input blocks the process. Shallow, fix tested.
- **`process.read(x)` is not lazy.** It holds the states of the moment it was built, so a view run twice answers with
  old data. Shallow, fix tested.
- **A value the types allow and the schema does not** (`save` with an empty text) is a defect for the caller, not the
  typed `Refused`.
- **Two mistakes compile and die at run time:** a state used in `background` without `Self.run` (the fiber ends with no
  word), and `Process.Self` in a handler (the process is blocked).
- **`Step.once` with one key used twice** in a loop gives the first answer to both. In a background step it records
  nothing.
- **`Step.restore` checks nothing.** A library can store a value that no schema reads, and the process is blocked after
  every restart.
- Past the types: an open JSON state changed in place is new in memory and old on disk.

## The questions my mission asked

### Is it true that "a state is its own requirement" does almost no work?

**True of this prototype. Not true of the product, and the prototype is the one that lost something.** All of it is in
`types.ts`, with the errors in `COMPILE-ERRORS.txt`.

| Mistake | Per-state type | Two plain markers ("in a step", "may write") |
| --- | --- | --- |
| Read-only code writes | caught | caught, and the error is shorter |
| A state used outside a step | caught | caught |
| One name, two types | **caught in the product** (`StateClash` in `kalfa/program/src/Program.ts`, law T3). Compiles here, then blocks the process at run time | cannot be seen |
| Code that touches a state its signature does not name | **caught** | cannot be seen |
| One name, one type, two libraries | not caught by either. The product stops at the second declaration's first touch. The prototype shares the value | not caught |
| A state in `background` | not caught, since `Process.make` takes every state out | could be caught |

Eight lines of the product's check, put on the prototype's own types, give `two states are named count` at compile
time. So the machinery is worth keeping for two things: the name clash, and a signature that says what a piece of code
may touch. If the product would not use either, the two markers are the better design.

### Undo through a wrapper, against the write set as a value

The wrapper is the weaker choice, on four counts:

1. **Order.** With two wrappers, the order they are nested in changes the result, and both orders compile. Audit inside
   Undo: undo erases the audit line. Two Undos in one program: one takes back the other's book-keeping. In one order
   neither gave its state back, in the other only one did (`edges`, `audit`).
2. **What it can see.** It sees background steps first (the builder's finding). It never sees a failed step or a
   refused input, it does not know which input runs, and it cannot read the events.
3. **It can run the step twice**, and then failed tries leak in.
4. **Cost.** Undo stores whole values, before and after, for 100 steps, inside a state that is saved whole at each
   step. The builder's speed test uses `find`, which changes nothing.

| 400 saves of a 40-letter note | Log | Time |
| --- | ---: | ---: |
| This prototype, with its Undo | **975 MB**, 5.5 MB for the next save | 23 s, and 9 s to open again |
| This prototype, no Undo | 6.4 MB | 0.2 s |
| "ideal", with its Undo | 0.23 MB | 0.4 s |

On the file store, 100 saves with Undo took 6 seconds.

"ideal" keeps each step's write set in its history, as patches. Its Undo reads the history, wraps nothing, and stores
only step numbers. My audit trail there is a six-line view with no state at all. The two differ in two ways at once
(wrapper or history, whole values or patches), so I cannot say how much of the size each one explains.

**Undo and a timer do not mix** in either telling (tested here only): undo took a tick back, and Watch's change was
told twice.

### Can the types make it impossible to forget `Step.once`?

**Yes, for every host service a program declares. No, for work that names no service.** `lib/Recorded.ts` does it on
the public surface with no kernel change: `once` marks what its effect needs as recorded, and `implement` refuses a
handler with an unmarked service left. The error ends with `OutsideWorkMustBeRecorded<Mailer>`. A crash test in `host`
shows it works. A bare `fetch` in an `Effect.promise` still compiles, and so do the clock and random numbers. It does
not close the window of T5, it does not help in a background step, and keys can still clash. **I would take this into
the product's thinking: it is cheap, and it turns law 2 from advice into a rule.**

### What the 792 lines buy

Counted by `lines.mjs`. The ranges are mine, the upstream names are the builder's or the other prototypes' (read).

| Lines | What | Could something else do it? |
| ---: | --- | --- |
| 204 | Types a program author meets: `State` 84, `Program` 77, the public types of `Process` 43 | Partly. `Rpc` for inputs with payloads and errors (**guess**) |
| 150 | The log: record schemas 37, the fold 50, `Store` 63 | Yes. The "sql" prototype keeps no journal at all. `EventJournal` is the Effect candidate |
| 102 | The mailbox: post 16, take 13, loop and wake 22, call 15, background 12, the handle 24 | Yes, mostly. A cluster entity's mailbox. That kernel is 147 lines in all |
| 101 | The step: commit and failures 48, read and write 53 | Partly. `Effect.tx` with `TxRef` gives the buffer, not the durable append |
| 47 | Codec cache 20, reaching the buffer 27 | Plumbing |
| 43 | `Connection` | Partly, cluster messaging. This one has three of the bugs above |
| 40 | A library's view of a step: the write set 16, `Step` 24 | No. This is Kalfa's own |
| 39 | Opening: fold, program name, retired states | Mostly Kalfa's own |
| 30 | Named refusals: `Newer`, `Unreadable`, `Duplicate` | No, and worth it |
| 17 | `Step.once` | Yes. `Activity` in `effect/workflow` |
| 13 | One name, two shapes, found at run time | The product does it at compile time |
| 6 | Exports | |

So about 380 lines are types, naming, refusals and plumbing that any model needs in some form, and about 410 are the
log, the mailbox, the step, delivery and `once`, where upstream has a candidate for most. **The lost messages, the
repeated steps and the bad deliveries all come from that second part.** The evolution breaks do not. The rule for two runners costs under ten lines, and it shows: it is the thinnest and the weakest.

The fixes in `fix/apply.py` add 26 lines (818). They close counterexamples 2 and 3, the silent field drop, `clear`, the
two `read` bugs and the double connection. Five of the builder's own tests then fail, as expected: four count log
records, and one asserts that both copies go on. The file store race, Undo, pending inputs and changed events are not
fixed. The file store should not be patched: a store with a conflict check (SQLite, or a Durable Object) replaces it.

## The four patterns

1. **Same name, same schema, one state in silence:** yes. The product stops, but its worker's tests show that a state
   made per key in a loop then needs a cast and dies (read). Neither has a good answer to both.
2. **Old code drops what it does not know:** yes. One decode option closes it.
3. **Undo and things that only count up:** yes, with a timer. Notes is safe only because its author wrote `except`.
4. **Outside work repeats:** yes, unless wrapped. The types can demand the wrapping.

## A stranger's library

`lib/Audit.ts`, an audit trail, is about 25 lines, and it works. I had to give up on three
things: the name of the input, failed and refused inputs, and the events. I had to know about Undo to get the nesting
right. The surface is missing one thing: **the finished step as a value** (input, writes, events, how it ended), for a
library to read afterwards.

## Read as a newcomer

What confused me most:

1. `State.Any | State.Write` is asked for everywhere and can be provided nowhere. No Layer gives it.
2. `base`. The comment says two runners cannot both win. It does not say that the check leans on places in the log.
3. Four ways to run code on a process (`call`, `run`, `Self.run`, `read`), each with other rules for failure.

The mistake I really made: I assumed that `next.call(...)` runs the code of `next`. With two copies alive, either may
take it, and my first version of that test failed for that reason.

Notes itself reads very well. I needed no help with it.

## What should survive, and what should not

- **Survive: a step is one appended record that holds the input it used, its writes and its events, with a version
  number beside each saved value.** Every kill I tried left it whole or absent, and `Newer` and `Unreadable` name the
  state and lose no input. This is also what today's product has right.
- **Not survive: finding a rival copy by its place in the log, and letting it live on.** Keep today's rule: the newest
  open owns the journal, checked on every write. Close behind it: the `around` wrapper as the way to write Undo.

How sure: very sure of the counterexamples, since each one runs. Fairly sure (about 85%) that the ownership rule and
the write set as a value are the two lessons that carry over to other models.

## What this cannot tell us

- **The product was read, not run.** What I say of it comes from its source, its test titles and other workers' files.
- The rate of lost messages depends on this machine (4 cores, a local disk). The race is certain, the "one in four" is
  not. I did not find out why the second copy of Notes hangs. **Guess:** its own input was cut off, so it reads past
  the end of the file for ever.
- Nothing here loses power. A `SIGKILL` keeps what the system has buffered, and the store never calls `fsync`.
- No other host, no real load, and no history longer than 1,000 saves.
- The fixes ran against the builder's 31 tests and four of mine. They are proof that the bugs are shallow, not code to
  ship.
- T3 and T11 rest mostly on the builder's tests, which I read and found fair.
