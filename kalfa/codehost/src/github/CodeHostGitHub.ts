/**
 * The `@kalfa/codehost/github` entry point: Code hosting over `@kalfa/github`'s client, so a caller reads change requests on
 * GitHub and comments on a change request or an issue with the same reads, writes and errors as on any host. It offers comments
 * and no host commit yet.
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
import { AccessToken } from "@kalfa/github/AccessToken";
import { Context, DateTime, Effect, Layer, Match, Option, Predicate, Redacted, Schema, Stream } from "effect";
import * as AccessGrant from "../AccessGrant.ts";
import * as ChangeRequest from "../ChangeRequest.ts";
import * as CodeHost from "../CodeHost.ts";
import * as Comment from "../Comment.ts";
import { HostRefused, HostUnavailable, HostUnreadable, type WriteError, WriteMayHaveApplied } from "../Errors.ts";
import { HostAccount } from "../HostAccount.ts";
import type { Action } from "../internal/action.ts";
import { Comments } from "../internal/write.ts";
import type * as Read from "../Read.ts";
import { RepositoryPath } from "../RepositoryPath.ts";
import type * as Settings from "../Settings.ts";
import { needs, opened } from "./Permissions.ts";
import { GetIssue, GetPull, ListPulls, PostComment, type Pull, PullNumber, RepoInstallation, User } from "./Routes.ts";

type Tag = ChangeRequest.ChangeRequest["_tag"];

type HostError = HostUnavailable | HostRefused | HostUnreadable;

type ClientFailure = GitHub.GitHubError | GitHub.RateLimited;

/** Runs a call of the client with the service the layer was built over. */
type Ask = <A, E>(effect: Effect.Effect<A, E, GitHub.GitHub>) => Effect.Effect<A, E>;

// GitHub's largest page ("max 100"): a smaller one only costs more requests.
const PAGE = 100;

// The two halves of a path: the text before the first `/`, and the rest, which the client encodes as one segment.
const split = (path: RepositoryPath): { readonly owner: string; readonly repo: string } => {
  const slash = path.indexOf("/");

  return { owner: path.slice(0, slash), repo: path.slice(slash + 1) };
};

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

/**
 * The class of a pull request. Only `merged_at` says merged: GitHub writes a `merge_commit_sha` on pulls it only test-merged.
 * A closed draft is closed. A merged pull that is still open is none: GitHub never sends one, and an answer that cannot be is
 * not read.
 */
const classOf = (pull: Pull): Option.Option<Tag> =>
  Match.value(pull.state).pipe(
    Match.when("closed", () => Option.some<Tag>(pull.merged_at === null ? "Closed" : "Merged")),
    Match.when("open", () =>
      pull.merged_at === null ? Option.some<Tag>(pull.draft === true ? "Draft" : "Open") : Option.none(),
    ),
    Match.exhaustive,
  );

/**
 * A pull request of the repository asked, as a change request. It is written in the core's encoded form and decoded by the
 * core's Schema, so every check of the core's words runs. The id is the asked path, never GitHub's spelling, and so is the
 * source of a pull from the repository itself, told by GitHub's repository id.
 */
const changeRequest = (asked: RepositoryPath, pull: Pull): Effect.Effect<ChangeRequest.ChangeRequest, HostUnreadable> =>
  Option.all({
    tag: classOf(pull),
    user: Option.fromNullishOr(pull.user),
    from: Option.fromNullishOr(pull.head.repo),
  }).pipe(
    Option.match({
      // A deleted fork or account leaves nothing the core's words can say.
      onNone: () => Effect.fail(new HostUnreadable({})),
      onSome: ({ tag, user, from }) =>
        Schema.decodeUnknownEffect(ChangeRequest.ChangeRequest)({
          _tag: tag,
          id: { repository: asked, number: pull.number },
          source: { repository: from.id === pull.base.repo.id ? asked : from.full_name, name: pull.head.ref },
          target: pull.base.ref,
          newest: pull.head.sha,
          title: pull.title,
          description: pull.body ?? "",
          author: { id: user.id, name: user.login },
          ...(tag === "Merged" ? { mergedAs: pull.merge_commit_sha } : {}),
        }).pipe(Effect.mapError((cause) => new HostUnreadable({ cause: Redacted.make(cause) }))),
    }),
  );

/** GitHub's rate limit answers as a 4xx: a 429, or a 403 whose message says so. */
const isRateLimit = (client: GitHub.ClientError): boolean =>
  client.status === 429 ||
  (client.status === 403 &&
    client.message !== undefined &&
    (client.message.startsWith("API rate limit exceeded") || client.message.includes("secondary rate limit")));

/**
 * A login that failed when its token was asked again, before any request went out: a GitHub outage under it is the host
 * unavailable, and any other cause (a key that cannot sign, a refused key or App id, an unreadable answer) is access that is missing.
 */
const loginError = (
  failed: GitHub.LoginFailed,
  cause: { readonly cause: Redacted.Redacted<ClientFailure> },
): HostUnavailable | HostRefused =>
  Predicate.isTagged(failed.cause, "ServerError") || Predicate.isTagged(failed.cause, "Unavailable")
    ? new HostUnavailable(cause)
    : new HostRefused(cause);

/** Every failure of the client on a read, as one of the core's errors, holding the very failure as its hidden cause. */
const readError = (error: ClientFailure): HostError => {
  const cause = { cause: Redacted.make(error) };

  return Match.valueTags(error, {
    RateLimited: () => new HostUnavailable(cause),
    GitHubError: ({ reason }) =>
      Match.valueTags(reason, {
        // A 404 on a list is a repository GitHub does not have, or one hidden from this login: it cannot tell which.
        ClientError: (client) => (isRateLimit(client) ? new HostUnavailable(cause) : new HostRefused(cause)),
        ServerError: () => new HostUnavailable(cause),
        Unavailable: () => new HostUnavailable(cause),
        // Only a login token no header can carry fails as input here: the access is missing.
        Undecodable: ({ side }) => (side === "answer" ? new HostUnreadable(cause) : new HostRefused(cause)),
        LoginFailed: (failed) => loginError(failed, cause),
      }),
  });
};

/**
 * Every failure of the client on the post of a comment, holding the very failure as its hidden cause. A rate limit, and no answer to a
 * request that never left, posted nothing; a 5xx, no answer to a request that left, and an answer it cannot read may have posted it.
 */
const writeError = (error: ClientFailure): WriteError => {
  const cause = { cause: Redacted.make(error) };

  return Match.valueTags(error, {
    RateLimited: () => new HostUnavailable(cause),
    GitHubError: ({ reason }) =>
      Match.valueTags(reason, {
        // A 4xx is GitHub's no: locked, gone, or a body it calls blank or too long.
        ClientError: (client) => (isRateLimit(client) ? new HostUnavailable(cause) : new HostRefused(cause)),
        ServerError: () => new WriteMayHaveApplied(cause),
        Unavailable: ({ mayHaveApplied }) =>
          mayHaveApplied ? new WriteMayHaveApplied(cause) : new HostUnavailable(cause),
        Undecodable: ({ side }) => (side === "answer" ? new WriteMayHaveApplied(cause) : new HostRefused(cause)),
        // The login fails before the post is sent, so nothing was posted: the same errors a read gets.
        LoginFailed: (failed) => loginError(failed, cause),
      }),
  });
};

/**
 * The check before a comment: the target is there as the kind it names. A pull request is read on the pulls route. An issue is read on the
 * issues route, which answers a pull request too, with `pull_request`: that is no issue. An answer of another number (a transfer GitHub
 * followed) is about another item. Either is `HostRefused`, and nothing is posted.
 */
const check = (on: Comment.Target): Effect.Effect<void, HostError, GitHub.GitHub> => {
  const params = split(on.id.repository);

  return Match.valueTags(on, {
    OnChangeRequest: ({ id }) =>
      GitHub.call(PullNumber, { params: { ...params, pull_number: id.number } }).pipe(
        Effect.mapError(readError),
        Effect.flatMap((pull) => (pull.number === id.number ? Effect.void : Effect.fail(new HostRefused({})))),
      ),
    OnIssue: ({ id }) =>
      GitHub.call(GetIssue, { params: { ...params, issue_number: id.number } }).pipe(
        Effect.mapError(readError),
        Effect.flatMap((issue) =>
          issue.number === id.number && issue.pull_request === undefined
            ? Effect.void
            : Effect.fail(new HostRefused({})),
        ),
      ),
  });
};

/** A comment: the check, then one post with the text as its body, byte for byte. An answer that is no `Comment` may still be a posted one. */
const comment = (
  on: Comment.Target,
  text: Comment.Text,
): Effect.Effect<Comment.Comment, HostUnreadable | WriteError, GitHub.GitHub> =>
  check(on).pipe(
    Effect.andThen(
      GitHub.call(PostComment, {
        params: { ...split(on.id.repository), issue_number: on.id.number },
        payload: { body: text },
      }).pipe(Effect.mapError(writeError)),
    ),
    Effect.flatMap((posted) =>
      Schema.decodeUnknownEffect(Comment.Comment)({ id: posted.id, link: posted.html_url }).pipe(
        Effect.mapError((cause) => new WriteMayHaveApplied({ cause: Redacted.make(cause) })),
      ),
    ),
  );

const reads = (ask: Ask): Read.Reads => ({
  changeRequest: (id) =>
    ask(GitHub.call(GetPull, { params: { ...split(id.repository), pull_number: id.number } })).pipe(
      Effect.asSome,
      // GitHub's 404 is "it does not have one": none, never an error.
      Effect.catchReason("GitHubError", "ClientError", (reason, error) =>
        reason.status === 404 ? Effect.succeedNone : Effect.fail(error),
      ),
      Effect.mapError(readError),
      Effect.flatMap((found) =>
        Effect.transposeOption(Option.map(found, (pull) => changeRequest(id.repository, pull))),
      ),
    ),
  changeRequests: (repository, filter, most) =>
    GitHub.pages(ListPulls, { params: split(repository), query: { state: stateQuery(filter), per_page: PAGE } }).pipe(
      Stream.mapError(readError),
      Stream.flatMap(Stream.fromIterable),
      // Each item is read before the filter, so an unreadable one fails the list and never shortens it.
      Stream.mapEffect((pull) => changeRequest(repository, pull)),
      Stream.filter((each) => filter.matches(each)),
      // One past the limit is enough: the core fails it TooMany, and no further page is asked.
      Stream.take(most + 1),
      Stream.runCollect,
      ask,
    ),
});

/**
 * Code hosting over `@kalfa/github`'s client, with the settings the core reads: the reads, the `Writer`, and comments. It sends with
 * whatever login the `GitHub` service has.
 *
 * **Details**
 *
 * A one read is `GET /repos/{owner}/{repo}/pulls/{pull_number}`, and GitHub's 404 is none. A list read pages through
 * `GET /repos/{owner}/{repo}/pulls` 100 at a time, asks GitHub's `state` for the filter's states and filters the rest on this
 * side, and stops asking once one change request is past the limit. A rate limit, a 5xx and no answer are `HostUnavailable`; any
 * other 4xx is `HostRefused`; an answer it cannot read, a deleted fork or account included, is `HostUnreadable`.
 *
 * A comment reads its target first, on the pulls route for a change request and on the issues route for an issue, and then posts
 * `POST /repos/{owner}/{repo}/issues/{issue_number}/comments`. A target that is not there as its kind is `HostRefused`. A 5xx, no
 * answer to a post that left, and an answer to the post it cannot read are `WriteMayHaveApplied`. Every error made from a failure of
 * the client holds that failure as its hidden cause. A host commit is not offered yet: a program that commits over this layer still
 * needs `Commits`, so it does not compile.
 *
 * @category layers
 */
export const layer = (
  settings: Settings.Values,
): Layer.Layer<CodeHost.CodeHost | CodeHost.Writer | Comments, never, GitHub.GitHub> =>
  Layer.effectContext(
    GitHub.GitHub.use((github) => {
      const ask: Ask = (effect) => Effect.provideService(effect, GitHub.GitHub, github);

      return Effect.succeed(
        Context.make(CodeHost.CodeHost, CodeHost.make(reads(ask), settings)).pipe(
          Context.add(CodeHost.Writer, CodeHost.writer),
          Context.add(Comments, Comments.of({ comment: (on, text) => ask(comment(on, text)) })),
        ),
      );
    }),
  );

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

type TokenAnswer = GitHub.Success<typeof AccessToken>;

/**
 * The repositories a token opens, as GitHub wrote them. No list is `"all"` only when GitHub says so. One name that is the asked path
 * but for letter case is `HostRefused`: GitHub finds a repository in any case, and Code hosting's paths are exact text.
 */
const repositoriesOf = (
  asked: RepositoryPath,
  answer: TokenAnswer,
): Effect.Effect<AccessGrant.Answer["repositories"], HostRefused | HostUnreadable> => {
  if (answer.repositories === undefined) {
    return answer.repository_selection === "all" ? Effect.succeed("all") : Effect.fail(new HostUnreadable({}));
  }

  const names = answer.repositories.map((each) => each.full_name);
  const [only, ...others] = names;

  if (only !== undefined && others.length === 0 && only !== asked && only.toLowerCase() === asked.toLowerCase()) {
    return Effect.fail(new HostRefused({}));
  }

  return Schema.decodeUnknownEffect(Schema.Array(RepositoryPath))(names).pipe(
    Effect.mapError((cause) => new HostUnreadable({ cause: Redacted.make(cause) })),
  );
};

/**
 * One ask on GitHub, three requests in order: the App's installation on the repository, a token narrowed to that repository and the
 * asked actions' permissions, and the App's own user, read with the new token. The answer is what GitHub gave, never the ask.
 */
const give =
  (github: GitHub.GitHub["Service"]): AccessGrant.Give =>
  (asked) =>
    Effect.gen(function* () {
      const { owner, repo } = split(asked.repository);
      const installation = yield* GitHub.call(RepoInstallation, { params: { owner, repo } }).pipe(
        Effect.mapError(readError),
      );
      const answer = yield* GitHub.call(AccessToken, {
        params: { installation_id: installation.id },
        payload: { repositories: [repo], permissions: needs(asked.actions) },
      }).pipe(Effect.mapError((error) => readError(withoutAnswer(error))));
      const actions = yield* Effect.fromOption(opened(answer.permissions)).pipe(
        Effect.mapError(() => new HostUnreadable({})),
      );
      const repositories = yield* repositoriesOf(asked.repository, answer);
      // A JWT reaches only the App's own routes, so the bot is read with the token just given.
      const bot = yield* GitHub.call(
        User,
        { params: { username: `${installation.app_slug}[bot]` } },
        { token: answer.token },
      ).pipe(Effect.mapError(readError));
      const account = yield* Schema.decodeUnknownEffect(HostAccount)({ id: bot.id, name: bot.login }).pipe(
        Effect.mapError((cause) => new HostUnreadable({ cause: Redacted.make(cause) })),
      );

      return { account, repositories, actions, expires: answer.expires_at, secret: answer.token };
    }).pipe(Effect.provideService(GitHub.GitHub, github));

/**
 * Access grants on GitHub, over a `GitHub` service logged in as the App (or one of its installations): each grant is an installation
 * token narrowed to the asked repository and the permissions its actions need.
 *
 * **Details**
 *
 * An ask sends `GET /repos/{owner}/{repo}/installation` and `POST /app/installations/{installation_id}/access_tokens` as the App,
 * then `GET /users/<app_slug>[bot]` with the new token, for the account the grant acts as. The actions are the ones GitHub's answer
 * really opens, so an ask GitHub can only give wider (`open` without `close`, `putRefRule` without `putHostSettings`) is refused
 * as wider unless `codehost.grant.wider` allows it. A permission no action names, other than `metadata: read`, is `HostUnreadable`.
 * Failures read as a read's do: a rate limit, a 5xx and no answer are `HostUnavailable`, any other 4xx (no installation on the
 * repository, a permission the installation lacks) is `HostRefused`, and an unreadable answer is `HostUnreadable`.
 *
 * @category layers
 */
export const grants = (settings: Settings.GrantValues): Layer.Layer<AccessGrant.AccessGrants, never, GitHub.GitHub> =>
  Layer.effect(
    AccessGrant.AccessGrants,
    GitHub.GitHub.use((github) => Effect.succeed(AccessGrant.make(give(github), settings))),
  );

/** The check before a read or a comment: the grant opens every action on the repository now, or `HostRefused` and nothing is sent. */
type Guard = (repository: RepositoryPath, actions: ReadonlyArray<Action>) => Effect.Effect<void, HostRefused>;

const guarded =
  (grant: AccessGrant.AccessGrant): Guard =>
  (repository, actions) =>
    Effect.flatMap(DateTime.now, (at) =>
      actions.every((action) => grant.opens(repository, action, at)) ? Effect.void : Effect.fail(new HostRefused({})),
    );

/** The reads, each checked for `read` on its repository first. A list checks once, before its first page. */
const guardedReads = (inner: Read.Reads, guard: Guard): Read.Reads => ({
  changeRequest: (id) => Effect.andThen(guard(id.repository, ["read"]), inner.changeRequest(id)),
  changeRequests: (repository, filter, most) =>
    Effect.andThen(guard(repository, ["read"]), inner.changeRequests(repository, filter, most)),
});

/** The service, with every request of a login route sent with the grant's secret. `pages` takes no token, so it is put on here. */
const sendWith = (grant: AccessGrant.AccessGrant, github: GitHub.GitHub["Service"]): GitHub.GitHub["Service"] => ({
  poll: github.poll,
  send: (request) =>
    github.send(
      request.auth._tag === "Login" ? { ...request, auth: GitHub.Auth.Token({ token: grant.secret }) } : request,
    ),
});

/**
 * Code hosting over `@kalfa/github`'s client, sent with one access grant's secret: the same reads and comments as `layer`, refused
 * before any request when the grant does not open them.
 *
 * **Details**
 *
 * A read needs `read` on its repository, and a comment needs `read` and `comment` (its target is read first). Each is checked against
 * the grant, as exact text, at the instant it is asked: a grant that does not open it, or one that has expired, fails `HostRefused`
 * and sends nothing. A list read checks once, before its first page; a grant that ends while later pages are asked gets GitHub's 401,
 * which is `HostRefused`.
 *
 * @category layers
 */
export const granted = (
  grant: AccessGrant.AccessGrant,
  settings: Settings.Values,
): Layer.Layer<CodeHost.CodeHost | CodeHost.Writer | Comments, never, GitHub.GitHub> =>
  Layer.effectContext(
    GitHub.GitHub.use((service) => {
      const github = sendWith(grant, service);
      const ask: Ask = (effect) => Effect.provideService(effect, GitHub.GitHub, github);
      const guard = guarded(grant);

      return Effect.succeed(
        Context.make(CodeHost.CodeHost, CodeHost.make(guardedReads(reads(ask), guard), settings)).pipe(
          Context.add(CodeHost.Writer, CodeHost.writer),
          Context.add(
            Comments,
            Comments.of({
              comment: (on, text) =>
                Effect.andThen(guard(on.id.repository, ["read", "comment"]), ask(comment(on, text))),
            }),
          ),
        ),
      );
    }),
  );
