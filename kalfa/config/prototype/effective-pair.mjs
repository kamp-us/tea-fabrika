import assert from "node:assert/strict";

import { Setting, SettingGroup } from "@kalfa/config";
import { ConfigProvider, Deferred, Effect, Option, Stream } from "effect";
import { Digest } from "effect/crypto";

import * as MemoryFiles from "../src/MemoryFiles.test-support.ts";

const liveKey = "pack.fabrika.settings.review-max-age";
const restartKey = "pack.fabrika.settings.listener-minimum";
const group = SettingGroup.make(
  "fabrika",
  Setting.make(liveKey, Setting.DurationText).pipe(
    Setting.withDescription("How old a review observation may be."),
    Setting.withDefault("5 minutes"),
    Setting.live,
  ),
  Setting.make(restartKey, Setting.DurationText).pipe(
    Setting.withDescription("Minimum interval of the running listener."),
    Setting.withDefault("10 seconds"),
  ),
);
const file = "/work/.fabrika/fabrika.toml";
const initialText =
  '[pack.fabrika.settings]\nreview-max-age = "30 seconds"\nlistener-minimum = "60 seconds"\n';
const once = SettingGroup.snapshots(group).pipe(Stream.runHead, Effect.map(Option.getOrThrow));
const load = Effect.fnUntraced(function* (files) {
  const disk = yield* MemoryFiles.live({ files, folders: ["/work/.fabrika"] });
  return yield* once.pipe(
    Effect.provide(SettingGroup.layer(group, { repo: "/work", version: "1.0.0" })),
    Effect.provide(disk.layer),
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} }))),
  );
});
const pair = (snapshot, key) => [snapshot.values[key], snapshot.origins[key]];

const experiment = Effect.gen(function* () {
  const boot = yield* load({ [file]: initialText });
  const removed = yield* load({});
  const invalid = yield* Effect.result(load({ [file]: initialText.replace("30 seconds", "oops") }));
  assert.equal(invalid._tag, "Failure");
  console.log("Bad file rejected at load", invalid._tag);

  const releaseUpdate = yield* Deferred.make();
  const releaseBadUpdate = yield* Deferred.make();
  const badHandled = yield* Deferred.make();
  const updates = Stream.concat(
    Stream.make(boot),
    Stream.concat(
      Stream.fromEffect(Deferred.await(releaseUpdate).pipe(Effect.as(removed))),
      Stream.concat(
        Stream.fromEffect(
          Deferred.await(releaseBadUpdate).pipe(Effect.as({ ...removed, hash: "bad" })),
        ),
        Stream.fromEffect(Deferred.succeed(badHandled, undefined)).pipe(Stream.filter(() => false)),
      ),
    ),
  );

  yield* Effect.gen(function* () {
    const { reviewMaxAge, listenerMinimum } = yield* group;
    const oldValue = yield* reviewMaxAge;
    assert.equal(oldValue, "30 seconds");
    yield* Deferred.succeed(releaseUpdate, undefined);
    const accepted = yield* SettingGroup.snapshots(group).pipe(
      Stream.filter((snapshot) => snapshot.hash === removed.hash),
      Stream.runHead,
      Effect.map(Option.getOrThrow),
    );
    const origins = yield* SettingGroup.origins(group);
    const split = [oldValue, origins[liveKey]];
    assert.notDeepEqual(split, pair(boot, liveKey));
    assert.notDeepEqual(split, pair(accepted, liveKey));
    assert.deepEqual(pair(accepted, liveKey), [yield* reviewMaxAge, origins[liveKey]]);
    console.log("Live read: initial pair", pair(boot, liveKey));
    console.log("Live read: impossible split pair", split);
    console.log("Live read: accepted snapshot pair", pair(accepted, liveKey));

    const effectiveRestart = [listenerMinimum, origins[restartKey]];
    assert.deepEqual(effectiveRestart, pair(boot, restartKey));
    assert.notDeepEqual(effectiveRestart, pair(accepted, restartKey));
    console.log("Restart setting: effective pair", effectiveRestart);
    console.log("Restart setting: configured snapshot pair", pair(accepted, restartKey));

    yield* Deferred.succeed(releaseBadUpdate, undefined);
    yield* Deferred.await(badHandled);
    assert.deepEqual(pair(yield* once, liveKey), pair(accepted, liveKey));
    assert.deepEqual(pair(yield* once, restartKey), pair(accepted, restartKey));
    console.log("Invalid transported snapshot keeps last accepted pairs");
  }).pipe(Effect.provide(SettingGroup.layerFromSnapshots(group, updates)));
});

await Effect.runPromise(
  experiment.pipe(Effect.provide(Digest.layerWebCrypto), Effect.timeout("5 seconds")),
);
