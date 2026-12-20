---
summary: Whether a static pack declaration can explicitly select its optional settings group without a pack.toml file.
---

# Dropping pack.toml, keeping settings

Yes, at the level of loading settings. The declaration can carry a reference to the one optional group. The host resolves that reference explicitly, then uses the existing Configuration loader for values in `.kalfa/kalfa.toml`. The project's choices stay outside the declaration.

[3430](../decisions/3430-a-pack-is-a-dependency-a-project-lists-pins-and-locks.md) already requires an explicit group and forbids discovery by file name. Moving the reference preserves that rule. The [3775 experiment](https://github.com/kamp-us/tea-fabrika/blob/17663decab6910715cf75e8baf23bfa37aef8f20/kalfa/config/prototype/deploy.mjs) establishes the actual project path, setting prefix, origins and ordered-update problem. The [pack composition](https://github.com/kamp-us/tea-fabrika/issues/3685#issuecomment-7825064958) and [factory package setup](https://github.com/kamp-us/tea-fabrika/issues/3551#issuecomment-7825103879) keep the factory pack dependent on `@kalfa/program`. In the trial, only the host imports Configuration. A small host fixture links the pack's data to real Configuration groups.

| Trial                                                                        | Result                                                  |
| ---------------------------------------------------------------------------- | ------------------------------------------------------- |
| No group reference, even with a settings table and an unlisted `settings.ts` | No pack settings returned                               |
| Explicit reference to the review group                                       | 30 seconds from the repo file                           |
| Explicit reference with no project value                                     | 5 minutes from the declared default                     |
| Reference missing or belonging to another pack                               | Refused before reading settings                         |
| Invalid declared duration or newer minimum app version                       | Real loader refuses                                     |
| Load settings again after editing 30 to 60 seconds                           | 60 seconds. Previously captured answer still 30 seconds |

The declaration below is a data fixture, with no new fabsh syntax. How the author supplies the group declaration and how a running program receives its typed values remain open. A reference alone cannot create a native Configuration group from an arbitrary pack. The host has to know what the reference means.

## Rerun

With Node 26.13.0, from an installed repo. The first command runs the pinned 3775 experiment from its original source, adjusting its relative import for this directory.

```sh
(
set -e
cd kalfa/config
git show 17663decab6910715cf75e8baf23bfa37aef8f20:kalfa/config/prototype/deploy.mjs |
  sed 's|../src/MemoryFiles.test-support.ts|./src/MemoryFiles.test-support.ts|' |
  node --input-type=module
node --input-type=module <<'JS'
import assert from "node:assert/strict";
import { Setting, SettingGroup } from "@kalfa/config";
import { ConfigProvider, Effect, Option, Schema, Stream } from "effect";
import { Digest } from "effect/crypto";
import * as MemoryFiles from "./src/MemoryFiles.test-support.ts";
const key = "pack.fabrika.settings.review-max-age";
const age = Setting.make(key, Setting.DurationText).pipe(
  Setting.withDescription("Maximum age of a review observation."),
  Setting.withDefault("5 minutes"),
  Setting.files(["repo"]),
  Setting.live,
);
const other = Setting.make("pack.other.settings.limit", Schema.Int).pipe(
  Setting.withDescription("Other pack limit."),
  Setting.withDefault(2),
);
const group = SettingGroup.make("kalfa", age);
const registry = new Map([
  ["review", { owner: "fabrika", group }],
  ["other", { owner: "other", group: SettingGroup.make("kalfa", other) }],
]);
// A host fixture, not dotfile discovery or a new pack language.
const activate = Effect.fnUntraced(function* (declaration, files) {
  if (declaration.groupRef === undefined) return {};
  const found = registry.get(declaration.groupRef);
  if (!found || found.owner !== declaration.name) return yield* Effect.fail("bad group");
  const disk = yield* MemoryFiles.live({ files });
  const snapshot = yield* SettingGroup.snapshots(found.group).pipe(
    Stream.runHead,
    Effect.map(Option.getOrThrow),
    Effect.provide(SettingGroup.layer(found.group, { version: "1.0.0", repo: "/work" })),
    Effect.provide(disk.layer),
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} }))),
  );
  return { value: snapshot.values[key], origin: snapshot.origins[key] };
});
const files = content => ({
  "/work/.kalfa/kalfa.toml": content,
  "/pack/settings.ts": 'throw new Error("ambient file must not run");',
});
const text = value => `[pack.fabrika.settings]\nreview-max-age = "${value}"\n`;
const declaration = { name: "fabrika", programs: ["read_ticket"] };
const configured = { ...declaration, groupRef: "review" };
const trial = Effect.gen(function* () {
  assert.deepEqual(yield* activate(declaration, files(text("bad"))), {});
  const before = yield* activate(configured, files(text("30 seconds")));
  assert.equal(before.value, "30 seconds");
  assert.deepEqual(before.origin, { _tag: "file", file: ".kalfa/kalfa.toml", line: 2 });
  const fallback = yield* activate(configured, files(""));
  assert.equal(fallback.value, "5 minutes");
  assert.equal(fallback.origin._tag, "default");
  for (const ref of ["missing", "other"]) {
    const result = yield* Effect.result(activate({ ...declaration, groupRef: ref }, files("")));
    assert.equal(result._tag, "Failure");
  }
  for (const content of [text("bad"), 'kalfa-version = "2.0.0"\n' + text("30 seconds")]) {
    assert.equal((yield* Effect.result(activate(configured, files(content))))._tag, "Failure");
  }
  const restarted = yield* activate(configured, files(text("60 seconds")));
  assert.equal(restarted.value, "60 seconds");
  assert.equal(before.value, "30 seconds");
  console.log("absent, explicit, default, missing, wrong, invalid, version, restart: pass");
});
await Effect.runPromise(trial.pipe(Effect.provide(Digest.layerWebCrypto), Effect.timeout("5 seconds")));
JS
)
```

## Limits

Real Configuration is exercised on simulated files. The selection of a group and refusal of a wrong owner are small host fixtures. The ambient file is present but the fixture has no discovery or code-loading operation. This does not test arbitrary pack installation, actual declaration reading, transport, access, authoring a group's schema without a Configuration import, or how the host validates a reference tied to a pinned pack version. The no-group case tests only the pack's view of its settings. The [whole-file check](../../kalfa/config/docs/explanation/setting-groups.md#one-file-many-packages) still rejects a setting no installed group declares. The two loads happen in the same process, with fresh settings layers. They do not test a running actor or a machine restart.
