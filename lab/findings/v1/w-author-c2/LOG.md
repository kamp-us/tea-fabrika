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
