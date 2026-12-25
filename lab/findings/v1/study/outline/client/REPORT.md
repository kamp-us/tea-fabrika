# The outline client: report

**The answer first.** The client is 40 moves in [`script.ts`](./script.ts): one day of three people (Mina, Tarik,
Selin) planning a trip in one outline. It passes on my own small implementation, it passes when the program is
closed and opened again on the same folder before every one of the 40 moves, and three planted faults each fail at
the move named below. It was never run on either author's program, so it is not yet known to pass there.

## What the script holds

| Kind     | Count | Notes                                                                  |
| -------- | ----- | ---------------------------------------------------------------------- |
| `send`   | 22    | 13 that work, 9 declared failures                                      |
| `read`   | 6     | `item` (found, and `null`), `children`, `path`, `outline` (twice)      |
| `events` | 2     | once at midday, once at the end after a reopen                         |
| `reopen` | 3     | at moves 8, 24 and 35                                                  |
| `resend` | 6     | at moves 9, 25, 26, 29, 36 and 37. All come after a reopen             |
| `race`   | 1     | move 34: two people move two top-level items under each other, at once |

Covered, each with the sentence of the spec beside the move:

- **Inputs:** `add` (top level, under an item, text kept with its spaces), `move` (to another parent, inside the
  same parent, to the place it already has, the spec's own `1, 2, 3` example at the top level), `indent`, `remove`
  (with everything below).
- **Declared failures:** `Empty`; `NoItem` on `add` (the parent), on `move` (the item, then the parent), on
  `indent` and on `remove`; `Cycle` (a parent moved under an item below it, and the race); `NoPlace` with `most`
  not counting the moved item; `NoSiblingAbove`. Two moves rest on the order of the checks: `Empty` before
  `NoItem` (move 3) and `Cycle` before `NoPlace` (move 18).
- **Questions:** all four, and `item` for an id that is gone.
- **Announcements:** `added`, `moved` (from `move` and from `indent`) and `removed`, in order. The list also shows
  that failed inputs and the move to the same place announced nothing.
- **Always:** a resend of an `add`, of a `move` to the same place, of a failure, of a `remove`, of a racer, and of
  an `add` whose item was removed since. Ids are not used twice after a remove and a reopen (move 31).

`resend` compares with the reply that came the first time, so it also works for the race, whose winner is open.

## The run and its controls

`run.ts` exports `play`, `playAcross`, and `report` (the differing moves as text). It imports the port and the
script only. A call that throws is recorded as `{ threw }` and counts as a difference.

From `lab/`: `npx vitest run findings/v1/study/outline/client/` gave 6 tests passed. The three broken copies of
`mine`:

| Planted fault                          | First move that differs                 |
| -------------------------------------- | --------------------------------------- |
| uses an id again after a remove        | 31, Mina adds the map and must get id 6 |
| forgets its replies on `reopen`        | 9, Mina resends her add                 |
| announces a `move` to the place it had | 23, the events at midday                |

`npx tsc --noEmit -p findings/v1` reports 2 errors, both in `findings/v1/x/ids/Things.ts`, a file I did not
write or touch. None is in this folder.

## Details the spec leaves open

1. **The fields of `Empty`.** The table gives none. The script compares only the tag (move 3).
2. **Whether a failed `add` uses up an id.** I pinned that it does not (move 5 gets id 4 after two failed adds).
   It rests on "a failed input changes nothing" and "count up from 1". A program that skips ids fails here.
3. **Who wins the race.** Open by design. Move 34 takes either pair, and moves 38 and 39 take either world.
4. **Extra fields in a reply.** The spec lists fields and does not say "and no others". I compare exactly: an
   extra field is a difference. The order of the keys does not count.
5. **A message id sent again with a different input or payload.** Not said. The script never does it.
6. **An unknown input or question, or a payload of the wrong shape.** Not said. Not in the script.
7. **`NoPlace` for an `at` that is not a whole number.** The spec says it fails, and what `at` to echo then is
   only implied. I left that case out. The script has `NoPlace` for a whole number that is too big.
8. **Whether `reopen` between the two sends of a race matters.** Not tested. The race runs on one open program.
9. **Whether `events` data may hold more than the named fields.** Same as 4: compared exactly.

## Where a second implementation could force this client to change

- **A failure's fields.** `NoItem { id }` on `move` when the parent is missing: the spec says "the id that is
  missing", and the script wants `{ id: 88 }` (move 17). A program that reports the moved item's id, or adds
  `under`, fails. The same holds for extra fields on `Cycle` or `NoPlace`.
- **`Empty` with fields.** Safe: only the tag is compared.
- **The order of the checks.** A program that checks the place before the loop gives `NoPlace` at move 18.
- **Ids after failed adds.** See open detail 2. This is the place I am least sure the two programs agree.
- **The record of replies.** A program that keeps replies only in memory, or only for inputs that worked, fails at
  move 9 or 26. A program that plays an `add` again when its item is gone fails at move 29.
- **Announcements from `indent`.** The spec says `moved`. A program that announces `indented` fails at move 23.
- **`moved` for a move to the same place**, or for the children of a moved item: fails at move 23 or 39.
- **The race.** Two sends go out in one tick with `Promise.all`. A program that handles one message at a time will
  always let the first one win, so this client cannot show a real race there. It only shows that one wins, one
  gets `Cycle`, and the saved tree and announcements agree with the winner.
- **A change of program at a move (`playAcross`).** The runner keeps the first replies itself and expects them
  again from the new program. A changed program that cannot read the old record of replies fails at the next
  resend, not at the change.

## What this cannot tell us

It cannot say whether either author's program passes: I saw neither. `mine` and the script come from one reading
of the spec, so a mistake in that reading would pass here unseen. The day is one path, not every case: `path` and
`children` for a missing item, `NoPlace` below zero, and `indent` of an item with children are not in it.

## The end state

- Branch: `claude/study-outline-client`
- Commit: the one that adds this folder (its hash is in the final message of the session and in `git log`)
- Count of moves: 40
- Open details: the 9 listed above. The ones that shaped the script are 1 (the fields of `Empty`), 2 (ids after a
  failed add), 3 (the winner of the race) and 4 (extra fields).
