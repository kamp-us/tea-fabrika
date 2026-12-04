/**
 * What the live Layer logs in as: a plain token, no token at all (the app's HTTP client adds the credential), the App itself, or
 * one installation of the App.
 *
 * **Details**
 *
 * A plain token is held, never checked: the live Layer reads it when a call is sent. `Injected` holds nothing, and its requests
 * go with no `Authorization` header. An App or an installation is checked
 * when the Layer is built, and `@octokit/auth-app` signs the App's JWT and asks, keeps and renews the installation's token.
 * The key is PKCS#8 PEM text, handed in as a `Redacted`: the package never reads it from a file or a store.
 */
import { Data, type Redacted, Schema } from "effect";

/**
 * A plain token someone handed in, such as a person's own login. Nothing checks it when the Layer is built.
 *
 * @category models
 */
export class Token extends Data.TaggedClass("Token")<{ readonly token: Redacted.Redacted<string> }> {}

/**
 * No token at all: the app's own HTTP client, such as one that goes through an outbound proxy, adds the credential. Nothing
 * checks it when the Layer is built. A request goes with no `Authorization` header, unless a call brings its own token.
 *
 * **Details**
 *
 * An `auth: "app"` route dies under it, as under a plain token: it holds no key to sign as the App with.
 *
 * @category models
 */
export class Injected extends Data.TaggedClass("Injected") {}

/** An App id or an installation id: a whole number above 0, as GitHub gives them. */
const Id = Schema.Int.check(Schema.isGreaterThan(0));

const ReadWrite = Schema.Literals(["read", "write"]);

const ReadWriteAdmin = Schema.Literals(["read", "write", "admin"]);

const ReadOnly = Schema.Literal("read");

const WriteOnly = Schema.Literal("write");

/**
 * Every permission an installation token may be narrowed to, with the levels GitHub's description gives each, in the
 * description's order (`app-permissions` in `@octokit/openapi-types`).
 *
 * @category models
 */
export const Permissions = Schema.Struct({
  actions: Schema.optionalKey(ReadWrite),
  administration: Schema.optionalKey(ReadWrite),
  artifact_metadata: Schema.optionalKey(ReadWrite),
  attestations: Schema.optionalKey(ReadWrite),
  checks: Schema.optionalKey(ReadWrite),
  code_quality: Schema.optionalKey(ReadWrite),
  codespaces: Schema.optionalKey(ReadWrite),
  contents: Schema.optionalKey(ReadWrite),
  dependabot_secrets: Schema.optionalKey(ReadWrite),
  deployments: Schema.optionalKey(ReadWrite),
  discussions: Schema.optionalKey(ReadWrite),
  environments: Schema.optionalKey(ReadWrite),
  issues: Schema.optionalKey(ReadWrite),
  merge_queues: Schema.optionalKey(ReadWrite),
  metadata: Schema.optionalKey(ReadWrite),
  packages: Schema.optionalKey(ReadWrite),
  pages: Schema.optionalKey(ReadWrite),
  pull_requests: Schema.optionalKey(ReadWrite),
  repository_custom_properties: Schema.optionalKey(ReadWrite),
  repository_hooks: Schema.optionalKey(ReadWrite),
  repository_projects: Schema.optionalKey(ReadWriteAdmin),
  secret_scanning_alerts: Schema.optionalKey(ReadWrite),
  secrets: Schema.optionalKey(ReadWrite),
  security_events: Schema.optionalKey(ReadWrite),
  single_file: Schema.optionalKey(ReadWrite),
  statuses: Schema.optionalKey(ReadWrite),
  // Repository Variables is absent from the pinned description. Verify live scope before rollout.
  variables: Schema.optionalKey(ReadWrite),
  vulnerability_alerts: Schema.optionalKey(ReadWrite),
  workflows: Schema.optionalKey(WriteOnly),
  custom_properties_for_organizations: Schema.optionalKey(ReadWrite),
  members: Schema.optionalKey(ReadWrite),
  organization_administration: Schema.optionalKey(ReadWrite),
  organization_custom_roles: Schema.optionalKey(ReadWrite),
  organization_custom_org_roles: Schema.optionalKey(ReadWrite),
  organization_custom_properties: Schema.optionalKey(ReadWriteAdmin),
  organization_copilot_seat_management: Schema.optionalKey(ReadWrite),
  organization_copilot_agent_settings: Schema.optionalKey(ReadWrite),
  organization_announcement_banners: Schema.optionalKey(ReadWrite),
  organization_events: Schema.optionalKey(ReadOnly),
  organization_hooks: Schema.optionalKey(ReadWrite),
  organization_personal_access_tokens: Schema.optionalKey(ReadWrite),
  organization_personal_access_token_requests: Schema.optionalKey(ReadWrite),
  organization_plan: Schema.optionalKey(ReadOnly),
  organization_projects: Schema.optionalKey(ReadWriteAdmin),
  organization_packages: Schema.optionalKey(ReadWrite),
  organization_secrets: Schema.optionalKey(ReadWrite),
  organization_self_hosted_runners: Schema.optionalKey(ReadWrite),
  organization_user_blocking: Schema.optionalKey(ReadWrite),
  email_addresses: Schema.optionalKey(ReadWrite),
  followers: Schema.optionalKey(ReadWrite),
  git_ssh_keys: Schema.optionalKey(ReadWrite),
  gpg_keys: Schema.optionalKey(ReadWrite),
  interaction_limits: Schema.optionalKey(ReadWrite),
  profile: Schema.optionalKey(WriteOnly),
  starring: Schema.optionalKey(ReadWrite),
  enterprise_custom_properties_for_organizations: Schema.optionalKey(ReadWriteAdmin),
});

/**
 * The App itself: requests go with its JWT, signed with its key.
 *
 * **Details**
 *
 * `appId` is the App's id from its settings page. `key` is the App's private key as PKCS#8 PEM text
 * (`-----BEGIN PRIVATE KEY-----`): a Worker refuses the PKCS#1 text GitHub hands out. An id that is not a whole number above
 * 0 cannot be built.
 *
 * @category models
 */
export class App extends Schema.TaggedClass<App, { readonly brand: unique symbol }>()("App", {
  appId: Id,
  key: Schema.Redacted(Schema.String),
}) {}

/**
 * One installation of the App: requests go with an installation token, narrowed when asked.
 *
 * **Details**
 *
 * `appId` and `key` are the App's, as for `App`. `repositories` narrows the token to those repositories by name, and
 * `permissions` to those permissions; each left out is not sent, so the token has what the installation has. An empty list,
 * an empty set of permissions, an unknown permission and a level GitHub does not give it cannot be built.
 *
 * @category models
 */
export class Installation extends Schema.TaggedClass<Installation, { readonly brand: unique symbol }>()(
  "Installation",
  {
    appId: Id,
    key: Schema.Redacted(Schema.String),
    installationId: Id,
    repositories: Schema.optionalKey(Schema.NonEmptyArray(Schema.String)),
    permissions: Schema.optionalKey(Permissions.check(Schema.isMinProperties(1))),
  },
) {}

/**
 * What the live Layer logs in as: a plain token, no token (`Injected`), the App, or one installation of it.
 *
 * @category models
 */
export type Login = Token | Injected | App | Installation;
