# Report: a second opinion on "component"

Checked: branch `claude/lab-k-component` at `04f32e6`. The work began at `c56a721`, and the builder pushed twice while I
ran. Every test here was run again on `04f32e6`. The upstream replay and the size table are from `3919df3`, whose step
is the same but for a hash.
A name like **C2** is the start of a test's name in [`breaks/`](./breaks), [`real/`](./real) or [`lib/`](./lib).

## Verdict

**Keep the step and the journal. Do not make "a program is an upstream `Component`" the recommendation.**

- **The durable step is sound.** I ran the shared suite (C1 to C7, 25 seeds) through my own adapter, which kills at
  each SQL statement, BEGIN and COMMIT included. It passes on both runners. No answered save was lost in any test.
- **What stands around the step is weaker than its report.** I have 32 tests of things that should hold and do not,
  for 25 separate faults. Six small mends in a copy of the kernel close 7 of the faults, with no change to a program.
- **The rest includes the ones that decide this, and they sit on the shape.** An upstream Command cannot be saved, only
  made again by running `update` again. So a restart with another prop loses a waiting payment for good (C2). Undo
  counts the outside world's answer as the person's last step (U2). A library that a handler calls costs the author
  more lines than on either named-state design.
- **The upstream risk is smaller than its report fears.** The kernel, programs and tests of the shape run unchanged on
  Effect 4.2.0, 4.2.1, 4.2.2 and today's unreleased main.

How sure: high on each break, since each is a test. Medium, about 75%, on the recommendation: I did not red-team the
rival `record`.

## The owner's question, in one paragraph

I would build on named states, with a step of Kalfa's own under them, and take four parts of this candidate: outside
work as data that is saved with the step, a strict read of the full list of what is saved, the shared encoder with its
`diff`, and "message in, state and events out" as the way to test. I would not take the one Model or upstream's
`Command`. The Elm shape gives two things here, a step with no outside work in it and one place where every saved key is
seen. `record` has both on named states: a handler's type lists only states and Commands, and `uses` lists every state.
In return this shape charges every handler for every library it calls, and it cannot save a Command. **About 75%
sure.** Three things would change my mind: a red team breaking `record`'s journal as the first round's kernels broke,
upstream making a Command that can be saved by name and arguments, or the owner wanting most programs to have a screen
drawn by `effect/ui`, which nobody here tried. Decision 1825 should stand.

## The findings that matter most

### 1. A Command is made again, not saved (shape)

The journal keeps a Command's name and a hash of its arguments. To run it after a restart the kernel runs `update` once
more on the old Model and message, and looks for a Command with the same key. So everything `update` sees must be the
same as before. The report names the clock. These are worse, since nobody did anything wrong:

| | What happens | Result |
| --- | --- | --- |
| C2 | A payment waits. The process restarts with `currency: "USD"` in place of `"EUR"` | The payment is never made. The Model says "paying" for ever. It is noted in `refusals`, and `retry` cannot run it |
| C9 | A Command waits, and the upgrade renames its message, or `update` now throws for it | **The whole process never opens again.** With nothing waiting the same upgrade is fine, so a test of the upgrade will not show it |
| Size | Each waiting Command keeps the whole Model from before its step | 100 waiting Commands on a 1.3 MB Model write one snapshot of **131 MB** (120 MB at `04f32e6`). 20 waiting: 27 MB. The slowest step took 1.1 s |

C9 has a small mend (put the Command aside and open). C2 and the size do not, while a Command carries a closure
(`Command.map`, or a body that builds the message). `record` saves the arguments and lists its Commands by name, so it
has nothing to make again. I read that in its code (`program/Command.ts`) and did not attack it.

### 2. Undo and outside work do not fit together (the default is wrong)

- **U2.** A person submits a page, the answer comes, the page is approved. They press undo once. The page now says
  "asking", nobody is asking, and it stays so over a restart. An answer is a step like any other, so it is "the last
  step".
- **U2b.** Undo while the answer is on its way. The page goes back to "draft", then the answer makes it "approved". The
  redo is gone too.
- **U2c.** Undo on Watch takes back what it told, and it tells the same change again. Its author marked the timer as
  `forwardOnly`, and not `told`.
- The same three libraries on `record` get this right with no word from the author: its Undo groups a step with the
  answers it caused (`lib/orders.test.ts`). The kernel here saves that link too (`cause`) and does not show it to a
  library. So a mend is possible. I did not build it.

### 3. A wrapper cannot see, stop or add outside work (shallow, and serious)

The report says a wrapper sees "a whole step as one value that a wrapper can look at and refuse". It does not:
`After` holds the Model and the events, and no Commands.

- **L3.** A budget wrapper looks at the step, says `overBudget` and gives back the old Model. **The payment still goes
  out.**
- **L2.** A wrapper that takes two messages as one step keeps only the last one's change and Commands.
- A wrapper has no way to ask for outside work of its own.

The mend is about 10 lines in `Library.ts`, with a word in `Undo` and `Audit` (`fixed/patch.sh`, F1).

### 4. Patches that name places (the report's own untested case: broken)

- **U4.** An upgrade written by the README's own recipe, a union of the new shape and the old one with a transform, adds
  a field and puts the newest note first. Undo of an old archive answers `undone: archive` and **brings back another
  note.** The right one stays away.
- A transform that goes both ways is safe, since the saved order does not move. I reasoned this and have no test left
  for it.
- **U3.** Wrapping order: "the same data opens with the wrappers swapped" is true. I tried all 576 pairs of orders of
  four wrappers, and all open. **In 144 of them undo is then refused, for ever,** with every older step behind it. These
  are all the pairs where a library whose field goes back with undo moved from inside `Undo` to outside.
- **U1.** The README's recipe for a rename (`encodeKeys` on the Model) and any wrapper do not go together: `Undo.of`
  throws. So Notes, as shipped, cannot rename a field of its Model by the README.

### 5. Two live copies (the write is fenced, the work is not)

- The fence holds. A copy frozen with `SIGSTOP` woke after its replacement had written, and could not write (`real/`).
- **C4, real processes, no kill.** A second copy opens while a payment is on its way. It asks at once, and the first goes
  on. **Both pay.** "At least once" is told honestly for a kill. This is a plain restart that overlaps.
- **C4 in one process.** A copy that knows it is `Closed` still finishes its outside work. Small mend, F5.
- **C5.** The newest open does not win. The first to write does, so an old copy can end the new one.
- **C5b.** An idle old copy answers `model` from old state. The builder says this too.

### 6. Memory and disk can part (shallow)

The README says a saved Model is frozen, so a change in place throws. That holds in structs and lists only.

- **M1.** Inside a Record, a union or a list with a check, a change in place is answered as done, is shown by `model`,
  and is **never saved.**
- **M2.** After a reopen nothing is frozen. A step that changes the Model and then throws is `Refused`, and its change
  stays in memory. The next good step saves it. That breaks T1.

Ordinary readonly types stop most of this. `Schema.mutable`, `mutableKey` or a cast lets it through. Mended by F2.

### 7. Messages sent again over an upgrade (shallow)

- **E1.** A save landed, its answer was lost, and the program gained a message field with a default. The sender sends the
  same JSON under the same id and is told `Refused: already used for another message`. The kernel compares a hash of
  today's reading. A newcomer saw this trap by reading the kernel. The one on `record` suspected the same there, and
  I did not test it. Mended by F4.
- **E2.** After an event is renamed, a repeated message is told `Refused` although its step is saved, and `events()` ends
  at the first old record. The builder made the first half loud in `3919df3`.
- **E4.** A program that gets another name cannot open its data, and the README gives no way.
- **E5.** The README's way to remove a field keeps the data only if every `update` uses `evolve`. One that returns a new
  object drops it in silence.

### 8. Smaller ones

- **C3.** A Command that dies is put aside. The program is not told, and `ask` answers `[]` as if all were well.
- **C6.** An answer its own program refuses is saved as the text `[object Object]`, so `retry` cannot take it.
- **C7.** A sender may name its message `step-2`. Then two steps have one `step.id`, which is what a host would use to
  pay once. Mended by F3.
- **T1.** The clock is a year ahead once. `Every` then sleeps for a year, over restarts, since a step's time never goes
  back.
- **L4.** Forgetting to put a Sequence back compiles and gives one id many times. The builder says this too.
- **E3.** A new wire hears the whole past. That may be meant, and nothing lets an author choose.

## The twelve questions

| | Builder | Mine | Why |
| --- | --- | --- | --- |
| T1 all or nothing | holds | **weaker** | True on disk. In memory a refused step can stay (M2). Shallow |
| T2 crash at every point | holds | **confirmed** | My adapter, each SQL statement, 240 kills at each of six places on each runner |
| T3 interruption | holds | **confirmed for the step** | `update` is one synchronous call. I did not test a sender that is cut off |
| T4 concurrency | holds | **confirmed in one copy** | C5 of the suite. Two copies: writes hold, work and reading do not (C4, C5b) |
| T5 restart during a host call | holds, asked again | **weaker** | True when nothing changed. Broken by a new prop (C2) or a renamed message (C9) |
| T6 the same message twice | holds | **weaker** | True within one version. Broken over an upgrade (E1, E2) |
| T7 evolution | holds, one break | **broken** | U1, C9, E4, E5. The strict read itself is good, and all three newcomers' old data opened |
| T8 identity | holds | **confirmed** | 576 wrapper orders all open. What undo can reach does change (U3) |
| T9 undo | holds | **broken** | U2, U3, U4. Right for a program with no outside work and one version: C6 and C7 pass |
| T10 types | holds, one break | **confirmed** | The builder's 14 mistakes, rerun. Not attacked further |
| T11 a slow step | holds | **confirmed, with a price** | Nothing is blocked. See the snapshot size |
| T12 time | holds | **weaker** | Fine while the clock is (T1) |

**The two saved-state laws.** *Whole or absent* holds on disk. *Loud, never dropped* holds for the Model at opening. It is
broken by E5, and C2 drops outside work with only a line in `refusals`.

**The four things the first round's builders found:**

1. *Two libraries, one name:* closed. It is refused when the program is made.
2. *Old code over newer data:* closed for the Model, by the strict read.
3. *Undo and state that only counts up:* closed where the library marks its field. Open for a program's own (U2c).
4. *Outside work repeated:* moved, not closed. It repeats after a kill, and in an overlap with no kill (C4).

## Libraries: what an author types

One program, `Orders`, with three libraries its builder did not write, on three models (`lib/`). Each line that is there
for a library is marked in the code. The import counts as one everywhere.

| Lines in the program | component | record | reading |
| --- | --- | --- | --- |
| Dice: private state, used twice in one step | 6 | 4 | 3 |
| Quota: says its own event inside the step | 7 | 6 | 5 |
| The same library a second time | 5 | 4 | 2 |
| Notify: needs outside work | 9 | 4 | 2, inside the step, so it repeats |
| **All** | **27** | **18** | **12** |
| The program, in code lines | 57 | 43 | 39 |

- **What an author must know here and not on `record`:** that a value comes back with the next state, that a second use
  must start from the first one's result (`roll(dice1, 6)`, where `dice` again compiles and gives the same number), and
  that a library's answer messages must be routed by hand (`delivered`, `bounced`).
- **Wrappers are the good half.** `Undo.of(Plain)` and its import are two lines where `record` needs five. The builder's own later
  text says the same: it holds for libraries that watch a step, and not for those a handler calls.
- **Unfair to this model:** I wrote all three, and line counts reward the shape I ended up preferring. Reading's Notify
  is short because it has no Commands.

## Purity

The builder's list is right: a clock, a random number and `runSync` compile. I add a change in place (section 6) and
**props**, which are an input that no entry saves. The result of a step is always saved, so a clock or a random id in the
Model does no harm. In a Command's arguments each of them loses the Command after a restart.

## Size and time

SQLite, one machine, `measure/size.ts`. Each step sends one message. "Told" changes one key of a Record.

| Model | tick | add a note | archive one | told | open |
| --- | --- | --- | --- | --- | --- |
| 0.1 MB, 1,000 notes | 0.8 ms | 0.9 ms | 0.9 ms | 2.6 ms | 59 ms |
| 6.4 MB, 10,000 notes | 0.8 ms | 1.2 ms | 2.0 ms | **15 ms** | 329 ms |
| 13 MB, 100,000 notes | 0.8 ms | 8 ms | 20 ms | **276 ms** | 1.4 s |

- **"The whole Model in every record" is answered.** A step writes about 100 bytes at every size, and about 340 with
  Undo. Now and then it writes a snapshot of the whole Model.
- **A Record is encoded whole at each change.** That is the shape the README gives for a state per key.
- **A step that adds or changes many items slows down faster than it grows.** Archiving 10,000 notes at once took
  0.2 s, and 20,000 took 1.2 s. Adding 100,000 list items and 100,000 keys in one step was still running after
  170 s when I stopped it. `JsonPatch.apply` copies the list for each operation, and an open would do it again.
- `diff` is right: 200,000 drawn pairs, both ways, moved and doubled items included.

## The upstream module

- **Replay.** I ran the builder's code on Effect 4.2.0, 4.2.1 and upstream's main of 24 December (11 commits to `ui`
  after 4.2.2). On the two old releases only the probes fail, 4 and 2 of them, for parts the candidate avoids
  (`Renderer.hydrate`, `provide`). On main everything passes, types included.
- **History.** 227 commits touch `ui` since 1 December, and 27 touch `Component`, `Command`, `Subscription` or
  `UiSchema`. I read their titles, not every diff. The renames that broke users (`withProviders`, "owners",
  `keepAlive`) are all in parts this candidate does not use.
- **What it does not show:** 24 days without a break is short. Every module is still marked experimental. The strongest
  reason not to rest on it is finding 1 and not its age.

## A newcomer's reading

Three fresh agents made one change: a tag on each note, find by tag, and a second sequence for archive numbers, with old
data still opening. Two had this candidate's README and Notes (one of them a smaller model). One had `record`'s Notes and
its header comments, since it has no README. Their work is in [`newcomer/`](./newcomer).

- **All three got it right, and all their tests passed the first time.** So the shape did not trip them, and this test
  does not separate the two candidates.
- **The compiler caught one mistake.** The README says to give an added field a default. `Sequence` already has one.
  One agent got two long type errors for it, and the other wrote it twice, which compiles.
- **What nobody told them.** A tagged `find` with empty text says `found` with `text: ""`, which Brief takes for the full
  list. One agent saw it, by chance. The README's table is about the Model, and does not say that events, message ids
  and undo history are saved too.
- **Redo does not run the handler, in both models.** Archive and undo in the old version, then redo in the new one: the
  note is archived with no number.
- **Two of the three read nearly the whole kernel** before they trusted the change. The third opened five of its files
  and libraries. The README was not enough for anyone.
- One trial each. It can show that a mistake happens, and not how often. My setup lacked a `tsconfig.json`, which cost
  them one false error each. The smaller agent also saw a file of the third by accident, after its work was done.

## Which of today's guarantees it keeps

| Today's product | Here |
| --- | --- |
| An accepted input is safe without its sender | No. `send` waits in memory, and a kill before the append loses it. The sender hears nothing and must send again. An outside request, once saved, is safe |
| The newest open owns the journal at every write | Half. An old copy cannot overwrite. The first to write wins, and not the newest (C5) |
| A host can refuse a whole step, and the program cannot catch it | No. Nothing in a step meets the host. A wrapper is the nearest thing, and it leaks the work (L3) |

## Reading it as a newcomer myself

1. **`send` and `ask`.** `send(scan)` gives `[]` and looks like a scan that found nothing.
2. **`mode: "queue"`, `shares.receives`, `reads`.** Watch cannot be read without upstream's docs for screens.
3. **`Process.ts`, `handle`.** Five kinds of job share one record with six optional fields.

The mistake I came closest to: using `Quota.spend($.model.quota, ...)` twice from the same `$.model`. It compiles, and the
first spend is lost.

## What was run

| | Result |
| --- | --- |
| The builder's own tests | 93 of 93 at `c56a721`, 99 of 99 at `04f32e6`, types clean |
| The shared suite through my adapter, and kills at six places, on both runners | 26 of 26 |
| Timeouts on the way | Beside other test runs, one kill test on each runner passed vitest's 20 s limit, in two different runs. I took it for a hang and it is not: alone, statement 6 takes under 3 s and the suite's C4 11 to 13 s, six of six each. The limit in my files is now 90 s. Killed lives pile up in my adapter's process, and I did not find out why. 5,000 clean lives on each runner did not slow down or grow (`measure/reopen.ts`) |
| Is it awake? (`conformance/awake.sh`) | Four of five broken kernels fail. The fifth, an append with no transaction, passes: one row is whole by itself, and only the snapshot could part from it |
| `breaks/`, `lib/`, `real/` | 41 tests pass: 32 show a failure, the rest hold or compare |
| `fixed/patch.sh`: six mends in a copy | 11 of the tests, for 7 faults (C4, C7, C9, E1, L3, M1, M2), no longer show a failure. The builder's 88 tests there pass (`test/` and `real/`), two of them edited (one names a step id, one counted scheduler turns), and so does the suite |

From `lab/`: `npx vitest run redteam/component`, `npx tsc --noEmit -p redteam/component`,
`sh redteam/component/fixed/patch.sh`.

## What should survive, and what should not

- **Survive:** one entry for each step, appended behind a fence, with the outside work it asked for in the same entry, and
  a strict read that names the key it does not know.
- **Not:** making a Command again by running `update` again.

## What surprised me

- The upstream module was the part I expected to break, and it did not.
- The wrappers, which I expected to be the weak half, are the best of it once they can see Commands.
- The step itself gave nothing up to about 1,400 kills at chosen statements on each runner.

## What this cannot tell us

- **How `record` fares under the same attack.** I used it for three libraries and one newcomer and read its code. Where I
  say it is better, U2 and the line counts are tests, and the saved Command is a reading.
- Other stores and machines, a disk that lies, or a run of more than a few minutes.
- Whether a saved program can also be drawn on a screen by upstream. That is the strongest reason left for this shape,
  and nobody has tried it.
- Whether libraries that watch a step or libraries that a handler calls will be the common kind.
