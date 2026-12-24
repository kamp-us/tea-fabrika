# Report: a Kalfa program as an upstream `effect/ui` component

## Verdict

**The program: yes. The process that keeps it: no, Kalfa must own that. Depending on the module today: not yet, by my
judgment.**

- **A program can simply be an upstream component.** Notes, Watch and Brief are plain `Component.define(...).logic(...)`
  or `.make(...)` values with no Kalfa wrapper. Upstream's own `Story` test tool runs Notes
  and Watch as they are (`test/story.test.ts`).
- **Upstream has no durable step.** Its runtime can restore Models, but it replaces a Model that no longer decodes with
  a fresh one in silence, and starts `init`'s Commands again (`probes/facts.test.ts`). Kalfa would own 782 lines for
  this.
- **Upstream's own way to compose does not fit a saved process.** A provider or child is a second Model, moved in a
  second update (`probes/providers.test.ts`). So libraries here are fields and wrappers, and the wrapper is 75 of the
  owned lines.
- **The module is 24 days old and experimental.** Upstream allows breaking changes to it in patch releases. The shape
  is worth taking now. I would pin the version, or wait, before product data depends on it.

## Latest

- **The steps alone now decide what happened. A snapshot is a copy.** The authority study (branch
  `claude/lab-x-authority`) found that a snapshot was trusted when a process opened. If the `steps` table alone went
  back in time, a newer snapshot brought back steps that were no longer there. I reproduced it, and found that a damaged
  snapshot was trusted too.
  - **The fix:** each entry holds a hash of the one before it, and a snapshot names its entry and holds a hash of
    itself. When either does not match, the state is made again from the steps.
  - **Shown by:** four tests in `test/authority.test.ts`, three of which failed before. The study's own experiment, run
    on the fixed code with SQLite, now says `decides` for `steps` and `same` for `snapshots`.
  - **Limits:** the hash is 32 bits. It catches accidents, not a person who means to deceive. The chain of entries is
    not checked when there is no snapshot, so a changed old entry goes unseen.
- **The reader's case for named states is about half answered** (`lab/findings/reading/REPORT.md`, section 5). Undo no
  longer costs every handler a line. A library that hands a value back in the middle of a handler still does. See
  **Against named states** below.
- A hole found by the checker of `atom` was here too, in a milder form: a message sent again after its event was renamed
  gave back an event the program no longer has. It is now refused with the reason (`test/evolution.test.ts`, `[atom T6]`).
- Undo's disk use was 28.8 MiB for 1,000 saves and is now 0.7 MiB. My first guess at the cause was wrong. The cause was
  my encoder: it wrote any field with a default again in full at every step (`test/encoding.test.ts`).
- A library that wraps a program can now be used twice on it (`test/libraries.test.ts`).
- What the compiler does **not** catch in `update` now has tests (`test/purity.test.ts`).

## What was shown

Everything in this part is a passing test or a measurement on this one machine. Tests named BREAKS show a failure.

### The questions

Rows marked ×2 run on both runners: upstream's own runtime, and an owned one.

| | Verdict | How it is known (`test/steps.test.ts` unless named) |
| --- | --- | --- |
| T1 all or nothing | holds | `T1 a step that changes two states, says an event and then throws leaves nothing` ×2 |
| T2 crash at every point | holds | `attacks`: `a kill at every storage call, on both sides of it`. The shared suite on SQLite (`conformance-*`). Real `SIGKILL`s (`real/sigkill.test.ts`) |
| T3 interruption | holds | `T3 there is no place inside a step to interrupt` ×2. `update` is one synchronous call |
| T4 concurrency | holds | `T4 100 saves at once, two processes, and a message from a Subscription in between` ×2. A library's own background fiber cannot write state here: it can only send a message |
| T5 restart during a host call | holds, the host is asked again | `T5 Watch dies while the host looks` ×2. Safe for a read. A payment needs the host to know the step's id |
| T6 the same message twice | holds | `T6 one id is one step, also after a restart` ×2. The same id with another message is refused |
| T7 evolution (a) to (f) | holds, with one break | `evolution`: (a) to (f). `BREAKS: a change of meaning with no change of shape is not seen` |
| T8 identity | holds | `T8 two sequences are two fields, and a state per key is a record` ×2. `libraries`: name clashes, one library twice |
| T9 undo | holds | `T9 undo takes back every state of a step but the sequence` ×2. The undone events stay said, and `undone` is said too |
| T10 types | holds, with one break | `test/types.ts`: 14 mistakes that do not compile. `test/COMPILE-ERRORS.txt`: what the compiler says. The break is in **Purity** below |
| T11 a slow step | holds | `T11 while the host takes a minute, the process takes other messages` ×2 |
| T12 time | holds | `T12 every minute, across restarts: no look too many and none lost` ×2 |

**The two saved-state laws.** *Whole or absent* is T1 and T2. *Loud, never dropped* is evolution (b), (d) and (e): the
process does not open, the error names the key, and the stored bytes do not change.

**Real kills on SQLite.** The latest run: 25 kills, 155 answered saves, 30 changes and 31 lists delivered, each once.
A second test had two live copies fight over one process: 300 answered saves over 106 takeovers, none lost. The counts
differ from run to run, since the kills fall at random times.

**Can the tests fail?** I broke the kernel in six ways. Five were caught at once. The sixth, taking an answer nobody
waits for any more, passed all tests. It now has its own (`attacks`: `an answer that was already on its way when its
Command was cut is dropped`).

### Upstream's runtime needs no screen

It runs on a server with a host of about 5 lines that draws nothing, by exported names only (`probes/runtime.test.ts`).
Here it runs the Commands and Subscriptions, with their modes, groups and keys.

It saves nothing, though. The upstream way (`Outside.upstream`) takes 31 lines, and an owned one on `FiberMap`
(`Outside.owned`) takes 32. Both pass the same tests. **I would keep the owned one:** it does not run the renderer, the
part of `effect/ui` I would least like a server to depend on. Programs still import the module.

I reach past no public member. I rely on two public behaviors that upstream does not promise:

- `Component.update` can be called by hand with the shared values as its fifth argument.
- `SchemaGetter.passthrough()` always gives the same object. If that changed, files would grow and nothing would break.

### The owner's two hard rules

**State by position or call order: none.** State is a named field. Two sequences are two fields, and a state for each
path is a record. Upstream's keyed lists are keyed by the caller too.

**Hook-style order rules: none for state, with one thing to know.** Wrapping order does not decide whose state is
whose: the same data opens with the wrappers swapped. It does decide what a library *sees*. An audit inside Undo does
not see the undo (`libraries`: `the order of wrapping changes what a library sees, never which state is whose`).

Undo's patches name places in a list (`/notes/3`). They are applied only to the Model they were made from. After a list
became a map, the undo was refused and nothing changed (`purity`: `undo across a list that became a map`). **Not
tested:** a new version that reorders a list without changing its shape. There an old patch could touch the wrong item.

### Libraries

| | Here | `lab/contenders/ideal` |
| --- | --- | --- |
| Add Sequence | A field, a first value, `take` | A named state, `next` |
| Two sequences | Two fields | Two names |
| Add Undo | `Undo.of(Plain)` | `...Undo.inputs({ keep: [Sequence.state(noteIds)] })` |
| Add the audit trail and the rate limit | One line each, Notes untouched | 7 places, and `save` rewritten (numbered in `compare/ideal.test.ts`) |
| Keep them out of Undo | Each library marks its own field, once | The program's author lists each one |
| Forgotten line | No line to forget | `if (limited !== undefined) return limited` left out compiles, and nothing is limited |
| Name clash | Refused when the program is made | Two libraries with one input name: the last wins in silence (its own report) |

**What makes this fair or unfair to ideal.** I wrote both sides, and I know this one better. Ideal could get a
`forwardOnly` mark and an `around` hook; nothing in its model forbids either. What I think it cannot get
cheaply is a whole step as one value that a wrapper can look at and refuse.

**What upstream offers in place of wrappers.** A provider (`shares`, `reads`, `$.send`) is the least wiring of all.
It fails here for four reasons, all in `probes/providers.test.ts`: one message changes two Models in two updates, two
ids taken in one step are the same id, a renamed provider starts over in silence, and Undo cannot see its Model.

### Against named states: the reader's 80%, and decision 0005

The reader recommends named states, 80% sure, because in the Elm shape a library's private state becomes the program's
business. In that probe every handler calls `Undo.step`, and the program writes `keepIds`.

**For libraries that watch a step, that cost is gone.** `Undo.of(Plain)` is the whole opt-in. No handler changes, no
`keepIds`, and the program's own `update` never receives the library's field (`Library.extend` takes it out first).
Anyone who reads `process.model` from outside still sees it.

**For libraries that a handler calls, the cost stays.** Sequence needs a field, a first value, and a pair to take apart
and put back. I looked for a way round and found none that keeps both a pure `update` and an id in the same step:

- A provider gives the same id twice in one step.
- An id counted behind the author's back is state by call order, which the owner ruled out.
- An id made from the step's own id needs no counter, but it is not a small whole number, and Notes wants 1, 2, 3.

**So the reader's ground holds for Sequence and not for Undo, the audit trail or the rate limit.** Which kind Kalfa will
have more of decides the question, and the benchmark has one of each. The reader's other condition, slow host calls
inside a step, is met here by the shape: nothing waits inside a step.

**Decision 0005** dropped tea from the program's API because authors had to learn messages, commands and cells, and a
program could not run outside the app. Upstream's `Component` changes this much:

- **The second reason is gone.** These programs run in a test, in a script and in upstream's own test tool.
- **The first is smaller but stands.** Cells are gone, and the words are now Effect's, with its docs. An author still
  learns model, message, command and `$`, and one host call is still two messages.

So nothing here overturns 0005 by itself. The owner would be choosing those words again, for a pure step.

**Claims in `lab/contenders/today/REPORT.md`, section 8, about the Elm shape:**

| Claim | Here |
| --- | --- |
| 100,000 drawn steps as plain function calls | confirmed, about 8 seconds with an undo and a redo checked after each change (`test/pure.test.ts`) |
| Undo cannot miss a field | confirmed. It takes every field that no library marked |
| A shape that does not fit is refused before the first message | confirmed (`evolution`) |
| A library cannot be called | confirmed for Sequence, broken for wrappers |
| One host call is two messages | confirmed |
| Events have no home | broken: upstream's component declares them |
| The whole model in every record | broken: a record holds what changed |
| It does not answer T11 | broken: that was the product's engine, which waits for its commands. The shape does not |

**What today's product has that this does not** (section 7 there): an accepted input that is safe without its sender, a
host that can refuse a step from inside, and a life on record with parents and restarts. The fence is here, but an idle
old copy goes on answering `model` from old state until it next writes.

### Purity

**The compiler refuses an Effect, a promise, or a run Effect in place of a Command** (`types.ts` 1 to 3). For example:

```
error TS2345: Argument of type 'Effect<void, never, never>' is not assignable to parameter of type 'Command<Noop | { readonly _tag: "go"; }, unknown>'.
```

`lab/candidates/EVIDENCE.md` lists this as a problem no first-round prototype solved. **It is not a law.**
Three things compile (`purity.test.ts`):

- A clock read. The Model stays right after a restart, since the result is saved and never worked out again.
- A clock read in a Command's arguments. After a restart the Command cannot be made again. It is put aside and said, and
  never runs.
- `Effect.runSync` in `update`. It runs even when the step is not saved.

A lint rule could catch the usual cases. I did not write one.

### Evolution, beside named states

- **Better:** one Model shows every key at once. So newer data, a rename and a removed field are all refused by name,
  and the author raises no version number.
- **Worse:** one bad key closes the whole program, where named states could keep the others open.
- **The same:** named states could be just as strict if the program lists them all up front. The gain comes from the
  strict read of a full list, and the Elm shape only makes that list unavoidable.
- **An old Command still waiting at an upgrade** is made again by the new code, or put aside and said if the new code no
  longer makes it. **An old event** must keep a route for its old name.

Decision `.kalfa/decisions/1825` gave three reasons against one Model. Its first, no schema, is gone. Its third, that a
new field changes the shape of everything, is answered by defaults and the strict read. Its second stands: **every
program declares its whole state up front**, and a program with none still writes `Schema.Null`.

### Size and growth

SQLite file, one run each, one save at a time. "First" and "last" are the median of 200 steps. The rows
for 1,000 with Undo and for archives were measured before the hash was added.

| Case | Total | A step, first and last | File | Open again |
| --- | --- | --- | --- | --- |
| Notes grows to 1,000 | 0.9 s | 1.08 and 0.63 ms | 0.4 MiB | 7 ms |
| Notes grows to 10,000 | 8.3 s | 0.99 and 1.06 ms | 4.4 MiB | 54 ms |
| The same with Undo, 1,000 | 1.2 s | 1.31 and 0.81 ms | 0.7 MiB | 9 ms |
| The same with Undo, 10,000 | 9.6 s | 0.96 and 1.12 ms | 7.1 MiB | 73 ms |
| 10,000 steps, about half saves and half archives | 7.1 s | 1.03 and 0.69 ms | 2.4 MiB | 21 ms |

- **An entry holds only what changed,** and a snapshot is written when the entries since the last one outgrow it.
- **Unchanged parts must be the same object.** An `update` that rebuilds the whole list each time pays for the whole
  list each time.
- **Old entries are never deleted.** Kalfa would need a rule for that, and there is none here.
- **The whole Model is in memory.** The only way to split it is one process for each key. I did not build that.
- **A waiting Command keeps the Model from before its step,** so many slow Commands on a large Model make snapshots
  large. I did not measure it.

### Stability

- Upstream moved `effect/ui` into its main repository on 2026-12-01, 24 days ago. Since then: 227 commits to it, three
  releases, and every part still marked experimental.
- **What we use held still.** No name we use from `Command`, `Subscription`, `UiSchema` or `UiStruct` was removed.
- **What we avoid moved.** `keepAlive` became bound children, `withProviders` went into `provide`, shared "owners"
  became "providers", and the message log's words changed.
- `Component.ts` itself changed most: 1,438 lines added and 642 removed. Every program rests on that file.
- **Saved data does not depend on it.** An entry is our own JSON, so an upstream change breaks code and not files.
- **Guess:** `define`, `logic`, `update` and `Command` will stay in spirit, since the whole module is built on them. The
  fifth argument of `update` and the `shares` option are the likeliest to move.

### What Kalfa would own

| Part | Lines, without comments and blanks |
| --- | --- |
| `Process.ts`: the loop, opening, connections | 445 |
| `Encoding.ts`: shared encoding, diff, strict read | 99 |
| `Outside.ts`: both runners. One is enough, about 30 fewer | 83 |
| `Library.ts`: wrappers | 75 |
| `Journal.ts`: the store, in memory and SQL | 67 |
| `Step.ts`, `index.ts` | 13 |
| **Total** | **782** |

Ideal's kernel is 557 by the same count. **The gap is wider than it looks:** my lines are longer, 58,608 characters with
comments beside 30,956. It buys Commands as steps, the fence, snapshots, refusals with a retry, and strict reads.

**Names to learn beyond upstream:** 12 for a program's author (`Process.make`, `connect`, `send`, `ask`, `model`,
`events`, `refusals`, `retry`, `Step`, two journal layers, `Closed`), and `extend` and `forwardOnly` for a library's
author. Someone new to `effect/ui` also learns about 8 of upstream's names, and those are not free.

## How it reads

Notes is 40 lines here, 43 on ideal and 69 in `lab/reference/first-pack/notes.fab.ts`.

**This part is my judgment, not a test.** No other person or agent changed these programs.

- **A person new to both would rather change ideal's Notes.** `save` reads top to bottom: take an id, add the note,
  return `Saved`. Here they first meet `$`, `evolve`, `emit`, and an id that comes back as a pair with the next counter.
  Forgetting to put that counter back compiles and hands out one id twice.
- **An agent would rather change this one.** The whole state is in one place, every input and output is a value, the
  test is "message in, Model and events out", and most mistakes do not compile.
- **Watch is where this shape earns its keep, and also where it costs.** Asking and answering are two messages, so
  `why` travels through the host call and back. In exchange, a slow host blocks nothing.
- The first-pack version is the hardest to change: every input is written twice, once declared and once implemented.

## Where it stops

1. **`send` does not answer a question that needs the host.** `ask` does, by waiting for every answer that follows.
2. **A late answer to an old question is taken.** The author must put a version in the arguments (`attacks`: `[sql, split
   steps]`).
3. **Commands run at least once,** never exactly once.
4. **One message type holds both doors and internals.** `shares.receives` closes the internal ones. A program that
   leaves it out lets anyone send `looked`.
5. **Children, `queries`, `$.send` and Stream Commands are not carried.** A process refuses them out loud.
6. **Libraries need a Model that is a `Schema.Struct`.** A `forwardOnly` mark inside a list is not seen.
7. **Undo takes back the Model only.** A Command that already ran stays run.

## The strongest case against, as a critic would put it

> You did not show that a program is an upstream component. You showed that Kalfa can call two pure functions that
> upstream happens to type. Its runtime you could swap for 32 lines. Its composition you had to refuse. Its restore you
> could not use. What is left is a type signature, and for it you tie every program ever written to a file that changed
> by 2,000 lines in 24 days.
>
> You also bring back what the owner already turned down: one Model, all state declared up front. Your best results,
> strict reads and libraries that see a whole step, need a full list of states and a step that is a value. Named states
> can have both. And the purity you praise stops at `Date.now()`.

**What I would answer.** Most of it is right, and the version risk is the part I cannot answer. The signature is worth
more than it sounds: it brings upstream's test tool, its docs, a program that can later get a screen, and a type that
keeps outside work out. But if Kalfa owned the same signature itself, about the same kernel would run it. **So the
choice to make is the shape first, and upstream's name for it second.**

## What an Effect author would find surprising

- A component with no view that runs on a server, from a module named `ui`.
- State in a `Model` and not in a `Ref`, and an `update` that is not an Effect.
- `Undo.of(Plain)` as a wrapper around a program. Effect usually composes with layers.
- A Command that runs again after a restart.
- A Model is frozen once it is saved, so changing one in place throws.

## What this cannot tell us

- **Which kind of library is common,** the kind that watches a step or the kind a handler calls.
- **How others fare with it.** One author wrote the kernel, the programs, the libraries and most of the attacks.
- **How ideal fares with the same care.** I wrote its two extra libraries.
- **Whether upstream's module will settle.** 24 days of history is too little to say.
- **Other machines and stores.** I ran one SQLite file on one machine. The fence on Postgres, and a disk that lies about
  a write, are untested.
- **Large state and long lives.** 10,000 small notes is the largest case. Nothing ran for longer than a minute.
- **A program on a screen.** That a saved program can also be drawn by upstream is a **guess**. I did not try it.
