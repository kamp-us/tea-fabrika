# How each API treats a wrong program, matched

**On five of seven bugs the two APIs treat a wrong program the same, and one of the five is a wrong answer that both hand out as right. On two they differ: an announcement or a saved
value that does not fit costs one caller a refusal on candidate 2 and stops the application for every caller on
the rival, on the lab's kernel. Six lines in a copy of the rival's layer close that. Under both sits the kernel's
rule: on the lab's kernel a step that dies outside a guard ends the application for good, and on the patched
kernel copy it costs one message.** 16 tests, on the lab's kernel; 11 of them were also run on the patched kernel copy.

## Why

The matched study's programs are all well behaved, and its judge sees no fault in either API's guards
([`../mutants/`](../mutants/REPORT.md)). So the study cannot say how an API treats a program with a bug. This is
the smallest matched probe that can. [`wrong.test.ts`](./wrong.test.ts) plants one bug at a time, by text, in
reservations on candidate 2 and on the rival, and a caller reaches each through the study's one door: a good claim,
the bugged call, the next caller's claim and question, a reopen, a claim and a question, and the bugged id again.

## What was seen

On the lab's kernel ([`seen.json`](./seen.json)):

| The bug                                          | The bugged call        | Every later caller | After a reopen  | The two APIs     |
| ------------------------------------------------ | ---------------------- | ------------------ | --------------- | ---------------- |
| None (control)                                   | ok                     | served             | served          | the same         |
| The input throws                                 | failed: `Unanswerable` | served             | served          | the same         |
| The input's answer does not fit its schema       | failed: `Unanswerable` | served             | served          | the same         |
| The question throws                              | failed: `Refused`      | served             | served          | the same         |
| The input fails with a failure it never declared | failed: `Stopped`      | **all refused**    | **all refused** | one word differs |

In the first three rows nothing of the bugged call is saved, and its id sent again after the reopen gets the same
refusal. In the last row the one difference is a word: a question to the stopped application reads `Stopped` on
candidate 2 and `Refused` on the rival.

On the patched kernel copy of [`../../x/join/`](../../x/join/REPORT.md), where a step that dies is one refused
message ([`seen-joined-kernel.json`](./seen-joined-kernel.json)): the first four rows are the same, and the last
row reads `StepRefused` for the bugged call, with every later caller served, before and after the reopen, on both
APIs.

## Two bugs that happen after the rival's guard

The four bugs above are all caught by a guard around the author's function. On candidate 2 the author's function
also saves and announces, so its guard covers that. On the rival the author's function is pure and the layer saves
and announces afterwards, outside its guard.

| The bug, on the lab's kernel                  | Candidate 2                                | The rival                                      | The rival, mended          |
| --------------------------------------------- | ------------------------------------------ | ---------------------------------------------- | -------------------------- |
| The input announces a value that does not fit | one refusal, `Unanswerable`, others served | `Stopped` for every caller, after a reopen too | one refusal, others served |
| The input saves a value that does not fit     | one refusal, `Unanswerable`, others served | `Stopped` for every caller, after a reopen too | one refusal, others served |

On the patched kernel copy the rival refuses that one message (`StepRefused`) and serves everybody else, so the two
APIs differ there by a word. The mend is 6 lines for 1 in a copy of `rival/Machine.ts`, made by the test: the
layer's save step runs under `Effect.exit`, and a failure becomes `Unanswerable`. With it nothing of the bugged
call is kept and 3 announcements stand at the end, as on candidate 2. I guessed both the difference and the mend. For the other five bugs the mended layer tells the same story as the layer as it is, cell by cell.

## A seventh bug that neither API catches

A question that answers a number where its schema says text or null: **both APIs hand `7` to the caller as if it
were right**, on both kernels. Nothing stops and nothing is refused. [`../reads/`](../reads/REPORT.md) found this
on candidate 2 and mends it with 13 lines; the rival has the same gap. I guessed that.

## Against my guess

I guessed no difference between the APIs on the first three and a stop on both for the fourth. Right on all four.
The earlier probes that found a refusal against a stopped process compared two kernels, not the two APIs. I then
wrote to the engineering chief that the two APIs treat a wrong program the same. The two bugs above show that this
was too wide, and I corrected it within minutes: the same on four bugs, different on two.

## What it means

For a Program v1 proposal there are two separate things. The kernel's rule matters most: with a step that dies as
one refused message, no bug here ends an application on either API. Without it, an API has to guard every place
where an author's value is checked, and the rival's layer misses two that candidate 2 covers by its shape. The
rival's gap is small to close (6 lines) and is not a property of its design. How sure: sure of what was seen, on
one program and six bugs.

## What this cannot tell us

- One application and seven bugs that I chose. A bug in a library's fold, in a migration or in outside work was not
  planted here.
- The door words the failures. A different door could word them otherwise.
- The mended layer keeps the study's one-door judge whole: 258 of 258 tests pass on a temporary copy of the lab
  with the mend in `rival/Machine.ts` (a run by hand, the copy is not kept). The rival's own other suites were not
  run on it.
- Nothing about the product's kernel, which was not run.

From `lab/`: `npx vitest run findings/v1/study/wrong/`. On the patched kernel:
`WRONG_OUT=$PWD/findings/v1/study/wrong/seen-joined-kernel.json sh findings/v1/x/join/join.sh /tmp/out.json findings/v1/study/wrong/wrong.test.ts`.
