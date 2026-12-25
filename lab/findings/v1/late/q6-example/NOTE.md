# q6 example

Prediction: the example passes. After program A forwards a message to program B, B can still name the first sender.
I expect this holds only because the lab carries the sender in the message itself, not because the forward keeps it for free.

## What ran

Setup: `cd lab && npm install`, the four setup scripts from the brief, and one extra step the brief does not list:
`pnpm install --frozen-lockfile --filter ./kalfa/ledger...` at the repo root. Without it the test file does not load
(`Cannot find package 'fast-sha256'` from `kalfa/ledger/src/EntryId.ts`).

Command, from `lab/`: `npx vitest run findings/v1/late/q6-example`

Result: 1 file, 1 passed, 1 expected fail.

## What I saw

The example shows the gap. My prediction was wrong.

`forward.test.ts` opens two `w-sender` rooms, `front` and `back`. Ada says "hello" in `front`. The host then forwards
the text to `back` through a door for the program `front`, which is the only sender the host can vouch for.

- `front` answers `by: "ada"`.
- `back` answers `by: "front"`. Its saved rows hold `"from":"front"` and no "ada" anywhere.
- The wanted check, `back` names ada, fails. It is marked `it.fails`, so the run is green while the gap is open.

Why: `w-sender/kalfa.ts` saves one `from` per message, set by the host's door. `w-talk/Peer.ts` sends over a `Wire`
of `(peer, kind, tag, payload, id)`, which has no place for a first sender. So a forward keeps the last hop only.
The first sender survives only if the forwarder puts it in the payload, and then the second program must trust the
forwarder's word, which is the kind of name in a payload that `w-sender` set out to stop reading.

## What this cannot show

The forward here is done by the test's host by hand, not by a `w-talk` Peer inside a step, so it shows the envelope
has one sender slot, not how a real Peer forward would behave, and it says nothing on which fix (a sender chain, or a
trusted forwarder) is right.
