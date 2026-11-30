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
import { Effect, Match, Predicate, Redacted } from "effect";
import { HostRefused, HostUnavailable, HostUnreadable, type WriteError, WriteMayHaveApplied } from "../Errors.ts";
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

/**
 * The two halves of a path: the text before the first `/`, and the rest, which the client encodes as one segment.
 *
 * @category conversions
 */
export const split = (path: RepositoryPath): { readonly owner: string; readonly repo: string } => {
  const slash = path.indexOf("/");

  return { owner: path.slice(0, slash), repo: path.slice(slash + 1) };
};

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

/**
 * Every failure of the client on a read, or on a post nothing can reach yet (a blob, a folder or a commit no ref points at), as one of
 * the core's errors, holding the very failure as its hidden cause.
 *
 * @category conversions
 */
export const readError = (error: ClientFailure): HostUnavailable | HostRefused | HostUnreadable => {
  const cause = { cause: Redacted.make(error) };

  return Match.valueTags(error, {
    RateLimited: () => new HostUnavailable(cause),
    GitHubError: ({ reason }) =>
      Match.valueTags(reason, {
        // A 404 on a list is a repository GitHub does not have, or one hidden from this login: it cannot tell which. A rate
        // limit is never a ClientError: the client fails with RateLimited, read from GitHub's headers.
        ClientError: () => new HostRefused(cause),
        ServerError: () => new HostUnavailable(cause),
        Unavailable: () => new HostUnavailable(cause),
        // Only a login token no header can carry fails as input here: the access is missing.
        Undecodable: ({ side }) => (side === "answer" ? new HostUnreadable(cause) : new HostRefused(cause)),
        LoginFailed: (failed) => loginError(failed, cause),
      }),
  });
};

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
        ClientError: () => new HostRefused(cause),
        ServerError: () => new WriteMayHaveApplied(cause),
        Unavailable: ({ mayHaveApplied }) =>
          mayHaveApplied ? new WriteMayHaveApplied(cause) : new HostUnavailable(cause),
        Undecodable: ({ side }) => (side === "answer" ? new WriteMayHaveApplied(cause) : new HostRefused(cause)),
        // The login fails before the request is sent, so nothing was written: the same errors a read gets.
        LoginFailed: (failed) => loginError(failed, cause),
      }),
  });
};
