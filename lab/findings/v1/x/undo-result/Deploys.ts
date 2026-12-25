/**
 * A program that starts work outside the process: a deploy, by a fake worker. On candidate 2's `Program.make`, with
 * the kernel's `Command` for the outside work. One page, two policies: `resend` for a worker that remembers request
 * ids, `refuse` for one that does not.
 */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import { Command } from "../../../../candidates/joined/kalfa/index.ts";
import * as Sequence from "../../../../candidates/joined/lib/Sequence.ts";
import { Program, State } from "../../candidate2/kalfa.ts";
import * as UndoContract from "../../candidate2/UndoContract.ts";
import { stop, submit } from "../../w-outside/worker.ts";
import * as Undo from "./Scoped.ts";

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
/**
 * How Undo is kept away from a result of outside work.
 * `none`: as `w-outside`. `state`: the jobs do not go back, and labels live in a state of their own that does.
 * `input`: `report` is marked as recording outside work. `said`: a step that said an event does not go back.
 * `page`: the page's own `undo` refuses when the next edit is `report`.
 */
export type Way = "none" | "state" | "input" | "said" | "page";
export const deploysLayer = (policy: "resend" | "refuse", way: Way = "none") =>
  Deploys.toLayer(
    Effect.gen(function* () {
      const jobs = yield* State.make("jobs", {
        schema: Schema.Array(Job),
        defaultValue: () => [],
        reversible: way !== "state",
      });
      const labels = yield* State.make("labels", {
        schema: Schema.Record(Schema.String, Schema.String),
        defaultValue: () => ({}),
      });
      const labeled = Effect.zipWith(State.get(jobs), State.get(labels), (all, names) =>
        all.map((one) => ({ ...one, label: names[one.job] ?? one.label })),
      );
      const ids = yield* Sequence.make("job-ids");
      const edits = (yield* Undo.make("edits", {
        ...(way === "input" ? { records: ["report"] } : {}),
        ...(way === "said" ? { said: "block" as const } : {}),
      })).over([way === "state" ? labels : jobs], { restores: [] });
      // This life of the process. The kernel does not tell `run` that it runs a request again, so each request
      // carries the life that asked for it.
      const life = `${Date.now()}.${++lives}`;
      const find = (job: number) =>
        Effect.flatMap(labeled, (all) => {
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
        outputs: { jobs: labeled, ...edits.outputs },
        reads: {
          status: ({ job }) =>
            Effect.map(
              labeled,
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
            if (way === "state") yield* State.update(labels, (all) => ({ ...all, [job]: label }));
            else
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
          ...(way === "page"
            ? {
                undo: ({ edit }: { readonly edit: string }) =>
                  Effect.flatMap(edits.choice, (next) =>
                    next._tag === "Ready" && next.of === "report"
                      ? Effect.succeed("blocked" as const)
                      : edits.undoThe(edit),
                  ),
              }
            : {}),
        },
      };
    }),
  );
