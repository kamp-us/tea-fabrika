# The second wave of the second window: three tasks

You are one worker. Your name is in your prompt. The rules for every worker in [`BRIEF.md`](./BRIEF.md) hold
(rules 1 to 9: guess first, setup, control, smallest counterexample, recovery, a green suite, the report, your own
folder alone, no pull request and no message), with this clock in place of its clock: **push by 09:05 UTC** by
`date -u +%H:%M`, **hard stop 09:08 UTC**. Your folder is `lab/findings/v1/x/<your name>/` and your branch is
`claude/x-<your name>`. Work alone: start no subagents.

Read first: [`RESULTS.md`](./RESULTS.md) in this folder, which says what the first wave found. Then your task's
own sources. Read only what you need.

## `reply-ways`: three ways out for a saved reply that today's code cannot read

[`../study/shape/REPORT.md`](../study/shape/REPORT.md) shows the trouble with 20 tests: a later version changes the
shape of a reply, the open says nothing, and the old message id then gives an undeclared `SchemaError` for good.
The cause is `replyOf` in `lab/candidates/joined/kalfa/Process.ts`, which reads the saved reply through today's
schema and dies when it does not fit. The report names three ways out and builds none.

Build each in its own copy of the kernel, as small as you can, and run the same moves on all three and on the
kernel as it is (the control):

1. **Refuse at open.** A saved reply that today's schema cannot read is one of the problems the open names, as a
   saved state is today, with the mend in the message.
2. **As saved.** The first reply is given back as it was saved, with no read through today's schema.
3. **A named failure.** The caller gets a declared failure that every input can give (say `Unreadable`, with the
   saved reply in it), so it learns that its message ran.

[`join/REPORT.md`](./join/REPORT.md) and `join/join.sh` show how a worker ran the lab's tests against a copy of
the kernel. For each way: the lines changed, what the caller is told, what a new required field, a field taken
out, a changed type and a changed declared failure each give, what the kernel's own suite says (155 pass and 2
skip today), and what the way costs at open on a record with 10,000 saved replies (measure it). Say which way you
would choose, why, at what cost, and how sure you are. Look for a fourth way that is better than all three: a
version kept with each input's reply and a migration, as a state has, is one candidate.

## `join2`: the new kernel lines on the joined kernel, attacked

[`join/`](./join/REPORT.md) put four small patches in one kernel copy (`join/kernel/`, `join/joined.patch`). The
first wave then found one more kernel change: a step is handed its message id and its number
([`ids/REPORT.md`](./ids/REPORT.md), `ids/cure.mjs`, 4 lines). And one change in the wiring that leans on a kernel
behavior no test states: a view passes a declared failure through ([`read-fail/REPORT.md`](./read-fail/REPORT.md),
its third counterexample).

Add the message id to the joined kernel in a copy of your own. Then attack the pairs that nobody has run: a step
that is refused and replayed by a person, and the id it hands out both times. A step's clock and its message id
after a reopen. A view that fails with a declared failure on the joined kernel, in a step and from outside. A
resend of a message whose first step was refused. Write one kernel test that pins "a view passes a declared
failure through", so that the read-fail change stands on something stated. Report every test of the lab that
changes its answer on your kernel against `join/`'s, with the cause. Nobody attacked `join/` itself: try to
break its claim that no test fails because of two patches together.

## `listen-edit`: does the listening library take the hard part out of "edit a note"?

[`split-notes/REPORT.md`](./split-notes/REPORT.md) added "edit a note" to the two Notes builds of the matched
study. Its finding: the hard part is the same on both APIs and sits in the host, where neither API helps: how
Brief hears the notebook, and how the announcements of two records get one order. In the same wave
[`listen/REPORT.md`](./listen/REPORT.md) built listening as a declared library (`listen/`, 117 lines), with the
place saved in the step that hears. The two were never put together.

Redo the "edit a note" change on candidate 2 with the listening library, and on the rival with it too (the listen
report says the same library runs there, untyped). Use `split-notes/checks.ts` and the study's unchanged client
(`../study/notes/client/run.ts`, `playAcross`) as the judge, the same as `split-notes` did. Count the lines in the
program, in Brief and in the host against `split-notes`' numbers, and the tries. Does the host's hard part go away,
shrink or only move? Then attack it: an edit while Brief is down, two edits of one note before Brief hears either,
an edit of a removed note if the build has remove, and the forged far place that the listen report names. Say what
it would take to stop the forged place (an input that only the feed may send) and build the smallest form of it if
you can.
