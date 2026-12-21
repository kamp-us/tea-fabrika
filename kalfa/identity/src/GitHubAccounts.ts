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
 * itself, `AppRefused`: `device_flow_disabled` is `switchedOff` (the App's "Enable Device Flow" box is off), `incorrect_client_credentials` is
 * `unknownApp`, and every other answer (another OAuth code, a 4xx on `GET /user`, an answer that does not read) is `unexpected`. Nothing dies. The
 * `identity.authorize` span then holds `kalfa.github.refused`: GitHub's OAuth code when it is one plain word, else the reason's tag, and never GitHub's
 * free text. This file is the one place Identity imports `@kalfa/github` (decision 1797).
 */
import * as GitHub from "@kalfa/github";
import { Effect, Layer, Redacted, Schema, Stream } from "effect";

import { Accounts, type Authorizing } from "./Accounts.ts";
import { AccountsUnavailable, AppRefused, NotAuthorized } from "./Errors.ts";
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

/** GitHub's OAuth code, when it is one plain word: anything else is GitHub's free text, which no span holds. */
const PLAIN = /^[a-z][a-z_]{0,63}$/u;

/** What the owner fixes, by what GitHub refused our app with. */
const refusedBy = (reason: GitHub.GitHubError["reason"]): AppRefused["reason"] => {
  if (reason._tag !== "ClientError") {
    return "unexpected";
  }

  switch (reason.errors) {
    case "device_flow_disabled":
      return "switchedOff";
    case "incorrect_client_credentials":
      return "unknownApp";
    default:
      return "unexpected";
  }
};

/** GitHub's word for the refusal, for the span: its OAuth code when that is a plain word, else the reason's tag. */
const wordOf = (reason: GitHub.GitHubError["reason"]): string =>
  reason._tag === "ClientError" && typeof reason.errors === "string" && PLAIN.test(reason.errors)
    ? reason.errors
    : reason._tag;

/** GitHub's failures as Identity's: nothing GitHub answers is a defect. */
const translate = (
  error: Failed,
): Effect.Effect<never, NotAuthorized | AccountsUnavailable | AppRefused> => {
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
        : Effect.andThen(
            Effect.annotateCurrentSpan({ "kalfa.github.refused": wordOf(error.reason) }),
            Effect.fail(new AppRefused({ site, reason: refusedBy(error.reason) })),
          );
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
