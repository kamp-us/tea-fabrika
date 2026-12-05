# Where the types come from

## The pinned description

The route checks read `@octokit/openapi-types` 29.0.1: GitHub's REST description, made into types by Octokit. They are
a dependency pinned to one exact version, since the published type files import them, and the package imports them
with `import type` only.

The types lag GitHub's description by days to months. A route GitHub added after the pinned release does not compile
until the pin moves.

## The date

The types describe REST API version **2022-11-28**, and `GitHub.apiVersion` is that date. The package records no date
of its own: `apiVersion` is typed by what the types say. The compiler reads three changes that version 2026-03-10 made
(a workflow dispatch's `return_run_details` key and its 204, and a pull request's `merge_commit_sha`), and the date does
not compile when they disagree with `"2022-11-28"`. The live Layer sends this date as `X-GitHub-Api-Version`.

## Routes checked only at run time

These routes have an answer the description cannot describe to the compiler, so `route` takes any `success` for them.
Their answer is read only at run time.

No 2xx status (a redirect to a download):

- `GET /orgs/{org}/migrations/{migration_id}/archive`
- `GET /repos/{owner}/{repo}/actions/artifacts/{artifact_id}/{archive_format}`
- `GET /repos/{owner}/{repo}/actions/jobs/{job_id}/logs`
- `GET /repos/{owner}/{repo}/actions/runs/{run_id}/attempts/{attempt_number}/logs`
- `GET /repos/{owner}/{repo}/actions/runs/{run_id}/logs`
- `GET /repos/{owner}/{repo}/tarball/{ref}`
- `GET /repos/{owner}/{repo}/zipball/{ref}`
- `GET /user/migrations/{migration_id}/archive`

An answer that is not JSON (declared `body: "text"`):

- `GET /octocat`
- `GET /zen`
- `POST /markdown`
- `POST /markdown/raw`

A JSON object with free keys:

- `GET /emojis`
- `GET /orgs/{org}/copilot/billing`
- `GET /orgs/{org}/copilot/content_exclusion`
- `GET /repos/{owner}/{repo}/languages`
- `POST /app-manifests/{code}/conversions`

That is 17 routes, read from the types of `@octokit/openapi-types` 29.0.1.
