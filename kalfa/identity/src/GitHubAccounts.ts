/**
 * The GitHub site: an `Accounts` adapter that links a person's GitHub account through our GitHub App's device flow. The `@kalfa/identity/github` entry
 * point.
 *
 * **Details**
 *
 * `layer({ clientId })` runs `GitHub.Login.deviceFlow` for the App's client id over any `GitHub` service: the live one in an app, the fake in a test. The
 * flow's user code and address pass on as `show`. Once the person says yes, the flow's user token reads `GET /user` once, and only its numeric `id`; the
 * token goes no further than that one call, and the adapter answers `authorized` with the id. A refresh token, when GitHub sends one, is never read.
 *
 * GitHub's failures become Identity's: `access_denied` is `NotAuthorized` `denied`; `expired_token`, or a code that runs out, `NotAuthorized` `expired`; a
 * rate limit `AccountsUnavailable` `rateLimited`; a 5xx or no answer `AccountsUnavailable` `unreachable`. Anything else is GitHub saying no to our app
 * itself (device flow switched off in the App's settings, a wrong client id, a 401 on `GET /user`, an answer that does not read), which none of Identity's
 * reasons fits: the stream dies, and `Accounts.make` reports it as the adapter dying, with no cause kept. This file is the one place Identity imports
 * `@kalfa/github` (decision 1797).
 */
import * as GitHub from "@kalfa/github";
import { Effect, Layer, Redacted, Schema, Stream } from "effect";

import { Accounts, type Authorizing } from "./Accounts.ts";
import { AccountsUnavailable, NotAuthorized } from "./Errors.ts";
import { AccountId, Site } from "./Ids.ts";

/**
 * The site this adapter links accounts on.
 *
 * @category models
 */
export const site: Site = Site.make("github");

/**
 * The one route Identity declares: the signed-in account, and only its numeric id.
 *
 * @category routes
 */
export const GetUser = GitHub.route("GET /user", { success: Schema.Struct({ id: AccountId }) });

/** What the device flow and the user read may fail with. */
type Failed = GitHub.GitHubError | GitHub.RateLimited | GitHub.Login.DeviceFlowEnded;

/** GitHub's failures as Identity's; a no to our app itself is a defect, named by its route and reason and never by a value. */
const translate = (error: Failed): Effect.Effect<never, NotAuthorized | AccountsUnavailable> => {
  switch (error._tag) {
    case "DeviceFlowEnded":
      return Effect.fail(
        new NotAuthorized({ site, reason: error.reason === "Denied" ? "denied" : "expired" }),
      );
    case "RateLimited":
      return Effect.fail(new AccountsUnavailable({ site, reason: "rateLimited" }));
    case "GitHubError":
      return error.reason._tag === "ServerError" || error.reason._tag === "Unavailable"
        ? Effect.fail(new AccountsUnavailable({ site, reason: "unreachable" }))
        : Effect.die(new Error(`GitHub refused ${error.operation}: ${error.reason._tag}`));
  }
};

/** One step of the flow: the code passed on, or the token used once to read the account's id, and dropped. */
const step = (
  value: GitHub.Login.ShowCode | GitHub.Login.LoggedIn,
): Effect.Effect<Authorizing, GitHub.GitHubError | GitHub.RateLimited, GitHub.GitHub> =>
  value._tag === "ShowCode"
    ? Effect.succeed({
        _tag: "show",
        code: Redacted.make(value.userCode),
        address: value.address,
      })
    : // Both `Lasting` and `Expiring` hold the access token; the refresh token is never read.
      Effect.map(
        GitHub.call(GetUser, {}, { token: value.tokens.accessToken }),
        ({ id }): Authorizing => ({ _tag: "authorized", account: { site, id } }),
      );

/**
 * The GitHub site, for the App with this client id, over the `GitHub` service it is given.
 *
 * @category layers
 */
export const layer = (options: {
  readonly clientId: string;
}): Layer.Layer<Accounts, never, GitHub.GitHub> =>
  Layer.effect(
    Accounts,
    Effect.map(
      GitHub.GitHub.useSync((github) => github),
      (github) =>
        Accounts.make({
          site,
          authorize: GitHub.Login.deviceFlow({ clientId: options.clientId }).pipe(
            Stream.mapEffect(step),
            Stream.catch((error) => Stream.fromEffect(translate(error))),
            Stream.provideService(GitHub.GitHub, github),
          ),
        }),
    ),
  );
