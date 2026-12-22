// What this project's `/etc/config` answers, read once for each start file it accepts.
import { Setting, SettingGroup } from "@kalfa/config";
import { ConfigProvider, Duration, Effect, Schema } from "effect";

import { reviewMaxAge } from "./config.fab.ts";

const ReviewMaxAge = Setting.make("delivery.review-max-age", Setting.DurationText).pipe(
  Setting.withDefault("5 minutes"),
  Setting.withDescription("How old the last successful review check may be."),
  Setting.files(["repo"]),
);
const settings = SettingGroup.make("kalfa", ReviewMaxAge);

/** Where a value came from, in words that name no file or line. */
const sources = {
  flag: "start flag",
  env: "project environment",
  file: "project file",
  default: "declared default",
} as const;

/** The variables that lead to a person's own settings file. */
const personal = new Set(["HOME", "KALFA_HOME"]);
/** The environment without a person's home, so no file of theirs is opened: the project's settings are the same whoever starts it. */
const projectOnly = (environment: ConfigProvider.ConfigProvider) =>
  ConfigProvider.make((path) =>
    path.length === 1 && personal.has(String(path[0])) ? Effect.undefined : environment.load(path),
  );

const encode = Schema.encodeEffect(Schema.toCodecJson(reviewMaxAge.answer));

/**
 * The answers to accept with a start file, for the version of `/etc/config` it runs. A setting that cannot be read fails here, before the start
 * file is accepted, so the answers accepted last stay.
 */
export const answers = Effect.fn("etc.answers")(function* <Version extends string>({
  version,
  ...options
}: {
  /** The project's folder, which holds `.kalfa/kalfa.toml`. */
  readonly repo: string;
  readonly version: Version;
  readonly flags?: SettingGroup.FlagValues<(typeof settings)["settings"]>;
}) {
  const environment = yield* ConfigProvider.ConfigProvider;
  return yield* Effect.gen(function* () {
    const { reviewMaxAge: age } = yield* settings;
    const from = yield* SettingGroup.origins(settings);
    const answer = yield* Effect.orDie(encode(Duration.fromInputUnsafe(age as Duration.Input)));
    return [
      {
        program: "/etc/config",
        operation: reviewMaxAge.operation,
        version,
        answer,
        source: sources[from["delivery.review-max-age"]._tag],
      },
    ];
  }).pipe(
    Effect.provide(SettingGroup.layer(settings, { version: "0.0.0", ...options })),
    Effect.provideService(ConfigProvider.ConfigProvider, projectOnly(environment)),
  );
});
