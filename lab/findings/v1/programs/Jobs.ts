/**
 * Q6, the third program that is not Notes: work outside the process. `start` asks for a fetch and answers at once with
 * the job's id. The result comes later, as a step of its own.
 */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import { Command } from "../../../candidates/joined/kalfa/index.ts";
import * as Sequence from "../../../candidates/joined/lib/Sequence.ts";
import { Program, State } from "../../author/kalfa.ts";
import * as Undo from "../../edits/lib/Scoped.ts";

const Job = Schema.Struct({
  id: Schema.Int,
  url: Schema.String,
  status: Schema.Literals(["running", "done", "failed", "cancelled"]),
  size: Schema.optionalKey(Schema.Int),
});
export class FetchFailed extends Schema.TaggedError<FetchFailed>()("FetchFailed", {
  message: Schema.String,
}) {}
export class NoJob extends Schema.TaggedError<NoJob>()("NoJob", { id: Schema.Int }) {}

/** The outside world, for a test: what a fetch gives, a gate to hold it, and how often it ran. */
export const outside: {
  size: number;
  fails: boolean;
  hold: Promise<void> | undefined;
  runs: Array<string>;
} = {
  size: 100,
  fails: false,
  hold: undefined,
  runs: [],
};

export const Jobs = Program.make("jobs", {
  inputs: RpcGroup.make(
    Rpc.make("start", { payload: { url: Schema.String }, success: Schema.Int }),
    Rpc.make("cancel", { payload: { id: Schema.Int }, success: Job, error: NoJob }),
    Rpc.make("undo", { payload: Undo.Edit, success: Undo.Undone }),
  ),
  events: {
    done: Schema.Struct({ id: Schema.Int, size: Schema.Int }),
    failed: Schema.Struct({ id: Schema.Int }),
  },
  outputs: { jobs: Schema.Array(Job), nextUndo: Undo.Choice },
  recover: "refuse",
});

export const JobsLive = Jobs.toLayer(
  Effect.gen(function* () {
    const jobs = yield* State.make("jobs", { schema: Schema.Array(Job), defaultValue: () => [] });
    const ids = yield* Sequence.make("job-ids");
    // `asks: "keep"` is the library as it was when question 6 was run. Question 8 changed its default.
    const edits = (yield* Undo.make("edits", { asks: "keep" })).over([jobs], { restores: [] });
    /** Ends a job that is still running, and says whether it did. An answer for a job that was cancelled or taken back changes nothing. */
    const settle = (id: number, to: Partial<typeof Job.Type>) =>
      State.modify(jobs, (all) => [
        all.some((job) => job.id === id && job.status === "running"),
        all.map((job) => (job.id === id && job.status === "running" ? { ...job, ...to } : job)),
      ]);
    const fetch = yield* Command.make("fetch", {
      payload: { id: Schema.Int, url: Schema.String },
      success: Schema.Struct({ size: Schema.Int }),
      error: FetchFailed,
      run: ({ url }, request) =>
        Effect.gen(function* () {
          outside.runs.push(`${url} ${request.id}`);
          if (outside.hold !== undefined) yield* Effect.promise(() => outside.hold!);
          if (outside.fails) return yield* new FetchFailed({ message: "no answer" });
          return { size: outside.size };
        }),
      onSuccess: ({ size }, { id }) =>
        Effect.flatMap(settle(id, { status: "done", size }), (did) =>
          did ? Jobs.emit("done", { id, size }) : Effect.void,
        ),
      onFailure: (_, { id }) =>
        Effect.flatMap(settle(id, { status: "failed" }), (did) =>
          did ? Jobs.emit("failed", { id }) : Effect.void,
        ),
    });
    return {
      outputs: { jobs: State.get(jobs), nextUndo: edits.choice },
      inputs: {
        start: Effect.fnUntraced(function* ({ url }) {
          const id = yield* ids.next;
          yield* State.update(jobs, (all) => [...all, { id, url, status: "running" as const }]);
          yield* Command.request(fetch, { id, url });
          return id;
        }),
        cancel: Effect.fnUntraced(function* ({ id }) {
          const job = (yield* State.get(jobs)).find((job) => job.id === id);
          if (job === undefined) return yield* new NoJob({ id });
          yield* settle(id, { status: "cancelled" });
          return { ...job, status: job.status === "running" ? ("cancelled" as const) : job.status };
        }),
        undo: ({ edit }) => edits.undoThe(edit),
      },
    };
  }),
);
