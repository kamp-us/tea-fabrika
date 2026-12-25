# How each API treats a wrong program, matched

**On four bugs the two APIs treat a wrong program the same. The difference that matters is in the kernel under
them: on the lab's kernel one failure that an input never declared stops the application for every caller, also
after a reopen, on both APIs. On the patched kernel copy both refuse that one message and serve everybody else.**
6 tests, run on two kernels.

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

## Against my guess

I guessed no difference between the APIs on the first three and a stop on both for the fourth. Right on all four.
It corrects a sentence I wrote one probe earlier, that the two APIs differ in how they treat a wrong program. The
earlier probes that found a refusal against a stopped process compared two kernels, not the two APIs.

## What it means

A Program v1 proposal does not choose between the two authoring APIs on this ground. It does have to choose the
kernel's rule: one input that fails with something it never declared can end an application for good, or cost one
message. The cost of the second rule is the patch in `x/join`. How sure: sure of what was seen, on one program and
four bugs.

## What this cannot tell us

- One application and four bugs that I chose. A bug in a library's fold, in a migration or in outside work was not
  planted here.
- The door words the failures. A different door could word them otherwise.
- Nothing about the product's kernel, which was not run.

From `lab/`: `npx vitest run findings/v1/study/wrong/`. On the patched kernel:
`WRONG_OUT=$PWD/findings/v1/study/wrong/seen-joined-kernel.json sh findings/v1/x/join/join.sh /tmp/out.json findings/v1/study/wrong/wrong.test.ts`.
