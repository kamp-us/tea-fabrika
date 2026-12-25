# The matched study, second half: the other order, and two more applications

25 December 2026, 08:00 to 08:30 UTC. The first half is in [`RESULTS.md`](./RESULTS.md) and the controls in
[`README.md`](./README.md). 14 child sessions: two second maintainers, two spec writers, eight for the first
builds of two new applications (two authors, a tester and a client author each), and four maintainers. The
director ran every check again after the merge and replayed the two failed first attempts from their commits.
These are agent trials, not a study of people, and not an API vote.

## The answer

**Four applications, eight maintainer runs, sixteen changed versions: every one passes. On both APIs the unchanged
public client works across the withheld change at every point of its script, and every check of the change
passes. The first builds tie too: all eight pass every hidden check. Tries to green are 10 on candidate 2 and 10
on the rival.** The engineering chief's prediction, fixed before the first half, was that the simpler author API
helps on the first build and loses its advantage when someone else changes the program. Neither half shows in
four pairs.

What the study does show is two traps, one on each API. Each cost two tries, each has one cause, and each cure is
a few lines:

- **The rival: a new key in the one model, and a record saved before it.** A value in `init` fills a new record
  alone. The old record needs a default in the schema, or it does not open. Four maintainers named this as their
  first wrong assumption. Three caught it before a run. One did not: 16 of 33 on its first run.
- **Candidate 2: a question is declared like an input and is not one.** It may not fail (one maintainer, 1 lost
  try), and its answer is not cut down to its schema (one maintainer, 85 of 162 on its first run).

How sure: sure of the sixteen outcomes, since each is a run I repeated. Not sure that the tie holds for a change
of hundreds of lines, or for people.

## The runs

| Application, the withheld change                                    | Order             | Candidate 2                                       | The rival                                        |
| ------------------------------------------------------------------- | ----------------- | ------------------------------------------------- | ------------------------------------------------ |
| Reservations: a waiting list, one promotion for each cancel         | the rival first   | passes, 1 try, +44 -6                             | passes, 1 try, +51 -6                            |
|                                                                     | candidate 2 first | passes, **1 try**, first run 33 of 33, +40 -6     | passes, **3 tries**, first run 16 of 33, +54 -12 |
| Notes with a brief: storage swapped after a lost reply              | candidate 2 first | passes, **2 tries**, +49 -11                      | passes, 1 try, +56 -12                           |
|                                                                     | the rival first   | passes, 1 try, +59 -12                            | passes, 1 try, +58 -12                           |
| Build inbox: ask for a failed build again, attempts, a stale result | candidate 2 first | passes, 1 try, +64 -6                             | passes, 1 try, +96 -12                           |
|                                                                     | the rival first   | passes, **2 tries**, first run 77 of 162, +94 -17 | passes, 1 try, first run 162 of 162, +96 -14     |
| Outline: a remove can be taken back, with its whole branch          | candidate 2 first | passes, 1 try, +58 -3                             | passes, 1 try, +59 -14                           |
|                                                                     | the rival first   | passes, 1 try, +74 -7                             | passes, 1 try, +81 -16                           |
| **Tries, all eight runs**                                           |                   | **10**                                            | **10**                                           |

"Passes" is the primary measure and the change checks together: the unchanged client across the switch, the
tester's checks of the change, and the start checks on the changed version. Lines are each maintainer's own count
and are not counted one way across maintainers. Within one run they compare.

- **The first builds of the two new applications.** Inbox: 56 of 56 hidden start checks and the client's 40 moves
  on both, 1 try each, 219 program lines on candidate 2 and 189 on the rival. Outline: 37 of 37 and the client's
  script on both, 2 compiles on candidate 2 (the author's own slip in its host file) and 1 try on the rival, 244
  lines and 188. [`inbox/first.test.ts`](./inbox/first.test.ts), [`outline/first.test.ts`](./outline/first.test.ts).
- **The order does not explain the tries.** Of the four extra tries, one fell on the version done first and three
  on the version done second. Every maintainer still says the second version was easier to read for having done
  the first.
- **The switch points.** Reservations and the outline: 41 rounds, of which the last is the first version alone, so
  40 real switches. Inbox: 41 rounds that all open the changed version. Notes: 8 points.
- **Checks can fail.** The inbox tester planted 8 faults and caught 8. The outline tester planted 10 and caught 10.
  Each client's script fails on its three broken copies.
- **The director's replays.** The rival's first attempt on reservations: 16 of 33, confirmed
  ([`reservations/replay/NOTE.md`](./reservations/replay/NOTE.md)). Candidate 2's first attempt on the inbox: 77 of
  162, confirmed ([`inbox/replay/NOTE.md`](./inbox/replay/NOTE.md)).
- **The director's rerun.** From `lab/`: `npx vitest run findings/v1/study/`. The two new applications alone: 1,651
  tests in 21 files, all green.
- **Unfinished: none.** Every pair that was started has both versions.

## The first wrong assumption of each maintainer in this half

| Maintainer                      | On          | The first wrong assumption                                                                                       | Cost    |
| ------------------------------- | ----------- | ---------------------------------------------------------------------------------------------------------------- | ------- |
| Reservations, candidate 2 first | the rival   | That a new field of the model with a value in `init` opens an old record. Then that the default takes a function | 2 tries |
| Notes, the rival first          | the rival   | That the Brief program could be copied one folder deeper byte for byte                                           | none    |
| Notes, the rival first          | candidate 2 | That a read is declared like an input, which may have an error. It did not act on it                             | none    |
| Inbox, candidate 2 first        | candidate 2 | That a new field on an old input would break an old message id. It does not                                      | none    |
| Inbox, candidate 2 first        | the rival   | That a new model key starts from `init` on an old record. Caught before a run                                    | none    |
| Inbox, the rival first          | candidate 2 | **That a read's answer is cut down to its schema.** A new stored field came out of an old question               | 1 try   |
| Outline, candidate 2 first      | both        | None shown by a run. Both nearest ones were about old saved records                                              | none    |
| Outline, the rival first        | the rival   | That a new key must be optional with a default at each use. The neater way showed only in an error message later | none    |

## What the study led to

Four probes of mine started from what the maintainers and authors wrote. Each has its guess in
[`../LOG.md`](../LOG.md) before its run.

- **A saved reply and a later version of another shape** ([`shape/`](./shape/REPORT.md), 20 tests). The open says
  nothing, and the old message id then gives an undeclared `SchemaError` for good, on both APIs.
- **The host's door is one function** ([`door/`](./door/REPORT.md), 258 tests). One door for each API serves three
  applications in place of six host files. Candidate 2 has no way to send or ask by a name known at run time.
- **What a question's schema checks** ([`reads/`](./reads/REPORT.md)). On both APIs an input's answer is cut to its
  schema or refused, and a question's answer gets out as the code made it.
- **The one lean toward candidate 2** ([`../x/lean/`](../x/lean/REPORT.md), 32 tests). A second layout change
  stacked on a first favored candidate 2 by 68 changed lines to 39. With the kernel's migration passed through the
  rival, it is 47 to 39, and the rival's one migration for the whole model avoids a mend that candidate 2 needed.

## How sharp the judge is

A probe of mine planted single faults by text in real builds and ran the judge on each
([`mutants/`](./mutants/REPORT.md), 64 tests).

| What was mutated                                              | Faults | Caught by the hidden checks | Caught by the client's script |
| ------------------------------------------------------------- | ------ | --------------------------- | ----------------------------- |
| Reservations on candidate 2, the first build                  | 12     | 12                          | 10                            |
| Reservations on the rival, the first build, the same faults   | 12     | 12, the same checks         | 10, the same ten              |
| The build inbox on candidate 2, the first build, 56 checks    | 12     | 12                          | 11                            |
| The outline on candidate 2, the first build, 37 cases         | 10     | 10                          | 10                            |
| The same after the first maintainer's change (a waiting list) | 8      | 8                           | 0, by the unchanged client    |

Five crude faults planted in the kernel under both APIs fail 46 to 252 of the one-door judge's 258 tests, and the
same number on each API. Seven faults planted in the two APIs' own layers (four in candidate 2's wiring, three in the rival's), each in a guard for a program that misbehaves, fail none of the 258: every study program is well behaved, so the study does not measure how an API treats a wrong one. A matched probe of seven bugs in one program does ([`wrong/`](./wrong/REPORT.md), 16 tests): on five the two APIs treat a wrong program the same, and on two (an announcement or a saved value that does not fit) candidate 2 refuses one caller where the rival stops the application, until 6 lines mend its layer. On the lab's kernel one failure that an input never declared stops the application for every caller on both. So the two halves of the judge do different work. The unchanged client, the primary measure, shows that a change
broke nothing old, and it cannot see a fault in the new behavior. That the new behavior is right rests on the
hidden change checks. One blind spot of both is known: a value in a form that no study program uses
([`../x/said/`](../x/said/REPORT.md)). Three applications of four were mutated, with faults that I chose.

## What this cannot tell us

- **Two models did the maintaining.** The four maintainers of the inbox and the outline ran on another model than
  the four of reservations and Notes, because the owner asked for it at 08:08 UTC. Tries compare within a run and
  within a half, not across the halves.
- **The changes are small.** Each fits in about 100 lines and was done in about 4 minutes. A change that touches
  many inputs, or one that a maintainer cannot hold in mind at once, was not tried.
- **One agent for each cell.** A trap that cost one maintainer 2 tries cost three others none. With eight runs the
  tie in tries (10 and 10) is a count, not a rate.
- **Agents, not people.** An agent reads an error message and acts on it in seconds. Both traps were cured by the
  kernel's own message at open. A person's cost for the same trap is not measured here.
- **The specs and the withheld changes of the two new applications were written by agents** that knew the lab. They
  may lean toward what the kernel does well: a lost reply, a reopen, a resend.
- **Line counts are each maintainer's own**, and blank lines, comments and moved import paths are not handled the
  same way by all.
