# How the contenders are judged

Written at 22:25 UTC on 24 December, before any contender reported, so the results cannot shape the yardstick.

The house rule is to judge a design by its properties and never by its size
(`.kalfa/guidelines/practice/designing.md`). Size is reported as a fact beside the verdict.

## The five properties, in order of weight

1. **What holds.** The twelve questions of [`SPEC.md`](../SPEC.md), each with the builder's test and then a second
   verdict from a worker who did not build it. A row counts as "holds" only when the second worker could not break it.
   T2 (crash at every point), T4 (concurrency), T7 (evolution), T8 (identity) and T9 (undo) weigh most, since they are
   what the owner asked about.
2. **What is lost.** Each guarantee that today's `@kalfa/program` pins with a law
   (`upstream/kalfa-today/REPORT.md`) is marked kept, kept by Effect, or lost. A model that drops a guarantee says which
   product behavior goes with it.
3. **How it reads.** Notes, Watch and Brief are read by workers who are not told which model wrote them. They rank the
   programs and say what confused them. Then a fresh, weaker agent gets only the model's one page and the Notes program
   and is asked for three changes. We count how many it gets right the first time, by hidden tests.
4. **How it fails.** The compile error a newcomer sees for the five likeliest mistakes. What a person is told when a
   step fails, when saved data is newer than the code, and when a message cannot be delivered.
5. **What it leans on.** Each upstream module used, its stability marker, and how deep into its internals the kernel
   reaches. A model that needs a private field of Effect is weaker than one that uses a documented service.

## Facts reported beside the verdict

- Owned lines (kernel, no tests, no comments) and owned concepts (public names Effect does not already teach).
- Lines of each program and each library.
- Time to start one process and to handle 1,000 inputs, on this box.

## What would falsify the hypothesis

The hypothesis is that Kalfa can be a thin layer that hands the programming model to Effect. It is wrong, or needs
narrowing, if any of these shows up with a test:

- Every model that keeps T2 and T9 needs an owned kernel about as large as today's, whatever upstream module it uses.
- The upstream durable modules cannot be made to keep "a stop at any step is the same run as no stop" without owning
  their storage or reaching into their internals.
- The models that hand over the most read worst, or an agent changes them least reliably.
- The guarantees Kalfa pins today that Effect has no counterpart for are most of the list, not a short tail.

## What this rubric cannot tell us

- How a model behaves on Cloudflare Durable Objects or in a browser tab. The lab runs on Node only.
- Cost at real load, or over months of saved data.
- Whether people, as opposed to agents, prefer one reading over another. The readers are agents.
