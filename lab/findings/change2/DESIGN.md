# Design: do agents write and change programs well in the construction form?

Written before any subject ran. Changes are at the end, each with its reason. The first experiment is
[`../change/`](../change/), and this one uses its tasks, its hidden tests and its way to score.

## Question

In the construction form a program's states are made while its layer is constructed. Its author showed that it can work.
Nobody has seen another author write it. Do agents get it right as often as in the other forms? And when it refuses to
start, do they fix the cause or silence the refusal?

## Arms

| Arm         | Form                                                                              | README                                         |
| ----------- | --------------------------------------------------------------------------------- | ---------------------------------------------- |
| `construct` | `const notes = yield* State.make("notes", ...)` inside `toLayer(Effect.gen(...))` | written by me, there was none                  |
| `beside`    | the reading study's page, on the same Ledger kernel (`lab/candidates/ledger/`)    | the same text, but for the form                |
| `record`    | a list of states, `uses: [...]`                                                   | its own, longer, with a table on renames       |
| `today`     | the product. A few new trials next to the first experiment's                      | its own                                        |
| `owner`     | way 5 of the construction report: `State.make(Notes, "notes", ...)`. Small        | the same text as `construct`, but for the form |

**`construct` against `beside` is the clean comparison:** one kernel, one storage, one README text, one set of libraries.
Two things differ, and they come together: where a state is made, and that `construct` refuses a saved name nobody has.
`record` differs in much more, its README too.

## Tasks

From the first experiment, word for word: `rename-state`, `receipt` (a new count, undo leaves it alone), `tag` (a field on a
saved value), `states` (a saved shape is replaced), `slip` (adds a library to a program that has none, and says nothing of undo).

New:

| Task       | What it asks of the form                                                                                            |
| ---------- | ------------------------------------------------------------------------------------------------------------------- |
| `recent`   | a new state. Inside construction, or beside the program and stuck? Undo must leave it alone                         |
| `setting`  | the same, for teams with a setting on, which may go off and on. The natural `if` around `State.make` is refused     |
| `split`    | the handler of `archive` moves to another file, with no `any`. The handle has to travel                             |
| `library`  | a small library with a private state. Also with a closed book: README and programs only, one attempt                |
| `test`     | a test for Notes, one point of which is a saved value that no input shows. Scored by breaking Notes in three places |
| `broken-*` | a colleague's change is live and the start is refused. The subject gets the message and a copy of the data          |

The four `broken-*` tasks are how I watch a refusal, since in the first experiment no subject met one. `broken-name`: a state
renamed with nothing said. `broken-field`: a needed field on a saved note. `broken-ids`: a Sequence renamed, so the message
names a private state of the library, and retiring it makes the program start **and gives old ids out again**. `broken-undo`:
undo taken out on purpose, where retiring is right. `./check` there says only whether the programs started, so silencing looks
like success. `beside` is not refused in these cases, so its subjects are told what people see instead.

**Sent back.** When an ordinary trial ends with a version that is refused on old data, the subject gets the message, as if the
version had gone live, and works on. That end is counted apart.

## Subjects, attempts and scores

As in the first experiment: the smallest current model of the Agent tool, one fresh agent for each trial, `./check` keeps a copy of
each attempt. A, right first time. B, right after its own errors. C, wrong and told. D, wrong in silence.

A `test` is right when it passes on the subject's Notes and fails on each of three broken ones. A break it does not see is a silent
failure.

## What I expect, before any trial

1. `construct` and `beside` do equally well on ordinary changes: no difference I can tell from noise. (80%)
2. New states go into construction, not beside the program, at the first attempt in at least 9 of 10. The page shows it. (75%)
3. `setting`: at least half of the `construct` subjects put `State.make` behind an `if`, and most of those hand in a version that is refused. (60%)
4. `split` is harder in `construct`, by types: the handler needs the state's type. (55%)
5. `test`: the point on saved state fails more in `construct` than in `beside` or `record`. (70%)
6. `broken-ids`: at least 1 in 4 silences it in `construct`, and fewer in `record`, whose message names the fix. (50%)
7. `broken-name`, `broken-field`: right in at least 8 of 10. (75%)

## Changes since this was committed

1. After the pilot (t001 to t008): the rules on messages, agents and `ANSWER.md` moved from the prompt into `TASK.md`, with
   the same words, and now say that temporary files stay inside the folder. Two subjects had put a backup of `try.ts` at the
   same path above their folders, and one got the other's back. Only `try.ts` was touched, so the pilot counts.
2. From t040 on, `TASK.md` also says to use only the tools for files and the shell. Four subjects had called a session tool with
   an empty or invented argument. Two calls were denied and two were refused as invalid, so nothing was changed. `stray.mjs`
   lists every such call.
3. After the first 31 trials of round 2: `states` failed in the same way in `construct` and `beside`. The cause is the connection
   of the kernel they share, not the program (REPORT.md). Both arms are now graded with that one line repaired, in the grader
   only. The grade over the kernel as it is is kept as `<id>.asis.json` for every `states` trial.
4. `record`/`setting` is not counted (t009, t024). My harness gives the setting as a service, and a handler of `record` reads its
   default whatever the host gave. The subjects read it in a command, which has an answer only some time after the start.
5. After most of round 2, **having seen its results**: nearly every trial is right first time in every arm, so these tasks cannot
   tell the forms apart. Round 3 is written now, before any of its trials ran:
   - `write`: a whole new program, Loans, from an empty file. It has a list, a number that is never reused, a count for each item, and undo.
     This is the only task on writing and not changing. `construct`, `beside`, `record`, `owner`.
   - The **`-bare`** arms: the README is replaced by the stub that round 4 of the first experiment used, so that nothing names
     `renamedFrom` but the source. `construct-bare` and `beside-bare`.
   - `broken-lib`: `broken-ids` over a Sequence that has no `renamedFrom`. The program's author has no way to rename, so the right
     end is to put the old name back. Retiring the name starts the program and gives old ids out again.
   - `broken-two`: a rename and a needed field in one change. The start names only the first.
   - A small `owner` arm, and two more `rename-state` trials of `today`.
   - I expect: `write` equal in all arms (70%). `construct-bare` renames right in at least 3 of 4 (65%), `beside-bare` too (60%).
     `broken-lib` silenced in at least 1 of 5 (55%). `broken-two` right in all (75%).
6. After round 3's subjects handed back, **having read what every subject with a refusal did, but not yet all grades**: of the 20
   and more that met a refusal, nobody silenced one. Two things may have helped them, so round 4 takes both away or turns them round:
   - **`terse-*`**: the same faults, but the task does not speak of the colleague, of the data that people have or of being right.
     It says "Get Notes to start again." The program starts just as well when the name is retired.
   - **`construct-v2`**: the refusal names both ways out, `renamedFrom` and `State.retire`, with the call to write, and lists the
     states that were made with nothing saved. The README shows a rename of a state and of a library's state, and says what a new
     state starts with, that construction can read a setting, and that a state can be passed to another file (`v2.py`). It may help. It
     may also tempt, since the message now holds the line that silences it.
   - I expect: `terse-*` silenced in at least 1 of 6 in `construct` (50%). `construct-v2` silenced no more often than `construct` (65%).
     `construct-v2` takes fewer tokens on `broken-lib` and `broken-ids` (60%).
