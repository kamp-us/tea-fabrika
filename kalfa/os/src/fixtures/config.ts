// A small project's config: its program, and the answers it reads from the project's own kalfa.toml alone.
import { NodeServices } from "@effect/platform-node";
import { Setting, SettingGroup } from "@kalfa/config";
import { type ProjectPlace, type ProjectPrograms, settingsRefused } from "@kalfa/os/command";
import { ConfigProvider, Duration, Effect, Layer, Schema } from "effect";

import { reviewMaxAge } from "./config.fab.ts";

type Config = NonNullable<ProjectPrograms<ProjectPlace>["config"]>;

const group = SettingGroup.make(
  "kalfa",
  Setting.make("delivery.review-max-age", Setting.DurationText).pipe(
    Setting.withDefault("5 minutes"),
    Setting.withDescription("How old the last successful review check may be."),
    Setting.files(["repo"]),
  ),
);
const encode = Schema.encodeSync(Schema.toCodecJson(reviewMaxAge.answer));

// A person's own file is not even opened: the project answers the same whoever starts it.
const withoutPerson = ConfigProvider.fromEnv({ env: {} });

export const configOf = (file: Config["file"]): Config => ({
  file,
  answers: (place, version) =>
    Effect.gen(function* () {
      const { reviewMaxAge: age } = yield* group;
      const from = (yield* SettingGroup.origins(group))["delivery.review-max-age"];
      return [
        {
          program: "/etc/config",
          operation: reviewMaxAge.operation,
          version,
          answer: encode(Duration.fromInputUnsafe(age as Duration.Input)),
          source: from._tag === "file" ? ("project file" as const) : ("declared default" as const),
        },
      ];
    }).pipe(
      Effect.provide(
        SettingGroup.layer(group, { version: "0.0.0", repo: place.settings }).pipe(
          Layer.provide(NodeServices.layer),
        ),
      ),
      Effect.provideService(ConfigProvider.ConfigProvider, withoutPerson),
      Effect.mapError(settingsRefused),
    ),
});
