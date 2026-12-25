# join: log

## Guess, 08:02 UTC, before anything ran

I expect the five patches to compose with no logic conflict. They touch different places: the save of a step
(`w-doors`), the read of an old record (`w-contract`), the clock given to a step (`w-time`), the view's argument
(section 8) and the wiring's saved message (`w-sender`). I expect text conflicts only, where `w-doors` and
`w-time` both edit the function that runs one step. I expect about 50 kernel lines in all, and 155 of 155 kernel
tests still green, because each worker already kept them green alone.

What would prove me wrong: two patches that need the same line to say different things, a kernel test that goes
red only with two patches together, or a patch's own test that fails on the joined copy and passes on its own copy.

## What happened

- 08:03. The four patches apply with no conflict. View's argument is in the lab's kernel already.
- 08:04. Kernel suite on the joined kernel: 152 pass, 3 fail. One patch alone each: C2 and M1 from `w-doors`, T1 from `w-time`.
- 08:06. Own tests: 93 of 104. `w-sender`'s kill test fails under `w-doors` alone.
- 08:07. `join.test.ts`: a replayed step reads the old message's time. Formatter rewrote the kernel copy, so I
  rebuilt it with `build.sh` and keep it unformatted, as `w-doors/kernel` is.
- Decided: the replay patch counts as part of `w-doors`. The sender stays wiring.
- 08:11. T1: printed the look's saved time on both kernels. The guess was right.
- 08:16. All of `findings/v1` on both kernels: 15 more tests change, 13 under `w-doors` alone, 2 under `w-contract` alone.
