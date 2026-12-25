# join: log

## Guess, 08:02 UTC, before anything ran

I expect the five patches to compose with no logic conflict. They touch different places: the save of a step
(`w-doors`), the read of an old record (`w-contract`), the clock given to a step (`w-time`), the view's argument
(section 8) and the wiring's saved message (`w-sender`). I expect text conflicts only, where `w-doors` and
`w-time` both edit the function that runs one step. I expect about 50 kernel lines in all, and 155 of 155 kernel
tests still green, because each worker already kept them green alone.

What would prove me wrong: two patches that need the same line to say different things, a kernel test that goes
red only with two patches together, or a patch's own test that fails on the joined copy and passes on its own copy.
