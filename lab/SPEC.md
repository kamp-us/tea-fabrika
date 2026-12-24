# The benchmark every contender answers

Research question: **what is the smallest, most idiomatic Effect-based programming model for Kalfa?**

The hypothesis under test: Kalfa is a set of composable Effect libraries, it hands as much of the programming model as
possible to Effect, and it owns only the semantics it really needs. Every contender tries to prove or break that from one
angle. A contender that breaks its own thesis with a runnable counterexample has done its job.

This file fixes **behavior**, never API. Names, shapes and file layout are each contender's own choice.

## Hard rules

1. **No positional state identity.** A state is never identified by the order of calls, declarations or lines.
2. **No hook-style ordering rules.** No "call these in the same order every time", no "not inside a branch or a loop".
3. Effect `4.2.2`, the version in `lab/package.json`. Upstream source is in `node_modules/effect/src` and, with tests and
   docs, in the clone named in `lab/README.md`.
4. Everything stays inside the contender's own folder. Nothing in the product packages changes.
5. Evidence is runnable. A claim with no test or probe is marked **guess**.

## The three programs

A **program** is code. A **process** is one running copy with its own durable state. A process gets **inputs** (messages)
and says **events**. A person can connect one process's event to another's input.

### Notes

- `save { text }`: keeps a note, gives it an id that is never reused, says `saved`.
- `find { text }`: says `found` with the active notes that hold the text. Empty text lists all active notes.
- `archive { id }`: puts a note away and says `archived`, or says `missing`.
- Notes survive a restart.

### Watch

- Asks its host for the changed files of one folder. The host capability is a service the program declares it needs, with
  a test implementation in the lab. It is never the real Git.
- `scan`: says `scanned` with the changes.
- The complete Watch also runs by itself: every so often it scans, remembers what it last told, and says `changed
  { path, change }` once for each new change. That survives a restart with no repeat and no loss.

### Brief

- Hears Notes' `found` (the full list) and Watch's `changed`, through connections.
- For a changed path says `matched` with the notes about it, or `unmatched`, or `repeated` when it already told that same
  change with the same notes.

### Connections

`notes.found -> brief.heard` and `watch.changed -> brief.changed`. Show how a connection is written and what delivers the
message. Say what happens to a message when the receiver is down.

## Two ordinary libraries

They are written as a stranger would write them: they import the model's public surface and nothing private, and they know
nothing about Notes.

- **Sequence**: hands out ids that are never reused and survive a restart. Notes uses it for note ids. A program can use
  **two** sequences that do not share a counter.
- **Undo**: a program opts in with a few lines. `undo` takes back everything the last step changed, across every state the
  step touched, including state that belongs to another library (the sequence may be left out on purpose, say which you
  chose and why). `redo` puts it back. Both survive a restart. Undo is itself one atomic step.

## The questions each contender must answer with a test

Mark each: **holds** (test passes), **breaks** (test shows the failure), or **cannot say** (the model has no way to
express it, explain why).

| | Question |
| --- | --- |
| T1 | **All or nothing.** A step writes two states and says an event, then fails. Is anything of it visible? |
| T2 | **Crash at every point.** Kill the process at each storage call of a step (keep the stored bytes, drop all memory). After a restart: is the step fully applied or not at all? Is the input lost? Is the event said twice, once or never? |
| T3 | **Interruption.** Interrupt the fiber before, between and after the step's writes, and during the call to the host. |
| T4 | **Concurrency.** 100 `save` at once give 100 notes with 100 ids. Two processes of Notes do not share notes. A library's own background fiber writes a state while a step runs. |
| T5 | **Restart during a host call.** Watch dies while the host scans. Is the host asked again? Is that safe? |
| T6 | **The same message twice.** One input delivered twice under one id. |
| T7 | **Evolution.** (a) `Note` gains a field. (b) A state gets a new name. (c) `notes` changes from a list to a map by id. (d) A state is removed. (e) Old code meets new data. (f) Notes becomes a new version with no hand-made copy step. |
| T8 | **Identity.** One library used twice in one program. Two libraries that picked the same state name. Declarations reordered. A state used only inside a branch. A state per key made in a loop (one per watched path). |
| T9 | **Undo.** Undo a step that changed two states of two libraries. Redo. Undo after a restart. Undo twice. What happens to the events the undone step said? |
| T10 | **Types.** A missing requirement does not compile. Read-only code cannot write. Errors are typed. Show the compile errors a newcomer would see. |
| T11 | **A slow step.** One input takes a minute at the host. Does the process take other inputs meanwhile? Should it? |
| T12 | **Time.** Watch's "every so often" across a restart. |

## What to hand in

In the contender's folder:

- `README.md`, one page: the model's concepts, the thesis, what is owned and what Effect does. Start with the Notes
  program in full.
- The kernel (the code Kalfa would own), the three programs, the two libraries, the tests.
- `REPORT.md`:
  - the table above with a verdict and the test's name for each row,
  - **owned lines** (kernel code without tests and comments) and **owned concepts** (every public name a program author
    must learn that Effect does not already teach),
  - the upstream modules it leans on and how stable each is,
  - what an Effect author would find surprising or unidiomatic,
  - the strongest argument **against** this model, written as its critic would,
  - what it cannot tell us.

Findings and guesses are kept apart everywhere. A failure is told whole.
