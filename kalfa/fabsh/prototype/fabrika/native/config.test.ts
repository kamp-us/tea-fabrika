import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { NodeServices } from "@effect/platform-node";
import { ConfigProvider, Duration, Effect, Layer, Option, Queue, Stream } from "effect";
import { Digest } from "effect/crypto";

import { SettingGroup } from "../../../../config/src/index.ts";
import * as MemoryFiles from "../../../../config/src/MemoryFiles.test-support.ts";
import {
  ProjectConfig,
  currentSnapshot,
  projectLayer,
  readReviewAge,
  reviewMaxAge,
} from "./config.ts";

const actual = (repo: string, environment?: string, flag?: string) =>
  Effect.runPromise(
    currentSnapshot.pipe(
      Effect.provide(projectLayer(repo, environment, flag)),
      Effect.provide([NodeServices.layer, Digest.layerWebCrypto]),
    ),
  );
const pair = (snapshot: SettingGroup.Snapshot) =>
  Effect.runPromise(
    Effect.map(readReviewAge(snapshot), ({ duration, source }) => [
      Duration.toMillis(duration),
      source,
    ]),
  );

test("real repo declaration, value and source, precedence and invalid value", async () => {
  const repo = await mkdtemp(join(tmpdir(), "kalfa-review-age-"));
  try {
    await mkdir(join(repo, ".kalfa"));
    const file = join(repo, ".kalfa", "kalfa.toml");
    await writeFile(file, "");
    const fallback = await actual(repo);
    assert.deepEqual(await pair(fallback), [300000, "default"]);
    await writeFile(file, '[delivery]\nreview-max-age = "30 seconds"\n');
    const fromProject = await actual(repo);
    assert.deepEqual(await pair(fromProject), [30000, "project file"]);
    assert.deepEqual(fromProject.origins[reviewMaxAge.name], {
      _tag: "file",
      file: ".kalfa/kalfa.toml",
      line: 2,
    });
    assert.deepEqual(await pair(await actual(repo, "45 seconds")), [45000, "env"]);
    assert.deepEqual(await pair(await actual(repo, "45 seconds", "60 seconds")), [60000, "flag"]);
    await writeFile(file, '[delivery]\nreview-max-age = "5 minutes"\n');
    const sameValue = await actual(repo);
    assert.equal(sameValue.hash, fallback.hash);
    assert.deepEqual(await pair(sameValue), [300000, "project file"]);
    await writeFile(file, '[delivery]\nreview-max-age = "not a duration"\n');
    await assert.rejects(actual(repo));

    // A receiver can update live without restarting. Its snapshot stream keeps
    // value and origin together, but it does not check project activation order.
    const accepted = Effect.gen(function* () {
      const queue = yield* Queue.unbounded<SettingGroup.Snapshot>();
      yield* Queue.offer(queue, fromProject);
      const receive = Effect.gen(function* () {
        const first = yield* currentSnapshot;
        const read = yield* ProjectConfig;
        assert.equal(yield* read.reviewMaxAge, "30 seconds");
        yield* Queue.offer(queue, fallback);
        const second = yield* SettingGroup.snapshots(ProjectConfig).pipe(
          Stream.filter((snapshot) => snapshot.hash === fallback.hash),
          Stream.runHead,
          Effect.timeout("3 seconds"),
        );
        assert.equal(yield* read.reviewMaxAge, "5 minutes");
        yield* Queue.offer(queue, fromProject);
        const late = yield* SettingGroup.snapshots(ProjectConfig).pipe(
          Stream.filter((snapshot) => snapshot.hash === fromProject.hash),
          Stream.runHead,
          Effect.timeout("3 seconds"),
        );
        assert.equal(yield* read.reviewMaxAge, "30 seconds");
        return { first, second, late };
      });
      return yield* receive.pipe(
        Effect.provide(SettingGroup.layerFromSnapshots(ProjectConfig, Stream.fromQueue(queue))),
      );
    }).pipe(Effect.provide(Digest.layerWebCrypto));
    const result = await Effect.runPromise(accepted);
    assert.deepEqual(await pair(result.first), [30000, "project file"]);
    assert.deepEqual(await pair(Option.getOrThrow(result.second)), [300000, "default"]);
    assert.deepEqual(await pair(Option.getOrThrow(result.late)), [30000, "project file"]);
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("repo-only scope still requires an isolated environment before loading", async () => {
  const disk = await Effect.runPromise(
    MemoryFiles.live({
      files: {
        "/project/.kalfa/kalfa.toml": '[delivery]\nreview-max-age = "30 seconds"\n',
        "/person/.kalfa/kalfa.toml": '[delivery]\nreview-max-age = "private typo"\n',
      },
    }),
  );
  const isolated = currentSnapshot.pipe(
    Effect.provide(projectLayer("/project")),
    Effect.provide([disk.layer, Digest.layerWebCrypto]),
  );
  assert.deepEqual(await pair(await Effect.runPromise(isolated)), [30000, "project file"]);
  const inherited = SettingGroup.layer(ProjectConfig, { repo: "/project", version: "0.2.1" }).pipe(
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: { HOME: "/person" } }))),
  );
  await assert.rejects(
    Effect.runPromise(
      currentSnapshot.pipe(
        Effect.provide(inherited),
        Effect.provide([disk.layer, Digest.layerWebCrypto]),
      ),
    ),
  );
});
