# Three programs on the smallest version, by an author who did not build it

**Yes, I would choose the smallest version over the larger one.** I wrote Calendar, Inventory and Room with only its
five files and the test kit open. The one page compiled the first time, all 12 tests passed on the first run, and I
opened nothing else. I am fairly sure of this for programs of this size and shape, and not sure beyond it (see the
last section).

**The deleted concept I missed most: none.** I did not want `outputs`, a family, a watcher or a fold, or middleware
in any of the three. The nearest miss is an Undo option: Room wants "Undo of my own last message", and the Undo
library has one button for the whole program. But the two authors on the larger designs hit the same wall with every
option still there, and both wrote `unsay` by hand as I did. So no deletion caused it and no deleted concept cures it.

**The deletions paid.** Candidate 2's author used middleware for the rule and the member check and a fold for the
low-stock list and the search. That cost 5 casts, 1 payload typed by hand, 2 trips into the kernel and upstream, and
one line (`restores: []`) copied without knowing what it means. I had none of the four concepts, wrote the same
things as a check in the handler and as plain reads, and paid 0 casts beyond `as const`, 0 payloads and 0 trips.

**The smallest thing the smallest version cannot say:** a read that fails with a typed failure. The contract takes
`error:` on a read and the code may not fail (probe in `LOG.md`). It is the same gap in candidate 2. The smallest
idea it cannot say is "the sender", as in both larger designs.

Files: [`pages.ts`](./pages.ts), [`test/three.test.ts`](./test/three.test.ts), [`LOG.md`](./LOG.md).

## The counts

Mine, by program. Lines are counted after `oxfmt`, from the `the contract` mark to the `the code` mark, and on to the
next program.

| Program   | Contract lines | Code lines | Casts (`as`)       | Payloads typed by hand | Opened beyond the five files | Compile errors I could not read | Wanted and not found |
| --------- | -------------: | ---------: | ------------------ | ---------------------: | ---------------------------: | ------------------------------: | -------------------: |
| Calendar  |             39 |         58 | 0                  |                      0 |                            0 |                               0 |                    0 |
| Inventory |             40 |        101 | 1 (`as const`)     |                      0 |                            0 |                               0 |                    1 |
| Room      |             38 |         64 | 4 (all `as const`) |                      0 |                            0 |                               0 |                    2 |

Beside the two other authors (their numbers are from
[`../w-author-c2/REPORT.md`](../w-author-c2/REPORT.md) and [`../w-author-rival/REPORT.md`](../w-author-rival/REPORT.md)):

|                                 | Smallest (this) |    Candidate 2 |      Rival |
| ------------------------------- | --------------: | -------------: | ---------: |
| Calendar: contract + code       |    39 + 58 = 97 |  44 + 94 = 138 |  134 (one) |
| Inventory: contract + code      |  40 + 101 = 141 | 39 + 115 = 154 |  184 (one) |
| Room: contract + code           |   38 + 64 = 102 |  32 + 76 = 108 |  145 (one) |
| All three                       |             340 |            400 |        463 |
| Casts that are not `as const`   |               0 |              4 |     4 or 5 |
| `as const`                      |               5 |              1 | 1 at least |
| Payloads typed by hand          |               0 |              1 |          6 |
| Models typed by hand            |               0 |              0 |          2 |
| Opened beyond the examples      |               0 |              2 |          9 |
| Compile errors while writing    |               0 |              0 |          1 |
| Compile errors I could not read |               0 |              0 |          0 |
| Wanted and not found            |               3 |              8 |         11 |
| Tests, all passing              |              12 |             15 |         18 |
| Contract apart from the code    |             yes |            yes |         no |

The rival's page is one object, so it has no contract count. The rival's cast count is 5 in its table and one of
them is `as const`. I wrote fewer tests than the others: 4 for each program, the four kinds the task names.

My `as const` count is higher because my hand-made button in Room returns tagged values (`"undone" as const`,
`{ _tag: "Ready" as const }`). The examples do the same (`Undo.ts`, `none`).

## Every stumble, with the line that caused it

There were few, so this list also holds the things that did not go wrong and why.

**Calendar**

1. No stumble. `on(day)` is `Rpc.make("on", { payload: { day: Schema.Int }, ... })` in `reads`, and its code is
   `on: ({ day }) => ...`. Undo of a move is `(yield* Undo.make("edits")).over([slots])` and two spreads. The held
   button worked over a reopen, and a second press answered other than `undone`.
2. Undo takes back the last step, whatever it was, not only a move. The rival's author counted that as a stumble
   ("Undo of a move cannot be said"). I read the task as "a move can be undone" and did not want more. A deleted Undo
   option would not cure it: the rival had its options and still could not say `only: ["move"]`.
3. Undo of a move says no `moved` event. I did not test it. The rival's author did, on the rival. Not a deleted
   concept.

**Inventory**

4. No stumble on the timer. `Command` is on the smallest version's page (Jobs), so I opened nothing. The line
   `onSuccess: (_, { id }) => Effect.flatMap(end(id, "expired", 0), ...)` reads state, writes state and emits. I
   guessed all three from Jobs and they held. Candidate 2's author opened the kernel here, to learn if a `Command`
   can fail. I did not ask that, so my count of 0 is partly luck.
5. The rule is `if (now.on < 0 || now.held < 0) return yield* new Broken(...)` at the end of `ship`. It is declared in
   the contract, it drops the step, and the test shows the count before is kept. It covers `ship` only, by my choice.
   It does not cover the timer's answer: `onSuccess` cannot fail. Middleware (deleted) does not cure that: candidate
   2's author had middleware and its rule did not cover the timer's step either.
6. Wanted and not found: a real timer. `run: () => Effect.promise(() => timer.hold ?? Promise.resolve())` is a
   promise the test holds. Not a deleted concept. Both other authors wanted the same.
7. I left Undo off. Jobs shows a step that asked for outside work is `Blocked`. The rival's author found that Undo
   over the counts alone takes a receive back from under a hold. With no Undo there is nothing to take back.
8. The low-stock list is a read with no payload that walks one record. Candidate 2's author wrote it as a fold
   (the deleted watcher) and paid a cast and an unchecked state name. What the fold could have bought, an event when
   an item goes low, it cannot give: a fold is pure. On the smallest version I could emit `low` from `reserve` and
   `ship` myself. I did not.

**Room**

9. The line that caused the one real stumble: `Rpc.make("undo", { payload: { edit: Schema.String }, ... })` in
   `UndoContract.ts`. The button has no sender, and `nextUndo` is the last step by anyone. So I did not use the
   library. I wrote a read `myLast(who)` that gives `Ready { id }` and an input `unsay { who, id }` that answers
   `changed` when `id` is no longer the last message `who` said: 2 contract entries, about 12 lines of code. Unlike
   the library's button on one state, mine still works after someone else speaks (the test shows it). Would a
   deleted concept cure it? No. A family would give Undo by key in candidate 2, and its author did not use it,
   since a family has no list of keys and a fold cannot be over one.
10. Wanted and not found: the sender. `member(who)` checks a name the sender typed. What it costs: `who` in 4 inputs
    and 1 read, a check I must remember on each new input (I call it by hand 3 times), and no safety: the last line
    of the reopen test has Bo take back his own message, and nothing would stop him sending Ada's name. Not a deleted
    concept. All three authors report it as the worst thing.
11. "Only a member may say" is `yield* member(who);` as the first line of a handler. Candidate 2's author put it in
    a middleware and paid 2 casts, a payload typed by hand and a trip upstream. Here the deletion was right. What the
    deletion costs: nothing makes me add the line to a new input.
12. Search is a read that walks the list (Notes shows `find`). No watcher, no index, no stumble.

**All three**

13. A read with a payload and a read without one are asked two ways by the caller: `read("low")` and
    ``view(`read:stock`, payload)`` through `as any`. I copied the 5-line `query` helper from `c2.test.ts`. This is
    the one wrinkle that comes from a deletion (`outputs`): one group in the contract, two calls for the caller.
    Candidate 2's author reports the same helper, so the larger design does not cure it.
14. A read cannot fail with a declared failure (probe in `LOG.md`). The error is readable at its last line and
    points at `toLayer(`, not at the read. Not a deleted concept.
15. The same message id twice and a reopen needed no code of mine, in all three.

## Was each deletion right, on these three programs?

| Deleted            | Did I want it? | What the larger design's author paid for having it                                  | Right?                       |
| ------------------ | -------------- | ----------------------------------------------------------------------------------- | ---------------------------- |
| `outputs`          | No             | Nothing I can see                                                                   | Yes, with the caller wrinkle |
| `State.family`     | No             | Not used by either author                                                           | Yes                          |
| Watcher for Search | No             | 2 casts and an unchecked state name, on search and low stock                        | Yes                          |
| Undo options       | No             | `restores: []` copied without knowing what it means                                 | Yes                          |
| Middleware         | No             | 2 casts (`as never`), 1 payload by hand, 1 trip upstream, code that may be left out | Yes                          |

How sure: fairly sure for the watcher, middleware and Undo options, where the other authors' costs are counted. Less
sure for the family: no one needed it here, and a room with one Undo line for each member is the program that might.

## What this cannot tell us

- **I copied, and the examples fit.** Jobs, Bank and Notes on the smallest version's page are close to Inventory,
  Calendar and Room. A program far from them is not tested.
- **I wrote less than the others.** No low-stock event, no Undo on Inventory, no test of two timers side by side
  (the rival's author found a queue there), no test of Undo's missing event. Some of my zeros are things I did not
  try.
- **Lower counts may be the author, not the API.** Three authors, one pass each, a few minutes of clock. The other
  two chose to try middleware and folds because they were on the page. I cannot say they were needed.
- **A deletion is judged here only by not being missed.** A program with 100,000 messages may want the search index
  that the watcher gave: my search walks every message on each read. I did not measure cost.
- **The family is not judged.** A per-member Undo line may need it. I did not build that.
- **No caller but the test kit.** Whether a real caller can live with two ways to ask a read is not tested.
- **No compile error came up by itself,** so I cannot say how the smallest version reads when a page is wrong, beyond
  one probe.
