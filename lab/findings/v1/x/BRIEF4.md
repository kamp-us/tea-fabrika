# The fourth and last wave of the second window: two tasks

You are one worker. Your name is in your prompt. The rules for every worker in [`BRIEF.md`](./BRIEF.md) hold
(rules 1 to 9: guess first, setup, control, smallest counterexample, recovery, a green suite, the report, your own
folder alone, no pull request and no message), with this clock in place of its clock: **push by 09:32 UTC** by
`date -u +%H:%M`, **hard stop 09:35 UTC**. Push a first commit with your guess within five minutes, and push again
whenever something works: your last push is what counts. Your folder is `lab/findings/v1/x/<your name>/` and your
branch is `claude/x-<your name>`. Work alone: start no subagents.

Read first: [`RESULTS.md`](./RESULTS.md) in this folder, then your task's own sources. Read only what you need.

## `answers-lib`: answers kept as state, as a library, against the kernel's saved reply

This window found that the lab's kernel tells a caller false things when it reads a saved reply back for an old
message id: a defect or `outdated` after a later version changed the reply's shape
([`reply-ways/REPORT.md`](./reply-ways/REPORT.md), [`named-join/REPORT.md`](./named-join/REPORT.md)), and
`refused: died` for good after a person replayed the message well ([`replayed/REPORT.md`](./replayed/REPORT.md)).
A probe then kept each answer in a state family under its message id and gave it by a question
([`answers/REPORT.md`](./answers/REPORT.md), `answers/order.ts`, 11 tests): the truth in five stories, no kernel
line beyond the message id, and about 1 ms a step with 10,000 answers kept. It is one program with the lines
written by hand, and its inputs answer nothing.

Make it a library that any program can add in one or two lines, on the `join2` worker's kernel (`join2/kernel`,
which hands a step its message id). Try the form the probe did not build: an input still answers its first caller
as today, the answer is also kept by the library, and a caller that sends an old id again is answered from the
state and not from the kernel's saved reply. If that needs a kernel line, say which and how many.

Then run it on the ten rows of the `reply-ways` report's table ("what the caller of the old message is told"),
beside that report's `named` and `version` ways, and attack it: a declared failure of the first run (nothing of a
failed step is kept, so can its answer be kept at all), a copy taken over while a caller waits, a migration of the
family's shape that is no default, a copy and a preview of the record, a step that was undone, clearing old
answers (a family cannot be listed), and a reopen with 10,000 kept. Say plainly whether this should replace the
kernel's saved reply, sit beside it or be dropped, why, at what cost and how sure you are.

## `events-forms`: the kernel's public announcements in a form the record does not have

The `said` worker compared what the lab kernel's public `events` gives with what is on record, for eight kinds of
announcement, and six came out different: an option, a bigint, a `NaN`, plain text (it became
`{"0":"a","1":"b","2":"c"}`), a list, and an announcement with a `_tag` field of its own, which lost its name
([`said/REPORT.md`](./said/REPORT.md), `said/forms.test.ts`). It left the fault alone. No check of the matched
study could see it, since the study's programs announce plain fields only.

Show the smallest counterexample on the lab's kernel as it is (`lab/candidates/joined/kalfa`), find the cause, and
mend it in a copy of the kernel in your folder (see [`join/REPORT.md`](./join/REPORT.md) and `join/join.sh` for
how a worker ran the lab's tests against a kernel copy). There is more than one mend: give the value its own place
beside the name, or refuse at construction an announcement that is no record of fields. Build the one you would
choose, say what the other costs, and run the kernel's own suite on your copy (155 pass and 2 skip today).

Then ask the same question of every other way in and out of a program: an input's payload, an input's reply, a
declared failure, a view's answer and its argument, a saved state, and the payload and answer of outside work.
For each, do the same eight kinds of value come back as they went in, across a reopen? Report a table, with the
kernel as it is as the control. Say what the smallest rule is that would have caught this, where it belongs, at
what cost and how sure you are.
