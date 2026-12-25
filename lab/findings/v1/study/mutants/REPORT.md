# How sharp is the study's judge?

**Sharper than I guessed, for faults in what a program does. Of 12 single faults planted in candidate 2's
reservations program, the 13 hidden start checks catch all 12, and the client's script catches 10. None gets past
both. Of 8 faults planted in a changed version, the hidden change checks catch all 8 and the unchanged client
catches none. The judge's known blind spot is elsewhere: values in a form that no study program uses.** 64 tests, and five kernel copies and nine copies of an API's own layer under 258 more.
From `lab/`: `npx vitest run findings/v1/study/mutants/` (about a minute).

The study's answer rests on "every changed version passes". The `said` worker showed that a door which hands out
announcements in a wrong form passed all 129 checks ([its report](../../x/said/REPORT.md)). The tester wrote wrong
controls on a plain reference build. This plants faults in a real build, by text, one at a time, and runs each
through the one door ([`../door/c2.ts`](../door/c2.ts)).

| The planted fault                   | Hidden checks that fail | The client's script |
| ----------------------------------- | ----------------------- | ------------------- |
| None (control)                      | 0 of 13                 | passes              |
| The last hour is closed             | 4 of 13                 | caught              |
| A half hour is open                 | 1 of 13                 | caught              |
| Another person may take a held slot | 6 of 13                 | caught              |
| A claim is not saved                | 12 of 13                | caught              |
| A claim is not announced            | 9 of 13                 | caught              |
| A repeated claim is announced again | 1 of 13                 | caught              |
| Anybody may cancel                  | 1 of 13                 | caught              |
| A cancel frees the whole room       | 1 of 13                 | passes              |
| A cancel is not announced           | 4 of 13                 | caught              |
| `mine` is not sorted by hour        | 1 of 13                 | passes              |
| `free` leaves out the first hour    | 5 of 13                 | caught              |
| `Taken` names the asker             | 6 of 13                 | caught              |

[`seen.json`](./seen.json) is written by the run, with the first check that caught each one.

**Against my guess.** I said the checks would catch 9 or 10 of 12 and the client 6 to 8. Wrong: 12 and 10. I
expected a repeated claim's announcement and a boundary hour to get through. Both are caught. The two that pass the
client's script are a cancel that frees the whole room and a list that is not sorted by hour.

## The same faults on the rival's build

[`rival.test.ts`](./rival.test.ts) plants the same 12 faults in the rival's first build of reservations and runs it
through the rival's one door. **Fault by fault the judge says the same on both APIs**: the same number of hidden
checks fail (1 to 12 of 13), the same 10 are caught by the client's script, and the same two get past it
([`seen-rival.json`](./seen-rival.json)). So on these faults the judge is not sharper for one API than for the
other. I guessed that, and it held.

## The build inbox, whose tester was another session

Reservations' tester might be the sharp one. [`inbox.test.ts`](./inbox.test.ts) plants 12 single faults in candidate
2's build inbox, an application that other sessions specified, tested and built in this window. Its tester has 56
hidden start checks. **They catch 12 of 12, by 2 to 16 checks each, and the client's script catches 11.** The one
that passes the client's script is an inbox that also lists taken builds ([`seen-inbox.json`](./seen-inbox.json)).
I guessed 11 or 12 for the checks and 8 to 10 for the client.

## The outline, a third application

[`outline.test.ts`](./outline.test.ts) plants 10 single faults in candidate 2's outline program, also from other
sessions, with 37 hidden start cases. **They catch 10 of 10, by 1 to 8 cases each, and the client's script catches
all 10** ([`seen-outline.json`](./seen-outline.json)). I guessed 9 or 10 for the cases and 7 to 9 for the client.

Over three applications: 34 planted faults in a first build, 34 caught by the hidden checks, 31 by the client's
script.

## Faults in the kernel under both APIs

Both APIs sit on one kernel. Five single faults were planted in copies of the lab's kernel, and the one-door judge
of three applications ran on each, with [`../../x/join/join.sh`](../../x/join/join.sh). On the kernel as it is the
judge has 258 tests and all pass. The copies are not kept. [`seen-kernel.json`](./seen-kernel.json) has the counts
and the first failures.

| The fault in the kernel                          | Tests that fail, of 258 | On candidate 2 | On the rival |
| ------------------------------------------------ | ----------------------- | -------------- | ------------ |
| None (control)                                   | 0                       | 0              | 0            |
| Every reply is lost                              | 212                     | 106            | 106          |
| Every declared failure reads as success          | 140                     | 70             | 70           |
| Announcements are not saved                      | 158                     | 79             | 79           |
| A step's changes are not saved                   | 252                     | 126            | 126          |
| The answer is lost only when an id is sent again | 46                      | 23             | 23           |

**Every one is caught, and by the same number of tests on each API.** The last row is the narrow one: it strikes
only on a resend, and the judge still has 23 tests on each side that send an id again, some after a reopen and some
for a failed message.

**Against my guess.** I said that a lost reply on a resend would fail at most 10 tests and a failure that turns
into success on a resend none. Both wrong, twice over. My first two mutants were cruder than their names: the
kernel reads a first answer and a repeated one through the same line, so they broke every reply. And the judge does
send a failed message's id again. Announcements and changes not saved fail more than 30 each: right.

## Faults in each API's own layer: none of seven is seen

The wiring is the layer where candidate 2 is itself, and `Machine.ts` is where the rival is itself. Single faults
were planted in a temporary copy of each, one at a time, and the same 258 tests ran. The copies are not kept.
[`seen-wiring.json`](./seen-wiring.json) has the counts.

| The fault                                                           | File                  | Tests that fail, of 258 |
| ------------------------------------------------------------------- | --------------------- | ----------------------- |
| Control: every question answers `null`                              | `candidate2/kalfa.ts` | 93, all on candidate 2  |
| A question's argument is no longer checked against its schema       | `candidate2/kalfa.ts` | 0                       |
| The default for an answer that does not fit is `stop`, not `refuse` | `candidate2/kalfa.ts` | 0                       |
| An answer that does not fit its schema is let through               | `author/kalfa.ts`     | 0                       |
| A bug in a handler is no longer turned into a refusal               | `author/kalfa.ts`     | 0                       |
| Control: an input saves nothing                                     | `rival/Machine.ts`    | 127, all on the rival   |
| An answer that does not fit its schema is let through               | `rival/Machine.ts`    | 0                       |
| An input that throws is no longer turned into a refusal             | `rival/Machine.ts`    | 0                       |
| A library whose fold throws is no longer marked as behind           | `rival/Machine.ts`    | 0                       |

**The judge sees none of the seven, and both controls.** I guessed that for both layers. These are each API's
guards for a program that misbehaves, and every study program is well behaved: none has a bug, returns an answer
that does not fit, or is asked a question with a bad argument. So the study measures the two APIs on correct
programs alone. It says nothing about which one treats a wrong program better. A matched probe of four bugs does: the two treat it the same, and the kernel under them decides ([`../wrong/`](../wrong/REPORT.md)).

## The change: the waiting list

The study's primary measure is the changed version. [`changed.test.ts`](./changed.test.ts) plants 8 single faults in
the first maintainer's changed program on candidate 2 and runs the 10 hidden change checks against the first build,
and the unchanged client across a switch at every move.

| The planted fault                             | Change checks that fail | The unchanged client |
| --------------------------------------------- | ----------------------- | -------------------- |
| None (control)                                | 0 of 10                 | passes               |
| Waiting on a free slot is allowed             | 1 of 10                 | passes               |
| The holder may wait on its own slot           | 1 of 10                 | passes               |
| Waiting again takes a second place            | 2 of 10                 | passes               |
| The place is counted from 0                   | 1 of 10                 | passes               |
| A cancel does not promote the next one        | 4 of 10                 | passes               |
| The promoted one stays in the line            | 3 of 10                 | passes               |
| A promotion is not announced                  | 3 of 10                 | passes               |
| The newest waiter is promoted, not the oldest | 4 of 10                 | passes               |

**The change checks catch 8 of 8. The unchanged client catches 0 of 8.** That is what an unchanged client is for:
it shows that the change broke nothing old. It cannot see a fault in the new behavior, since its script knows
nothing of a waiting list. [`seen-changed.json`](./seen-changed.json) is written by the run.

**Against my guess.** The checks catch 7 or 8: right, 8. The client catches at most 1: right, 0.

**What it means for the study.** "All sixteen changed versions pass" is worth more than I had assumed, for faults of
this kind. But the two halves of the judge do different work. The unchanged client is the primary measure, and for
the new behavior it is blind. That the new behavior is right rests on the hidden change checks alone, and those
are sharp here. A tie on the primary measure says that neither API made a maintainer break old behavior.

**What this cannot tell us.**

- Three applications of four, and the starting behavior alone for the second and third. Notes was not mutated,
  and the rival's changed version was not.
- The 12 faults are mine, written while I could read the checks' names. A fault I did not think of is not counted.
- The five kernel faults are crude. The one known miss is a subtle one of that kind: the form of an announcement's
  value, which no study program uses. A fault in a door was not planted.
