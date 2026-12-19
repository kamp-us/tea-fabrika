---
summary: When two valid graph edits can create an uncapped loop.
---

# Two safe edits can complete an uncapped loop

From the checkout root with dependencies installed, run

```sh
node .kalfa/research/room-recovery/graph/check.mjs
```

Tested at `fc4abe6c7` with Node 26.13.0. The script uses the repository’s
in-memory Ledger through its real `RemoteLedger` API. It simulates checks and
worker interleavings. Each named step accepts `tick` and emits one new
`pulse` per input. All participants have access. No edge has a cap or asks
a person. Assume no starts, stops, renames, permission changes or faults.

With two running steps, submit these two independent requests.

```text
@x: pulse -> @y.tick
@y: pulse -> @x.tick
```

Each passes alone. If both are saved, a single `@x tick` can produce a
fresh event on each trip around the loop. Ordered delivery and duplicate
suppression do not stop new work. The second case starts with y → z and
w → x. Even adding x → y and z → w, whose endpoints do not overlap,
completes a loop. The control removes w → x, leaving an open chain.

Lowercase a and b read and check. Uppercase A and B attempt the corresponding
commit. Enumerating all six orders with each read before its commit gives
these counts of invalid final graphs.

| Policy | Opposite edges | Disjoint endpoints | Open chain |
| --- | ---: | ---: | ---: |
| Save both prior checks without a revision guard | 4/6 | 4/6 | 0/6 |
| On conflict, refresh only the revision | 4/6 | 4/6 | 0/6 |
| On conflict, read the graph and check the edit again | 0/6 | 0/6 | 0/6 |

The failing orders are `abAB`, `abBA`, `baAB` and `baBA`. Even `abAB`
checks and commits in submission order. Strictly serial turns (`aAbB`
or `bBaA`) already prevent this race. Ordering the writes alone does less.
The last policy accepted both valid edits in every open-chain trial.
These counts describe schedules, not probabilities.

The [cap rule](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7830599361)
forbids these loops. The [conditional append rule](https://github.com/kamp-us/tea-fabrika/blob/fc4abe6c7/.kalfa/decisions/0090-a-program-on-cloudflare-reads-decides-and-appends-with-an-expected-revision.md)
already says to read and decide again. Keep the decision in the ordinary flow
program. A single stream suffices here because it contains every changing fact
in the model. A revision there says nothing about grants or stops recorded
elsewhere. The check covers these tiny graphs only. It does not exercise a
fabsh parser, deployed flow, real permission decisions, delivery or crash recovery.
