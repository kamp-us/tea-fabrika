/**
 * The translation from what GitHub says of a workflow run and its jobs to what the host says of a build: waiting, running, ended with each job's verdict, canceled,
 * or nothing yet. Pure.
 *
 * **Details**
 *
 * A run `cancelled` is a build that ended, not a cancel, when the build was red before anything canceled it: a job failed before the first job was
 * canceled, a canceled job's own step failed before that job's own cancel (the red job that canceled its own run), or a canceled job hit its time limit. A run waiting at a gate is visible.
 * A queued, requested or pending run says nothing yet.
 */
import { Array as Arr, DateTime, Option } from "effect";

import type { BuildId, JobName, JobVerdict } from "../Build.ts";
import { type HostBuild, HostCanceled, HostEnded, HostRunning, HostWaiting } from "../BuildHost.ts";
import type { Annotation, Job, Run } from "./Routes.ts";

/** GitHub's words on a job that ran past its `timeout-minutes`, as run 46212474889 holds them (`vectors/run-time-limit.json`). */
const TIME_LIMIT_NOTE = "has exceeded the maximum execution time of";

/**
 * Whether a job's notes say it ran past its time limit.
 *
 * @category predicates
 */
export const timedOut = (notes: ReadonlyArray<Annotation>): boolean =>
  notes.some((note) => note.message?.includes(TIME_LIMIT_NOTE) === true);

/** What one job's conclusion makes of it: passed, failed, or left out when it was skipped. */
const verdict = (job: Job, late: ReadonlySet<number>): Option.Option<JobVerdict> =>
  late.has(job.id)
    ? Option.some("failed")
    : job.conclusion === "skipped"
      ? Option.none()
      : Option.some(job.conclusion === "success" ? "passed" : "failed");

/** Each asked job GitHub listed, by its exact name, with its verdict. */
const jobReport = (
  jobs: ReadonlyArray<Job>,
  asked: ReadonlyArray<JobName>,
  late: ReadonlySet<number>,
): Record<JobName, JobVerdict> => {
  const report: Record<string, JobVerdict> = {};

  for (const name of asked) {
    const job = jobs.find((each) => each.name === name);

    if (job !== undefined) {
      Option.map(verdict(job, late), (verdict) => {
        report[name] = verdict;
      });
    }
  }

  return report;
};

/**
 * Whether a canceled job's own steps failed before the job was canceled. GitHub lists a job's steps in the order they ran, so a step after the job's first
 * `cancelled` step ran anyway (an `if: always()` step) and says nothing of the build. A job with no `cancelled` step stopped by its own hand: the red job
 * of check.yaml's `stop the run`.
 */
const failedBeforeCancel = (job: Job): boolean => {
  const steps = job.steps ?? [];
  const cancel = steps.findIndex((step) => step.conclusion === "cancelled");

  return (cancel === -1 ? steps : steps.slice(0, cancel)).some(
    (step) => step.conclusion === "failure",
  );
};

/**
 * Whether a job failed: it or a step of it did, or it ran past its time limit. One stopped by another's hand did not.
 *
 * @category predicates
 */
export const failed = (job: Job, late: ReadonlySet<number>): boolean =>
  job.conclusion === "failure" ||
  job.conclusion === "timed_out" ||
  late.has(job.id) ||
  (job.conclusion === "cancelled" && failedBeforeCancel(job));

/** Whether a canceled run was red before it was canceled, so it is an ending (the plan's D3). */
const endedRed = (jobs: ReadonlyArray<Job>, late: ReadonlySet<number>): boolean => {
  const canceled = jobs.filter((job) => job.conclusion === "cancelled");

  const endedAt = (some: ReadonlyArray<Job>): ReadonlyArray<DateTime.Utc> =>
    some.flatMap((job) => (job.completed_at === null ? [] : [job.completed_at]));

  const firstCancel = Arr.reduce(endedAt(canceled), Option.none<DateTime.Utc>(), (first, at) =>
    Option.some(
      Option.match(first, { onNone: () => at, onSome: (earlier) => DateTime.min(earlier, at) }),
    ),
  );

  const failedFirst = endedAt(jobs.filter((job) => job.conclusion === "failure")).some((at) =>
    Option.match(firstCancel, {
      onNone: () => true,
      onSome: (cancel) => DateTime.isLessThan(at, cancel),
    }),
  );

  return failedFirst || canceled.some((job) => failed(job, late));
};

/**
 * What the host says of a build from its run and the jobs of the run's latest attempt: `timedOut` holds the ids of the canceled jobs whose notes say they
 * hit their time limit, and `asked` the jobs the build asked for. A gate reports waiting from the last update.
 *
 * A running build is running from GitHub's start of the run's latest attempt, or from the run's creation when GitHub sends no start: on a first attempt
 * GitHub's start is its creation. Neither moves while the run runs, so every read of one running build gives one time. An ending or a cancel is at the
 * run's `updated_at`, which for a completed run is when it ended.
 *
 * @category destructors
 */
export const hostBuild = (input: {
  readonly build: BuildId;
  readonly run: Run;
  readonly jobs: ReadonlyArray<Job>;
  readonly timedOut: ReadonlySet<number>;
  readonly asked: ReadonlyArray<JobName>;
}): Option.Option<HostBuild> => {
  const { build, run, jobs, asked } = input;
  const at = run.updated_at;

  if (run.status === "waiting") {
    return Option.some(new HostWaiting({ build, at }));
  }

  if (run.status === "in_progress") {
    return Option.some(new HostRunning({ build, at: run.run_started_at ?? run.created_at }));
  }

  if (run.status !== "completed") {
    return Option.none();
  }

  switch (run.conclusion) {
    case "success":
    case "failure":
      return Option.some(
        new HostEnded({ build, at, jobs: jobReport(jobs, asked, input.timedOut) }),
      );
    case "cancelled":
      return Option.some(
        endedRed(jobs, input.timedOut)
          ? new HostEnded({ build, at, jobs: jobReport(jobs, asked, input.timedOut) })
          : new HostCanceled({ build, at }),
      );
    default:
      // Any other ending (`timed_out`, `startup_failure`, `action_required`, `neutral`, `skipped`, `stale`) ran no job to its verdict.
      return Option.some(
        new HostEnded({
          build,
          at,
          jobs: Object.fromEntries(asked.map((name) => [name, "failed" as const])),
        }),
      );
  }
};
