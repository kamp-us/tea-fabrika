# The doors to a stopped process, and the one rule that closes them

Worker `w-doors`, for question 2 of `../REPORT.md`. Code and tests are in this folder. Run from `lab/`:
`npx vitest run findings/v1/w-doors/` (12 pass) and `sh findings/v1/w-doors/suite.sh` (the kernel's own suite on the copy).

## The answer

**Yes. One catch in one place closes every door that is inside a step.** Ten doors stop the process today. All ten go
through `recordFor` in `Process.ts`, and `handle` has no catch around it, so any defect becomes `Stopped`. The rule is:
a step that cannot be kept is one `refused` record with the reason `died: ...`. Nothing else of the step is kept, the
sender gets `StepRefused`, and the next message runs. The change is **13 lines** in `handle` (`kernel.patch`), with no new
record kind: it reuses the `refusal` that `too big` already uses. So an answer from outside whose step died stays with
its request as `stuck`, and a person can `retry` it after the mend without the outside work running again.

Three doors are not inside a step, and the rule does not touch them. None of them stops a process today:
a view that dies and a payload that does not fit are defects for the caller only, and a migration that throws is
`NotOpened` with nothing written. One door no kernel rule can close: a handler that loops forever without waiting.

## Every door

"Before" is `lab/candidates/joined/kalfa`. "After" is `kernel/` here. Each row is the same walk: a good message, the bad
one, a read, a good message, a reopen with the same code, a good message. The pinned results are in
`__snapshots__/doors.test.ts.snap`.

| Door                                                                     | Before: the bad message, then the rest                                               | After: the bad message, then the rest                                                       | Test                            |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- | ------------------------------- |
| Control: a typed failure (`goodError`)                                   | `failed`, all else runs                                                              | the same                                                                                    | `doors.test.ts`                 |
| A handler dies after a write (`die`)                                     | `Stopped`. Read, next message and reopen: `Stopped`. Nothing kept                    | `refused: died`. Nothing kept. Read, next, reopen all run                                   | `doors.test.ts`                 |
| A handler waits (`wait`). This is the only "never ends" that can be seen | `Stopped`, as above                                                                  | `refused: died`                                                                             | `doors.test.ts`                 |
| An event that does not fit (`badEvent`)                                  | `Stopped`                                                                            | `refused: died`                                                                             | `doors.test.ts`                 |
| A state value that does not fit, by a handler (`badState`)               | `Stopped`                                                                            | `refused: died`                                                                             | `doors.test.ts`                 |
| A reply that does not fit (`badReply`, the door Q2 closed in the wiring) | `Stopped`                                                                            | `refused: died`                                                                             | `doors.test.ts`                 |
| A typed error that does not fit (`badError`)                             | `Stopped`                                                                            | `refused: died`                                                                             | `doors.test.ts`                 |
| A watcher dies (`trip`)                                                  | `Stopped`                                                                            | `refused: died`                                                                             | `doors.test.ts`                 |
| A watcher writes a bad value (`tripWrite`)                               | `Stopped`                                                                            | `refused: died`                                                                             | `doors.test.ts`                 |
| `onSuccess` dies (`onSuccessDies`)                                       | The sender's step was kept. Then `Stopped`. The request reads `running` with no sign | One `refused` record. The request is `stuck: died: ...` and holds its answer. All else runs | `doors.test.ts`, `cost.test.ts` |
| `onSuccess` writes a bad value (`onSuccessBadWrite`)                     | `Stopped`, as above                                                                  | `stuck: died: SchemaError...`, all else runs                                                | `doors.test.ts`                 |
| The outside gives a value that does not fit (`unfitAnswer`)              | Not a stop: the work "dies", and the request is `stuck: SchemaError...`              | the same                                                                                    | `doors.test.ts`                 |
| A step too big to keep (`big`)                                           | Not a stop: `refused: too big`                                                       | the same                                                                                    | `doors.test.ts`                 |
| A view that dies                                                         | A defect for the reader. The process runs                                            | the same                                                                                    | `doors.test.ts`                 |
| A payload that does not fit, at the front door                           | A defect for the sender. Nothing kept                                                | the same                                                                                    | `doors.test.ts`                 |
| A migration that throws                                                  | `NotOpened: could not be moved to version 1`. Nothing written. Old code opens it     | the same                                                                                    | `cost.test.ts`                  |
| A handler that loops forever without waiting                             | Not tested: it would hang the thread, and the test with it                           | The rule cannot help                                                                        | none                            |

Two things in this table were not what the brief expected. An outside answer that does not fit is already safe at the
kernel: `perform` encodes the answer before it is taken in, so the misfit shows as `stuck` with the schema error. The
"job stays `running` with no sign" of question 6 is the `onSuccess` door, and the rule closes it. And "before", a reopen
with the same code does open the process: it then stops again on the waiting message.

## The patch

- `kernel.patch`: the rule. 13 changed lines (9 added, 4 taken away), all in `handle` of `Process.ts`. One
  `catchCause` around `recordFor`, one shared helper `unkept` for `died` and `too big`, one `logWarning`.
- `replay.patch`: the replay of experiment 4, on top of the rule. 22 added lines.
- `kernel/` is the copy with both. It compiles under `lab/findings/v1/tsconfig.json`, so this folder has no
  `tsconfig.json` of its own. `npx tsc --noEmit -p findings/v1` is clean.

**The kernel's own suite on the copy: 153 pass, 2 fail, 2 skipped.** On the kernel as it is: 155 pass, 2 skipped. The two
that change both pin the old stop, and nothing else moved:

1. `breaks/record.test.ts`, "C2 CLOSED: a saved answer that new code cannot read stops the start". It waits for
   `ended` to be `Stopped` after `onSuccess` dies. Under the rule the process does not end, so the test times out. Its
   later half (the answer is kept, the work ran once) is what `cost.test.ts` shows by `retry`.
2. `breaks/component.test.ts`, "M1, M2 CLOSED: a change in place throws". The step still dies with `not extensible`. But
   the test then deletes the last inbox entry by hand, "given up by hand", because before the rule that message waited
   forever. Under the rule the message has a record, so the delete leaves a record with no message, and the next
   message at that place gets the old refusal. The hand step is no longer needed.

## A watcher's death: the same refused message

I chose the same refused message, not the watcher set aside. A watcher is a guard: a budget, a permission. Set aside,
the kernel would keep a step that the guard never judged, and a bug in a guard would turn it off without a word. Refused,
a broken guard fails closed. The cost is that a broken watcher refuses every message until it is mended, which is the
cost of the whole rule (next section), and the count by reason shows it. What I did not build: the reason does not name
which watcher died.

## What the rule costs

A bug that fails every message was an outage: `ended` fired `Stopped` on the first message, and a host that watches
`ended` saw it at once. After the rule the same bug refuses every message, reads still work, and `ended` never fires.
The smallest case is in `cost.test.ts`: five messages, five `refused` records, `stopped()` is false.

What a host needs is a count of refused messages by reason. The cheapest one needs no kernel line, because every refusal
is already a record in the steps stream: `refusedByReason` in `kit.ts` (9 lines) reads the stream and counts. It reads
`{}` for a healthy process and `{ "died: Error: a bug in every step": 5 }` for the bug. The patch also logs one warning
for each dead step. I am fairly sure a count is enough for a person. I am less sure it is enough for a machine: a host
that wants to page somebody needs a threshold ("N died in a row"), and that policy is the host's, not the kernel's.

The senders are not left in the dark either: each one gets `StepRefused` with the reason, where before each got `Stopped`.

## Replay

**Not under the old id.** The old id already gave an answer, and "the same id gives the same answer" breaks the moment
it gives another. The safe form is a new message that names the old one. `process.replay(place)` takes the place of a
message whose record is `refused` with `died:` and runs its input again at a new place. Three things keep it safe. It
is allowed only for a dead step, of which nothing was kept, so nothing runs twice. Its message id is `replay:<place>`,
so asking twice gives the first replay's record and runs nothing. And a replay that died too is replayed by its own
place, so the chain goes on one link at a time. The old id answers `refused` for good. `cost.test.ts` shows all of it:
a replay before the mend dies, the same place again runs nothing, the replay's place runs the input once, a kept message
gives `nothing to replay`.

## What this cannot tell us

- **A handler that loops without waiting.** It holds the thread. No test here, and no rule in the kernel.
- **Doors outside `recordFor`.** `handle` still dies if the refusal itself cannot be appended, and `life` still stops
  when the store stays away past `patience`. I read these and did not test them. A request whose saved payload today's
  code cannot read is caught at open (`NotOpened`), which I also did not test.
- **Whether "refused" is the right word.** I reused the kind so the patch stays small. A sender cannot tell "a guard said
  no" from "the code has a bug" except by the `died:` start of the reason. A kind of its own would be cleaner, and costs
  a change to `Store.Record` and to every reader of it.
- **Connections.** A message that came over a `Connection` and died is refused like any other. I did not test what the
  sending process sees.
- **The replay under load.** One process, one copy, a few messages. Not tested: a take-over between the replay's accept
  and its step, or a store that is away while the replay reads the old message (it would be refused as `died:`).
- **The wiring of question 2.** With this rule the `Unanswerable` guard in `../../author/kalfa.ts` is not needed for
  `refuse`. I did not take it out and run the author's suite without it.
- **Timing.** The command rows wait a fixed 400 ms, not for a signal. They passed three runs in a row here.
