# Report: a second opinion on "ideal"

**Verdict: keep the page and the step. Do not keep the connections, the naming check or the undo rule as they are.**

- The core claim is true. *One input is one step, and one step is one appended line* survived everything I did to it:
  the shared suite over real SQLite with 150 seeds (37 for the kills inside a step, at four places each), kills just
  before and just after each storage call, and 25 real `SIGKILL`s in one run.
- What stands around the step is weaker than its report says. I have 38 small tests of things that should hold and do
  not. The worst lose a message, or data, and tell nobody.
- Most of it is bugs, not the model. I patched a copy of the kernel: 20 of the 34 breaks in `breaks/` go away with no
  change to how a program reads. Seven more go with two small additions an author sees: **a program lists its states,
  and a state can say that it only moves forward.** Seven stay open. The one that matters most of those is a third
  addition I did not build: **a connection says what to do with a refused message.**
- The price is real. The kernel goes from 523 to 765 code lines, and listing states adds 118. The small number was
  small partly because these cases were missing.

I would build on this design, with those changes. How sure: high on each break (each is a test), medium on the
recommendation, since I did not red-team the rivals.

## The findings that matter most

All against the builder's kernel. Test names start with the code given. `breaks/connections.test.ts` holds C,
`breaks/identity.test.ts` I, `breaks/undo.test.ts` U, `breaks/kernel.test.ts` K.

### 1. Connections lose events in silence (broken)

The report says an event "arrives exactly once". That is so when a process dies. It is not so when the process lives
and its store hiccups, or when there is a second wire or a second copy.

| | What happens | Result |
| --- | --- | --- |
| C-a, C-b | The sender's append is stored, but the store's answer is lost (a timeout). The sender sends again under the same id, as it should. | The receiver never gets the event, even after both restart. |
| C-c | A connection is made just after the sender's store refused one append. | Every earlier waiting event is lost. |
| C-d, C-e | Two `connect` calls between the same two processes. | They share one position, so one wire makes the other skip. |
| C-f | The sender's data was wiped, which is the house rule before the first release (decision 3154). | Its new events are taken for old ones until it passes its old step count. |
| C-g, change 1 | A bad build of the receiver runs for a minute. | Each message in that minute is marked `failed` and is gone after the fix. |
| C-h | The receiver's host is offline for one moment. | One try, then gone. The builder's report says this one. |
| C-i | One defect in a handler. | The connection ends for good, and nothing is logged. The report says the first half. |
| C-k | Two live copies of the sender. | With real processes on one file, 18 of 20 worlds lost an event. With the patched kernel, 0 of 20. |
| C-l | An event's tag is renamed while an old one waits. | The old one is skipped, with no word. |

The root of C-a, C-c and C-k is one choice: the live path carries the commit itself through a `PubSub`, beside the
journal (`Process.ts:301`, `:327-338`). So there are two sources of truth. The fix is small: the `PubSub` becomes a bell
that only wakes the reader, and the reader always takes "every step after my last one" from the journal (F1).

### 2. `Step.once` is there, and does not hold where it is needed most (broken)

- It works for a direct `send` with an id. The builder's window (answered, not yet stored) is real and told honestly.
- **It does nothing for a message that comes through a connection** (C-j). `connect` passes `from` and no `id`
  (`Process.ts:370`), and `once` looks only at the `id` (`:205`). So a payment made on a connected event is made twice.
- One key used in a loop gives the first answer for every turn (I-h). Two at the same time over a real store fail,
  after the outside work was done (I-i). With no id it just runs, and says nothing (I-j).
- **Nothing makes an author use it.** A host service is called the same way with or without it.

### 3. The name check forgets at every restart (broken)

- Two libraries that both pick `count` are refused only if both are used in one life of the process. If one ran before
  the restart and the other after, the second reads the first one's value in silence (I-a). Two sequences given one
  name by copy and paste become one counter the same way (I-b).
- When it is caught, it is caught late: the program starts, works, and then one input fails for ever (I-c).
- `State.family("told")("src/a.ts")` and `State.family("told/src")("a.ts")` are one state (I-d).
- Two libraries with one input name: the last spread wins (I-e, told by the builder).
- Another program started by mistake on Notes' journal opens it without complaint (I-f).

### 4. Undo does not survive a third library (weaker than claimed)

- Put a rate limiter on `find`. A person saves, searches, and presses undo. **Undo takes back the limiter's counter, and
  the note stays** (U-a). It also hands back the uses the limiter had counted (U-b).
- `keep` is the wrong way round. The program must remember to list each state that only counts up. A second sequence
  that nobody adds to the list hands out an id twice (U-c). Undo in Watch makes it tell a change again (U-d).
- The write set is a JSON Patch, and a patch names places, not things. The surface offers `Step.revert(write)` for "one
  write of an earlier step". Used on an older step it **changed a different note** (U-e), or died as a defect (U-f).
- The builder's own Undo is right for its rule (last step first). 60 drawn histories of undo and redo with restarts
  matched a plain list. So did 20,000 drawn pairs of values through the patches.
- Undo past a renamed state is right after a restart and wrong without one (U-g). That breaks the first law. It is a
  shallow bug: a decoded value is kept in memory after the old name changes. F9 drops that memory.

### 5. An idle process grows (weaker than claimed)

Every handled input is a line, also when it changed nothing and said nothing. Watch's `poll` calls itself "safe to send
as often as you like". Sent once a second with nothing due, it writes 86,400 lines (7.5 MiB) a day, and 1 of them says
or changes anything. The fix is one condition (F10).

## The twelve questions

| | Builder | Mine | Why |
| --- | --- | --- | --- |
| T1 | holds | **confirmed, with one leak** | A failed step leaves nothing. But a value whose schema is `mutable` can be changed in place, and that stays in memory after the step fails (I-l). |
| T2 | holds | **step confirmed, connection broken** | Shared suite C4, 37 seeds at four calls, both sides of each call, and real `SIGKILL`. Broken: C-a, C-b, C-c, C-j. |
| T3 | holds | **confirmed** | I read the test and it asks the real question. My own route: 240 random stops of both ends with deliveries under way, nothing lost. |
| T4 | holds | **confirmed for one copy** | Suite C5. Two live copies: each save lands once, but events are lost (C-k). A fiber that outlives its step writes into nowhere, and is told it worked (I-k). |
| T5 | holds | **confirmed** | Nothing is stored before the end of the step, so there is nothing to tear. |
| T6 | holds | **weaker** | True for one sender. The same id from a second sender with another payload is dropped, and that sender gets the first one's answer (I-g). |
| T7 | a to d, f hold, e with a version | **weaker** | See "Can the kernel know" below. Also: a library's state cannot be renamed at all. `Sequence.make` takes no old names, so a renamed sequence gives ids out again (change 4). |
| T8 | holds, one footgun | **broken** | I-a, I-b, I-d. |
| T9 | holds | **weaker** | U-a to U-g. |
| T10 | holds | **weaker** | Needs, read-only code and handler errors are typed, as claimed. Not typed: `NewerData` can come out of `send` and is not in its type (K-a). `{ ...note, archived: true }` compiles where a `Note` is wanted and fails when it runs (I-m). |
| T11 | blocks, by design | **confirmed** | Not built: the pattern for slow work. A handler that sends to its own process waits for ever. |
| T12 | holds | **timer confirmed, Watch differs** | See finding 5, and the next section. |

**The two laws.** "A stop at any step is the same run as no stop": holds for every program in the suite, broken by U-g
and I-l, both small bugs. "A replay never repeats outside work": broken for every message from a connection (C-j).

## The shared suite

| Driver | C1 to C6 |
| --- | --- |
| Prototype, with a Watch that keeps every path it told. Killed before each call, 150 seeds | all pass |
| The same, killed just after each call, 150 seeds | all pass |
| As handed in, 25 seeds | C1 to C4 fail at seeds 5 and 24 only |
| Patched kernel, both kill sides, 25 seeds | all pass |

- **The one failure is the program and not the model.** The builder's Watch keeps only the last list. A path that leaves
  the list and comes back with the same change is told twice. The SPEC says once for each new change, so I call it a
  defect. It is a one-line fix, at the price of a list that only grows.
- **Storage calls.** I count `read` (one SELECT) and `append` (one INSERT with its check inside, one statement). Making
  the table happens once, before any step, and is not counted.
- **One mismatch in shape.** Brief's `changed` input *is* Watch's event class, so any other sender must add Watch's
  `_tag`. An input borrowed from an event ties every sender to that event's name.
- `find` in lower case makes no difference: the suite's texts are lower case.

## The three design bets

**1. Return events, or say them in the middle? Return them, and add a typed `say` for libraries.**

- For returning, a fact: I deleted the one line that says `archived` from Notes in four `say` prototypes (tx, sql,
  service, atom). All four still compile, with a silent program. In "ideal" the same slip gives 2 type errors.
- The builder's cost is smaller than told. An input is a plain value, so a library can wrap it and add an event to its
  type: `RateLimit.guard(limit, input)` (`lib/RateLimit.ts`).
- The cost is real in the middle of a handler. `RateLimit.take` can only give back an event for the handler to return.
  A handler that ignores it compiles, and the limit does nothing (`changes/`, last test).
- Both can live together. `manifest/` has `say(event)`, which puts `Says<Event>` in Effect's `R`. An input that does not
  list the event does not compile, however deep the call is.

**2. Declaration and handler in one piece, or apart? The kernel need not choose. Keep one piece as the first form.**

- The split is an ordinary library of 36 lines on the public surface (`apart/Protocol.ts`), with every handler checked
  against the declaration. A sender made from the declaration alone works through plain text.
- The idiom study is right about the need. Today Brief's file loads Notes, Undo, Sequence and Watch to know two event
  shapes. So a program that others listen to should have its events and payloads in a file of their own.
- What must be declared is something neither side argued about: **the states**. See the next section.
- How sure: medium. Nobody has read the two forms blind.

**3. The write set as a value? Yes. It is the best idea here.** Undo, audit, delivery and my own checks all read it with no
hook. Three things are missing from it:

- *Which value it was made from.* With two step numbers on each write, taking back an overtaken write is refused with a
  typed error, in place of touching the wrong note (F13).
- *Whether the state only moves forward.* One word on the state, `forwardOnly`, set by the library that owns it, fixes
  U-a, U-b and U-c with no `keep` list (F14, `fixed/kernel.test.ts`).
- *The values.* My audit trail had to import `JsonPatch`, know the private `{ v: value }` wrapping, and fold the whole
  journal to say what a state was (`lib/Audit.ts`).

## Can the kernel know without being told?

**Old code and newer data: yes, nearly always.** The patched journal keeps the shape of each state when it changes, taken
from Effect's own JSON schema for it (F15). No author raises a number.

- Old code that ran here before finds its own shape in the list, but not last. So newer code has written: refused.
- Old code that never ran here reads the value and writes it back in memory. If something would be dropped: refused,
  with its place, such as `/0/color`.
- **What it cannot know:** newer code that drops a field on purpose looks the same as older code that never had it. It is
  refused too, until the author says so. A change of meaning with no change of shape is not seen. Going back to an
  older build on purpose is refused, which matches the house rule that there is no downgrade.

**A renamed state: only if the program lists its states.** Today a process learns of a state when code first touches it,
so it cannot tell "renamed" from "not used yet". In `manifest/` a program lists its states, and then:

- a saved name with no home stops the start, and the message gives both ways out (`renamedFrom` or `retired`),
- two states or two inputs with one name are refused when the program is made, before any process or message,
- **the list cannot be forgotten.** `State.get(notes)` carries the state's name in `R`, so a state that is used and not
  listed does not compile: `"states used and not listed": "Sequence/link-ids"`.
- The cost: one line in each program, and a library hands over its inputs and states together. Families (I-d) are not
  covered: they need a rule for keys.

## A long life, measured

Patched and builder's kernels on this box, one run each, medians of 15 where a single action is timed. 100 notes, one
edited in each step.

| | 10,000 steps | 100,000 steps |
| --- | ---: | ---: |
| Journal | 2.6 MiB | 26 MiB |
| Start | 124 ms | 822 ms |
| Memory of the process | 9 MiB | 96 MiB |
| One undo | 0.4 ms | 1.7 ms |
| Undo, over 2,000 in a row | 1.6 ms each | 2.7 ms each |
| SQL append (its `COUNT(*)` reads every line) | 0.7 ms | 2.2 ms |
| Start from a snapshot, 100 steps kept | 3 ms | 3 ms |
| The same, with an id on every message | not measured | 32 ms, 3.8 MiB |

- **Undo is not the problem.** `Step.history` is an array in memory, so a scan is cheap. Its cost is that memory.
- **The list is the problem.** A state is encoded and compared whole in each step. One save takes 1.6 ms at 100 notes,
  4.8 ms at 1,000 and 19 ms at 5,000. `State.family` avoids that, but it cannot list its keys, so Notes cannot use it.
- **Reads write.** 1,000 full listings of 1,000 notes turn 0.06 MiB of state into a 65 MiB journal, since a `found`
  event is saved whole.
- The SQL check would cost 0.02 ms with `MAX(seq)`.

**The snapshot** (F16, about 60 lines) folds old lines into one. The states, positions, answers and handled ids come
through. What it breaks, each with a test in `fixed/kernel.test.ts`:

1. A repeat of a folded message is still one step, but its sender gets no events back.
2. Undo stops at the fold, and says `nothing-to-undo` as if there were nothing.
3. **A receiver that was down loses the folded events.** The sender cannot know who has not heard, since positions live
   with receivers. The patched connection logs it. A real fix needs receivers to report back.
4. Handled ids cannot be folded, so they set the floor: about 38 bytes for each message, for ever, or an expiry date.

So the claim "undo, outbox, dedup and audit are four readers of one value" is true, and has a price: the four want to
keep it for different times. A snapshot needs an answer from each.

## The five changes to Notes

On a journal the first Notes wrote (`changes/changes.test.ts`). Made well, all five work together.

| Change | Where the design helped | Where it let me slip in silence |
| --- | --- | --- |
| 1. A tag, find by tag | Each `new Note` stops compiling. The default reads old notes. | With no default, **Brief** loses each message: it saves Notes' own class. The version number is mine to remember. |
| 2. Rename an input | Typed senders and routes stop compiling. An untyped one gets a clear error. | Nothing. This is the best of the five. |
| 3. A second sequence | A name used twice fails, if both run in one life. | After a restart it does not (I-b). I also had to remember Undo's `keep` list (U-c). |
| 4. Rename a state | `renamedFrom` works, also with undo. | Forgetting it gives an empty list. A sequence cannot be renamed. |
| 5. Call another process | Return an event and connect it: the types check the wire. The new listener also hears the whole past, which surprised me. | Calling `send` in the handler compiles. A retry then sends twice. |

Change 5 can be caught in three lines: `send` can see that it is inside a step, and refuse (F7).

## A stranger's libraries

- **Rate limit** (36 lines): pleasant. State, clock and types fit, and it survives a restart. The trouble is what it does
  to Undo (U-a).
- **Audit trail** (19 lines): possible, with a reach around the surface, as told above.
- **A second Undo that takes back a chosen step** (12 lines): easy to write, compiles, and wrong (U-e).

What the surface lacks: a way to say a state is housekeeping, a way to apply a write or see its value, a typed `say`, and
one thing to export that holds a library's inputs and its states.

## Reading it as a newcomer

1. **What an `id` does.** It is optional on `send`. Without it, repeats are not caught and `Step.once` is off. Nothing on
   the page says so.
2. **That `connect` starts from the beginning of time.** A new wire to an old process delivers all of its past.
3. **Undo's `mine.seen + 1`.** I read it three times. It means "the step that wrote this", and nothing says that.

The mistake I came closest to making, and did make, in a test: a plain object where a class value is wanted. It
compiled only because I had cast it. Without a cast, `{ ...note, archived: true }` does compile, and fails when it runs.

## The four patterns the first round found

1. **One name, one shared state in silence:** yes, across a restart (I-a).
2. **Old code drops what it does not know:** yes, with no version raised. The kernel can catch it (F15).
3. **Undo and states that only count up:** yes. The library can say it once, for everybody (F14).
4. **Outside work repeated:** yes for messages from a connection (C-j).

## What the patches do, and do not

`fixed/` marks each change with its number. Of the 34 breaks in `breaks/`:

- **Gone with the kernel alone (20):** C-a to C-g, C-i, C-j, C-k, I-g to I-l, I-n, U-e, U-f, U-g.
- **Gone with a word from the author or a library (7):** U-a, U-b, U-c (`forwardOnly`), I-a, I-b, I-c, I-e (states listed).
- **Still open (7):** C-h (needs a retry rule on a connection), C-l, I-d, I-f, I-m, U-d (a guess, not tested: Watch's
  author would say `forwardOnly`) and K-a.

Of the four breaks in `changes/`, the slip in change 5 becomes a clear refusal. The other three stay.

Four of the builder's 41 tests fail on the patched kernel, each for a reason I chose: two pinned a gap that is now closed
(T7e, mistake 5), one compares journals as text and now meets a random birth mark, one compares a position that now has
two more fields.

## What should survive, and what should not

- **Survive: the step as one appended value.** State, events, message id and position in one line. It made the crash
  tests boring, which is the best thing I can say of it.
- **Not survive: a second path beside the journal.** The live `PubSub`, the decoded values kept in memory and the
  name check kept in memory are each a copy of something the journal knows, or should know. Nearly every silent loss
  here came from one of them.

## What this cannot tell us

- Whether the rivals have the same faults. I tested one prototype, and only the forgotten event in four others.
- Whether my patches are right beyond these tests. They were written in one night by the person who wrote the tests.
- How two machines behave. "Two copies" here is two processes on one SQLite file.
- How a file or a Durable Object store tears. I counted each SQL statement as whole, which SQLite promises.
- How often the store timeout behind C-a happens in real life. If never, C-a is insurance.
- The loss rate of 18 in 20 is for copies that start together. In an earlier form of the test that did not make them
  wait for each other, it showed in 5 of 6 runs, and once under load not at all.
- Whether people or weaker agents read this page well. No blind reader has seen it.
- I did not run the repository's own `pnpm lint-prose`: this box has only the lab's packages.
