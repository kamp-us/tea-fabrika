# How often does an agent change a program right, in a model it has never seen?

## The answer

**Usually, in every model. This experiment cannot rank the nine models, and it does show where all of them are weak.**

117 trials. 9 are not counted, because my own task text misled the subjects. Of the 81 counted trials with a normal
folder, 67 were right first time, 6 were right after the subject read its own errors, none ended wrong with an error,
and **8 ended wrong in silence**.

1. **One task did the damage: giving a saved state a new name.** It was right first time in 16 of 27 trials. All other
   tasks together: 51 of 54. Seven of the eight silent failures are on this task.
2. **A rename option next to a separate undo history is a trap.** The three models with a rename option (`service`,
   `ideal`, `tx`) lost data in silence in 5 of 9 of these trials. The five other models whose subjects renamed the
   right thing did so in 0 of 15. In all five, a person opens old notes, saves one,
   and presses undo (`tx`, `ideal`) or undo and then redo (`service`), and every note is gone.
3. **In `tx` the loss is the prototype's own.** The plain rename, with no mistake by the subject, loses the notes. In
   `service` and `ideal` the plain rename is safe, and the subjects broke it with a repair that was not needed.
4. **`eventlog` and `workflow` were right first time in 12 of 12 each.** I noticed that after seeing the results, so
   take it as a lead. For `eventlog` there is a reason: a fold is computed again, so nothing is stored under its name.
5. **Today's product did as well as the prototypes:** 9 of 12 right first time, 12 of 12 right in the end, no silent
   end. Twice its first attempt lost the old notes in silence, and the subject found that only by testing old data.
6. **The design choices the builders split on: the numbers settle none of them.** See below.

What I would do with this: make a rename one operation of the kernel that also covers what libraries stored under the
old name, make it an error to open saved data that holds a name nobody declares, and put "to rename a saved state, do
this" in the README. I am fairly sure of the first two for silent loss, and less sure that they are the largest risk in
real work, since rename was one of only seven tasks.

## The counts

Each cell is right first time / right after feedback / wrong and told / **wrong in silence**. The columns are defined
in [`DESIGN.md`](./DESIGN.md). Every trial is a line in `results/outcomes.json`.

**Open book** (81 trials): the subject has the README, the kernel's source, and `./check` (types, and a run).

| model    | tag     | rename-note | receipt | connect-2 | follow  | states      | rename-state | all          | first attempt wrong: types / raised / silent |
| -------- | ------- | ----------- | ------- | --------- | ------- | ----------- | ------------ | ------------ | -------------------------------------------- |
| tx       | 1/0/0/0 | 1/0/0/0     | 1/0/0/0 | 1/0/0/0   | 1/0/0/0 | 1/0/0/0     | 1/0/0/**2**  | 7/0/0/**2**  | 0 / 0 / 2                                    |
| cluster  | 1/0/0/0 | 1/0/0/0     | 1/0/0/0 | 1/0/0/0   | 1/0/0/0 | 1/0/0/0     | 2/1/0/0      | 8/1/0/0      | 1 / 0 / 0                                    |
| workflow | 1/0/0/0 | 1/0/0/0     | 1/0/0/0 | 1/0/0/0   | 1/0/0/0 | 1/0/0/0     | 3/0/0/0      | 9/0/0/0      | 0 / 0 / 0                                    |
| eventlog | 1/0/0/0 | 1/0/0/0     | 1/0/0/0 | 1/0/0/0   | 1/0/0/0 | 1/0/0/0     | 3/0/0/0      | 9/0/0/0      | 0 / 0 / 0                                    |
| sql      | 1/0/0/0 | 1/0/0/0     | 1/0/0/0 | 1/0/0/0   | 1/0/0/0 | 1/0/0/0     | 1/0/0/**2**  | 7/0/0/**2**  | 1 / 0 / 1                                    |
| service  | 1/0/0/0 | 1/0/0/0     | 1/0/0/0 | 1/0/0/0   | 1/0/0/0 | 1/0/0/0     | 1/0/0/**2**  | 7/0/0/**2**  | 0 / 0 / 2                                    |
| atom     | 1/0/0/0 | 1/0/0/0     | 1/0/0/0 | 1/0/0/0   | 1/0/0/0 | 0/0/0/**1** | 2/1/0/0      | 7/1/0/**1**  | 1 / 0 / 1                                    |
| ideal    | 1/0/0/0 | 1/0/0/0     | 1/0/0/0 | 1/0/0/0   | 0/1/0/0 | 1/0/0/0     | 2/0/0/**1**  | 7/1/0/**1**  | 2 / 0 / 0                                    |
| today    | 0/1/0/0 | 1/0/0/0     | 1/0/0/0 | 1/0/0/0   | 1/0/0/0 | 1/0/0/0     | 1/2/0/0      | 6/3/0/0      | 0 / 1 / 2                                    |
| all      | 8/1/0/0 | 9/0/0/0     | 9/0/0/0 | 9/0/0/0   | 8/1/0/0 | 8/0/0/**1** | 16/4/0/**7** | 67/6/0/**8** | 5 / 1 / 8                                    |

**Closed book** (27 trials): the README, the programs and the libraries only. One attempt, nothing can be run.

| model    | follow      | states  | rename-state | all          |
| -------- | ----------- | ------- | ------------ | ------------ |
| tx       | 1/0/0/0     | 0/0/1/0 | 0/0/1/0      | 1/0/2/0      |
| cluster  | 0/0/1/0     | 0/0/1/0 | 1/0/0/0      | 1/0/2/0      |
| workflow | 1/0/0/0     | 1/0/0/0 | 1/0/0/0      | 3/0/0/0      |
| eventlog | 1/0/0/0     | 1/0/0/0 | 1/0/0/0      | 3/0/0/0      |
| sql      | 1/0/0/0     | 1/0/0/0 | 1/0/0/0      | 3/0/0/0      |
| service  | 1/0/0/0     | 0/0/1/0 | 1/0/0/0      | 2/0/1/0      |
| atom     | 1/0/0/0     | 1/0/0/0 | 1/0/0/0      | 3/0/0/0      |
| ideal    | 0/0/0/**1** | 0/0/1/0 | 0/0/1/0      | 0/0/2/**1**  |
| today    | 1/0/0/0     | 1/0/0/0 | 1/0/0/0      | 3/0/0/0      |
| all      | 7/0/1/**1** | 5/0/4/0 | 7/0/2/0      | 19/0/7/**1** |

**Not counted: `connect`** (9 trials, 1 right, 8 silent). Eight subjects made Notes say `closed`, where I meant Brief.
A mistake that uniform is in the task's words. Reworded as `connect-2`, it was right 9 of 9 times. The lesson is about
my text: with a request that can be read two ways, no model said a word.

### What is within noise

- **Any ranking of the models.** With 12 trials each, 12 of 12 is compatible with a true rate of 76%, and 7 of 12
  (`ideal`, the lowest first-time count) with anything from about 32% to 81%.
- **Any single cell.** Most hold one trial.
- **Not noise:** `rename-state` against the other open tasks (16 of 27 against 51 of 54, Fisher p = 0.0002).
- **Probably not noise, but noticed afterwards:** the rename option (5 of 9 silent against 0 of 15, p = 0.003, or
  0.02 when `sql` is put with the other side), and `eventlog` with `workflow` against the rest (24 of 24 right first
  time against 62 of 84, p = 0.003). I looked at many splits, so the true strength is lower than these numbers say.

## Why they failed

### Renaming a saved state

**`service`, 2 silent of 3 open (s010, s104).** Both used `formerly: ["notes"]`, which is right and enough. Then both
read the undo library, saw that its history stores state names, and reasoned that `formerly` does not cover it. s104:
"an undo of an old step would silently restore the wrong key and do nothing to `cards`". So they wrote code that renames
the entries in the history. That code is what loses the notes: the first new save moves the value, which the history
records as two changes (the old name goes, the new name comes). The repair gives both the same name, so a redo of that
save ends with the state removed.
**Shown:** s104 with only those lines taken out passes every hidden test. The two subjects who trusted `formerly` (s054,
and s100 with a closed book) were right. The README names the option and does not say that undo is covered.

**`ideal`, 1 silent of 3 open (s040).** The same story with `renamedFrom`: a 40-line wrapper around the library's undo,
and the plain rename passes (`reference/ideal`).

**`tx`, 2 silent of 3 open (s060, s092).** Both wrote the plain rename that the kernel offers, `from:
[Cell.source(old, ...)]`. **Shown:** my own plain rename fails in the same way (`reference/tx`). The cause, by reading: the value moves
inside the first step that touches the cell, so undo's record of that step holds "before: the first, empty value" and
undo puts that back (`lab/contenders/tx/kernel/Cell.ts`, the loop over `cell.from` in `ref`). A `find` before the first
save hides it. s092 told its reader it was right "for saves, archives, finds and restarts", which is true. The one
success (s031) saw it coming: "The move from the old name must not be recorded as a change that undo could take back."

**`sql`, 2 silent of 3 open (s005, s052).** Another kind of failure: they renamed the wrong thing. Both renamed the id
counter `notes/ids` to `notes/cards` and left the table `note` alone. s052: "The only saved state here is the sequence
`notes/ids`." The program's own comment led them there: beside the sequence it says "a library's state, named by the
caller", and nothing calls the table a state. No data was lost. The rename itself has a trap too: `ALTER TABLE` alone
leaves undo's triggers and log on the old name, and undo then raises `StepFailed`. The two subjects who picked the table
(s106, s115) both saw that and fixed it.

**`today`, 0 silent of 3 open at the end, but 2 silent first attempts (s069, s085).** They changed the name, and all old
notes were gone, with types clean and `try.ts` passing. Both then tested on data written by the old program and wrote a
move by hand. s085: "The error `no state named X is listed` was the only hint."

**`cluster`, `workflow`, `atom`, `today`** have no rename option. Their subjects read the storage code, wrote the move by hand
outside the undo record, and rewrote the undo history (`atom` has no undo). That is 20 to 40 lines each, and it was right every time in the
end. More work, and no false sense of safety.

### Changing a saved shape

**`atom`, 1 silent (s048).** The subject taught the saved notes to read the old shape, and not the **events**. An old
`found` event no longer decoded, the connection's fiber died, and Brief stopped hearing anything, with no error anywhere.
**Shown:** the same program with the old shape allowed in the three event schemas passes every hidden test. The subject's
own note: "Not tested against a real database saved by the old program". `lab/contenders/atom/kernel.ts` runs `connect`
in a forked fiber that nobody watches. This is a defect of the kernel more than of the subject.

### Closed book

**The model was not what failed them on `states`: Effect was.** Four of nine closed `states` trials failed, all on
Effect's schema migration.

- s093 (`tx`) used `Schema.transform`, from an older Effect: `Property 'transform' does not exist`.
- s087 (`ideal`), s094 (`service`) and s114 (`cluster`) used `Schema.decodeTo` with `SchemaTransformation.transform` and
  returned a narrower or read-only type. The message is 10 lines of `NoInfer<...>` and `Getter<...>`, and the useful
  words come last: `Type '"active" | "archived" | "done"' is not assignable to type '"active" | "archived"'`.

A README that shows one saved shape gaining and changing a field would have prevented most of these, for any model.
s094 also failed the check on Brief's old data at run time. It looks like s048's cause, and I did not prove that.

The rest: s098 (`cluster`) used a schema value as a type. s083 (`ideal`) wrote `renamedFrom: "notes"` where the option
takes a list: the README names it and shows no example. The compiler says so, but without that the notes would be lost. s088
(`tx`) got the best runtime error of the night: `Two cells with different schemas are both named "notes/undo/past"`.
s084 (`ideal`), the only silent one, sent Brief a feed built from the journal in `wiring.ts` instead of adding an event.
It also raised `Schema validation failed` in some tests, a message that names no field, no event and no program.

**Reading the kernel did not visibly help the first attempt.** On the same three tasks the first attempt was right in 32
of 45 open trials (71%) and 19 of 27 closed ones (70%). What the open book gives is the second attempt. And
over-reading had a price: the `service` and `ideal` repairs that lost data came from reading the kernel and the library.

## Error messages

| Message                                                                                            | Trial                                              | Did it help?                                                                     |
| -------------------------------------------------------------------------------------------------- | -------------------------------------------------- | -------------------------------------------------------------------------------- |
| `Type 'Effect<void, never, AtomRegistry>' is not assignable to type 'Effect<void, never, never>'`  | s049 atom                                          | Yes. Names the missing need                                                      |
| `... is missing the following properties ...: before, after`                                       | s033 cluster                                       | Yes. Fixed at once                                                               |
| `Two cells with different schemas are both named "notes/undo/past"`                                | s088 tx                                            | It would have. The subject could not run it                                      |
| `Type 'string or undefined' is not assignable to type 'string'` under `exactOptionalPropertyTypes` | s040, s079 ideal                                   | A distraction. Undo's and Program's `description` do not fit each other          |
| `Type 'S["Type"][] or (Said<S> & unknown[])[number][]' is not assignable ...`                      | s079 ideal                                         | No. Three rounds of type errors, from wrapping a handler that returns its events |
| no message, `find` hangs for 60 seconds                                                            | s013 today                                         | No. An event with `tag: undefined` did not fit its schema                        |
| `Schema validation failed`                                                                         | s084 ideal                                         | No. Says neither what nor where                                                  |
| no message at all                                                                                  | s048 atom, s060 and s092 tx, s010 and s104 service | The ones that matter                                                             |

## What subjects looked for in the README and did not find

From their own answers (`answer` in `results/raw/`):

- **That a state's name is its storage key, and how to rename one.** `today` (s016, s069, s085), `cluster` (s033),
  `workflow` (s078), `sql` (s052), `tx` (s092).
- **That undo's history stores state names, and what a rename does to it.** `service` (s010, s104), `ideal` (s040),
  `tx` (s060, s092), `today` (s085).
- **How to add an optional field to saved data, and `optionalKey` against `optional`.** `eventlog` (s006), `workflow`
  (s022), `service` (s028), `cluster` (s077), `today` (s013).
- **When to raise a program's `version`.** `ideal` (s043), `today` (s030).
- **That order holds inside one connection and not across two.** `tx` (s038), `atom` (s020), `service` (s082).
- **That undo in one program tells no other program.** `service` (s055), `sql` (s072).

The first three together are "how do I change something that is already saved?". No README of the nine answers that with
an example. Many subjects also complained of links to `test/` and `REPORT.md`. That is my harness, which left them out.

**Ideas from ordinary Effect that were wrong here:** that decoding saved state is enough when events are saved too
(s048); that `Schema.optional` and an explicit `undefined` are harmless (s013); that `Schema.transform` still exists
(s093). Nobody misread a transaction, a step or a fiber.

## The design choices the builders split on

"Right first time" over all 108 counted trials.

| Choice                                                                                           | One side   | Other side | What it says                                                                                                                                                |
| ------------------------------------------------------------------------------------------------ | ---------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Handler **returns** its events (`ideal`) or says them with a call (all others)                   | 7 of 12    | 79 of 96   | Nothing firm (p = 0.07), and one model is one builder. Only one of the five failures (s079) is about returning: typing a wrapper around a library's handler |
| Declared and implemented **in two pieces** (`service`, `today`, `workflow`, `cluster`) or in one | 39 of 48   | 47 of 60   | Nothing (p = 0.8). No transcript shows trouble with either                                                                                                  |
| State read with **`yield*`** (`service`, `today`) or `get(state)` (`tx`, `atom`, `ideal`)        | 18 of 24   | 25 of 36   | Nothing (p = 0.8). Nobody misread either                                                                                                                    |
| A library **named by its caller**                                                                | all models | none       | Nothing on the choice itself, since there was no other side. It was the bait in `sql`'s two misreadings                                                     |
| State **computed from saved events** (`eventlog`) or stored under a name                         | 12 of 12   | 74 of 96   | A lead (p = 0.12), with a clear reason on renames                                                                                                           |

So if these choices matter, it is for other reasons than whether a newcomer gets a small change right.

## My predictions

1. The easy task is near 100%: **right**, 9 of 9.
2. `rename-state` and `connect` are hardest: **half right**. Rename was. `connect` was hard only by my wording.
3. Silent errors are mostly about old data and undo: **right**, 6 of the 9 silent ends. Two are the wrong thing
   renamed, one is new behavior (s084).
4. `eventlog` does worst on `receipt` and `tag`: **wrong**. It never failed.
5. `sql` loses in silence most: **wrong**. Two, the same as `service` and `tx`, and it lost no data.
6. `ideal` and `service` do best: **wrong**. `ideal` had the lowest first-time count, `service` was in the middle.

## What it cost

117 agents, about $3.05, computed from the token counts in the transcripts and prices found by a web search (not checked
on the vendor's own page). It ran inside the session's allowance, with no paid API call. A trial took 20 seconds to 3
minutes. By model, a subject wrote 9,000 to 11,000 tokens on average, and
16,000 for `ideal`. I did not test whether that gap is more than chance.

## What went wrong in the experiment

- **The tasks changed after I saw results.** After round 1 I swapped easy tasks for harder ones, and after round 2 I
  added the closed book and more renames. `DESIGN.md` says when and why. So `rename-state` was sampled three times
  as often because it failed, and the overall 67 of 81 is not a rate for "typical" changes.
- **Harness bugs, fixed and regraded:** the name check let a renamed counter pass, the `service` harness read old events
  too strictly, one trial was graded before it ended, and `today`'s connections ran only while waiting.
- **Subjects used session tools they should have left alone.** 20 short status messages from 18 trials reached
  the session above this one, some after the prompt forbade it. A few tried to start a session, which was denied, or
  called archive or interrupt with no real session named, which was refused. Nothing was changed by these calls.
- **`atom`'s Notes has no undo**, so its tasks are easier: the check that sank `tx`, `service` and `ideal` was skipped.
- `today` was wired by me, not by the people who know it.

## What it cannot tell us

- **How people do.** The subjects are one small, current model. A stronger or weaker one may split the models elsewhere.
- **Which model is best.** It would take about 100 trials for each model to see a 15-point difference.
- **Whether a failure belongs to an idea or to a prototype one night old.** `tx`'s lost notes and `atom`'s dead
  connection look like bugs that a day of work would fix. The same tests could then be run again.
- **Anything about large programs,** building from an empty file, reading someone else's bug, two people changing one
  program, or a change that spans many programs. Every program here fits on a page.
- **How much the READMEs decide.** They were written by different builders, with different care. A better README might
  move a model more than any design choice in the table above.
