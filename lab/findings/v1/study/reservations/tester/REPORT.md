# Tester report: room reservations

**The answer first.** 23 checks: 13 of the starting behavior (`startChecks`) and 10 of the withheld change
(`changeChecks`). Both pass on the known-good controls. 7 planted faults, 7 caught, 0 not caught. `controls.test.ts`
is green with 43 tests: 13 start checks on `good`, the same 13 on `goodChanged`, 10 change checks on `good` then
`goodChanged`, and 7 control tests. `npx tsc --noEmit -p findings/v1` is clean.

Run from `lab/`: `npx vitest run findings/v1/study/reservations/tester/`.

## Which check catches which fault

Each wrong control is the good one with one fault, switched on in [`good.ts`](./good.ts) and listed in
[`wrong.ts`](./wrong.ts). The named check is the one `controls.test.ts` asserts. The count is how many checks fail in all.

| Fault                                      | Version | The check that must fail                                                                         | Checks failing |
| ------------------------------------------ | ------- | ------------------------------------------------------------------------------------------------ | -------------- |
| a replayed message id runs again           | start   | the same message id sent again gives the first reply and nothing new                             | 2 of 13        |
| `reopen` loses the announcements           | start   | holds, questions and the announcements survive reopen, and work goes on after it                 | 3 of 13        |
| two claims at once both win                | start   | the last free hour, both at the same moment: one ok, one Taken, one claimed, also after reopen   | 1 of 13        |
| a failed claim announces `claimed`         | start   | a claim on a held slot is Taken with the holder, and changes nothing                             | 5 of 13        |
| the second cancel promotes a second person | changed | the winner cancels twice under a new id: NotYours with the new holder, and one promotion only    | 1 of 10        |
| `reopen` loses the announcements           | changed | the line, the promotion and the replies of wait survive reopen                                   | 4 of 10        |
| a replayed message id runs again           | changed | a message id answered by the old version gives its first reply from the new one, and nothing new | 2 of 10        |

Two faults are caught by one check only (two at once, second cancel). If that one check is dropped, the fault passes.

## Details the spec leaves open, and not checked

- Extra fields. `ok` values, failure data and announcement data are matched on the named fields only. More fields pass.
  Question results (`holder`, `free`, `waiting`, an empty `mine`) are compared exactly.
- The data of `NotHeld`, `Free` and `Yours`. Only the tag is checked.
- Which failure wins when two apply, such as a closed hour on a held slot. Not checked.
- How room names sort in `mine` beyond plain lowercase words. The checks use `ash` and `oak` only.
- A known message id sent again with a different input or payload. The checks always resend the same payload.
- An input or question the program does not know, a bad payload (missing field, hour as text), an empty name.
- `Closed` for `cancel`, `wait`, or the questions on an hour outside 8 to 17.
- Whether a replayed `wait` gives its first position or the current one after the line moved. Not checked.
- Whether the promoted person leaves their line on other slots, and whether a holder who waits elsewhere keeps both.
- What the old version answers to `wait`. The change checks send `wait` only to the new version.
- The order of the two replies in the same-moment case. Either person may win. Only "one `ok`, one `Taken`" is checked.
- Timing, and several programs open on one folder at once.

## Choices made, since no questions were allowed

- The wrong controls are not text copies. They are the good code with one switch each, so each differs in one place.
- The checks are exported as lists (`startList`, `changeList`) beside `startChecks` and `changeChecks`, so the controls
  can run one check body against a wrong implementation and see it reject.
- Every change check makes its history on `before`, closes, and opens the same folder with `after`.
- The `Closed` check uses 7, 18 and 9.5, and checks that 8 and 17 are open.

## What this cannot tell us

- The checks were only ever run on the plain controls here. They have not met either author's implementation, so a
  check may still lean on a detail of the good control that I did not see as open.
- The same-moment check sends two calls in one tick of one process. It cannot show a race between two processes.
- Seven faults is a small sample. A fault of a kind not planted (for example, a line that loses its order on `reopen`
  with three or more people) is covered only as far as the listed checks go.
