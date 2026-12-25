# The third wave of the second window: three tasks

You are one worker. Your name is in your prompt. The rules for every worker in [`BRIEF.md`](./BRIEF.md) hold
(rules 1 to 9: guess first, setup, control, smallest counterexample, recovery, a green suite, the report, your own
folder alone, no pull request and no message), with this clock in place of its clock: **push by 09:20 UTC** by
`date -u +%H:%M`, **hard stop 09:24 UTC**. Push a first commit with your guess within five minutes, and push again
whenever something works: a late worker's last push is what counts. Your folder is
`lab/findings/v1/x/<your name>/` and your branch is `claude/x-<your name>`. Work alone: start no subagents.

Read first: [`RESULTS.md`](./RESULTS.md) in this folder, then your task's own sources. Read only what you need.

## `said`: a kernel call for "every announcement so far", seen missing three times

Three reports of this night end on the same missing piece. The hand-made door reads announcements out of the saved
record through the test kit ([`../study/door/REPORT.md`](../study/door/REPORT.md)). The door on upstream's server
does the same, and says "the kernel has no plain call for it" ([`door-rpc/REPORT.md`](./door-rpc/REPORT.md)). The
listening library keeps its own place and its own order over the same record
([`listen/REPORT.md`](./listen/REPORT.md), [`listen-edit/REPORT.md`](./listen-edit/REPORT.md)).

Build the smallest kernel call that answers "the announcements of this process from place N on, in order, and the
place after the last one", in a copy of the kernel in your folder (see [`join/REPORT.md`](./join/REPORT.md) and
`join/join.sh` for how a worker ran the lab's tests against a kernel copy). Then show what it removes: the hand-made
door `../study/door/c2.ts` without the test kit (copy it, and run the judge `../study/door/door.test.ts` on your
copy), and what part of `listen/` it could replace. Count the kernel lines and the lines each user loses.

Attack it: a reopen between two calls, an announcement that today's code cannot read (the kernel gives
`Unreadable` in `events`), a copy that was taken over, a step that was refused and one that died, a place beyond
the end, a negative place, and the cost on a record with 10,000 steps (measure it, against the test kit's read).
Say what the kernel's own suite says on your copy (155 pass and 2 skip today), whether this call should be the
kernel's or a library over what the kernel has, why, at what cost and how sure you are.

## `door-rpc-rival`: the rival's door over upstream's server

[`door-rpc/REPORT.md`](./door-rpc/REPORT.md) built candidate 2's door as a thin piece (`door-rpc/serve.ts`, 61
lines) over upstream's `RpcServer` and its JSON, and it passes the judge: 129 of 129 for three applications. It
did not build the rival's door, and says in one paragraph what that would need: an `RpcGroup` made from the
machine's declaration, and a schema for each question's argument, which the rival does not declare today.

Build it. The rival is [`../rival/Machine.ts`](../rival/Machine.ts), its hand-made door is
[`../study/door/rival.ts`](../study/door/rival.ts), and the judge is `door-rpc/door.test.ts` with the rival's
programs of the study (`../study/{reservations,inbox,outline}/rival/`) in place of candidate 2's. You may copy
`door-rpc/serve.ts` and `door-rpc/door.ts` into your folder and change the copies. Do not change the rival or any
study program: if the rival must declare more to be served (a question's argument, say), write down exactly what,
and supply it in your folder beside the program.

Report: does it pass, how many lines are ours against candidate 2's 61, how many casts, and what an author of the
rival must write more than today to be served over a wire. Run the same attacks as the `door-rpc` report's table
and say where the rival differs. The first window called the rival the simpler API to write. Say plainly whether
that still holds once both are served by upstream's server, why, and how sure you are.

## `read-wire`: a question that fails and a question's answer, across upstream's wire

Three findings were never put together. A question on candidate 2 can be made to fail with a declared failure by
one changed type line ([`read-fail/REPORT.md`](./read-fail/REPORT.md), its `kalfa.ts`). A question's answer is not
checked against its schema, and a 13-line mend in the wiring checks it at a cost of 3.45 ms on 10,000 rows
([`../study/reads/REPORT.md`](../study/reads/REPORT.md), its `kalfa.ts`). And the door on upstream's server
([`door-rpc/REPORT.md`](./door-rpc/REPORT.md)) says two things it did not run or mend: "a question with a declared
failure was not run", and "a bug in a question: the text of the bug goes to the caller".

Serve a small program of your own, with questions that fail in a declared way, answer with one field too many,
answer with a wrong type, and throw a bug, through a copy of `door-rpc/serve.ts`, on the plain wiring, the
`read-fail` wiring and the mended wiring of `../study/reads/kalfa.ts`. For each: what the caller of upstream's
typed client gets. Does upstream's encoding at the door already cut or refuse a wrong answer, so that the mend in
the wiring is not needed behind such a door? Measure a question that answers 100 and 10,000 rows through the door
on each wiring. Mend the leak of a bug's text in the smallest way and say where the mend belongs (the door, the
wiring or the kernel). Controls: the same questions with right answers, and an input with the same four faults.
Say what the smallest right place for the check of a question's answer is, why, at what cost and how sure you are.
