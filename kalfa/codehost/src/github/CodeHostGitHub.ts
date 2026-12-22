import { NoSuchCommit } from "@kalfa/git/Repository";
/**
 * The `@kalfa/codehost/github` entry point: Code hosting over `@kalfa/github`'s client, so a caller reads, opens and closes change requests on
 * GitHub, makes a host commit and comments on a change request or an issue with the same reads, writes and errors as on any host.
 *
 * **Details**
 *
 * The layer needs a `GitHub` service and sends every call with that service's own login, so a person's token, an App's
 * installation or the fake all work. It is the anticorruption layer between GitHub's words and Code hosting's: a pull request is
 * read into the core's encoded form and decoded by the core's own Schemas, and every failure of the client becomes one of the
 * core's errors, holding the client's failure as its hidden cause. No route, Schema or error of the client's leaves it.
 *
 * `grants` gives access grants over a service logged in as the App, and `granted` is `layer` sent with one grant's secret.
 */
import * as GitHub from "@kalfa/github";
import { AccessToken, type Answer, read, RevokeToken } from "@kalfa/github/AccessToken";
import {
  Context,
  DateTime,
  Effect,
  Layer,
  Match,
  Option,
  Predicate,
  PubSub,
  Redacted,
  Result,
  Schema,
  Stream,
} from "effect";

import * as AccessGrant from "../AccessGrant.ts";
import * as ChangeRequest from "../ChangeRequest.ts";
import * as CodeHost from "../CodeHost.ts";
import * as Comment from "../Comment.ts";
import {
  AlreadyOpen,
  ChangeRequestEnded,
  HostRefused,
  type HostUnavailable,
  HostUnreadable,
  NoSuchBranch,
  NoSuchChangeRequest,
  type WriteError,
  WriteMayHaveApplied,
} from "../Errors.ts";
import { HostAccount } from "../HostAccount.ts";
import { HostSettings } from "../HostSettings.ts";
import type { Action } from "../internal/action.ts";
import { writerOf } from "../internal/write.ts";
import type * as Read from "../Read.ts";
import { RepositoryPath } from "../RepositoryPath.ts";
import type * as Settings from "../Settings.ts";
import * as ChangeRequestWrites from "./ChangeRequestWrites.ts";
import * as CheckWrite from "./CheckWrite.ts";
import {
  type Ask,
  type ClientFailure,
  pagesInOrder,
  readError,
  split,
  writeError,
} from "./Client.ts";
import * as Closing from "./Closing.ts";
import * as Commit from "./Commit.ts";
import { type Delivery, wakes } from "./Deliveries.ts";
import * as IssueComments from "./IssueComments.ts";
import * as Issues from "./Issues.ts";
import {
  exactContents,
  exactIssues,
  exactPulls,
  exactVariables,
  gives,
  hasVariables,
  needs,
  opened,
} from "./Permissions.ts";
import { changeRequest, hasBase } from "./Pull.ts";
import * as RepositoryVariables from "./RepositoryVariables.ts";
import * as ReviewChecks from "./ReviewChecks.ts";
import {
  GetHostSettings,
  GetIssue,
  GetPull,
  ListPulls,
  PostComment,
  PullNumber,
  RepoInstallation,
  User,
} from "./Routes.ts";

type Tag = ChangeRequest.ChangeRequest["_tag"];

type Services =
  | CodeHost.CodeHost
  | CodeHost.CommitWriter
  | CodeHost.CommentWriter
  | CodeHost.OpenWriter
  | CodeHost.CloseWriter
  | CodeHost.CloseNoteWriter
  | CodeHost.PostCheckWriter;

type HostError = HostUnavailable | HostRefused | HostUnreadable;

// GitHub's largest page ("max 100"): a smaller one only costs more requests.
const PAGE = 100;

// GitHub's side of each state: its `state` query names only `open`, `closed` and `all`.
const SIDE: Readonly<Record<Tag, "open" | "closed">> = {
  Draft: "open",
  Open: "open",
  Merged: "closed",
  Closed: "closed",
};

/** The `state` query for a filter: one side when every state the filter names is on it, else both. */
const stateQuery = (filter: ChangeRequest.Filter): "open" | "closed" | "all" => {
  const [side, ...others] = new Set((filter.states ?? []).map((state) => SIDE[state]));

  return side !== undefined && others.length === 0 ? side : "all";
};

/** A refusal with why, holding the client failure under it as its hidden cause when there is one. */
const refuse = (
  reason: HostRefused["reason"],
  under?: ClientFailure,
): Effect.Effect<never, HostRefused> =>
  Effect.fail(
    new HostRefused(under === undefined ? { reason } : { reason, cause: Redacted.make(under) }),
  );

/**
 * Why an issues-route answer is not the issue asked, or none when it is: an answer of another number (a transfer GitHub followed) is
 * `moved`, and a pull request, which the issues route answers too, with `pull_request`, is `kind`.
 */
const notTheIssue = (
  number: number,
  answer: GitHub.Success<typeof GetIssue>,
): Option.Option<"moved" | "kind"> =>
  answer.number !== number
    ? Option.some("moved")
    : answer.pull_request !== undefined
      ? Option.some("kind")
      : Option.none();

/**
 * The check before a comment: the target is there as the kind it names, or `HostRefused` with why, and nothing is posted. An issue is read
 * on the issues route. A pull request is read on the pulls route, whose 404 is the same for an issue's number as for nothing at all, so
 * the issues route is read after it: an issue there is `kind`, anything else `missing`, each holding the 404 as its hidden cause. A pull
 * answer of another number is `moved`.
 */
const check = (on: Comment.Target): Effect.Effect<void, HostError, GitHub.GitHub> => {
  const params = split(on.id.repository);
  const issue = (number: number) =>
    GitHub.call(GetIssue, { params: { ...params, issue_number: number } }).pipe(
      Effect.mapError(readError),
    );

  return Match.valueTags(on, {
    OnChangeRequest: ({ id }) =>
      GitHub.call(PullNumber, { params: { ...params, pull_number: id.number } }).pipe(
        Effect.map((pull): Result.Result<GitHub.Success<typeof PullNumber>, ClientFailure> =>
          Result.succeed(pull),
        ),
        // The 404 is kept, as the cause of the refusal the issues route decides.
        Effect.catchReason("GitHubError", "ClientError", (reason, error) =>
          reason.status === 404 ? Effect.succeed(Result.fail(error)) : Effect.fail(error),
        ),
        Effect.mapError(readError),
        Effect.flatMap((found) =>
          Result.match(found, {
            onSuccess: (pull) => (pull.number === id.number ? Effect.void : refuse("moved")),
            onFailure: (notFound) =>
              Effect.flatMap(issue(id.number), (answer) =>
                refuse(
                  Option.isNone(notTheIssue(id.number, answer)) ? "kind" : "missing",
                  notFound,
                ),
              ),
          }),
        ),
      ),
    OnIssue: ({ id }) =>
      Effect.flatMap(issue(id.number), (answer) =>
        Option.match(notTheIssue(id.number, answer), {
          onNone: () => Effect.void,
          onSome: (why) => refuse(why),
        }),
      ),
  });
};

/** A comment: the check, then one post with the text as its body, byte for byte. An answer that is no `Comment` may still be a posted one. */
const comment = (
  on: Comment.Target,
  text: Comment.Text,
): Effect.Effect<Comment.Posted, HostUnreadable | WriteError, GitHub.GitHub> =>
  check(on).pipe(
    Effect.andThen(
      GitHub.call(PostComment, {
        params: { ...split(on.id.repository), issue_number: on.id.number },
        payload: { body: text },
      }).pipe(Effect.mapError(writeError)),
    ),
    Effect.flatMap((posted) =>
      Schema.decodeUnknownEffect(Comment.Posted)({ id: posted.id, link: posted.html_url }).pipe(
        Effect.mapError((cause) => new WriteMayHaveApplied({ cause: Redacted.make(cause) })),
      ),
    ),
  );

/** Only this exact filter can use pull write permission. Own its source across the page requests. */
const openLookup = ({ states, source, author }: ChangeRequest.Filter) => {
  if (
    states?.length !== 2 ||
    !states.includes("Open") ||
    !states.includes("Draft") ||
    author !== undefined ||
    source === undefined
  ) {
    return undefined;
  }

  const { repository, name } = source;
  if (Option.isNone(repository)) return undefined;

  const path = repository.value;
  return {
    head: `${split(path).owner}:${name}`,
    filter: new ChangeRequest.Filter({
      states: ["Draft", "Open"],
      source: new ChangeRequest.SourceBranch({ repository: Option.some(path), name }),
    }),
  };
};

const list = (
  repository: RepositoryPath,
  filter: ChangeRequest.Filter,
  most: number,
  head: string | undefined,
) => {
  const params = split(repository);
  const query =
    head === undefined
      ? { state: stateQuery(filter), per_page: PAGE }
      : { state: "open" as const, per_page: PAGE, head };
  const pages = GitHub.pages(ListPulls, { params, query });
  return (head === undefined ? pages : pagesInOrder(pages, query)).pipe(
    Stream.mapError(readError),
    Stream.flatMap(Stream.fromIterable),
    // Verify the base on the scoped path before translation can stamp it with the asked repository.
    Stream.mapEffect((pull) =>
      head !== undefined && !hasBase(repository, pull)
        ? Effect.fail(new HostUnreadable({ cause: Redacted.make(pull) }))
        : changeRequest(repository, pull),
    ),
    Stream.filter((each) => filter.matches(each)),
    // One past the limit is enough: the core fails it TooMany, and no further page is asked.
    Stream.take(most + 1),
    Stream.runCollect,
  );
};

const reads = (ask: Ask, guard: Guard): Read.Reads => ({
  hostSettings: (repository) =>
    Effect.andThen(
      guard(repository, ["read"]),
      ask(GitHub.call(GetHostSettings, { params: split(repository) })).pipe(
        Effect.map(
          (current) =>
            new HostSettings({
              mergeCommit: current.allow_merge_commit,
              squash: current.allow_squash_merge,
              rebase: current.allow_rebase_merge,
              defaultBranch: current.default_branch,
              deleteSourceBranch: current.delete_branch_on_merge,
              autoMerge: current.allow_auto_merge,
            }),
        ),
        Effect.mapError(readError),
      ),
    ),
  reviews: (id, most) =>
    Effect.andThen(guard(id.repository, ["read"]), ask(ReviewChecks.reviews(id, most))),
  checks: (repository, commit, most) =>
    Effect.andThen(guard(repository, ["read"]), ask(ReviewChecks.checks(repository, commit, most))),
  closingIssues: (repository, filter, most) =>
    Effect.andThen(
      guard(repository, ["read"]),
      ask(Closing.closingIssues(repository, filter, most, stateQuery(filter))),
    ),
  changeRequest: (id) =>
    Effect.andThen(
      guard(id.repository, ["read"]),
      ask(
        GitHub.call(GetPull, { params: { ...split(id.repository), pull_number: id.number } }),
      ).pipe(
        Effect.asSome,
        // GitHub's 404 is "it does not have one": none, never an error.
        Effect.catchReason("GitHubError", "ClientError", (reason, error) =>
          reason.status === 404 ? Effect.succeedNone : Effect.fail(error),
        ),
        Effect.mapError(readError),
        Effect.flatMap((found) =>
          Effect.transposeOption(
            Option.map(found, (pull) =>
              hasBase(id.repository, pull)
                ? changeRequest(id.repository, pull)
                : Effect.fail(new HostUnreadable({ cause: Redacted.make(pull) })),
            ),
          ),
        ),
      ),
    ),
  changeRequests: (repository, filter, most) =>
    guard(repository, ["read"]).pipe(
      Effect.as(undefined),
      Effect.catchTag("HostRefused", (error) => {
        const lookup = openLookup(filter);
        return error.reason === "grant" && lookup !== undefined
          ? Effect.as(guard(repository, ["open"]), lookup)
          : Effect.fail(error);
      }),
      Effect.flatMap((lookup) =>
        ask(list(repository, lookup?.filter ?? filter, most, lookup?.head)),
      ),
    ),
  issue: (id) => Effect.andThen(guard(id.repository, ["read"]), ask(Issues.one(id))),
  issues: (repository, filter, most) =>
    Effect.andThen(guard(repository, ["read"]), ask(Issues.scan(repository, filter, most))),
  issueComments: (repository, filter, most) =>
    Effect.andThen(
      guard(repository, ["read"]),
      ask(
        filter.issue === undefined
          ? IssueComments.repository(repository, filter, most)
          : IssueComments.issue(repository, filter.issue, filter, most),
      ),
    ),
});

/**
 * The check before a read or a write: the grant opens every action on the repository now, or `HostRefused` with the grant's why
 * (`expired` or `grant`) and nothing is sent.
 */
type Guard = (
  repository: RepositoryPath,
  actions: ReadonlyArray<Action>,
) => Effect.Effect<void, HostRefused>;

const guarded =
  (grant: AccessGrant.AccessGrant): Guard =>
  (repository, actions) =>
    Effect.flatMap(DateTime.now, (at) =>
      Option.match(
        Option.firstSomeOf(actions.map((action) => grant.refusal(repository, action, at))),
        {
          onNone: () => Effect.void,
          onSome: (why) => refuse(why),
        },
      ),
    );

/**
 * The service, with every request of a login route sent with the grant's secret, on REST and on GraphQL. `pages` takes no token, so it is put on
 * here. A service with no GraphQL keeps none.
 */
const sendWith = (
  grant: AccessGrant.AccessGrant,
  github: GitHub.GitHub["Service"],
): GitHub.GitHub["Service"] => {
  const withSecret = <Q extends GitHub.Request | GitHub.GraphQLRequest>(request: Q): Q =>
    request.auth._tag === "Login"
      ? { ...request, auth: GitHub.Auth.Token({ token: grant.secret }) }
      : request;
  const { sendGraphQL } = github;

  return {
    poll: github.poll,
    send: (request) => github.send(withSecret(request)),
    ...(sendGraphQL === undefined
      ? {}
      : { sendGraphQL: (request) => sendGraphQL(withSecret(request)) }),
  };
};

/**
 * What the GitHub layers take besides the settings.
 *
 * @category models
 */
export interface Options {
  /** Webhook deliveries the app already checked. Each one wakes the watches it touches; polling stays underneath. */
  readonly deliveries?: Stream.Stream<Delivery>;
}

/** How the layer's watches are given answers: polled, and woken by the deliveries when there are any. */
const watchingOf = Effect.fnUntraced(function* (
  poll: GitHub.GitHub["Service"]["poll"],
  options: Options | undefined,
) {
  const deliveries = options?.deliveries;
  // With no deliveries, polling is all there is.
  if (deliveries === undefined) return CodeHost.Watching.Polled(poll);
  const hub = yield* PubSub.unbounded<Delivery>();
  // In the layer's scope; the hub is never shut, so a source that ends leaves the watches polled.
  yield* Effect.forkScoped(Stream.runIntoPubSub(deliveries, hub));
  return CodeHost.Watching.Polled(poll, wakes(hub));
});

/** No check: the service's own login, whose own permissions GitHub checks. */
const open: Guard = () => Effect.void;

/**
 * The reads and writers, built once. With no grant, every request goes with the service's own login
 * and nothing is checked here. With a grant, every request of a login route goes with its secret, and each read and write is
 * checked against it first.
 */
const hosting = (
  settings: Settings.Values,
  grant: Option.Option<AccessGrant.AccessGrant>,
  options: Options | undefined,
): Layer.Layer<Services, never, GitHub.GitHub> =>
  Layer.effectContext(
    GitHub.GitHub.use(
      Effect.fnUntraced(function* (service) {
        const post = yield* CheckWrite.make;
        const { github, guard } = Option.match(grant, {
          onNone: () => ({ github: service, guard: open }),
          onSome: (each) => ({ github: sendWith(each, service), guard: guarded(each) }),
        });
        const ask: Ask = (effect) => Effect.provideService(effect, GitHub.GitHub, github);
        const watching = yield* watchingOf(github.poll, options);

        return Context.make(
          CodeHost.CodeHost,
          // A watch asks again after each `GitHub.poll`, or at once on a delivery that touches it; each read passes the grant's check.
          CodeHost.make(reads(ask, guard), settings, watching),
        ).pipe(
          Context.add(
            CodeHost.CommitWriter,
            writerOf("commit", (asked) =>
              Effect.andThen(guard(asked.repository, ["push"]), ask(Commit.commit(asked))),
            ),
          ),
          Context.add(
            CodeHost.CommentWriter,
            writerOf("comment", ({ on, text }) =>
              Effect.andThen(
                guard(
                  on.id.repository,
                  Match.valueTags(on, {
                    OnIssue: () => ["comment"] as const,
                    OnChangeRequest: () => ["read", "comment"] as const,
                  }),
                ),
                ask(comment(on, text)),
              ),
            ),
          ),
          Context.add(
            CodeHost.OpenWriter,
            writerOf("open", ({ repository, ask: requested }) =>
              Effect.andThen(
                guard(repository, ["open"]),
                ask(ChangeRequestWrites.open(repository, requested)),
              ).pipe(
                Effect.mapError((error) => {
                  if (error._tag === "DuplicatePull")
                    return new AlreadyOpen({ cause: error.cause });
                  if (error._tag === "MissingHead" || error._tag === "MissingBase")
                    return new NoSuchBranch({ cause: error.cause });
                  return error;
                }),
              ),
            ),
          ),
          Context.add(
            CodeHost.CloseWriter,
            writerOf("close", ({ id }) =>
              Effect.andThen(
                guard(id.repository, ["close"]),
                ask(ChangeRequestWrites.close(id)),
              ).pipe(
                Effect.mapError((error) => {
                  if (error._tag === "MissingPull")
                    return new NoSuchChangeRequest({ id, cause: error.cause });
                  if (error._tag === "MergedPull")
                    return new ChangeRequestEnded({ id, cause: error.cause });
                  return error;
                }),
              ),
            ),
          ),
          Context.add(
            CodeHost.CloseNoteWriter,
            writerOf("closeNote", ({ id, note }) =>
              Effect.andThen(
                guard(id.repository, ["close"]),
                ask(ChangeRequestWrites.note(id, note)),
              ).pipe(
                Effect.mapError((error) =>
                  error._tag === "MissingPull"
                    ? new NoSuchChangeRequest({ id, cause: error.cause })
                    : error,
                ),
              ),
            ),
          ),
          Context.add(
            CodeHost.PostCheckWriter,
            writerOf("postCheck", ({ repository, commit, post: requested }) =>
              Effect.andThen(
                guard(repository, ["postCheck"]),
                ask(post(repository, commit, requested)),
              ).pipe(
                Effect.mapError((error) =>
                  error._tag === "MissingCommit" ? new NoSuchCommit({ id: commit }) : error,
                ),
                Effect.flatMap((run) =>
                  ReviewChecks.checkFromRun(run).pipe(
                    Effect.mapError(
                      (cause) => new WriteMayHaveApplied({ cause: Redacted.make(cause) }),
                    ),
                  ),
                ),
              ),
            ),
          ),
        );
      }),
    ),
  );

/**
 * Code hosting over `@kalfa/github`'s client, with the settings the core reads: the reads and the open, close, close note, check, commit and comment writers.
 * It sends with whatever login the `GitHub` service has.
 *
 * **Details**
 *
 * A one read is `GET /repos/{owner}/{repo}/pulls/{pull_number}`, and GitHub's 404 is none. A list read pages through
 * `GET /repos/{owner}/{repo}/pulls` 100 at a time, asks GitHub's `state` for the filter's states and filters the rest on this
 * side, and stops asking once one change request is past the limit. A rate limit, a 5xx and no answer are `HostUnavailable`; any
 * other 4xx is `HostRefused`; an answer it cannot read is `HostUnreadable`.
 *
 * An issue read is `GET /repos/{owner}/{repo}/issues/{issue_number}`: GitHub's 404 or 410, a pull request's number, and an issue
 * GitHub followed to another number or repository are none. A page of issues reads `GET /repos/{owner}/{repo}/issues` sorted by
 * update time, oldest first, 100 at a time, with `since` one second before where the page starts, and drops pull requests here.
 * After each GitHub page it asks page 1 again from the newest time seen, so an issue edited during the read moves no other one out of
 * sight; only inside one second that fills a GitHub page does it follow page numbers.
 *
 * A page of a repository's issue comments reads `GET /repos/{owner}/{repo}/issues/comments` by the same loop; one issue's reads
 * `GET /repos/{owner}/{repo}/issues/{issue_number}/comments` whole, in GitHub's id order, and sorts it here. Pull request conversation
 * comments, told by their `/pull/` page, are dropped; a 404 or 410 on one issue is no comments.
 * The closing read pages the same pull list, then asks GraphQL for each matched pull request's `closingIssuesReferences` by its node id,
 * 100 pull requests a call and 25 references each, then 100 at a time for one with more. It sends no GraphQL past the limit. An issue
 * of the pull request's own repository carries the asked path; any other, GitHub's `nameWithOwner`. Any `null` in the answer, or a node
 * that is not the one asked, is `HostUnreadable`.
 *
 * A watch reads at once, then again after each `GitHub.poll`. With `options.deliveries`, webhook deliveries the app already checked
 * with `events`, a delivery that touches what a watch reads makes it read at once, through the same grant check; it never carries the
 * answer. `pull_request` wakes that pull request and every list of its repository, `pull_request_review` that pull request's reviews,
 * `check_run` and `status` the checks of that commit, `repository` every read of the repository, and `repository_ruleset` nothing yet.
 * Paths compare as exact text.
 *
 * Closing reads the pull before updating it and skips the update if it is already closed. It posts nothing.
 * A close note on its own is one `POST /repos/{owner}/{repo}/issues/{issue_number}/comments` under the `close` action: it never reads
 * or updates the pull. Its 404 is `NoSuchChangeRequest`; a 5xx, no answer to a post that left, and an answer that is not GitHub's 201
 * with a comment are `WriteMayHaveApplied`; any other failure maps as a comment's does.
 * Posting a check finds its exact name on the requested commit, then creates or updates one run. An uncertain reply is not retried.
 *
 * A comment reads its target first, on the pulls route for a change request and on the issues route for an issue, and then posts
 * `POST /repos/{owner}/{repo}/issues/{issue_number}/comments`. A target that is not there as its kind is `HostRefused`. A 5xx, no
 * answer to a post that left, and an answer to the post it cannot read are `WriteMayHaveApplied`. Every error made from a failure of
 * the client holds that failure as its hidden cause.
 *
 * A host commit follows the rule of `HostCommit` with GitHub's Git Data routes: it reads the parent and each folder along each
 * changed path, runs git's edit check, posts each new content and each changed folder whole, posts the commit, then reads the
 * branch and moves it with `force: false` (`GET git/ref`, then `PATCH git/refs`), or reads every ref in a new branch's way and makes
 * it (`GET git/matching-refs`, then `POST git/refs`). A failure before the ref step changes nothing anyone can reach, so only the
 * ref step can be `WriteMayHaveApplied`. GitHub's REST API has no compare-and-swap on a ref: in the one round trip between the
 * branch read and the PATCH, a person who moves the branch back to an ancestor of the parent loses that move.
 *
 * @category layers
 */
export const layer = (
  settings: Settings.Values,
  options?: Options,
): Layer.Layer<Services, never, GitHub.GitHub> => hosting(settings, Option.none(), options);

export { type Delivery, events } from "./Deliveries.ts";
export { redeliverer, type RedeliveryOptions } from "./Redelivery.ts";

// ---------------------------------------------------------------------------------------------------------
// Access grants: an installation token narrowed to one repository and the asked actions, and the layers that use one
// ---------------------------------------------------------------------------------------------------------

/**
 * A failure of the token ask, without the answer under it: an `Undecodable` answer keeps only its message, since the failure
 * under it holds the answer, and so the token.
 */
const withoutAnswer = (error: ClientFailure): ClientFailure =>
  Predicate.isTagged(error, "GitHubError") && Predicate.isTagged(error.reason, "Undecodable")
    ? new GitHub.GitHubError({
        operation: error.operation,
        reason: new GitHub.Undecodable({ side: error.reason.side, message: error.reason.message }),
      })
    : error;

type TokenAnswer = typeof Answer.Type;

/**
 * The repositories a token opens, as GitHub wrote them. No list is `"all"` only when GitHub says so. One name that is the asked path
 * but for letter case is `HostRefused` `letter_case`: GitHub finds a repository in any case, and Code hosting's paths are exact text.
 * Each listed repository goes with its own GitHub id.
 */
const repositoriesOf = (
  asked: RepositoryPath,
  answer: TokenAnswer,
): Effect.Effect<Pick<AccessGrant.Answer, "repositories">, HostRefused | HostUnreadable> => {
  if (answer.repositories === undefined) {
    return answer.repository_selection === "all"
      ? Effect.succeed({ repositories: "all" })
      : Effect.fail(new HostUnreadable({}));
  }

  const names = answer.repositories.map((each) => each.full_name);
  const [only, ...others] = names;

  if (
    only !== undefined &&
    others.length === 0 &&
    only !== asked &&
    only.toLowerCase() === asked.toLowerCase()
  ) {
    return refuse("letter_case");
  }

  return Schema.decodeUnknownEffect(
    Schema.Struct({
      repositories: Schema.Array(
        Schema.Struct({ path: RepositoryPath, id: AccessGrant.RepositoryId }),
      ),
    }),
  )({
    repositories: answer.repositories.map((each) => ({ path: each.full_name, id: each.id })),
  }).pipe(Effect.mapError((cause) => new HostUnreadable({ cause: Redacted.make(cause) })));
};

/**
 * Ends a token GitHub gave, sent with the token itself. GitHub's 401 says it takes the token no more, which is the goal: done too. Any
 * other failure reads as a read's does.
 */
const revoke = (
  github: GitHub.GitHub["Service"],
  token: Redacted.Redacted<string>,
): AccessGrant.Answer["revoke"] =>
  GitHub.call(RevokeToken, {}, { token }).pipe(
    Effect.catchReason("GitHubError", "ClientError", (reason, error) =>
      reason.status === 401 ? Effect.void : Effect.fail(error),
    ),
    Effect.mapError(readError),
    Effect.provideService(GitHub.GitHub, github),
  );

interface GrantOptions {
  readonly exactComment?: boolean;
  readonly exactPullRequests?: boolean;
  readonly exactPush?: boolean;
}

/**
 * One ask on GitHub, three requests in order: the App's installation on the repository, a token narrowed to that repository and the
 * asked actions' permissions, and the App's own user, read with the new token. The answer is what GitHub gave, never the ask, and
 * carries the revoke of its token. A step after the token that fails or is interrupted revokes the token, since nobody will hold it, and
 * fails as it would; so does a token answer whose other fields do not read. Only the token request holds interrupts.
 */
const give =
  (
    github: GitHub.GitHub["Service"],
    { exactComment, exactPullRequests, exactPush }: GrantOptions,
  ): AccessGrant.Give =>
  (asked, restore) =>
    Effect.gen(function* () {
      const { actions } = asked;
      const variables = actions.includes("putRepositoryVariable");
      if (
        (variables && actions.length !== 1) ||
        (exactComment && (actions.length !== 1 || actions[0] !== "comment")) ||
        (exactPullRequests &&
          (actions.length !== 2 || !actions.includes("open") || !actions.includes("close"))) ||
        (exactPush && (actions.length !== 1 || actions[0] !== "push"))
      ) {
        return yield* refuse("grant");
      }
      const exactPermissions = variables
        ? exactVariables
        : exactComment
          ? exactIssues
          : exactPullRequests
            ? exactPulls
            : exactPush
              ? exactContents
              : undefined;

      const { owner, repo } = split(asked.repository);
      // No token yet: an interrupt may stop the lookup and its rate-limit waits.
      const installation = yield* restore(
        GitHub.call(RepoInstallation, { params: { owner, repo } }),
      ).pipe(Effect.mapError(readError));
      // Held: GitHub may make the token before its reply arrives, so the reply is always read.

      // Remember the wire status while still reading the token so a wrong success can be revoked.
      let tokenStatus: number | undefined;
      const minting =
        exactPermissions !== undefined
          ? {
              ...github,
              send: (request: GitHub.Request) =>
                github.send(request).pipe(
                  Effect.tap((reply) =>
                    Effect.sync(() => {
                      tokenStatus = reply.status;
                    }),
                  ),
                ),
            }
          : github;
      const issued = yield* GitHub.call(AccessToken, {
        params: { installation_id: installation.id },
        payload: { repositories: [repo], permissions: needs(asked.actions) },
      }).pipe(
        Effect.provideService(GitHub.GitHub, minting),
        Effect.mapError((error) => readError(withoutAnswer(error))),
      );
      const end = revoke(github, issued.token);

      // `onError` is in place before `restore` lets an interrupt in, so an interrupt here revokes the token too.
      return yield* restore(
        Effect.gen(function* () {
          // The rest of GitHub's answer, read here so that a detail that does not read still ends the token.
          const answer = yield* read(issued).pipe(Effect.mapError(readError));
          if (
            exactPermissions !== undefined
              ? tokenStatus !== 201 ||
                answer.repository_selection !== "selected" ||
                answer.single_file !== undefined ||
                !exactPermissions(answer.permissions)
              : hasVariables(answer.permissions)
          ) {
            return yield* new HostUnreadable({});
          }
          const actions = yield* Effect.fromOption(opened(answer.permissions)).pipe(
            Effect.mapError(() => new HostUnreadable({})),
          );
          const listed = yield* repositoriesOf(asked.repository, answer);
          // A JWT reaches only the App's own routes, so the bot is read with the token just given.
          const bot = yield* GitHub.call(
            User,
            { params: { username: `${installation.app_slug}[bot]` } },
            { token: answer.token },
          ).pipe(Effect.mapError(readError));
          const account = yield* Schema.decodeUnknownEffect(HostAccount)({
            id: bot.id,
            name: bot.login,
          }).pipe(Effect.mapError((cause) => new HostUnreadable({ cause: Redacted.make(cause) })));

          return {
            account,
            ...listed,
            actions,
            expires: answer.expires_at,
            secret: answer.token,
            revoke: end,
          };
        }),
        // The revoke's own outcome is on its `github.call` span; the step's error stays the one the caller gets.
      ).pipe(Effect.onError(() => Effect.ignore(end)));
    }).pipe(Effect.provideService(GitHub.GitHub, github));

/**
 * Access grants on GitHub, over a `GitHub` service logged in as the App (or one of its installations): each grant is an installation
 * token narrowed to the asked repository and the permissions its actions need.
 *
 * **Details**
 *
 * An ask sends `GET /repos/{owner}/{repo}/installation` and `POST /app/installations/{installation_id}/access_tokens` as the App,
 * then `GET /users/<app_slug>[bot]` with the new token, for the account the grant acts as. A token nobody will hold, because the core
 * refused the grant, a step after the token failed, the rest of the token answer did not read or an interrupt kept it from the caller,
 * is ended at once with a fourth request, `DELETE /installation/token`, sent with that token; GitHub's 401 there counts as ended. An
 * interrupt waits on the token request only. What it gives for an ask is what the ask's permissions cover (`open` brings `close`,
 * `putRefRule` brings `putHostSettings`), and the actions are the ones GitHub's answer
 * really opens. A permission no action names, other than `metadata: read`, is `HostUnreadable`.
 * With `exactComment`, the only ask is `comment` and the token must have `issues: write`.
 * With `exactPullRequests`, the ask must be exactly `open` and `close` and the token must have `pull_requests: write`.
 * With `exactPush`, the only ask is `push` and the token must have `contents: write`.
 * These modes require a 201 token answer, selected repositories and no `single_file`. Only `metadata: read` may appear
 * alongside the required permission. The core still checks the exact repository and expiry.
 * Failures read as a read's do: a rate limit, a 5xx and no answer are `HostUnavailable`, any other 4xx (no installation on the
 * repository, a permission the installation lacks) is `HostRefused`, and an unreadable answer is `HostUnreadable`.
 *
 * @category layers
 */
export const grants = (
  settings: Settings.GrantValues,
  options: GrantOptions = {},
): Layer.Layer<AccessGrant.AccessGrants, never, GitHub.GitHub> =>
  Layer.effect(
    AccessGrant.AccessGrants,
    GitHub.GitHub.use((github) =>
      Effect.succeed(AccessGrant.make({ give: give(github, options), gives }, settings)),
    ),
  );

/**
 * Code hosting over `@kalfa/github`'s client, sent with one access grant's secret: the same reads and writers as `layer`,
 * refused before any request when the grant does not open them.
 *
 * **Details**
 *
 * Opening, closing and adding a close note need only their corresponding action on the target repository. A Draft/Open list for
 * one known source can also use `open`; it uses the pull list's head query and checks the source on this side. All other reads
 * need `read` on the target repository. A host commit needs `push` (on GitHub `contents: write`, which also reads the git data the
 * commit reads). An issue comment needs `comment`; a change request comment needs both `read` and `comment`. Each is checked against
 * the grant, as exact text, at the instant it is asked: a grant that does not open it, or one that has expired, fails `HostRefused`
 * and sends nothing. A list read checks once, before its first page; a grant that ends while later pages are asked gets GitHub's 401,
 * which is `HostRefused`.
 *
 * @category layers
 */
export const granted = (
  grant: AccessGrant.AccessGrant,
  settings: Settings.Values,
  options?: Options,
): Layer.Layer<Services, never, GitHub.GitHub> => hosting(settings, Option.some(grant), options);

/** Provides repository-variable calls only through the supplied grant. */
export const repositoryVariables = (
  grant: AccessGrant.AccessGrant,
): Layer.Layer<CodeHost.RepositoryVariables, never, GitHub.GitHub> =>
  Layer.effect(
    CodeHost.RepositoryVariables,
    GitHub.GitHub.use((github) => Effect.succeed(RepositoryVariables.scoped(grant, github))),
  );

/** Opt in separately. The push grant must still be live at the read and again at DELETE. */
export const branchDeletion = (
  grant: AccessGrant.AccessGrant,
): Layer.Layer<CodeHost.DeleteBranchWriter, never, GitHub.GitHub> =>
  Layer.effect(
    CodeHost.DeleteBranchWriter,
    Effect.map(GitHub.GitHub, (service) => {
      const github = sendWith(grant, {
        poll: service.poll,
        send: (request) => service.send({ ...request, singleAttempt: true }),
      });
      const guard = guarded(grant);
      return writerOf("deleteBranch", ({ repository, branch, expected }) =>
        Commit.deleteBranch(repository, branch, expected, guard(repository, ["push"])).pipe(
          Effect.provideService(GitHub.GitHub, github),
        ),
      );
    }),
  );
