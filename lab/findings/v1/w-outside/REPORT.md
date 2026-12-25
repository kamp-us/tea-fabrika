# A program that starts work outside the process, on candidate 2

**The answer.** The API survives, and it can say "asked, not known", but only because the page works around a gap.
The same `Program.make` with `inputs`, `reads`, `events` and `outputs`, plus the kernel's `Command`, wrote a deploy
job in 185 lines with no cast and no kernel change (0 lines patched). All 17 moves ran against both kinds of worker,
9 tests of 9 pass, and every execution count I froze beforehand held. One prediction about Undo was wrong (move 15a).

**What the caller is promised.**

- `start` answers at once with the job and `status: "running"`. It never says `done`. Sent again under the same
  message id, it gives the same job and nothing runs twice.
- `status(job)` is a read, no step. It says one of `running`, `unknown`, `done`, `failed`, `canceled`, or `NoJob`.
  `unknown` means: asked, and not known whether the work ran.
- One `ended` event for each job that ends. `unknown` is not an end and says no event.
- With a worker that remembers request ids, the page asks again after a restart: one execution, always.
- With a worker that does not, the page refuses to ask again and says `unknown`. It never reports `done` or `failed`
  for work it did not see end. A hook (`report`) or a person (`again`) ends the job.

**What is not promised, and was measured.** A cancel can say `canceled` for work that ran (moves 5 and 17 with a
worker that does not remember). A worker's answer that does not fit leaves the job `running` with no sign (move 12),
and for good if the worker remembers that answer (move 16).

## Every move

R: the worker remembers request ids, the page resends. N: the worker does not, the page refuses. Counts are actual
executions, then answers from memory. The test is [`outside.test.ts`](./outside.test.ts), the worker is
[`worker.ts`](./worker.ts).

| #   | Move                                                | R   | N   | What the caller was told                                                               |
| --- | --------------------------------------------------- | --- | --- | -------------------------------------------------------------------------------------- |
| 0   | Control: start, the worker answers                  | 1/0 | 1/0 | `running`, then `done`, one event                                                      |
| 1   | Stop before the worker accepts, reopen              | 1/0 | 0/0 | R: `done`, one event. N: `unknown`, no event                                           |
| 2   | Stop after it accepts, before that is kept          | 1/1 | 1/0 | R: `done`, one event. N: `unknown`, no event                                           |
| 3   | Stop after the work is done, before the answer      | 1/1 | 1/0 | R: `done`, one event. N: `unknown`, no event                                           |
| 4   | The reply of `start` lost, sent again, same id      | 1/0 | 1/0 | The same job both times, one job on the list                                           |
| 5   | Cancel before the worker accepts                    | 0/0 | 1/0 | `canceled`, one event. N: the work ran anyway, its result was dropped                  |
| 6   | Cancel while the work runs                          | 1/0 | 1/0 | `canceled`, one event. The work was started and stopped                                |
| 7   | Cancel after the work is done                       | 1/0 | 1/0 | The typed failure `Ended`, the job stays `done`                                        |
| 8   | Cancel, then a late result by the hook              | 1/0 | 1/0 | `late`, the job stays `canceled`, no second event                                      |
| 9   | Reopen, then a late result by the hook              | 1/0 | 1/0 | `taken`, `done`, one event. The worker's own answer after it changes nothing           |
| 10  | The same result twice, then a different one         | 1/0 | 1/0 | `taken`, `same`, `late`. One event                                                     |
| 11  | A result that does not fit, by the hook             | 1/0 | 1/0 | A defect (`Die` with a schema issue), not a typed failure. The job is untouched        |
| 12  | A result that does not fit, by the worker           | 1/0 | 1/0 | Nothing. `running`, no step, no event. A warning in the host's log                     |
| 13  | Undo of `start`                                     | 1/0 | 1/0 | `Blocked, asked`. It stays the top of the history, also after the job is done          |
| 14  | Undo of a label while the job runs                  | 1/0 | 1/0 | `undone`. The label goes back, the job runs on and ends `done`                         |
| 15a | Label, the result lands, Undo of the label          | 1/0 | 1/0 | `undone`. The label goes back, `done` and the size stay (I predicted `Blocked, moved`) |
| 15b | Label, Undo, the result lands, Redo                 | 1/0 | 1/0 | `redone`. The label returns, `done` stays                                              |
| 16  | A worker's answer that does not fit, then a reopen  | 1/1 | 1/0 | R: `running` for good, the bad answer comes from memory each time. N: `unknown`        |
| 17  | The deciding case, then cancel of the `unknown` job |     | 1/0 | `canceled` and an `ended canceled` event, for work that ran                            |

A late result for a job that was undone cannot happen here: `start` cannot be undone. A late result for a canceled
job is moves 5 and 8.

The naive page, for contrast (the worker does not remember, the page resends): move 1 gives 1/0, moves 2 and 3 give
**2/0**, and the caller is told `done` once. Two real deploys behind one `done`.

## The shortest trace nobody can decide

Three things happen, and then the process is gone:

1. `start` is kept as one step: job 1 is `running`, and the request `work 1.0` is saved with it. The caller is told
   `{ job: 1, status: "running" }`.
2. `run` sends the request to the worker.
3. The process dies before any answer is kept.

The record now holds one step and one open request. It holds the same in two worlds:

- World A: the request never arrived. Executions: 0.
- World B: the worker accepted it and ran the work. Executions: 1.

The test asserts that the record and the read are equal in both. The worker does not remember ids, so asking it
again tells nothing and runs the work. No local algorithm can choose:

| On reopen the page         | World A | World B | The caller is told         |
| -------------------------- | ------- | ------- | -------------------------- |
| asks again (naive)         | 1       | **2**   | `done`                     |
| gives up and says `failed` | 0       | 1       | `failed`, wrong in world B |
| refuses and says `unknown` | 0       | 1       | `unknown`, right in both   |

**The honest answer.** `status(1)` reads `{ job: 1, what: "site", label: "site", status: "unknown" }`. No event is
said. `start` had already answered `running`, which was true when it was said. From there:

- the outside reports by the hook: `report` answers `taken`, the job is `done`, one event, executions stay at 1;
- or a person looks outside, sees nothing, and sends `again`: a new request with a new id, executions 1 in all.

So yes, the API lets the program say "asked, not known". It does not help the program know when to say it.

## What the API lacked

1. **`run` is not told that it runs a request again.** The kernel runs an open request again on reopen under the
   same id and passes `run` only that id. The page cannot tell a first send from a second. My way around it is 4
   lines: a `life` made when the layer is built, carried in the request's payload, compared in `run`. It is a
   trick: a host that builds the layer twice in one process would trip it. Smallest cure, not built: the kernel
   says `request.again` (it already keeps `tries` on the saved request), or `Command.make` takes
   `reopen: "resend" | "refuse"`. How sure: sure of the gap, fairly sure of the cure.
2. **`unknown` is the page's own word.** Nothing in the contract of a command says that a request can end as "not
   known". Each page will invent it, or forget it and resend. The default today is the unsafe one for a worker that
   does not remember.
3. **A bad answer from outside is silent** (moves 12 and 16, the same finding as REPORT section 6, still true). The
   kernel knows the request is stuck (`requests`, `retry` and `abandon` exist on the process), and the page cannot
   read that, so `status` cannot say it.
4. **A bad payload to an input is a defect, not a declared failure** (move 11). A hook is called by machines, so
   this is the common case for it.
5. **A read cannot fail with a typed failure.** `status` of a job that is not there had to put `NoJob` into its
   success type.
6. **Cancel and "did it run" are two facts and the page has one field.** Moves 5 and 17 say `canceled` for work
   that ran. This is my page's fault more than the API's: a job should keep `ran: yes, no, unknown` apart from its
   status. The API did not stop me from writing the weaker page.

What held with no help: the answer of `start` under the same message id, the request kept with the step, one event
per end, `Blocked, asked` for `start`, and Undo of a later label that leaves the result alone.

## The page's code, in full

```ts
/**
 * A program that starts work outside the process: a deploy, by a fake worker. On candidate 2's `Program.make`, with
 * the kernel's `Command` for the outside work. One page, two policies: `resend` for a worker that remembers request
 * ids, `refuse` for one that does not.
 */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import { Command } from "../../../candidates/joined/kalfa/index.ts";
import * as Sequence from "../../../candidates/joined/lib/Sequence.ts";
import * as Undo from "../../edits/lib/Scoped.ts";
import { Program, State } from "../candidate2/kalfa.ts";
import * as UndoContract from "../candidate2/UndoContract.ts";
import { stop, submit } from "./worker.ts";

/**
 * `running`: asked in this life of the process. `unknown`: asked, and not known. The process stopped before it kept an
 * answer, and the worker may or may not have run the work. `done`, `failed`, `canceled`: ended.
 */
const Status = Schema.Literals(["running", "unknown", "done", "failed", "canceled"]);
const Job = Schema.Struct({
  job: Schema.Int,
  what: Schema.String,
  label: Schema.String,
  status: Status,
  size: Schema.optionalKey(Schema.Int),
});
const Seen = Schema.Union([Job, Schema.TaggedStruct("NoJob", { job: Schema.Int })]);
export class NoJob extends Schema.TaggedError<NoJob>()("NoJob", { job: Schema.Int }) {}
export class Ended extends Schema.TaggedError<Ended>()("Ended", {
  job: Schema.Int,
  status: Status,
}) {}
/** Why outside work gave no result. `unknown` is the page's own: it did not ask the worker a second time. */
class NoResult extends Schema.TaggedError<NoResult>()("NoResult", {
  why: Schema.Literals(["unknown", "stopped", "broke"]),
}) {}

export const Deploys = Program.make("deploys", {
  inputs: RpcGroup.make(
    // The honest answer: the job and that it was asked for. Never `done`.
    Rpc.make("start", { payload: { what: Schema.String }, success: Job }),
    Rpc.make("cancel", {
      payload: { job: Schema.Int },
      success: Job,
      error: Schema.Union([NoJob, Ended]),
    }),
    Rpc.make("label", {
      payload: { job: Schema.Int, label: Schema.String },
      success: Job,
      error: NoJob,
    }),
    // The outside tells a result by itself (a hook). This is how an `unknown` job gets to an end.
    Rpc.make("report", {
      payload: { job: Schema.Int, size: Schema.Int },
      success: Schema.Literals(["taken", "same", "late"]),
      error: NoJob,
    }),
    // A person who looked outside and saw no work asks again, under a new request id.
    Rpc.make("again", {
      payload: { job: Schema.Int },
      success: Job,
      error: Schema.Union([NoJob, Ended]),
    }),
  ).merge(UndoContract.inputs),
  reads: RpcGroup.make(Rpc.make("status", { payload: { job: Schema.Int }, success: Seen })),
  events: { ended: Schema.Struct({ job: Schema.Int, status: Status }) },
  outputs: { jobs: Schema.Array(Job), ...UndoContract.outputs },
});

let lives = 0;
export const deploysLayer = (policy: "resend" | "refuse") =>
  Deploys.toLayer(
    Effect.gen(function* () {
      const jobs = yield* State.make("jobs", { schema: Schema.Array(Job), defaultValue: () => [] });
      const ids = yield* Sequence.make("job-ids");
      const edits = (yield* Undo.make("edits")).over([jobs], { restores: [] });
      // This life of the process. The kernel does not tell `run` that it runs a request again, so each request
      // carries the life that asked for it.
      const life = `${Date.now()}.${++lives}`;
      const find = (job: number) =>
        Effect.flatMap(State.get(jobs), (all) => {
          const found = all.find((one) => one.job === job);
          return found === undefined ? Effect.fail(new NoJob({ job })) : Effect.succeed(found);
        });
      /** Ends a job that is open in one of `from`, and says so in an event. Anything else changes nothing. */
      const settle = (
        job: number,
        from: ReadonlyArray<typeof Status.Type>,
        to: Partial<typeof Job.Type> & { readonly status: typeof Status.Type },
      ) =>
        Effect.gen(function* () {
          const did = yield* State.modify(jobs, (all) => [
            all.some((one) => one.job === job && from.includes(one.status)),
            all.map((one) =>
              one.job === job && from.includes(one.status) ? { ...one, ...to } : one,
            ),
          ]);
          if (did && to.status !== "unknown" && to.status !== "running")
            yield* Deploys.emit("ended", { job, status: to.status });
          return did;
        });
      const work = yield* Command.make("work", {
        payload: { job: Schema.Int, life: Schema.String },
        success: Schema.Struct({ size: Schema.Int }),
        error: NoResult,
        mode: "concurrent",
        run: ({ job, life: asked }, request) =>
          // Asked in an earlier life and never answered: the request may have reached the worker. A worker that does
          // not remember ids would run it twice, so the page does not ask.
          policy === "refuse" && asked !== life
            ? Effect.fail(new NoResult({ why: "unknown" }))
            : Effect.tryPromise({
                try: () => submit(request.id, job),
                catch: (error) =>
                  new NoResult({ why: String(error).includes("Stopped") ? "stopped" : "broke" }),
              }),
        onSuccess: ({ size }, { job }) =>
          settle(job, ["running", "unknown"], { status: "done", size }),
        onFailure: ({ why }, { job }) =>
          why === "unknown"
            ? settle(job, ["running"], { status: "unknown" })
            : settle(job, ["running"], { status: why === "stopped" ? "canceled" : "failed" }),
      });
      const halt = yield* Command.make("halt", {
        payload: { job: Schema.Int },
        success: Schema.Void,
        mode: "concurrent",
        run: ({ job }) => Effect.promise(() => stop(job)),
        onSuccess: () => Effect.void,
      });
      const open = (job: typeof Job.Type) =>
        job.status === "running" || job.status === "unknown"
          ? Effect.succeed(job)
          : Effect.fail(new Ended({ job: job.job, status: job.status }));
      return {
        outputs: { jobs: State.get(jobs), ...edits.outputs },
        reads: {
          status: ({ job }) =>
            Effect.map(
              State.get(jobs),
              (all) => all.find((one) => one.job === job) ?? { _tag: "NoJob" as const, job },
            ),
        },
        inputs: {
          start: Effect.fnUntraced(function* ({ what }) {
            const job = { job: yield* ids.next, what, label: what, status: "running" as const };
            yield* State.update(jobs, (all) => [...all, job]);
            yield* Command.request(work, { job: job.job, life });
            return job;
          }),
          cancel: Effect.fnUntraced(function* ({ job }) {
            yield* Effect.flatMap(find(job), open);
            yield* settle(job, ["running", "unknown"], { status: "canceled" });
            yield* Command.request(halt, { job });
            return yield* Effect.orDie(find(job));
          }),
          label: Effect.fnUntraced(function* ({ job, label }) {
            yield* find(job);
            yield* State.update(jobs, (all) =>
              all.map((one) => (one.job === job ? { ...one, label } : one)),
            );
            return yield* Effect.orDie(find(job));
          }),
          report: Effect.fnUntraced(function* ({ job, size }) {
            const found = yield* find(job);
            if (found.status === "done")
              return found.size === size ? ("same" as const) : ("late" as const);
            const did = yield* settle(job, ["running", "unknown"], { status: "done", size });
            return did ? ("taken" as const) : ("late" as const);
          }),
          again: Effect.fnUntraced(function* ({ job }) {
            const found = yield* find(job);
            if (found.status !== "unknown") return yield* new Ended({ job, status: found.status });
            yield* State.update(jobs, (all) =>
              all.map((one) => (one.job === job ? { ...one, status: "running" as const } : one)),
            );
            yield* Command.request(work, { job, life });
            return yield* Effect.orDie(find(job));
          }),
          ...edits.inputs,
        },
      };
    }),
  );
```

## What this cannot tell us

- The worker is a module in the same Node process. "The process died" is the harness's `kill` plus a line that is
  cut at a chosen point. No real process was killed, and no real network lost a packet.
- One program, by one author, in half an hour. Nothing here is about size or about a second author.
- No clock: a worker that never answers leaves a job `running` forever. I did not try a timeout, the `retry`
  schedule of a command, or `abandon`.
- I did not measure Undo of `cancel` (it asks for outside work too, so I expect `Blocked, asked`), bytes on record,
  or two processes that share one worker.
- `refuse` also says `unknown` when the process died before it sent anything. That is honest, and it costs a
  person's look or a hook for every such job. I did not count how often that would be.
- Whether `unknown` belongs in the kernel or on each page is a design call. This shows the need, not the place.
