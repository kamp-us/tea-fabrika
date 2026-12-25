# outside-service: log

## Guess, written before any run (08:03 UTC)

1. Making the worker a service is small: about 15 changed lines in a copy of `Deploys.ts`. The program asks for a
   `Worker` tag in its build effect, and the `Layer` given at open decides which worker it is.
2. A preview opened on a copy of the folder with a worker that sends nothing leaves the real recorder at 0, also
   when the preview is thrown away.
3. An adopted preview is the hard part. I expect the copied folder to hold the job as `done` (the quiet worker
   answered), so after adoption the real worker is never asked. The work is believed done and never done. To do it
   once for real, the quiet worker must not answer, or must answer in a way the program can tell apart.
4. Leaks that stay: a plain `Effect.promise` in a step that calls the module (the service cannot stop it), a timer
   started in the preview process, and a second program in the same process that still imports the module.

What would prove me wrong: the real recorder above 0 after a rejected preview that uses only the service (guess 2),
or an adopted preview whose job is `done` and whose real worker ran it exactly once with no extra code (guess 3).

## What happened

- First run: 10 of 12 failed with `NotOpened: Service not found: lab/x/outside-service/Worker`. I gave the worker
  with `Layer.provide(deploysLayer(policy), worker)`. That does not reach the program: `toLayer` only stores the
  build effect, and the kernel runs it later, when the process is opened, in the runtime's own context. Fixed by
  `Layer.merge(deploysLayer(policy), worker)`, so the worker is in the runtime. Decided: keep merge, since it needs
  no change to the kernel or the wiring.
- Second run: 1 failed. A step that awaits the imported worker is stopped by the kernel (`Stopped`: the step
  waits). I split it in two tests: a step that fires and does not wait (leaks, passes), and one that waits
  (stopped, and the request had already gone out).
- Then 12 passed and 1 expected failure, three runs in a row. `npx tsc --noEmit -p findings/v1` is clean.
- Decided: two quiet workers, `silent` (never answers) and `pretend` (answers done). The brief's "believed was
  done" question needs the second.
- Not run: a preview of A that sends to a real B by `w-talk`'s way. No time. The second-program test here is the
  simpler case of a host that opens one of two programs with the real worker.
