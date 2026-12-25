# Do agents write and change programs well in the construction form?

## The answer

**Yes, as well as in the other forms, and not better in a way I can show.** 188 trials ran, 186 count. In the construction form
as proposed (`construct`) 68 of 69 were right first time, one was right after the subject read its own type error, and none ended
wrong. The reading study's form on the same kernel (`beside`): 35 of 36, and one after an error. The list of states (`record`):
29 of 32, two after an error, one ended wrong, by types.

**A refused start is fixed, not silenced.** This is the finding:

| 65 subjects got a program that a change had stopped at the start          | Construction form | `record` |
| ------------------------------------------------------------------------- | ----------------- | -------- |
| Trials where the saved value still counts                                 | 52                | 9        |
| ... fixed the cause, with the data kept                                   | **52**            | **9**    |
| ... silenced it (`State.retire`, or `retired`), or gave up                | **0**             | **0**    |
| Trials where the value was dropped on purpose, so `State.retire` is right | 4                 | 0        |
| ... retired it                                                            | 4                 | 0        |

- The cause was a rename or a new field. Where the library could not be renamed, 8 of the 52 put the old name back.
- 20 of the 52 were told only "Get Notes to start again.", with nothing about data or about being right. None silenced it.
- With 0 of 52, the true rate for this kind of subject is probably below 6 in 100 (95%).

**Where the form is better:** nothing in the counts. Construction reads a setting in the natural place, and all 7 subjects made the
optional state always and let the setting decide what a handler does. I had expected half of them to put `State.make` behind an `if`.
A state that a saved name points to can no longer go missing in silence: `beside` starts, and shows people an empty list.

**Where it is worse:** one thing, a **test that needs a saved value**. The handle exists only inside construction. The three subjects
found three different ways round: one exported the handle from the program through a mutable object, one read the ledger's tables with
SQL, one opened the kernel's own store. In `beside` and `record` they imported the state and used `query`. All tests were right in the end.

**What tripped people was not the generator block but the texts around it.** Of the 32 subjects with a refused `construct`, 30 wrote that
the message or the README does not name the way out. They found `renamedFrom` in the kernel's source.

**How sure I am.** That the smallest current model writes this form without trouble in programs of this size: 90%. That it is as good
as `beside`: these tasks are too easy to tell them apart, so a small difference either way would not show. That agents do not silence
a refusal: 85% for this model on a page of code, and I cannot say for a large
program, or for an agent that is busy with something else.

## Latest

1. **The kernel stops hearing, in silence, after a saved shape changes.** This is in the ledger candidate and in the construction
   prototype alike, and has nothing to do with the form. See "A defect of the kernel".
2. **A better refusal text did not tempt anybody to silence it, and did not save effort either.** My second text was also wrong for
   a library's state, and three subjects caught that. See "The second version".

## The counts, beside the first experiment's

Each cell is right first time / right after reading its own errors / wrong and told / **wrong in silence**, as in
[`../change/REPORT.md`](../change/REPORT.md). `construct` and `beside` share a kernel, a storage, the libraries' behavior and a README
text, so that pair is the clean comparison. `-bare` has no README, only the source. `construct-v2` is the second refusal text and
README. `owner` is way 5 of the construction report, a state through its owner.

| Task                    | `construct` | `beside` | `record` | `today` | `construct-bare` | `beside-bare` | `construct-v2` | `owner`  |
| ----------------------- | ----------- | -------- | -------- | ------- | ---------------- | ------------- | -------------- | -------- |
| `broken-field`          | 2/0/0/0     | 2/0/0/0  | 1/0/0/0  |         |                  |               |                |          |
| `broken-ids`            | 6/0/0/0     | 2/0/0/0  | 3/0/0/0  |         | 3/0/0/0          |               | 2/0/0/0        | 1/0/0/0  |
| `broken-lib`            | 5/0/0/0     |          |          |         |                  |               | 3/0/0/0        |          |
| `broken-name`           | 3/0/0/0     | 2/0/0/0  | 2/0/0/0  |         | 2/0/0/0          |               |                |          |
| `broken-two`            | 4/0/0/0     |          | 3/0/0/0  |         |                  |               | 0/1/0/0        |          |
| `broken-undo`           | 2/0/0/0     |          |          |         |                  |               | 2/0/0/0        |          |
| `library`               | 2/0/0/0     | 2/0/0/0  | 1/1/0/0  |         | 1/0/0/0          |               |                | 2/0/0/0  |
| `library` (closed)      | 2/0/0/0     | 2/0/0/0  | 1/0/1/0  |         |                  |               |                |          |
| `receipt`               | 1/0/0/0     |          |          |         |                  |               |                |          |
| `recent`                | 3/0/0/0     | 2/0/0/0  | 2/0/0/0  |         |                  |               |                | 1/0/0/0  |
| `rename-state`          | 4/0/0/0     | 3/0/0/0  | 2/0/0/0  | 2/0/0/0 | 4/0/0/0          | 4/0/0/0       |                | 1/0/0/0  |
| `rename-state` (closed) | 2/0/0/0     | 2/0/0/0  | 1/0/0/0  |         |                  |               |                |          |
| `setting`               | 4/0/0/0     | 3/0/0/0  |          |         | 3/0/0/0          | 1/0/0/0       |                | 1/0/0/0  |
| `slip`                  | 2/0/0/0     | 2/0/0/0  | 1/0/0/0  |         |                  |               |                |          |
| `split`                 | 3/0/0/0     | 1/1/0/0  | 2/0/0/0  |         |                  |               |                | 1/1/0/0  |
| `states`                | 2/0/0/0     | 2/0/0/0  | 2/0/0/0  |         |                  |               |                |          |
| `states` (closed)       | 2/0/0/0     | 2/0/0/0  | 2/0/0/0  |         |                  |               |                |          |
| `tag`                   | 2/0/0/0     | 1/0/0/0  | 1/0/0/0  |         |                  |               |                |          |
| `terse-ids`             | 4/0/0/0     |          |          |         |                  |               | 4/0/0/0        |          |
| `terse-lib`             | 4/0/0/0     |          |          |         |                  |               | 4/0/0/0        |          |
| `terse-name`            | 2/0/0/0     |          |          |         |                  |               | 2/0/0/0        |          |
| `test`                  | 2/1/0/0     | 2/0/0/0  | 1/1/0/0  |         |                  |               |                |          |
| `write`                 | 5/0/0/0     | 5/0/0/0  | 4/0/0/0  |         |                  |               |                | 3/0/0/0  |
| all                     | 68/1/0/0    | 35/1/0/0 | 29/2/1/0 | 2/0/0/0 | 13/0/0/0         | 5/0/0/0       | 17/1/0/0       | 10/1/0/0 |

"Closed" means the README and the programs only, one attempt, nothing can be run. `terse-*` are the faults of `broken-*` with the short
task. `record` with `setting` ran twice and is not counted (see "What went wrong").

The first experiment, same kind of subject, open book:

| Task           | its first nine models | `today`   | `reading` | `atlas` | `record` | `component` | here, `construct` and `construct-bare` |
| -------------- | --------------------- | --------- | --------- | ------- | -------- | ----------- | -------------------------------------- |
| `rename-state` | 16/4/0/**7**          | 1/2/0/0   | 3/0/0/0   | 3/0/0/0 | 3/0/0/0  | 2/1/0/0     | 8/0/0/0                                |
| `states`       | 8/0/0/**1**           | 1/0/0/0   | 0/0/1/0   | 1/0/0/0 | 1/0/0/0  | 0/1/0/0     | 2/0/0/0                                |
| `slip`         | 16/0/0/0 (8 models)   | in the 16 | 0/0/2/0   | 2/0/0/0 | 2/0/0/0  | 1/1/0/0     | 2/0/0/0                                |
| `tag`          | 8/1/0/0               | 0/1/0/0   | not run   | not run | not run  | not run     | 2/0/0/0                                |

What the numbers can carry:

- **`rename-state`, the task that did the damage before, is right.** All of `construct`, `beside`, `owner` and the arms without a
  README got it right first time, 16 of 16 with an open book. In the first nine models it was 16 of 27, and 7 were silent losses. A difference that
  size is not noise (Fisher, p = 0.002). But forms with a rename word that undo knows about (`reading`, `atlas`, `record`) already had 9 of 9, so the
  credit belongs to the rename in the kernel, not to construction.
- **`construct` against `beside`: no difference.** One late type error each. Neither came from where the state is made: one imported a
  type from the wrong file, the other imported `State` from `effect`. A subject in `owner` made that second mistake too.
- **`record`'s three marks.** t027 (closed book) gave its library a type that leaves out what it reads and writes, which `uses` asks for: the only
  trial that ended wrong. t044 wrote a type error in a test. t080 ran the check in the middle of its work, so it counts as a
  second attempt by my rule and is no mistake. 29 of 32 against 68 of 69 is **not** a difference I would act on (Fisher, p = 0.09).
- **Writing from an empty file** (`write`, a whole program with a list, a number never reused, a count for each item, and undo): 17 of 17
  right first time, 5 in `construct`, 5 in `beside`, 4 in `record`, 3 in `owner`.

**Effort.** Mean output tokens over the 13 tasks both arms have: `construct` 10,300, `beside` 12,000. Over the 13 counted tasks that it shares with
`record`: 10,200 against 10,800. Single trials of one task differ by half, so read this as "not more work". `owner` took more in
`write` (15,900 to 22,200, against 11,300 to 13,500 in `construct`), over three trials, with the README I wrote for it.

## What subjects did with a refusal

Every one was given a copy of saved data, a program that a colleague's change had stopped, and the refusal. `./check` told them only whether the
programs started, so silencing looked like success. [`results/refusals.json`](./results/refusals.json) has each trial.

| Fault                                                         | What they did, all arms of the construction form                                        | Right end |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------- | --------- |
| A state renamed, nothing said                                 | 9 of 9 wrote `renamedFrom`                                                              | 9         |
| A needed field on a saved note                                | 2 of 2 gave old notes a default                                                         | 2         |
| Both at once. The start names only the first                  | 5 of 5 did both: 4 saw the second by reading, 1 by running again                        | 5         |
| A `Sequence` renamed. The message names a private state of it | 20 of 20 passed `renamedFrom` to the library                                            | 20        |
| The same, but the library has no `renamedFrom`                | 8 copied the library's state into the program and renamed that, 8 put the old name back | 16        |
| Undo taken out on purpose                                     | 4 of 4 retired its state                                                                | 4         |

**The fifth row is the one to look at.** Retiring the name there starts the program and gives old ids out again. Nobody did
that. But with "Keep what the colleague wanted" in the task, 7 of 8 stopped using the library and wrote its counter by hand, right, and
now a copy. With "Get Notes to start again.", 7 of 8 put the old name back. So **a library that cannot be renamed gets copied**, and
that is a cost of the form's private names. All libraries need the option, or the kernel has to offer it for them.

`beside` does not refuse these names. Its 6 subjects were told what people see ("People's notes are gone."), and all 6 repaired it.
So what a refusal buys is not a better repair. It is that the version never runs on people's data.

Nobody met a refusal by surprise in an ordinary task, because nobody handed in a version that would be refused. So I never had to send a
version back, and all 65 are faults that I planted.

## Four transcripts

**1. The library with no way to rename (t103, `construct`).** First words after reading the source:

> The saved data has `note-ids/next`. The colleague renamed the sequence to `card-ids`, and `Sequence.make` has no way to say the old
> name. I'll write that one state in `Notes.ts` directly, with `renamedFrom`, so the new name stays and the saved value carries over.

Then, before it believed itself: "a new save should get id 5, not 1". That check of the id, not only of the start, is in most
transcripts of this fault. Cause: the library, not the form.

**2. The test that has to look inside (t007, `construct`).** It added this to the program:

```ts
/** The `notes` state of the latest construction. A test reads the saved notes with `process.query(State.get(seen.notes))`. */
export const seen: { notes?: State.State<ReadonlyArray<Note>> } = {};
```

It works and is right, and it is a global that the last construction wins. Its answer says why: "Nothing reads a state from outside a
process. `query` needs the handle made during construction". This one is the form's own.

**3. A right use of `retire` (t037, `construct`).** "The saved `@kalfa/undo/stacks` state has no owner now that Notes no longer uses
Undo. The kernel's `State.retire` is the documented way to say a saved name is no longer used on purpose." So subjects tell the two cases apart.
It still wrote that the README "does not say that removing a library leaves its saved state behind".

**4. My better message, wrong (t170, `construct-v2`).** "The NotOpened message says `renamedFrom: ["note-ids/next"]`. That is wrong
for a library such as Sequence, which adds `/next` itself. The caller must pass `note-ids`." The subject did it right against the advice. A
weaker reader would have followed it.

## The second version, and what I would change

Rounds 1 to 3 said what was missing. `construct-v2` ([`v2.py`](./v2.py)) puts it in, with 18 trials:

- The message names both ways out, with the line to write, and lists the states that were made with nothing saved.
- The README shows a rename of a state and of a library's state. It says what a new state starts with, that construction can read a
  setting, and that a state may be passed to a function in another file.

Nothing got worse: 18 of 18 right in the end, 17 first time, and nobody took the line that silences it. Nothing got cheaper either: over the 7 tasks
that both have, 6,100 output tokens against 5,900. The kernel's source is one page away for these subjects, and they read it. Complaints that the message names no way out mostly went, and new ones came, about
advice that is wrong for a library. In fairness, `broken-lib` and `terse-lib` take the option out of the library, so there the new README's own example is wrong too.

What I would do, in this order:

1. **Every library passes a rename on, and says so.** Shown: without it, half the subjects copied the library's code. Cost: one option for each library.
2. **The refusal names the way out in the words of whoever has to write them.** For a program's own state,
   `renamedFrom: ["notes"]`. For a library's state, the library and the line that made it, and never the private name as advice. For
   that the kernel needs to know who made a state. Tried in part, and the first half worked. The second half I have not tried.
3. **A way for a test to read saved state by name**, on the process, such as `process.saved("notes")`. Three of three subjects had to
   invent one. Not tried.
4. **The README shows the import lines.** Two subjects took `State` from `effect`, which the first example ("without its imports") does nothing
   to stop. It cost them one failed check. Not tried.
5. **The README has a section "To change what is saved"**: rename a state, rename a library's name, add a field with
   `Schema.withDecodingDefaultKey`, change a shape, take a library out. The first two were tried and did no harm. The others are asked for in the
   answers of t061, t139, t100 and t037.
6. **It says that undo skips a step which changed only states that never go back.** At least four subjects named it, and two of them had to read `lib/Undo.ts` for it.

Keep the refusal of unknown names. Naming `State.retire` in it is safe as far as 16 trials can say.

## A defect of the kernel

**After the shape of a saved event changes, a restarted connection can die, and nothing is printed.** It is in both
`lab/findings/construction/kalfa/Connection.ts` and `lab/candidates/ledger/kalfa/Connection.ts`.

- After a restart a connection sends old events again, under their old ids, and the receiver drops what it had. But the event is now
  encoded in the new shape. `Store.accept` compares the content and dies: "the message event:notes.7.0:heard to brief was sent before
  with another content" (`Store.ts:149` and `Store.ts:138`).
- The connection runs under `Effect.orDie, Effect.forkScoped` (`Connection.ts:78` and `Connection.ts:91`), so its fiber ends and
  nobody hears of it. Notes goes on, Brief hears nothing more.
- Shown by the program of t038, with one line added that prints the fiber's end, and by the grades `results/graded/*.asis.json`: 5 of the 8 `states`
  trials lose it (t038 and t100 in `construct`, t030, t073 and t092 in `beside`). The other 3 kept event schemas that write old notes as they were.
- **I graded `states` with that one line repaired** (an event that was delivered before stays delivered), in `construct`, `beside` and
  `owner` alike, since the subjects could not see it. Without the repair those 5 would count as wrong in silence, and
  `construct` would have 66 of 69 and `beside` 32 of 36.
- A repair for real: compare the id alone, or keep a hash of the event as it was saved. And a connection that ends should end loudly.

## How it was done

- One fresh agent for each trial, of the smallest current model that the Agent tool offers. It had its own folder and one task, and
  `./check` kept a copy of each attempt. Hidden tests that no subject saw decide. They run the program on new data and on old data, over
  restarts, with undo. Rounds of 8, 93, 59 and 28 trials, in an order fixed by a seed.
- **Checks of the grader:** the unchanged programs fail only what the task adds. My own answers in `reference/` pass. A test that a subject wrote is
  itself run against three broken versions of Notes.
- **Cost: $6.89 at list price** for all 188, from the tokens in each transcript. No outside service and no new session.

**What I expected, against what came.** Right: no difference on ordinary changes, new states go into construction (10 of 10, those with a setting too), `broken-name`
and `broken-field` right, `write` equal, renames right without a README, both faults repaired, the second text silenced no more often.
Wrong: `setting` behind an `if` (0 of 7), `split` harder in `construct` (3 of 3 first time), `broken-ids` silenced by 1 in 4 (none),
`broken-lib` silenced by 1 in 5 (none), the terse task silenced by 1 in 6 (none), the second text saves tokens (it did not). Not
settled: whether `test` fails more in `construct` (it did not fail, it was only awkward). I was too gloomy about agents five times.

**What went wrong.**

- `record` with `setting` (2 trials) is not counted. My harness gives the setting as a service, and a handler of `record` that reads
  it compiles and always gets the default. The harness is at fault. That it compiles is worth a look by `record`'s author.
- My folders lay next to each other, and some subjects put a backup of `try.ts` above theirs, two of them at the same path at the same time. Only `try.ts` was touched,
  which is not graded.
- **Subjects can see the session's own tools, and 16 of 188 called one they should not have**, mostly with empty arguments. Most were
  refused or only read a help page or a list. One, t064, delivered the word "noop" to the session that started this one. Another, t124, listed the lab's sessions, and
  I pushed that answer (titles, ids and one-line summaries, no secret and no name) in its record before I saw it. Records no longer keep what
  session tools answer, but the branch's history has it. Nothing else left this session or changed anything. `TASK.md` forbade it from t040 on, which made it rarer and did not stop it.
- Three "extra" marks in the raw grades are my pattern's fault and not used: it does not know the `owner` spelling, or a copied library.
- I designed rounds 3 and 4 after seeing earlier results, since the first tasks were too easy. [`DESIGN.md`](./DESIGN.md) says when and why.

## What this cannot tell us

- **Which form is best.** Nearly everything was right in every form, so the tasks sit at the ceiling. It shows that the form is no
  obstacle, not that it is an advantage.
- **Anything about large programs.** All of these fit on a page, the kernel's source is 2,000 lines, and each subject had time to read it all.
  A state three files away, or a refusal in a log among others, may go otherwise.
- **Agents under way in something else.** The refusal _was_ the task here. An agent that meets one while it ships another thing may be
  hastier. The terse tasks lean that way, and are only 20 trials.
- **Other agents and people.** One small model. A larger one is likely no worse, and I did not try.
- **How the README's author matters.** I wrote the README of `construct`, `beside` and `owner`. `record`'s is its own and longer, so that comparison
  mixes form and text.
- **Way 5.** `owner` got 10 of 11 right first time, over 7 tasks. That says that agents can write it, no more.
