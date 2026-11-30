/**
 * The `@kalfa/codehost/github` entry point: Code hosting over `@kalfa/github`'s client, so a caller reads change requests on
 * GitHub with the same two reads and the same four errors as on any host.
 *
 * **Details**
 *
 * The layer needs a `GitHub` service and sends every call with that service's own login, so a person's token, an App's
 * installation or the fake all work. It is the anticorruption layer between GitHub's words and Code hosting's: a pull request is
 * read into the core's encoded form and decoded by the core's own Schemas, and every failure of the client becomes one of the
 * core's errors. No route, Schema or error of the client's leaves it.
 */
import * as GitHub from "@kalfa/github";
import { Effect, Layer, Match, Option, Predicate, Schema, Stream } from "effect";
import * as ChangeRequest from "../ChangeRequest.ts";
import * as CodeHost from "../CodeHost.ts";
import { HostRefused, HostUnavailable, HostUnreadable } from "../Errors.ts";
import type * as Read from "../Read.ts";
import type { RepositoryPath } from "../RepositoryPath.ts";
import type * as Settings from "../Settings.ts";
import { GetPull, ListPulls, type Pull } from "./Routes.ts";

type Tag = ChangeRequest.ChangeRequest["_tag"];

type HostError = HostUnavailable | HostRefused | HostUnreadable;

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
        }).pipe(Effect.mapError(() => new HostUnreadable({}))),
    }),
  );

/** GitHub's rate limit answers as a 4xx: a 429, or a 403 whose message says so. */
const isRateLimit = (client: GitHub.ClientError): boolean =>
  client.status === 429 ||
  (client.status === 403 &&
    client.message !== undefined &&
    (client.message.startsWith("API rate limit exceeded") || client.message.includes("secondary rate limit")));

/** Every failure of the client, as one of the core's errors. */
const readError = (error: GitHub.GitHubError | GitHub.RateLimited): HostError =>
  Match.valueTags(error, {
    RateLimited: () => new HostUnavailable({}),
    GitHubError: ({ reason }) =>
      Match.valueTags(reason, {
        // A 404 on a list is a repository GitHub does not have, or one hidden from this login: it cannot tell which.
        ClientError: (client) => (isRateLimit(client) ? new HostUnavailable({}) : new HostRefused({})),
        ServerError: () => new HostUnavailable({}),
        Unavailable: () => new HostUnavailable({}),
        // Only a login token no header can carry fails as input here: the access is missing.
        Undecodable: ({ side }) => (side === "answer" ? new HostUnreadable({}) : new HostRefused({})),
        // A login that failed when its token was asked again: a GitHub outage under it is the host unavailable, and any
        // other cause (a key that cannot sign, a refused key or App id, an unreadable answer) is access that is missing.
        LoginFailed: ({ cause }) =>
          Predicate.isTagged(cause, "ServerError") || Predicate.isTagged(cause, "Unavailable")
            ? new HostUnavailable({})
            : new HostRefused({}),
      }),
  });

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
 * Code hosting over `@kalfa/github`'s client, with the settings the core reads. It sends with whatever login the `GitHub`
 * service has.
 *
 * **Details**
 *
 * A one read is `GET /repos/{owner}/{repo}/pulls/{pull_number}`, and GitHub's 404 is none. A list read pages through
 * `GET /repos/{owner}/{repo}/pulls` 100 at a time, asks GitHub's `state` for the filter's states and filters the rest on this
 * side, and stops asking once one change request is past the limit. A rate limit, a 5xx and no answer are `HostUnavailable`; any
 * other 4xx is `HostRefused`; an answer it cannot read, a deleted fork or account included, is `HostUnreadable`.
 *
 * @category layers
 */
export const layer = (settings: Settings.Values): Layer.Layer<CodeHost.CodeHost, never, GitHub.GitHub> =>
  Layer.effect(
    CodeHost.CodeHost,
    GitHub.GitHub.use((github) =>
      Effect.succeed(
        CodeHost.make(
          reads((effect) => Effect.provideService(effect, GitHub.GitHub, github)),
          settings,
        ),
      ),
    ),
  );
