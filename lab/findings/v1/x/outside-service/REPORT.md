# outside-service: the worker as a service that a preview can swap

## The answer

Yes, and it is small. In a copy of `Deploys.ts` the worker becomes a service with 2 changed lines, plus a 32 line
`Worker.ts`. A preview opened on a copy of the folder with a worker that sends nothing leaves the real recorder at
0, rejected or not. An adopted preview's work is done once for real, but only if the quiet worker never answered.
If the quiet worker said "done", the job stays `done` after adoption, the record holds an `ended` event for work
that never ran, and no input of the program can open it again. So a preview worker must stay silent, not pretend.

The service does not close the hole. It only moves work that asks for the service. A step that imports the worker
still sends for real, the compiler does not notice a missing worker, and a timer outlives the reject.

## The numbers

13 tests in `service.test.ts`: 12 pass, 1 is `it.fails` (the wanted behavior the code lacks). Three runs in a row
gave the same. Run from `lab/`: `npx vitest run findings/v1/x/outside-service --maxWorkers=2`.
`npx tsc --noEmit -p findings/v1` is clean. The recorder is `worker` in `../../w-outside/worker.ts`, read as real
runs and requests that arrived.

| Case                                                       | Real recorder    | What the program says                  |
| ---------------------------------------------------------- | ---------------- | -------------------------------------- |
| Control: real worker, one job, then a reopen               | 1 run, 1 arrived | `done`, size 100, 1 event              |
| Rejected preview, silent worker (2 starts, 1 cancel)       | 0 run, 0 arrived | original still has 1 job, 1 event      |
| Rejected preview, pretend worker (the same moves)          | 0 run, 0 arrived | the same                               |
| Adopted preview, silent worker, policy `resend`            | 1 run, 1 arrived | `done`, size 100, one `ended` for it   |
| The same, then the same message id again, then a reopen    | still 1 run      | the same job 2, no new event           |
| Adopted preview, silent worker, policy `refuse`            | 0 run            | `unknown`; `again` then gives 1 run    |
| Adopted preview, pretend worker, then a reopen             | 0 run, 0 arrived | `done`, size 0, an `ended` event       |
| The same, then `again` and `report` with the real size     | 0 run            | `again` fails `Ended`, `report` `late` |
| Opened with no worker at all                               | nothing          | `NotOpened`, at open; `tsc` is clean   |
| Leak: a step calls the imported `submit`, does not wait    | 1 run, 1 arrived | step kept; quiet worker saw 0          |
| Leak: the same, and the step waits                         | 1 run, 1 arrived | program `Stopped`, after the request   |
| Timer in a rejected preview, asks the service              | 0 run            | fires after the folder is gone         |
| Timer in an adopted preview                                | 0 run            | step kept, work never asked, lost      |
| Second program in the preview, opened with the real worker | 1 run, 1 arrived | first program's quiet worker saw 1     |

## The smallest code that shows it

The whole change to the program (`diff ../../w-outside/Deploys.ts Deploys.ts`, apart from import paths):

```ts
import { Worker } from "./Worker.ts"; // was: import { stop, submit } from "./worker.ts"
// in the build effect:
const { stop, submit } = yield * Worker;
```

The service and its workers, in `Worker.ts`:

```ts
export class Worker extends Context.Service<Worker, { submit: ...; stop: ... }>()("lab/x/outside-service/Worker") {}
export const real = Layer.succeed(Worker, { submit, stop });
export const silent = Layer.succeed(Worker, { submit: () => new Promise<never>(() => {}), stop: ... });
```

And the open. The worker goes beside the program, not under it:

```ts
open(dir, Deploys, Layer.merge(deploysLayer(policy), silent)); // a preview
open(dir, Deploys, Layer.merge(deploysLayer(policy), real)); // the real thing, or an adopted preview
```

Why adoption works with the silent worker: the request for outside work is saved by the kernel's `Command` and has
no answer in the copied folder. Opened with the real worker, the kernel runs the saved request again, under the
same request id. With policy `refuse` the program sees a request from an earlier life and marks the job `unknown`
instead, and a person asks `again`. Both are the same paths as a process that died, which `w-outside` already
tested. A preview with a silent worker looks to the program like a crash before the worker accepted.

## My guesses

1. About 15 changed lines. Wrong, too high: 2 lines in the program, 32 in a new file.
2. A rejected preview leaves the recorder at 0. Right, for both quiet workers.
3. The adopted preview is the hard part, and a quiet worker that answers loses the work. Right. The silent worker
   gives exactly once for real with no extra code, which is the half I hoped for.
4. Leaks: a plain effect, a timer, a second program. Partly wrong. The timer that asks the service does not reach
   the real worker. It leaks the other way: in a rejected preview it fires after the reject, and in an adopted
   preview the work is lost, because a timer is not saved.

Two wrong assumptions not in the guess:

- `Layer.provide(deploysLayer(policy), worker)` does not give the program its worker. First run: 10 of 12 failed
  with `Service not found`. `toLayer` stores the build effect and the kernel runs it at open in the runtime's
  context, so the worker must be merged into what the runtime is made of.
- I thought a missing worker would be a compile error. `toLayer` returns `Layer<any, never, never>`, so what the
  build effect asks for is erased. A host that forgets the worker learns it at open, as `NotOpened`.

## What still leaks

- **A plain effect in a step.** `Effect.sync(() => void submit(...))` with the imported worker runs for real in a
  preview that was given the silent worker. Nothing ties a step to the service. A step that waits is stopped by
  the kernel, but the request has gone out by then: 1 run.
- **A timer.** It is outside the record. Rejected: it fires 200 ms after the folder was deleted, into the quiet
  worker. Adopted: the step is kept, the same message id answers from the record, and the work is never asked.
- **A second program.** Each program gets its worker from the layer its host merges. One program opened with the
  real worker in the preview process sends for real: 1 run, while the first program's quiet worker saw its 1.
  In the lab's `open` each program has its own runtime, so one layer does not cover both.
- **A pretended answer.** Not a leak to the outside, but a false record that adoption makes real.

## How sure

Sure of the counts: small, the same three times, and the control and the crash paths match `w-outside`. Fairly
sure the silent worker is the right preview worker for `Command` work. Less sure about the second program: I
tested a host mistake, not one program that sends to another.

## What this cannot tell us

- Whether a preview is of any use when its jobs never finish. A page that shows only `running` may not let a
  person judge the proposal. A worker that answers, with the answers thrown away at adoption, was not built.
- What happens when A in a preview sends to a real B by `w-talk`'s way. Not run.
- Anything about a real outside service. The worker here is a module in the same process, and its recorder is
  shared by every test in the file.
- Whether the type hole can be closed in `toLayer` without breaking the 155 kernel tests. Not tried.
- Adoption here is "open the copied folder with the real worker". An original that moved on while the preview ran
  was not tested.
