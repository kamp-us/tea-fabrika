/**
 * The `@kalfa/github/AccessToken` entry point: the ask for one installation token, narrowed to some repositories and some
 * permissions, as one ordinary operation a caller runs with `GitHub.call`.
 *
 * **Details**
 *
 * The call goes as the App (`auth: "app"`), so the service must be logged in as the App or one of its installations. The client
 * keeps no token it gives and never renews one: what the token means to the caller is the caller's work. It is its own entry
 * point, apart from `Login`, so that it can be declared with `GitHub.route` with no import cycle: the root re-exports `Login`.
 */
import { Schema } from "effect";
import * as GitHub from "./GitHub.ts";
import * as Login from "./Login.ts";

/**
 * GitHub's answer to a token ask: the token, Redacted from the moment it is read, `expires_at` as an instant, and GitHub's own
 * permissions, repository selection, repositories and single file when it sends them. Its encoded form is GitHub's JSON again.
 *
 * @category models
 */
export const Answer = Schema.Struct({
  token: Schema.RedactedFromValue(Schema.String),
  expires_at: Schema.DateTimeUtcFromString,
  // Read whole: a Struct of the known permissions would drop a key GitHub adds later.
  permissions: Schema.optionalKey(Schema.Unknown),
  repository_selection: Schema.optionalKey(Schema.Literals(["all", "selected"])),
  repositories: Schema.optionalKey(
    Schema.Array(Schema.Struct({ id: Schema.Int, name: Schema.String, full_name: Schema.String })),
  ),
  single_file: Schema.optionalKey(Schema.String),
});

/**
 * Asks GitHub for an installation token: `POST /app/installations/{installation_id}/access_tokens`, sent as the App.
 *
 * **Details**
 *
 * `repositories` narrows the token to those repositories by name, and `permissions` to those permissions at those levels. Each
 * left out is not sent, never as `null`, so the token has what the installation has. The answer gives the token as a
 * `Redacted` from the moment it is read, `expires_at` as an instant, and GitHub's own `permissions`, `repository_selection`
 * and `repositories` when it sends them. `permissions` is read whole, as `unknown`: a caller decodes it with its own Schema, so a
 * permission GitHub adds later, or a level it has not used before, is seen and not dropped.
 *
 * **Example** (A token for one repository that can write issues)
 *
 * ```ts
 * import * as GitHub from "@kalfa/github"
 * import { AccessToken } from "@kalfa/github/AccessToken"
 *
 * const token = GitHub.call(AccessToken, {
 *   params: { installation_id: 678 },
 *   payload: { repositories: ["hello-world"], permissions: { issues: "write" } }
 * })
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
  success: Answer,
});
