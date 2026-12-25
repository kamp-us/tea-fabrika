# The build inbox client

**The answer first.** The script has 40 moves. It passes on my own small implementation, passes when the program is
swapped at every one of the 41 cut points, and stops at the named move on each of three broken copies. Every
expected reply follows from [`../SPEC.md`](../SPEC.md) alone. Three details of the spec are open, and the client
does not pin two of them.

## What is here

- [`script.ts`](./script.ts): the 40 moves as data. Each move carries `rests`, the sentence of the spec it rests
  on, and `open` where the spec leaves a detail open.
- [`run.ts`](./run.ts): `play(open)` and `playAcross(before, after, at)`. It imports the port and the script, and no
  implementation. Moves are counted from 1 in the outcome. `at` is the count of moves played on `before`.
- [`mine.ts`](./mine.ts): my own implementation, one JSON file in the folder, with three faults that can be planted.
- [`client.test.ts`](./client.test.ts): the checks.

## What the script covers

A day for Ada, Ben and Cem, and the runner. 40 moves: 27 new sends, 5 resends, 3 reopens, 4 reads, 1 events.

- **Every input**, with its `ok`: `ask`, `result`, `take`, `snooze`, `close`.
- **Every declared failure, on every input that has it** (14): `Known`; `Unknown`, `Closed`, `Settled` on `result`;
  `Unknown`, `Closed`, `Waiting`, `Taken` on `take`; `Unknown`, `Closed`, `Waiting`, `NotYours`, `BadTime` on
  `snooze`; `Unknown`, `NotYours` on `close`.
- **Every "ok again" rule**: the runner answers twice (move 11), take again (22), close a closed build by another
  person (30), snooze with the same `until` (14).
- **Every question**: `waiting` (4, with a sort that tells code unit order from a dictionary order), `inbox` (16,
  hidden by a snooze), `mine` (25, shown when `now` equals `until`), `build` (28, a closed build).
- **Every announcement**, in one exact list at the end (40): 2 `asked`, 1 `finished`, 2 `snoozed`, 1 `taken`,
  2 `closed`. The list also shows that no failed input and no "ok again" input announced anything.
- **The races**: Ada and Ben take the same ready build (17, 18). A close before the result (29, 31). A result
  before the close (10, 27).
- **Reopens** at 8, 19 and 37. **Resends** at 9, 20, 21, 38, 39, all after a reopen. One is a failure that was
  first given before the reopen (20). One is an `ask` whose build has since been closed (39): only a program that
  kept the first reply can answer it `ok`.
- A result that comes after a reopen (10).

## Controls

| Broken copy        | Fault                                   | First move that fails |
| ------------------ | --------------------------------------- | --------------------- |
| `sorts-by-locale`  | names sorted by `localeCompare`         | 4                     |
| `forgets-replies`  | the first replies are lost on each open | 9                     |
| `snooze-ends-late` | snoozed when `until` is `now` or more   | 25                    |

Run from `lab/`: `npx vitest run findings/v1/study/inbox/client/` gave 7 tests passed.
`npx tsc --noEmit -p findings/v1` reports nothing in this folder. It reports two errors in `findings/v1/x/ids/Things.ts`,
which was there before and is not mine to change.

## The details the spec leaves open

1. **The `outcome` in `Settled`.** The spec says "`Settled` with `{ outcome }` when it has the other outcome
   already". It does not say if that is the outcome the build has or the one that was sent. Move 12 compares only
   the name `Settled`. Not pinned.
2. **The order of fields** in a reply or an announcement. The runner compares by field name, not by order. A field
   that is `undefined` counts as absent, so `{ tag, data: undefined }` passes as "no `data`". Not pinned.
3. **"A close clears it."** I read "it" as the snooze, so `until` is `null` on a closed build (move 28). The line
   on closed builds lists `who`, `outcome` and `by` as kept and leaves `until` out, which fits this reading. This
   one IS pinned. It is the expectation I am least sure of.

Places I stayed away from, because the spec does not decide them:

- Closing a closed build that someone else took: the table says `NotYours`, the text says `ok` "whoever sends it".
- If a take clears a snooze that was set while the build was `ready`. Move 24 passes either way.
- A message id sent again with a different input or payload.
- A question with an unknown name, or with a missing argument. The port says a refused question gives `failed`,
  but the spec names no failure for one.
- `BadTime` for a fraction or a value that is not a number. The script uses `-1`, which survives JSON.
- Two sends at the same moment. The moves run one after another, so the first taker wins.
- `build` for a name that was never asked (`null`). It is in the spec, but the limit of 40 moves left no room.

## Where a second implementation could force a client to change

- **`until` after a close** (move 28). A program that keeps the last snooze fails there. Most likely point.
- **A failure with no fields** (moves 5, 6, 31, 32, 33). A program that sends `data: {}` or `data: null` for
  `Waiting` or `Closed` fails. `data: undefined` or no `data` passes.
- **The order of the checks.** Move 33 needs `Closed` before `Waiting` on a build closed while waiting.
  Move 32 needs `Closed` before `Taken`.
- **Extra fields.** Replies are compared whole, so a `build` reply with a seventh field, or an announcement
  with a time stamp or a message id, fails.
- **`who` in a repeated `ok`.** Moves 14 and 30 expect the plain `ok` when a different person repeats a snooze
  or a close.
- **The resent `ask` after a reopen** (moves 9, 39). A program that answers a resend by running the input again
  says `Known`. A resent failure (20, 38) passes even on such a program, so those two prove less.
- **`by` in `closed`** is the first closer (Cem for `Web-9`), not the second.

## What this cannot tell us

It cannot show that the two real builds pass: I saw neither. It cannot show true concurrency. It checks the
record across a change only as far as the later moves read it back, so a field that no later move reads could be
lost unseen. One day of 40 moves is one path: it says nothing about other orders of the same inputs.

## Notes

- Branch: `claude/study-inbox-client`. Commit: the one that adds this file (see `git log -1` on the branch).
- Count of moves: 40.
- Open details: the `outcome` in `Settled` (not pinned), the order of fields (not pinned), `until` after a close
  (pinned as `null`).
