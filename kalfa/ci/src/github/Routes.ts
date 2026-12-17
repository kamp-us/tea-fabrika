/**
 * The GitHub operations the GitHub host calls, each in GitHub's own route text, with a Schema for only the fields the host reads.
 *
 * **Details**
 *
 * `GetCommit` reads a commit by its id. `CreateRef`, `GetRef` and `DeleteRef` make, read and delete CI's branch. `ListRuns` lists one workflow's runs,
 * `GetRun` reads one (first used by cancel), `ListJobs` lists a run's jobs, and `ListAnnotations` lists a job's notes, since a job's id is its check
 * run's id and the time-limit note is written only there.
 */
import * as GitHub from "@kalfa/github";
import { Schema } from "effect";

/**
 * `GET /repos/{owner}/{repo}/commits/{ref}`: a commit the repository holds, by its id.
 *
 * @category operations
 */
export const GetCommit = GitHub.route("GET /repos/{owner}/{repo}/commits/{ref}", {
  success: Schema.Struct({ sha: Schema.String }),
});

/**
 * `POST /repos/{owner}/{repo}/git/refs`: makes a ref at a commit.
 *
 * @category operations
 */
export const CreateRef = GitHub.route("POST /repos/{owner}/{repo}/git/refs", {
  payload: Schema.Struct({ ref: Schema.String, sha: Schema.String }),
  success: Schema.Struct({ ref: Schema.String, object: Schema.Struct({ sha: Schema.String }) }),
});

/**
 * `GET /repos/{owner}/{repo}/git/ref/{ref}`: one ref and the commit it points at.
 *
 * @category operations
 */
export const GetRef = GitHub.route("GET /repos/{owner}/{repo}/git/ref/{ref}", {
  success: Schema.Struct({ object: Schema.Struct({ sha: Schema.String }) }),
});

/**
 * `DELETE /repos/{owner}/{repo}/git/refs/{ref}`: deletes a ref.
 *
 * @category operations
 */
export const DeleteRef = GitHub.route("DELETE /repos/{owner}/{repo}/git/refs/{ref}");

/**
 * Schema for a workflow run, with the fields the host reads.
 *
 * @category models
 */
export const Run = Schema.Struct({
  id: Schema.Int,
  head_branch: Schema.NullOr(Schema.String),
  head_sha: Schema.String,
  status: Schema.NullOr(Schema.String),
  conclusion: Schema.NullOr(Schema.String),
  created_at: Schema.DateTimeUtcFromString,
  updated_at: Schema.DateTimeUtcFromString,
  run_started_at: Schema.optionalKey(Schema.DateTimeUtcFromString),
  run_attempt: Schema.optionalKey(Schema.Int),
});

export type Run = typeof Run.Type;

/**
 * `GET /repos/{owner}/{repo}/actions/workflows/{workflow_id}/runs`: one page of a workflow's runs, the newest first.
 *
 * @category operations
 */
export const ListRuns = GitHub.route(
  "GET /repos/{owner}/{repo}/actions/workflows/{workflow_id}/runs",
  {
    query: {
      event: Schema.optionalKey(Schema.String),
      branch: Schema.optionalKey(Schema.String),
      created: Schema.optionalKey(Schema.String),
      per_page: Schema.Int,
    },
    success: Schema.Struct({ workflow_runs: Schema.Array(Run) }),
  },
);

/**
 * `GET /repos/{owner}/{repo}/actions/runs/{run_id}`: one workflow run.
 *
 * @category operations
 */
export const GetRun = GitHub.route("GET /repos/{owner}/{repo}/actions/runs/{run_id}", {
  success: Run,
});

/**
 * Schema for a job of a run, with the fields the host reads: its steps' conclusions tell the red job that canceled its own run.
 *
 * @category models
 */
export const Job = Schema.Struct({
  id: Schema.Int,
  name: Schema.String,
  status: Schema.Literals([
    "queued",
    "in_progress",
    "completed",
    "waiting",
    "requested",
    "pending",
  ]),
  conclusion: Schema.NullOr(
    Schema.Literals([
      "success",
      "failure",
      "neutral",
      "cancelled",
      "skipped",
      "timed_out",
      "action_required",
    ]),
  ),
  completed_at: Schema.NullOr(Schema.DateTimeUtcFromString),
  steps: Schema.optionalKey(
    Schema.Array(Schema.Struct({ conclusion: Schema.NullOr(Schema.String) })),
  ),
});

export type Job = typeof Job.Type;

/**
 * `GET /repos/{owner}/{repo}/actions/runs/{run_id}/jobs`: the jobs of a run's latest attempt.
 *
 * @category operations
 */
export const ListJobs = GitHub.route("GET /repos/{owner}/{repo}/actions/runs/{run_id}/jobs", {
  query: { filter: Schema.Literal("latest"), per_page: Schema.Int },
  success: Schema.Struct({ jobs: Schema.Array(Job) }),
});

/**
 * Schema for a note GitHub wrote on a job.
 *
 * @category models
 */
export const Annotation = Schema.Struct({
  message: Schema.NullOr(Schema.String),
  annotation_level: Schema.NullOr(Schema.String),
});

export type Annotation = typeof Annotation.Type;

/**
 * `GET /repos/{owner}/{repo}/check-runs/{check_run_id}/annotations`: the notes on a job, whose id is its check run's id.
 *
 * @category operations
 */
export const ListAnnotations = GitHub.route(
  "GET /repos/{owner}/{repo}/check-runs/{check_run_id}/annotations",
  {
    query: { per_page: Schema.Int },
    success: Schema.Array(Annotation),
  },
);
