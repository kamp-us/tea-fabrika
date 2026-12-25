# Log: an author on the smallest version

Open while writing: the five files of `../w-delete/d5-smallest/` and `../test/kit.ts`. Nothing else.

## Before Calendar (07:01 UTC)

Easy, I expect: the contract (copy the Bank shape), `on(day)` as a read with a payload, Undo of a move (two merges,
two spreads). Hard, I expect: nothing in the API. The overlap rule with a weekly repeat is plain code.

## Before Inventory (07:01 UTC)

Easy: `stock(item)` as a read, `Short` as a typed failure, the rule as a check at the end of the handler (Bank shows
it). Hard: the timer. Jobs on the page shows `Command`, so I expect to copy it. I do not know if `onSuccess` may read
state or fail. Undo: Jobs shows it is `Blocked` after outside work, so I leave Undo off this program.

## Before Room (07:01 UTC)

Easy: `last(n)` and search as reads (Notes shows `find`). Hard: "your own last message only". The Undo button is one
for the whole program and knows no sender. I expect to write that by hand with `who` in the payload.

## After all three (07:02 UTC)

The page compiled the first time and all 12 tests passed on the first run. So there is no compile error to report,
readable or not. I wrote all three in one pass, so the "after" notes are one block.

**Calendar.** As expected. The contract is the Bank shape. `on(day)` is a read with a payload. Undo of a move is two
merges and two spreads, and the button held over a reopen works. `add` takes the whole payload as one value
(`function* (wanted)`), and its type came from the `Rpc`. The weekly repeat is plain code in two small functions.

**Inventory.** Easier than I feared. `Command` is on the smallest version's page (Jobs), so I opened nothing else.
`onSuccess` may read state, write state and emit: I guessed that from Jobs and it held. I left Undo off, since Jobs
shows a step that asked for outside work is `Blocked`. One state holds a record of counts, as Bank does. I did not
want a family. The rule is a check at the end of `ship`, with a declared `Broken`.

**Room.** As expected, the one hard part was "your own last message only". The Undo library's button is for the whole
program: `nextUndo` is the last step by anyone, so any member could take back another member's message. I did not use
the library. I wrote the held button by hand: a read `myLast(who)` gives `Ready { id }`, and `unsay { who, id }`
answers `changed` when `id` is no longer the last message `who` said. That is 2 contract entries and about 12 lines of
code. `who` is a field in every payload (4 inputs, 1 read), and anyone can send another's name.

## Counts

| Program   | Contract lines | Code lines | Casts (`as`)       | Payloads typed by hand | Opened beyond the five files | Unreadable compile errors |
| --------- | -------------- | ---------- | ------------------ | ---------------------- | ---------------------------- | ------------------------- |
| Calendar  | 39             | 58         | 0                  | 0                      | 0                            | 0                         |
| Inventory | 40             | 101        | 1 (`as const`)     | 0                      | 0                            | 0                         |
| Room      | 38             | 64         | 4 (all `as const`) | 0                      | 0                            | 0                         |

The test file has 1 cast: the `query` helper copied from `c2.test.ts` (`p.p.view as any`).
Helper arguments typed by hand (not payloads): `end(id: number, status, take)`, `member(who: string)`,
`lastOf(who: string)`, and `Slot` on the two overlap functions.

## Things I wanted and did not find

1. **The sender of a message** (Room). Not a deleted concept. No version tonight gives a handler the sender.
2. **An Undo button for one sender** (Room). `Undo.over([messages])` has no way to say "only steps by this sender".
   This is close to a deleted Undo option, but I cannot say that an option the larger design had would cure it,
   since I have not seen them.
3. **A helper for a read with a payload in the test kit.** `kit.ts` has `read(output)` only. I copied 5 lines and a
   cast from `c2.test.ts`. A caller-side gap, not a deleted concept.
4. **A real timer.** `Command`'s `run` is where a sleep would go. The examples show a held promise, so the test
   releases it by hand. Not a deleted concept.
5. **A read with no payload reads by a different name than a read with one** (`read("low")` and
   `view("read:stock", ...)`). A wrinkle left by deleting `outputs`: the two kinds of read are one group in the
   contract and two calls for the caller.

I did not want `outputs`, a family, a watcher or a fold, or middleware in any of the three.

## After reading the two other reports (07:03 UTC)

One probe, made on purpose and then removed: a read `stock` with `error: NoItem` in the contract and
`Effect.fail(new NoItem(...))` in the code. The contract compiles. The code is refused: "Type 'NoItem' is not
assignable to type 'never'", six lines down an error that points at `toLayer(`. So the smallest version has the same
gap candidate 2's author found: a contract can promise a read's failure that no code can give.
