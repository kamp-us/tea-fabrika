/**
 * The GitHub operations the GitHub host calls, each in GitHub's own route text, with a Schema for only the fields the host reads.
 *
 * **Details**
 *
 * `BranchesWhereHead`, `Compare` and `PullsOf` say whether a branch holds a commit. `CreateRef`, `GetRef` and `DeleteRef` make, read and delete CI's
 * branch, and `MatchingRefs` lists them. `ListRuns` lists one workflow's runs, `GetRun` reads one, `ListJobs` lists a run's jobs, `JobLog` reads what
 * a job printed, and `ListAnnotations` lists a job's notes, since a job's id is its check run's id and the time-limit note is written only there.
 * `GetCommit` reads a commit by its id.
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
 * `GET /repos/{owner}/{repo}/commits/{commit_sha}/branches-where-head`: every branch whose newest commit is this one. GitHub answers 422 for a commit it
 * does not know.
 *
 * @category operations
 */
export const BranchesWhereHead = GitHub.route(
  "GET /repos/{owner}/{repo}/commits/{commit_sha}/branches-where-head",
  { success: Schema.Array(Schema.Struct({ name: Schema.String })) },
);

/**
 * `GET /repos/{owner}/{repo}/compare/{basehead}`: where two commits meet. The base holds the head when they meet at the head itself.
 *
 * @category operations
 */
export const Compare = GitHub.route("GET /repos/{owner}/{repo}/compare/{basehead}", {
  query: { page: Schema.Int, per_page: Schema.Int },
  success: Schema.Struct({ merge_base_commit: Schema.Struct({ sha: Schema.String }) }),
});

/**
 * `GET /repos/{owner}/{repo}/commits/{commit_sha}/pulls`: one page of the pull requests with this commit, each with its branch and that branch's
 * repository, which is null once a fork is deleted.
 *
 * @category operations
 */
export const PullsOf = GitHub.route("GET /repos/{owner}/{repo}/commits/{commit_sha}/pulls", {
  query: { per_page: Schema.Int },
  success: Schema.Array(
    Schema.Struct({
      head: Schema.Struct({
        ref: Schema.String,
        repo: Schema.NullOr(Schema.Struct({ full_name: Schema.String })),
      }),
    }),
  ),
});

/**
 * `GET /repos/{owner}/{repo}/git/matching-refs/{ref}`: every ref whose name starts with this one, each with its commit.
 *
 * @category operations
 */
export const MatchingRefs = GitHub.route("GET /repos/{owner}/{repo}/git/matching-refs/{ref}", {
  success: Schema.Array(
    Schema.Struct({ ref: Schema.String, object: Schema.Struct({ sha: Schema.String }) }),
  ),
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
      head_sha: Schema.optionalKey(Schema.String),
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
    Schema.Array(
      Schema.Struct({
        name: Schema.optionalKey(Schema.String),
        conclusion: Schema.NullOr(Schema.String),
      }),
    ),
  ),
});

export type Job = typeof Job.Type;

/**
 * `GET /repos/{owner}/{repo}/actions/runs/{run_id}/jobs`: one page of the jobs of a run's latest attempt, and how many it has in all.
 *
 * @category operations
 */
export const ListJobs = GitHub.route("GET /repos/{owner}/{repo}/actions/runs/{run_id}/jobs", {
  query: { filter: Schema.Literal("latest"), per_page: Schema.Int },
  success: Schema.Struct({ total_count: Schema.Int, jobs: Schema.Array(Job) }),
});

/**
 * `GET /repos/{owner}/{repo}/actions/jobs/{job_id}/logs`: what a job printed, as plain text. GitHub answers with a redirect the client follows.
 *
 * @category operations
 */
export const JobLog = GitHub.route("GET /repos/{owner}/{repo}/actions/jobs/{job_id}/logs", {
  body: "text",
  success: Schema.String,
});

/**
 * Schema for a note GitHub wrote on a job.
 *
 * @category models
 */
export const Annotation = Schema.Struct({
  message: Schema.NullOr(Schema.String),
  annotation_level: Schema.NullOr(Schema.String),
  path: Schema.optionalKey(Schema.String),
  start_line: Schema.optionalKey(Schema.NullOr(Schema.Int)),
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
