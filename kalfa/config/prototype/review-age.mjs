import { Setting, SettingGroup } from "@kalfa/config";
// Throwaway experiment. Only the files and environment are stand-ins.
import { ConfigProvider, Duration, Effect, Option, Schema, Stream } from "effect";
import { Digest } from "effect/crypto";

import * as MemoryFiles from "../src/MemoryFiles.test-support.ts";

const key = "pack.fabrika.settings.review-max-age";
const age = Setting.make(key, Setting.DurationText).pipe(
  Setting.withDescription("How old a review observation may be."),
  Setting.withDefault("5 minutes"),
);
const fixed = SettingGroup.make("fabrika", age);
const live = SettingGroup.make("fabrika", Setting.live(age));
const file = (value) => '[pack.fabrika.settings]\nreview-max-age = "' + value + '"\n';
const home = { "/person/.fabrika/fabrika.toml": file("7 seconds") };
const repo = { "/work/.fabrika/fabrika.toml": file("30 seconds") };
const first = (group) =>
  SettingGroup.snapshots(group).pipe(Stream.runHead, Effect.map(Option.getOrThrow));
const load = Effect.fnUntraced(function* (files, env = {}, flags = {}, group = fixed) {
  const disk = yield* MemoryFiles.live({ files, folders: ["/work/.fabrika"] });
  return yield* first(group).pipe(
    Effect.provide(SettingGroup.layer(group, { version: "1.0.0", repo: "/work", flags })),
    Effect.provide(disk.layer),
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env }))),
  );
});
const show = (label, snapshot) => console.log(label, snapshot.values[key], snapshot.origins[key]);
const experiment = Effect.gen(function* () {
  const isolated = yield* load(home);
  show("Project without a home", isolated);
  show("Same files with host HOME", yield* load(home, { HOME: "/person" }));
  const configured = yield* load({ ...home, ...repo }, { HOME: "/person" });
  show("Repo wins", configured);
  const badHome = { "/person/.fabrika/fabrika.toml": file("typo") };
  const poisoned = yield* Effect.result(load({ ...badHome, ...repo }, { HOME: "/person" }));
  console.log("Valid project with invalid host file", poisoned._tag);
  show("Same project without HOME", yield* load({ ...badHome, ...repo }));
  const env = { FABRIKA_PACK_FABRIKA_SETTINGS_REVIEW_MAX_AGE: "45 seconds" };
  show("Environment wins", yield* load(repo, env));
  show("Provider flag wins", yield* load(repo, env, { [key]: Option.some("90 seconds") }));
  const invalid = yield* Effect.result(load({ "/work/.fabrika/fabrika.toml": file("30sec") }));
  console.log("Shell spelling in TOML", invalid._tag);
  const sameValue = yield* load({ "/work/.fabrika/fabrika.toml": file("5 minutes") });
  show("Explicitly set to the default", sameValue);
  console.log("Same value hash as the default?", sameValue.hash === isolated.hash);
  for (const group of [fixed, live]) {
    console.log(group === fixed ? "Restart setting" : "Live setting");
    const before = yield* load(repo, {}, {}, group);
    const after = yield* load({}, {}, {}, group);
    const boots = Stream.fromIterable([before, after]);
    yield* Effect.gen(function* () {
      const latest = yield* SettingGroup.snapshots(group).pipe(
        Stream.filter((item) => item.values[key] === isolated.values[key]),
        Stream.runHead,
        Effect.map(Option.getOrThrow),
      );
      show("Latest snapshot", latest);
      const { reviewMaxAge } = yield* group;
      const origin = (yield* SettingGroup.origins(group))[key];
      const effective = group === fixed ? reviewMaxAge : yield* reviewMaxAge;
      const duration = Schema.decodeSync(Schema.DurationFromString)(effective);
      const minimum = Duration.seconds(60);
      console.log("Running provider", Duration.format(duration), origin);
      console.log(
        "Can a listener with a 60sec minimum serve this request?",
        Duration.isLessThanOrEqualTo(minimum, duration),
      );
    }).pipe(Effect.provide(SettingGroup.layerFromSnapshots(group, boots)));
  }
});
await Effect.runPromise(
  experiment.pipe(Effect.provide(Digest.layerWebCrypto), Effect.timeout("5 seconds")),
);
