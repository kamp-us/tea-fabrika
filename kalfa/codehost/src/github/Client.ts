/**
 * What every part of `/github` shares about the client: how a path splits into GitHub's owner and repo, and how a failure of the
 * client becomes one of the core's errors. Not exported by the entry point.
 *
 * **Details**
 *
 * Every error made here holds the client's failure as its hidden cause (`Hidden.Cause`), so a caller can read it on purpose and no
 * log shows it.
 */
import * as GitHub from "@kalfa/github";
import { Effect, Match, Predicate, Redacted, Stream } from "effect";

import {
  HostRefused,
  HostUnavailable,
  HostUnreadable,
  type WriteError,
  WriteMayHaveApplied,
} from "../Errors.ts";
import type { RepositoryPath } from "../RepositoryPath.ts";

/**
 * Every failure a call of the client gives.
 *
 * @category models
 */
export type ClientFailure = GitHub.GitHubError | GitHub.RateLimited;

/**
 * Runs a call of the client with the service a layer was built over.
 *
 * @category models
 */
export type Ask = <A, E>(effect: Effect.Effect<A, E, GitHub.GitHub>) => Effect.Effect<A, E>;

/** A lookup before writing must finish the same query in page order. Keep its path and login in GitHub.pages. */
export const pagesInOrder = <A>(
  pages: Stream.Stream<A, ClientFailure, GitHub.GitHub>,
  fixed: Readonly<Record<string, string | number>>,
): Stream.Stream<A, ClientFailure, GitHub.GitHub> =>
  Stream.unwrap(
    Effect.map(GitHub.GitHub, (github) => {
      let page = 1;
      const client = GitHub.GitHub.of({
        ...github,
        send: (request) => {
          const { page: next, ...query } = request.query;
          const sameQuery =
            Object.keys(query).length === Object.keys(fixed).length &&
            Object.entries(fixed).every(
              ([key, value]) => query[key] === value || query[key] === String(value),
            );
          if (sameQuery && next === (page === 1 ? undefined : String(page)))
            return github.send(request);

          return Effect.fail(
            new GitHub.GitHubError({
              operation: request.route,
              reason: new GitHub.Undecodable({
                side: "answer",
                message: "unexpected GitHub lookup page",
              }),
            }),
          );
        },
      });

      // Count decoded pages, not sends: retrying a page must keep its number.
      return pages.pipe(
        Stream.provideService(GitHub.GitHub, client),
        Stream.tap(() =>
          Effect.sync(() => {
            page += 1;
          }),
        ),
      );
    }),
  );

/**
 * The two halves of a path: the text before the first `/`, and the rest, which the client encodes as one segment.
 *
 * @category conversions
 */
export const split = (path: RepositoryPath): { readonly owner: string; readonly repo: string } => {
  const slash = path.indexOf("/");

  return { owner: path.slice(0, slash), repo: path.slice(slash + 1) };
};

/** Which side of a call a client failure came from: a read, or a write. Each refuses a 4xx with its own reason. */
type Side = "read" | "write";

/**
 * The reason a `ClientError` refuses with. A 401 is the login not taken. On a read, a 404 or 410 is GitHub's "not there, as far as this
 * login can see". On a write it is not: GitHub also answers 404 for a workflow file a token may not change, so a write's 4xx is the
 * host's own no, `denied`, as is every other 4xx.
 */
const refusedFor = (status: number, side: Side): HostRefused["reason"] =>
  status === 401
    ? "login"
    : side === "read" && (status === 404 || status === 410)
      ? "missing"
      : "denied";

/**
 * A login that failed when its token was asked again, before any request went out: a GitHub outage under it is the host
 * unavailable, and any other cause (a key that cannot sign, a refused key or App id, an unreadable answer) is the login not taken.
 */
const loginError = (
  failed: GitHub.LoginFailed,
  cause: { readonly cause: Redacted.Redacted<ClientFailure> },
): HostUnavailable | HostRefused =>
  Predicate.isTagged(failed.cause, "ServerError") || Predicate.isTagged(failed.cause, "Unavailable")
    ? new HostUnavailable(cause)
    : new HostRefused({ reason: "login", ...cause });

/** A failure of the client as a read's error, a 4xx refused as `side` says. */
const asRead =
  (side: Side) =>
  (error: ClientFailure): HostUnavailable | HostRefused | HostUnreadable => {
    const cause = { cause: Redacted.make(error) };

    return Match.valueTags(error, {
      RateLimited: () => new HostUnavailable(cause),
      GitHubError: ({ reason }) =>
        Match.valueTags(reason, {
          // A 404 on a list is a repository GitHub does not have, or one hidden from this login: it cannot tell which. A rate
          // limit is never a ClientError: the client fails with RateLimited, read from GitHub's headers.
          ClientError: ({ status }) =>
            new HostRefused({ reason: refusedFor(status, side), ...cause }),
          ServerError: () => new HostUnavailable(cause),
          Unavailable: () => new HostUnavailable(cause),
          // Only a login token no header can carry fails as input here: the login is not taken.
          Undecodable: ({ side: at }) =>
            at === "answer"
              ? new HostUnreadable(cause)
              : new HostRefused({ reason: "login", ...cause }),
          GraphQLErrors: () => new HostUnreadable(cause),
          LoginFailed: (failed) => loginError(failed, cause),
        }),
    });
  };

/**
 * Every failure of the client on a read, as one of the core's errors, holding the very failure as its hidden cause. A 404 or 410 is
 * `missing`.
 *
 * @category conversions
 */
export const readError: (error: ClientFailure) => HostUnavailable | HostRefused | HostUnreadable =
  asRead("read");

/** A read inside a write could not change the host, even when its answer cannot be read. */
export const preflightError = (error: ClientFailure): HostRefused | HostUnavailable => {
  const failure = readError(error);
  return failure._tag === "HostUnreadable"
    ? new HostRefused({ reason: "denied", cause: Redacted.make(error) })
    : failure;
};

/** GitHub uses 404 when the resource is absent to this login. */
export const isNotFound = (error: ClientFailure): boolean =>
  error._tag === "GitHubError" &&
  error.reason._tag === "ClientError" &&
  error.reason.status === 404;

/**
 * Every failure of the client on a post nothing can reach yet (a blob, a folder or a commit no ref points at): the errors a read gets,
 * since nothing anyone can reach changed, but a 4xx is the host's own no, as on any write, never `missing`. Each holds the very failure
 * as its hidden cause.
 *
 * @category conversions
 */
export const objectError: (error: ClientFailure) => HostUnavailable | HostRefused | HostUnreadable =
  asRead("write");

/**
 * Every failure of the client on a write that changes what a caller can see (a comment's post, a ref's move), holding the very
 * failure as its hidden cause. A rate limit, and no answer to a request that never left, changed nothing; a 5xx, no answer to a
 * request that left, and an answer it cannot read may have applied it.
 *
 * @category conversions
 */
export const writeError = (error: ClientFailure): WriteError => {
  const cause = { cause: Redacted.make(error) };

  return Match.valueTags(error, {
    RateLimited: () => new HostUnavailable(cause),
    GitHubError: ({ reason }) =>
      Match.valueTags(reason, {
        // A 4xx is GitHub's no: locked, gone, or a body it calls blank or too long. A rate limit is RateLimited, never a 4xx.
        ClientError: ({ status }) =>
          new HostRefused({ reason: refusedFor(status, "write"), ...cause }),
        ServerError: ({ mayHaveApplied }) =>
          mayHaveApplied ? new WriteMayHaveApplied(cause) : new HostUnavailable(cause),
        Unavailable: ({ mayHaveApplied }) =>
          mayHaveApplied ? new WriteMayHaveApplied(cause) : new HostUnavailable(cause),
        Undecodable: ({ side }) =>
          side === "answer"
            ? new WriteMayHaveApplied(cause)
            : new HostRefused({ reason: "login", ...cause }),
        GraphQLErrors: () => new WriteMayHaveApplied(cause),
        // The login fails before the request is sent, so nothing was written: the same errors a read gets.
        LoginFailed: (failed) => loginError(failed, cause),
      }),
  });
};
