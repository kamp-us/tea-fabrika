# How sharp is the study's judge?

**Sharper than I guessed, for faults in what a program does. Of 12 single faults planted in candidate 2's
reservations program, the 13 hidden start checks catch all 12, and the client's script catches 10. None gets past
both. The judge's known blind spot is elsewhere: values in a form that no study program uses.** 14 tests. From
`lab/`: `npx vitest run findings/v1/study/mutants/`.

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

**What it means for the study.** "All sixteen changed versions pass" is worth more than I had assumed, for faults of
this kind in the starting behavior. It says nothing new about the change checks, which I did not mutate.

**What this cannot tell us.**

- One application of four, one API, the starting behavior alone. The change checks, the other three testers and
  the rival's builds were not mutated.
- The 12 faults are mine, written while I could read the checks' names. A fault I did not think of is not counted.
- Every fault is in the program's own code. A fault in the kernel, in the wiring or in the door is another kind,
  and the one known miss is of that kind.
