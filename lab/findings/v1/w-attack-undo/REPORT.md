# Attack on the undo library

The library broke nine ways in one short session. None of them is a silent wrong write of a person's data through a
stale patch: the kernel's own check on a patch held every time I reached it. The breaks are in the options and in the
history. Three are mended in a copy, and the library's own 107 tests pass on the copy.

The library is `lab/findings/edits/lib/Scoped.ts`. The tests are in this folder: `attack.test.ts` (18 tests),
`mend.test.ts` (3 tests), the program they drive is `Pad.ts`, and the mended copy is `ScopedMended.ts`. Each hypothesis
was written in `LOG.md` before its test ran.

## The three worst

1. **`asks: "block"` does nothing for the plain `undo`.** `decide` checks `act.asked` and the plain `undo` does not. The
   button shows `Blocked asked`, and the plain command on the same history says `undone` and puts the state back while
   the outside work goes on. This is the exact failure that question 8 added the option to stop. Smallest case: one
   `send` (a write and a request), one `undo`.
2. **`fields` with `marks` lets the whole history go.** A step that changes only a field that does not go back returns
   early and never renews the marks. The mark is of the whole value, so the next `undo` reads the library's own seen
   step as a write made while it was away, says `away` and empties both lists. Every state under the command loses its
   history, not only the one record. Smallest case: `body a`, `see` (a counter in the same record), `undo`.
3. **Two undo libraries over one state turn undo into a switch.** Each library sees the other's undo as a plain edit.
   `write a`, `write b`, undo by A, undo by B, undo by A, undo by B gives `a`, `b`, `a`, `b`. Neither can ever get back
   past one edit, each button reads `undo` or `undoB` as the name of the edit, and A's redo list is given up. Nothing
   refuses the second library and nothing warns.

## Every attack

| #   | Attack                                                                                                                                         | Result                                | Test in `attack.test.ts`                              | Smallest counterexample                                                                                                                       |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `asks: "block"` against the plain `undo`                                                                                                       | BROKE                                 | `1. asks: block`                                      | `send`, `undo`: says `undone`, the ask goes on                                                                                                |
| 2   | `keep: 0`                                                                                                                                      | BROKE                                 | `2 to 4. keep`                                        | three writes, the history holds three (`slice(-0)` is the whole list)                                                                         |
| 3   | `keep` with redo                                                                                                                               | BROKE                                 | `2 to 4. keep`                                        | `keep: 1`: `name`, `undo`, `write`, `redo`: two edits held                                                                                    |
| 4   | `keep` with the undone list                                                                                                                    | BROKE                                 | `2 to 4. keep`                                        | `keep: 1`: three edits to three states, each undone: three held. With a family this has no end                                                |
| 5   | `fields` with `marks`                                                                                                                          | BROKE                                 | `5. fields and marks`                                 | `body a`, `see`, `undo`: `cannotUndo away`, history empty                                                                                     |
| 6   | A short mark (`ab` and `bA` hash alike)                                                                                                        | HELD, by the kernel                   | `6. the mark is short`                                | the library sees no write, then the kernel refuses the patch as `moved`                                                                       |
| 7   | Events                                                                                                                                         | BROKE (confirms the author's finding) | `7. events`                                           | `wrote a`, `wrote b`, `undone`: no event says the text is `a` again                                                                           |
| 8   | Two libraries over one state                                                                                                                   | BROKE                                 | `8. two libraries over one state`                     | see above, kept as a snapshot                                                                                                                 |
| 9   | The same redo twice, two message ids                                                                                                           | HELD                                  | `9. the same redo twice`                              | the second says `changed`                                                                                                                     |
| 10  | An input writes the history                                                                                                                    | BROKE                                 | `10. an input writes the history`                     | one `State.update` of `edits.log` with a made-up act: the button shows it `Ready` and `undo` writes `FORGED` into a state                     |
| 11  | An edit and an undo in one step                                                                                                                | BROKE                                 | `11. an edit and an undo in one step`                 | `write a`, then one input that writes `b` and calls `undo`: says `away`, history empty, `b` stays with no way back                            |
| 12  | A patch that applies to the wrong place: tick item 1 at place 0, turn the list over, undo by a command over the title with `restores: [items]` | HELD                                  | `12. a patch that applies cleanly to the wrong place` | refused as `moved`, both items keep their ticks                                                                                               |
| 13  | A state is renamed (`renamedFrom`) under a held edit                                                                                           | BROKE                                 | `13. a state is renamed under a held edit`            | two writes, reopen with `text` renamed to `words`: the button is `Empty`, `undo` says `nothingToUndo`, and the history still holds both edits |

Controls that pass beside them: write, write, undo, redo and a held button; `keep: 1` holds one; `fields` with no
other field touched; a write the library did not see (`zz`) is noticed.

Notes on the rows.

- **6.** The mark is a length and a 32 bit hash, so it can be fooled, and it was. The kernel's patch check then refused
  the undo. So the mark is not the safety, the kernel is. The mark only decides whether the person is told `away` or
  `moved`, and whether the history is let go.
- **7.** True here too. An honest Undo cannot say the edit's own events backwards, since it does not know them. What it
  can say: `undone` with the names of the states it put back, so a listener knows which of its beliefs to read again. A
  page that needs more must say its own event in its own undo handler, and the library gives it no place to do that.
- **10.** The library hands out `log` (`return { over, log }`). Pages need it for nothing. A wrong shape written to it
  stops the whole process with a schema failure, and a right shape is trusted. The act needs no `at` and no real `id`.
- **13.** No wrong write. The acts name the old state and the command is over the new one, so nothing matches. A rename
  takes every edit of that state out of reach without a word, and the dead acts stay in the history. The kernel knows
  the rename (`renamedFrom`); the library never reads it.
- **11.** A step that writes the history is skipped by the watcher, and `looked` compares the marks with values that
  the same step has already changed. Rare in a page, easy in a compound handler ("replace and undo the last").

## Options I would delete

- **`keep`**, as it is. It is wrong three ways and it limits one list of two. Keep it only in the mended form (one
  limit, both lists, every write).
- **`dependents: false`** and **`marks: false`**. Each is kept "to show what that loses". Each is a way to get a
  library that is known to write wrong. They belong in a test, not in the options.
- **`asks: "keep"`**. It is the old behavior that question 8 found wrong, and the plain `undo` gives it to everyone by
  mistake anyway.
- **`identity: "place"`**. The identity test shows it takes back another notebook's edit. No page should pick it.
- **`shared`** when `restores` is given. `restores` wins and `shared` is not read. One of the two should go:
  `restores` is the one that needs no other command.
- **The plain `undo` and `redo`**, or make them call `decide`. Two code paths decide the same thing and they already
  differ (`asked`, and `away` lets the history go in one and blocks in the other).
- **`log`** from what the library returns.

## The mends

`ScopedMended.ts` is a copy with three marked changes, about 25 lines.

1. The plain `undo` refuses an edit that asked, with `cannotUndo` and reason `asked`.
2. A seen step that changed only fields that do not go back renews the marks.
3. One limit for both lists at every write. `keep: 0` keeps nothing.

Runs, from `lab/`:

- `npx vitest run findings/v1/w-attack-undo/`: 21 of 21 pass (18 attacks and controls, 3 mends).
- `npx vitest run --config findings/v1/w-attack-undo/vitest.mend.config.ts findings/edits/ findings/v1/test/identity.test.ts findings/v1/test/notes.test.ts findings/v1/test/candidate2.test.ts`:
  107 of 107 pass with the copy in the library's place (an alias in the config). The same files pass 107 of 107 on the
  library as it is. Both runs print one unhandled `Service not found: CurrentStep` from `edits.test.ts`. It is there
  without my files, so it is not from the mend, and I did not chase it.
- `npx tsc --noEmit -p findings/v1`: clean.

Not mended: two libraries over one state (the library cannot see the other; the kernel would have to refuse two
watchers that both write back, or a step would have to carry "this is an undo"), the edit and undo in one step, the
handed-out `log`, the rename, and events.

## What this cannot tell us

- It ran about half of the brief. Not run at all: a state retired and brought back, or migrated, under a held patch; a reordered list with `shared` (one reorder with `restores` held, and one case is not a proof); `TooBig` on the history; a kill between the undo's step and its
  reply; `family` with `shared`, `restores` with a family member; redo after a reopen with another caller's edit;
  `asks: "keep"` with redo. These are the patch and kernel edges, which is where a silent wrong write would be. The one
  time I reached the kernel's patch check (row 6) it held, and one case is not a proof.
- No coverage tool ran. Branches I read and did not reach with a test: the `whole` path, `late` acts, the redo failure
  path that gives up dependents, `member` decoding of family keys.
- Each break was run once per test with one small program I wrote. No repetition count, no run under load, no second
  process.
- The mends were checked on the library's tests and on my three. They were not attacked.
- Row 8 shows what two libraries do. It does not say which fix is right: that is a kernel design call.
