# Log of w-time

Written before each run. Times are UTC.

## 06:56 Hypotheses, before any run

Read first: `Step.Whole.at` in the kernel is the place of the message in the record (a whole number), not a time. No
step has a saved time. The kernel never gives a `Clock` to a handler, so a handler gets whatever clock the host's
runtime holds.

1. **Reading the time in a handler.** I expect `Clock.currentTimeMillis` in a handler to give the host's clock (the wall
   clock in production). I expect the same message id sent again to give the first reply, also after a reopen, because
   the reply is on record and the handler does not run again. I expect the step's record to hold no time at all.
   Control: a handler that reads no clock.
2. **A timer, three ways.** (a) `run` sleeps 30 minutes: I expect a kill at minute 10 to make it fire at minute 40,
   because the sleep starts again. (b) the due time is read in the step and kept in the request's payload, `run` sleeps
   until then: I expect minute 30, and a reopen at minute 45 to fire at once and once. 100 timers: I expect the default
   `queue` mode to be fine for (b) with one length of timer and wrong for mixed lengths, and `mode: "concurrent"` to
   run them side by side. Dropping: I expect no way to take a request back, so the answer must be ignored.
   (c) upstream's `DurableClock`: read only, if time allows.
3. **Undo and time.** Argued from 2, not run, unless time allows.
4. **A window** and 5. **an upstream library with a time to live**: only if time allows. The session has 25 minutes.

The test clock is a small clock of my own that lives outside the process, so that it lasts over a kill and a reopen
(upstream's `TestClock` lives in one runtime and starts again at zero). Sleeps under one minute use the real timer, so
that the kernel's own short waits (the store's recheck) still work.

## 06:58 Results of 1, 2 and 4

All as expected, 13 of 13. One wrong guess of mine in a test, not in a hypothesis: I counted 3 rows of steps after a
dropped timer answered and there were 5 (opening a process is a row too). The test now counts the rows before and
after.

## 06:59 The cure, before the run

Hypothesis: 7 small edits to `Process.ts` are enough. The time is read when a message is taken in and saved in its
body. The step is given that time as `Clock`. I expect all 13 tests to pass on the copy too, and one new test to tell
the two kernels apart: a handler that runs 4 seconds after its message came reads the later time today, and the time
of the message on the copy. Result: so, 14 of 14 on both.

## 07:00 What did not run

Experiment 2 (c) and experiment 5 were read in upstream's source and not run. Experiment 3 has no test of its own. A
real kill in the middle of a step did not run: the test moves the clock inside the handler in its place.

## 07:01 Experiment 5 after all, before the run

Read first: `Persistence.layerKvs` takes `Clock` once when its layer is built. Hypothesis: it works over `Kv.ts` with
the handler's clock (kept inside the minute, gone after, over a reopen), and on the copy with the cure it still judges
by the host's clock, because the layer is built at construction. Result: so, 16 of 16 on both kernels. The note above
that says experiment 5 did not run is out of date.
