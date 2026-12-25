# join2: log

## Guess, 08:23 UTC, before anything ran

- The message id joins the kernel with no text conflict, in 4 to 6 lines, and moves no test that `join/` had green.
- A refused step and its replay by a person see the **same message id** and **two different numbers**, because the
  replay hands the old entry to the same function with only its place changed. So an id made from the message id is
  stable across the replay, and one made from the number is not.
- After a reopen, a step that never finished runs with the same id, the same number and the same saved time.
- A view's declared failure passes through from outside with all patches in. In a step it takes the writes back.
- A resend of a message whose first step was refused gives the old refusal for good, even after a good replay. The
  sender then never learns that the replay worked. I expect this to be the worst real finding.
- The claim "no test fails because of two patches together" holds for the tests that exist. It breaks for a test
  nobody wrote: the step's time and the message are module variables, so a start step, or a second process in the
  same host, reads what the last step of another process left there. And `outdated` with a replay: a replayed
  record whose reply no longer reads is given raw, not as `outdated`.

What would prove me wrong: a new red test on my kernel that is green on `join/`'s, a replay that sees another id,
or a second process whose first step reads no time and no message of the first one.

## What happened

- 08:23. The message id joins with no conflict. I put the message and the time in the process, not in the module.
- 08:24. 13 of the first 14 attacks passed as written, and the one that failed was my test (its list was not emptied).
- 08:25. Race: 99 of 100 and 23 of 6,000 steps read another process's time on `join/kernel`, 0 on mine.
- 08:26. The two pairs about time are green alone and red together. The pin test goes red on a kernel with a defect.
- 08:30 to 08:39. The rest of the lab on both kernels, and each file that fails on each patch alone. My first try at
  that ran whole folders and hit its time limit, so I ran the failing files alone.
- Decided: the kernel copy stays unformatted, as `join/kernel` is. Its times and refusals are not changed, only shown.
