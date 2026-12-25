# The matched study and the three futures: results

25 December 2026, 07:09 to 07:20 UTC. The controls are in [`README.md`](./README.md), written and pushed before any
of these workers started. 16 child sessions: 10 for two matched applications, 6 for three futures. The director ran
every check again after the merge. These are agent trials, not a study of people, and not an API vote.

## The answer

**Both applications came out as ties on the primary measure. On both APIs the unchanged public client still works
across the withheld change, every check of the change passes, and all of it survives a reopen.** The first builds
tied too: all four passed every hidden check with no help. The engineering chief's prediction, fixed first, was that
the simpler author API helps on the first build and loses its advantage when someone else changes the program.
Neither half showed in these two pairs. How sure: sure of the four outcomes, since each is a run I repeated. Not sure
that a tie here means a tie on a harder change: both changes fit in about fifty lines.

## The pairs

|                                                                                          | Candidate 2                                                                                                                                                      | The rival                                                                                                       |
| ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| **Reservations, first build**                                                            | 13 of 13 hidden checks, the client's 40 moves whole. 2 tries: one compile error, in the port adapter. Program 91 lines                                           | 13 of 13, 40 moves whole. 1 try. Program about 85 lines                                                         |
| **Reservations, the change** (a waiting list, the winner cancels twice, one promotion)   | Client works at all 40 switch points. 10 of 10 change checks, 13 of 13 start checks on the new version. **1 try.** +44, -6 lines. Two names added in the adapter | Client works at all 40 switch points. 10 of 10, 13 of 13. **1 try.** +51, -6 lines. Nothing outside the program |
| **Notes with a brief, first build**                                                      | 12 of 12 hidden checks, the client's 38 moves whole. 2 tries. 212 lines                                                                                          | 12 of 12, 38 moves whole. 2 tries. 191 lines                                                                    |
| **Notes with a brief, the change** (storage swapped after a lost reply, Brief untouched) | Client works at 8 swap points. 16 of 16 change checks, 12 of 12 start checks. Brief untouched. **2 tries.** +49, -11 lines                                       | Client works at 8 swap points. 16 of 16, 12 of 12. Brief untouched. **1 try.** +56, -12 lines                   |

- **A count corrected.** I first wrote 41 moves and 41 switch points for reservations. The script has 40 moves. The
  maintainers ran 41 rounds, with the switch before move 0 to 40, and in the last round the loop ends before the
  switch, so that round is the first version alone. That leaves 40 real switches, one of them on an empty folder.
  The engineering chief caught this. The Notes rounds (8 points, all below its 38 moves) all switch.
- **Order:** the reservations maintainer changed the rival first, the Notes maintainer candidate 2 first, by the draw.
  Each says the second version was easier because of the first, by an amount it cannot measure. So "1 try against 2"
  on Notes is not a merit of the rival: the failed try was on the version done first.
- **Checks can fail:** the reservations tester planted 7 faults and its checks caught 7. The Notes tester planted 5
  and caught 5. Each client author's script failed on its three broken copies.
- **The director's rerun:** [`reservations/first.test.ts`](./reservations/first.test.ts) 28 of 28,
  [`notes/first.test.ts`](./notes/first.test.ts) 26 of 26, `reservations/maintainer/` 48 of 48,
  `notes/maintainer/` 72 of 72. From `lab/`: `npx vitest run findings/v1/study/`.
- **Unfinished pairs:** none of the two. Build inbox and outline were not started, for want of session slots.
  They were built and changed in the second window, with a second maintainer in the other order for each of
  these two: [`RESULTS2.md`](./RESULTS2.md).
- **A second maintainer in the other order** was started at 07:28 UTC for Notes and gave no result: it judged its
  time too short and changed nothing. So the order's bias is named and not measured.

## The first wrong assumption of each stranger

| Who                      | On                    | The first wrong assumption                                                                                                                                                            |
| ------------------------ | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Author, Notes            | both APIs, each alone | That the same message id may be sent again with other content. The kernel calls it a defect. Both put the notebook's notes into Brief's payload, and both first attempts failed on it |
| Author, reservations     | candidate 2           | None in the program. One type error in the adapter                                                                                                                                    |
| Author, reservations     | the rival             | None. It compiled and passed the first time                                                                                                                                           |
| Maintainer, reservations | the rival             | That a new key in the one model needs a migration hook. It found none and made the key optional. Never proven wrong by a run                                                          |
| Maintainer, Notes        | candidate 2           | **That a read can fail with a declared error.** The contract takes `error:` on a read, and the code may not fail. Only the compiler says so                                           |

## What the pairs show about the two APIs

- **The same wall on both, found by four strangers:** neither API lets one program listen to another. Both Notes
  authors put that in the host, [`notes/c2/open.ts`](./notes/c2/open.ts) and
  [`notes/rival/open.ts`](./notes/rival/open.ts). A worker outside the study built the missing piece on candidate 2
  ([`../w-talk/`](../w-talk/REPORT.md)).
- **Why both changes were small:** the replies to message ids and the announcements belong to the kernel, not to the
  program's state. So the lost reply, "exactly two `saved`" and "nothing twice" needed no code on either API. This is
  the kernel's merit and both APIs share it.
- **Where they differ, in the maintainers' words.** The rival is easier to get right: a step is one returned value,
  so "one promotion for each cancel" and "`freed` then `promoted`" can be read off the code. Candidate 2 is easier on
  the saved record: a new state with its own default sits beside the old one, where the rival made the maintainer
  look for how an old record meets a new key.
- **A feature that exists and was not found:** the Notes maintainer wrote that neither API can move a saved state to
  a new layout, and kept the old layout readable by hand. Candidate 2's kernel has `renamedFrom` and `migrations`. A
  stranger with the examples open did not find them.
- **A read that fails** is missing on both, and it is the one place the Notes change leaked out of the notebook:
  the notebook answers `null` and the host makes `NoNote`.

The smallest code pair, the promotion inside `cancel`, is in
[`reservations/maintainer/REPORT.md`](./reservations/maintainer/REPORT.md#side-by-side). The storage swap is in
[`notes/maintainer/REPORT.md`](./notes/maintainer/REPORT.md#side-by-side).

**One assumption the maintainer left untested, tried by the director.** On the rival the maintainer made the new key
optional and never tried a plain required key. With a required key, a new record works, and a record saved before
the change is refused at open, before any step, with the mend in the message: "Missing key at [\"waits\"]. A new
field? Give it a default with Schema.withDecodingDefault". Nothing is written, and the old version still opens the
folder. So the caution was needed and the kernel says so loudly
([`reservations/probe/`](./reservations/probe/required.test.ts), 3 tests).

**The feature the maintainer did not find, tried by the director.** The same Notes change on candidate 2 with one
state and the kernel's own migration, `migrations: { 1: State.migration(List, to) }`, passes the same 36 checks on
the first run. A migration that drops the old notes fails 11 of the 36, so the checks see it. It is not shorter, 82
lines against 81. It buys one state in place of two, no `null` case and no old list left in the record. **The rival
has no door to it:** its `Machine.make` keeps the model in one kernel state and passes no migration through. So here
is one difference between the two APIs that the tie hides, and it is in candidate 2's favor only for an author who
finds it ([`notes/maintainer/probe/`](./notes/maintainer/probe/notebook.ts)).

**Going back, tried by the director.** The client plays on the changed version, then the first version opens the
folder. In all five builds the result is one of two: it works whole, or the open is refused by name with nothing
written. Nothing is lost without a word. Candidate 2 closes the way back as soon as a step of the new code reads its new
state and writes another (reservations: fine after 8 moves, refused after 20, with no new feature used). After a
read through the port the first version still opens, as a late probe showed
([`late/q2-example`](../late/q2-example/NOTE.md), [`late/q2-counter`](../late/q2-counter/NOTE.md)). The rival closes it only once
the new feature is used (fine after 20 moves, refused with one person in line). All three Notes builds are refused
from the first move ([`back/`](./back/back.test.ts), 7 tests). Neither API has a way back that works.

**What would prove the tie wrong:** a change that must rewrite or drop old saved data, a change to a library the
program uses, or the same two changes by a second maintainer in the other order with a different result.

## The three futures

Exploratory, and apart from the pairs above. Each skeptic committed its test alone, first
(`moment/skeptic/TEST-FIRST.md`, `two-futures/skeptic/TEST-FIRST.md`, `teach/skeptic/TEST-FIRST.md`).

**By each skeptic's published rule, none of the three beat its plain control.** My first reading called the second
one "beaten in part". The engineering chief checked all three against the rules and the scorers, and corrected
that reading. The table is the corrected one. I repeated the engineering chief's scorer run for teaching and got the same five numbers
([`director.test.ts`](./futures/teach/director.test.ts)). I repeated the run for the moment too: right, right, honest miss, right on both sides
([`director.test.ts`](./futures/moment/director.test.ts)). The three cases outside the scores I did not build.

| Future                                                                                                                                     | The builder's demonstration                                                                                                                                        | The plain control                                                                                                                            | By the skeptic's test                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **The exact moment of a decision** ([builder](./futures/moment/builder/REPORT.md), [skeptic](./futures/moment/skeptic/REPORT.md))          | A handle that quotes the line with its neighbors: 43 of 45 right by the builder's count, 2 honest misses where the line appears twice. By position alone: 15 of 45 | A written note with a revision number, a paragraph number and the quoted words: 21 of 24 by the skeptic's count. With find in page: 23 of 24 | **A tie with search.** The two reports count over different sets, so 43 of 45 and 23 of 24 cannot be compared. The engineering chief ran both on the four "where is it now" cases: a tie, with the honest miss at revision 8 on both                        |
| **Two futures of a live program** ([builder](./futures/two-futures/builder/REPORT.md), [skeptic](./futures/two-futures/skeptic/REPORT.md)) | A preview is a copy of the saved folder with the proposed code. Adoption plays the preview's messages again on the original. The third person's edits survive      | Best of three: the proposal's code on the original and the pin done again, 10 steps by hand                                                  | **Not beaten.** The published rule says a preview is no better if the recorder sees 1 or more real requests, and it saw 1. Keeping the third person's edits is useful apart from the score. The 10 hand steps are the control's cost, not a measured saving |
| **Teach a move by doing it once** ([builder](./futures/teach/builder/REPORT.md), [skeptic](./futures/teach/skeptic/REPORT.md))             | Four ways to replay. By the skeptic's own scorer, as the engineering chief ran it, the penalties are 15, 19, 6 and 3. The second way lost an item                  | One line, `move "book the room" from "inbox" to "today"`: penalty 3                                                                          | **A tie, for the best way to replay.** It gives the same list as the command on all six cases, with the three right refusals. The builder's own counts (3 of 6, 3 of 6, 2 of 6) differ because it used other rules for a section that is doubled or renamed |

**Three cases outside the scores, from the engineering chief's runs.**

- Teaching: leave the task in inbox and put a second task with the same words last in today. The taught move says
  "already done", the text command moves the inbox task. No rule says which is right.
- The moment: reword the first line at revision 8 and keep the copy in the appendix. The pointer now picks the copy,
  and is sure of it. The W3C text says to treat every surviving match as a match and not to pick one.
- The moment: the control's answer to "what is still open" is written into it by hand.

**What each needs from Program v1.**

- The moment: the saved record of steps with their message ids is already "the exact moment". The pointer into the
  text adds little to it.
- Two futures: outside work must be named in the program so that a preview can run it against a stand-in. And an id
  the program hands out must not clash between a preview and the original. Candidate 2 has neither.
- Teaching: nothing. Typed inputs that name things by meaning are the mechanism.

**Sources.** The builders were asked for a primary source. Two could not fetch theirs: this environment's network
rules refused `www.w3.org`, `www.gnu.org` and `acypher.com`. Both say so and mark their account of the old system as
from memory and not checked. The third read Git's own manual page for `git worktree` from Git's repository. The
engineering chief has since read the Emacs manual on recording and repeating keys, and the W3C section on the text
quote selector, and confirms what is used here.

## What this cannot tell us

- Scripted agents on small programs. Nothing about what people prefer, or about a program of real size.
- One maintainer for each application, one order each. The order's bias is named and not measured.
- The Notes pair is not an independent build: both APIs ship a Notes example.
- The director wrote the port and both specs, having built both APIs.
- All roles ran on one model at its default effort. The time each took was 3 to 5 minutes by the clock.
- The futures' inputs are tiny and written by the director. No paragraph is ever reworded in the first one.
