/**
 * What a build host can prove about a build: the commit it built, how each asked job ended, and why one failed.
 *
 * **Details**
 *
 * CI keeps a build's ending on its own record. A reader that must answer for a commit joins that record with this proof, read by the build's own request
 * and never by a clock. A job the proof leaves out has no outcome: it is neither passed nor failed.
 */
import { CommitId } from "@kalfa/git/CommitId";
import { type Array as Arr, Context, type Effect, type Option, Schema } from "effect";

import { BuildId, JobName } from "./Build.ts";
import { HostBuild } from "./BuildHost.ts";
import type { HostError } from "./Errors.ts";
import type { Start } from "./Slots.ts";

/**
 * How one job ended: a local job's exit code or signal, or the word GitHub concluded it with, where `success` alone is a pass.
 *
 * @category models
 */
export const Outcome = Schema.TaggedUnion({
  Exited: { code: Schema.Int },
  Signaled: { signal: Schema.NonEmptyString },
  Concluded: { conclusion: Schema.NonEmptyString },
});

/**
 * Why a job could not start: what the container tool refused, in the words of `@kalfa/container`, or `checkout` when the commit's files did not get into
 * the job's container.
 *
 * @category models
 */
export const Trouble = Schema.Literals([
  "missing",
  "service",
  "image",
  "foreign",
  "lost",
  "mounted",
  "rights",
  "unproven",
  "rules",
  "reachable",
  "failed",
  "checkout",
]);

export type Trouble = typeof Trouble.Type;

/**
 * Why a running build does not go on.
 *
 * @category models
 */
export const Note = Schema.TaggedUnion({
  /** This job has not started yet. The host tries it again by itself. */
  NotStarted: { job: JobName, reason: Trouble },
  /** Nobody can say how this job ended, or whether it did. The host never runs it again, so the build is over only once somebody cancels it. */
  ResultLost: { job: JobName },
  /** The start of this job was saved, and the container tool has not answered about it for a while. The host asks on, and the note goes once it answers. */
  NoAnswer: { job: JobName, reason: Trouble },
  /** The host's settings name no command for this job. Nothing starts until a host has one, or somebody cancels the build. */
  NoCommand: { job: JobName },
  /** A signal that no cancel asked for ended this job, as when it is out of memory. That is no verdict, so the build waits for a cancel. */
  Killed: { job: JobName, signal: Schema.NonEmptyString },
});

export type Note = typeof Note.Type;

/** The submitted request and what the host can prove about its execution. */
export const Evidence = Schema.Struct({
  request: Schema.Struct({
    build: BuildId,
    commit: CommitId,
    jobs: Schema.NonEmptyArray(JobName).check(Schema.isUnique()),
  }),
  actual: Schema.optionalKey(CommitId),
  outcomes: Schema.Record(JobName, Outcome),
  /** Why a job failed, or the end of what it printed. A job whose output could not be read has none. */
  logs: Schema.optionalKey(Schema.Record(JobName, Schema.String)),
  /** The account that first asked to cancel. It proves nothing until the state is `HostCanceled`. */
  cancelAccount: Schema.optionalKey(Schema.NonEmptyString),
  /** Only while the build runs, about the job that holds it up. */
  note: Schema.optionalKey(Note),
  state: HostBuild,
});

export type Evidence = typeof Evidence.Type;

/**
 * Schema for the host's own name of a run the repository started by itself, which no build request asked for.
 *
 * @category models
 */
export const RunId = Schema.NonEmptyString.pipe(Schema.brand("@kalfa/ci/RunId"));

export type RunId = typeof RunId.Type;

type Jobs = Arr.NonEmptyReadonlyArray<JobName>;

/**
 * The proof of a host's builds. A read that fails is `HostError`, never an absence.
 *
 * @category services
 */
export class Builds extends Context.Service<
  Builds,
  {
    /** The proof of one build, asked with the commit and the jobs its asker saved. None when the host never had it. */
    readonly read: (work: Start) => Effect.Effect<Option.Option<Evidence>, HostError>;
    /** The builds this host holds of a commit, and each one whose commit it cannot tell. */
    readonly ofCommit: (commit: CommitId) => Effect.Effect<ReadonlyArray<BuildId>, HostError>;
    /** The runs the repository started by itself. A host that has none leaves this out. */
    readonly ordinary?: {
      /**
       * The newest run of exactly this commit in which every one of these jobs ran. None when no such run is there. While a newer run still goes on,
       * its jobs are not all known, so it is `HostError` and is asked again.
       */
      readonly suitable: (
        commit: CommitId,
        jobs: Jobs,
      ) => Effect.Effect<Option.Option<RunId>, HostError>;
      /** The proof of that run, under a build id made from the run's. */
      readonly read: (
        run: RunId,
        commit: CommitId,
        jobs: Jobs,
      ) => Effect.Effect<Option.Option<Evidence>, HostError>;
    };
  }
>()("@kalfa/ci/Builds") {}
