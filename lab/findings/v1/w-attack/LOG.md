# Attack on candidate 2: the log

Each entry is written before its test runs. The result is added under it after the run.

Started 06:42 UTC. Hard stop 07:10 UTC. The test file is `attack.test.ts`, the probe program is `probe.ts`.

## Fold

- **F0 control.** A fold over a plain list state with whole puts and no key removed sees `before` and `after` right,
  and `away` is false on every step. Expect: holds.
- **F1 key order.** `Fold.ts` marks a state by `JSON.stringify`, and works out `before` by putting the undo patch on
  the value now. A removed key that is put back lands at the end of the object. Hypothesis: after `put a`, `put b`,
  `drop a`, the fold is told `away: true` though the library was never out. `away` lies.
- **F2 a schema whose saved form is not its type.** `State.get` gives the type, the undo patch is in saved form.
  Hypothesis: for a `NumberFromString` state the fold gets `before` as a string and `after` as a number, and `away` is
  true on every step that changes it.
- **F3 first write.** The undo patch of a state's first write is `unset`. Hypothesis: `before` is `undefined`, not the
  state's first value, and if an earlier step marked the first value, `away` is true.
- **F4 a fold that throws, then is mended.** The marks are saved even when the fold throws. Hypothesis: `fresh` is
  true while `behind` is true, the next good step clears `behind`, the missed step never reaches the fold, and
  nothing says so afterwards (`away` false, `fresh` true, `behind` false, value wrong).
- **F5 a step with no change.** Hypothesis: the first step of a process writes the fold's state even when the handler
  changed nothing and the fold gave its value back (marks go from none to some). A second such step writes nothing.
- **F6 two folds over one state.** Hypothesis: holds, each sees the same step, since the kernel shows each watcher the
  handler's changes only.
- **F7 a fold over a state another fold wrote.** Not written as a test: `Fold.make` does not give out its state, so
  `over` cannot name it. Read from the source only.

## Guards

- **G0 control.** A middleware that passes lets the handler run once.
- **G1 write then refuse.** Hypothesis: a middleware may write a state and then fail with its declared failure. The
  kernel drops the whole step on a failure, so the write is not kept. Expect: holds.
- **G2 run the handler twice.** Hypothesis: nothing stops `Effect.andThen(effect, effect)`. The note is saved twice in
  one step. Breaks.
- **G3 swallow a failure.** Hypothesis: a middleware can catch the handler's declared failure and give a value. If the
  value does not fit the success schema the step dies, if it fits the caller sees a success. Breaks quietly.
- **G4 a denied message after a kill.** Hypothesis: the same message id is still `Denied` after a kill and reopen,
  even when the lock is off by then. Expect: holds.

## Contract merge

- **M1 two libraries both give `undo`.** Hypothesis: `RpcGroup.merge` keeps the last one with no error, at type level
  or at run time. Breaks quietly.

## Undo over a family

- **U1 keys with `/` and `%`.** Accounts `a/b` and `a%2Fb`, a transfer between them, a kill, a reopen, the button.
  Hypothesis: holds if the key is escaped both ways. A plain `_` key is tried too, since the prefix is found with `_`.
- **U2 redo after reopen.** Transfer, undo, kill, reopen, redo. Expect: holds.
