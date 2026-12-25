# q6 counter

Prediction: the first sender survives one forward only if the forwarding program copies it by hand.
A forward that builds a fresh message, or a second hop, will show the forwarder as the sender and lose the first one.

## What ran

From `lab/`, after the brief's setup: `npx vitest run findings/v1/late/q6-counter`. 1 test, 1 passed.
The first try failed on a missing package (`fast-sha256`, used by `kalfa/ledger`). One extra setup step fixed it,
from the repo root: `pnpm install --frozen-lockfile --filter ./kalfa/ledger`.

## What I saw

The smallest input that breaks it is one forward. `forward.test.ts` uses the wiring of `w-sender` as it is.

- Hop 1: ada sends `pass` to a relay program. The relay reads `Sender` and sees `ada`.
- Hop 2: the relay's message goes to the Room. The Room's host knows only who is on its wire, so it stamps `relay`.
- Ada is a member, yet her forwarded `say` ends as `NotMember, who: relay`. A name in the body is not read.
- After the relay joins, the message lands with `by: relay`. Ada is nowhere in the Room's record.

Why: the saved envelope is `{ from, body }` with one name, and only the last host sets it. There is no list of
senders to add to. `w-sender/REPORT.md` says the product keeps a list for this reason. The lab's wiring does not.
The prediction held in its second half. The first half was wrong: copying the name by hand does not help here,
since the body is not read.

## What this cannot show

The test plays the wire between the two programs by hand, so it says nothing about a real connection (`w-talk`'s
`Peer`) or about the product's list of senders.
