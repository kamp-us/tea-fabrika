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

## Round 2, written at 06:46 UTC before the runs

- **F9 a state whose type is not JSON at all.** A `ReadonlySet` state is saved as a list. `Fold.ts` puts the undo
  patch, made for the list, on the `Set` that `State.get` gives, outside its `try`. Hypothesis: the patch throws in
  the watcher, so the step itself fails or the process stops: "the stop is gone" does not hold. Second guess if it does
  not throw: `JSON.stringify` of a `Set` is `{}`, so the mark never moves and `fresh` is always true.
- **R1 a read that writes.** The type forbids it. With a cast, hypothesis: the read dies, nothing is kept, the process
  goes on. Expect: holds.
- **R2 a read never sees a half step.** Not tested: read from `Process.ts` only (`view` reads "as the last step left
  it"). Said in the report as not proven.
- **F9b a `BigIntFromString` state** (added before the run). `mark` calls `JSON.stringify`, which throws on a
  `bigint`, outside the fold's `try`. Hypothesis: every step of a program with a fold over such a state fails.

## Round 3, written at 06:47 UTC before the runs

- **F9 recovery.** After the fold stopped the process, a kill and a reopen with the same code. Hypothesis: the process
  opens (the bad step was not kept) and stops again on the next step: it cannot be used until the fold is taken out.
- **Mend.** `FoldFixed.ts` is a copy of `Fold.ts` with three small changes (saved form on both sides, a mark that does
  not depend on key order, old marks kept when the fold throws). Hypothesis: F1, F2 and F9 no longer break, and in F4
  `fresh` is false while behind and the first good step is told `away`. What it will not cure: the fold's value is
  still wrong after a throw unless the fold itself rebuilds on `away`.

## Round 4, written before the run

- **U3 one step that touches a plain state and a family member.** Bank's `open` writes `ids` and one account. Undo it
  after a kill and a reopen. Hypothesis: both go back (total 0, balance 0, `ids` empty), and redo puts both again.

## Results, after the runs (32 tests pass, each break is asserted as seen)

| Case | Guess                         | Seen                                                                                                                                           |
| ---- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| F0   | holds                         | Held.                                                                                                                                          |
| F1   | `away` lies                   | Broke as guessed. `before.obj` is `{"b":2,"a":1}`, the mark of `{"a":1,"b":2}` differs.                                                        |
| F2   | saved form leaks, `away` lies | Broke as guessed. `before.when` is `"3"`, `after.when` is `5`.                                                                                 |
| F3   | `before` is nothing           | **My guess was wrong.** Held. The kernel puts a state's first value on record when a step reads it, and the fold reads every state it is over. |
| F3b  | fold set aside on step one    | **Wrong.** Held, for the same reason.                                                                                                          |
| F3c  | (no guess, a look)            | Held. A handler that only reads is told `changed: []`, `away: false`.                                                                          |
| F4   | wrong for good, no sign       | Broke as guessed. Sum 101, list sums to 111, `behind` false, `fresh` true, also after a reopen.                                                |
| F5   | first step writes fold state  | Broke, and wider than guessed: the first step also puts on record the first value of every state a fold is over. A page with no fold does not. |
| F6   | holds                         | Held.                                                                                                                                          |
| F9   | patch throws, step fails      | Broke, and worse: the process is `Stopped`, not one failed message. The no-op step before it passed.                                           |
| F9b  | every step fails              | Broke: the first step, a no-op, is `Stopped`.                                                                                                  |
| F9 r | opens, stops again            | As guessed.                                                                                                                                    |
| G1   | holds                         | Held. `tries` is 0 after a write and a refusal.                                                                                                |
| G2   | handler runs twice            | Broke as guessed: `[2, 2]` from one message.                                                                                                   |
| G3   | swallow gives a success       | Broke as guessed: `-1` for an odd number, and the same answer replays after a kill.                                                            |
| G3b  | step dies                     | Held: `Unanswerable`, `kept: false`, and the process goes on.                                                                                  |
| G4   | holds                         | Held.                                                                                                                                          |
| M1   | last one wins quietly         | Broke as guessed.                                                                                                                              |
| U1   | holds                         | Held for `a/b` with `a%2Fb`, `_` with `__`, `a//b` with `%`, and the empty key.                                                                |
| U2   | holds                         | Held.                                                                                                                                          |
| U3   | holds                         | Held.                                                                                                                                          |
| R1   | read dies, nothing kept       | Held: the read fails for want of `CurrentStep`, no row, the process goes on.                                                                   |
| Mend | cures F1, F2, F9, shows F4    | As guessed, all four.                                                                                                                          |

Decisions made alone: a break is written as a passing test that asserts what was seen, so the folder stays green and a
later mend of `Fold.ts` turns the test red. `FoldFixed.ts` imports the kernel's internal `toSaved`. I did not clone
upstream Effect: the installed source was enough.

## Round 5, written at 06:48 UTC before the run

- **M2 a contract that changes with a record saved.** A page saves a message with a number answer. The next version of
  the page, same name, declares the answer as a string (as a library's contract might between two versions).
  Hypothesis: the old message replays its old number to a caller whose contract says string, with no error, since a
  replay gives back the saved answer. Second guess: the open is refused. Either is worth knowing.

Round 5 result. **M2:** neither guess was right. The open is not refused and the old number is not handed out: the old
message replays as a defect, `SchemaError: Expected string`. A new message works. 33 tests pass.
