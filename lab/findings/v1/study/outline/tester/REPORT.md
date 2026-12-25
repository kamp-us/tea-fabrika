# Outline: the tester's report

**The answer first.** There are 56 checks: 37 of the starting behavior and 19 of the withheld change. The change
checks also run all 37 start checks on the changed version, so `changeChecks` declares 56 tests. Both good controls
pass every check. All 10 planted faults are caught. No planted fault went uncaught.

Run from `lab/`: `npx vitest run findings/v1/study/outline/tester/` gives 105 tests, all green (37 start, 56
change, 12 about the wrong controls).

## The files

- `checks.ts`: `startChecks(name, open)` and `changeChecks(name, before, after)`. The checks are also exported as
  the lists `startCases` and `changeCases`, so that a control can run one body and see it fail.
- `core.ts`: the engine of the controls, plain TypeScript, no library, one JSON file (`outline.json`) in the folder.
- `good.ts`, `goodChanged.ts`: the known-good controls, before and after the change.
- `wrong.ts`: ten wrong controls, one planted fault each.
- `controls.test.ts`: runs the good ones through every check, and for each wrong one runs every check body and
  expects the named check among the ones that fail. It prints the whole list of failing checks for each fault.

## Which check catches which fault

The named check is the one `controls.test.ts` requires. The count is how many checks fail in all.

| Fault (in the starting behavior)                             | Caught by                                                                            | Checks that fail |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------ | ---------------- |
| `replayRunsAgain`: a message id sent again runs again        | replay: an add sent again gives the first reply and adds nothing                     | 6                |
| `reopenLosesEvents`: `reopen` loses the announcements        | reopen: items, places, order and the announcements survive                           | 7                |
| `raceTwoWinners`: `move` never answers `Cycle`               | the loop race at the same moment: one ok, one Cycle, no loop, also after reopen      | 7                |
| `failedAddBurnsId`: an `add` that fails still uses up an id  | a failed input changes nothing and announces nothing                                 | 2                |
| `sameMoveAnnounces`: a move to the same place says `moved`   | move: to the place the item already has is ok, changes nothing and announces nothing | 1                |
| `reopenReusesIds`: after `reopen` a removed id is handed out | reopen: the next id survives, also after a remove of the newest item                 | 2                |

| Fault (in the changed version, good one before it)         | Caught by                                                                                        | Checks that fail |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ---------------- |
| `restoreAnnouncedTwice`: a restore says `restored` twice   | restored is announced once for each restore that worked, with the ids rising                     | 4                |
| `restoreAlwaysTop`: a restore always goes last at the top  | restore: the branch comes back with the same ids, texts and order, at the place it had           | 8                |
| `restoreKeepsListed`: a restored item stays restorable     | removed: the ids that can be restored now, oldest remove first, and an item leaves when restored | 8                |
| `replayRunsAgain`: the changed version runs a replay again | the same message id gives its first reply across the change, and after reopen                    | 3                |

Two faults hang on few checks: `sameMoveAnnounces` on one and `failedAddBurnsId` on two. They are caught, but a
slip in those checks would let them through.

## What the checks cover

Start: a normal case for `add`, `move` (same parent, other parent, top level, same place), `indent`, `remove`; for
`item`, `children`, `path`, `outline`; for `added`, `moved`, `removed`. Every declared failure, with its data and
the order of the table. A failed input changes nothing, also after `reopen`. Replay of each input, of a failed
input, when the world has moved on, and after `reopen`. Items, places, order, next id and announcements after
`reopen`. The loop race in both orders and with `Promise.all`. Three more same-moment cases: two adds, one message
id twice, two removes of one item.

Change: each point of the change (restore and its place, both failures, `restored`, the `removed` question,
nothing old changes, a branch from before the change is gone), the six steps of "the middle of it", what was saved
before is there after, each kind of reply (4 ok, 4 failed) answered by the old version and sent again to the new
one, and all of it after `reopen`. Two restores of one branch at the same moment.

## Choices I made, and why

- **Faults are switches, not copied files.** The brief asks for copies of the good one. `wrong.ts` builds each wrong
  control from the same engine with one fault turned on. It is the same thing with less text, and each fault is one
  line in `core.ts`.
- **Extra fields pass.** An `ok` value or a failure's `data` may hold more fields than the spec names. Replies that
  the spec gives whole (`{ removed }`, `null`, `[]`, a path) are compared exactly.
- **A replayed reply must equal the first one exactly.** That is the spec's own rule.
- **A replay is also held for failed replies.** A failed input sent again under its id must give the same failure,
  even when it would work now. The spec says "the first reply" and does not except failures.
- **One message id sent twice at the same moment** must give one reply and one item. The spec does not name this
  race. I read it as covered by "the same message id sent again". If an author fails only this check, look at it
  by hand before counting it.
- **Two removes, or two restores, of one item at the same moment:** one works and the other gets `NoItem`. This
  follows from the tables, since any order of the two gives that.

## Details the spec leaves open, not checked

- The `data` of `Empty`.
- An input or question name the program does not know, and a payload of the wrong shape (a text that is not a
  string, an id that is not a number, a missing field). Only `at` not being a whole number is declared.
- The same message id sent again with a different input or payload.
- Whether `children` treats `under` missing the same as `null`.
- Which caller wins a same-moment race, and the order of the two `added` announcements of same-moment adds.
- The wording and any extra fields of replies and announcements.
- The saved record's format and file names.
- In the change: `restore` on the first version (the unchanged client never sends it). What `NotTop` or `NoItem`
  answers when an id was removed more than once in different branches over time is fixed by the last remove in my
  good control, and only the simple cases are checked. Whether a restore of a branch whose old parent is back in
  the outline at another place goes under it (my control says yes, not checked). The order inside the `removed`
  list after an item is removed, restored and removed again (my control lists it by its last remove, not checked).

## What this cannot tell us

- The controls share one engine, so a mistake in my reading of the spec is in the checks and in the good control
  alike. Passing the good control proves the checks agree with my reading, not that the reading is right.
- The good control answers in one step with no waiting, so the same-moment checks always see one fixed order on
  it. They can catch a real race in an author's version, but the controls do not show that they do.
- The checks kill nothing for real: `reopen` is the port's own. A crash in the middle of a write is not tested.
- `npx tsc --noEmit -p findings/v1` shows two errors in `findings/v1/x/ids/Things.ts`, a file that is not mine.
  It shows none in this folder.
- Not run: `pnpm lint` at the repo root. The files were formatted with `oxfmt`.

## The end state

- Branch: `claude/study-outline-tester`
- Checks: 56 (37 start, 19 change)
- Faults planted: 10. Caught: 10. Not caught: 0.
- Commit of the checks: `639d32e7c6b98e80a40a1923cbd8fb173fa157a4` (this line was added in the commit after it)
