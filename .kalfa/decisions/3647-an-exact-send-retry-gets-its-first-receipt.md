# An exact send retry gets its first receipt

Today Program checks whether the name is live before it asks the Ledger to append, so a lost reply followed by a
process ending can turn an accepted send into `NoProcess` ([Program's send](../../kalfa/program/src/internal/ledgerInbox.ts#L131)).
We decided that after authenticating the sender, the inbox checks for an exact earlier acceptance before deciding
whether to admit a fresh send. That gives a retry the first receipt even after the target ends or its name changes hands.

The retry must carry the same sender, send id, target's exact id and message. Reusing the send id with a different
message cannot claim the first receipt. The receipt says only that the inbox kept the message. Returning it adds no
message. Fresh sends go through admission and permission checks. As in
[3609](3609-a-process-is-its-id-saved-state-and-sends-follow-it-and-a-name-is-only-a-label.md), a typed name is looked
up once. A send with no earlier acceptance is refused if that target is gone, even if another process now has its name.

Ada types `@t7 fix`. The old process's inbox keeps it, but the reply is lost. The old process ends and Noor starts a
new one under `@t7`. Ada's retry gets the old receipt. A retry of a send the old inbox never accepted is refused.
If Ada types `@t7 fix` again, that line is a new send to Noor's process and must pass its checks.

## Consequences

The early name check saves an append attempt for a gone process today. To return the first answer, the inbox must
find the kept entry even after the target ends and match it to the sender and the target's id. The Ledger
already [returns its first placement](../../kalfa/ledger/src/internal/checks.ts#L352) for the same stream, entry id,
type and JSON body [before checking fresh admission](../../kalfa/ledger/src/internal/provider.ts#L516). It
[keeps the first metadata](../../kalfa/ledger/src/laws/stamps.test-support.ts#L551) even if the retry brings different
metadata.

[Decision 3585](3585-the-kernel-saves-a-steps-states-events-and-sends-together.md) calls for the kernel to save
pending sends with a step's state and events so it can try them again.
[`Process.send`](../../kalfa/program/src/Process.ts#L156) returns void on success today. The receipt describes what
that success means.
[How to check the id while streams still use names](https://github.com/kamp-us/tea-fabrika/issues/3644) remains open.
The hosted runner has yet to prove the rule.

[What does the Cloudflare runner need to run fabrikalfa's root program, deployed?](https://github.com/kamp-us/tea-fabrika/issues/3510#issuecomment-7795680063)
