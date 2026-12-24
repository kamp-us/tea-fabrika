# Second opinion on tx: "a step is an `Effect.tx`"

**Verdict.** The core promise is real. On a store that writes one key atomically, a step is whole or absent: 5,688
kills inside steps, half right before a storage call and half right after its bytes landed, gave no wrong run. But
only T5, T11 and T12 of the twelve rows stand as claimed. The rest are broken or weaker, and one break loses a person's saved data:
a step that fails after an upgrade makes the new version forget everything the old one saved.

**What `Effect.tx` buys here is small.** I replaced it with a plain draft map under the same lock, behind the same
public surface. The builder's programs, libraries and tests ran on it unchanged: 39 of 42 tests pass, and the other 3
assert the rerun or the raw `TxRef` itself. Of my 23 scenarios, the tx kernel breaks 21 and the buffer 11. `Effect.tx`
gives two things the buffer does not, both about in-memory `TxRef`s, and none of the programs uses them.

```sh
cd lab
npx vitest run redteam/tx                         # all of it, about 20 s. One file is red on purpose: 3 tests, see its name
SHOW=1 npx vitest run redteam/tx/laws.test.ts     # the breaks as red tests, with the right answer beside the wrong one
npx tsc --noEmit -p redteam/tx
```

A test named `BREAKS` is green because it pins the exact wrong answer. Below, "laws" is `laws.test.ts` (the scenarios
are in `laws.ts`) and "mechanism" is `mechanism.test.ts`. Everything is shown by a test unless it says **belief**.

## The five findings that matter most

1. **An upgrade can lose all saved data.** A cell with `from` (a new name or shape) is registered in memory, with its
   *initial* value, before the transaction commits (`kernel/Cell.ts:90`). If that first step fails or is interrupted,
   the write rolls back and the empty registration stays. The next step sees no notes and stores that.
   `["one","two"]`, a refused step, then a save gives `["three"]`. Laws, "a failed step after an upgrade" and "an
   interrupted step". The old bytes are still in the log, under a name nothing reads. A bug, with a one-word fix.
2. **A fiber left over from a step writes to memory only, and it compiles.** `Effect.forkChild` in a step hands the
   child the `Current` service, so the type that is meant to keep cell writes inside a step does not stop it. If it
   writes during the store call or later, every reader sees the value and no restart does. If it *says an event*, the
   event numbers in memory run ahead of the disk, a connection saves the higher number, and after a restart the
   receiver **skips a real event**. Laws, "a fiber that outlives its step". This needs no `Cell.ref`.
3. **The branch "record landed, transaction did not commit" is reached by one plain interrupt** during the store
   write (mechanism, "the branch no test reached"). For durable state the roll-forward is right. Two things are not:
   the sender is told "interrupted" about a step that happened, and if a volatile `TxRef` changed meanwhile, the
   roll-forward applies an attempt that `Effect.tx` would have thrown away and **overwrites another fiber's committed
   value** (100 became 1; laws, "an interrupted step never takes back").
   The builder's T3 test for this window asks an easy question: its gate is still open, so the write is over before
   the interrupt is sent (mechanism, "the builder's own T3 test").
4. **Two copies of one process lose confirmed work in silence.** Two real Node processes on one SQLite file confirmed
   80 saves, and 24 of them were gone (`real/real.test.ts`; the number varies by run). Neither saw an error. The
   builder guessed this. It also happens inside one program that calls `Process.open` twice with one id.
   `KeyValueStore` has no "write only if absent", so the kernel cannot fix it on that service.
5. **Notes with Undo fills a disk.** Each step stores each touched cell whole, and Undo's history is one cell that
   holds the whole notes list before and after every step. The log grows with the cube of the number of saves:
   50 saves 3 MB, 150 saves 77 MB (mechanism, "SIZE"). One earlier run of 300 short notes made 616 MB and took 5 s to
   open again. **Belief:** by the same curve 1,000 notes are over 20 GB.

## The shared suite (`conformance/`)

The adapter counts every `get`, `set` and `remove` over real files, written by rename. A step really is one `set`.

| | Result |
| --- | --- |
| C1 to C6, suite defaults | all pass |
| C1, 200 seeds of 80 operations | pass |
| C4, 40 seeds, calls 1 to 3, kill before the call | pass, 2,844 kills fired |
| C4, the same, kill after the bytes landed | pass, 2,844 kills fired. The suite itself never tries this window |
| The builder's own Watch loop on a test clock, C1, C2, C4 | pass, 25 seeds each |
| The builder's own Brief, C1 and C2 | parts from the reference in 18 of 25 seeds, the same way with and without kills |

Where the prototype chose otherwise than the suite:

- **Brief forgets the full list after a search** (first seen in seeds 1, 5, 6, 8, 10, 12, 17, 20, 21, 22). Its `heard`
  stores every `found`, so `find "tea"` leaves Brief knowing only the tea notes. The SPEC says Brief hears the full
  list. A defect in the program, not the kernel. The builder's tests only ever send an empty search.
- **Brief says `unmatched` again** where the suite wants `repeated` (seeds 2, 3, 4, 9, 16, 18, 24, 25). Defensible.
- **Watch has no `poll` input.** It runs by a timer. The adapter gives the kernel a small Watch with a `poll` input,
  and also runs the builder's loop as it is. In that second case the adapter, not the model, drops a repeated poll id.
- **Undo says `undone` or `nothing`.** The adapter leaves these out.

## The twelve questions

| | Builder | My verdict | Why |
| --- | --- | --- | --- |
| T1 all or nothing | holds | **confirmed for a whole step, weaker for a part** | C1. A part that fails and is caught keeps its half-done writes, and Undo has no record of them, since a nested `Effect.tx` is not a savepoint (laws, "a part that fails") |
| T2 crash | holds | **confirmed on an atomic store, broken on files** | 5,688 kills. On upstream's own file store a real SIGKILL left a record of 0 bytes, and the process never opened again (`real.test.ts`). The README lists files as a storage. The builder named this risk and did not test it |
| T3 interruption | holds | **weaker** | Finding 3 |
| T4 concurrency | holds, one break | **confirmed for sends, broken for two copies and left-over fibers** | C5. Findings 2 and 4 |
| T5 restart in a host call | holds | **confirmed** | The builder's own Watch loop under kills |
| T6 same message twice | holds | **confirmed for `send`, broken for connections** | C3. A connection started twice delivers twice: `[1,1,2]`. It reads its cursor outside the step and never checks it inside (`kernel/Connection.ts:22`). Small fix, in `buffer/Connection.ts` |
| T7 evolution | all but (e) | **broken** | Finding 1, and three more below. (e) confirmed as the builder says |
| T8 identity | holds, one break | **weaker** | The silent sharing also hits one careful program: `Cell.at(words, "next")` and `Sequence.make("words")` are both named `words/next`, so counting the word "next" moves the id counter (laws, "names") |
| T9 undo | holds | **broken where it meets an upgrade, a second input or another writer** | Below |
| T10 types | holds, with limits | **weaker** | `tsc` agrees with the builder's file. But the main promise, no cell outside a step, does not hold for a forked fiber |
| T11 a slow step | as designed | **confirmed, with a trap** | A step that waits for state with `Effect.txRetry` holds the lock that the writer needs, so its process stops for good (mechanism). On bare `Effect.tx` the same code works |
| T12 time | holds | **confirmed** | The builder's loop, restarted after every operation |

**More on T7.** Undo of the first step after a rename undoes the rename too, and the state reads empty (`before` was
taken from the empty registration). Undo after an upgrade cannot take back a step made before it: it says `undone`,
restores the *old* name, and nothing visible changes. Code that writes the old name and then reads the new one in the
same life gets the value from start-up, and the newer write is lost. A cell per key cannot be renamed at all:
`Cell.at` drops `from` in silence (`kernel/Cell.ts:42`).

**More on T9.** Two tracked inputs in one step need two undos. Undo of a step also wipes what a later, untracked step
wrote to the same cell, because it puts the whole old value back.

**Three more kernel facts.** `Cell.restore` is public and takes any JSON for any name, so one bad call makes every
later step that reads that cell die. One event the receiver cannot handle ends the connection, and a restart meets the
same event first (belief for the restart: the cursor did not move). A worker forked in a step that later calls
`transact` the correct way dies with "called inside a transaction", though its transaction is long over.

**The two laws.** Law 1 (a stop is no stop) holds for every drawn run, and breaks once a step leaves a fiber behind:
only the restart shows the difference. Law 2 (never repeat recorded outside work) holds across restarts. But a step can
repeat *unrecorded* outside work with no crash at all, see the next section.

## What the study of `Effect.tx` found, and what reaches a program

| Upstream fact | Does it reach through the kernel? |
| --- | --- |
| A left-over child writes into a live journal | **Yes**, finding 2 |
| Reads in a body are not a snapshot | **Yes, once the process dies.** Two refs that always add to 0: a step read across a change and stored -5. Alive, the rerun repairs it. If the process dies before the rerun stores, -5 is what a restart finds (laws, "nor when the process dies"). So the report's "a step that could have happened" is not always true |
| The body reruns with its side effects | **Yes, from the public surface.** Reading another process's `events` in a step makes them part of its read set. While that process spoke 3 times, the step asked its host 4 times (laws, "asks its host once") |
| No cap, and a long body starves | **Yes by the same route (belief):** it reran as often as the other process spoke. I did not run it to starvation |
| Conflicts between steps of one process | No. The lock prevents them |

**The gap between the store write and the memory commit.** I found nothing that can do harm by looking at memory
there: every public read shows the committed value, which is only older. The harm comes from writes in the gap
(finding 2) and from an attempt that is stored and then not committed (finding 3, and the -5).

**The raw `TxRef`.** The mistake is easy, and no type can catch it: `TxRef.set` returns an `Effect` that needs nothing.
A forked fiber makes it easier still, with only `Cell.set`. The kernel *can* catch both:

- `Cell.set`, `Cell.get` and `Process.say` can refuse once their step is over. Built and tested in the patch below.
- The kernel makes each `TxRef`, and the commit assigns its public `value`. An accessor there can throw at the very
  line of the stray write. Shown on one ref (mechanism, "a kernel could catch a stray write"), not built into the
  kernel. It leans on how upstream commits, which no document promises.

## What `Effect.tx` buys that a plain buffer under a lock would not

`buffer/` is that buffer: a step is a draft `Map`, a closed flag, one `store.set`, then a synchronous apply. It passes
the shared suite, and `Undo`, `Sequence`, Notes, Watch and Brief run on it unchanged. It is about 293 lines, plus some
20 lines of types it borrows from the tx kernel, against 367.

**It buys two things, both for state in memory:**

1. A volatile `TxRef` that a step writes is rolled back with the step. A library can keep an in-memory index in step
   with its cells and write nothing for it.
2. A step that reads several volatile `TxRef`s across a wait is run again if they changed, so while the process lives
   it does not store a sum that never was. The buffer stores it.

It also gives waiting (`txRetry`), which works for a reader outside a step (`eventsFrom`) and deadlocks inside one.

**It does not buy what the report credits it with.** The builder's best argument is that a stranger's library joins
the caller's step, and Undo sees every write, with no protocol of Kalfa's, and that a draft map would need its own for
both. It needs no more than tx already has: libraries go through `Cell` and `Cell.changes`, which Kalfa owns in both
kernels. That is why they ran unchanged.

**The buffer gives three things `Effect.tx` cannot:** the body runs once, so a host call in a step is not repeated
while the process lives; a closed draft refuses a left-over fiber; and a part of a step can be taken back
(`Cell.attempt`, 5 lines, `buffer/attempt.test.ts`).

It is no cure for the rest. Two copies, colliding names, whole-value undo and the size problem are the same on both.
I wrote it after seeing the tx kernel's faults, so the comparison favors it.

## Shallow bugs and the small fix

`kernel-fixes.patch` (29 lines added, 15 removed) closes 9 of the 21 breaks. With it, all 43 of the builder's tests
and the shared suite still pass. To try it, copy `contenders/tx` elsewhere and `git apply` it there.

- Register a renamed cell with its moved value, not `initial`: finding 1, and the undo that empties the state.
- `Cell.at` carries `from` along.
- Each run of a body has a flag that closes when the write set is taken: finding 2, and the worker that dies.
- Only the program's own code is interruptible, not the store write's tail: finding 3's overwrite. The price
  (**belief**, read from upstream's source): a step parked in `txRetry` can no longer be interrupted.

The 12 left are the model, its libraries or its storage: reruns (2), whole-value undo and nesting (4), names and
`restore` (2), two copies (1), connections (2, small), and the stale old name (1, small).

## A stranger's libraries (`lib/`)

I wrote an **audit trail** (22 lines) and a **rate limit** that survives restarts (14 lines) on the public surface
only. Both work, alone and together. It went well: a typed refusal takes back the whole step with no code of mine, and
the audit sees another library's cells without knowing it. What the surface lacks:

- **A way to wrap every step.** An audit has to be put around each input by hand, and a forgotten one is silent.
- **"What did *this part* change?"** `Cell.changes` covers the whole transaction so far. Audit and Undo each subtract
  what came before. My closest mistake was to forget that: `send` had already written `kalfa/handled`, and my trail
  would have named it every time.
- **Who and why.** A library cannot learn the input's name or message id.
- **A refusal cannot be written down.** A step that fails stores nothing, so a rate limit cannot count refusals.
- **An order that matters and that nothing states.** `audited(tracked(step))` keeps the trail and lists Undo's own cell
  in it. `tracked(audited(step))` lets undo erase the trail.

## The four patterns seen across models

1. Same name, same schema, one shared state in silence: **yes**, and derived names make it likelier.
2. Old code reads newer data and drops what it does not know: **yes**, by the builder's own test. Nothing in a record
   says which version wrote it, so the house rule "code that meets a newer state stops" cannot be kept.
3. Undo and state that only counts up: **yes.** Notes leaves its ids out by hand. My rate limit was undone 5 times in
   one instant with a limit of one a minute, and an audit trail can be erased.
4. Outside work in a step is repeated: **yes**, on a kill and, special to this model, on a rerun with no kill.

## Reading it as a newcomer

What confused me most:

1. Three things say "atomic": `Effect.tx`, `transact` and a semaphore. It took the whole kernel to see that the
   semaphore does the isolating, the storage write does the committing, and `Effect.tx` is the buffer.
2. `staged` and `landed` in `Process.ts`. Four outcomes hang on two flags, and the comment on the roll-forward says
   "interrupted after the write" while the report says that cannot be reached.
3. `cold`, `hot` and `byRef`. A cell's value lives in one of two places, and `hot` changes outside the transaction.
   Finding 1 and the stale old name both come from there.

The programs read well. Notes was clear on first reading, apart from why `except: [ids.cell]` is needed.

## What should survive, and what should not

**Keep: one record per step.** State, events, the handled message id and a connection's cursor go in one storage write,
and that write is the commit. All the crash safety comes from it, and it does not need `Effect.tx`. The named cell with
a schema, opened on first use, is the right public face for it.

**Drop: handing out the real `TxRef`, and with it the idea that a step *is* an `Effect.tx`.** It brings reruns,
left-over journals and stray writes, and gives back rollback for in-memory refs that no program here uses. If Kalfa
wants that later, a step on a buffer can still sit beside `Effect.tx` for volatile state.

How sure: high that the breaks are real, since each one runs. High that the buffer carries these programs. Medium that
it is the better base, since it is one evening old and nobody has attacked it.

## What this cannot tell us

- How the buffer fails. It needs its own second opinion.
- Anything about Durable Objects, a browser, or a store that answers late. **Belief:** a `set` that reports an error
  and lands afterwards, once `remove` has run, would leave a step nobody confirmed.
- Whether steps that fork are common in real programs. If the house forbids it, finding 2 matters less.
- Speed. I measured size, not throughput, and did not compare the two kernels' times.
- How a weaker agent fares with this surface. I read it as one newcomer.
- Undo and redo mixed with `find` and `archive`: the shared suite does not draw those.
