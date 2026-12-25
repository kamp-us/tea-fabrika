# Second opinion on the candidate "record"

**Done.** Checked at the builder's commit `e330e90`, the newest when I finished (first at `9b7d553` and `a33787f`).

## Verdict

**The floor holds. The rooms above it are still being fixed.**

- **The step is sound.** One input, one fenced record. I could not make it lose, double or halve a step: not through a store I
  wrote myself, with writes torn in the middle, not with 30 real `SIGKILL`s while a snapshot was saved every third step, not with drawn
  histories compared between memory, a replay and a snapshot.
- **What was built on the step was weaker than its report.** I found 27 failures in upgrades, undo, commands and growth. The builder has closed 9
  of them tonight, on its own or with its own attacker, and I checked each. 18 stand. Three of those close with the 26-line patch in
  [`fixes-e330e90.patch`](./fixes-e330e90.patch), with the builder's own tests still green.
- **The rows "all twelve hold" should read: seven confirmed, five weaker (T4, T5, T7, T9, T12), none broken.**
- **It can be recommended as a direction, and not yet as a finished kernel.** The faults kept coming all evening, nearly all in the same two places:
  a saved value that meets new code, and undo beside something late.

```sh
cd lab
npx vitest run redteam/record               # all of it, about a minute on 4 cores
npx vitest run redteam/record/breaks        # the counterexamples alone, 3 seconds
```

A test in `breaks/` passes while its failure is there. One marked `fails` in the code and "closed" in its name is a failure the builder
has closed: it goes red if it comes back.

## The findings that matter most

All stand at `e330e90`. The code is the test's name.

1. **A copy that is behind refuses an input from old state** (`S4`). Copy one adds "tea". Copy two is asked to take "tea" and answers with a
   typed error: not there. A typed failure returns before the store is asked, so the fence never sees it. The report says that a
   stale copy "does not answer from old state". Rate limits and the new `permit` go through the same place. *Shallow: about ten lines in my patch.*
2. **Raising `version` for a new meaning protects old code only** (`V4`, `V4b`). Euros become cents, the author raises `version` as the README says,
   and the new code reads 5 euros as 5 cents, with no error. Nothing tells the author which version a value has. The README's
   place for moving data by hand, `start`, runs at every start: 5 becomes 500, then 50,000. *Not a bug in a line: a migration
   from one version to the next is missing.*
3. **An answer that comes late spoils undo** (`U1`, `C3`). Save a note, ask a slow service for its title, archive the note. The title lands. Now neither the
   archive nor the save can be undone. The newcomer wrote exactly this, with all tests green. Undo ties an answer to its input, and a write can
   be taken back only while it is the last one on that state. The rival undoes all three, one at a time (`rival/late.test.ts.txt`).
   *A choice in `lib/Undo.ts`, and not in the kernel.*
4. **"A step never waits" is not "a step never touches the world"** (`S1` to `S3`).
   - Effect's own SQLite client is synchronous. An `INSERT` in a handler compiles, runs, and stays when the step fails.
   - `Effect.forkDetach(slowMail)` passes the check. The mail goes out for a step that failed.
   - `PubSub.publish` in a handler sends the news once for **each repeat** of a message, with one copy and no race. The handler
     runs first and the store says no after. The report says a handler "runs again only if another copy was first". That is not so.
5. **An idle Watch writes two records at each poll** (`C6`): 1,129 bytes, so 3.6 GB a year at 10 seconds. The README says "looking often is
   cheap". True of the step, and not of the timer and the command around it.
6. **A timer pushes a person's change out of undo's memory** (`C5`). Undo sees the last 1,000 steps of any kind. With one idle `Every` of 10 seconds, undo
   says "nothing to undo" after 2 h 47 min (shown with a tenth of the memory, in a tenth of the time). With Watch's two records a tick it is half that.
7. **One bad request stops its queue for good** (`C1`). A command whose work dies on one payload is tried again for ever, and every later request of that command
   waits behind it, over restarts. The README warns of a request that hangs, and not of this. `ask` never returns.

## What still stands: a small mend, or the shape?

Each break was run again at `e330e90`. "Built" means the mend is in my patch and turns that test over with the builder's tests green. Other line
counts are my estimates, not tried.

| | Failures | Size of the mend |
| --- | --- | --- |
| **Small, built** | `S4`, `C2`, `V5b` | 26 lines in all |
| **Small, not built** | `V10`, `S6` | 1 to 3 lines each |
| | `S3`, `S5`, `G1` | about 5 each |
| | `V9b`, `C5`, `C1` (a last try, and a place for dead requests) | 10 to 15 each |
| **A missing part, and the shape has room for it** | `V4` and `V4b`: a step from one version to the next, run once | about 20, and one new word to learn |
| | `U1` and `C3`: another rule for late answers | 15 to 30 in `lib/Undo.ts`, none in the kernel |
| **Sits on the shape** | `S1`, `S2`: a handler is an ordinary Effect, run at once. Effect does not say which effects touch the world | No mend closes `S1`. A lint rule narrows it |
| | `C6`: outside work is a request and an answer, each a kept step | An idle poll costs two records. Less would mean a kind of request that is not kept, for reads that may be forgotten |

Nothing I found sits on named states, on `uses`, or on Commands by name. **No closed failure was closed in a way I do not believe,** with one remark:
`V5` was closed for reading only, and `V5b` is the half that was left.

**Two faults of the rival that sit on its shape are not here.** The checker of `component` said so from reading. It is right on both:

- **A waiting Command and changed code** (`crosschecks`, `K1` to `K3`). The request is saved as data. After a restart with a handler that would now ask
  for something else, the old request runs, with its old arguments and its old id. What `run` closes over (a folder, a currency in a closure) is
  the new code's, so what must not change belongs in the payload. A payload that new code cannot read stops the start, loudly.
- **Undo and answers** (`K4`). Undo groups a step with the answers it caused, and takes back the person's last act, not the world's last answer. The price of the
  same rule is `U1` and `C3`.

## Cross-checks

**Brief's view after an undo** (`B1` to `B3`).
- A filtered `find` leaves Brief's view as it was.
- **Brief does not learn of a save, an archive or an undo.** After an archive, and again after its undo, it answers from the old list until the
  caller sends `find` with empty text. The benchmark's Notes works so by design, and `B2` shows that refresh in the caller.
- The cure is in the program, not the model: say the whole active set (`kept`) after each change. The `undo` and `redo` handlers can be
  wrapped to say it too, and then no refresh is needed (`B3`).

**A transport's retry, and a person who tries again** (`R1`, `R2`).
- **A repeat of an accepted id is a second run, and never a second result.** I tried it at once, late, over a restart and from another copy, with a handler that
  answers differently each time. There is no new record, event, state or request, and the first answer comes back.
- **What a repeat can change** is only what the handler does past the kernel: `S1` to `S3`. For those, a second effect is real.
- **A person who tries again** sends another id, or none, and gets a second result. The same id with another payload is `IdReused`.
- **One gap between the two:** an id whose first try was refused with a typed error is not spent. A late copy from the network may be accepted after the
  sender was told no (`R2`). The builder says so, and its cure is to make a final refusal an event.

**Was `V2` an edit to the store, or an ordinary event?** The second, and so the serious kind: a rename and a due snapshot, with no edit and no crash. To be exact, the
two copies on disk did not disagree. Records and snapshot were each right, and the code that builds undo's history from both left the old name in it. The
wrong undo was then kept as a real step. It is closed at `e330e90`, and `V2` guards it. Beyond that I found nothing ordinary that parts them: 30 real kills, torn
snapshots and 150 drawn histories agree. An edit by hand to a snapshot's values is still believed, which is the first kind.

## The twelve questions

| | Builder | Mine | Why |
| --- | --- | --- | --- |
| T1 all or nothing | holds | **confirmed** for states and events | Side effects that are over at once are outside it (`S1`) |
| T2 crash at every point | holds | **confirmed** | My own store, three kinds of kill, and real kills |
| T3 interruption | holds | **confirmed** | By reading and by the builder's test. There is no place for one inside a step |
| T4 concurrency | holds, several copies too | **weaker** | Writes are safe. A refusal can be wrong (`S4`). Outside work is done by both |
| T5 restart in a host call | holds | **weaker** | The id is one and the same on every path I tried: two copies, restarts, a renamed command (`after`, "holds"). But a saved answer that new code cannot read is not refused at the start, and its queue stands still (`C2`, in my patch) |
| T6 the same message twice | holds | **confirmed** | Each repeat runs the handler again and throws the result away (`S3`) |
| T7 evolution | holds | **weaker** | Worst when I began: six failures. Four stand: `V4`, `V4b`, `V5b`, `V10`. `V9b` belongs here too |
| T8 identity | holds | **confirmed** | Key fields in another order read as empty until `e330e90` (`V6`) |
| T9 undo | holds | **weaker** | `U1`, `C3`, `C5`. Two worse ones are closed (`V1`, `V2`) |
| T10 types | holds | **confirmed** | My three libraries were checked properly. One misleading message, see the newcomer |
| T11 a slow step | cannot be written | **confirmed** | A slow or dead request holds up its own queue |
| T12 time | holds | **weaker** | It keeps time. It costs a record a tick, and undo's memory |

**The two laws.** *A stop is no stop:* confirmed. *A repeat never repeats outside work:* confirmed for commands once the answer is kept, and not for what
a handler does itself. *Fail loudly, never drop data* (saved-state page): still broken in `V4`, `V5b` and `V10`.

## The shared suite, through my own adapter

[`conformance/`](./conformance/) shares no code with the builder's adapter. The store is mine, one text file for each journal, written from
the README and `Store.ts` alone. Each call to the store counts as one storage call.

| | Kill before the call | Kill in the middle of the write | Kill after the call |
| --- | --- | --- | --- |
| Snapshot every | 1,000 steps | **1 step** | 2 steps |
| C1 to C7, 25 seeds of 40 (C4: 6 seeds for each of calls 1 to 4) | pass | pass | pass |

2,880 kills fell inside a storage call (counted in the run at `a33787f`). C7, the newest property, passes in all three. No seed failed. The `Store` interface was enough to write a
store against. Two choices differ from the suite: `poll` had to be an input of Watch, and the timer's first tick has to be waited out.

Beside it, `conformance/memory.test.ts`: 150 drawn histories of four lives each agree between memory, a replay from the records and a snapshot at each step.
Effect's `JsonPatch`, on which every replay stands, gave back the right value for 20,000 drawn pairs with awkward keys.

**Real kills.** `real/kill.test.ts`: 30 `SIGKILL`s during saves, archives, undo and redo. At `a33787f` that was 217 confirmed steps and 240 records. It passes
at `e330e90` too. Nothing confirmed was lost, and the snapshot and the records gave the same notes and the same undo.

**The builder's own kill test fails on this machine: 4 of 5, in each of four runs, the last with nothing else running.** The cause is the test. It cuts each life 250 to 500 ms after the
spawn, and with five running at once a process here is not open by then, so it never gets on. With the clock started at the first answer, all five
pass (`real/builders-kills.test.ts`). Everything else of the builder's passes here.

**The builder's mutants:** 28 of 28 turn a test red, repeated here at `9a3d949`. I took out 18 other guards. 13 were tested and 5 were not (see **Size**).

## Every counterexample

### Standing at `e330e90`

| | What happens | Kind |
| --- | --- | --- |
| `S1` | A write by a synchronous database client outlives a failed step | The model. A lint rule would catch the usual ones |
| `S2` | A detached fiber does slow outside work, for a failed step too | Half shallow: the kernel could run a step with a scheduler of its own and refuse one that leaves a fiber (**belief**) |
| `S3` | Each repeat of a message runs the handler again | Shallow: look the id up first. It costs one indexed read for each send with an id |
| `S4` | A stale copy refuses from old state | Shallow, patched |
| `S5` | `permit` is not asked about a `start` step, so the work it requests runs unseen | Shallow. "The whole step is refused" is not true of these |
| `S6` | A `RateLimited` that the program catches is counted all the same: five tries, a count of 5, a limit of 1 | Known rule (`Step.attempt`). The library should use it itself |
| `C1` | A request that always dies stops its queue for good | A choice. It needs a last try and a place for dead requests |
| `C2` | A saved answer that new code cannot read: the process opens and the queue stands still | Shallow, patched |
| `C3` | The answer of an undone input lands, and no undo can reach it. The report says "as a change of its own" | Undo's design |
| `C5` | A timer uses up undo's memory | Undo should count undoable steps, and not all steps |
| `C6` | Two records for each idle poll | A command costs two records by design: the request and the answer |
| `U1` | A late answer on a value that changed meanwhile blocks both undos | Undo's design |
| `V4` | New code misreads values of an older version in silence | A missing part |
| `V4b` | `start` runs a migration again at each start | A missing part. The README's own row says "once" |
| `V5b` | A union with the old shape first: read right since `e330e90`, and written through the first member that fits. A write that changes nothing drops the field | Shallow, patched |
| `V9b` | A renamed input with `renamedInputs` forgotten: every old event is handled again, and nothing says so. The README does not name `renamedInputs` | A forgotten state rename is refused at the start. This should be too |
| `V10` | A record from a later kernel, with a part this one does not know, is read without complaint | Shallow: read records strictly, or give them a format number |
| `G1` | A removed member of a family stays in memory and in each snapshot for ever. A family used as a queue only grows | Undo needs it for 1,000 steps, and not for ever |

`G2` is a cost, and is told under **A year**.

### Closed by the builder while I worked, each one checked

| | It was |
| --- | --- |
| `V1` | Drop a field as the README says, undo once, and the process never opened again |
| `V2` | A rename, a snapshot, `renamed` removed later: one undo took back half of an input and said `undone`. The snapshot decided |
| `V3` | A renamed Undo and a snapshot: undo no longer stepped back |
| `V5` | A union read through its first member: the check passed, and the read dropped the field |
| `V6` | A family key's fields declared in another order: every member read empty |
| `V7` | A family key gained a field: members were listed and could not be found |
| `V8` | A sender's retry over an upgrade was told `IdReused` |
| `V9` | A renamed event on a running wire was delivered again from the start |
| `C4` | At the edge of undo's memory, half of an input was taken back |

## The questions in my mission

- **Is the snapshot a second place that decides?** At `9b7d553` yes, and at `a33787f` still yes for the history (`V2`, see **Cross-checks** for what kind of fault it was), though the report said "the record,
  and nothing else". At `e330e90` I found no way left, short of a snapshot changed by hand.
- **Is "the world may act twice if it ignores the id" acceptable?** Yes. No system can do better, and every path carries one id. But the id is an
  optional second argument that nothing asks about. The newcomer left it out, and noticed only later.
- **What is given up against today's product?**
  - *An accepted input is safe without its sender:* **given up**, and argued. The report says "yes, in another way". That is generous: a
    sender that dies before its step is kept has lost the input.
  - *The newest open owns the journal:* **half given up**, and argued. `S4` is its cost. So is outside work done twice: 10 to 14 of 200 in my runs.
  - *A host can refuse a whole step:* **kept** since `a33787f`, but for `start` (`S5`).
  - *A process's life on record:* **missing**, and the report says so.
- **Rollback.** Once new code has kept a step with a new field, old code will not start. The report says so. The newcomer met it too.
- **An old event after its schema gained a needed field:** holds. The process opens, a reader sees one `UnreadableEvent`, and a wire goes on.
- **A rename and a new shape in one release, two renames at once, a schema loosened then tightened:** hold.
- **A library that renames its own state** cannot say so itself. `Program.Part` has no `renamed`, so every program that uses the library has to write
  the line (**read**, `program/Program.ts`).
- **Two programs with a library at two versions:** their states never meet. Over a wire, a receiver drops an event's field it does not know, with no word (**read**).

### A year

`real/year.ts`, on SQLite. The first column is `a33787f`, the second `e330e90`.

| | 150,000 records | 60,000 records |
| --- | ---: | ---: |
| Disk | 56 MB | 22 MB |
| Open, with a snapshot | 23 ms | 14 ms |
| Open, with the snapshot lost | 1.6 s | 0.6 s |
| Start a wire of which one route never fired (`G2`) | 3.9 s | 1.5 s |

Opening stays cheap. An idle Watch at 10 seconds makes 6.3 million records a year. By the numbers above that is about a minute to open without
the snapshot, and two to three minutes to start such a wire, at **every** start. I did not run that size.

## Three libraries by a stranger

[`lib/`](./lib/), 1 test of all three together and 2 of what they cannot do. They use the public files only.

| | In "record" | In the rival |
| --- | --- | --- |
| **Permission**, wraps each input | Works. `permission.all({ ...handlers })`. Each payload must carry who asks, as a step does not know its sender. Typing it took a mapped type | Works, one line from outside. Undo is checked too |
| **Announce**, says an event from within another program's step | Works by wrapping a handler and adding to its list. Used twice. From deep inside a handler it cannot speak | Works the same way |
| **Lookup**, outside work with a saved answer | Works, 45 lines. It cannot hand the value back: the program passes a `then` | Cannot be written with `Library.extend`: there is no place for a Command |

- **All three compiled at the first try and ran beside Undo and a restart.** That is the best thing I can say of the surface.
- **What it is missing:** a wrapper around *every* step. The answer of a command passes no check, so a grant taken away while the work is under way does not
  stop it. And `undo` has no payload, so it stands outside the check: anybody can send `undo` and get a revoked grant back.
- **What the rival's author has to know:** the order of wrapping matters. Here it does not.
- The rival's tests are kept in `rival/` as text, since they need its folder: copy them to `candidates/component/x/`. They passed at `04f32e6`.

## A newcomer's reading

A fresh agent had the README and Notes at `9b7d553`, and nothing else. Its log is [`newcomer/LOG.md`](./newcomer/LOG.md).

| | Tags on a note, find by tag | A slow title service in `save` |
| --- | --- | --- |
| Finished | yes, old data and undo included | yes |
| Failed compiles, failed runs | 1, 0 | 2, 3 |

- **It did not fight the rule that a step never waits.** It went to `Command` first, because the README had said so.
- **It got the hard part wrong with green tests:** `U1` above. It found it only by trying odd orders of its own.
- **The README's recipe for a new field**, used on an input, made the field required for every sender. The README has since been fixed.
- **One compiler message misled:** a mistake elsewhere made `uses` say that "`events` do not list it", when they did.
- **A defect in the service was tried again with nothing said to the caller**, and `ask` had no answer after five minutes.
- One agent is one agent.

My own reading. What confused me most: `was` and `now` in a write are places and not values. A state name can be in five lists (`uses`,
`renamed`, `retired`, `renamedEvents`, `renamedInputs`), and only some are checked. And `commit` in `Journal.ts` has one loop for four cases. The mistake I
came closest to: writing a migration in `start`.

## Size

The kernel is **1,373** lines at `e330e90`, by the builder's own counter. `bench/lines.txt` and my mission say 1,245. The fixes of one evening added 128.

- **No test went red without these guards** (`9a3d949`; some may be tested since): the store that lies about a taken place, the check of a family's key at the start,
  "stop trying when refused", stopping work that another copy has answered, and dropping a removed forward-only member. The first is for a case that
  only a broken store can make, and `laws.ts` covers it. The other four do something.
- **What could go back to Effect (belief, not tried):** the bell in `Journal.ts` is close to a `SubscriptionRef`. I would expect 15 to 30 lines, not hundreds.
- **The size is real.** It is not padding. Most of it is upgrades, and I found more missing there than too much.

## What should survive, and what should not

- **Survive: one input, one record, one append that the store may refuse.** With undo, wires, deduplication and audit read from that record. Every attack on this part failed.
- **Not: a list of names to remember for each change, some checked and some not.** The checked ones (a state's name) work very well. The unchecked ones
  (`renamedInputs`, `version` for a meaning, `start` for a move) fail in silence, which is what this model was meant to end.

## Would I build Kalfa's programs on this?

**Yes, on this one, with two things from the rival. I am about 70% sure.** The rival's own checker reached the same choice from the other side, without attacking `record`. I would take record's step, its store, its named states and its commands. A library
here can hand a value back to a handler and can bring outside work, and the rival's cannot do the second at all. It also stands on stable modules, where
the rival stands on one that is 24 days old and experimental. From the rival I would take a wrapper that sees every step whole, answers of commands included,
and an undo that goes back one step at a time. What I would give up with open eyes is purity: the rival's `update` does not take an Effect, so `S1` to `S3`
are much harder to write there. Before a program with data that matters runs on it, I would want `S4`, `V4`, `V9b`, `C1` and `U1` closed, and one more attack that
finds little. **What would change my mind:** `effect/ui` turning stable and `extend` taking Commands. Or a count of Kalfa's real libraries that shows most of
them wrap a program and few are called from a handler. Or a next attack that finds as many faults again: then the model asks for more care than a small team has.

## What this cannot tell us

- Whether the faults are near their end. Each attacker found new ones.
- Anything about a power cut, a network disk, more than one machine or gigabytes of records.
- How the rival compares under one and the same attack. I ran two small files against it. Its own checker (`claude/lab-s-component`) found 25 faults, with other tests than mine.
- How `Store` laws hold for a store I did not write. My log file has no fence between operating system processes, and says so.
- The guards I took out, and 2,880 as the count of kills, are from commits just before the last one. The suite itself was run again on the last.
