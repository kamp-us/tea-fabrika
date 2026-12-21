import { ConfigProvider, Effect, Layer, Option, Schema, Stream } from "effect";

// Trial of the declaration which could live in .kalfa/etc/config.fab.ts.
// This checkout's root does not link @kalfa/config, so use its root source entry.
import { Setting, SettingGroup } from "../../../../config/src/index.ts";

export const reviewMaxAge = Setting.make("delivery.review-max-age", Setting.DurationText).pipe(
  Setting.withDescription("Maximum age of a review observation."),
  Setting.files(["repo"]),
  Setting.withDefault("5 minutes"),
  Setting.live,
);

export const ProjectConfig = SettingGroup.make("kalfa", reviewMaxAge);

// The owner chooses the environment and flag. Never inherit the account's env.
export const projectLayer = (repo: string, environment?: string, flag?: string) =>
  SettingGroup.layer(ProjectConfig, {
    repo,
    version: "0.2.1",
    flags: flag === undefined ? {} : { [reviewMaxAge.name]: Option.some(flag) },
  }).pipe(
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromEnv({
          env: environment === undefined ? {} : { KALFA_DELIVERY_REVIEW_MAX_AGE: environment },
        }),
      ),
    ),
  );

export const currentSnapshot = SettingGroup.snapshots(ProjectConfig).pipe(
  Stream.runHead,
  Effect.map(Option.getOrThrow),
);

// Read the value and source together from one snapshot accepted by the host.
export const readReviewAge = Effect.fnUntraced(function* (snapshot: SettingGroup.Snapshot) {
  const duration = yield* Schema.decodeUnknownEffect(Schema.DurationFromString)(
    snapshot.values[reviewMaxAge.name],
  );
  const origin = snapshot.origins[reviewMaxAge.name];
  if (!origin) return yield* Effect.die(new Error("Missing review age source"));
  return { duration, source: origin._tag === "file" ? "project file" : origin._tag };
});
