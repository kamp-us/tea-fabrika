/** The seam between the local build host, which says what runs and saves how it ended, and what keeps each job apart from this computer. */
import type { Start } from "@kalfa/container";
import type { CommitId } from "@kalfa/git/CommitId";
import { type Array as Arr, Context, type Duration, type Effect, Schema } from "effect";

import { BuildId, JobName } from "../Build.ts";
import { Trouble } from "../Builds.ts";

/** One job of one build. */
export const JobKey = Schema.Struct({ build: BuildId, job: JobName });
export type JobKey = typeof JobKey.Type;

/** The runner did not do what it was asked, or could not tell. `detail` is for a log and holds no output of a job. */
export class RunnerRefused extends Schema.TaggedError<
  RunnerRefused,
  { readonly brand: unique symbol }
>()("RunnerRefused", { reason: Trouble, detail: Schema.String }) {
  override get message(): string {
    return `${this.reason}: ${this.detail}`;
  }
}

/** What is known of the one job of a start. */
export type JobState =
  | { readonly _tag: "Idle" }
  | { readonly _tag: "Running" }
  /** How it ended, and the end of its output, which is left out when it could not be read. */
  | {
      readonly _tag: "Ended";
      readonly status:
        | { readonly _tag: "Exited"; readonly code: number }
        | { readonly _tag: "Signaled"; readonly signal: string };
      readonly log?: Uint8Array;
    }
  /** The start is over, or what kept the result died. Nobody can say how the job ended, or whether it did. */
  | { readonly _tag: "Gone" };

/** What a job runs, and how much of its output is kept. */
export interface Work {
  readonly command: Arr.NonEmptyReadonlyArray<string>;
  /** The most bytes kept, from the end, both outputs together. */
  readonly bytes: number;
  /** The longest wait, once the job exited, for the rest of its output. */
  readonly wait: Duration.Duration;
}

/** Runs each job in a place of its own that outlives the build host. `serve` needs one and gives none. */
export class JobRunner extends Context.Service<
  JobRunner,
  {
    /**
     * Makes a new place for a job with the files of this commit, and runs nothing of the job. `actual` is the commit that the place itself says it
     * has. It takes away what an earlier try left, so it is never called again once the start is saved.
     */
    readonly prepare: (
      key: JobKey,
      commit: CommitId,
    ) => Effect.Effect<{ readonly start: Start; readonly actual: CommitId }, RunnerRefused>;
    /** Starts the job. One start takes one job, ever. A refusal does not say that nothing started, so `look` before anything else. */
    readonly run: (key: JobKey, start: Start, work: Work) => Effect.Effect<void, RunnerRefused>;
    /** Ends in a bounded time. A refusal says nothing of the job: ask again. */
    readonly look: (key: JobKey, start: Start) => Effect.Effect<JobState, RunnerRefused>;
    /** Asks the job to end, then ends it. */
    readonly stop: (key: JobKey, start: Start) => Effect.Effect<void, RunnerRefused>;
    /** Takes the job's place away with everything in it. Once it passes, nothing of the job runs. Without a place it passes too. */
    readonly remove: (key: JobKey) => Effect.Effect<void, RunnerRefused>;
    /** The jobs of this build host that still have a place. */
    readonly left: Effect.Effect<ReadonlyArray<JobKey>, RunnerRefused>;
  }
>()("@kalfa/ci/local/JobRunner") {}
