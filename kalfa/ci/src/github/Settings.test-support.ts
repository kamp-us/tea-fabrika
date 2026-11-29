// What the settings law reads (B2): a repo file of `[ci.github]` settings, a group started on it in memory, and the values the law draws.
import { SettingGroup } from "@kalfa/config";
import { Arbitrary, ConfigProvider, Effect, FileSystem, Layer, Path, Predicate } from "effect";
import { branchTexture } from "./Branch.test-support.ts";
import { between, pick, text, ALNUM } from "./GitHubBuildHost.test-support.ts";
import * as Settings from "./Settings.ts";

// ---- settings: the plan's class (c), (d) and the table's defaults

/** The `[ci.github]` settings as the plain data a file holds. A key left out is left out of the file. */
interface FileSettings {
  readonly workflow?: string;
  readonly "branch-prefix"?: string;
  readonly "page-size"?: number;
  readonly lookback?: string;
}

const quote = (value: string): string => JSON.stringify(value);

/** The text of a repo configuration file that holds these settings under `[ci.github]`. */
export const toToml = (settings: FileSettings): string =>
  [
    "[ci.github]",
    ...Object.entries(settings).map(
      ([key, value]) => `${key} = ${Predicate.isNumber(value) ? String(value) : quote(value)}`,
    ),
    "",
  ].join("\n");

const group = SettingGroup.make("demo", ...Settings.all);

/** A group started on a file held in memory and no environment: the exit of its start, with the values or the one error. */
export const started = (toml: string) =>
  group.pipe(
    Effect.provide(SettingGroup.layer(group, { version: "1.0.0", repo: "/work" })),
    Effect.provide(
      Layer.merge(
        Layer.succeed(FileSystem.FileSystem)(
          FileSystem.makeNoop({
            exists: (path) => Effect.succeed(path === "/work/.demo/demo.toml"),
            readFileString: (path) =>
              path === "/work/.demo/demo.toml" ? Effect.succeed(toml) : Effect.die(`no file at ${path}`),
          }),
        ),
        Path.layer,
      ),
    ),
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} }))),
    Effect.exit,
  );

/** What a settings law draws once: a workflow file's name, a page size, a length of time and the prefix pieces. */
export const settingsTexture = Arbitrary.all({
  file: text([...ALNUM, "_", ".", "-"], 1, 30),
  yml: pick([".yml", ".yaml"]),
  pageSize: between(1, 100),
  amount: between(1, 48),
  unit: pick(["minutes", "hours"]),
  branch: branchTexture,
});
