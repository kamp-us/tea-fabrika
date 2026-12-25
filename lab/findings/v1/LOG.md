# Research log, Program v1

Each entry is written before its experiment runs: the question, what I expect, and the control. What was found is in
[`REPORT.md`](./REPORT.md). Times are UTC, 25 December 2026. The window is 05:41 to 07:41, extended by the owner at 07:35 to 07:58.

## 05:44. Q1, one complete Notes program

- **Question.** Can the author API (an `RpcGroup`, a Layer that returns handlers and outputs) and the checked Undo (a
  button sends the edit it was shown) be one realistic Notes program, with no cast on the author's page?
- **I expect** yes for the page, with three things missing: Redo by the edit's identity, which the Undo library does not
  have yet. A way for a library to hand the program its outputs and replies as schemas, so the author does not retype
  them. And the library's own deep import of the kernel's `Patch`, which is not on the kernel's index.
- **Control.** The fifteenth findings' page compiles and runs, and the sixteenth's three button cases pass.
- **Smallest counterexample I will look for.** A line on the page that needs `as`, or a declared type the author must
  copy by hand from a library.

## 05:50. Q1, found

The page compiles with no cast and its three tests pass. Written down in the report. One thing I did not expect: no
handler needs its payload typed by hand, not even inside `Effect.fnUntraced(function* ...)`. The declaration types it
through the generator's return. The fifteenth findings' page annotates four payloads that it need not.

## 05:52. Q2, an answer that cannot be saved

- **Question.** A handler returns an answer of the right type and a wrong value. Today the process stops at every open.
  Which recovery keeps the most of: the writes that did succeed, one answer for one message id, and the order of
  messages?
- **Three strategies, all in the stand-in, with no kernel change.**
  - `stop`: today. Nothing is kept, the process stops, the message runs again at each open.
  - `refuse`: the answer is checked inside the step. A bad one becomes a typed failure, `Unanswerable`. Nothing of the step is kept.
  - `keep`: the step's writes and events are kept, and the answer on record is `Unanswerable` in place of the bad value.
- **I expect:** `stop` is the only one where the first message id ends with a right answer, after the code is mended,
  and it costs every other caller the notebook until then. `refuse` keeps the notebook open and loses nothing, and the
  caller must send a new message after the mend. `keep` keeps the write, and a caller who sends again after the mend
  saves the note twice.
- **Control.** A good answer behaves the same in all three. A typed failure behaves the same in all three.
- **Also tried:** a handler that dies. I expect `keep` cannot keep it, since nobody knows how far the handler got.

## 05:47. Q2, found

As expected, with one thing more: under `stop`, a message sent while the process is stopped is told `Stopped` and is
kept all the same. It runs after the mend. A caller who was told `Stopped` and sent again has its note twice.

## 05:48. Q3, the identity of a captured edit

- **Question.** A button holds the number of an edit. Is that number enough to name the edit across two notebooks, a
  replacement, a copy of the record, a restart, two callers at once, and an undo followed by a redo?
- **I expect** it holds over a restart and with two callers (one `undone`, one `changed`). I expect it to FAIL across
  two notebooks: the number is the place of a step in one process's record, two processes count alike, and a button of
  notebook A sent to notebook B takes back B's edit of the same number. I expect the same failure after a replacement by
  a fresh process, and for a copy. After undo and redo I expect the old number to work again, which may or may not be
  what a person means.
- **Control.** The three button cases of the sixteenth findings.
- **Smallest counterexample I will look for.** Two notebooks, one save in each, one click.

## 05:50. Q3, found

As expected for two notebooks and for a fresh notebook: a name that is only a place takes back the other notebook's
edit. A name made of the history's mark, the place and a mark of the change is refused there. Not expected: nothing
else separated the two ways. Restart, replacement in place, a copy, two callers and undo then redo behave alike.
What is left open: two copies that make the very same change at the same place share a name.

## 05:51. Q4, three libraries that do not know each other

- **Question.** Undo, Audit and Search are each written against the kernel alone. Does a page that takes all three
  behave the same whatever the order of the three lines? What does a reader see when one is taken out later, and when
  one of them fails?
- **I expect** order not to matter (watchers run by name). I expect one real clash: Audit and Search each keep their own
  state in a watcher, Undo's own steps are steps too, so Audit counts an undo as an edit (right) and Search must follow
  an undo (it reads the change, so it should). I expect the smallest counterexample to be about failure: a watcher that
  refuses, or dies, takes the author's step with it, so one library can veto or stop the whole page, and the author
  cannot say otherwise. Taking a library out should leave its state behind as an orphan and refuse or not refuse to open.
- **Control.** The page with no library, and with each one alone.

## 05:54. Q4, found

Order did not matter, to the byte. The failure cases went as expected (a veto, a stop). Not expected: two libraries
under one name are let in; Audit comes back with a hole it cannot see; and a library called inside a handler meets
Undo's local rule, so the author has to know both.

## 05:58. Q5, the smallest state interface for a third-party library

- **Question.** What is the least a library needs from the kernel to keep durable state, and does Effect or tea
  already have that shape?
- **I expect** four operations to be enough for the four libraries of question 4 (make a named state with a schema,
  read it, write it inside a step, watch whole steps), plus two that question 4 showed are missing (the saved form of a
  state, and being told of steps one missed). I expect Effect to have the read and write shape already
  (`SubscriptionRef`, `KeyValueStore.forSchema`, `Persistence`) and NOT to have "all writes of one step are kept
  together", which is the part we own. I expect tea to keep state by files and events, with no state service a library
  could take.
- **How I will test it.** Read the sources and their history. Then write the same small library against each shape and
  see which of the tests of question 4 it can pass.

## 06:00. Q5, found

As expected: Effect has the read and write shape and no "kept with the step". Not expected: tea's answer is no
interface at all (a pure slice that the author keeps), and it passes everything the kernel state passes at 18 bytes
less. Also not expected: Effect's `KeyValueStore` type says it needs nothing, so over the kernel it cannot say "only
in a step", and a write from a read is caught only when it runs.

## 06:01. Q6, three programs that are not Notes

- **Question.** Where does the surviving API (the author page, answers refused when bad, edits named by origin, Undo by
  button) fit only because Notes is one list, with no outside work and no keyed reads?
- **The three.** `Board`: cards that are moved, so the list is reordered. `Bank`: accounts in a family, a transfer over
  two of them, a rule that the total never changes. `Jobs`: outside work by a command, an answer that comes later, a
  restart in the middle.
- **I expect** four places to show. (1) An output takes no argument, so "the balance of account 7" must be an input,
  which is a step on record for a read. (2) Undo is given states, and a family is not a state, so a transfer cannot be
  put under Undo's local rule. (3) Changes are kept by place in a list, so taking back an edit after a reorder either
  refuses or changes the wrong card. (4) An input answers when its handler ends, so an input that starts outside work
  cannot answer with its result, and the answer step is an edit nobody clicked.
- **Control.** Each program's plain moves pass first.

## 06:05. Q6, found

Three of four expectations held (no argument on an output, a family is not a state, an input cannot answer with
outside work). The fourth did not: a reorder never took back the wrong card. It costs bytes instead, 25 times a rename.
Not expected: Undo takes back a step's state and not its ask, so outside work goes on for a job that is gone; an
outside answer that does not fit leaves a job running with no sign; a watcher has no value from before the step.

## 06:07. Q7, a rival Program API

- **The rival, in one line.** One model, pure steps, libraries as slices and folds: a program is one object with a
  model schema, inputs whose handlers are pure functions `(model, payload) -> model, answer`, outputs that are pure
  reads and may take an argument, and `uses`, where a library adds its slice, its fold, its inputs and its outputs.
- **Why this one.** It is the shape tea settled on, and questions 4 to 6 each failed at a point where the candidate
  lets code run with effects around a step: a watcher that refuses or dies, a library that hides its state, a
  handler that writes and then dies, a read that must be a step.
- **I expect the rival to win** on: lines for a library with a button (1 against 8), a bad answer and a dying handler
  (nothing to recover, since nothing is written before the handler ends), a veto and a stop by a library (a fold
  cannot refuse, and a fold that throws can be set aside), a read with an argument, Undo over keyed state.
- **I expect it to lose** on: the split between a contract and its implementation (one object holds both), cost when
  the model is large (the whole model is read and compared at every step), renaming and retiring one state (there is
  one state), and anything that wants an Effect service inside a step.
- **How.** Built on the same kernel, so replay, message ids and the record are the same. The same tests as questions
  1, 2, 3, 4 and 6 are run on it, and the cost of a step is measured at 100 and 1,000 notes for both.
- **Control.** The candidate's own results on those tests, already on record.

## 06:12. Q7, found

The rival won every case I expected, and three more (Undo of a step that asked, the value before a step, a declared
failure for a rule). It lost on the split of contract and code, on one state, and on types inside a library, as
expected. Not expected: the cost with size is small, 25 to 35 percent, because the candidate also grows with the list.

## 06:16. Q8, the rival's parts in the candidate's shape

- **Question.** The rival won eight cases and lost the split between a contract and its code. Can the candidate keep
  its split and win the same eight? What does each cost: lines in a library, lines in the wiring, or a change to the
  kernel?
- **I expect** six of the eight to need no kernel change: a library's inputs joined to the declaration (upstream
  `RpcGroup.merge` and a spread), a watcher as a pure fold that cannot refuse and is set aside when it throws (a
  library over `Step.after`), told when away (marks), a rule with a declared failure (a function around the handler),
  Undo that will not take back a step that asked (three lines in Undo), Undo over a family (ten lines in Undo). I
  expect one to need the kernel: an output with an argument. I expect one to stay lost: a library's refusal that
  vetoes every step is still possible, because `Step.after` stays public.
- **Control.** The candidate's and the rival's results on the same cases, on record in sections 4, 6 and 7.

## 06:23. Q8, found

Better than expected: seven of the eight need no kernel change, and I expected six. The watcher as a pure fold, told
when away and given the values before, is a library of 116 lines over `Step.after`. As expected, an output with an
argument needs the kernel (five lines), and the veto stays for a library that uses `Step.after` directly.

## 06:24. Q9, what a step costs as the list grows

- **Question.** In question 7 one save took 5 ms at 100 notes and 40 to 47 ms at 1,000, in the candidate as much as
  in the rival. Where does the time go, and is it the design or the libraries?
- **I expect** the plain page with no library to be linear already, because the kernel reads, checks, compares and
  writes the whole of a state that a step touches, and Notes keeps every note in one state. I expect Undo to add a
  third to a half (its marks read the whole list), a fold about the same, and a page that keeps one state for each
  note (a family) to make a save cost the same at any size.
- **Control.** The same page at 100 notes.
- **Why it matters.** If a step is linear in the size of the state it touches, "one list in one state" is a shape
  that only a small Notes can afford, and the author's page should say so or the kernel should not pay it.

## 06:36. Q10, a library that must refuse

- **Question.** Question 8 left one thing: a library that must refuse (a permission check, a hard quota) had only
  `Step.after`, whose refusal reaches every step, Undo included, and is in no contract. Is there a declared door?
- **I expect** upstream to have it already: `RpcMiddleware`, with a failure schema that joins the error of every Rpc
  it is put on, and `group.middleware(M)`, which covers "all the procedures added to the group until this point". So
  the order of `.middleware` and `.merge` on the page would say which inputs a library may refuse, and Undo can be
  left out of it by the author, in the contract.
- **I expect to find** that the failure is declared (in the type and in the saved schema), that a refused input keeps
  nothing and the process stays open, that a middleware which dies is a failure of that message under `refuse`, and
  that a hard quota becomes a fold that counts and a middleware that reads the count.
- **Control.** The same page with no middleware. And question 4's Audit by `Step.after`, which vetoes Undo.

## 06:40. Q9, found

Wrong about the plain page: it is nearly flat (1.9 ms at 100 notes, 3.6 at 1,000), because the kernel keeps a patch.
Wrong about Undo too: it is not a third on top, it is the whole growth (4.8 to 47.3 ms), and the cause is its history
in one state, which grows with edits. With the last 50 edits kept, 8.6 ms. Right about the fold (linear, 14 ms) and
about one state for each note (flat, 0.9 ms). My first assertion failed, and I rewrote it to what was measured.

## 06:41. Q10, found

As expected on every point. The failure is declared in the type and in the saved schema. A refused input keeps nothing
and the process stays open. Where `.middleware` stands on the page decides whether Undo is under the check. A check
that dies fails one message. One thing I did not expect: a check that is declared and has no code must be caught by
the wiring, and I made it refuse the open, by name. About 25 lines in the stand-in, no kernel change.

## 06:42 to 06:47. Thirteen workers, each its own cloud session

The owner allowed child sessions for the last hour. Eight on the weakest assumptions left, five on the engineering
chief's handoff of 06:41 UTC. Each writes its own hypothesis log in its folder `w-*/` before it runs.

## 06:50. The engineering chief's five, my predictions before any worker reports

1. **A bad week.** I expect the first wrong answer to be the old Undo click after the storage layout changed: the
   history holds patches against the old states, so the click answers `changed` at best, or puts a value back into a
   state that the new code no longer reads. I expect no wrong notebook (the edit's name holds the origin), and no
   duplicate announcement on a retry in place. I expect a copy to lose the held button (`changed`) by design.
2. **The judge.** I expect it to find a real disagreement in under 1,000 histories, most likely around redo after an
   archive by the other caller. I expect it to miss at least one of five planted bugs: the one that changes no reply,
   such as a history limit that is off by one.
3. **Cheap Undo.** I expect a history kept as one small state for each act to bring a save within twice plain at 10,000
   notes with the whole history kept, and the undo of the oldest act to stay cheap. I expect reopen to get slower.
4. **A job outside.** I expect two executions when the worker forgets ids and the process dies after the worker took
   the request and before the record kept it. I expect the API to have no honest word for it: the job says `running`.
5. **Deletions.** I expect the reads group to go at the price of a row on record for each read, the watcher hook to be
   the one that cannot go (Undo becomes a call in every handler), and `family` and `asks` to be library changes only.

## 07:24. A probe of the maintainer's untested assumption, written before the run

The reservations maintainer made the rival's new key optional and never tried it as a plain required key. My guess
before the run: with a required key the rival cannot open a record saved before the change, and the first message
after the swap fails or the open itself fails. Control: the maintainer's optional key, which passes at all 41 switch
points. Candidate 2's control is its new state with a default, which also passes.

**Found, 07:24.** The guess held, and better than I guessed. With a required key, a new record works and the old
record is refused at open, before any step: `NotOpened`, "the saved value of \"model\" does not fit its schema:
Missing key at [\"waits\"]. A new field? Give it a default with Schema.withDecodingDefault". Nothing is written and
the old version still opens the same folder. So the maintainer's caution was needed, and the kernel would have told
it so in one line. What this cannot show: whether an author reads that line. 3 tests in
`study/reservations/probe/`.

## 07:25. A second probe, written before the run: the storage swap by the kernel's own migration

The Notes maintainer kept two states and a fallback by hand, and wrote that the API cannot move a saved state. The
kernel has `migrations`. My guess: with one state `notes`, a new schema and `migrations: { 1: State.migration(old,
to) }`, the same 16 change checks and 12 start checks pass, the client plays across all 8 swap points, and the
notebook is shorter than the maintainer's. What would prove it wrong: the lost reply before the swap. The migration
runs at open, before the retry is answered. Control: the maintainer's own version, 36 of 36.

**Found, 07:26.** Half right. With one state and `migrations: { 1: State.migration(List, to) }`, the same checks
pass on the first run: 36 of 36 (8 swap points for the client, 16 change checks, 12 start checks). Control: the same
file with a migration that drops the old notes fails 11 of 36, so the checks do see the migration. Where I was
wrong: it is not shorter. 82 lines against the maintainer's 81. What it buys is one state in place of two, no `null`
case, and no old list left in the saved record. The rival's `Machine.make` keeps its model in one kernel state and
passes no `migrations` option through, so on the rival the hand fallback is the only way today. What this cannot
show: going back. I did not open the migrated folder with the old version. 36 tests in
`study/notes/maintainer/probe/`.

## 07:27. A third probe, written before the run: going back after the change

Nobody in the study opened a changed record with the old version. My guess: candidate 2 refuses to open in both
applications, by name, because a state is saved that the old program does not declare. The rival opens and carries
on, since its one model with an optional key reads as the old model with a key too many, and the waiting list is
dropped without a word. Control: forward across the change, which passes on all four.

**Found, 07:28.** Wrong on the rival, right on candidate 2, and the news is good. Nothing was lost without a word in
any of five builds. Going back either works whole or is refused at open, by name, with nothing written.

- Reservations, candidate 2: the first version opens after 1 and after 8 moves and is refused after 20, with no
  new feature used. The new code had read `waits`, which saves its default, and the old program has no such state.
- Reservations, the rival: the first version opens after 1, 8 and 20 moves, since the old client never joins a line
  and so the key is never written. With one person in line it is refused: "Expected no excess property at
  [\"waits\"]". I had guessed the line would be dropped in silence. It is not.
- Notes, all three (two states by hand, the kernel's migration, the rival): refused from the first move, each by
  name. The migrated one says "the saved value of \"notes\" is of version 1, and this code knows 0".

So the one difference: candidate 2 closes the way back as soon as the new code has read its new state, the rival
only once the new feature is used. What this cannot show: a way back that works, which neither API has, and what an
operator does with the refusal. 7 tests in `study/back/`.

## 07:29. The fortieth session: the Notes change by a second maintainer, in the other order

The first Notes maintainer did candidate 2 first and needed two tries there and one on the rival, and said the order
explains it. My guess before the run: in the other order the tries swap, so the rival takes the extra try or both
take one, and all checks pass again. What would prove the order story wrong: candidate 2 second and still two tries
for the same reason, a read that cannot fail. Same brief, same pinned revision `5e1d79542`, the order turned, its own
folder `study/notes/maintainer2/`.

**Found, 07:30.** No result, and a mistake of mine. The engineering chief had asked at 07:23 to keep the spare slot.
I had last read the thread at 07:22 and started this session at 07:28. It judged the time too short, changed
neither version and ended in 48 seconds. Archived, branch not merged, 0.61 dollars. The order's bias stays
unmeasured.

## 07:30. Three corrections from the engineering chief, taken

By each skeptic's published rule none of the three futures beat its control. I had called the second "beaten in
part": its rule says one real request from a preview means no better, and there was one. The other two are ties by
the engineering chief's own runs with the skeptics' scorers, which I did not repeat. `study/RESULTS.md` now says so.

## 07:31. A replay of the engineering chief's scorer run, written before the run

The engineering chief ran the builder's four ways to replay through the skeptic's scorer and got penalties 15, 19, 6
and 3, against 3 for the text command. My guess: I get the same five numbers with the same mapping (section ids kept
in order, the three reply words mapped). If not, the mapping is where we differ.

**Found, 07:32.** The same five numbers: 15, 19, 6 and 3 for the four ways to replay, 3 for the text command. So the
best way to replay ties the command by the skeptic's scorer, as the engineering chief said. 1 test,
`study/futures/teach/director.test.ts`. What this cannot show: the tie on the moment's four places, which I did
not replay.

## 07:33. A replay of the engineering chief's tie on the moment, written before the run

The engineering chief says the pointer and find in page tie on "where is the storage line now" at revisions 6 to 9,
with the honest miss at revision 8 on both. My guess: I get right, right, honest miss, right from each side.

**Found, 07:33.** As guessed, on both sides: right at 6, right at 7, honest miss at 8, right at 9, for each handle on
the storage line. So the pointer ties with find in page on the four current places. 1 test,
`study/futures/moment/director.test.ts`. What this cannot show: the engineering chief's case of a reworded line at
revision 8, which I did not build.

## 07:34. Last checks before the handoff

`npx vitest run candidates/joined/ --maxWorkers=2`: 155 passed, 2 skipped, the kernel's own suite, unchanged.
`npx tsc --noEmit -p findings/v1`: clean. No file outside `lab/` differs from main.

## 07:36. Thirty late probes, started after the owner extended the window to 07:58 UTC

The engineering chief's ten questions, three workers each: an example, a plain control, a counterexample. One brief,
`late/BRIEF.md`. My guesses before any reports: (1) the retry after an edit keeps the count on both APIs, since
replies belong to the kernel. (2) Going back after a mere read is refused on candidate 2, as my own probe showed. (3)
Two tasks with the same words cannot be told apart by words alone, and the control with ids can. (4) The pointer
picks the copy, as the engineering chief saw. (5) Nothing keeps a preview's work local today. (6) The sender is
lost on forwarding unless the forwarder passes it by hand. (7) No typed missing read on candidate 2 today. (8) Undo
says "undone" for a step whose outside work ran, unless the program says otherwise. (9) An Undo survives an
upgrade in place. (10) 40 switch points, not 41. 29 started at once. The thirtieth was refused by the platform for
a limit.

**Found, 07:43 to 07:49.** 29 probes pushed a guess, a test and a note within six minutes. Of my ten guesses six
were right, one right for the wrong reason, three wrong (2, 8, 9): see `late/RESULTS.md`. The thirtieth probe never
started, so I ran it: 40 rounds switch, 39 of them on a record that holds something. Ten reviewers, started 07:45,
each let its row stand with a change, and I made the changes. None of the reviewers ran a test.

## 07:50. Six follow-ups on what the reviewers left open

One worker each, hard stop 07:54: a step that reads the new state and writes nothing (2), the two things printed
and not asserted after Undo of a typed-in result (8), that a held Undo after a rename really changes nothing (9),
outside work through the declared door in a preview (5), the edit on candidate 2 run and not read (1), and the
smallest mend of the pointer in a copy (4). My guesses: (2) it does close the way back, since the kernel saves a
default on the first step that reads it. (8) both hold. (9) holds. (5) with a made-up worker handed to the preview
the real recorder stays at 0. (1) candidate 2's host has the same rule and refuses the same way. (4) the mend works
and costs an honest miss somewhere.

**Found, 07:54.** Of the six follow-ups, two ran and held as I guessed (8, and the mend of 4 with its cost). One
showed that its question cannot be asked of this program (2), so my guess there stays unchecked. Three did not run
for want of time (1, 5, 9). I ran 9's draft myself: it passes on the four outputs. All 46 late sessions are
archived. The window closes at 07:58 UTC.

# The second window, 07:58 to 09:58 UTC

The owner set the same goal again for two more hours. All seven questions have an answer, so this window starts
from what the first left undone and from the weakest things still standing.

## 07:58. Wave A, my guesses before any worker reports

Fifteen workers, one brief (`x/BRIEF.md`), push by 08:27. What I expect:

- `join`: the patches compose, with one real conflict, between the clock and the refused record, since both touch
  how a step is saved. Under 60 lines in all.
- `read-fail`: letting a read fail is under 15 lines in the wiring, and refusing `error:` at compile time is
  smaller. A failing read through upstream `RpcClient` already works.
- `senders`: a list that each host adds to is the only one where a forwarder cannot lie about who came before.
- `outside-service`: the service works and a rejected preview sends 0. An adopted preview does its work twice in
  the program's eyes: the job the preview believed done is not done.
- `undo-result`: marking the state the result is written to as not reversible is the smallest, and it breaks a
  page that keeps results and labels in one state.
- `undo-rename`: the Undo keys its patch by the state's name, so a rename needs one lookup. After a layout
  migration the held Undo is refused and writes nothing.
- `listen`: about 40 lines leave the host, and the hidden checks pass.
- `ids`: the id made from the message id is the only one with no clash across a preview and the original.
- `rival-migrate`: under 10 lines in `Machine.ts`, and the rival's swap gets shorter than candidate 2's.
- `split-res`, `split-notes`: one of the two finds a real split, and it favors candidate 2 on a change that adds a
  library and the rival on a change to a rule that spans several states.
- The second maintainers, in the other order: all checks pass again, and the extra try moves to whichever
  version comes first.

## 08:06. Two more applications in the matched study, my guesses before any author reports

The specs are frozen at `5c85a8c9f` (authors and client authors see only this), the withheld changes at
`a397fadc0` (testers alone). Four roles each, the same words as the first study with the application's name
changed ([briefs](./study/briefs/)). Two maintainers each will follow, one for each order, so the order bias
that the first study named is measured and not only named.

- **Inbox, first builds.** Both pass every start check. Candidate 2's author needs more than one try, and the
  first wrong step is again a read that wants to answer with something the API does not let a read say.
- **Inbox, the change (`again`, attempts).** This is the first change in the study that rewrites the meaning of
  saved data (every old build is at attempt 1) and adds a field to an old input. I guess both pass, and the rival
  is shorter, because its one model takes a default for the new key.
- **Outline, first builds.** Both pass. The rival is shorter by a third: a tree is one value.
- **Outline, the change (`restore`).** The removed branch must be kept from now on. I guess both pass and the
  sizes are near each other. The lost-reply steps pass on both with no work, since replies belong to the kernel.
- **Order.** The version done second takes fewer tries in at least three of the four maintainer runs.
- **The primary measure** (the unchanged client across every switch) ties on both applications. If it does, four
  applications tie, and the study says the two APIs do not differ in what a caller can see after a change.

## 08:08. A director's probe while the workers run: a saved reply and a later version that changes its shape

The first window tested a handler that gives an answer of the wrong value (question 2). It did not test the plain
maintenance case: an old version saved a good reply, and a later version changes that reply's schema. The saved
reply is then a thing of the old shape under an id that a caller may send again.

**Guess, before any run.** The kernel does not look at saved replies at open, so the open works. The first reply
is given back as it was saved, with no check, on both APIs: a new required field is simply missing in it, and a
caller that reads the new field gets `undefined` where the type says a number. So the failure is silent, and it is
the same on candidate 2 and on the rival, since both hand the reply to the kernel. A field taken out of the reply
is still there in the old one. Control: a reply saved by the new version has the new field, and an optional new
field is honest about it.

**Found, 08:10. Wrong.** The saved reply is read through today's schema (`replyOf` in the kernel). A new required
field or a changed type: the open works, and `m1` again is an undeclared `SchemaError`, for good, on both builds. A
field taken out is cut from the old reply. A default gives `held: 0` for a person who held one slot. The program is
not stopped. 18 tests in [`study/shape/`](./study/shape/REPORT.md).

## 08:19. Found: the first wave, against my guesses

All in [`x/RESULTS.md`](./x/RESULTS.md). Right: `read-fail` (10 lines, and the refusal is 4), `outside-service`
(a rejected preview sends 0, and a job a pretend worker called done is never done), `ids` (the message id is the
only one with no clash and no change). Half: `join` (no conflict at all, where I said one), `senders` (the page
cannot lie, the forwarder's host can), `undo-result` (the state that does not go back is the only whole answer but
not the smallest, and the mixed page is mended by a second state), `undo-rename` (about 20 lines, not one lookup),
`rival-migrate` (26 lines, not under 10, and the swap is shorter as I said), `split-res` (a lean on a second
stacked change only). Wrong: `listen` (10 lines leave the host, not 40, for a library of 117), `split-notes` (no
split, and the small gap goes the other way), and my own reply-shape probe above.

**The second maintainers.** Both pass everything. Reservations with candidate 2 first: candidate 2 in 1 try, the
rival in 3 (a new field of the one model with a value in `init` does not open an old record, then the default
wants an `Effect`). I replayed the first attempt from its commit: 16 of 33
([`study/reservations/replay/NOTE.md`](./study/reservations/replay/NOTE.md)). Notes with the rival first: 1 try
each. So my guess that the extra try follows the version done first holds for Notes and fails for reservations.

**The first builds of the two new applications.** All four pass every hidden start check and the client's script:
inbox 114 tests, outline 76 ([`study/inbox/first.test.ts`](./study/inbox/first.test.ts),
[`study/outline/first.test.ts`](./study/outline/first.test.ts)). Tries: inbox 1 and 1, outline 2 compiles on
candidate 2 (the author's own slip in the host file) and 1 on the rival. Program lines: inbox 219 on candidate 2
and 189 on the rival, outline 244 and 188. My guess of a read that trips candidate 2's author was wrong: no author
tripped on the API. The rival's outline is shorter by 23 percent, where I said a third.

## 08:18. Four maintainers for the new applications, on Opus

The owner asked for a slower pace and Opus sessions alone from 08:08. So the four maintainers (each application in
each order) are Opus, from revision `e50aa5b0d`. The first study's maintainers were another model, so tries and
times do not compare across the two halves of the study. Within a pair they do.

**Guess.** Inbox: both pass, and at least one maintainer trips on the rival's one model and an old record, as the
second reservations maintainer did, because every old build must become attempt 1. Outline: both pass in one try
each, since the removed branches are new data with a plain default. The lost-reply steps of both changes pass with
no work on either API.

## 08:22. Second wave, three Opus workers: my guesses

- **`reply-ways`.** The named failure is the smallest (under 10 lines) and the only one that tells the caller its
  message ran. Refusing at open costs a read of every reply and is the one way that fits the kernel's own rule for
  a state. "As saved" is 1 line and breaks the caller's types. The worker will prefer a version with a migration,
  and it will cost more than 30 lines.
- **`join2`.** The message id joins with no conflict. A replayed step hands out the same id as its first run. At
  least one new clash shows between the stopped-process rule and a resend.
- **`listen-edit`.** The host's hard part shrinks by more than half on candidate 2, and the order of the two
  records' announcements stays a host matter on both. The forged place is stopped by a host rule, not by the API.

## 08:23. A director's probe: does the lean go away when the rival has the migration?

`split-res` found one lean toward candidate 2: on a second layout change stacked on the first, 38 changed lines and
1 try against 67 and 2 on the rival, whose one function had to read three layouts and whose old questions all
changed. That rival had no migration. `rival-migrate` then showed 26 lines that pass the kernel's migration
through, on Notes. Nobody ran the two together.

**Guess, before I write it.** With the migration the rival's second change is within 10 lines of candidate 2's 38,
no old question changes, the key `holds` leaves the model, and it passes on the first run. So the lean was the
missing pass-through. What would prove me wrong: more than 50 changed lines, or an old question that must change.

**Found, 08:24.** Mostly right. Second change: 47 changed lines on the rival with migrations, 68 by hand, 39 on
candidate 2. First change: 31 against candidate 2's 33, and the rival sets the next number inside the one
migration where candidate 2 needs a second state and a mend in two handlers. 27 tests pass on the first run. Wrong
on one point: four old questions change by one call each. [`x/lean/`](./x/lean/REPORT.md).

## 08:25. A director's probe: can candidate 2 give the moved data one home by widening one state?

The lean probe showed candidate 2 keeping the next number in a second state, which no migration of `holds` can
fill, so two handlers mend it with `Math.max`. `rival-migrate` said such data "has no single home on candidate 2".

**Guess, before I write it.** It has one if the author widens the one state: `holds` becomes
`{ list, next }` with one migration from the old list, as on the rival. The first change is then within 3 lines of
the rival's 31, has no `Math.max`, and passes the same checks on the first run. So the difference is the grain an
author picks, not what the API can do. What would prove me wrong: a migration that cannot turn a list into a
record, or checks that fail on an old folder.

**Found, 08:26.** Half right. It works: one state `{ list, next }`, one migration, no `Math.max`, the five checks
pass on the first run. It is not small: 50 changed lines against 33 for the two-state version and 31 for the
rival, since every read and both handlers go through the wider state. The short way on candidate 2 is the one with
the trap. [`x/lean/REPORT.md`](./x/lean/REPORT.md).

## 08:28. A director's probe: is the host's door one function?

Eight authors each wrote a host file that turns the study's port into calls on their program: 38 to 91 lines, 457
in all for the six one-program builds and the two Notes hosts. They all do the same four jobs by hand: send an
input by its name with a payload nobody typed, ask a question by its name, turn a failure into a name and its
fields, and read the announcements from the saved record. Two kept a hand-made list of failure names, and a
maintainer had to extend one. All four of candidate 2's authors cast the view call.

**Guess, before I write it.** One function for each API, under 40 lines, with no name of any application in it,
passes every hidden start check and the client's script for the three one-program applications (reservations,
inbox, outline). So the door is a missing piece of the API and not a matter of each application. What would prove
me wrong: a check that needs an application's own failure list or its own way to refuse a bad payload.

**Found, 08:29.** Right on the claim, wrong on the size. One door for each API serves reservations, inbox and
outline: every hidden start check, each client's script, and both reservations maintainers' changed programs, 258
tests, green on the first run (one type error in candidate 2's door, mended with a cast). 56 and 40 lines against
286 in the authors' six host files. All of candidate 2's authors cast the call of a question, and none of the
rival's did. [`study/door/`](./study/door/REPORT.md).

## 08:30. One more Opus worker: the door as upstream's own server

**Guess.** It passes for inputs with under 60 lines of ours and at most one cast. Questions need a second group
served the same way and work. The message id rides in a header. Upstream refuses a wrong name and a bad payload
with a reason, which the hand-made door does not. The announcements still come from the kit. So the door is a thin
piece of ours over upstream's.

## 08:31. Found: the four Opus maintainers, and a probe that follows

All four runs tie on the primary measure: the unchanged client works at all 41 points on both APIs, and every
change check passes (inbox 65 of 65, outline 56 of 56). Tries: inbox with candidate 2 first 1 and 1, inbox with the
rival first 1 on the rival and 2 on candidate 2 (85 of 162 failed in the first run, which I replayed from its
commit), outline 1 and 1 in both orders. My guess of a trip on the rival's one model was wrong as a count: two
maintainers named it as their first wrong assumption and both caught it before a run. The trip that cost a try was
on candidate 2, and I did not guess it: a read's answer is not cut down to its schema.

**A director's probe, guess first.** What does each API do with a question's answer that does not fit the
question's schema? I guess candidate 2 lets an extra field out and lets a wrong type out too, since nothing saves a
read. I guess the rival does the same, since its door calls a plain function. An input's answer with an extra
field is cut on both, since the kernel saves it by its schema. What would prove me wrong: either API cutting or
refusing a question's answer.

**Found, 08:33.** Right on each point, on both APIs: an input's answer is cut to its schema or refused as
`Unanswerable`, and a question's answer gets out as the code made it, extra field and wrong type alike.
[`study/reads/`](./study/reads/REPORT.md).

## 08:34. A director's probe: the mend for a question's answer, built and timed

Two reports say "not built": mine on a question's answer ([`study/reads/`](./study/reads/REPORT.md)) and the
`read-fail` worker's on a question's failure. They are one piece: a question's answer and its failure go through
their declared schemas in the wiring.

**Guess, before I write it.** Under 8 lines in a copy of candidate 2's wiring. An extra field is cut, a wrong type
and an undeclared failure become defects, and the declared failure still comes through as its class. The cost is
real for a large answer: for a list of 10,000 small records the checked question takes more than twice as long as
the unchecked one. What would prove me wrong: more than 15 lines, or a cost under 20 percent.

**Found, 08:36.** 13 lines, not under 8. It works on the first run: the extra field is cut, a wrong type and an
undeclared failure are defects, the declared failure comes through as its class. The cost: 3.45 ms for an answer of
10,000 rows against about 0.1 ms unchecked, and 0.35 ms against about 0.2 ms at 100 rows.
[`study/reads/REPORT.md`](./study/reads/REPORT.md).

## 08:36. A director's probe: is the rival's trap a property of one model, or a few lines?

The study's trap on the rival: a new key in the one model with a value in `init` does not open a record saved
before it. Four maintainers assumed it would. The rival knows `init`. Nothing stops it from using `init` as the
default of a key that an old record lacks.

**Guess, before I write it.** Under 8 lines in a copy of the rival fill a missing key from `init` at open. With
them the second maintainer's failed first attempt, taken unchanged from its commit, passes 33 of 33, and so does
the first build. The control is the same attempt on the rival as it is: 16 of 33. What would prove me wrong: a
check that still fails, or a fill that hides a real fault (a key that was renamed is filled with an empty value
and the old data is dropped with no word).

**Found, 08:38.** Right that it is a few lines, wrong on which fault it hides. 11 lines fill a missing key from
`init`, and the failed first attempt passes every check unchanged. A renamed key is still refused at open. The
fault it hides is a key whose right value depends on the old data: the next number opens as 1 on a record with two
holds. Candidate 2 has that same quiet default today, and the rival has the loud stop.
[`study/fill/`](./study/fill/REPORT.md).

## 08:39. Two Opus workers back: the ways out for a saved reply, and listening with "edit a note"

Both pushed before their time, and I ran their tests after the merge: 216 pass in 6 files. Both sessions are
archived: 2.81 and 3.79.

**`reply-ways`, against my guess.** The named failure tells the caller its message ran: right. It is the smallest:
wrong, it is 17 lines and "as saved" is 2. Refusing at open costs a read of each reply: right, 412 ms on 10,000.
"As saved" breaks types: right, and more than I said, since it breaks two kernel tests with no change of version.
The worker prefers a version with a migration: half, it takes the named failure as the floor and puts the migration
on top later (37 lines). Three things I had not thought of. A look that lists unreadable replies before a ship
gives the author what refusing gives, and nobody pays for it at open. Refusing at open does not close the hole: a
caller on an old copy that is taken over gets the newer reply, and no look at open sees it. And the `outdated`
patch that is in the joined kernel says "nothing of it is kept" about a step that was kept, so a caller who believes
it sends again under a new id.

**`listen-edit`, against my guess.** The host's hard part shrinks by more than half on candidate 2: wrong. With
the listening library as it was, the host needed more new lines than before (41 against 23). Order stays a host
matter: wrong, the worker moved it into the library (45 lines), because the place Brief saves is the fact the order
needs. A forged place is stopped by a host rule: wrong, 22 lines in the library stop it, and the rival's author
must still write one check that candidate 2's author gets for nothing. I had one of three half right at best.

## 08:41. A director's probe: the named failure on the joined kernel, and the caller who believes "outdated"

The `reply-ways` worker said two things it did not run. The joined kernel's `outdated` answer says a kept step was
refused, so a caller who believes it sends again under a new id. And the named failure does not apply to the
joined kernel as a patch, since `outdated` sits in the same lines.

**Guess, before I write it.** On the joined kernel, a counter program, a later version with a changed reply, and a
caller that follows the words of `StepRefused` ("nothing of it is kept", so send again under a new id): the count
is 2 where the caller asked for 1. With the named failure put in by hand (under 25 changed lines against the
joined kernel) the same caller reads `outcome: "replied"`, does not send again, and the count is 1. The kernel's
own suite stays at 152 pass and 3 fail, the count the join worker measured, and of the other folders the tests of
`w-contract` that pin the word `outdated` fail and nothing else. What would prove me wrong: the count is not 2 on
the control, or a test fails that does not name `outdated`.

## 08:44. A third small wave: three Opus workers, guesses first

The door on upstream's server is back: 148 tests pass on my rerun and 1 is expected to fail. Its session is
archived at 3.50. Against my guess: under 60 lines of ours and at most one cast: half, it is 61 with one cast in
the door and one in the port. Questions by a second group: half, one group with a prefix. The id in a header,
reasons from upstream, announcements still from the kit: right. What I did not guess: my hand-made door refuses a
date sent as an input and drops a failure's field called `message`, and upstream's door hands a caller the text of
a bug in a question.

Three follow-ups, each from a thing the reports of this window say they did not build ([brief](./x/BRIEF3.md)).

- **`said`.** A kernel call for the announcements from a place is under 30 kernel lines and takes the test kit out
  of the hand-made door. It replaces under a third of the listening library, since the order across two records
  stays that library's own. The worker finds a counterexample around an announcement that cannot be read or a copy
  that was taken over.
- **`door-rpc-rival`.** The rival's door over upstream's server needs more of ours than candidate 2's 61 lines:
  over 90, since a group must be made from the declaration. The rival's author must newly declare the argument of
  each question. It passes the judge. The worker says the rival is no longer the simpler one at the door.
- **`read-wire`.** Upstream's encoding at the door cuts an extra field and refuses a wrong type, so the 13-line
  mend is not needed behind such a door, and the cost is paid at the door in the same order (milliseconds for
  10,000 rows). A declared failure of a question crosses typed with under 10 changed lines. The leak of a bug's
  text is under 5 lines at the door.

**Found, 08:46.** Right on each point. On the joined kernel the careful caller adds 6 crates where it wanted 3, and
with the named failure 3. The swap is 17 lines in and 8 out. Of 250 tests one changes its answer, the one that
pins the word `outdated`. [`x/named-join/`](./x/named-join/REPORT.md).

## 08:49. The attack on the kernel join is in, and a probe of mine from its third counterexample

`join2` pushed its report (its session still ran one last comparison at 08:44). I ran its tests: 27 pass and 1 is
expected to fail. Against my guess: the message id joins with no conflict, right (16 lines in, 8 out). A replayed
step hands out the same id, right. At least one new clash between the stopped-process rule and a resend, right:
after a good replay the old id says `refused: died` for good. What I did not guess: the joined kernel keeps a
step's time in a value of the module, so with two processes in one host 23 of 6,000 steps read the other's time
(I read the line: `let stepTime` at the top of `join/kernel/Process.ts`). Two patches together let saved times go
back, which neither does alone. And the id the kernel gives to outside work is the same in a copy and in the
original, with no patch at all.

**The probe.** This is the second kernel answer of this window that tells a careful caller something false about
its work: `refused` for a message that a person later replayed well. The first was `outdated`.

**Guess, before I write it.** Under 15 lines in a copy of the worker's kernel make the old id give the replay's
answer once a replay was kept. The worker's `it.fails` wish then passes. The careful caller that sends again under
a new id after `StepRefused` makes two things on the worker's kernel (the control) and one on mine. A replay that
died too still says refused. The tests of `w-doors` that pin "the old id keeps its old answer" change their answer
and no other test of the kernel's suite or of `w-doors` does. What would prove me wrong: over 15 lines, or a test
that changes for another reason.

**Found, 08:52.** The control makes the thing twice and the mend once: right. One test changes, the one that pins
"the old id keeps its answer": right. Under 15 lines: wrong at the edge (15, and 17 with comments). And one thing
I did not guess: my look for the replay reads the whole inbox, so one resend of a died id costs 385 ms after 3,000
messages against 2 ms. The mend shows the behavior and is no version to ship.
[`x/replayed/`](./x/replayed/REPORT.md).

## 08:56. A director's probe: answers kept as state and asked for by a question

Every false answer of this window sits in one place: the kernel reads a saved reply back for an old message id.
Today's product has no such place. I read its `send` in `kalfa/program/src/Process.ts`: it hands a message over and
answers nothing. So the faults came in with the reply to the caller. A competing design with no kernel line: an
input answers nothing, the program keeps each answer in a state under its message id, and a caller that is not sure
asks a question before it sends again. A state already has every rule that the saved reply lacks: a look at open, a
default and a migration.

**Guess, before I write it.** On the worker's kernel with the message id (`x/join2/kernel`), with no kernel line
and under 10 lines in the program: (1) after a later version changes the answer's shape, the open refuses by the
state's name when no default is given, and with a default the old answer reads in the new shape. (2) After a step
died and a person replayed it well, the old id still says refused, and the question has the answer, so a caller
that asks first makes the thing once. (3) A message that died and was never replayed has no answer, so the caller
sends again and that is right. The cost: a step with 10,000 kept answers takes more than 5 times as long as one
with 100. What would prove me wrong: a kernel line is needed, a story ends with the work done twice, or the cost
is under 2 times.

**Found, 09:03.** Right on the stories and the size: no kernel line, and the work is done once in each of the five
stories, on the first run. On the cost I was right for one form and wrong for the one that matters. With every
answer in one map a step takes 2.1 ms with 100 kept and 17.6 with 2,000, and 10,000 were not filled in 300
seconds. I then wrote that the kernel lacks a state with one saved entry for each key. That was wrong: it has
`State.family`. With the family a step takes about 1 ms at 100, 2,000 and 10,000 kept, and the same five stories
pass. [`x/answers/`](./x/answers/REPORT.md).

## 09:06. The third wave is back, and a fourth and last of two workers

All three pushed before 09:00. I ran their tests after the merge: 486 pass and 2 are expected to fail, and the
types are clean. The three sessions are archived at 2.77, 2.24 and 2.12.

**`said`, against my guess.** Under 30 kernel lines: wrong, 34 in and 10 out. It takes the test kit out of the
hand-made door: right, and the judge passes. It replaces under a third of the listening library: half, it removes
logic and no lines. A counterexample at an unreadable announcement or a taken-over copy: wrong, both hold. What I
did not guess is the finding that matters: the judge passes a wrong door. The kernel's public announcements come
out in another form than the record for six of eight kinds of value, and no study program announces such a value.

**`door-rpc-rival`, against my guess.** Over 90 lines: wrong, 65 against candidate 2's 61. The author must declare
each question's argument: right, and a second time, with nothing that checks the copy. It passes the judge: right.
The rival is no longer the simpler one at the door: right for a program that others call, and the worker closes
most of the gap with 27 lines in a copy of the rival.

**`read-wire`, against my guess.** Upstream's door cuts an extra field and refuses a wrong type, so the mend in the
wiring is not needed behind it: right. The cost is paid at the door in the same order: right, 7.6 ms at the door
for 10,000 rows against 0.5 ms inside. A declared failure crosses typed in under 10 lines: right, in none. The leak
of a bug's text is under 5 lines: wrong, 20. Not guessed: an input that fails with a failure it did not declare
stops the whole process for every caller.

**The fourth wave** ([brief](./x/BRIEF4.md)), guesses first.

- **`answers-lib`.** The library is under 40 lines and needs no kernel line beyond the message id while inputs
  answer nothing. The form where a resend is answered from the state needs a kernel line or a wrapper at the door.
  It matches `version` on the shape rows. Its smallest counterexample is a declared failure: nothing of a failed
  step is kept, so its answer cannot be kept, and a resend runs the step again.
- **`events-forms`.** The cause is one spread of the value into an object with the name. The worker refuses a
  non-record announcement at construction, in under 10 lines, and one test of the kernel's suite changes. Every
  other way in and out keeps all eight kinds, except at most one.

## 09:08. A director's probe: an undeclared failure of an input, on the lab's kernel and on the joined one

The `read-wire` worker saw, on candidate 2 as it is, that an input which fails with a failure it did not declare
stops the whole process for every caller, and that a reopen does not help. The stopped-process rule of the joined
kernel was written for a step that dies of a bug.

**Guess, before I write it.** On the lab's kernel the process is stopped for every caller, also after a reopen. On
the joined kernel the same input is one refused message, the next message runs, and after a reopen the process
works. What would prove me wrong: the joined kernel stops too, since a failure is no defect and the rule may look
at defects alone.

**Found, 09:10.** Right. The lab's kernel stops for every caller, also after a reopen. The joined kernel and the
one with the message id answer `refused: died` to the sender and serve the next caller.
[`x/undeclared/`](./x/undeclared/REPORT.md).

## 09:11. A director's probe: a replay that reads the time of the replay

The `join2` worker found that two patches together let saved times go back, and that a budget judges a replay by
the time of then. It suggests giving a replay the time of the replay and did not build it. The choice is the
engineering chief's. This probe gives it one built option.

**Guess, before I write it.** 3 changed lines in a copy of the worker's kernel: the replay's own message carries
the time it was asked at, and the replayed step reads that. Both of the worker's counterexamples go away: the
saved times do not go back, and the budget says yes. A replay killed in the middle and run again at the open reads
the same replay time, since the time is saved with the replay's message. The cost shows as one changed answer: the
first try and its replay no longer see the same time. No test of the kernel's suite and the five folders changes.
What would prove me wrong: more than 6 lines, a second run of a killed replay that reads another time, or a
changed test.

**Found, 09:14.** Right on each point: 2 changed lines and a comment, saved times do not go back, the budget lets a
late replay through and still refuses an early one, a killed replay reads the same replay time, and none of 250
tests changes. The cost is that a replay no longer reads what the first try read.
[`x/replay-time/`](./x/replay-time/REPORT.md).

## 09:17. The library worker is back, and it corrects my probe. One more check of mine

`answers-lib` pushed at 09:13. I ran its tests: 83 pass and 4 are expected to fail. Its session is archived at 3.07.

**Against my guess.** A library under 40 lines: wrong, 104 for the first form and 137 for the second. No kernel
line while a plain state holds each answer: right. A resend answered from the state needs a kernel line or a
wrapper at the door: right, one line in the host, and about 11 kernel lines to keep a declared failure. It matches
`version` on the shape rows: right, with a migration. The smallest counterexample is a declared failure: half. It
is a break, and not the smallest.

**What it corrects in my probe.** The form I built, a plain state for each answer, should be dropped. An open
writes every migration as one entry, and an entry holds about 2 MB: 700 kept answers of 3,000 characters stop every
later version that migrates them or renames the input. My 10,000 answers were 40 characters each, so my run could
not see it. The worker's verdict: keep answers beside the kernel's saved reply, never in its place, and only in a
form that reads an old answer when somebody asks. Where the kernel may change, a version with each reply does most
of this in 37 lines for less.

**The check.** The worker also measured that sending the newest of 10,000 ids again takes about 0.2 s, since the
kernel reads its inbox from the start to find the id. A resend is the recovery path that every design of this night
leans on. **Guess:** the lab's kernel as it is has the same cost, more than 50 ms for the newest of 10,000 and
under 5 ms for the oldest, growing in a straight line. Wrong if the newest is under 10 ms.

**Found, 09:20.** Wrong, and the wrong guess found something. The lab's kernel as it is sends an old id again in
about 2 ms with 100 or 10,000 messages on record. The joined kernel takes 143 ms for the newest of 10,000 and 21 ms
for the newest of 1,000. The cause, by reading: the patch that saves the time with each message makes a resend's
body differ from the first, and the kernel then reads its inbox from the start.
[`x/resend/`](./x/resend/REPORT.md).

## 09:22. A director's probe: how sharp is the study's judge?

The study's answer rests on "every changed version passes". The `said` worker showed one thing the judge cannot
see: a door that hands out announcements in a wrong form passed all 129 checks. The tester wrote wrong controls of
its own, on a plain reference build. Nobody planted faults in a real build.

**Guess, before I write it.** Of 12 single faults planted by text in candidate 2's reservations program, the 13
hidden start checks catch 9 or 10. The client's script catches fewer, 6 to 8. The faults that get through are in
the order of a list, an announcement that is said twice or not at all for a claim that is repeated, and a boundary
hour. What would prove me wrong: all 12 caught, or fewer than 7.

**Found, 09:25.** Wrong, to the judge's credit. The hidden checks catch all 12 planted faults and the client's
script 10. None gets past both. The two that the client's script lets through are a cancel that frees the whole
room and a list that is not sorted by hour. [`study/mutants/`](./study/mutants/REPORT.md).

## 09:27. The same probe on the change checks

The study's primary measure is the changed version: 10 hidden change checks and the unchanged client across a
switch. The change for reservations is a waiting list.

**Guess, before I write it.** Of 8 single faults planted in the first maintainer's changed program on candidate 2,
the 10 change checks catch 7 or 8. The unchanged client across a switch catches at most 1, since its script knows
nothing of the waiting list. What would prove me wrong: fewer than 6 caught by the checks, or the client catching 3
or more.

**Found, 09:29.** Right. The 10 change checks catch all 8 planted faults. The unchanged client catches none of
them. So the study's primary measure shows that a change broke nothing old, and is blind to a fault in the new
behavior. That part rests on the hidden change checks. [`study/mutants/`](./study/mutants/REPORT.md).

## 09:31. The planted faults on the rival's build

The judge was measured on candidate 2 alone. A tie means less if the judge is sharper for one API than for the
other.

**Guess, before I write it.** The same 12 faults, planted in the rival's first build of reservations, are caught
the same way: 12 by the hidden checks and 10 by the client's script, with the same two getting past the client.
What would prove me wrong: a fault that is caught on one API and not on the other.

**Found, 09:33.** Right. Fault by fault the judge says the same on the rival as on candidate 2: the same number of
checks fail for each, the same 10 are caught by the client's script, and the same two get past it.
[`study/mutants/`](./study/mutants/REPORT.md).

## 09:36. Faults planted in the kernel, under the study's judge

The planted faults so far are in a program's own code, where the two APIs do not differ. Both APIs sit on one
kernel. A fault there is the kind the judge has already missed once (the form of an announcement).

**Guess, before I write it.** Four single faults in a copy of the lab's kernel, each run under the one-door judge
of three applications on both APIs (258 tests on the kernel as it is). Announcements not saved, and a step's
changes not saved: each fails many tests, more than 30. A saved reply that is lost when an id is sent again: at
most 10 tests fail. A declared failure that turns into success when its id is sent again: none fails, since I
expect no script to send a failed message's id twice. What would prove me wrong: all four caught, or a fault of
the first two that no test sees.

**Found, 09:40.** Wrong on two of four, to the judge's credit again. All five kernel faults are caught, by the same
number of tests on each API: 212, 140, 158 and 252 of 258, and 46 for a fault that strikes only when an id is sent
again. My first two mutants broke every reply and not only a repeated one, since the kernel reads both through one
line. And the judge does send a failed message's id again. [`study/mutants/`](./study/mutants/REPORT.md).

## 09:43. The planted faults on the build inbox, whose tester was another session

Reservations' tester may be the sharp one. The build inbox was specified, tested and built in this window by other
sessions.

**Guess, before I write it.** Of 12 single faults planted in candidate 2's inbox program, the hidden start checks
catch 11 or 12 and the client's script 8 to 10. What would prove me wrong: fewer than 10 caught by the checks.

**Found, 09:46.** Right for the checks: 12 of 12, by 2 to 16 of the 56 checks each. The client's script catches 11,
one more than I said. [`study/mutants/`](./study/mutants/REPORT.md).

## 09:49. The planted faults on the outline, a third application

**Guess, before I write it.** Of 10 single faults planted in candidate 2's outline program, the hidden start checks
catch 9 or 10 and the client's script 7 to 9. What would prove me wrong: fewer than 8 caught by the checks.

A note on the clock. The times in this window's headings are the times I planned, and from 08:34 on they run up to
fifteen minutes ahead of the real clock. The commits carry the real times.

**Found, 09:52.** Right for the cases: 10 of 10, by 1 to 8 of the 37 cases each. The client's script catches all 10,
one more than I said. Over three applications: 34 faults in a first build, 34 caught by the hidden checks, 31 by
the client's script. [`study/mutants/`](./study/mutants/REPORT.md).

## 09:55. Faults planted in candidate 2's wiring, the layer where the two APIs differ

The kernel faults were crude. The wiring is where candidate 2 is itself and not the rival, and its guards are for
cases a well-behaved program never reaches.

**Guess, before I run it.** Four single faults in a copy of the wiring (`candidate2/kalfa.ts` and
`author/kalfa.ts`), under the same 258 tests. A question's argument that is no longer checked: not caught. The
default for an answer that does not fit, `refuse`, turned into `stop`: not caught. An answer that does not fit
let through unchecked: not caught. A bug in a handler no longer turned into a refusal: not caught. So none of
four, since no study program has a bug or sends a bad argument. What would prove me wrong: any one caught.

**Found, 09:57.** Right: none of the four is seen, 258 of 258 pass with each. The study's programs are all well
behaved, so the judge never reaches a guard of the wiring. [`study/mutants/`](./study/mutants/REPORT.md).

## 09:59. The same on the rival's own layer

**Guess, before I run it.** Three single faults in a copy of `rival/Machine.ts`, under the same 258 tests: an
answer that does not fit let through, a thrown input no longer turned into a refusal, and a library whose fold
throws no longer marked as behind. None is caught, as on candidate 2. What would prove me wrong: any one caught.

**Found, 10:01.** Right: none of the three is seen on the rival's layer either. Two gross faults as controls are
seen, by 93 tests on candidate 2's side alone and by 127 on the rival's side alone, so the copies were the code
under test. [`study/mutants/`](./study/mutants/REPORT.md).

## 10:04. The same four bugs in one program on both APIs

The study cannot judge how an API treats a wrong program. This is the smallest matched probe that can: one bug at
a time planted in reservations on candidate 2 and on the rival, through the study's one door.

**Guess, before I write it.** Four bugs in `claim` or `holder`: the input throws, the input returns an answer that
does not fit, the question throws, and the input fails with a failure it never declared. For the first three both
APIs refuse that one caller, save nothing, serve the next caller and serve after a reopen: no difference. For the
fourth both stop serving every later caller, since both hand the failure to one kernel. What would prove me wrong:
a cell where the two differ.

**Found, 10:08.** Right on all four. The two APIs treat a wrong program the same. On the lab's kernel one undeclared
failure stops the application for every caller, also after a reopen, on both. On the patched kernel copy both
refuse that one message and serve everybody else. This corrects my sentence of 09:57 in the 38th findings, that the
two APIs differ here: the earlier probes compared two kernels. [`study/wrong/`](./study/wrong/REPORT.md).

## 10:12. Two more bugs: an announcement and a saved value that do not fit

The four bugs were all caught by a guard around the author's function. On the rival an announcement and the model
are written after its guard, in its own code.

**Guess, before I run it.** Here the two APIs differ. On candidate 2 both bugs die inside the guarded handler and
cost that one caller a refusal. On the rival both happen after its guard, so the step dies unguarded and the lab's
kernel stops the application for everybody. What would prove me wrong: the same story on both.

**Found, 10:14.** Right. On the lab's kernel candidate 2 refuses that one caller for both bugs and the rival stops
the application for everybody, also after a reopen. On the patched kernel copy the rival refuses one message too,
and the two differ by a word.

## 10:16. A mend of the rival's layer for the two bugs

**Guess, before I run it.** The rival's guard ends before it saves and announces. A mend of at most 10 lines in a
copy of its layer, a guard around that part too, makes both bugs cost one refusal on the lab's kernel, with nothing
saved from the bugged call. What would prove me wrong: a later caller refused, or a part of the bugged call kept.

**Found, 10:18.** Right. With 6 lines for 1 in a copy of the rival's layer both bugs cost one refusal, later
callers are served, and nothing of the bugged call is kept. The mended copy was not run under the rival's 129
study tests. [`study/wrong/`](./study/wrong/REPORT.md).

## 10:22. The closing run, and an error I had not reported

The whole second window at 09:42 UTC: 115 files pass and 1 is skipped, 4,037 tests pass, 27 are expected to fail and
1 is skipped. The run also reports one unhandled error, `Service not found: @kalfa/lab/joined/CurrentStep`, from
one test in a worker's file, `x/undo-rename/edits/test/edits.test.ts`. It comes every time that file runs alone.
The file has not changed since 08:05 UTC, so the error was in my runs at 09:06 and 09:24 UTC as well. I had read
the count lines alone and did not see it. It is in the handoff now. Not mended, and the line is not found.

**The cause, 10:26.** `x/undo-rename/edits/test/types.ts` has a line that shows a write cannot run outside a step.
The line did run when the layer was built, was refused as meant, and nobody caught the refusal. A catch on that one
line ends the error. It is the only change I made inside a worker's folder. That folder twice: 83 pass, 1 expected
fail, no error.

**The whole run again, 10:29.** No error. One test of 4,065 failed: my own `x/replayed/replayed.test.ts`, the old id
sent again with 3,000 messages after it, read `HUNG`. It passed in the run before and passes alone 3 of 3. It
measures a slow path with a fixed wait, and three workers shared the machine. Not mended.

**The mended rival layer under the study's judge, 10:31.** I guessed it keeps all 258 tests of the one-door judge.
Right: 258 of 258 on a temporary copy of the lab with the mend in `rival/Machine.ts`.

**The wait, 10:33.** The fixed wait is the 3 seconds of `within` in `w-doors/kit.ts`, a kit that many suites share.
The old id sent again takes about 385 ms alone and went past 3 seconds once with three workers on the machine. I
left the shared kit as it is at the end of the window. A mend would give that one call its own longer wait.

## 10:34. A seventh bug: a question whose answer does not fit

**Guess, before I run it.** A question that answers a number where its schema says text or null. Candidate 2 hands
the wrong value to the caller as if it were right, as `study/reads` found. The rival does the same. What would
prove me wrong: a refusal on either.

**Found, 10:35.** Right. Both APIs answer `ok: 7` to the caller, on both kernels. Neither checks a question's
answer. [`study/wrong/`](./study/wrong/REPORT.md).

## 10:38. The mended rival layer on the other five bugs

**Guess, before I run it.** The mend changes nothing for the five bugs it was not made for: each story on the mended
layer is the same as on the rival's layer as it is. What would prove me wrong: any cell that differs.

**Found, 10:39.** Right: the same story on all five, cell by cell. 16 tests in the folder now.

**The last whole run, 09:56 UTC by the real clock.** After every addition: 115 files pass and 1 is skipped, 4,043
tests pass, 27 are expected to fail and 1 is skipped, no error, exit 0. The flaky test passed this time.

**After the window, 09:59 UTC by the real clock.** 57 queued hand-in notes from sessions of both windows reached me
at 09:58. All are from sessions already merged and archived, and none asks for anything new. Two of them (07:02 and
08:05 UTC) had named the unhandled error in the older `findings/edits/` suite. The line I mended is a copy of
`findings/edits/test/types.ts` line 77, which still has it. Left as it is: the window is over.
