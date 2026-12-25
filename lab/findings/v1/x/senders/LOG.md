# senders: log

## Guess (08:02 UTC, before any run)

Task: build the smallest real forward (a person sends to program A, A sends to program B) and compare three ways
for B to know the person.

What I expect:

1. **One name (today).** B sees the forwarder (program A) as the sender, never the person. A cannot lie about
   itself if the host sets the name, but the person is lost. Reopen and resend keep the one name.
2. **A list each host adds to.** B sees `[person, A]`. A cannot drop or change the person, because the host adds the
   entry and A's code never writes the list. It survives reopen because it is saved with the message. A resend
   with a different list is deduped by message id, so the first list wins. Replay sees the saved list.
3. **A name in the payload.** B sees whatever A wrote. A can lie freely. It survives reopen and replay like any
   payload. This is the smallest to build (zero kernel lines) and the weakest.

I expect the list to be the best, and that `effect/rpc` headers plus a middleware that provides a service (a
`Context` tag for the current sender chain) are the Effect piece that carries it, with the chain saved in the
message record so that replay reads it and does not ask the live header again.

What would prove me wrong:

- If the forwarder's own code can change the list (then the list is no safer than the payload).
- If the list is lost or changes across a reopen or a resend of the same message id.
- If replay sees a different sender than the first run did.
- If `w-talk`'s send from A to B has no place to hang a host-set field, so that the list cannot be built without
  changing the kernel by more than a few lines.

## What happened

- Setup ran clean. Built `kalfa.ts` (list), `Peer.ts` (carries the list), `host.ts`, `programs.ts`. Decided: one
  build serves all three designs, since one name is the last entry of the list.
- First run: 15 pass, 1 expected fail. Checked that the passes were real by printing both records in the forged
  reopen case: Front's request holds `["ada"]`, Desk's input holds `["ada","front"]`, and Front logs a dead command.
- Made the `Chain` lie a real forward (it was a toy check at first). It lands: Desk files `["root","front"]`.
- Three runs green, `tsc` clean. Wrong guesses are in `REPORT.md`.
- Added one more check after the first push: the step that takes the answer reads no sender (`it.fails`).
