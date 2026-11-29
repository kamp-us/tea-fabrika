// S1, the setting of `@kalfa/codehost`: `codehost.list.most` is the most change requests one list read gives. It is plain data, and the setting refuses
// what could not be a count before any host is asked. They run in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { SettingGroup } from "@kalfa/config";
import { Arbitrary, ConfigProvider, Effect, Exit, FileSystem, Layer, Option, Path, Schema } from "effect";
import { between, refusedMost, SEED } from "./CodeHost.test-support.ts";
import * as CodeHostSettings from "./Settings.ts";

const decode = (input: number | string) =>
  Schema.decodeUnknownEffect(CodeHostSettings.listMost.schema)(input).pipe(Effect.exit);

const group = SettingGroup.make("demo", ...CodeHostSettings.all);

/** The group's start on an environment held in memory and no file at all. */
const started = (env: Readonly<Record<string, string>>) =>
  group.pipe(
    Effect.provide(SettingGroup.layer(group, { version: "1.0.0", repo: "/work" })),
    Effect.provide(
      Layer.merge(
        Layer.succeed(FileSystem.FileSystem)(FileSystem.makeNoop({ exists: () => Effect.succeed(false) })),
        Path.layer,
      ),
    ),
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: { ...env } }))),
    Effect.exit,
  );

const drawn = Arbitrary.all({ value: between(1, 2_000_000_000) });

// S1. Plant: default to 100; allow 0 (the zero of (u) is accepted); name it `codehost.most`; leave it out of `all`.
it.effect.prop(
  "S1 the setting: codehost.list.most defaults to 500, has a description, takes every whole number from 1 and refuses each refused value, and a group joined with all gives it as most",
  { drawn },
  ({ drawn: { value } }) =>
    Effect.gen(function* () {
      const { listMost } = CodeHostSettings;

      expect(listMost.name).toBe("codehost.list.most");
      expect(Option.getOrUndefined(listMost.default), "500 at first").toBe(500);
      expect(listMost.description?.length ?? 0, "a description").toBeGreaterThan(0);
      expect(CodeHostSettings.all, "the package's settings hold it").toContain(listMost);

      for (const good of [1, 2, 500, value]) {
        expect(Exit.isSuccess(yield* decode(good)), `takes ${good}`).toBe(true);
      }

      for (const [label, bad] of refusedMost(value)) {
        expect(Exit.isFailure(yield* decode(bad)), `refuses ${label}`).toBe(true);
      }

      const defaults = yield* started({});

      expect(Exit.isSuccess(defaults) ? defaults.value.most : undefined, "a group gives it as most, 500 at first").toBe(
        500,
      );

      const set = yield* started({ DEMO_CODEHOST_LIST_MOST: String(value) });

      expect(Exit.isSuccess(set) ? set.value.most : undefined, "and the value an environment variable gives").toBe(
        value,
      );
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);
