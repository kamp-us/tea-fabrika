# Design: can an agent change a program in a model it has never seen?

Written and committed before any subject ran. Changes after this commit are listed at the end, each with its reason.

## Question

An agent that has never seen a model gets a small change to make in a program written in it. How often is the change
right the first time, how often after it read its own errors, and how often is it wrong with nobody noticing?

## Conditions

Nine models: the eight prototypes (`tx`, `cluster`, `workflow`, `eventlog`, `sql`, `service`, `atom`, `ideal`) and
`today`, the product's `@kalfa/program`, with the Notes, Sequence, Undo and host from branch `claude/lab-x-today`.

A subject's folder holds the model's own `README.md`, its kernel, libraries and programs, plus four files that are the
same in role for every model: `wiring.ts` (the connection Notes to Brief, in the model's own idiom), `world.ts` (starts
both programs over real files), `try.ts` (runs them once, and again after a restart) and `check`. The builders' tests,
reports and sketches are not there. The subject is asked not to look outside. Transcripts are searched for breaches.

## Tasks

Five, in `tasks/`. The words are the same for every model.

| Task           | What it probes                                                                     |
| -------------- | ---------------------------------------------------------------------------------- |
| `tag`          | a saved shape gains a field while old data exists                                  |
| `rename-note`  | a new input and a new event. The easy one                                          |
| `receipt`      | a second sequence, a changed event shape, and undo that must leave the count alone |
| `rename-state` | a saved state gets a new name while old data exists                                |
| `connect`      | a new event, input and connection between two programs                             |

Two demands are stated in every task and are easy to forget: old saved data must open, and undo must cover the change.

## Subjects

The smallest current model that the session's Agent tool offers, at its usual effort, one fresh agent for
each trial, no contact with other trials. A stronger agent would succeed nearly everywhere and show nothing.

## What is measured

`./check` type checks, runs `try.ts` and **keeps a copy of the folder**. The first copy is the first attempt: what the
subject wrote before it saw any feedback. The end state is the last attempt. Both get the same hidden tests
(`hidden/accept.ts`), over an untouched kernel. Old data was written by the unchanged program.

A version is **right** when it type checks and passes every hidden check. Then each trial is one of:

- **A, right first time:** the first copy is right, and so is the end state.
- **B, right after feedback:** the first copy is not right, the end state is.
- **C, wrong and told:** the end state is wrong, and its types do not check, or every failed hidden check failed
  with an error that the model raised.
- **D, wrong in silence:** the end state is wrong, its types check, and at least one hidden check got a wrong answer
  with no error.

The same split is made for first attempts that are wrong: did the types catch it, did the run raise, or was it silent?
That uses more of the data than the end states do.

Not counted, but reported: undo of a step from before the state got its new name (`extra:`), since that is a property
of the model more than of the change. Atom's Notes has no undo, so its undo checks are skipped, which makes atom's
tasks a little easier. Changes to files the subject was told not to touch are listed.

## Keeping it fair

- Before any trial, the unchanged program of every model passes every "today" check and fails only the task's checks.
- A cell in which no subject succeeds is checked by hand: I write the change myself and show that the hidden tests
  can pass there. If they cannot, the cell says "the model cannot", not "agents cannot".
- Trials run in a random order, under names that say nothing about the model.
- A trial is thrown out only when the harness failed, and each one thrown out is listed.

## Sample size

A pilot of four trials sets the cost, not the tasks. Then 3 trials for each cell: 9 x 5 x 3 = 135, so 15 for each model
and 27 for each task. The pilot's trials count if nothing in the harness changes. With 15 for each model, a 95%
interval on a rate is about plus or minus 25 points. Only differences of about 35 points between two models can stand
on their own. Smaller ones are said to be noise.

## What I expect, written down first

1. The easy task is near 100% everywhere. (80% sure)
2. `rename-state` and `connect` are the hardest. (65%)
3. Most silent errors are about old data and undo, not about new behavior. (75%)
4. `eventlog` does worst on `receipt` and `tag`: an event's shape is its saved form, and old events have no new field. (60%)
5. `sql` loses in silence most often, since a table's columns are strings to the compiler. (55%)
6. `ideal` and `service` do best. (50%)

## Changes since this was committed

1. After the pilot (s001 to s004): the first attempt is the first copy whose `programs/` or `wiring.ts` differ from the
   unchanged program, not simply the first copy. One subject ran `./check` on the untouched folder to see it work.
   The pilot's trials are kept, and graded under the new rule.
2. After the pilot, before any other trial: a rule for tasks that turn out too easy. If more than 85% of the end states
   of round 1 (45 trials) are right, the tasks do not separate the models well enough. Round 2 then runs as planned, and
   round 3 is replaced by harder tasks, written before looking at which model did well.
3. During round 1: the check that the new state name is there no longer counts a renamed id sequence. A subject's own
   report (s005) showed that it had renamed the sequence and not the notes, and the check would have let it pass. The
   tighter check is the same for all models, and every `rename-state` trial is graded with it.
4. After round 1: a trial is graded only once its subject has handed back, and the `service` harness reads old events as
   they are stored. Before that, it held them to the new schema when it opened, which no other model's harness did and
   which made one right trial (s014) look wrong. All `service` trials were graded again.
5. After round 1, **having seen the results by task**. This is a departure from rule 2, which does not strictly apply (34
   of 45 end states were right, 76%, not over 85%). The split by task shows why the number misleads:
   - `connect` failed in 8 of 9 models in one and the same way: Notes was made to say `closed`, and Brief says nothing.
     A mistake that uniform is about the task's words. Round 1's `connect` is reported apart and counts for no model.
     `connect-2` says whose event it is. The hidden tests are the same.
   - `tag`, `rename-note` and `receipt` were right at the end in all 27 trials. They separate nothing, so they stop.
   - Rounds 2 and 3 run `rename-state`, `connect-2` and two harder tasks: `states` (a saved shape is replaced while old
     data and a second program depend on it) and `follow` (events must arrive in order, with undo included).
     Both were picked for what they ask of any model, not for which model they would favor.
   - 9 models x 4 tasks x 2 trials = 72, so 117 in all. Fewer than the 135 planned.
6. The prompt now also says not to send messages. Two subjects had sent a status line to the session above this one.
7. Before round 2: the `today` harness now carries messages between processes all the time, as the others do. Before,
   it did so only inside `settle()`. The control run on the unchanged program showed it. No round 1 grade rests on it
   apart from `connect`, which counts for no model anyway.
8. After round 2, having seen its results: `connect-2` was right 9 of 9 times, `follow` 9 of 9 and `states` 8 of 9.
   The subject is strong once it can read the kernel and run a check. Only `rename-state` still separates (13 of 18).
   So round 3 is not the same four tasks again. It is 9 more `rename-state` trials as before, and 27 trials **with a
   closed book**: `rename-state`, `states` and `follow`, one for each model, in a folder without the kernel's source and
   without `./check`. The README, the programs and the libraries are all that teach the model, and there is one attempt
   and no feedback. A closed trial is A, C or D, never B, and is counted apart from the open ones. The total stays 117.
9. After round 3: `table.mjs` shows open, closed and uncounted trials apart. No grade changed.
10. After the report, on a request from the session that wrote the mission: **round 4**, with four more models at fixed
    commits: `reading` (`claude/lab-x-reading` at 759e4c8), `atlas` (its `synthesis/`, `claude/lab-x-atlas` at 3c15d9e),
    `record` (`claude/lab-k-record` at 07537a0) and `component` (`claude/lab-k-component` at 55a6060). Written before any
    of its trials ran.
    - Each new model gets `rename-state` 3 times and `states`, `follow` and `receipt` once, open book: 24 trials.
      `reading` also gets the three closed trials. The other three have no README yet, so a closed book would test
      nothing. In the open trials their folder has a stub that says so. That is a handicap the older models did not have.
    - A new task, `slip`: `receipt` again, with every word about undo taken out, over a Notes that has undo and does
      **not** use a sequence (ids are the count of notes plus 1), so no line in the file shows how to keep one out of
      undo. Two trials for each model that has undo (12 models): 24 trials. It asks one question: does the new
      count stay out of undo? The task says that no two slips have the same number, so a wrong answer is wrong.
    - The models fall in three groups. **By itself:** the library marks its state, or cannot be taken back (`reading`,
      `atlas`, `record`, `component`, `eventlog`). **Listed in:** undo covers only what is listed (`today`, `sql`).
      **Listed out:** the program must name the sequence (`tx`, `cluster`, `workflow`, `service`, `ideal`).
    - I expect: by itself 10 of 10, listed in 4 of 4, listed out about 6 of 10. (70% sure of the order)
    - `atlas` and `record` refuse to open saved data that holds a name nobody lists. I expect no silent loss from a
      rename there (80%), and most of the first attempts right (60%).
    - `component` keeps its state as fields of one Model, so there the new name is a field. Its own way to rename keeps
      the old name in storage. That counts as right, and is reported.
