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
