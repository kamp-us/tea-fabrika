/**
 * fabrikalfa's settings: one group, read from `fabrikalfa/.fabrikalfa/fabrikalfa.toml` at deploy and carried to the Worker as a snapshot.
 *
 * **Details**
 *
 * The app's own settings are the App id, the askers and the relationships. Each is repo-file-only: a deploy reads only the committed file,
 * so a change is a reviewed pull request. The group also joins the settings of every kalfa package the Worker uses (`github.*`,
 * `codehost.*`, `secrets.routes`), so each value is checked when the deploy reads the file. A Worker cannot read files: the deploy takes the
 * group's first snapshot, and the Worker starts the group from it with `SettingGroup.layerFromSnapshots`.
 */
import { Settings as CodeHostSettings } from "@kalfa/codehost";
import { Setting, SettingGroup } from "@kalfa/config";
import * as GitHubSettings from "@kalfa/github/Settings";
import { SecretsSettings } from "@kalfa/secrets";
import { Config, ConfigProvider, Effect, type Layer, Option, Schema, Stream } from "effect";
import type * as Digest from "effect/crypto/Digest";

/**
 * An asker's name: a lowercase word with single hyphens, as `owner`.
 *
 * @category models
 */
export const AskerName = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u)).pipe(
  Schema.brand("fabrikalfa/AskerName"),
);

export type AskerName = typeof AskerName.Type;

/**
 * The name of a Worker secret, as Cloudflare's config asks: a JavaScript identifier, in ASCII. Written here, not imported from the Cloudflare
 * store, which only the files that hold the Worker's env may import (X1).
 */
const BindingName = Schema.String.check(Schema.isPattern(/^[A-Za-z_$][A-Za-z0-9_$]*$/u)).pipe(
  Schema.brand("fabrikalfa/BindingName"),
);

/**
 * One asker: its name, and the name of the Worker secret that holds its token's SHA-256 as hex.
 *
 * @category models
 */
export const Asker = Schema.Struct({ name: AskerName, "token-sha256": BindingName });

export type Asker = typeof Asker.Type;

/** A reference of one type of the app's model: `<type>:<id>`, the id with no space, `#` or `:`, as the model reads one. */
const reference = <const T extends string>(type: T) =>
  Schema.TemplateLiteral([type, ":", Schema.String]).check(
    Schema.isPattern(new RegExp(`^${type}:[^\\s#:]+$`, "u"), { message: `Expected ${type}:<id>` }),
  );

/** A row of a relation on a repository: an asker holds it. One relation per action, so "may open but not close" is a row. */
const RepositoryRow = Schema.Struct({
  subject: reference("asker"),
  relation: Schema.Literals(["reader", "pusher", "opener", "closer", "checker", "commenter", "ruler", "setter"]),
  object: reference("repository"),
});

/** A row of the one relation on a secret: the app may fetch it. */
const SecretRow = Schema.Struct({
  subject: reference("app"),
  relation: Schema.Literal("fetcher"),
  object: reference("secret"),
});

/**
 * One relationship the model holds: a subject of a type the relation lists holds one of its object type's relations. A row the model
 * would refuse is refused here, when the settings start.
 *
 * @category models
 */
export const Row = Schema.Union([RepositoryRow, SecretRow]);

export type Row = typeof Row.Type;

/**
 * `github-app.id`: the fabrikalfa GitHub App's id. Required: the start stops while it is missing.
 *
 * @category settings
 */
export const appId = Setting.make("github-app.id", Schema.Int.check(Schema.isGreaterThan(0))).pipe(
  Setting.withDescription("The fabrikalfa GitHub App's id, from its settings page. Not secret."),
  Setting.files(["repo"]),
  Setting.fileOnly,
);

/**
 * `askers`: who may ask, each with the Worker secret that holds its token's SHA-256. No two share a name.
 *
 * @category settings
 */
export const askers = Setting.make(
  "askers",
  Schema.Array(Asker).check(
    Schema.makeFilter(
      (list: ReadonlyArray<Asker>) =>
        new Set(list.map((asker) => asker.name)).size === list.length || "Expected askers of different names",
    ),
  ),
).pipe(
  Setting.withDescription(
    "Who may ask fabrikalfa, by name, each with the Worker secret that holds its token's SHA-256.",
  ),
  Setting.files(["repo"]),
  Setting.fileOnly,
);

/**
 * `relationships`: who holds which relation on what, handed to the relationship store when the Worker starts.
 *
 * @category settings
 */
export const relationships = Setting.make("relationships", Schema.Array(Row)).pipe(
  Setting.withDescription("Who holds which relation on what: each row a subject, a relation and an object."),
  Setting.files(["repo"]),
  Setting.fileOnly,
);

/**
 * fabrikalfa's settings group: its own settings and those of every kalfa package the Worker uses.
 *
 * @category settings
 */
export const group = SettingGroup.make(
  "fabrikalfa",
  appId,
  askers,
  relationships,
  ...GitHubSettings.all,
  ...CodeHostSettings.all,
  ...SecretsSettings.all,
);

/**
 * The values the group gives.
 *
 * @category models
 */
export type Values = Effect.Success<typeof group>;

/**
 * The group's settings now, as one snapshot's JSON text: what the deploy hands the Worker.
 *
 * @category settings
 */
export const snapshot: Effect.Effect<string, never, Effect.Services<typeof group> | Digest.Digest> = Stream.runHead(
  SettingGroup.snapshots(group),
).pipe(
  // The group's snapshots always start with the one now.
  Effect.flatMap((first) => Effect.fromOption(first)),
  Effect.orDie,
  Effect.map((first) => JSON.stringify(first)),
);

const parse = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

/**
 * Starts the group from a snapshot's JSON text, in a Worker, which cannot read files. A text that is no JSON, or a snapshot that does not
 * fit the group, fails with the group's own `SettingsError`.
 *
 * @category settings
 */
export const fromSnapshot = (
  text: string,
): Layer.Layer<Effect.Services<typeof group>, SettingGroup.SettingsError, Digest.Digest> =>
  SettingGroup.layerFromSnapshots(group, Stream.make(Option.getOrElse(parse(text), () => text)));

/**
 * A settings stop as the `ConfigError` a deploy stops on: Alchemy's stack and a Worker's Init fail only with that. Its message is the stop's,
 * which names the setting and holds no value.
 *
 * @category settings
 */
export const asConfigError = (error: SettingGroup.SettingsError): Config.ConfigError =>
  new Config.ConfigError(new ConfigProvider.SourceError({ message: error.message, cause: error }));
