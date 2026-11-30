/**
 * GitHub's words: the operations Code hosting declares on GitHub's REST API, with only the fields it reads. Not exported by the
 * package: no route and no Schema of GitHub's leaves the `/github` entry point.
 */
import * as GitHub from "@kalfa/github";
import { Schema } from "effect";

const Account = Schema.Struct({ id: Schema.Int, login: Schema.String });

const Repository = Schema.Struct({ id: Schema.Int, full_name: Schema.String });

/**
 * A pull request, only the fields Code hosting reads: the same for the one read and the list.
 *
 * **Details**
 *
 * `null` is taken where GitHub really sends it, past its description: a fork that was deleted has `head.repo: null`, and an
 * account that was deleted is `user: null`. The translator reads both as an answer it cannot read.
 *
 * @category models
 */
export const Pull = Schema.Struct({
  number: Schema.Int,
  state: Schema.Literals(["open", "closed"]),
  // Absent on a host with no drafts: then it is not a draft.
  draft: Schema.optionalKey(Schema.Boolean),
  merged_at: Schema.NullOr(Schema.String),
  merge_commit_sha: Schema.NullOr(Schema.String),
  title: Schema.String,
  body: Schema.NullOr(Schema.String),
  user: Schema.NullOr(Account),
  head: Schema.Struct({ ref: Schema.String, sha: Schema.String, repo: Schema.NullOr(Repository) }),
  base: Schema.Struct({ ref: Schema.String, repo: Repository }),
});

export type Pull = typeof Pull.Type;

/**
 * Reads one pull request by its number. GitHub answers 404 for a number it has none of, an issue's number included.
 *
 * @category routes
 */
export const GetPull = GitHub.route("GET /repos/{owner}/{repo}/pulls/{pull_number}", { success: Pull });

/**
 * Lists a repository's pull requests in one of GitHub's two states, or both, a page at a time.
 *
 * @category routes
 */
export const ListPulls = GitHub.route("GET /repos/{owner}/{repo}/pulls", {
  query: { state: Schema.Literals(["open", "closed", "all"]), per_page: Schema.Int },
  success: Schema.Array(Pull),
});

/**
 * The check before a comment on a change request: whether the number is a pull request. Only the number is read, so a pull request with odd
 * fields still counts as there. GitHub answers 404 for a number it has no pull request of, an issue's number included.
 *
 * @category routes
 */
export const PullNumber = GitHub.route("GET /repos/{owner}/{repo}/pulls/{pull_number}", {
  success: Schema.Struct({ number: Schema.Int }),
});

/**
 * The check before a comment on an issue. GitHub answers a pull request here too, with a `pull_request` key, since every pull request is an
 * issue on GitHub.
 *
 * @category routes
 */
export const GetIssue = GitHub.route("GET /repos/{owner}/{repo}/issues/{issue_number}", {
  success: Schema.Struct({ number: Schema.Int, pull_request: Schema.optionalKey(Schema.Struct({})) }),
});

/**
 * Posts a comment. GitHub's one route for a comment on an issue and on a pull request, answered 201.
 *
 * @category routes
 */
export const PostComment = GitHub.route("POST /repos/{owner}/{repo}/issues/{issue_number}/comments", {
  payload: Schema.Struct({ body: Schema.String }),
  success: Schema.Struct({ id: Schema.Int, html_url: Schema.String }),
});

/**
 * The App's installation on one repository: its id, which the token ask names, and the App's slug, which names the App's own user.
 * Sent as the App. GitHub answers 404 when the App is not installed there.
 *
 * @category routes
 */
export const RepoInstallation = GitHub.route("GET /repos/{owner}/{repo}/installation", {
  auth: "app",
  success: Schema.Struct({ id: Schema.Int, app_slug: Schema.String }),
});

/**
 * One user by login: the account an access grant acts as is the App's own user, `<app_slug>[bot]`.
 *
 * @category routes
 */
export const User = GitHub.route("GET /users/{username}", { success: Account });
