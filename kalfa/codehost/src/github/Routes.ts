import { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
/**
 * GitHub's words: the operations Code hosting declares on GitHub's REST API, with only the fields it reads. Not exported by the
 * package: no route and no Schema of GitHub's leaves the `/github` entry point.
 */
import * as GitHub from "@kalfa/github";
import { Schema } from "effect";

import { CommentId, Link as CommentLink } from "../Comment.ts";

const Account = Schema.Struct({ id: Schema.Int, login: Schema.String });

const Repository = Schema.Struct({ id: Schema.Int, full_name: Schema.String });

/** The six repository settings Code hosting can read. */
export const GetHostSettings = GitHub.route("GET /repos/{owner}/{repo}", {
  successStatus: 200,
  success: Schema.Struct({
    allow_merge_commit: Schema.Boolean,
    allow_squash_merge: Schema.Boolean,
    allow_rebase_merge: Schema.Boolean,
    default_branch: Ref.BranchName,
    delete_branch_on_merge: Schema.Boolean,
    allow_auto_merge: Schema.Boolean,
  }),
});

/**
 * A pull request, only the fields Code hosting reads: the same for the one read and the list.
 *
 * **Details**
 *
 * `null` is taken where GitHub really sends it, past its description: a fork that was deleted has `head.repo: null`, and an
 * account that was deleted is `user: null`, or GitHub's `ghost` stand-in. The translator reads a gone fork as a source repository that is
 * none, and both forms of a deleted account as the ghost.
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
export const GetPull = GitHub.route("GET /repos/{owner}/{repo}/pulls/{pull_number}", {
  success: Pull,
});

/** Reads the current state that close uses to select its next step. */
export const GetClosePull = GitHub.route("GET /repos/{owner}/{repo}/pulls/{pull_number}", {
  successStatus: 200,
  success: Pull,
});

/** Opens a pull request and reads the created pull. */
export const PostPull = GitHub.route("POST /repos/{owner}/{repo}/pulls", {
  successStatus: 201,
  payload: Schema.Struct({
    head: Schema.String,
    head_repo: Schema.optionalKey(Schema.String),
    base: Schema.String,
    title: Schema.String,
    body: Schema.String,
    draft: Schema.Boolean,
  }),
  success: Pull,
});

/** Closes a pull request and reads its new state. */
export const ClosePull = GitHub.route("PATCH /repos/{owner}/{repo}/pulls/{pull_number}", {
  successStatus: 200,
  payload: Schema.Struct({ state: Schema.Literal("closed") }),
  success: Pull,
});

/**
 * Lists a repository's pull requests in one of GitHub's two states, or both, a page at a time.
 *
 * @category routes
 */
export const ListPulls = GitHub.route("GET /repos/{owner}/{repo}/pulls", {
  successStatus: 200,
  query: {
    state: Schema.Literals(["open", "closed", "all"]),
    per_page: Schema.Int,
    head: Schema.optionalKey(Schema.String),
  },
  success: Schema.Array(Pull),
});

/** GitHub lists reviews in chronological order. Only decision rows need an account and commit. */
export const ListReviews = GitHub.route("GET /repos/{owner}/{repo}/pulls/{pull_number}/reviews", {
  query: { per_page: Schema.Int },
  success: Schema.Array(
    Schema.Struct({
      state: Schema.String,
      user: Schema.optionalKey(Schema.Unknown),
      commit_id: Schema.optionalKey(Schema.Unknown),
    }),
  ),
});

export const UnfinishedRunStatus = Schema.Literals([
  "queued",
  "in_progress",
  "requested",
  "waiting",
  "pending",
]);

// Check the date as written before DateTime can roll an impossible day forward or apply an offset.
const CheckTime = Schema.String.check(
  Schema.isPattern(
    /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/iu,
  ),
  Schema.makeFilter(
    (text) => {
      const month = Number(text.slice(5, 7));
      const day = Number(text.slice(8, 10));
      if (month === 2) {
        const year = Number(text.slice(0, 4));
        const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
        return day <= (leap ? 29 : 28);
      }
      return day <= 30 || (month !== 4 && month !== 6 && month !== 9 && month !== 11);
    },
    { expected: "an existing calendar date" },
  ),
).pipe(Schema.decodeTo(Schema.DateTimeUtcFromString));

/** Every check run GitHub exposes for the ref, not only those selected by its latest filter. */
export const ListCheckRuns = GitHub.route("GET /repos/{owner}/{repo}/commits/{ref}/check-runs", {
  query: { per_page: Schema.Int, filter: Schema.Literal("all") },
  success: Schema.Struct({
    check_runs: Schema.Array(
      Schema.Struct({
        head_sha: Schema.String,
        name: Schema.String,
        status: Schema.Union([UnfinishedRunStatus, Schema.Literal("completed")]),
        // GitHub documents stale, but the pinned OpenAPI leaves it out. ReviewChecks closes the vocabulary.
        conclusion: Schema.Unknown,
        // Any app writes this. ReviewChecks takes the text out of it, and an odd one never fails the read.
        output: Schema.optionalKey(Schema.Unknown),
        started_at: Schema.NullOr(CheckTime),
        completed_at: Schema.NullOr(CheckTime),
      }),
    ),
  }),
});

/** The paged combined status. Its aggregate verdict is not an individual check. */
export const CombinedStatus = GitHub.route("GET /repos/{owner}/{repo}/commits/{ref}/status", {
  query: { per_page: Schema.Int },
  success: Schema.Struct({
    sha: Schema.String,
    statuses: Schema.Array(
      Schema.Struct({
        context: Schema.String,
        state: Schema.Literals(["pending", "success", "failure", "error"]),
        updated_at: CheckTime,
      }),
    ),
  }),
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
 * The check before a comment on an issue, and after the pulls route's 404 on a change request's check, to tell an issue's number from
 * nothing at all. GitHub answers a pull request here too, with a `pull_request` key, since every pull request is an issue on GitHub.
 *
 * @category routes
 */
export const GetIssue = GitHub.route("GET /repos/{owner}/{repo}/issues/{issue_number}", {
  success: Schema.Struct({
    number: Schema.Int,
    pull_request: Schema.optionalKey(Schema.Struct({})),
  }),
});

/**
 * An issue as both issue routes answer it, only the fields Code hosting reads. GitHub lists pull requests here too, marked by the
 * `pull_request` key: the adapter drops them.
 *
 * **Details**
 *
 * `state_reason` is read as any value and closed on this side. A label is its
 * name as text or an object whose `name` GitHub may leave out. `assignees` may be absent or `null`: then there are none.
 *
 * @category models
 */
export const IssueRow = Schema.Struct({
  number: Schema.Int,
  title: Schema.String,
  state: Schema.Literals(["open", "closed"]),
  // GitHub's description lists four words; the adapter closes them, so a word GitHub adds later is its to refuse.
  state_reason: Schema.optionalKey(Schema.Unknown),
  labels: Schema.Array(
    Schema.Union([Schema.String, Schema.Struct({ name: Schema.optionalKey(Schema.String) })]),
  ),
  milestone: Schema.NullOr(Schema.Struct({ number: Schema.Int, title: Schema.String })),
  assignees: Schema.optionalKey(Schema.NullOr(Schema.Array(Account))),
  created_at: Schema.DateTimeUtcFromString,
  updated_at: Schema.DateTimeUtcFromString,
  closed_at: Schema.NullOr(Schema.DateTimeUtcFromString),
  repository_url: Schema.String,
  pull_request: Schema.optionalKey(Schema.Struct({})),
});

export type IssueRow = typeof IssueRow.Type;

/**
 * A repository's issues and pull requests, by update time, oldest first, a page at a time. `since` gives those updated at or
 * after a time ("after", by GitHub's description); `labels` takes every name listed, GitHub matching them without regard to case.
 *
 * @category routes
 */
export const ListIssues = GitHub.route("GET /repos/{owner}/{repo}/issues", {
  successStatus: 200,
  query: {
    state: Schema.Literals(["open", "closed", "all"]),
    sort: Schema.Literal("updated"),
    direction: Schema.Literal("asc"),
    per_page: Schema.Int,
    page: Schema.optionalKey(Schema.Int),
    since: Schema.optionalKey(Schema.String),
    labels: Schema.optionalKey(Schema.String),
    milestone: Schema.optionalKey(Schema.String),
  },
  success: Schema.Array(IssueRow),
});

/**
 * Reads one issue by its number, for an issue read. GitHub answers a pull request here too, follows an issue moved to another
 * repository, and answers 404 or 410 for one it has none of. Today's `GetIssue` stays the comment check's.
 *
 * @category routes
 */
export const ReadIssue = GitHub.route("GET /repos/{owner}/{repo}/issues/{issue_number}", {
  success: IssueRow,
});

/**
 * A comment as both comment lists answer it, only the fields Code hosting reads. GitHub lists pull request conversation comments here
 * too: `html_url` names `/pull/{n}` for those and `/issues/{n}` for an issue's, and `issue_url` the number for both.
 *
 * **Details**
 *
 * `user` is `null` for a deleted account. `body` is left out under some media types; GitHub refuses a blank comment, so none can be.
 *
 * @category models
 */
export const CommentRow = Schema.Struct({
  id: Schema.Int,
  html_url: Schema.String,
  issue_url: Schema.String,
  body: Schema.optionalKey(Schema.String),
  user: Schema.NullOr(Account),
  created_at: Schema.DateTimeUtcFromString,
  updated_at: Schema.DateTimeUtcFromString,
});

export type CommentRow = typeof CommentRow.Type;

/**
 * A repository's comments on issues and pull requests, by update time, oldest first, a page at a time. `since` gives those updated after
 * a time, by GitHub's description.
 *
 * @category routes
 */
export const ListRepoComments = GitHub.route("GET /repos/{owner}/{repo}/issues/comments", {
  successStatus: 200,
  query: {
    sort: Schema.Literal("updated"),
    direction: Schema.Literal("asc"),
    per_page: Schema.Int,
    page: Schema.optionalKey(Schema.Int),
    since: Schema.optionalKey(Schema.String),
  },
  success: Schema.Array(CommentRow),
});

/**
 * One issue's comments, or one pull request's conversation comments, in id order, a page at a time. It takes no sort. `since` gives
 * those updated after a time. GitHub answers 404 or 410 for an issue it has none of.
 *
 * @category routes
 */
export const ListIssueComments = GitHub.route(
  "GET /repos/{owner}/{repo}/issues/{issue_number}/comments",
  {
    successStatus: 200,
    query: {
      per_page: Schema.Int,
      page: Schema.optionalKey(Schema.Int),
      since: Schema.optionalKey(Schema.String),
    },
    success: Schema.Array(CommentRow),
  },
);

const Comment = {
  payload: Schema.Struct({ body: Schema.String }),
  success: Schema.Struct({ id: Schema.Int, html_url: Schema.String }),
};

/** Posts a comment on an issue or a pull request. */
export const PostComment = GitHub.route(
  "POST /repos/{owner}/{repo}/issues/{issue_number}/comments",
  Comment,
);

/** A close note must be confirmed by GitHub's documented 201 reply. */
export const PostCloseNote = GitHub.route(
  "POST /repos/{owner}/{repo}/issues/{issue_number}/comments",
  {
    ...Comment,
    successStatus: 201,
    success: Schema.Struct({ id: CommentId, html_url: CommentLink }),
  },
);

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

// ---------------------------------------------------------------------------------------------------------
// Git Data: the objects and refs of one repository, for a host commit
// ---------------------------------------------------------------------------------------------------------

/** A git object id as GitHub writes it for a sha1 repository: 40 lowercase hex. A sha256 repository's id fails the decode. */
const ObjectId = Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/u));

/**
 * One commit by its id: the id GitHub answered and its tree. GitHub answers 404 for an id it has no commit of.
 *
 * @category routes
 */
export const GetCommitObject = GitHub.route("GET /repos/{owner}/{repo}/git/commits/{commit_sha}", {
  success: Schema.Struct({ sha: Schema.String, tree: Schema.Struct({ sha: ObjectId }) }),
});

/** One name in a folder: not empty, and no `/`. */
const Name = Schema.String.check(
  Schema.isNonEmpty(),
  Schema.makeFilter((text: string) => !text.includes("/"), { title: "one name, with no slash" }),
);

/**
 * One entry of a folder, as GitHub writes it and as a folder is posted: a file, a link, a folder or a submodule, each with the
 * only object type its mode can have. A mode git does not write, or a name with a `/`, is no entry.
 *
 * @category models
 */
export const TreeEntry = Schema.Union([
  Schema.Struct({
    path: Name,
    mode: Schema.Literals(["100644", "100755", "120000"]),
    type: Schema.Literal("blob"),
    sha: ObjectId,
  }),
  Schema.Struct({
    path: Name,
    mode: Schema.Literal("040000"),
    type: Schema.Literal("tree"),
    sha: ObjectId,
  }),
  Schema.Struct({
    path: Name,
    mode: Schema.Literal("160000"),
    type: Schema.Literal("commit"),
    sha: ObjectId,
  }),
]);

export type TreeEntry = typeof TreeEntry.Type;

/**
 * One folder, not recursive: its whole entry list, and whether GitHub cut it.
 *
 * @category routes
 */
export const GetTree = GitHub.route("GET /repos/{owner}/{repo}/git/trees/{tree_sha}", {
  success: Schema.Struct({
    sha: ObjectId,
    truncated: Schema.Boolean,
    tree: Schema.Array(TreeEntry),
  }),
});

/**
 * One new file content, always base64, so any bytes survive.
 *
 * @category routes
 */
export const PostBlob = GitHub.route("POST /repos/{owner}/{repo}/git/blobs", {
  payload: Schema.Struct({ content: Schema.String, encoding: Schema.Literal("base64") }),
  success: Schema.Struct({ sha: ObjectId }),
});

/**
 * One whole folder: every entry, never `base_tree`, never a `null` sha.
 *
 * @category routes
 */
export const PostTree = GitHub.route("POST /repos/{owner}/{repo}/git/trees", {
  payload: Schema.Struct({ tree: Schema.Array(TreeEntry) }),
  success: Schema.Struct({ sha: ObjectId }),
});

/**
 * One new commit with one parent. No author or committer: GitHub makes it as the token's account, at its own clock.
 *
 * @category routes
 */
export const PostCommit = GitHub.route("POST /repos/{owner}/{repo}/git/commits", {
  payload: Schema.Struct({
    message: Schema.String,
    tree: ObjectId,
    parents: Schema.Tuple([CommitId]),
  }),
  success: Schema.Struct({ sha: CommitId }),
});

/**
 * One ref by its exact name, such as `heads/main`. GitHub answers 404 when there is none.
 *
 * @category routes
 */
export const GetRef = GitHub.route("GET /repos/{owner}/{repo}/git/ref/{ref}", {
  success: Schema.Struct({ ref: Schema.String, object: Schema.Struct({ sha: Schema.String }) }),
});

/** GitHub accepts only the ref name. A 204 has no body. */
export const DeleteRef = GitHub.route("DELETE /repos/{owner}/{repo}/git/refs/{ref}", {
  successStatus: 204,
});

/**
 * Every ref whose name starts with the asked text, a page at a time: `heads/b` answers `heads/bx` too.
 *
 * @category routes
 */
export const MatchingRefs = GitHub.route("GET /repos/{owner}/{repo}/git/matching-refs/{ref}", {
  success: Schema.Array(
    Schema.Struct({ ref: Ref.RefName, object: Schema.Struct({ sha: Schema.String }) }),
  ),
});

/**
 * Moves a ref. `force` can only be false, so a forced move does not compile: GitHub then moves it only by a fast-forward.
 *
 * @category routes
 */
export const UpdateRef = GitHub.route("PATCH /repos/{owner}/{repo}/git/refs/{ref}", {
  payload: Schema.Struct({ sha: CommitId, force: Schema.Literal(false) }),
  success: Schema.Struct({ object: Schema.Struct({ sha: Schema.String }) }),
});

/**
 * Makes a ref. GitHub answers 422 when it exists, or when a ref is in its way.
 *
 * @category routes
 */
export const CreateRef = GitHub.route("POST /repos/{owner}/{repo}/git/refs", {
  payload: Schema.Struct({ ref: Schema.String, sha: CommitId }),
  success: Schema.Struct({ object: Schema.Struct({ sha: Schema.String }) }),
});

/** Reads the named repository variable. */
export const GetRepositoryVariable = GitHub.route(
  "GET /repos/{owner}/{repo}/actions/variables/{name}",
  {
    successStatus: 200,
    success: Schema.Struct({
      name: Schema.String,
      value: Schema.RedactedFromValue(Schema.String),
    }),
  },
);

/** Creates a repository variable after a read returned 404. */
export const CreateRepositoryVariable = GitHub.route(
  "POST /repos/{owner}/{repo}/actions/variables",
  {
    successStatus: 201,
    payload: Schema.Struct({ name: Schema.String, value: Schema.RedactedFromValue(Schema.String) }),
  },
);

/** Replaces a repository variable that was present when read. */
export const UpdateRepositoryVariable = GitHub.route(
  "PATCH /repos/{owner}/{repo}/actions/variables/{name}",
  {
    successStatus: 204,
    payload: Schema.Struct({ value: Schema.RedactedFromValue(Schema.String) }),
  },
);

const CheckKey = Schema.Struct({
  id: Schema.Int.check(Schema.isGreaterThan(0)),
  name: Schema.String,
  head_sha: CommitId,
});

const CheckRun = Schema.Struct({
  ...CheckKey.fields,
  status: Schema.Union([UnfinishedRunStatus, Schema.Literal("completed")]),
  // GitHub can set "stale", which the pinned OpenAPI response omits.
  conclusion: Schema.Unknown.pipe(
    Schema.decodeTo(
      Schema.NullOr(
        Schema.Literals([
          "success",
          "failure",
          "neutral",
          "cancelled",
          "skipped",
          "timed_out",
          "action_required",
          "stale",
        ]),
      ),
    ),
  ),
  details_url: Schema.NullOr(Schema.String),
  output: Schema.optionalKey(Schema.Unknown),
});

/** The text on a run. An update that leaves it out keeps the text that is there. */
const output = Schema.optionalKey(Schema.Struct({ title: Schema.String, summary: Schema.String }));

const CheckState = Schema.Union([
  Schema.Struct({ status: Schema.Literal("queued"), output }),
  Schema.Struct({
    status: Schema.Literal("completed"),
    conclusion: Schema.Literals(["success", "failure", "neutral"]),
    output,
  }),
]);

/** The check IDs and keys on one page of an exact name lookup, and each run's text, which only says if there is one to clear. */
export const ListNamedCheckRuns = GitHub.route(
  "GET /repos/{owner}/{repo}/commits/{ref}/check-runs",
  {
    successStatus: 200,
    query: { check_name: Schema.String, filter: Schema.Literal("all"), per_page: Schema.Int },
    success: Schema.Struct({
      total_count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
      check_runs: Schema.Array(
        CheckKey.pipe(Schema.fieldsAssign({ output: Schema.optionalKey(Schema.Unknown) })),
      ),
    }),
  },
);

/** Makes a run for the named check on the exact commit. */
export const CreateCheckRun = GitHub.route("POST /repos/{owner}/{repo}/check-runs", {
  successStatus: 201,
  payload: Schema.Union([
    CheckState.members[0].pipe(
      Schema.fieldsAssign({ name: CheckKey.fields.name, head_sha: CheckKey.fields.head_sha }),
    ),
    CheckState.members[1].pipe(
      Schema.fieldsAssign({ name: CheckKey.fields.name, head_sha: CheckKey.fields.head_sha }),
    ),
  ]),
  success: CheckRun,
});

/** Changes an existing check run's state and text without creating another run. */
export const UpdateCheckRun = GitHub.route(
  "PATCH /repos/{owner}/{repo}/check-runs/{check_run_id}",
  {
    successStatus: 200,
    payload: CheckState,
    success: CheckRun,
  },
);
