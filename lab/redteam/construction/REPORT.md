# Second opinion on names from construction

**Done.** Checked at `028507c` of `claude/lab-x-construction`, first at `1ff2139`. The code that opens a process and makes the three checks is the same in both.

## Can I try a change and decline it?

**Yes, if examining and accepting are two acts. Today opening is both.** The kernel already looks first and writes last. What is missing is a stop between the two where a person can say no. I put one
there from outside, with the kernel unchanged: new code runs over a ledger that refuses every write, and the one entry it then tries to write is what accepting would do (`accept/Look.ts`, about 50 lines).

| | Construction | Through the owner | A list (`record`) |
| --- | --- | --- | --- |
| **Look:** does it claim or write? | **No.** Every row of every table and SQLite's count of commits are the same before and after, for code that adds a state, renames one, or is refused. It says which states it would add and rename, the reasons of a refusal, and which waiting messages it cannot read. **But a look runs construction,** so a timer forked there can do its outside work | **No, and nothing of the program runs.** The declarations and the saved data are enough. This closes the one hole on the left | An open that is given no message wrote nothing in my two cases, a new state and a rename. What else runs at such an open (timers, waiting commands) I did not test |
| **Decline:** can the old version go on? | **Yes, with everything unchanged.** It finishes the message that was already accepted, and undo goes on. Its record is equal to one where nobody looked. A look does not end an old copy that is running | The same store, so the same is expected. I tested only that the look writes nothing | **Yes,** the old code opens after it. It keeps no accepted message without its sender, so that half does not apply |
| **Accept,** and only undo's history holds a bad value | Study's kernel: **not refused,** and the process is lost (`U1`). Patched: **refused at the undo, before the first bad write.** The state keeps its bytes, other work goes on, and the old code can still open and undo it | The same kernel, so the same. Not run on this form | Refused at the undo: closed by its builder at `e330e90` (`V1`) |

**What has to move for a decline to be free?** Nothing in what is written. Fresh values and renames are already in the claim's own entry, and a refused start or a look never gets there. What must change is that
**opening may not accept by itself.** `U6` is an acceptance that nobody was asked about.

**To take back a change after it was accepted** is another question:

- **It added a state:** free if the fresh value is saved with that state's first write and not at the claim, as the list does, or with the looser check of names, which is what I tested. The first way brings back
  the fault the author cured: a fresh value could change between versions while it is unsaved.
- **It renamed a state:** no way back in either kernel. The rename is on record with the claim.
- **Accepting ends an old copy that is running, and starts on the waiting messages at once.** One that the new code cannot read is used up (`U10`). So the look has to name them, and it does.

**Where to refuse a bad undo: at the undo, and tell the person before they accept.**

- *At the undo* it is always caught, whatever library made the change, since the kernel checks what a change makes before it is kept. About 5 lines of the patch.
- *At the start, by reading history,* I advise against it. The kernel does not know which of a library's saved values are history. And one old step among a hundred would refuse a change whose present data is fine.
- *Before accepting,* a rehearsal can say it: copy the file, open the new code on the copy, press undo until it stops. In the test it stops at the first undo, and the real file is not touched. It covers that one path,
  and not every later mix of undo, redo and new work. It also runs construction.

**What the person is told today is too little.** The look gives sentences (`no state is named "notes", and one is saved`). The refused undo gives only `misfit:items`. It should say that this step was made by another version
and cannot be undone by this one. Undo then stops at that step each time, and nothing older can be undone. New work can. Words, and a way past that step, are not built.

**One limit of any look:** the old copy may write after it. Accepting makes the three checks again, so it is safe, but what the person read may be out of date.

| Part of the question | Test |
| --- | --- |
| A look makes no claim and no write, and says what would change | new: `accept/try-and-decline`, part 1, with a control that shows the watch on the store does see an acceptance |
| A refused start writes nothing and disturbs no running copy | had it: `breaks/6`, 20 refused starts |
| A stop in the middle of accepting leaves the old process or the new one, whole | had it: `breaks/6`, the sweep |
| The old version finishes the accepted message after a decline | new: `accept/try-and-decline`, part 2. The author's `test/kernel` had it for a refused start |
| Opening is an acceptance | had it: `U6`, and the control in part 2 |
| The undo is refused before the first bad write, and the rehearsal | new: `mends/accept.test.ts`, patched kernel only. `U1` is the control on the study's kernel |
| The other forms | new: `accept/other-forms`, and the last test of `rival/list` |

How sure: very sure of the first two rows for construction, since they compare the whole store. Sure of the third for Undo, and I tried no other library that keeps changes. All of it is on SQLite, with one process, in one evening.

## Verdict

**The claim stands in its main part: no list is needed.** For states made in the body of construction, the kernel knows every name before the first
step, and nobody writes a name twice. **The three refusals are weaker than the report says,** and mostly for reasons that a list would share.

| Check at the start | Verdict | Where it fails |
| --- | --- | --- |
| Two states with one name | **stands** for states and for a family's own name | Two keys of a family that meet share one value (`F2`). The new outputs have no such check (`O1`) |
| A saved name that nobody has | **stands** for states, **fails** for a family's keys | Keys built another way all read as fresh, in silence (`F1`). A read during construction sees the fresh value although the rename was declared (`B1`). It also refuses many starts that are safe (`U6`, `U7`, `L3`) |
| Saved data the code would drop | **weaker than claimed** | It reads each state, and not what a library keeps inside one: an undo brings back bytes the code cannot read, and the process never opens again (`U1`). A write can still drop a field (`U4b`) |

**It is not hooks.** Identity is the name alone, and I could not break that. One rule does remain that a hook also has: do not make a state under a condition. It is
a rule of presence and not of order, and a mend of a few lines removes most of it (below).

**What I would choose:** a state made through its owner, `const notes = State.make(Notes, "notes", ...)` in spirit, then construction, then a list.
**About 60% on owner over construction, about 85% on either over a list.** Why the owner form:

- I built it on the study's own kernel (`rival/Owned.ts`, about 45 lines). It gets the same three checks, a library's private state included, with each name written once.
- It keeps what the product uses today: the state stays beside the program, a handler in another file imports it, a test or a page can read it.
- The six faults that come from running code before the names are settled (`B1` to `B6`) are not needed there. The names are known when the file is loaded, so a kernel can
  check and claim first and construct after. **I did not build that order.** My version still claims inside construction.
- Its price: a library is told its owner (`Sequence.make(Notes, "ids")`), a file loaded too late throws, and a state shared by two programs is declared for each. A state of the wrong
  owner is a defect at its first use, or does not compile if a state asks for its owner as `emit` does. Both are tested.

**The weak point of my choice:** I wrote that form and its 4 tests, and nobody has attacked it. Construction has been attacked. If a decision must rest on tested code alone,
take construction with the mends.

**What would change my mind:** people or agents writing real libraries in both forms and doing better with construction. A count that shows most libraries need work at the
start as well as a state. Or an attack on the owner form that finds as much as this one did.

## The findings that matter most

1. **A new copy may never get in while the old one is busy** (`B5`). The open is now a look, then construction, then a claim, and the claim fails if the old copy wrote
   meanwhile. With a message about every 5 ms and a construction of 30 ms, the new copy constructed more than 30 times in 3 seconds and did not open until the traffic stopped.
   Each try runs what construction does outside again, with no pause and no limit. *Mended and tested: look again without constructing again.*
2. **Construction reads before the names are settled** (`B1` to `B3`). A state with `renamedFrom` reads as empty during the first start. A fresh value that is not a constant is one
   value there and another on file. A timer whose name was changed with care runs its outside work again, if construction waits for anything after making it. All in silence. *Mended and tested.*
3. **Undo can lock a process for good, after a start that passed all checks** (`U1`). Old code saved a colored item, then cleared the list. New code without colors opens, since
   no color is left in the state. One undo says `undone`, the next read is a defect, and that code can never open the process again. *Mended and tested: check what a change
   makes before it is kept.*
4. **Any release that adds one state has no way back** (`U6`). Fresh values are saved at the open, so opening once, with no message, is enough to refuse the old code. With the list
   candidate the old code still opens until the new state is written (`rival/list.test.ts`). The house rule already says there is no downgrade for newer saved shapes, so this may be accepted. It should be known.
5. **A wrapping library cannot have private state** (`M1`). A middleware's layer is built outside the process. So the page the study recommends, `.pipe(Undo.undoable)`, is closed to this
   form until the kernel builds middleware for each process. The report says only that it did not try both. *A missing part.*
6. **Two libraries that each use a third in private cannot be used together** (`L1`), and the program's author can do nothing about it. A list has the same fault. *A missing part: a prefix that the program gives.*

## How bad is the false alarm?

**In the product today: not at all, as far as a text search shows.** Every state found in the packs, `kalfa/os`, `kalfa/agents` and `kalfa/fabsh` is a constant at the top of a file. None is under a condition.

**With flags and libraries: bad at the worst moment.** Turning a flag off is what one does when something is wrong, and it stops the process from opening. If the flag changes while the
process runs, nothing happens until some later defect restarts it, and then it ends (`U7`). A newcomer met the same refusal on their first try.

**Is there a clean way to say "may be absent"?** Three, from today to best:

- Make the state always, and put the condition where it is used. This is the author's advice, and it works. It does not help a library that is called only sometimes.
- `on ? State.make("beta", ...) : State.retire("beta")`. It opens both ways and keeps the value. The name is written twice, and a library's private name must be known.
- **Ask less of the check.** A rename always leaves two things: a saved name with no home, and a home with nothing saved. When every state made here has something saved, nothing
  can read as fresh. So refuse a missing name only when some state or family made here has nothing saved. Built and tested: flags, libraries taken out and rollbacks then
  open, and renames are still refused. **Its price, also tested:** if one release drops `old` and renames `texts` to `old`, it opens and reads the dropped value. The strict check refuses that.

## Every counterexample

25 failures. Each is a test in `breaks/` that passes while the failure is there. "Mended" means closed by [`mends/mends.patch`](./mends/mends.patch), 61 lines in and 20 out.

| | What it shows | Kind | Also with a list? |
| --- | --- | --- | --- |
| `B1` | A read during construction of a renamed state gives the fresh value | **Construction.** Mended | no |
| `B2` | The same for a fresh value that is not a constant | **Construction.** Mended | no |
| `B3` | A renamed timer does its outside work again at once | **Construction.** Mended | no |
| `B4` | `Step.run` in the body, not forked, compiles and hangs the start for ever | **Construction.** Mended for the body itself. A child fiber that the body waits for still hangs (read, not tested) | no |
| `B5` | A busy old copy keeps the new one out | **Construction,** since the window holds all of it. Mended, but for a value read early that keeps changing | no |
| `B6` | A state made in forked work is known or not by who is faster, and the same code is refused later | **Construction.** The refusal goes with the looser check. The race stays | no |
| `U1` | Undo brings back bytes the code cannot read | Any form. Mended | `record` had it and closed it |
| `U2` | `Step.apply` writes any state by its name, with no handle and no schema. So "the handle is the only way to the value" is not true | Any form. The schema half is mended | not run |
| `U3` | After a state is retired, every undo is refused at the first step that touched it | Undo's design | not run |
| `U4b` | A union with the old shape first: a write cuts a field off a note it did not touch | Any form. Mended | `record` had it |
| `U5` | A schema that recovers from what it cannot read passes, and the next write replaces the data | The author of the schema asked for it. Nothing warns | likely |
| `U6` | Opening new code once locks the old code out | The check, and saving fresh values. Mended by the looser check | only once the state is written |
| `U7` | A flag turned off ends a running process at its next restart | The check. Mended by the looser check | the refusal yes, when it restarts not run |
| `U8` | A rename cannot be taken back, not even by a new rename to the first name. The report says another rename is the way back: only to a third name | Small, not built | not run |
| `U9` | Undo taken out and put back takes away a day of work and says `undone`. Redo does not bring it back | Undo and `Step.apply`. Mended: that undo is now refused | not run |
| `U10` | An accepted input that new code cannot read is used up and dropped, where a state it cannot read stops the start | A missing part: look at the waiting inputs too | `record` keeps no inbox |
| `F1` | New code builds family keys another way: all read as fresh, in silence | **Sits on any form.** Keys are not known at the start | likely |
| `F2` | Two keys that meet share one value | Any form | likely |
| `F3` | A family can be retired only key by key, for keys the author must know in every process | Small, not built | not run |
| `L1` | Two libraries that use a third in private are refused together | A missing part | yes |
| `L2` | A library that renames its own state strands every process, unless it carries the old name | Works as designed, and loud | not run |
| `L3` | A library that makes a state only when asked is refused when not asked | The check. Mended by the looser check | yes, once written |
| `M1` | A middleware cannot make a private state | A missing part | no: `record`'s Undo has one |
| `M2` | Two programs merged into one process cannot share a state on purpose: the plain way is a clash | A missing part. A handle handed over by hand might do it, not tried | not run |
| `O1` | Two outputs with one name: the later one answers for both, in silence | Small, not built | no outputs there |

**The case the report marks CANNOT can be closed** (`U4`, `U4b`). The strict read is right. The write is not strict, and it takes the first member of the union that fits. Making every
write strict is wrong: it broke the study's own Undo, which hands the kernel a value with one property too many. Trying strict first and falling back works.

**The patch and the author's tests:** on `028507c` 81 of 89 pass. Seven of the eight red ones ask for the stricter check of names, and one counts that the program is constructed twice. Those are choices my patch
changes on purpose. The shared suite passes on the patched kernel (1 seed, run at `1ff2139`).

## What I could not break

- **Identity by name** (`breaks/1-identity`). 40 drawn versions on one file: other orders, a helper, a loop, a condition that holds, three calls deep, a computed name, one after another or all at once. Each read
  what the others saved. A library as a `Layer` inside construction works. A name from a clock or a random id is refused at the second start.
- **The open in two parts, for safety** (`breaks/6`). A stop at each statement of an open that renames and adds a state, 20 without and 21 with a snapshot: always the old process or the new one, whole, and undo
  goes on. 20 refused starts beside a busy copy left nothing on file and did not disturb it. Two new copies at once over an old one lost and doubled nothing, ten times.
- **A rename and a new shape in one release,** which the author had not tried: values, undo across the change and redo after a reopen all hold.
- **The three promises.** Two writers on one journal and a refused step: I found nothing. An accepted input is safe without its sender **as long as the code can still read it** (`U10`).
- **What a refused start can do outside** is as the report says: work forked in construction runs before the refusal. `B5` makes that happen many times over.

## The shared suite

My own adapter ([`conformance/`](./conformance/)) shares no code with the author's. It reads what was said with SQL, past the kernel, and cuts before a statement or after it, when the write is kept
and nobody heard. Every statement to SQLite counts as a call.

- C1 to C7 pass at 2 seeds of 40 operations for both kinds of cut. So do cuts at ten deeper places, up to statement 70. 2,204 cuts, none failed.
- The author's own suite at 25 seeds passes here, 7 of 7 in 177 seconds at `1ff2139`. With the lab's 20 second limit and other tests running, four of the seven timed out. That is the limit, not a fault.
- The author's 32 kill tests, the real `SIGKILL`s and the two real processes pass here. All 11 broken copies are caught.
- `poll` had to move the test clock, as Watch has no such input.

## What the move costs an author

A fresh agent wrote a rate limit, a todo program with handlers in a second file, an optional feature and tests ([`newcomer/`](./newcomer/), its log is `LOG.md`). It read the programs, the libraries and the kernel's public files, and no report. **It had no failed compile and one failed run
that came from the form.** The library was right the first time.

What it fought, worst first: undo stuck after an option was turned off (`U3`, found by printing an exit, with all tests green). The refusal of an option turned off, whose message names neither `retire` nor
`renamedFrom`. A test cannot start from saved values, so it sent 500 real messages. A test cannot read a private state by its name. Handlers in a second file need types written by hand.

| | Today | A list (`record`) | Construction | Through the owner |
| --- | --- | --- | --- | --- |
| Times a name's state is written | once | twice | once | once |
| Where | beside the program | beside, and in `uses` | inside the layer | beside the program |
| A handler in another file | imports it | imports it | is given the handle, with a type written by hand | imports it |
| A test or a page reads it | yes | yes | through an input, or an output since `028507c` | yes |
| A clash of two types | does not compile | refused at the start | refused at the start | refused at the start |
| A name must be a literal word | yes, by its type | not checked | no | not in my version |
| Work before the check | none needed | none needed | all of construction | none needed, **not built** |

The product does use what construction takes away: five files outside its own import a state declared elsewhere (`Saved` in `kalfa/os/src/ScriptDecision.ts`, `last` in `kalfa/agents/src/program/turn.ts`), by text
search, and `ProgramTest` starts a step from the `states` a test names.

## Decision 1825: the substance, or only a line of code?

**Some of both, and a person should decide.** The rule of the decision, named states, each declared once, with no list, stands in construction and in the owner form. Its reason against call order stands too: a saved
value survives two lines being swapped. But the decision also says in its consequences that a state shows in each step's requirements and on the program's type, that a test runs one step from states it names, and
that a program provides its states. Construction ends the first two, and the listener's build proof with them (the author's finding, not rerun by me). Those are things an author and a test do, and not only where a line sits. Two consequences get better
in either form: a clash and a value that no longer fits are found at the start and not at the first touch. The decision accepted the later find in words ("found at the first read and not at start"), so any of the three forms changes that sentence. The owner form changes the least: one more argument, in the same place.

## What this cannot tell us

- **How the owner form fares under attack,** or on the product's own code. It is my own, 4 tests, one evening. Its checks before construction are a belief.
- **How authors do.** One agent is one agent, and it had the author's examples to copy. It did not write the same program in another form.
- **How often `B5` would happen.** It needs a construction slower than the gap between two messages. I did not measure either in the product.
- **Whether the mends are complete.** They close 13 of 25, tested by me alone. The other twelve stand.
- **"Likely" and "not run" in the table are not findings.** I ran six small tests on the list candidate, and no more.
- One machine, SQLite only. No power cut and no second host.

## Run it

```sh
pnpm install --frozen-lockfile        # at the root
cd lab && npm install && node findings/construction/setup.mjs && node redteam/construction/setup.mjs
npx vitest run redteam/construction/breaks redteam/construction/rival redteam/construction/accept redteam/construction/newcomer    # seconds
SEEDS=2 npx vitest run redteam/construction/conformance --testTimeout 240000                           # 3 minutes
node redteam/construction/mended.mjs                                                                   # the patched kernel. Closed breaks turn red
npx tsc --noEmit -p redteam/construction
```
