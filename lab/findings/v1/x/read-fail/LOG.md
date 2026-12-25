# read-fail: log

## Guess, written before any run (08:02 UTC)

- I expect the smallest change is in the wiring, not the kernel: a read already has a place for `error:` in its
  contract, so letting the read's code fail and encoding that failure with the declared schema is under 15 lines.
- I expect it to hold in the plain case, after a reopen and on an old record, since a read saves nothing.
- I expect trouble in one place: a read that fails inside a step. The step may treat the failure as its own, or as a
  defect, and a replay may then differ.
- I expect upstream `RpcClient` to carry the typed error with no change, since `effect/rpc` already has an error
  schema per call.
- I expect the other way (the contract refuses `error:` on a read at compile time) to be smaller, about 3 lines of
  types, and safer, but it keeps the host's hand-made `null` to `NoNote`.

Proved wrong if: the change needs the kernel, or is over 30 lines, or a failed read changes a saved record, or the
error reaches the `RpcClient` caller as a defect and not as the typed error.

## What happened

- Setup ran clean. Read `candidate2/kalfa.ts`, the author wiring, the kernel's `view`, `w-rpc/client.ts`, `late/q7-*`.
- Found before any run: the kernel's `view` does `yield* atOnce(...)`, and `atOnce` gives an `Exit`. So a failure
  of a view's code already reaches the caller. Only the types forbid it.
- Wrote the copy (`kalfa.ts`), a notebook with a failing read (`notebook.ts`), a reads client (`client.ts`), the
  other way (`strict.ts`) and the tests. First run: 11 pass, 1 expected fail. `tsc` then showed two
  `@ts-expect-error` lines on the wrong line (the error lands on the argument, not the property). Fixed.
- Added one more attack: a page that was not compiled fails a read with an undeclared value. It gets through.
- Decided, with no question asked: the caller's helper `read` counts in the line total, since without it the
  typed error has no typed way to the caller. The reads client is counted apart, as it is a new adapter.
- Guess scored in `REPORT.md`: wrong on "trouble in a step", half wrong on `RpcClient`.
