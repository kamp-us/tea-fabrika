---
summary: When unrelated work can continue while one request keeps failing.
---

# Can unrelated work in one room continue?

Run `python3 -B progress.py` in this directory. The script uses only Python's standard library and asserts the results. One tick allows one attempt. This is a deterministic model with no external calls.

**Only uncommitted starts from different senders race.** Three authenticated requests have receipts in a single ordered inbox. A wants `t7`, N also wants `t7`, and C wants an unrelated `t8`. Assume the room can register these requests in order and recognize each as a separate start before trying the risky code. Registration saves the obligation to answer. It grants no name. Each start atomically checks and claims the name and records remaining work.

- **Receiver fault.** A crashes during preparation before routing or claiming a name. N can win. When A recovers it gets a name conflict.
- **Worker fault.** A has already committed its start. N loses even while A cannot finish. Healing lets A finish under the original id.

This interpretation tests [first committed start wins](https://github.com/kamp-us/tea-fabrika/issues/3687#issuecomment-7837027205) and [receipt versus start](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7861770054). Moving fallible preparation beyond an ordered intake is a **hypothesis**. If each accepted room input must finish before the next can start, FIFO applies and this escape is unavailable. Ordinary inbox messages, prior decisions and [ordered events](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7670136886) retain their ordering constraints.

## What ran

Each policy faces 128 traces per fault, two orders of N and C times all 64 repeating six-tick wake patterns, including total wake loss. The last column combines both faults. An independent guard checks every four ticks. A crashes on every attempt for 24 ticks. Lifting the fault for 24 further ticks tests whether recovery still finds A.

| Policy | C finished during receiver fault | C finished during worker fault | A had no recovery path after healing, both faults |
| --- | ---: | ---: | ---: |
| FIFO through completion | 0 | 0 | 0 |
| Split workers behind one FIFO receiver | 0 | 128 | 0 |
| Advance past the failed item | 128 | 128 | 256 |
| Rotate only when the attempt returns | 0 | 0 | 0 |
| Fetch oldest row before testing eligibility | 0 | 0 | 0 |
| Save the next turn before the attempt, choose among all eligible items | 128 | 128 | 0 |

The last policy retains each pending item until an atomic outcome or handoff. Before fallible work it moves the item to the back and defers another attempt for four ticks. Even a dead worker releases the single execution slot by the next tick. A skipped item still has a receipt, but no pending obligation or final answer. Without a guard and with all wakes lost, C never runs.

**Edges are a separate test.** Event 1 fails before any send decision. Event 2 from the same source is ready. The old `t7` then ends, a new holder starts, and event 1 recovers. Skipping loses event 1. Looking up the name again sends it to the new holder. Pinning the id alone still lets event 2 overtake event 1. Keeping the ordered dependency and the id yields two old-target-gone outcomes in sequence. No delivery was previously accepted by that target. [A prior receipt or final refusal would stand](https://github.com/kamp-us/tea-fabrika/issues/3644#issuecomment-7833339450).

## Where it breaks

- If the common reader fails before it can identify any request, a guard keeps retrying the same failure. Both fault tests then make zero progress. [Input decoding can fail before the journal saves a message](https://github.com/kamp-us/tea-fabrika/blob/fc4abe6c7/kalfa/program/src/internal/process.ts#L473-L485). The [hosted runner](https://github.com/kamp-us/tea-fabrika/blob/fc4abe6c7/kalfa/program/src/cloudflare/internal/runner.ts#L250-L267) already has an inbox entry at that point. A working entry reader could isolate a body-specific failure earlier. Worker isolation downstream cannot fix the decoder itself.
- If a hidden earlier item might be a prerequisite, order is unknown. Hold potentially dependent work. A readable id alone cannot establish independence. If current permission or pause state is unknown, hold any action needing that check. The model assumes those checks succeed. It does not test them.
- Under 24 distinct bad requests before N and C, even fair selection uses all 24 initial ticks on failures. With the same faults for 96 ticks, C finishes but failures use 92 ticks. Per-item delays give no aggregate cost or latency bound. The model assumes room for durable pending records and bounded, preemptible attempts. One uninterruptible attempt could retain the only slot.

The matrix explores 1,536 traces. The edge, guard, common-reader and burst examples are extra checks. Counts are simulated schedules, with no measured CPU, real journal, network, restart policy, quotas or external effects. The automatic attempts stress a proposal. [The recorded recovery policy](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7862666045) still requires approval after exhaustion.
