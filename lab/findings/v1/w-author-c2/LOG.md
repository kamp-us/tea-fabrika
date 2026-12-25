# Log of an author who did not build candidate 2

Started 06:42 UTC. Limit 07:12 UTC. I read `candidate2/pages.ts`, `guards.ts`, `kalfa.ts`, `Fold.ts`, `UndoContract.ts`
and the test kit, and nothing of the kernel, before I wrote the pages.

## Calendar, before

- Easy, I expect: the contract, `add`, `cancel`, the overlap failure, Undo by two spreads.
- Hard, I expect: the weekly repeat. A family has no list of its keys, and a fold is over whole states, so I plan one
  state with a `weekly` flag and work the repeats out in the read and in the overlap check. Undo of a move should be
  free if the list is one state.

## Inventory, before

- Easy: `receive`, `reserve` with `Short`, the read `stock(item)`.
- Hard: the timer. The only example of a `Command` is Jobs, and its `run` is a promise the test holds. I do not know
  if a `Command` answer may fail or be dropped. The low-stock fold: `Fold.make` takes `State`, not a family, so the
  counts must be one record state. The never-below-zero rule: Bank wraps a handler in a function and types the payload
  by hand. I will try `RpcMiddleware` instead so the failure is declared on the contract.

## Room, before

- Easy: `join`, `leave`, `say`, `last(n)`, the search fold (copied shape from Notes).
- Hard: the member check needs the sender. `guards.ts` only reads `rpc` in the middleware, never the payload. "Undo of
  your own last message": the Undo contract's payload is `{ edit }`, with no sender. I expect the API cannot say it.

## Calendar, after (06:44 UTC)

- It compiled and passed 4 tests on the first run. Nothing was hard in the API. The hard part was my own: the math of
  two repeats meeting.
- The weekly repeat is a flag in the one state. Nothing in the API helped or got in the way. A family would have been
  wrong: a family has no list of its keys, so the overlap check could not walk it.
- Undo of a move was two spreads and one line, and it held over a reopen.

## Inventory, after (06:45 UTC)

- It passed 5 tests on the first run. The timer worked over a reopen with no code of mine for that.
- I opened the kernel once (`candidates/joined/kalfa/Command.ts`), to learn if a `Command` may fail. It may
  (`onFailure`), but `onSuccess` may not: its failure type is `never`.
- The rule as `RpcMiddleware` worked and needed no payload typed by hand. It does not cover the timer's step.
- As expected, the fold forced the counts into one record state.

## Room, after (06:46 UTC)

- It passed 5 of 6 tests on the first run. The sixth was a question I did not know the answer to (a held Undo button
  after someone else spoke). The answer is `changed`: nothing is taken back.
- I opened upstream once (`node_modules/effect/src/rpc/RpcMiddleware.ts`), to learn if a middleware gets the payload.
  It does, as `unknown`.
- As expected, the API cannot say "your own". I wrote `unsay` as an input of the room.

## Probes, after (06:46 UTC)

A scratch file, deleted so that `tsc` stays clean. Six things tried, each seen in the compiler's output:

| What I wrote wrong                              | Caught? | Where the error points                       |
| ----------------------------------------------- | ------- | -------------------------------------------- |
| A handler fails with an undeclared failure      | yes     | the `toLayer(` line, the cause 7 lines down  |
| A read writes a state                           | yes     | the `toLayer(` line, the cause 6 lines down  |
| A read fails with the failure its contract says | refused | the `toLayer(` line: `Bad` is not `never`    |
| No handler for a declared input                 | yes     | the `toLayer(` line, the cause 4 lines down  |
| `emit` of an event that is not declared         | yes     | the word itself, one line                    |
| A fold over a family                            | yes     | the word itself, one line                    |
| The code of a declared middleware left out      | no      | compiles; refused at open (`guards.test.ts`) |
