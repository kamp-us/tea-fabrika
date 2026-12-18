---
summary: How to repeat the inbox retry models and test what happens when a process name changes hands.
---

# Can a retry reach the wrong process?

Yes. In a local runner test for [How can the inbox check the target id and recognize a retry while streams still use names?](https://github.com/kamp-us/tea-fabrika/issues/3644), a replacement handled the original request in all 24 trials where the first attempt never reached the inbox and the name changed hands. The models below test a different rule. The sender saves the exact request. The receiver remembers its first committed answer, including a refusal.

## Run the two models

Use Python 3.11 or later with assertions enabled. Run these commands from the repository root. Both programs use only the standard library and print JSON.

```sh
python3 .kalfa/research/inbox-retry/orders.py
python3 .kalfa/research/inbox-retry/two_computers.py
```

- [orders.py](orders.py) explores two copies of one request. The [recorded run](orders.json) reached 1,180 states in 7,820 transitions. Each of eight deliberately broken rules has a shortest failing sequence. For example, saving only successes lets a late copy run after a refusal and a grant.
- [two_computers.py](two_computers.py) uses separate temporary SQLite databases. It stops a child process at seven points, each with and without name reuse. In the [recorded run](two_computers.json), all 100 races between destinations had one winner each. The split can vary. An old backup that reissues a number as new lets both destinations accept it.

## Repeat the separate local stress tests

These observations came from extra test cases against [the tested checkout](https://github.com/kamp-us/tea-fabrika/tree/1815be3922177bc3e6120310035bd240e1edcc52). The Python models do not run those cases. To recreate them, install dependencies with `pnpm install --frozen-lockfile` and extend the linked fixtures locally.

1. In [Send](../../../kalfa/program/src/Send.test.ts), send 1,024 identical requests concurrently. Reuse the same id 1,024 times each with a changed body, another live target and a missing target. Count replies and deliveries separately. The original ran once. All 3,072 changes reported success without new work.
2. In [InboxLedger](../../../kalfa/program/src/InboxLedger.send.test.ts), pause after lookup and before append, stop the holder of `t7`, reuse the name and release the write. With both memory and file SQLite Ledgers the replacement handled it.
3. In [Runner](../../../kalfa/program/src/cloudflare/Runner.integration.test.ts) under local workerd, interrupt the call just before append or lose the reply just after it. End the target, reuse its name or reset the same object. Reopen the issuer, advance its alarm and compare the caller's result, inbox and handler count. Repeat each combination 24 times. Besides the wrong delivery above, all 24 lost replies followed by an ended target returned `NoProcess` even though the Ledger could replay the acceptance.
4. To test the proposed rule separately, store a refusal in the receiving [Ledger transaction](../../../kalfa/ledger/src/internal/provider.ts) when permission is absent. Grant access, replay 64 copies, then send a fresh number. Memory, SQLite and a local SQLite stand-in for object storage each refused all copies and accepted the fresh number.

## Limits

These are local experiments. The models assume a trusted origin and simulated permissions. The finite model covers one original and makes no promise that a packet gets through. The SQLite test shows why restoring a sender without its latest history remains unsafe. Neither test proves that work after inbox acceptance runs exactly once.
