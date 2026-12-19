---
summary: How a lost reply can lead to two comments for one confirmed step.
---

# One delivery can post twice

**A restart may recover a process even when repeating its outside work would be unsafe.** In this trial the target saved “Review complete.” on issue 7. The worker died before it saved the comment id. Both the automatic supervisor and a fresh Node worker repeated the post. Each trial ended with two comments and a single confirmed step reporting comment 2.

## Reproduce

From the checkout root with dependencies installed, run

```sh
node .kalfa/research/room-recovery/effects/run.mjs
```

[run.mjs](run.mjs) checks nine cases, prints JSON and removes its temporary files. Compare with [results.json](results.json). [worker.mjs](worker.mjs) uses the checkout's actual `Program.supervise`, `Tool.make`, `JournalLedger`, `SupervisorLedger` and file SQLite Ledger. The GitHub comment adapter runs over `@kalfa/github/test`. The fake service commits each comment to a separate SQLite file. No network, paid model, real signal or credentials are needed. Tested on Node 26.13.0 at [fc4abe6c7](https://github.com/kamp-us/tea-fabrika/tree/fc4abe6c715b3cd23a3b8a1a169ca2aa2389191a).

## Results

Every row had one input, one saved tool answer and one confirmed step by the end. Every execution got the same key, `tool-1:review-7`. Attempts count fake POSTs or, for the keyed control, Ledger appends.

| Target and cut | Step starts | Tool executions | Attempts | Effects | Final output |
| --- | ---: | ---: | ---: | ---: | --- |
| Comment, defect after acceptance, automatic restart | 2 | 2 | 2 | 2 | posted-2 |
| Comment, worker exit after acceptance | 2 | 2 | 2 | 2 | posted-2 |
| Comment, same local history, first request never took effect | 2 | 2 | 2 | 1 | posted-1 |
| Comment, worker exit after saving answer, before confirming step | 2 | 1 | 1 | 1 | posted-1 |
| Comment, malformed success reply, worker alive | 1 | 1 | 1 | 1 | unknown |
| Keyed Ledger target, worker exit after acceptance | 2 | 2 | 2 | 1 | posted-1 |
| Guarded comment, worker exit after acceptance | 2 | 2 | 1 | 1 | unknown |
| Guarded comment, same local history, first request never took effect | 2 | 2 | 1 | 0 | unknown |
| Guarded comment, defect after acceptance, automatic restart | 2 | 2 | 1 | 1 | unknown |

In the defect cases the real supervisor scheduled one restart. For a worker exit the driver started a new Node process on the same file with an **empty input stream**. The two alternative histories use a copy of the local file taken just before the fake commits. The driver verifies it is byte-for-byte identical to the local file after the exit. It gives the copy an empty target. No decision from the local file alone can distinguish those histories.

The [tool runner](https://github.com/kamp-us/tea-fabrika/blob/fc4abe6c7/kalfa/program/src/internal/tool.ts#L137-L187) runs the tool before saving its answer. [U3](https://github.com/kamp-us/tea-fabrika/blob/fc4abe6c7/kalfa/program/src/Tool.test.ts#L82) and [U6](https://github.com/kamp-us/tea-fabrika/blob/fc4abe6c7/kalfa/program/src/Tool.test.ts#L334) assume a target that recognizes the key. [Raw comments](https://github.com/kamp-us/tea-fabrika/blob/fc4abe6c7/kalfa/codehost/src/Comment.ts#L6) explicitly allow repeats. The [GitHub adapter](https://github.com/kamp-us/tea-fabrika/blob/fc4abe6c7/kalfa/codehost/src/github/CodeHostGitHub.ts#L191-L208) posts the text alone. An invalid reply gave `WriteMayHaveApplied` while the worker was alive. A dead worker cannot record that error. The four relevant existing tests also passed with

```sh
nice -n 15 pnpm exec vitest run kalfa/program/src/Tool.test.ts kalfa/codehost/src/github/CodeHostGitHub.comments.test.ts -t "U3 property|U6 property|J1 what a comment|J2 each failure"
```

## Proposed boundary for the first run

Keep [supervision's approval](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7862666045) scoped to one new life. Let that life resume safe work immediately. Each adapter owns the evidence for repeating its writes.

1. Before dispatch, bind the stable issuing process id and operation id to the exact request, actor and target. The trial's guard uses one Ledger transaction and a fixed issuer. In a real service the protected caller must supply the identity. Reject changed requests before serving a cached answer. Today's [tool replay](https://github.com/kamp-us/tea-fabrika/blob/fc4abe6c7/kalfa/program/src/internal/tool.ts#L144-L173) checks the tool name and position alone.
2. Reuse saved results. Retry an exact operation automatically when the target still enforces its key. Otherwise check for an authoritative result or evidence that the old operation cannot still take effect. A missing result on a single read is insufficient. [Chat's reply marker](https://github.com/kamp-us/tea-fabrika/issues/2182) is separate from [raw comments](https://github.com/kamp-us/tea-fabrika/issues/2663). The [marker trial](https://github.com/kamp-us/tea-fabrika/issues/1824#issuecomment-7070951910) says a person can delete it.
3. If unresolved, keep the affected work visibly waiting for evidence or an authorized decision. Allow unrelated work. For example, “Review complete may already be on issue 7. Checking before posting again.” A new attempt that could duplicate the action needs its own authority. The guard demonstrates this cost. An operation may stay unknown even when it never happened.

These choices extend existing rules. [The inbox](https://github.com/kamp-us/tea-fabrika/issues/3644#issuecomment-7833339450) confirms acceptance alone. [The hosted runner](https://github.com/kamp-us/tea-fabrika/issues/3510#issuecomment-7795680063) still owes proof across interruptions. [The agent step](https://github.com/kamp-us/tea-fabrika/issues/3515#issuecomment-7730424536) rejoins a known turn. [An unknown turn](https://github.com/kamp-us/tea-fabrika/issues/3683#issuecomment-7836546020) spends no retry and needs separate approval for a replacement. [Delivery](https://github.com/kamp-us/tea-fabrika/issues/3514#issuecomment-7726180681) acknowledges a queued change can land after a kill. [Tracker](https://github.com/kamp-us/tea-fabrika/blob/fc4abe6c7/.kalfa/decisions/3676-tracker-reports-a-close-when-the-ledger-keeps-it.md) can owe a GitHub update after confirming its own close. A delayed retry cannot overwrite a later reopen.

## Limits

High confidence in the local duplicate and in the need for target evidence. This is a test program composing real libraries, with a fake external service. It did not exercise a live provider, a production Tracker path, deployed supervision or a paid turn. The experimental guard stores `unknown` in program state and confirms that local step. It has no follow-up reader, permissions, approval flow or interface. Its cost is one extra local transaction per attempted unkeyed write, plus any later reads. No latency was measured. The keyed control uses a separate real SQLite Ledger as the target. It demonstrates the extra guarantee required of that target.
