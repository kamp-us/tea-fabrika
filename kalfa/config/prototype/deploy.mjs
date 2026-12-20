import assert from "node:assert/strict";

import { Setting, SettingGroup } from "@kalfa/config";
import { ConfigProvider, Deferred, Duration, Effect, Option, Schema, Stream } from "effect";
import { Digest } from "effect/crypto";

import * as MemoryFiles from "../src/MemoryFiles.test-support.ts";

const key = "pack.fabrika.settings.review-max-age";
const age = Setting.make(key, Setting.DurationText).pipe(
  Setting.withDescription("How old a review observation may be."),
  Setting.withDefault("5 minutes"),
  Setting.files(["repo"]),
  Setting.live,
);
const records = Setting.make("records.limit", Schema.Int).pipe(
  Setting.withDescription("Synthetic records setting, used only in this trial."),
  Setting.withDefault(1),
);
const pack = SettingGroup.make("kalfa", age);
const host = SettingGroup.make("kalfa", age, records);
const text = (value, limit) =>
  `[records]\nlimit = ${limit}\n\n[pack.fabrika.settings]\nreview-max-age = "${value}"\n`;
const load = Effect.fnUntraced(function* (group, content, env = {}) {
  const disk = yield* MemoryFiles.live({
    files: {
      "/work/.kalfa/kalfa.toml": content,
      "/person/.kalfa/kalfa.toml": text("7 seconds", 3),
      "/person/kalfa.toml": text("7 seconds", 3),
    },
  });
  return yield* SettingGroup.snapshots(group).pipe(
    Stream.runHead,
    Effect.map(Option.getOrThrow),
    Effect.provide(SettingGroup.layer(group, { version: "1.0.0", repo: "/work" })),
    Effect.provide(disk.layer),
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env }))),
  );
});

const trace = Effect.fnUntraced(function* (initial, deliveries, ordered) {
  const steps = yield* Effect.forEach(deliveries, (delivery) =>
    Effect.gen(function* () {
      return { ...delivery, release: yield* Deferred.make(), done: yield* Deferred.make() };
    }),
  );
  // The ordered fixture assumes trusted increasing deployment revisions and snapshots already
  // validated by load(). A real carrier must authenticate the deployment, check the snapshot
  // before accepting its revision, and save the revision and snapshot together.
  let acceptedRevision = 1;
  const updates = Stream.concat(
    Stream.make(initial),
    Stream.fromIterable(steps).pipe(
      Stream.flatMap((step) =>
        Stream.concat(
          Stream.fromEffect(Deferred.await(step.release)).pipe(
            Stream.filter(() => {
              if (!ordered) return true;
              if (step.revision <= acceptedRevision) return false;
              acceptedRevision = step.revision;
              return true;
            }),
            Stream.map(() => step.snapshot),
          ),
          Stream.fromEffect(Deferred.succeed(step.done, undefined)).pipe(
            Stream.filter(() => false),
          ),
        ),
      ),
    ),
  );
  return yield* Effect.gen(function* () {
    const { reviewMaxAge } = yield* pack;
    const seen = [yield* reviewMaxAge];
    for (const step of steps) {
      yield* Deferred.succeed(step.release, undefined);
      yield* Deferred.await(step.done);
      seen.push(yield* reviewMaxAge);
    }
    return seen;
  }).pipe(Effect.provide(SettingGroup.layerFromSnapshots(pack, updates)));
});

const experiment = Effect.gen(function* () {
  const before = yield* load(pack, text("30 seconds", 2));
  const after = yield* load(pack, text("5 minutes", 2));
  const rollback = yield* load(pack, text("30 seconds", 2));
  assert.deepEqual(rollback, before);
  const deliveries = [
    { revision: 2, snapshot: after },
    { revision: 2, snapshot: after },
    { revision: 1, snapshot: before },
    { revision: 2, snapshot: after },
    { revision: 3, snapshot: rollback },
  ];
  const incoming = yield* trace(before, deliveries, false);
  const ordered = yield* trace(before, deliveries, true);
  assert.deepEqual(incoming, [
    "30 seconds",
    "5 minutes",
    "5 minutes",
    "30 seconds",
    "5 minutes",
    "30 seconds",
  ]);
  assert.deepEqual(ordered, [
    "30 seconds",
    "5 minutes",
    "5 minutes",
    "5 minutes",
    "5 minutes",
    "30 seconds",
  ]);
  console.log(
    "Revisions delivered: 1, 2, 2, 1, 2, 3; revision 3 rolls back to the content of revision 1",
  );
  console.log("Snapshot loader", incoming);
  console.log("Fixture with a host-provided revision check", ordered);
  console.log("Rollback snapshot equals initial snapshot", rollback.hash === before.hash);

  const packOnly = yield* load(pack, text("30 seconds", '"bad"'));
  assert.deepEqual(Object.keys(packOnly.values).sort(), ["config.watch.debounce", key]);
  const composed = yield* load(host, text("30 seconds", 2));
  assert.equal(composed.values["records.limit"], 2);
  const result = yield* Effect.result(load(host, text("30 seconds", '"bad"')));
  assert.equal(result._tag, "Failure");
  console.log(
    "Pack-only group accepts valid declared setting and omits unrelated records key",
    Object.keys(packOnly.values),
  );
  console.log("Composed group loads valid records.limit", composed.values["records.limit"]);
  console.log("Composed group refuses invalid records.limit", result._tag);

  // The host deliberately supplies only a project environment; the personal file exists but
  // neither HOME nor KALFA_HOME names it. The declaration restricts files to repo as well.
  const project = yield* load(pack, text("30 seconds", 2));
  const projectOrigin = { _tag: "file", file: ".kalfa/kalfa.toml", line: 5 };
  assert.deepEqual(project.origins[key], projectOrigin);
  const duration = Duration.toMillis(
    Schema.decodeSync(Schema.DurationFromString)(project.values[key]),
  );
  assert.equal(duration, 30_000);
  console.log("One captured accepted answer", {
    durationMillis: duration,
    origin: project.origins[key],
  });
  const projectVariable = "KALFA_PACK_FABRIKA_SETTINGS_REVIEW_MAX_AGE";
  const inherited = { HOME: "/person", KALFA_HOME: "/person", [projectVariable]: "45 seconds" };
  const projectEnvironment = { [projectVariable]: inherited[projectVariable] };
  const override = yield* load(pack, text("30 seconds", 2), projectEnvironment);
  assert.deepEqual(override.origins[key], { _tag: "env", name: projectVariable });
  assert.equal(override.values[key], "45 seconds");
  console.log(
    "Only explicit project environment wins",
    override.values[key],
    override.origins[key],
  );
  const excludedHome = yield* Effect.result(load(pack, text("30 seconds", 2), { HOME: "/person" }));
  const excludedMovedHome = yield* Effect.result(load(pack, text("30 seconds", 2), inherited));
  console.log(
    "If personal home is accidentally passed to repo-only declarations",
    excludedHome._tag,
  );
  assert.equal(excludedHome._tag, "Failure");
  assert.equal(excludedMovedHome._tag, "Failure");
  console.log(
    "Accidentally passing KALFA_HOME fails even with a valid project override",
    excludedMovedHome._tag,
  );
});

await Effect.runPromise(
  experiment.pipe(Effect.provide(Digest.layerWebCrypto), Effect.timeout("5 seconds")),
);
