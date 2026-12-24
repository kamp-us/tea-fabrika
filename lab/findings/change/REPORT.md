# How often does an agent change a program right, in a model it has never seen?

## The answer

**Usually, in every model. This experiment cannot rank the models, and it does show where they are weak: changing
something that is already saved.**

168 trials over 13 models, in four rounds. 9 are not counted, because my own task text misled the subjects. Of the 129
counted trials with a normal folder, 107 were right first time, 10 were right after the subject read its own errors, 4
ended wrong with an error, and **8 ended wrong in silence**. Points 1 to 6 are about the first nine models (rounds 1 to
3, 117 trials). Points 7 to 9 are about round 4, which added `reading`, `atlas`, `record` and `component`.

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
7. **Keeping a new count out of undo: 24 of 24, in all 12 models with undo.** The task did not mention undo. A mark on
   the state and a list in the program did equally well, so this is no reason to pick one.
8. **A rename word can work.** `reading`, `atlas` and `record` have one, and were right first time in 9 of 9. So the
   trap in point 2 is a rename that undo does not know about, not the word.
9. **`reading` cannot open its old data once an event gains a needed field.** All 4 of its failures are this one
   thing. It says so with an error, and only when it meets old data. All 4 subjects believed they were right.

What I would do with this: make a rename one operation of the kernel that also covers what libraries stored under the
old name, never let an old event stop a program from opening, make it an error to open saved data that holds a name nobody declares, and put "to rename a saved state, do
this" in the README. I am fairly sure of the rename and the refusal for silent loss, and less sure that they are the largest risk in
real work, since rename was one of only eight counted tasks.

## The counts of rounds 1 to 3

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

"Right first time" over the 108 counted trials of rounds 1 to 3. Round 4 adds the undo question above.

| Choice                                                                                           | One side   | Other side | What it says                                                                                                                                                |
| ------------------------------------------------------------------------------------------------ | ---------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Handler **returns** its events (`ideal`) or says them with a call (all others)                   | 7 of 12    | 79 of 96   | Nothing firm (p = 0.07), and one model is one builder. Only one of the five failures (s079) is about returning: typing a wrapper around a library's handler |
| Declared and implemented **in two pieces** (`service`, `today`, `workflow`, `cluster`) or in one | 39 of 48   | 47 of 60   | Nothing (p = 0.8). No transcript shows trouble with either                                                                                                  |
| State read with **`yield*`** (`service`, `today`) or `get(state)` (`tx`, `atom`, `ideal`)        | 18 of 24   | 25 of 36   | Nothing (p = 0.8). Nobody misread either                                                                                                                    |
| A library **named by its caller**                                                                | all models | none       | Nothing on the choice itself, since there was no other side. It was the bait in `sql`'s two misreadings                                                     |
| State **computed from saved events** (`eventlog`) or stored under a name                         | 12 of 12   | 74 of 96   | A lead (p = 0.12), with a clear reason on renames                                                                                                           |

So if these choices matter, it is for other reasons than whether a newcomer gets a small change right.

## Round 4: four more models, and two questions

Asked for after the first report. The design and my predictions were pushed before any of these 51 trials ran
([`DESIGN.md`](./DESIGN.md), change 10). The four models were taken at fixed commits, and later work on them was not
measured. `atlas`, `record` and `component` had no README, so their subjects had to learn from the source.

**The new models, open book** (32 trials):

| model     | receipt     | follow  | states      | rename-state | slip        | all         |
| --------- | ----------- | ------- | ----------- | ------------ | ----------- | ----------- |
| reading   | 0/0/**1**/0 | 0/1/0/0 | 0/0/**1**/0 | 3/0/0/0      | 0/0/**2**/0 | 3/1/**4**/0 |
| atlas     | 1/0/0/0     | 1/0/0/0 | 1/0/0/0     | 3/0/0/0      | 2/0/0/0     | 8/0/0/0     |
| record    | 1/0/0/0     | 1/0/0/0 | 1/0/0/0     | 3/0/0/0      | 2/0/0/0     | 8/0/0/0     |
| component | 1/0/0/0     | 1/0/0/0 | 0/1/0/0     | 2/1/0/0      | 1/1/0/0     | 5/3/0/0     |

`reading` also had three closed trials: `follow` and `states` right, `rename-state` wrong in silence (s145). The older
eight models with undo had 16 `slip` trials, all right first time.

### Does a new count stay out of undo when nobody mentions undo?

**Yes, every time.** `slip` asks for numbered paper slips and says that no two slips have the same number. It does not
say "undo", and the program shows no count and no line that keeps one out.

| How the model keeps a count out of undo                                                   | Out of undo, end state | I expected    |
| ----------------------------------------------------------------------------------------- | ---------------------- | ------------- |
| By itself: a mark on the state (`reading`, `atlas`, `record`, `component`), or `eventlog` | 10 of 10               | 10 of 10      |
| Undo covers only what is listed (`today`, `sql`)                                          | 4 of 4                 | 4 of 4        |
| The program must name what to keep out (`tx`, `cluster`, `workflow`, `service`, `ideal`)  | 10 of 10               | about 6 of 10 |

**My prediction for the last row was wrong.** The subjects wrote the line without being told, and said why. s124
(`tx`): "exclude it from undo (otherwise undoing an archive would roll the counter back and reuse a number)". s142
(`service`) left the comment "undo must not hand a slip number out twice".

Three things make this weaker than it looks. The READMEs of all five models in the last row **do** show such a line
with its reason, so "no example line" holds for the program and not for the folder. The words "no two
slips ever have the same number" are a strong hint. And 10 of 10 is compatible with a true rate of 69%. What I believe,
and did not test: the list would fail where the README is silent, or where the count is hidden inside another library.

### Does a rename word help?

Open `rename-state` trials, all four rounds:

| The model has                                                     | Right first time | After feedback | Wrong in silence                |
| ----------------------------------------------------------------- | ---------------- | -------------- | ------------------------------- |
| A rename word, and refuses unknown saved names: `atlas`, `record` | 6 of 6           | 0              | 0                               |
| A rename word, no refusal: `reading`                              | 3 of 3           | 0              | 0                               |
| A rename word, no refusal: `service`, `ideal`, `tx`               | 4 of 9           | 0              | **5**                           |
| No word, and refuses unknown saved names: `component`             | 2 of 3           | 1              | 0                               |
| No word: `cluster`, `workflow`, `eventlog`, `atom`, `today`       | 11 of 15         | 4              | 0                               |
| No word: `sql`                                                    | 1 of 3           | 0              | **2** (the wrong thing renamed) |

- **The word alone decides nothing.** The same kind of word gave 9 of 9 in the new models and 4 of 9 in the old ones
  (p = 0.03, and I chose this split after seeing the older results).
- **What differs, by reading:** in the new three the plain rename was enough, undo of an old step included, and every
  subject stopped there. In `tx` the plain rename loses data. In `service` and `ideal` it is safe, and subjects doubted
  it and wrote a repair that was not needed.
- **I cannot credit the refusal.** No subject met it while running a rename in `atlas` or `record`. Several read its
  message in the source, where it names the fix: `If it has a new name, say renamedFrom: ["notes"]`. s153 says that
  helped. It would have caught the plain mistake, and nobody made it.
- **`component` has only half of this.** Its error is `the saved Model of "notes" does not fit "Notes" as it is now:
  Expected no excess property at ["notes"]`. It stops the loss and does not name a fix. All three subjects wrote a move
  by hand (s160's is about 30 lines and rewrites the undo history), and none used `Schema.encodeKeys`, which its own
  tests show (`test/evolution.test.ts`).
- **s145** (`reading`, closed book) did not know that `renamedFrom` exists, since the README does not name it, and moved
  the notes by hand inside a step that undo records. No old note is lost, but redo of a new save does not bring that
  note back.

### What `reading` does with old events

Four open trials ended with the program unable to open old data: s121, s154 and s166 added `receipt` to the event
`archived`, and s133 changed a note's shape in the state and not in the events. The message is `Missing key at
["receipt"]`. It names no event, no program and no file.
None of the four opened data written by the old program. s133 wrote an old folder by hand, and s166 told its reader "Old
saved data opens unchanged, since the new state starts at 1".

`reading` decodes every saved event with today's schema each time it opens (`kalfa/Process.ts`, `decodeEvent`, called
for each line). So one old `archived` event stops the whole program. **Shown:** with only the event schemas made to
accept the old shape, all four programs pass every hidden test. It is not my harness: the failure is in opening.

`record` needs the same care, and its subjects took it: all 3 that added the field made it optional, after reading the
source. Their advice for its docs is s136's: "nothing states that stored events are decoded with today's schema, so a
new required field breaks old saved data". In `atlas` and `component` the field could be required, and old data opened.

This is the clearest design finding of round 4. It is the same cause as `atom`'s one silent failure (s048). A model can
avoid it by not decoding old events when it opens, or can at least name the event and the fix in the message.

### Smaller things

- `component`: two first attempts failed on types. s120 expected `Sequence.Sequence.start` where it is
  `Sequence.start`. s122 met Effect's `Getter<NoInfer<...>>` message again, now four subjects in all.
- `reading`: a middleware cannot say an event, because its type leaves out `Running` (s131 used a cast).
- **Eleven of the 13 subjects in `rename-state` here wrote that the docs do not say how to rename.** The same gap as in
  the first nine.

## My predictions

1. The easy task is near 100%: **right**, 9 of 9.
2. `rename-state` and `connect` are hardest: **half right**. Rename was. `connect` was hard only by my wording.
3. Silent errors are mostly about old data and undo: **right**, 6 of the 9 silent ends. Two are the wrong thing
   renamed, one is new behavior (s084).
4. `eventlog` does worst on `receipt` and `tag`: **wrong**. It never failed.
5. `sql` loses in silence most: **wrong**. Two, the same as `service` and `tx`, and it lost no data.
6. `ideal` and `service` do best: **wrong**. `ideal` had the lowest first-time count, `service` was in the middle.
7. Round 4, `slip`: **wrong** where it mattered. I expected a program-side list to be forgotten 4 times in 10, and it
   never was.
8. Round 4, no silent loss from a rename in `atlas` and `record`: **right**, 6 of 6, though not because of the refusal.

## What it cost

168 agents, about $4.97 ($3.05 for rounds 1 to 3, $1.92 for round 4, which I had put at $1.50), computed from the token counts in the transcripts and prices found by a web search (not checked
on the vendor's own page). It ran inside the session's allowance, with no paid API call. A trial took 20 seconds to 3
minutes. In rounds 1 to 3 a subject wrote 9,000 to 11,000 tokens on average by model, and
16,000 for `ideal`. I did not test whether that gap is more than chance.

## What went wrong in the experiment

- **The tasks changed after I saw results.** After round 1 I swapped easy tasks for harder ones, and after round 2 I
  added the closed book and more renames. `DESIGN.md` says when and why. So `rename-state` was sampled three times
  as often because it failed, and the overall 67 of 81 is not a rate for "typical" changes.
- **Harness bugs, fixed and regraded:** the name check let a renamed counter pass, the `service` harness read old events
  too strictly, one trial was graded before it ended, and `today`'s connections ran only while waiting.
- **Subjects used session tools they should have left alone.** 29 short status messages from 27 trials reached
  the session above this one, some after the prompt forbade it. A few tried to start a session, which was denied, or
  called archive or interrupt with no real session named, which was refused. Nothing was changed by these calls.
- **`atom`'s Notes has no undo**, so its tasks are easier: the check that sank `tx`, `service` and `ideal` was skipped.
- **Round 4 compares unlike things.** Three of its four models had no README, and their builders had seen the older
  prototypes. It ran after the first report, so I knew where to look.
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
