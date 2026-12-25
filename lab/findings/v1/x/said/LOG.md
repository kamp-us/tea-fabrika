# said: the guess, written before any run

Read so far: the kernel's `Process.ts` and `Store.ts`, the hand-made door, `listen/Listen.ts`, the reports named in
the brief. Nothing was run.

**What I noticed while reading.** The kernel has two near misses. `process.events` is public, starts at the first event
and never ends, and it gives no place. `process.store.said(after)` takes a place and gives places, but it never ends
either, and it is marked internal. So the missing thing is an end, not a reader.

**What I expect.**

1. The call is `process.said(from)` and gives `{ events: [{ at, index, event }], next }`. A place is the number of a
   saved step. 15 to 25 lines in the kernel, in two files.
2. The kernel's own suite says the same on the copy: 155 pass, 2 skip.
3. The door passes the judge on the call. It loses 1 import and the disk reading, but fewer than 5 lines: the kit was
   doing the work out of sight.
4. In `Listen.ts` it takes over `caughtUp` and the until-logic, about 10 lines. The live loop stays on the stream.
5. A copy that was taken over answers with the truth, since the read goes to the store and not to memory. A refused
   step and a failed step say nothing. A step that died says nothing, and the process stops, but the call still answers.
6. A place beyond the end would be silent if nothing is done, which is the deaf listener of `listen/`. The call should
   die with a clear message. A negative place dies too.
7. On 10,000 steps: slower than the kit's read, by 2 to 5 times, since it goes through the ledger's schema and
   decodes each event. Under 300 ms. From a place near the end: a few ms, where the kit always reads all.
8. It belongs in the kernel, because a library must use what is marked internal. A library of about 15 lines can do
   the same over `process.store`.

**What would prove me wrong.** The library over today's kernel gives the same answers in every attack with no more
lines than the patch: then no kernel change is needed but making `store.said` public. Or the door's judge fails because
the call gives decoded events where the kit gives saved ones.
