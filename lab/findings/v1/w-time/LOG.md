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
