/**
 * The `@kalfa/github/AccessToken` entry point: the ask for one installation token, narrowed to some repositories and some
 * permissions, as one ordinary operation a caller runs with `GitHub.call`.
 *
 * **Details**
 *
 * The call goes as the App (`auth: "app"`), so the service must be logged in as the App or one of its installations. The client
 * keeps no token it gives and never renews one: what the token means to the caller is the caller's work. It is its own entry
 * point, apart from `Login`, so that it can be declared with `GitHub.route` with no import cycle: the root re-exports `Login`.
 * The call reads the token alone, and `read` reads the rest, so a caller holds the token even when the rest does not read.
 * `RevokeToken` ends a token the caller will not use.
 */
import { Effect, Schema } from "effect";

import * as GitHub from "./GitHub.ts";
import * as Login from "./Login.ts";

/** The token of a token answer, Redacted from the moment it is read. */
const token = Schema.RedactedFromValue(Schema.String);

/** What a token answer holds beside its token. */
const details = {
  expires_at: Schema.DateTimeUtcFromString,
  // Read whole: a Struct of the known permissions would drop a key GitHub adds later.
  permissions: Schema.optionalKey(Schema.Unknown),
  repository_selection: Schema.optionalKey(Schema.Literals(["all", "selected"])),
  repositories: Schema.optionalKey(
    Schema.Array(Schema.Struct({ id: Schema.Int, name: Schema.String, full_name: Schema.String })),
  ),
  single_file: Schema.optionalKey(Schema.String),
};

const Details = Schema.Struct(details);

/**
 * GitHub's answer to a token ask, read whole: the token, Redacted from the moment it is read, `expires_at` as an instant, and
 * GitHub's own permissions, repository selection, repositories and single file when it sends them. Its encoded form is GitHub's
 * JSON again. `read` gives it.
 *
 * @category models
 */
export const Answer = Schema.Struct({ token, ...details });

/**
 * GitHub's answer to a token ask, read only as far as its token: the token, Redacted from the moment it is read, and every other
 * field as GitHub sent it, unread. So a caller holds the token, and can end it, even when the rest does not read. `read` reads the
 * rest.
 *
 * @category models
 */
export const Issued = Schema.Struct({
  token,
  expires_at: Schema.optionalKey(Schema.Unknown),
  permissions: Schema.optionalKey(Schema.Unknown),
  repository_selection: Schema.optionalKey(Schema.Unknown),
  repositories: Schema.optionalKey(Schema.Unknown),
  single_file: Schema.optionalKey(Schema.Unknown),
});

/**
 * Asks GitHub for an installation token: `POST /app/installations/{installation_id}/access_tokens`, sent as the App.
 *
 * **Details**
 *
 * `repositories` narrows the token to those repositories by name, and `permissions` to those permissions at those levels. Each
 * left out is not sent, never as `null`, so the token has what the installation has. The call gives `Issued`: the token as a
 * `Redacted` from the moment it is read, and the rest unread. `read` then gives `expires_at` as an instant, and GitHub's own
 * `permissions`, `repository_selection` and `repositories` when it sends them. `permissions` is read whole, as `unknown`: a caller
 * decodes it with its own Schema, so a permission GitHub adds later, or a level it has not used before, is seen and not dropped.
 *
 * **Example** (A token for one repository that can write issues)
 *
 * ```ts
 * import * as GitHub from "@kalfa/github"
 * import { AccessToken, read } from "@kalfa/github/AccessToken"
 * import { Effect } from "effect"
 *
 * const token = GitHub.call(AccessToken, {
 *   params: { installation_id: 678 },
 *   payload: { repositories: ["hello-world"], permissions: { issues: "write" } }
 * }).pipe(Effect.flatMap(read))
 * ```
 *
 * @category routes
 */
export const AccessToken = GitHub.route("POST /app/installations/{installation_id}/access_tokens", {
  auth: "app",
  payload: Schema.Struct({
    repositories: Schema.optionalKey(Schema.Array(Schema.String)),
    permissions: Schema.optionalKey(Login.Permissions),
  }),
  success: Issued,
});

/**
 * Reads the rest of an issued token's answer, and gives it whole.
 *
 * **Details**
 *
 * It fails as the call failed before the token was read apart: `GitHubError` of the token route, with an `Undecodable` answer
 * whose cause is the `SchemaError`. The decoder is never handed the token, so no failure holds it.
 *
 * @category reading
 */
export const read = (
  issued: typeof Issued.Type,
): Effect.Effect<typeof Answer.Type, GitHub.GitHubError> => {
  const { token: held, ...rest } = issued;

  return Schema.decodeUnknownEffect(Details)(rest).pipe(
    Effect.map((each) => ({ token: held, ...each })),
    Effect.mapError(GitHub.refusedBy(AccessToken, "answer")),
  );
};

/**
 * Ends the installation token it is sent with, before it expires: `DELETE /installation/token`, sent with that token as the call's
 * own. GitHub answers 204 with no body, and 401 for a token it takes no more.
 *
 * @category routes
 */
export const RevokeToken = GitHub.route("DELETE /installation/token");
